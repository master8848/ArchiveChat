import { Database } from "bun:sqlite";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve, sep } from "node:path";

import { and, asc, desc, eq, inArray, or, sql, type SQL } from "drizzle-orm";
import { type BunSQLiteDatabase, drizzle } from "drizzle-orm/bun-sqlite";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";

import type {
  Capabilities,
  CanonicalEvent,
  CanonicalMessage,
  CanonicalPart,
  CanonicalProject,
  CanonicalSession,
  DecodedPack,
  ImagePayload,
  JsonObject,
  LibraryImportCreateInput,
  LibraryImportDeleteResult,
  LibraryImportPatch,
  LibraryCleanupRequest,
  LibraryCleanupResult,
  LibraryImportRecord,
  LibraryPackRecord,
  LibraryPruneClass,
  LibraryPrunePartClass,
  LibraryPruneRequest,
  LibraryPruneResult,
  LibraryPruneScope,
  LibrarySearchHit,
  LibrarySearchRequest,
  LibrarySearchResult,
  LibrarySearchScope,
  LibraryStore,
  LibraryTaskHooks,
  MbsksaccContainer,
  MbsksaccProfile,
  Message,
  Part,
  Project,
  Session,
  SessionEvent,
  SessionMutationResult,
  SessionPage,
  SessionQuery,
  SourceDescriptor,
  StoredAsset,
  Transcript,
} from "../core/ports";
import type {
  CleanupPresetRecord,
  CleanupRules,
  CleanupTransformRecord,
  CleanupTransformSummary,
  CollectionPolicyRecord,
  EvictionAuditRecord,
  ImportStatus,
  JobRecord,
  JobStatus,
  LibrarySessionMetadata,
  LibraryTag,
  MbsksaccScope,
  SavedListItemRecord,
  SavedListRecord,
  Scope,
  SessionLifecycle,
  SmartListRecord,
} from "../core/types";
import { BUILTIN_CLEANUP_PRESETS } from "../cleanup";
import {
  dataUriToImage,
  extFromMime,
  extractPartImageDataUri,
  importTagFor,
  isPlaceholderTitle,
  newId,
  parseJSON,
  parseTimestamp,
  stringifyValue,
  titleFromText,
  yieldToEventLoop,
} from "../core/util";
import { runLibraryCleanup } from "./cleanup-service";
import {
  deletePackFtsEntries,
  ensureFtsTables,
  escapeFtsPrefixQuery,
  escapeFtsQuery,
} from "./fts";
import * as schema from "./schema";

const SHA256_RE = /^[a-f0-9]{64}$/;
const EXT_RE = /^[a-z0-9]{1,10}$/;
const INSERT_BATCH_SIZE = 200;

const LIBRARY_CAPABILITIES: Capabilities = {
  read: true,
  write: false,
  delete: false,
  search: true,
  subagents: true,
  toolCalls: true,
  images: true,
  events: true,
  vacuum: false,
  checkpoint: false,
  live: false,
};

type PackRow = typeof schema.packs.$inferSelect;
type ProjectRow = typeof schema.projects.$inferSelect;
type SessionRow = typeof schema.sessions.$inferSelect;
type EventRow = typeof schema.events.$inferSelect;
type MessageRow = typeof schema.messages.$inferSelect;
type PartRow = typeof schema.parts.$inferSelect;
type AssetRow = typeof schema.assets.$inferSelect;

type PackInsert = typeof schema.packs.$inferInsert;
type ProjectInsert = typeof schema.projects.$inferInsert;
type SessionInsert = typeof schema.sessions.$inferInsert;
type EventInsert = typeof schema.events.$inferInsert;
type MessageInsert = typeof schema.messages.$inferInsert;
type PartInsert = typeof schema.parts.$inferInsert;

type NormalizedPackRows = {
  packRow: PackInsert;
  projectRows: ProjectInsert[];
  sessionRows: SessionInsert[];
  eventRows: EventInsert[];
  messageRows: MessageInsert[];
  partRows: PartInsert[];
};

function sanitizeSha256(raw: string): string {
  const normalized = raw.trim().toLowerCase();
  if (!SHA256_RE.test(normalized)) {
    throw new Error(`Invalid asset sha256: ${raw}`);
  }
  return normalized;
}

function sanitizeExt(raw: string, mime?: string | null, name?: string | null): string {
  const candidate = raw.trim().toLowerCase().replace(/^\./, "");
  if (EXT_RE.test(candidate)) return candidate;
  const fallback = extFromMime(mime, name);
  return EXT_RE.test(fallback) ? fallback : "bin";
}

function resolveSafeAssetPath(assetsDir: string, sha256: string, ext: string): string {
  const safeSha = sanitizeSha256(sha256);
  const safeExt = sanitizeExt(ext);
  const base = resolve(assetsDir);
  const target = resolve(base, `${safeSha}.${safeExt}`);
  if (!target.startsWith(`${base}${sep}`)) {
    throw new Error("Resolved asset path escapes assets directory");
  }
  return target;
}

function serializeJson(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  try {
    return JSON.stringify(value);
  } catch {
    return null;
  }
}

function parseStringArray(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === "string")
      : [];
  } catch {
    return [];
  }
}

function rowToPack(row: PackRow): LibraryPackRecord {
  return {
    id: row.id,
    hash: row.hash,
    filename: row.filename,
    profile: row.profile as MbsksaccProfile,
    container: row.container as MbsksaccContainer,
    formatVersion: row.formatVersion,
    schemaVersion: row.schemaVersion,
    scope: row.scope as MbsksaccScope,
    vendors: parseStringArray(row.vendorsJson),
    projectCount: row.projectCount,
    sessionCount: row.sessionCount,
    messageCount: row.messageCount,
    eventCount: row.eventCount,
    assetCount: row.assetCount,
    byteSize: row.byteSize,
    importedAt: row.importedAt,
    sourceMeta: parseJSON(row.sourceMetaJson) ?? {},
    origin: row.origin ?? "import",
    ...(row.retentionUntil ? { retentionUntil: row.retentionUntil } : {}),
    ...(parseJSON(row.cleanupJson)
      ? { cleanup: parseJSON(row.cleanupJson) as CleanupTransformSummary }
      : {}),
    ...(row.deletedAt ? { deletedAt: row.deletedAt } : {}),
    importId: row.importId ?? null,
  };
}

function rowToImport(row: typeof schema.imports.$inferSelect): LibraryImportRecord {
  const options = parseJSON(row.optionsJson) ?? {};
  const error = parseJSON(row.errorJson);
  const result = parseJSON(row.resultJson);
  return {
    id: row.id,
    sourceId: row.sourceId,
    vendor: row.vendor,
    mode: row.mode === "clear" ? "clear" : "copy",
    status: row.status as ImportStatus,
    createdAt: row.createdAt,
    startedAt: row.startedAt,
    completedAt: row.completedAt,
    jobId: row.jobId,
    packId: row.packId ?? null,
    totalCount: row.totalCount,
    importedCount: row.importedCount,
    failedCount: row.failedCount,
    skippedCount: row.skippedCount,
    attemptCount: row.attemptCount,
    options,
    optionsJson: row.optionsJson,
    error,
    errorJson: error,
    result,
    resultJson: result,
    updatedAt: row.updatedAt,
  };
}

function escapeLikePattern(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/%/g, "\\%").replace(/_/g, "\\_");
}

function escapeHtmlText(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function parseBoundaryTimestamp(value: string | number | undefined, edge: "start" | "end"): number | null {
  if (value === undefined || value === null) return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  const raw = String(value).trim();
  if (!raw) return null;
  const asNumber = Number(raw);
  if (Number.isFinite(asNumber)) return asNumber;
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    const parsed = Date.parse(`${raw}T${edge === "end" ? "23:59:59.999" : "00:00:00.000"}Z`);
    return Number.isFinite(parsed) ? parsed : null;
  }
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) ? parsed : null;
}

function normalizeListInput(value: string | string[] | undefined): string[] {
  if (value === undefined) return [];
  const list = Array.isArray(value) ? value : [value];
  return Array.from(new Set(list.map((item) => String(item).trim()).filter(Boolean)));
}

function buildSearchSnippet(rawText: string, terms: string[]): {
  text: string;
  html: string;
  ranges: Array<{ start: number; end: number }>;
} {
  const text = rawText ?? "";
  const maxSnippet = 320;
  const needles = terms.map((term) => term.trim()).filter(Boolean);
  let firstStart = -1;
  let firstEnd = -1;
  for (const needle of needles) {
    const pattern = new RegExp(escapeRegExp(needle), "i");
    const match = pattern.exec(text);
    if (!match) continue;
    if (firstStart === -1 || match.index < firstStart) {
      firstStart = match.index;
      firstEnd = match.index + match[0].length;
    }
  }
  let windowStart = 0;
  let windowEnd = Math.min(text.length, 240);
  if (firstStart !== -1) {
    windowStart = Math.max(0, firstStart - 80);
    windowEnd = Math.min(text.length, Math.max(firstEnd + 80, windowStart + maxSnippet));
    if (windowEnd - windowStart > maxSnippet) {
      windowEnd = windowStart + maxSnippet;
    }
  }
  const prefix = windowStart > 0 ? "…" : "";
  const suffix = windowEnd < text.length ? "…" : "";
  const windowText = `${prefix}${text.slice(windowStart, windowEnd)}${suffix}`;
  const rawRanges: Array<{ start: number; end: number }> = [];
  for (const needle of needles) {
    const pattern = new RegExp(escapeRegExp(needle), "gi");
    let match: RegExpExecArray | null;
    while (rawRanges.length < 200 && (match = pattern.exec(windowText))) {
      rawRanges.push({ start: match.index, end: match.index + match[0].length });
      if (match[0].length === 0) pattern.lastIndex += 1;
    }
  }
  rawRanges.sort((a, b) => a.start - b.start || a.end - b.end);
  const clippedRanges: Array<{ start: number; end: number }> = [];
  for (const range of rawRanges) {
    const last = clippedRanges[clippedRanges.length - 1];
    if (last && range.start <= last.end) {
      last.end = Math.max(last.end, range.end);
    } else {
      clippedRanges.push({ ...range });
    }
  }
  let html = "";
  let cursor = 0;
  for (const range of clippedRanges) {
    if (range.start > cursor) html += escapeHtmlText(windowText.slice(cursor, range.start));
    html += `<mark>${escapeHtmlText(windowText.slice(range.start, range.end))}</mark>`;
    cursor = range.end;
  }
  if (cursor < windowText.length) html += escapeHtmlText(windowText.slice(cursor));
  if (!html) html = escapeHtmlText(windowText);
  return { text: windowText, html, ranges: clippedRanges };
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const PART_PRUNE_CLASSES: LibraryPrunePartClass[] = [
  "thinking",
  "tool_call",
  "tool_output",
];

const SUBAGENT_CLEAR_KEEP_TYPES = new Set(["text", "file", "attachment"]);

const PRUNE_STUBS: Record<LibraryPrunePartClass, string> = {
  thinking: "[pruned thinking]",
  tool_call: "[pruned tool call]",
  tool_output: "[pruned tool output]",
};

function isThinkingPartType(type: string): boolean {
  return type === "reasoning" || type === "thinking";
}

function isToolPartType(type: string): boolean {
  return (
    type === "tool" ||
    type.startsWith("tool_") ||
    type.startsWith("tool-") ||
    type === "tool_result" ||
    type === "toolresult"
  );
}

function toolPartHasOutput(dataJson: string): boolean {
  try {
    const parsed = JSON.parse(dataJson) as Record<string, unknown> | null;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return false;
    return (
      Object.prototype.hasOwnProperty.call(parsed, "output") ||
      Object.prototype.hasOwnProperty.call(parsed, "content") ||
      Object.prototype.hasOwnProperty.call(parsed, "error") ||
      Object.prototype.hasOwnProperty.call(parsed, "result")
    );
  } catch {
    return false;
  }
}

function isPartPruneClass(value: string): value is LibraryPrunePartClass {
  return value === "thinking" || value === "tool_call" || value === "tool_output";
}

function isPruneClass(value: string): value is LibraryPruneClass {
  return (
    isPartPruneClass(value) ||
    value === "subagent_detail" ||
    value === "subagent_clear"
  );
}

type PruneAccumulator = {
  byClass: Record<LibraryPrunePartClass, number>;
  matchedParts: number;
  prunedParts: number;
  messageIds: Set<string>;
  sessionIds: Set<string>;
};

function emptyPruneAccumulator(): PruneAccumulator {
  return {
    byClass: { thinking: 0, tool_call: 0, tool_output: 0 },
    matchedParts: 0,
    prunedParts: 0,
    messageIds: new Set<string>(),
    sessionIds: new Set<string>(),
  };
}

function isTerminalImportStatus(status: ImportStatus): boolean {
  return (
    status === "completed" ||
    status === "partial" ||
    status === "failed" ||
    status === "canceled" ||
    status === "stalled"
  );
}

function rowToProject(row: ProjectRow): Project {
  const vendorMeta = parseJSON(row.vendorMetaJson);
  return {
    id: row.id,
    name: row.name,
    worktree: row.worktree,
    parentId: row.parentId ?? null,
    iconColor: row.iconColor,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    adapter: row.adapter ?? null,
    sourceId: row.sourceId ?? null,
    ...(vendorMeta ? { vendorMeta } : {}),
    ...(row.logicalId ? { logicalId: row.logicalId } : {}),
    ...(parseJSON(row.provenanceJson) ? { provenance: parseJSON(row.provenanceJson) as JsonObject } : {}),
  };
}

function rowToSession(
  row: SessionRow,
  project?: { name: string | null; worktree: string | null } | null,
): Session {
  const vendorMeta = parseJSON(row.vendorMetaJson);
  return {
    id: row.id,
    projectId: row.projectId,
    parentId: row.parentId,
    parentCallId: row.parentCallId,
    relation: row.relation,
    status: row.status,
    vendor: row.vendor,
    title: row.title,
    summary: row.summary,
    directory: row.directory,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    ...(row.sourcePath ? { sourcePath: row.sourcePath } : {}),
    ...(vendorMeta ? { vendorMeta } : {}),
    ...(row.logicalId ? { logicalId: row.logicalId } : {}),
    ...(row.lifecycle ? { lifecycle: row.lifecycle as SessionLifecycle } : {}),
    hidden: Boolean(row.hiddenAt),
    trashed: Boolean(row.trashedAt),
    starred: row.starred === 1,
    pinned: row.pinned === 1,
    ...(parseJSON(row.provenanceJson) ? { provenance: parseJSON(row.provenanceJson) as JsonObject } : {}),
    importId: row.importId ?? null,
    projectName: project?.name ?? null,
    projectWorktree: project?.worktree ?? null,
  };
}

function canonicalTextFromMessage(message: CanonicalMessage): string | null {
  for (const part of message.parts ?? []) {
    const record = part as unknown as JsonObject;
    if (record.type !== "text") continue;
    if (typeof record.text === "string" && record.text.trim()) return record.text;
  }
  return null;
}

function canonicalTitleFor(session: CanonicalSession, messages: CanonicalMessage[]): string | null {
  if (!isPlaceholderTitle(session.title)) return session.title ?? null;
  const userMessage = messages.find(
    (message) => String(message.role ?? "").toLowerCase() === "user",
  );
  if (userMessage) {
    const fromPart = titleFromText(canonicalTextFromMessage(userMessage));
    if (fromPart) return fromPart;
  }
  return titleFromText(session.summary) ?? session.title ?? null;
}

function rowToEvent(row: EventRow): SessionEvent {
  const vendorMeta = parseJSON(row.vendorMetaJson);
  return {
    id: row.id,
    sessionId: row.sessionId,
    ordinal: row.ordinal,
    kind: row.kind,
    createdAt: row.createdAt,
    data: parseJSON(row.dataJson) ?? {},
    ...(vendorMeta ? { vendorMeta } : {}),
  };
}

function rowToPart(row: PartRow): Part {
  const data = parseJSON(row.dataJson) ?? {};
  const part: Part = {
    ...data,
    id: row.id,
    type: row.type,
    ordinal: row.ordinal,
  };
  if (row.type === "text" || row.type === "reasoning") {
    if (typeof part.text !== "string") {
      part.text = row.textContent ?? "";
    }
  }
  if (row.type === "tool") {
    if (typeof part.name !== "string") part.name = row.toolName ?? "tool";
    if (part.callId === undefined && row.toolCallId !== null) part.callId = row.toolCallId;
  }
  if (row.assetSha256) {
    part.sha256 = row.assetSha256;
    const mime = typeof part.mime === "string" ? part.mime : null;
    if (mime && mime.startsWith("image/")) {
      part.hasImage = true;
    }
  }
  return part;
}

function rowToMessage(row: MessageRow, parts: Part[]): Message {
  const vendorMeta = parseJSON(row.vendorMetaJson);
  const usage = parseJSON(row.usageJson);
  return {
    id: row.id,
    sessionId: row.sessionId,
    parentId: row.parentId,
    ordinal: row.ordinal,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    role: row.role,
    kind: row.kind,
    modelId: row.modelId,
    providerId: row.providerId,
    agent: row.agent,
    usage,
    parts,
    ...(vendorMeta ? { vendorMeta } : {}),
  };
}

function rowToAsset(row: AssetRow, includeData: boolean): StoredAsset {
  let data: Uint8Array | undefined;
  if (includeData && row.storagePath && existsSync(row.storagePath)) {
    data = new Uint8Array(readFileSync(row.storagePath));
  }
  return {
    sha256: row.sha256,
    mime: row.mime,
    size: row.size,
    ext: row.ext,
    name: row.name,
    storagePath: row.storagePath,
    ...(data ? { data } : {}),
  };
}

function extractPartText(part: CanonicalPart): string | null {
  const type = part.type;
  if (type === "text" || type === "reasoning") {
    return typeof part.text === "string" ? part.text : null;
  }
  if (type === "tool") {
    const pieces = [
      typeof part.name === "string" ? part.name : "",
      stringifyValue(part.input),
      stringifyValue(part.output),
      stringifyValue(part.content),
      stringifyValue(part.error),
    ].filter(Boolean);
    return pieces.length ? pieces.join("\n") : null;
  }
  if (type === "file" || type === "attachment") {
    return typeof part.name === "string" ? part.name : null;
  }
  const record = part as Record<string, unknown>;
  const pieces: string[] = [];
  if (typeof record.text === "string" && record.text) pieces.push(record.text);
  if (typeof record.summary === "string" && record.summary) pieces.push(record.summary);
  if (Array.isArray(record.files)) {
    const files = record.files.filter((item): item is string => typeof item === "string");
    if (files.length) pieces.push(files.join("\n"));
  }
  return pieces.length ? pieces.join("\n") : null;
}

function extractPartAssetSha(part: CanonicalPart): string | null {
  if (part.type !== "file" && part.type !== "attachment") return null;
  const raw = typeof part.sha256 === "string" ? part.sha256.trim().toLowerCase() : "";
  return SHA256_RE.test(raw) ? raw : null;
}

function batchInsert<T>(rows: T[], insertFn: (chunk: T[]) => void): void {
  for (let i = 0; i < rows.length; i += INSERT_BATCH_SIZE) {
    insertFn(rows.slice(i, i + INSERT_BATCH_SIZE));
  }
}

function buildProjectRows(
  packId: string,
  projects: CanonicalProject[],
  existingProjectIds: Map<string, string>,
): { rows: ProjectInsert[]; idMap: Map<string, string> } {
  const idMap = new Map<string, string>();
  const rows: ProjectInsert[] = [];
  const seenLogicalIds = new Map<string, string>();
  for (const project of projects) {
    const logicalId = project.logicalId ?? project.id;
    const existingId = existingProjectIds.get(logicalId) ?? seenLogicalIds.get(logicalId);
    if (existingId) {
      idMap.set(project.id, existingId);
      continue;
    }
    const mappedId = `${packId}:proj:${project.id}`;
    idMap.set(project.id, mappedId);
    seenLogicalIds.set(logicalId, mappedId);
    rows.push({
      id: mappedId,
      packId,
      vendorProjectId: project.id,
      logicalId,
      name: project.name,
      worktree: project.worktree,
      iconColor: project.iconColor ?? null,
      createdAt: parseTimestamp(project.createdAt),
      updatedAt: parseTimestamp(project.updatedAt),
      vendorMetaJson: serializeJson(project.vendorMeta),
      provenanceJson: serializeJson(project.provenance),
    });
  }
  return { rows, idMap };
}

function buildSessionRows(
  packId: string,
  entries: Array<{
    session: CanonicalSession;
    events: CanonicalEvent[];
    messages: CanonicalMessage[];
  }>,
  projectIdMap: Map<string, string>,
): { rows: SessionInsert[]; idMap: Map<string, string> } {
  const idMap = new Map<string, string>();
  for (const entry of entries) {
    idMap.set(entry.session.id, `${packId}:ses:${entry.session.id}`);
  }
  const importedAt = new Date().toISOString();
  const rows: SessionInsert[] = entries.map(({ session, messages }) => ({
    id: idMap.get(session.id) ?? `${packId}:ses:${session.id}`,
    packId,
    projectId: session.projectId ? (projectIdMap.get(session.projectId) ?? null) : null,
    parentId: session.parentId ? (idMap.get(session.parentId) ?? session.parentId) : null,
    parentCallId: session.parentCallId ?? null,
    relation: session.relation ?? null,
    title: canonicalTitleFor(session, messages),
    summary: session.summary ?? null,
    directory: session.directory ?? null,
    status: session.status ?? null,
    vendor: session.vendor,
    sourcePath: session.sourcePath ?? null,
    createdAt: parseTimestamp(session.createdAt),
    updatedAt: parseTimestamp(session.updatedAt),
    vendorMetaJson: serializeJson(session.vendorMeta),
    logicalId: session.logicalId ?? `${session.vendor}:${session.id}`,
    originVendorSessionId: session.id,
    originVendorProjectId: session.projectId ?? null,
    adapter: session.vendor,
    sourceId: typeof session.provenance?.sourceId === "string" ? session.provenance.sourceId : null,
    provenanceJson: serializeJson(session.provenance),
    lifecycle: session.lifecycle ?? "imported",
    hiddenAt: session.hidden ? Date.now() : null,
    trashedAt: session.trashed ? Date.now() : null,
    starred: session.starred ? 1 : 0,
    pinned: session.pinned ? 1 : 0,
    importedAt,
  }));
  return { rows, idMap };
}

function buildEventRows(
  packId: string,
  entries: Array<{ session: CanonicalSession; events: CanonicalEvent[] }>,
  sessionIdMap: Map<string, string>,
): EventInsert[] {
  const rows: EventInsert[] = [];
  const seenIds = new Set<string>();
  for (const { session, events } of entries) {
    const mappedSessionId = sessionIdMap.get(session.id) ?? `${packId}:ses:${session.id}`;
    for (let i = 0; i < events.length; i += 1) {
      const event = events[i];
      const baseId = `${packId}:evt:${session.id}:${event.id || i}`;
      const id = seenIds.has(baseId) ? `${baseId}:${i}` : baseId;
      seenIds.add(id);
      rows.push({
        id,
        packId,
        sessionId: mappedSessionId,
        ordinal: event.ordinal ?? i,
        kind: event.kind,
        createdAt: parseTimestamp(event.createdAt),
        dataJson: serializeJson(event.data) ?? "{}",
        vendorMetaJson: serializeJson(event.vendorMeta),
      });
    }
  }
  return rows;
}

function buildMessageAndPartRows(
  packId: string,
  entries: Array<{ session: CanonicalSession; messages: CanonicalMessage[] }>,
  sessionIdMap: Map<string, string>,
): { messageRows: MessageInsert[]; partRows: PartInsert[] } {
  const messageRows: MessageInsert[] = [];
  const partRows: PartInsert[] = [];
  const globalMessageIdMap = new Map<string, string>();
  const sessionMessageMaps = new Map<string, Map<string, string>>();

  for (const { session, messages } of entries) {
    const msgMap = new Map<string, string>();
    for (let i = 0; i < messages.length; i += 1) {
      const msg = messages[i];
      const mappedId = `${packId}:msg:${session.id}:${msg.id || i}`;
      msgMap.set(msg.id, mappedId);
      if (!globalMessageIdMap.has(msg.id)) {
        globalMessageIdMap.set(msg.id, mappedId);
      }
    }
    sessionMessageMaps.set(session.id, msgMap);
  }

  for (const { session, messages } of entries) {
    const mappedSessionId = sessionIdMap.get(session.id) ?? `${packId}:ses:${session.id}`;
    const msgMap = sessionMessageMaps.get(session.id) ?? new Map<string, string>();
    const seenPartIds = new Set<string>();

    for (let i = 0; i < messages.length; i += 1) {
      const msg = messages[i];
      const mappedMessageId = msgMap.get(msg.id) ?? `${packId}:msg:${session.id}:${msg.id || i}`;
      const mappedParentId = msg.parentId
        ? (msgMap.get(msg.parentId) ?? globalMessageIdMap.get(msg.parentId) ?? null)
        : null;

      messageRows.push({
        id: mappedMessageId,
        packId,
        sessionId: mappedSessionId,
        parentId: mappedParentId,
        ordinal: msg.ordinal ?? i,
        role: msg.role ?? null,
        kind: msg.kind,
        modelId: msg.modelId ?? null,
        providerId: msg.providerId ?? null,
        agent: msg.agent ?? null,
        usageJson: serializeJson(msg.usage),
        createdAt: parseTimestamp(msg.createdAt),
        updatedAt: parseTimestamp(msg.updatedAt),
        vendorMetaJson: serializeJson(msg.vendorMeta),
      });

      const msgParts = Array.isArray(msg.parts) ? msg.parts : [];
      for (let j = 0; j < msgParts.length; j += 1) {
        const part = msgParts[j];
        const rawPartId = typeof part.id === "string" && part.id ? part.id : String(j);
        const basePartId = `${packId}:prt:${session.id}:${msg.id || i}:${rawPartId}`;
        const mappedPartId = seenPartIds.has(basePartId) ? `${basePartId}:${j}` : basePartId;
        seenPartIds.add(mappedPartId);

        partRows.push({
          id: mappedPartId,
          packId,
          messageId: mappedMessageId,
          sessionId: mappedSessionId,
          ordinal: j,
          type: part.type,
          textContent: extractPartText(part),
          toolCallId: part.type === "tool" && typeof part.callId === "string" ? part.callId : null,
          toolName: part.type === "tool" && typeof part.name === "string" ? part.name : null,
          assetSha256: extractPartAssetSha(part),
          dataJson: serializeJson(part) ?? "{}",
        });
      }
    }
  }

  return { messageRows, partRows };
}

function normalizePackRows(
  packId: string,
  pack: DecodedPack,
  filename: string,
  sourceMeta: JsonObject | undefined,
  existingProjectIds: Map<string, string>,
): NormalizedPackRows {
  const entries = Array.from(pack.sessions.values());
  const { rows: projectRows, idMap: projectIdMap } = buildProjectRows(
    packId,
    pack.projects,
    existingProjectIds,
  );
  const { rows: sessionRows, idMap: sessionIdMap } = buildSessionRows(
    packId,
    entries,
    projectIdMap,
  );
  const eventRows = buildEventRows(packId, entries, sessionIdMap);
  const { messageRows, partRows } = buildMessageAndPartRows(packId, entries, sessionIdMap);

  const packRow: PackInsert = {
    id: packId,
    hash: pack.rawHash,
    filename,
    profile: pack.manifest.profile,
    container: pack.manifest.container,
    formatVersion: pack.manifest.formatVersion,
    schemaVersion: pack.manifest.schemaVersion,
    scope: pack.manifest.scope,
    vendorsJson: JSON.stringify(pack.manifest.source.vendors ?? []),
    projectCount: pack.projects.length,
    sessionCount: sessionRows.length,
    messageCount: messageRows.length,
    eventCount: eventRows.length,
    assetCount: pack.assets.size,
    byteSize: pack.byteSize,
    importedAt: new Date().toISOString(),
    sourceMetaJson: serializeJson(sourceMeta ?? {}) ?? "{}",
    origin: typeof sourceMeta?.origin === "string" ? sourceMeta.origin : "import",
    cleanupJson: serializeJson(pack.manifest.cleanup),
  };

  return { packRow, projectRows, sessionRows, eventRows, messageRows, partRows };
}

function buildSearchWhereClause(
  escapedQuery: string,
  scope: Scope,
  projectId?: string,
): { whereSql: string; params: string[] } {
  const clauses: string[] = [];
  const params: string[] = [];

  if (projectId !== undefined) {
    clauses.push("s.project_id = ?");
    params.push(projectId);
  }

  if (scope === "user") {
    clauses.push(
      "s.id IN (SELECT session_id FROM messages_fts WHERE messages_fts MATCH ? AND role = 'user')",
    );
    params.push(escapedQuery);
  } else if (scope === "assistant") {
    clauses.push(
      "s.id IN (SELECT session_id FROM messages_fts WHERE messages_fts MATCH ? AND role = 'assistant')",
    );
    params.push(escapedQuery);
  } else {
    clauses.push(`(
      s.id IN (SELECT session_id FROM sessions_fts WHERE sessions_fts MATCH ?)
      OR s.project_id IN (SELECT project_id FROM projects_fts WHERE projects_fts MATCH ?)
      OR s.id IN (SELECT session_id FROM messages_fts WHERE messages_fts MATCH ?)
    )`);
    params.push(escapedQuery, escapedQuery, escapedQuery);
  }

  return { whereSql: clauses.join(" AND "), params };
}

type RawSessionJoinRow = {
  id: string;
  pack_id: string;
  project_id: string | null;
  parent_id: string | null;
  parent_call_id: string | null;
  relation: string | null;
  title: string | null;
  summary: string | null;
  directory: string | null;
  status: string | null;
  vendor: string;
  source_path: string | null;
  created_at: number | null;
  updated_at: number | null;
  vendor_meta_json: string | null;
  logical_id?: string | null;
  lifecycle?: string | null;
  hidden_at?: number | null;
  trashed_at?: number | null;
  starred?: number | null;
  pinned?: number | null;
  provenance_json?: string | null;
  import_id?: string | null;
  project_name: string | null;
  project_worktree: string | null;
};

function rawJoinRowToSession(row: RawSessionJoinRow): Session {
  const vendorMeta = parseJSON(row.vendor_meta_json);
  return {
    id: row.id,
    projectId: row.project_id,
    parentId: row.parent_id,
    parentCallId: row.parent_call_id,
    relation: row.relation,
    status: row.status,
    vendor: row.vendor,
    title: row.title,
    summary: row.summary,
    directory: row.directory,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    ...(row.source_path ? { sourcePath: row.source_path } : {}),
    ...(vendorMeta ? { vendorMeta } : {}),
    ...(row.logical_id ? { logicalId: row.logical_id } : {}),
    ...(row.lifecycle ? { lifecycle: row.lifecycle as SessionLifecycle } : {}),
    hidden: Boolean(row.hidden_at),
    trashed: Boolean(row.trashed_at),
    starred: row.starred === 1,
    pinned: row.pinned === 1,
    ...(parseJSON(row.provenance_json ?? null) ? { provenance: parseJSON(row.provenance_json ?? null) as JsonObject } : {}),
    importId: row.import_id ?? null,
    projectName: row.project_name ?? null,
    projectWorktree: row.project_worktree ?? null,
  };
}

export class DrizzleLibraryStore implements LibraryStore {
  readonly id = "library";
  readonly label = "App Library";
  readonly kind = "library" as const;
  readonly source: SourceDescriptor;
  readonly capabilities: Capabilities = { ...LIBRARY_CAPABILITIES };
  readonly dbPath: string;
  readonly assetsDir: string;

  private readonly sqlite: Database;
  private readonly db: BunSQLiteDatabase<typeof schema>;

  constructor(dbPath: string, options?: { assetsDir?: string; migrationsFolder?: string }) {
    this.dbPath = resolve(dbPath);
    const baseDir = dirname(this.dbPath);
    this.assetsDir = resolve(options?.assetsDir ?? join(baseDir, "assets"));
    this.source = { kind: "library", path: this.dbPath };

    mkdirSync(baseDir, { recursive: true });
    mkdirSync(this.assetsDir, { recursive: true });

    this.sqlite = new Database(this.dbPath);
    this.sqlite.exec(
      "PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA recursive_triggers = ON; PRAGMA busy_timeout = 5000;",
    );

    this.db = drizzle(this.sqlite, { schema });
    const migrationsFolder = options?.migrationsFolder ?? join(import.meta.dir, "migrations");
    migrate(this.db, { migrationsFolder });
    ensureFtsTables(this.sqlite);
    this.seedBuiltinPresets();
    this.backfillImportTags();
  }

  private backfillImportTags(): void {
    const flag = this.db
      .select({ key: schema.settings.key })
      .from(schema.settings)
      .where(eq(schema.settings.key, "import_tags_backfilled_v1"))
      .get();
    if (flag) return;
    const sessionColumns = this.sqlite.query("PRAGMA table_info(sessions)").all() as Array<{
      name: string;
    }>;
    if (!sessionColumns.some((column) => column.name === "import_id")) return;
    const rows = this.sqlite
      .query(
        `SELECT id, logical_id, vendor, import_id FROM sessions WHERE import_id IS NOT NULL AND trim(import_id) <> ''`,
      )
      .all() as Array<{
      id: string;
      logical_id: string | null;
      vendor: string;
      import_id: string;
    }>;
    this.sqlite.transaction(() => {
      for (const row of rows) {
        const logicalId = row.logical_id ?? `${row.vendor}:${row.id}`;
        this.attachSessionTag(logicalId, importTagFor(row.import_id, row.vendor));
      }
      this.db
        .insert(schema.settings)
        .values({
          key: "import_tags_backfilled_v1",
          value: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        })
        .onConflictDoNothing()
        .run();
    })();
  }

  private seedBuiltinPresets(): void {
    const now = new Date().toISOString();
    for (const preset of BUILTIN_CLEANUP_PRESETS) {
      this.db
        .insert(schema.cleanupPresets)
        .values({
          id: preset.id,
          name: preset.name,
          description: preset.description,
          version: preset.version,
          rulesJson: serializeJson(preset.rules) ?? "{}",
          builtin: 1,
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoNothing()
        .run();
    }
  }

  private visibilitySql(alias: string, query?: { includeHidden?: boolean; includeTrashed?: boolean; includePurged?: boolean }): string {
    const clauses: string[] = [];
    if (!query?.includeHidden) clauses.push("sm.hidden = 1");
    if (!query?.includeTrashed) clauses.push("sm.trashed = 1");
    if (!query?.includePurged) clauses.push("sm.lifecycle = 'purged'");
    if (!clauses.length) return "1 = 1";
    const logical = `COALESCE(${alias}.logical_id, ${alias}.vendor || ':' || ${alias}.id)`;
    return `NOT EXISTS (SELECT 1 FROM session_metadata sm WHERE sm.logical_session_id = ${logical} AND (${clauses.join(" OR ")}))`;
  }

  private metadataWithTags(row: typeof schema.sessionMetadata.$inferSelect | undefined, tags: string[]): LibrarySessionMetadata | null {
    if (!row) return null;
    return {
      logicalSessionId: row.logicalSessionId,
      starred: row.starred === 1,
      pinned: row.pinned === 1,
      hidden: row.hidden === 1,
      trashed: row.trashed === 1,
      lifecycle: row.lifecycle as SessionLifecycle,
      note: row.note,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      tags,
      provenance: parseJSON(row.provenanceJson) ?? {},
    };
  }

  private metadataFor(
    logicalSessionId: string,
    row: typeof schema.sessionMetadata.$inferSelect | undefined,
    tags: string[],
  ): LibrarySessionMetadata | null {
    const meta = this.metadataWithTags(row, tags);
    if (meta) return meta;
    if (!tags.length) return null;
    const now = new Date().toISOString();
    return {
      logicalSessionId,
      starred: false,
      pinned: false,
      hidden: false,
      trashed: false,
      lifecycle: "imported",
      note: null,
      createdAt: now,
      updatedAt: now,
      tags,
      provenance: {},
    };
  }

  private tagsByLogicalId(): Map<string, string[]> {
    const rows = this.sqlite
      .query(
        `SELECT st.logical_session_id AS logical_id, t.name AS name
         FROM session_tags st INNER JOIN tags t ON t.id = st.tag_id
         ORDER BY t.name ASC`,
      )
      .all() as Array<{ logical_id: string; name: string }>;
    const map = new Map<string, string[]>();
    for (const row of rows) {
      const list = map.get(row.logical_id) ?? [];
      list.push(row.name);
      map.set(row.logical_id, list);
    }
    return map;
  }

  private decorateSessions(sessions: Session[]): Session[] {
    if (!sessions.length) return sessions;
    const tagsMap = this.tagsByLogicalId();
    const metadataRows = this.db.select().from(schema.sessionMetadata).all();
    const metadataMap = new Map<string, LibrarySessionMetadata>();
    for (const row of metadataRows) {
      const meta = this.metadataFor(row.logicalSessionId, row, tagsMap.get(row.logicalSessionId) ?? []);
      if (meta) metadataMap.set(row.logicalSessionId, meta);
    }
    for (const [logicalId, tags] of tagsMap.entries()) {
      if (metadataMap.has(logicalId)) continue;
      const meta = this.metadataFor(logicalId, undefined, tags);
      if (meta) metadataMap.set(logicalId, meta);
    }
    const sessionIds = Array.from(new Set(sessions.map((session) => session.id)));
    const sizeMap = new Map<string, number>();
    if (sessionIds.length) {
      const placeholders = sessionIds.map(() => "?").join(",");
      const sizeRows = this.sqlite
        .query(
          `SELECT session_id AS session_id,
                  CAST(COALESCE(SUM(
                    COALESCE(LENGTH(CAST(text_content AS BLOB)), 0) +
                    COALESCE(LENGTH(CAST(data_json AS BLOB)), 0)
                  ), 0) AS INTEGER) AS bytes
           FROM parts
           WHERE session_id IN (${placeholders})
           GROUP BY session_id`,
        )
        .all(...sessionIds) as Array<{ session_id: string; bytes: number }>;
      for (const row of sizeRows) {
        sizeMap.set(row.session_id, Number(row.bytes) || 0);
      }
    }
    return sessions.map((session) => {
      let resolved = session;
      if (isPlaceholderTitle(resolved.title)) {
        const fallback = this.lookupSessionTitle(resolved.id);
        if (fallback) resolved = { ...resolved, title: fallback };
      }
      return {
        ...this.applyMetaToSession(resolved, metadataMap),
        byteSize: sizeMap.get(resolved.id) ?? 0,
      };
    });
  }

  private lookupSessionTitle(sessionId: string): string | null {
    try {
      const row = this.sqlite
        .query(
          `SELECT p.text_content AS text
           FROM messages m
           INNER JOIN parts p ON p.message_id = m.id
           WHERE m.session_id = ?
             AND lower(coalesce(m.role, '')) = 'user'
             AND p.type = 'text'
             AND p.text_content IS NOT NULL
             AND trim(p.text_content) <> ''
           ORDER BY m.ordinal ASC, p.ordinal ASC
           LIMIT 1`,
        )
        .get(sessionId) as { text: string | null } | null;
      return titleFromText(row?.text);
    } catch {
      return null;
    }
  }

  private applyMetaToSession(session: Session, metadataMap: Map<string, LibrarySessionMetadata>): Session {
    const logicalId = session.logicalId ?? `${session.vendor}:${session.id}`;
    const meta = metadataMap.get(logicalId);
    if (!meta) return { ...session, logicalId };
    return {
      ...session,
      logicalId,
      lifecycle: meta.lifecycle,
      hidden: meta.hidden,
      trashed: meta.trashed,
      starred: meta.starred,
      pinned: meta.pinned,
      tags: meta.tags,
      provenance: meta.provenance,
    };
  }

  async listPacks(): Promise<LibraryPackRecord[]> {
    const rows = this.db.select().from(schema.packs).orderBy(desc(schema.packs.importedAt)).all();
    return rows.map(rowToPack);
  }

  async getPack(packId: string): Promise<LibraryPackRecord | null> {
    const row = this.db.select().from(schema.packs).where(eq(schema.packs.id, packId)).get();
    return row ? rowToPack(row) : null;
  }

  async findPackByHash(hash: string): Promise<LibraryPackRecord | null> {
    const row = this.db.select().from(schema.packs).where(eq(schema.packs.hash, hash)).get();
    return row ? rowToPack(row) : null;
  }

  private stageAssetsToDisk(assets: DecodedPack["assets"]): {
    assetRows: (typeof schema.assets.$inferInsert)[];
    writtenPaths: string[];
  } {
    const assetRows: (typeof schema.assets.$inferInsert)[] = [];
    const writtenPaths: string[] = [];
    const now = new Date().toISOString();

    for (const [rawSha, asset] of assets.entries()) {
      const sha256 = sanitizeSha256(rawSha);
      const ext = sanitizeExt(asset.ext, asset.mime, asset.name);
      const storagePath = resolveSafeAssetPath(this.assetsDir, sha256, ext);

      if (!existsSync(storagePath)) {
        writeFileSync(storagePath, asset.data);
        writtenPaths.push(storagePath);
      }

      assetRows.push({
        sha256,
        mime: asset.mime || "application/octet-stream",
        size: asset.data.byteLength,
        ext,
        name: asset.name ?? null,
        storagePath,
        createdAt: now,
      });
    }

    return { assetRows, writtenPaths };
  }

  async importDecodedPack(
    pack: DecodedPack,
    filename: string,
    sourceMeta?: JsonObject,
  ): Promise<{ pack: LibraryPackRecord; deduplicated: boolean }> {
    const existing = await this.findPackByHash(pack.rawHash);
    if (existing) {
      return { pack: existing, deduplicated: true };
    }

    const packId = newId("pack");
    const existingProjectIds = new Map<string, string>();
    const existingProjectRows = this.sqlite
      .query(
        "SELECT id, logical_id FROM projects WHERE logical_id IS NOT NULL ORDER BY rowid ASC",
      )
      .all() as Array<{ id: string; logical_id: string }>;
    for (const row of existingProjectRows) {
      if (!existingProjectIds.has(row.logical_id)) {
        existingProjectIds.set(row.logical_id, row.id);
      }
    }
    const normalized = normalizePackRows(packId, pack, filename, sourceMeta, existingProjectIds);
    const { assetRows, writtenPaths } = this.stageAssetsToDisk(pack.assets);

    try {
      this.sqlite.transaction(() => {
        this.db.insert(schema.packs).values(normalized.packRow).run();
        batchInsert(assetRows, (chunk) => {
          this.db.insert(schema.assets).values(chunk).onConflictDoNothing().run();
        });
        batchInsert(normalized.projectRows, (chunk) => {
          this.db.insert(schema.projects).values(chunk).run();
        });
        batchInsert(normalized.sessionRows, (chunk) => {
          this.db.insert(schema.sessions).values(chunk).run();
        });
        batchInsert(normalized.eventRows, (chunk) => {
          this.db.insert(schema.events).values(chunk).run();
        });
        batchInsert(normalized.messageRows, (chunk) => {
          this.db.insert(schema.messages).values(chunk).run();
        });
        batchInsert(normalized.partRows, (chunk) => {
          this.db.insert(schema.parts).values(chunk).run();
        });
        this.seedSessionMetadata(normalized.sessionRows);
      })();
    } catch (error) {
      for (const path of writtenPaths) {
        try {
          unlinkSync(path);
        } catch {
          // ignore cleanup failure
        }
      }
      throw error;
    }

    const saved = await this.getPack(packId);
    if (!saved) {
      throw new Error(`Failed to reload imported pack ${packId}`);
    }
    return { pack: saved, deduplicated: false };
  }

  private seedSessionMetadata(rows: SessionInsert[]): void {
    const now = new Date().toISOString();
    const seen = new Set<string>();
    for (const row of rows) {
      const logicalId = row.logicalId;
      if (!logicalId || seen.has(logicalId)) continue;
      seen.add(logicalId);
      this.db
        .insert(schema.sessionMetadata)
        .values({
          logicalSessionId: logicalId,
          starred: row.starred ?? 0,
          pinned: row.pinned ?? 0,
          hidden: row.hiddenAt ? 1 : 0,
          trashed: row.trashedAt ? 1 : 0,
          lifecycle: row.lifecycle ?? "imported",
          note: null,
          provenanceJson: row.provenanceJson ?? "{}",
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoNothing()
        .run();
    }
  }

  private ensureTagSync(name: string): string {
    const existing = this.db
      .select({ id: schema.tags.id })
      .from(schema.tags)
      .where(eq(schema.tags.name, name))
      .get();
    if (existing) return existing.id;
    const id = newId("tag");
    this.db
      .insert(schema.tags)
      .values({ id, name, color: null, createdAt: new Date().toISOString() })
      .run();
    return id;
  }

  private attachSessionTag(logicalId: string, name: string): void {
    const tagId = this.ensureTagSync(name);
    this.db
      .insert(schema.sessionTags)
      .values({ tagId, logicalSessionId: logicalId, createdAt: new Date().toISOString() })
      .onConflictDoNothing()
      .run();
  }

  async deletePack(
    packId: string,
    hooks?: LibraryTaskHooks,
  ): Promise<{ deleted: boolean; removedSessions: number }> {
    const existing = this.db.select().from(schema.packs).where(eq(schema.packs.id, packId)).get();
    if (!existing) {
      return { deleted: false, removedSessions: 0 };
    }
    const sessionRows = this.db
      .select({ id: schema.sessions.id })
      .from(schema.sessions)
      .where(eq(schema.sessions.packId, packId))
      .all();
    const sessionIds = sessionRows.map((row) => row.id);
    let removedSessions = sessionIds.length;
    if (sessionIds.length) {
      const removed = await this.deleteSessions(sessionIds, hooks);
      removedSessions = removed.removedSessions;
    }
    // The pack may already be removed by deleteSessions when its last session
    // went away. Clean up empty packs explicitly as well.
    const stillThere = this.db
      .select({ id: schema.packs.id })
      .from(schema.packs)
      .where(eq(schema.packs.id, packId))
      .get();
    if (stillThere) {
      const candidateAssets = this.db
        .selectDistinct({ sha256: schema.parts.assetSha256 })
        .from(schema.parts)
        .where(eq(schema.parts.packId, packId))
        .all()
        .map((row) => row.sha256)
        .filter((sha): sha is string => typeof sha === "string" && SHA256_RE.test(sha));
      this.sqlite.transaction(() => {
        deletePackFtsEntries(this.sqlite, packId);
        this.db.delete(schema.packRetention).where(eq(schema.packRetention.packId, packId)).run();
        this.db.delete(schema.packs).where(eq(schema.packs.id, packId)).run();
      })();
      await this.pruneOrphanedAssets(candidateAssets, hooks);
    }
    return { deleted: true, removedSessions };
  }

  async setPackCleanup(
    packId: string,
    cleanup: CleanupTransformSummary,
  ): Promise<boolean> {
    const existing = this.db
      .select({ id: schema.packs.id })
      .from(schema.packs)
      .where(eq(schema.packs.id, packId))
      .get();
    if (!existing) return false;
    this.db
      .update(schema.packs)
      .set({ cleanupJson: serializeJson(cleanup) ?? null })
      .where(eq(schema.packs.id, packId))
      .run();
    return true;
  }

  async deleteSessions(
    sessionIds: string[],
    hooks?: LibraryTaskHooks,
  ): Promise<{ removedSessions: number; assets?: number }> {
    const requested = Array.from(
      new Set(sessionIds.filter((id): id is string => typeof id === "string" && id.length > 0)),
    );
    if (!requested.length) return { removedSessions: 0 };

    const allSessions = this.db
      .select({
        id: schema.sessions.id,
        parentId: schema.sessions.parentId,
        packId: schema.sessions.packId,
        logicalId: schema.sessions.logicalId,
        originVendorSessionId: schema.sessions.originVendorSessionId,
      })
      .from(schema.sessions)
      .all();
    const byId = new Map<string, (typeof allSessions)[number]>();
    const childrenByParent = new Map<string, string[]>();
    for (const row of allSessions) {
      byId.set(row.id, row);
      if (row.parentId) {
        const children = childrenByParent.get(row.parentId) ?? [];
        children.push(row.id);
        childrenByParent.set(row.parentId, children);
      }
    }

    const requestedSet = new Set(requested);
    const toDelete = new Set<string>();
    const queue: string[] = [];
    for (const row of allSessions) {
      const matches =
        requestedSet.has(row.id) ||
        (row.logicalId !== null && requestedSet.has(row.logicalId)) ||
        (row.originVendorSessionId !== null && requestedSet.has(row.originVendorSessionId));
      if (matches && !toDelete.has(row.id)) {
        toDelete.add(row.id);
        queue.push(row.id);
      }
    }
    while (queue.length) {
      const current = queue.shift() as string;
      for (const child of childrenByParent.get(current) ?? []) {
        if (toDelete.has(child)) continue;
        toDelete.add(child);
        queue.push(child);
      }
    }
    if (!toDelete.size) return { removedSessions: 0 };

    const deleteIds = Array.from(toDelete);
    const affectedPacks = new Set<string>();
    for (const id of deleteIds) {
      const row = byId.get(id);
      if (row?.packId) affectedPacks.add(row.packId);
    }

    // Collect candidate asset hashes in bounded chunks so this never
    // materialises a huge IN (...) query in one go.
    const candidateAssets: string[] = [];
    for (let i = 0; i < deleteIds.length; i += 200) {
      hooks?.throwIfCanceled?.();
      const chunk = deleteIds.slice(i, i + 200);
      const rows = this.db
        .selectDistinct({ sha256: schema.parts.assetSha256 })
        .from(schema.parts)
        .where(inArray(schema.parts.sessionId, chunk))
        .all();
      for (const row of rows) {
        if (typeof row.sha256 === "string" && SHA256_RE.test(row.sha256)) {
          candidateAssets.push(row.sha256);
        }
      }
      await yieldToEventLoop();
    }

    const deleteBatchSize = 500;
    let deletedSessions = 0;
    for (const sessionId of deleteIds) {
      hooks?.throwIfCanceled?.();
      // Delete parts first in bounded batches; FTS triggers use rowid lookups.
      while (true) {
        hooks?.throwIfCanceled?.();
        const result = this.sqlite
          .query(
            "DELETE FROM parts WHERE id IN (SELECT id FROM parts WHERE session_id = ? LIMIT ?)",
          )
          .run(sessionId, deleteBatchSize);
        if (Number(result.changes ?? 0) === 0) break;
        await this.reportDeleteProgress(hooks, deletedSessions, deleteIds.length, "Deleting parts");
        await yieldToEventLoop();
      }
      while (true) {
        hooks?.throwIfCanceled?.();
        const result = this.sqlite
          .query(
            "DELETE FROM messages WHERE id IN (SELECT id FROM messages WHERE session_id = ? LIMIT ?)",
          )
          .run(sessionId, deleteBatchSize);
        if (Number(result.changes ?? 0) === 0) break;
        await yieldToEventLoop();
      }
      while (true) {
        hooks?.throwIfCanceled?.();
        const result = this.sqlite
          .query(
            "DELETE FROM events WHERE id IN (SELECT id FROM events WHERE session_id = ? LIMIT ?)",
          )
          .run(sessionId, deleteBatchSize);
        if (Number(result.changes ?? 0) === 0) break;
        await yieldToEventLoop();
      }
      this.sqlite.query("DELETE FROM sessions WHERE id = ?").run(sessionId);
      deletedSessions += 1;
      await this.reportDeleteProgress(
        hooks,
        deletedSessions,
        deleteIds.length,
        "Deleting sessions",
      );
      await yieldToEventLoop();
    }

    for (const packId of affectedPacks) {
      hooks?.throwIfCanceled?.();
      const sessionCount = Number(
        (
          this.sqlite
            .query("SELECT count(*) AS count FROM sessions WHERE pack_id = ?")
            .get(packId) as { count: number }
        ).count,
      );
      if (sessionCount === 0) {
        deletePackFtsEntries(this.sqlite, packId);
        this.db.delete(schema.packRetention).where(eq(schema.packRetention.packId, packId)).run();
        this.db.delete(schema.packs).where(eq(schema.packs.id, packId)).run();
        await yieldToEventLoop();
        continue;
      }
      const messageCount = Number(
        (
          this.sqlite
            .query("SELECT count(*) AS count FROM messages WHERE pack_id = ?")
            .get(packId) as { count: number }
        ).count,
      );
      const eventCount = Number(
        (
          this.sqlite
            .query("SELECT count(*) AS count FROM events WHERE pack_id = ?")
            .get(packId) as { count: number }
        ).count,
      );
      const assetCount = Number(
        (
          this.sqlite
            .query(
              "SELECT count(DISTINCT asset_sha256) AS count FROM parts WHERE pack_id = ? AND asset_sha256 IS NOT NULL",
            )
            .get(packId) as { count: number }
        ).count,
      );
      this.db
        .update(schema.packs)
        .set({ sessionCount, messageCount, eventCount, assetCount })
        .where(eq(schema.packs.id, packId))
        .run();
      await yieldToEventLoop();
    }

    const assets = await this.pruneOrphanedAssets(candidateAssets, hooks);
    return { removedSessions: deleteIds.length, assets };
  }

  private async reportDeleteProgress(
    hooks: LibraryTaskHooks | undefined,
    progress: number,
    total: number,
    message: string,
  ): Promise<void> {
    await hooks?.onProgress?.({ progress, total, message });
  }

  private async pruneOrphanedAssets(
    candidateShas: string[],
    hooks?: LibraryTaskHooks,
  ): Promise<number> {
    let removed = 0;
    let processed = 0;
    for (const sha of candidateShas) {
      processed += 1;
      if (processed % 20 === 0) {
        hooks?.throwIfCanceled?.();
        await yieldToEventLoop();
      }
      const stillUsed = this.db
        .select({ id: schema.parts.id })
        .from(schema.parts)
        .where(eq(schema.parts.assetSha256, sha))
        .limit(1)
        .get();
      if (stillUsed) continue;

      const assetRow = this.db
        .select()
        .from(schema.assets)
        .where(eq(schema.assets.sha256, sha))
        .get();
      if (!assetRow) continue;

      this.db.delete(schema.assets).where(eq(schema.assets.sha256, sha)).run();
      removed += 1;
      if (assetRow.storagePath) {
        const base = resolve(this.assetsDir);
        const resolved = resolve(assetRow.storagePath);
        if (resolved.startsWith(`${base}${sep}`) && existsSync(resolved)) {
          try {
            unlinkSync(resolved);
          } catch {
            // ignore missing or locked asset file
          }
        }
      }
    }
    return removed;
  }

  async putAsset(asset: {
    sha256: string;
    mime: string;
    ext: string;
    name?: string | null;
    data: Uint8Array;
  }): Promise<StoredAsset> {
    const sha256 = sanitizeSha256(asset.sha256);
    const ext = sanitizeExt(asset.ext, asset.mime, asset.name);
    const storagePath = resolveSafeAssetPath(this.assetsDir, sha256, ext);

    if (!existsSync(storagePath)) {
      writeFileSync(storagePath, asset.data);
    }

    const row: typeof schema.assets.$inferInsert = {
      sha256,
      mime: asset.mime || "application/octet-stream",
      size: asset.data.byteLength,
      ext,
      name: asset.name ?? null,
      storagePath,
      createdAt: new Date().toISOString(),
    };

    this.db.insert(schema.assets).values(row).onConflictDoNothing().run();
    const stored = await this.getAsset(sha256);
    if (!stored) {
      throw new Error(`Failed to persist asset ${sha256}`);
    }
    return stored;
  }

  async putAssetFile(asset: {
    sha256: string;
    mime: string;
    ext: string;
    name?: string | null;
    filePath: string;
    size?: number;
  }): Promise<StoredAsset> {
    const sha256 = sanitizeSha256(asset.sha256);
    const ext = sanitizeExt(asset.ext, asset.mime, asset.name);
    const storagePath = resolveSafeAssetPath(this.assetsDir, sha256, ext);
    mkdirSync(this.assetsDir, { recursive: true });
    if (!existsSync(storagePath)) {
      try {
        renameSync(asset.filePath, storagePath);
      } catch {
        copyFileSync(asset.filePath, storagePath);
        try {
          unlinkSync(asset.filePath);
        } catch {
          /* temp cleanup best effort */
        }
      }
    } else {
      try {
        unlinkSync(asset.filePath);
      } catch {
        /* temp cleanup best effort */
      }
    }
    const size = asset.size ?? (existsSync(storagePath) ? statSync(storagePath).size : 0);
    const row: typeof schema.assets.$inferInsert = {
      sha256,
      mime: asset.mime || "application/octet-stream",
      size,
      ext,
      name: asset.name ?? null,
      storagePath,
      createdAt: new Date().toISOString(),
    };
    this.db.insert(schema.assets).values(row).onConflictDoNothing().run();
    const stored = await this.getAsset(sha256);
    if (!stored) {
      throw new Error(`Failed to persist asset ${sha256}`);
    }
    return stored;
  }

  async getAsset(sha256: string): Promise<StoredAsset | null> {
    const normalized = sha256.trim().toLowerCase();
    if (!SHA256_RE.test(normalized)) return null;
    const row = this.db
      .select()
      .from(schema.assets)
      .where(eq(schema.assets.sha256, normalized))
      .get();
    return row ? rowToAsset(row, true) : null;
  }

  async getPartImage(partId: string): Promise<ImagePayload | null> {
    const partRow = this.db.select().from(schema.parts).where(eq(schema.parts.id, partId)).get();
    if (!partRow) return null;

    if (partRow.assetSha256) {
      const asset = await this.getAsset(partRow.assetSha256);
      if (asset?.data) {
        return { data: asset.data, mime: asset.mime };
      }
    }

    const data = parseJSON(partRow.dataJson);
    if (!data) return null;
    const dataUri = extractPartImageDataUri(data);
    return dataUri ? dataUriToImage(dataUri) : null;
  }

  async listProjects(): Promise<Project[]> {
    const rows = this.db
      .select()
      .from(schema.projects)
      .orderBy(desc(schema.projects.updatedAt), asc(schema.projects.name))
      .all();
    const statsRows = this.sqlite
      .query(
        `SELECT s.project_id AS project_id,
                COUNT(DISTINCT s.id) AS session_count,
                CAST(COALESCE(SUM(
                  COALESCE(LENGTH(CAST(p.text_content AS BLOB)), 0) +
                  COALESCE(LENGTH(CAST(p.data_json AS BLOB)), 0)
                ), 0) AS INTEGER) AS bytes
         FROM sessions s
         LEFT JOIN parts p ON p.session_id = s.id
         WHERE s.project_id IS NOT NULL
         GROUP BY s.project_id`,
      )
      .all() as Array<{ project_id: string; session_count: number; bytes: number }>;
    const statsMap = new Map(
      statsRows.map((row) => [
        row.project_id,
        { sessionCount: Number(row.session_count) || 0, byteSize: Number(row.bytes) || 0 },
      ]),
    );
    return rows.map((row) => {
      const stats = statsMap.get(row.id);
      return {
        ...rowToProject(row),
        sessionCount: stats?.sessionCount ?? 0,
        byteSize: stats?.byteSize ?? 0,
      };
    });
  }

  async getProject(id: string): Promise<Project | null> {
    const row = this.db.select().from(schema.projects).where(eq(schema.projects.id, id)).get();
    return row ? rowToProject(row) : null;
  }

  private querySessionsRaw(
    whereSql: string,
    params: (string | number)[],
    limit: number,
    offset: number,
  ): SessionPage {
    const countRow = this.sqlite
      .query(`SELECT COUNT(*) AS total FROM sessions s WHERE ${whereSql}`)
      .get(...params) as { total: number } | null;
    const total = Number(countRow?.total ?? 0);
    if (total === 0) return { total: 0, sessions: [] };

    const rows = this.sqlite
      .query(
        `SELECT s.*, p.name AS project_name, p.worktree AS project_worktree
         FROM sessions s
         LEFT JOIN projects p ON p.id = s.project_id
         WHERE ${whereSql}
         ORDER BY COALESCE(s.updated_at, s.created_at, 0) DESC, s.id ASC
         LIMIT ? OFFSET ?`,
      )
      .all(...params, limit, offset) as RawSessionJoinRow[];

    return { total, sessions: this.decorateSessions(rows.map(rawJoinRowToSession)) };
  }

  async listProjectSessions(projectId: string, query: SessionQuery): Promise<SessionPage> {
    const trimmed = (query.q ?? "").trim();
    const visible = this.visibilitySql("s", query);
    if (!trimmed) {
      return this.querySessionsRaw(`s.project_id = ? AND ${visible}`, [projectId], query.limit, query.offset);
    }
    const escaped = escapeFtsQuery(trimmed);
    if (!escaped) return { total: 0, sessions: [] };
    const { whereSql, params } = buildSearchWhereClause(escaped, query.scope ?? "all", projectId);
    return this.querySessionsRaw(`${whereSql} AND ${visible}`, params, query.limit, query.offset);
  }

  async listSessions(projectId?: string): Promise<Session[]> {
    const whereSql = projectId !== undefined ? "s.project_id = ?" : "1 = 1";
    const params = projectId !== undefined ? [projectId] : [];
    const visible = this.visibilitySql("s");
    const rows = this.sqlite
      .query(
        `SELECT s.*, p.name AS project_name, p.worktree AS project_worktree
         FROM sessions s
         LEFT JOIN projects p ON p.id = s.project_id
         WHERE ${whereSql} AND ${visible}
         ORDER BY COALESCE(s.updated_at, s.created_at, 0) DESC, s.id ASC`,
      )
      .all(...params) as RawSessionJoinRow[];
    return this.decorateSessions(rows.map(rawJoinRowToSession));
  }

  async listPackSessions(packId: string): Promise<Session[]> {
    const rows = this.sqlite
      .query(
        `SELECT s.*, p.name AS project_name, p.worktree AS project_worktree
         FROM sessions s
         LEFT JOIN projects p ON p.id = s.project_id
         WHERE s.pack_id = ?
         ORDER BY COALESCE(s.updated_at, s.created_at, 0) DESC, s.id ASC`,
      )
      .all(packId) as RawSessionJoinRow[];
    return this.decorateSessions(rows.map(rawJoinRowToSession));
  }

  async searchSessions(query: SessionQuery): Promise<SessionPage> {
    const trimmed = (query.q ?? "").trim();
    const visible = this.visibilitySql("s", query);
    if (!trimmed) {
      return this.querySessionsRaw(`1 = 1 AND ${visible}`, [], query.limit, query.offset);
    }
    const escaped = escapeFtsQuery(trimmed);
    if (!escaped) return { total: 0, sessions: [] };
    const { whereSql, params } = buildSearchWhereClause(escaped, query.scope ?? "all");
    return this.querySessionsRaw(`${whereSql} AND ${visible}`, params, query.limit, query.offset);
  }

  async getSession(sessionId: string): Promise<Session | null> {
    const row = this.sqlite
      .query(
        `SELECT s.*, p.name AS project_name, p.worktree AS project_worktree
         FROM sessions s
         LEFT JOIN projects p ON p.id = s.project_id
         WHERE s.id = ?
         LIMIT 1`,
      )
      .get(sessionId) as RawSessionJoinRow | null;
    if (!row) return null;
    return this.decorateSessions([rawJoinRowToSession(row)])[0] ?? null;
  }

  async hasSessionKey(sessionKey: string): Promise<boolean> {
    const key = sessionKey.trim();
    if (!key) return false;
    const row = this.db
      .select({ id: schema.sessions.id })
      .from(schema.sessions)
      .where(
        or(
          eq(schema.sessions.id, key),
          eq(schema.sessions.logicalId, key),
          eq(schema.sessions.originVendorSessionId, key),
        )!,
      )
      .limit(1)
      .get();
    return Boolean(row);
  }

  async getTranscript(sessionId: string): Promise<Message[]> {
    const msgRows = this.db
      .select()
      .from(schema.messages)
      .where(eq(schema.messages.sessionId, sessionId))
      .orderBy(asc(schema.messages.ordinal), asc(schema.messages.id))
      .all();
    if (!msgRows.length) return [];

    const msgIds = msgRows.map((row) => row.id);
    const partsByMsg = new Map<string, Part[]>();
    for (let i = 0; i < msgIds.length; i += INSERT_BATCH_SIZE) {
      const chunk = msgIds.slice(i, i + INSERT_BATCH_SIZE);
      const partRows = this.db
        .select()
        .from(schema.parts)
        .where(inArray(schema.parts.messageId, chunk))
        .orderBy(asc(schema.parts.ordinal), asc(schema.parts.id))
        .all();
      for (const partRow of partRows) {
        const list = partsByMsg.get(partRow.messageId) ?? [];
        list.push(rowToPart(partRow));
        partsByMsg.set(partRow.messageId, list);
      }
    }

    return msgRows.map((row) => rowToMessage(row, partsByMsg.get(row.id) ?? []));
  }

  async listEvents(sessionId: string): Promise<SessionEvent[]> {
    const rows = this.db
      .select()
      .from(schema.events)
      .where(eq(schema.events.sessionId, sessionId))
      .orderBy(asc(schema.events.ordinal), asc(schema.events.id))
      .all();
    return rows.map(rowToEvent);
  }

  async getFullTranscript(sessionId: string): Promise<Transcript | null> {
    const session = await this.getSession(sessionId);
    if (!session) return null;
    const [events, messages, subagents] = await Promise.all([
      this.listEvents(sessionId),
      this.getTranscript(sessionId),
      this.listSubagents(sessionId),
    ]);
    return { session, events, messages, branches: [], subagents };
  }

  async listSubagents(sessionId: string): Promise<Session[]> {
    const rows = this.db
      .select()
      .from(schema.sessions)
      .where(eq(schema.sessions.parentId, sessionId))
      .orderBy(asc(schema.sessions.createdAt), asc(schema.sessions.id))
      .all();
    return this.decorateSessions(rows.map((row) => rowToSession(row)));
  }

  async getSubagents(sessionId: string): Promise<Session[]> {
    return this.listSubagents(sessionId);
  }

  async getStats(): Promise<{
    packs: number;
    projects: number;
    sessions: number;
    messages: number;
    events: number;
    assets: number;
    dbPath: string;
    dbSizeBytes: number;
    assetsBytes: number;
  }> {
    const countOf = (table: unknown): number => {
      const row = this.db
        .select({ count: sql<number>`count(*)` })
        .from(table as typeof schema.packs)
        .get();
      return Number(row?.count ?? 0);
    };
    const walPath = `${this.dbPath}-wal`;
    const shmPath = `${this.dbPath}-shm`;
    const dbSizeBytes =
      (existsSync(this.dbPath) ? statSync(this.dbPath).size : 0) +
      (existsSync(walPath) ? statSync(walPath).size : 0) +
      (existsSync(shmPath) ? statSync(shmPath).size : 0);
    const assetsRow = this.db
      .select({ total: sql<number>`COALESCE(SUM(${schema.assets.size}), 0)` })
      .from(schema.assets)
      .get();
    const assetsBytes = Number(assetsRow?.total ?? 0);
    return {
      packs: countOf(schema.packs),
      projects: countOf(schema.projects),
      sessions: countOf(schema.sessions),
      messages: countOf(schema.messages),
      events: countOf(schema.events),
      assets: countOf(schema.assets),
      dbPath: this.dbPath,
      dbSizeBytes,
      assetsBytes,
    };
  }

  async getSetting(key: string): Promise<string | null> {
    const row = this.db.select().from(schema.settings).where(eq(schema.settings.key, key)).get();
    return row ? row.value : null;
  }

  async setSetting(key: string, value: string): Promise<void> {
    const updatedAt = new Date().toISOString();
    this.db
      .insert(schema.settings)
      .values({ key, value, updatedAt })
      .onConflictDoUpdate({
        target: schema.settings.key,
        set: { value, updatedAt },
      })
      .run();
  }


  async listTags(): Promise<LibraryTag[]> {
    const rows = this.db.select().from(schema.tags).orderBy(asc(schema.tags.name)).all();
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      color: row.color,
      createdAt: row.createdAt,
    }));
  }

  async createTag(name: string, color?: string | null): Promise<LibraryTag> {
    const normalized = name.trim();
    if (!normalized) throw new Error("Tag name is required");
    const existing = this.db.select().from(schema.tags).where(eq(schema.tags.name, normalized)).get();
    if (existing) {
      return { id: existing.id, name: existing.name, color: existing.color, createdAt: existing.createdAt };
    }
    const row = {
      id: newId("tag"),
      name: normalized,
      color: color ?? null,
      createdAt: new Date().toISOString(),
    };
    this.db.insert(schema.tags).values(row).run();
    return row;
  }

  async deleteTag(idOrName: string): Promise<boolean> {
    const key = idOrName.trim();
    const existing = this.db
      .select()
      .from(schema.tags)
      .where(eq(schema.tags.id, key))
      .get() ?? this.db.select().from(schema.tags).where(eq(schema.tags.name, key)).get();
    if (!existing) return false;
    this.db.delete(schema.sessionTags).where(eq(schema.sessionTags.tagId, existing.id)).run();
    this.db.delete(schema.tags).where(eq(schema.tags.id, existing.id)).run();
    return true;
  }

  async updateTag(
    idOrName: string,
    patch: { name?: string; color?: string | null },
  ): Promise<LibraryTag | null> {
    const key = idOrName.trim();
    const existing = this.db
      .select()
      .from(schema.tags)
      .where(eq(schema.tags.id, key))
      .get() ?? this.db.select().from(schema.tags).where(eq(schema.tags.name, key)).get();
    if (!existing) return null;
    const name = patch.name === undefined ? existing.name : patch.name.trim();
    if (!name) throw new Error("Tag name is required");
    const color = patch.color === undefined ? existing.color : patch.color;
    this.db.update(schema.tags).set({ name, color }).where(eq(schema.tags.id, existing.id)).run();
    return { id: existing.id, name, color, createdAt: existing.createdAt };
  }

  async getSessionMetadata(logicalSessionId: string): Promise<LibrarySessionMetadata | null> {
    const row = this.db
      .select()
      .from(schema.sessionMetadata)
      .where(eq(schema.sessionMetadata.logicalSessionId, logicalSessionId))
      .get();
    const tags = this.tagsByLogicalId().get(logicalSessionId) ?? [];
    return this.metadataFor(logicalSessionId, row, tags);
  }

  async listSessionMetadata(): Promise<LibrarySessionMetadata[]> {
    const tagsMap = this.tagsByLogicalId();
    const rows = this.db.select().from(schema.sessionMetadata).all();
    const rowsById = new Map(rows.map((row) => [row.logicalSessionId, row]));
    const ids = new Set([...rowsById.keys(), ...tagsMap.keys()]);
    const out: LibrarySessionMetadata[] = [];
    for (const logicalId of ids) {
      const meta = this.metadataFor(
        logicalId,
        rowsById.get(logicalId),
        tagsMap.get(logicalId) ?? [],
      );
      if (meta) out.push(meta);
    }
    return out;
  }

  async updateSessionFlags(
    logicalSessionId: string,
    flags: Partial<{
      starred: boolean;
      pinned: boolean;
      hidden: boolean;
      trashed: boolean;
      lifecycle: SessionLifecycle;
      note: string | null;
      provenance: JsonObject;
    }>,
  ): Promise<LibrarySessionMetadata> {
    const now = new Date().toISOString();
    const existing = this.db
      .select()
      .from(schema.sessionMetadata)
      .where(eq(schema.sessionMetadata.logicalSessionId, logicalSessionId))
      .get();
    const base = existing ?? {
      logicalSessionId,
      starred: 0,
      pinned: 0,
      hidden: 0,
      trashed: 0,
      lifecycle: "imported",
      note: null,
      provenanceJson: "{}",
      createdAt: now,
      updatedAt: now,
    };
    const nextStarred = flags.starred === undefined ? base.starred : flags.starred ? 1 : 0;
    const nextPinned = flags.pinned === undefined ? base.pinned : flags.pinned ? 1 : 0;
    const nextHidden = flags.hidden === undefined ? base.hidden : flags.hidden ? 1 : 0;
    const nextTrashed = flags.trashed === undefined ? base.trashed : flags.trashed ? 1 : 0;
    let lifecycle = flags.lifecycle ?? (base.lifecycle as SessionLifecycle);
    if (flags.lifecycle === undefined) {
      if (nextTrashed === 1) lifecycle = "trashed";
      else if (base.trashed === 1 && flags.trashed === false) lifecycle = "imported";
    } else if (flags.lifecycle === "imported" && flags.trashed === undefined) {
      lifecycle = "imported";
    }
    const effectiveTrashed = lifecycle === "trashed" ? 1 : lifecycle === "imported" && flags.lifecycle !== undefined ? 0 : nextTrashed;
    const provenance = flags.provenance
      ? { ...(parseJSON(base.provenanceJson) ?? {}), ...flags.provenance }
      : (parseJSON(base.provenanceJson) ?? {});
    const row = {
      logicalSessionId,
      starred: nextStarred,
      pinned: nextPinned,
      hidden: nextHidden,
      trashed: effectiveTrashed,
      lifecycle,
      note: flags.note === undefined ? base.note : flags.note,
      provenanceJson: serializeJson(provenance) ?? "{}",
      createdAt: base.createdAt,
      updatedAt: now,
    };
    this.db
      .insert(schema.sessionMetadata)
      .values(row)
      .onConflictDoUpdate({
        target: schema.sessionMetadata.logicalSessionId,
        set: {
          starred: row.starred,
          pinned: row.pinned,
          hidden: row.hidden,
          trashed: row.trashed,
          lifecycle: row.lifecycle,
          note: row.note,
          provenanceJson: row.provenanceJson,
          updatedAt: now,
        },
      })
      .run();
    const nowMs = Date.now();
    const sessionUpdate: Partial<typeof schema.sessions.$inferInsert> = {
      lifecycle,
      hiddenAt: nextHidden ? nowMs : null,
      trashedAt: effectiveTrashed ? nowMs : null,
      purgedAt: lifecycle === "purged" ? nowMs : null,
      evictedAt: lifecycle === "evicted" ? nowMs : null,
      starred: nextStarred,
      pinned: nextPinned,
      provenanceJson: row.provenanceJson,
    };
    this.db
      .update(schema.sessions)
      .set(sessionUpdate)
      .where(eq(schema.sessions.logicalId, logicalSessionId))
      .run();
    const tags = this.tagsByLogicalId().get(logicalSessionId) ?? [];
    return this.metadataWithTags(row, tags)!;
  }

  async setSessionTags(logicalSessionId: string, tagNames: string[]): Promise<LibraryTag[]> {
    const normalized = Array.from(new Set(tagNames.map((name) => name.trim()).filter(Boolean)));
    const tags: LibraryTag[] = [];
    for (const name of normalized) tags.push(await this.createTag(name));
    this.sqlite.transaction(() => {
      this.db
        .delete(schema.sessionTags)
        .where(eq(schema.sessionTags.logicalSessionId, logicalSessionId))
        .run();
      const now = new Date().toISOString();
      for (const tag of tags) {
        this.db
          .insert(schema.sessionTags)
          .values({ tagId: tag.id, logicalSessionId, createdAt: now })
          .onConflictDoNothing()
          .run();
      }
    })();
    return tags;
  }

  private savedListToRecord(
    row: typeof schema.savedLists.$inferSelect,
    items: SavedListItemRecord[],
  ): SavedListRecord {
    return {
      id: row.id,
      name: row.name,
      pinned: row.pinned === 1,
      parentId: row.parentId ?? null,
      items,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }

  private listItemsForLists(): Map<string, SavedListItemRecord[]> {
    const rows = this.db.select().from(schema.savedListItems).all();
    const map = new Map<string, SavedListItemRecord[]>();
    for (const row of rows) {
      const list = map.get(row.listId) ?? [];
      list.push({
        id: row.id,
        listId: row.listId,
        kind: row.kind === "message" ? "message" : "chat",
        chatId: row.chatId,
        messageId: row.messageId,
        label: row.label,
        addedAt: row.addedAt,
      });
      map.set(row.listId, list);
    }
    return map;
  }

  private savedListById(id: string): SavedListRecord | null {
    const row = this.db
      .select()
      .from(schema.savedLists)
      .where(eq(schema.savedLists.id, id))
      .get();
    if (!row) return null;
    const items = (this.listItemsForLists().get(id) ?? []).sort((a, b) =>
      b.addedAt.localeCompare(a.addedAt),
    );
    return this.savedListToRecord(row, items);
  }

  async listSavedLists(): Promise<SavedListRecord[]> {
    const rows = this.db
      .select()
      .from(schema.savedLists)
      .orderBy(desc(schema.savedLists.pinned), desc(schema.savedLists.updatedAt))
      .all();
    const itemsMap = this.listItemsForLists();
    return rows.map((row) =>
      this.savedListToRecord(
        row,
        (itemsMap.get(row.id) ?? []).sort((a, b) => b.addedAt.localeCompare(a.addedAt)),
      ),
    );
  }

  async createSavedList(input: {
    name: string;
    pinned?: boolean;
    parentId?: string | null;
  }): Promise<SavedListRecord> {
    const name = input.name.trim();
    if (!name) throw new Error("List name is required");
    const parentId = this.resolveSavedListParent(input.parentId ?? null, null);
    const now = new Date().toISOString();
    const row = {
      id: newId("list"),
      name,
      pinned: input.pinned ? 1 : 0,
      parentId,
      createdAt: now,
      updatedAt: now,
    };
    this.db.insert(schema.savedLists).values(row).run();
    return this.savedListToRecord(row, []);
  }

  async updateSavedList(
    id: string,
    patch: { name?: string; pinned?: boolean; parentId?: string | null },
  ): Promise<SavedListRecord | null> {
    const existing = this.db
      .select()
      .from(schema.savedLists)
      .where(eq(schema.savedLists.id, id))
      .get();
    if (!existing) return null;
    const name = patch.name === undefined ? existing.name : patch.name.trim();
    if (!name) throw new Error("List name is required");
    const parentId =
      patch.parentId === undefined
        ? (existing.parentId ?? null)
        : this.resolveSavedListParent(patch.parentId, id);
    this.db
      .update(schema.savedLists)
      .set({
        name,
        pinned: patch.pinned === undefined ? existing.pinned : patch.pinned ? 1 : 0,
        parentId,
        updatedAt: new Date().toISOString(),
      })
      .where(eq(schema.savedLists.id, id))
      .run();
    return this.savedListById(id);
  }

  private resolveSavedListParent(
    rawParentId: string | null | undefined,
    listId: string | null,
  ): string | null {
    const parentId =
      typeof rawParentId === "string" && rawParentId.trim()
        ? rawParentId.trim()
        : null;
    if (!parentId) return null;
    if (listId && parentId === listId) {
      throw new Error("A list cannot be its own parent");
    }
    const parent = this.db
      .select()
      .from(schema.savedLists)
      .where(eq(schema.savedLists.id, parentId))
      .get();
    if (!parent) throw new Error("Parent list not found");
    if (listId) {
      let cursor: string | null = parent.parentId ?? null;
      const seen = new Set<string>([parentId]);
      while (cursor) {
        if (cursor === listId) {
          throw new Error("List hierarchy cannot contain a cycle");
        }
        if (seen.has(cursor)) {
          throw new Error("List hierarchy cannot contain a cycle");
        }
        seen.add(cursor);
        const ancestor = this.db
          .select({ parentId: schema.savedLists.parentId })
          .from(schema.savedLists)
          .where(eq(schema.savedLists.id, cursor))
          .get();
        cursor = ancestor?.parentId ?? null;
      }
    }
    return parentId;
  }

  async deleteSavedList(id: string): Promise<boolean> {
    const existing = this.db
      .select()
      .from(schema.savedLists)
      .where(eq(schema.savedLists.id, id))
      .get();
    if (!existing) return false;
    this.db
      .update(schema.savedLists)
      .set({ parentId: existing.parentId ?? null })
      .where(eq(schema.savedLists.parentId, id))
      .run();
    this.db.delete(schema.savedListItems).where(eq(schema.savedListItems.listId, id)).run();
    this.db.delete(schema.savedLists).where(eq(schema.savedLists.id, id)).run();
    return true;
  }

  async addSavedListItem(
    listId: string,
    input: {
      kind: "chat" | "message";
      chatId: string;
      messageId?: string | null;
      label: string;
    },
  ): Promise<SavedListItemRecord | null> {
    const list = this.db
      .select()
      .from(schema.savedLists)
      .where(eq(schema.savedLists.id, listId))
      .get();
    if (!list) return null;
    const chatId = input.chatId.trim();
    if (!chatId) throw new Error("chatId is required");
    const now = new Date().toISOString();
    const row = {
      id: newId("item"),
      listId,
      kind: input.kind === "message" ? "message" : "chat",
      chatId,
      messageId: input.messageId ? String(input.messageId) : null,
      label: (input.label || "").trim() || chatId,
      addedAt: now,
    };
    this.db.insert(schema.savedListItems).values(row).run();
    this.db
      .update(schema.savedLists)
      .set({ updatedAt: now })
      .where(eq(schema.savedLists.id, listId))
      .run();
    return {
      id: row.id,
      listId: row.listId,
      kind: row.kind === "message" ? "message" : "chat",
      chatId: row.chatId,
      messageId: row.messageId,
      label: row.label,
      addedAt: row.addedAt,
    };
  }

  async removeSavedListItem(listId: string, itemId: string): Promise<boolean> {
    const existing = this.db
      .select()
      .from(schema.savedListItems)
      .where(
        sql`${schema.savedListItems.listId} = ${listId} AND ${schema.savedListItems.id} = ${itemId}`,
      )
      .get();
    if (!existing) return false;
    this.db
      .delete(schema.savedListItems)
      .where(
        sql`${schema.savedListItems.listId} = ${listId} AND ${schema.savedListItems.id} = ${itemId}`,
      )
      .run();
    this.db
      .update(schema.savedLists)
      .set({ updatedAt: new Date().toISOString() })
      .where(eq(schema.savedLists.id, listId))
      .run();
    return true;
  }

  private smartListToRecord(row: typeof schema.smartLists.$inferSelect): SmartListRecord {
    let tokens: JsonObject[] = [];
    try {
      const parsed = JSON.parse(row.tokensJson) as unknown;
      if (Array.isArray(parsed)) {
        tokens = parsed.filter(
          (entry): entry is JsonObject =>
            Boolean(entry) && typeof entry === "object" && !Array.isArray(entry),
        );
      }
    } catch {
      tokens = [];
    }
    return {
      id: row.id,
      name: row.name,
      pinned: row.pinned === 1,
      tokens,
      freeText: row.freeText,
      includeCold: row.includeCold === 1,
      tagMatchMode: row.tagMatchMode === "any" ? "any" : "all",
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }

  async listSmartLists(): Promise<SmartListRecord[]> {
    const rows = this.db
      .select()
      .from(schema.smartLists)
      .orderBy(desc(schema.smartLists.pinned), desc(schema.smartLists.updatedAt))
      .all();
    return rows.map((row) => this.smartListToRecord(row));
  }

  async createSmartList(input: {
    name: string;
    pinned?: boolean;
    tokens?: JsonObject[];
    freeText?: string;
    includeCold?: boolean;
    tagMatchMode?: "all" | "any";
  }): Promise<SmartListRecord> {
    const name = input.name.trim();
    if (!name) throw new Error("Smart list name is required");
    const now = new Date().toISOString();
    const row = {
      id: newId("smart"),
      name,
      pinned: input.pinned ? 1 : 0,
      tokensJson: serializeJson(input.tokens ?? []) ?? "[]",
      freeText: input.freeText ?? "",
      includeCold: input.includeCold ? 1 : 0,
      tagMatchMode: input.tagMatchMode === "any" ? "any" : "all",
      createdAt: now,
      updatedAt: now,
    };
    this.db.insert(schema.smartLists).values(row).run();
    return this.smartListToRecord(row);
  }

  async updateSmartList(
    id: string,
    patch: {
      name?: string;
      pinned?: boolean;
      tokens?: JsonObject[];
      freeText?: string;
      includeCold?: boolean;
      tagMatchMode?: "all" | "any";
    },
  ): Promise<SmartListRecord | null> {
    const existing = this.db
      .select()
      .from(schema.smartLists)
      .where(eq(schema.smartLists.id, id))
      .get();
    if (!existing) return null;
    const name = patch.name === undefined ? existing.name : patch.name.trim();
    if (!name) throw new Error("Smart list name is required");
    const updated = {
      name,
      pinned: patch.pinned === undefined ? existing.pinned : patch.pinned ? 1 : 0,
      tokensJson:
        patch.tokens === undefined
          ? existing.tokensJson
          : (serializeJson(patch.tokens) ?? "[]"),
      freeText: patch.freeText === undefined ? existing.freeText : patch.freeText,
      includeCold:
        patch.includeCold === undefined ? existing.includeCold : patch.includeCold ? 1 : 0,
      tagMatchMode:
        patch.tagMatchMode === undefined
          ? existing.tagMatchMode
          : patch.tagMatchMode === "any"
            ? "any"
            : "all",
      updatedAt: new Date().toISOString(),
    };
    this.db.update(schema.smartLists).set(updated).where(eq(schema.smartLists.id, id)).run();
    return this.smartListToRecord({ ...existing, ...updated });
  }

  async deleteSmartList(id: string): Promise<boolean> {
    const existing = this.db
      .select()
      .from(schema.smartLists)
      .where(eq(schema.smartLists.id, id))
      .get();
    if (!existing) return false;
    this.db.delete(schema.smartLists).where(eq(schema.smartLists.id, id)).run();
    return true;
  }

  async listCleanupPresets(): Promise<CleanupPresetRecord[]> {
    const rows = this.db.select().from(schema.cleanupPresets).orderBy(asc(schema.cleanupPresets.name)).all();
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      description: row.description,
      version: row.version,
      rules: (parseJSON(row.rulesJson) ?? {}) as CleanupRules,
      builtin: row.builtin === 1,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    }));
  }

  async getCleanupPreset(id: string): Promise<CleanupPresetRecord | null> {
    const row = this.db.select().from(schema.cleanupPresets).where(eq(schema.cleanupPresets.id, id)).get();
    if (!row) return null;
    return {
      id: row.id,
      name: row.name,
      description: row.description,
      version: row.version,
      rules: (parseJSON(row.rulesJson) ?? {}) as CleanupRules,
      builtin: row.builtin === 1,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }

  async saveCleanupPreset(
    preset: Omit<CleanupPresetRecord, "createdAt" | "updatedAt"> & { createdAt?: string },
  ): Promise<CleanupPresetRecord> {
    const now = new Date().toISOString();
    const existing = this.db
      .select()
      .from(schema.cleanupPresets)
      .where(eq(schema.cleanupPresets.id, preset.id))
      .get();
    const row = {
      id: preset.id,
      name: preset.name,
      description: preset.description ?? "",
      version: preset.version ?? existing?.version ?? 1,
      rulesJson: serializeJson(preset.rules) ?? "{}",
      builtin: preset.builtin ? 1 : 0,
      createdAt: existing?.createdAt ?? preset.createdAt ?? now,
      updatedAt: now,
    };
    this.db
      .insert(schema.cleanupPresets)
      .values(row)
      .onConflictDoUpdate({ target: schema.cleanupPresets.id, set: row })
      .run();
    return { ...preset, createdAt: row.createdAt, updatedAt: now };
  }

  async deleteCleanupPreset(id: string): Promise<boolean> {
    const existing = this.db
      .select()
      .from(schema.cleanupPresets)
      .where(eq(schema.cleanupPresets.id, id))
      .get();
    if (!existing || existing.builtin === 1) return false;
    this.db.delete(schema.cleanupPresets).where(eq(schema.cleanupPresets.id, id)).run();
    return true;
  }

  async recordCleanupTransform(
    record: Omit<CleanupTransformRecord, "id" | "appliedAt"> & { appliedAt?: string },
  ): Promise<CleanupTransformRecord> {
    const row = {
      id: newId("cleanup"),
      presetId: record.presetId,
      presetVersion: record.presetVersion,
      packId: record.packId,
      sourceHash: record.sourceHash,
      summaryJson: serializeJson(record.summary) ?? "{}",
      scopeJson: serializeJson(record.scope) ?? "{}",
      appliedAt: record.appliedAt ?? new Date().toISOString(),
    };
    this.db.insert(schema.cleanupTransforms).values(row).run();
    return {
      id: row.id,
      presetId: row.presetId,
      presetVersion: row.presetVersion,
      packId: row.packId,
      sourceHash: row.sourceHash,
      summary: record.summary,
      scope: record.scope,
      appliedAt: row.appliedAt,
    };
  }

  async listCleanupTransforms(): Promise<CleanupTransformRecord[]> {
    const rows = this.db
      .select()
      .from(schema.cleanupTransforms)
      .orderBy(desc(schema.cleanupTransforms.appliedAt))
      .all();
    return rows.map((row) => ({
      id: row.id,
      presetId: row.presetId,
      presetVersion: row.presetVersion,
      packId: row.packId,
      sourceHash: row.sourceHash,
      summary: (parseJSON(row.summaryJson) ?? {}) as CleanupTransformSummary,
      scope: (parseJSON(row.scopeJson) ?? {}) as JsonObject,
      appliedAt: row.appliedAt,
    }));
  }

  async listCollectionPolicies(): Promise<CollectionPolicyRecord[]> {
    const rows = this.db.select().from(schema.collectionPolicies).orderBy(asc(schema.collectionPolicies.name)).all();
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      rules: (parseJSON(row.rulesJson) ?? {}) as JsonObject,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    }));
  }

  async saveCollectionPolicy(
    policy: Omit<CollectionPolicyRecord, "createdAt" | "updatedAt"> & { createdAt?: string },
  ): Promise<CollectionPolicyRecord> {
    const now = new Date().toISOString();
    const existing = this.db
      .select()
      .from(schema.collectionPolicies)
      .where(eq(schema.collectionPolicies.id, policy.id))
      .get();
    const row = {
      id: policy.id,
      name: policy.name,
      rulesJson: serializeJson(policy.rules) ?? "{}",
      createdAt: existing?.createdAt ?? policy.createdAt ?? now,
      updatedAt: now,
    };
    this.db
      .insert(schema.collectionPolicies)
      .values(row)
      .onConflictDoUpdate({ target: schema.collectionPolicies.id, set: row })
      .run();
    return { id: row.id, name: row.name, rules: policy.rules, createdAt: row.createdAt, updatedAt: now };
  }

  async deleteCollectionPolicy(id: string): Promise<boolean> {
    this.db.delete(schema.collectionPolicies).where(eq(schema.collectionPolicies.id, id)).run();
    return true;
  }

  private rowToJob(row: typeof schema.jobs.$inferSelect): JobRecord {
    return {
      id: row.id,
      type: row.type,
      status: row.status as JobStatus,
      progress: row.progress,
      total: row.total,
      message: row.message,
      error: row.error,
      payload: (parseJSON(row.payloadJson) ?? {}) as JsonObject,
      result: parseJSON(row.resultJson) as JsonObject | null,
      createdAt: row.createdAt,
      startedAt: row.startedAt,
      updatedAt: row.updatedAt,
      completedAt: row.completedAt,
      canceledAt: row.canceledAt,
      settledAt: row.settledAt ?? null,
    };
  }

  async listJobs(): Promise<JobRecord[]> {
    const rows = this.db.select().from(schema.jobs).orderBy(desc(schema.jobs.createdAt)).all();
    return rows.map((row) => this.rowToJob(row));
  }

  async getJob(id: string): Promise<JobRecord | null> {
    const row = this.db.select().from(schema.jobs).where(eq(schema.jobs.id, id)).get();
    return row ? this.rowToJob(row) : null;
  }

  async createJob(
    type: string,
    payload: JsonObject,
    options?: { id?: string; total?: number; message?: string },
  ): Promise<JobRecord> {
    const now = new Date().toISOString();
    const row = {
      id: options?.id ?? newId("job"),
      type,
      status: "queued",
      progress: 0,
      total: options?.total ?? 0,
      message: options?.message ?? "",
      error: null,
      payloadJson: serializeJson(payload) ?? "{}",
      resultJson: null,
      createdAt: now,
      startedAt: null,
      updatedAt: now,
      completedAt: null,
      canceledAt: null,
      settledAt: null,
    };
    this.db.insert(schema.jobs).values(row).run();
    return this.rowToJob(row);
  }

  async updateJob(
    id: string,
    patch: Partial<{
      status: JobStatus;
      progress: number;
      total: number;
      message: string;
      error: string | null;
      result: JsonObject | null;
      startedAt: string | null;
      completedAt: string | null;
      canceledAt: string | null;
      settledAt: string | null;
    }>,
  ): Promise<JobRecord | null> {
    const existing = this.db.select().from(schema.jobs).where(eq(schema.jobs.id, id)).get();
    if (!existing) return null;
    const now = new Date().toISOString();
    const row = {
      ...existing,
      status: patch.status ?? existing.status,
      progress: patch.progress ?? existing.progress,
      total: patch.total ?? existing.total,
      message: patch.message ?? existing.message,
      error: patch.error === undefined ? existing.error : patch.error,
      resultJson: patch.result === undefined ? existing.resultJson : serializeJson(patch.result),
      startedAt: patch.startedAt === undefined ? existing.startedAt : patch.startedAt,
      completedAt: patch.completedAt === undefined ? existing.completedAt : patch.completedAt,
      canceledAt: patch.canceledAt === undefined ? existing.canceledAt : patch.canceledAt,
      settledAt: patch.settledAt === undefined ? existing.settledAt : patch.settledAt,
      updatedAt: now,
    };
    this.db.update(schema.jobs).set(row).where(eq(schema.jobs.id, id)).run();
    return this.rowToJob(row);
  }

  private rowToAudit(row: typeof schema.evictionAudits.$inferSelect): EvictionAuditRecord {
    return {
      id: row.id,
      sourceId: row.sourceId,
      adapter: row.adapter,
      vendor: row.vendor,
      sessionIds: parseStringArray(row.sessionIdsJson),
      counts: (parseJSON(row.countsJson) ?? {}) as JsonObject,
      manifestHash: row.manifestHash,
      backupPackId: row.backupPackId,
      targetPackId: row.targetPackId,
      status: row.status,
      error: row.error,
      results: (parseJSON(row.resultsJson) ?? {}) as JsonObject,
      startedAt: row.startedAt,
      completedAt: row.completedAt,
    };
  }


  async setPackRetention(
    packId: string,
    input: { kind?: string; retainUntil?: string | null; status?: string },
  ): Promise<JsonObject | null> {
    const existing = this.db.select().from(schema.packs).where(eq(schema.packs.id, packId)).get();
    if (!existing) return null;
    const now = new Date().toISOString();
    const retainUntil = input.retainUntil === undefined ? existing.retentionUntil : input.retainUntil;
    this.db
      .update(schema.packs)
      .set({ retentionUntil: retainUntil })
      .where(eq(schema.packs.id, packId))
      .run();
    const kind = input.kind ?? "backup";
    const existingRetention = this.db
      .select()
      .from(schema.packRetention)
      .where(eq(schema.packRetention.packId, packId))
      .all()
      .find((row) => row.kind === kind);
    const retentionRow = {
      id: existingRetention?.id ?? newId("ret"),
      packId,
      kind,
      retainUntil,
      status: input.status ?? "active",
      createdAt: existingRetention?.createdAt ?? now,
      updatedAt: now,
    };
    if (existingRetention) {
      this.db
        .update(schema.packRetention)
        .set({
          retainUntil: retentionRow.retainUntil,
          status: retentionRow.status,
          updatedAt: now,
        })
        .where(eq(schema.packRetention.id, retentionRow.id))
        .run();
    } else {
      this.db.insert(schema.packRetention).values(retentionRow).run();
    }
    return {
      id: retentionRow.id,
      packId,
      kind: retentionRow.kind,
      retainUntil,
      status: retentionRow.status,
      createdAt: now,
      updatedAt: now,
    };
  }

  async listPackRetention(): Promise<JsonObject[]> {
    const rows = this.db.select().from(schema.packRetention).all();
    return rows.map((row) => ({
      id: row.id,
      packId: row.packId,
      kind: row.kind,
      retainUntil: row.retainUntil,
      status: row.status,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    }));
  }

  async listEvictionAudits(): Promise<EvictionAuditRecord[]> {
    const rows = this.db.select().from(schema.evictionAudits).orderBy(desc(schema.evictionAudits.startedAt)).all();
    return rows.map((row) => this.rowToAudit(row));
  }

  async createEvictionAudit(
    audit: Omit<EvictionAuditRecord, "id" | "startedAt"> & { startedAt?: string },
  ): Promise<EvictionAuditRecord> {
    const row = {
      id: newId("evict"),
      sourceId: audit.sourceId,
      adapter: audit.adapter,
      vendor: audit.vendor,
      sessionIdsJson: JSON.stringify(audit.sessionIds),
      countsJson: serializeJson(audit.counts) ?? "{}",
      manifestHash: audit.manifestHash ?? null,
      backupPackId: audit.backupPackId ?? null,
      targetPackId: audit.targetPackId ?? null,
      status: audit.status,
      error: audit.error ?? null,
      resultsJson: serializeJson(audit.results) ?? "{}",
      startedAt: audit.startedAt ?? new Date().toISOString(),
      completedAt: audit.completedAt ?? null,
    };
    this.db.insert(schema.evictionAudits).values(row).run();
    return this.rowToAudit(row);
  }

  async updateEvictionAudit(
    id: string,
    patch: Partial<EvictionAuditRecord>,
  ): Promise<EvictionAuditRecord | null> {
    const existing = this.db
      .select()
      .from(schema.evictionAudits)
      .where(eq(schema.evictionAudits.id, id))
      .get();
    if (!existing) return null;
    const row = {
      ...existing,
      status: patch.status ?? existing.status,
      error: patch.error === undefined ? existing.error : patch.error,
      manifestHash: patch.manifestHash === undefined ? existing.manifestHash : patch.manifestHash,
      backupPackId: patch.backupPackId === undefined ? existing.backupPackId : patch.backupPackId,
      targetPackId: patch.targetPackId === undefined ? existing.targetPackId : patch.targetPackId,
      countsJson: patch.counts === undefined ? existing.countsJson : (serializeJson(patch.counts) ?? "{}"),
      resultsJson: patch.results === undefined ? existing.resultsJson : (serializeJson(patch.results) ?? "{}"),
      completedAt: patch.completedAt === undefined ? existing.completedAt : patch.completedAt,
    };
    this.db.update(schema.evictionAudits).set(row).where(eq(schema.evictionAudits.id, id)).run();
    return this.rowToAudit(row);
  }

  private refreshPackCounts(packId: string): void {
    const counts = this.sqlite
      .query(
        `SELECT
           (SELECT COUNT(*) FROM sessions WHERE pack_id = ?) AS sessions,
           (SELECT COUNT(*) FROM messages WHERE pack_id = ?) AS messages,
           (SELECT COUNT(*) FROM events WHERE pack_id = ?) AS events,
           (SELECT COUNT(DISTINCT asset_sha256) FROM parts WHERE pack_id = ? AND asset_sha256 IS NOT NULL) AS assets,
           (SELECT COALESCE(SUM(LENGTH(COALESCE(text_content, '')) + LENGTH(COALESCE(data_json, ''))), 0) FROM parts WHERE pack_id = ?) AS bytes`,
      )
      .get(packId, packId, packId, packId, packId) as {
      sessions: number;
      messages: number;
      events: number;
      assets: number;
      bytes: number;
    };
    this.db
      .update(schema.packs)
      .set({
        sessionCount: Number(counts.sessions ?? 0),
        messageCount: Number(counts.messages ?? 0),
        eventCount: Number(counts.events ?? 0),
        assetCount: Number(counts.assets ?? 0),
        byteSize: Number(counts.bytes ?? 0),
      })
      .where(eq(schema.packs.id, packId))
      .run();
  }

  private lastChanges(): number {
    const row = this.sqlite.query("SELECT changes() AS count").get() as {
      count: number;
    } | null;
    return Number(row?.count ?? 0);
  }

  async listImports(): Promise<LibraryImportRecord[]> {
    const rows = this.db.select().from(schema.imports).orderBy(desc(schema.imports.createdAt)).all();
    return rows.map(rowToImport);
  }

  async getImport(id: string): Promise<LibraryImportRecord | null> {
    const row = this.db.select().from(schema.imports).where(eq(schema.imports.id, id)).get();
    return row ? rowToImport(row) : null;
  }

  async getImportPackId(importId: string): Promise<string | null> {
    const row = this.db.select().from(schema.imports).where(eq(schema.imports.id, importId)).get();
    if (row?.packId) return row.packId;
    const pack = this.db
      .select({ id: schema.packs.id })
      .from(schema.packs)
      .where(eq(schema.packs.importId, importId))
      .all()[0];
    return pack?.id ?? null;
  }

  async createImport(input: LibraryImportCreateInput): Promise<LibraryImportRecord> {
    const vendor = input.vendor?.trim();
    if (!vendor) throw new Error("Import vendor is required");
    const now = new Date().toISOString();
    const status = (input.status ?? "running") as ImportStatus;
    const startedAt =
      input.startedAt !== undefined ? input.startedAt : status === "running" ? now : null;
    const completedAt =
      input.completedAt !== undefined
        ? input.completedAt
        : isTerminalImportStatus(status)
          ? now
          : null;
    const row: typeof schema.imports.$inferInsert = {
      id: input.id ?? newId("import"),
      sourceId: input.sourceId ?? null,
      vendor,
      mode: input.mode === "clear" ? "clear" : "copy",
      status,
      createdAt: input.createdAt ?? now,
      startedAt,
      completedAt,
      jobId: input.jobId ?? null,
      packId: input.packId ?? null,
      totalCount: input.totalCount ?? 0,
      importedCount: input.importedCount ?? 0,
      failedCount: input.failedCount ?? 0,
      skippedCount: input.skippedCount ?? 0,
      attemptCount: input.attemptCount ?? 1,
      optionsJson: serializeJson(input.options ?? {}) ?? "{}",
      errorJson: serializeJson(input.errorJson ?? null),
      resultJson: serializeJson(input.resultJson ?? null),
      updatedAt: input.updatedAt ?? now,
    };
    this.db.insert(schema.imports).values(row).run();
    return rowToImport(row as typeof schema.imports.$inferSelect);
  }

  async updateImport(
    id: string,
    patch: LibraryImportPatch,
  ): Promise<LibraryImportRecord | null> {
    const existing = this.db.select().from(schema.imports).where(eq(schema.imports.id, id)).get();
    if (!existing) return null;
    const now = new Date().toISOString();
    const next: Partial<typeof schema.imports.$inferInsert> = {
      updatedAt: patch.updatedAt ?? now,
    };
    if (patch.sourceId !== undefined) next.sourceId = patch.sourceId;
    if (patch.vendor !== undefined) next.vendor = patch.vendor;
    if (patch.mode !== undefined) next.mode = patch.mode === "clear" ? "clear" : "copy";
    if (patch.status !== undefined) next.status = patch.status;
    if (patch.startedAt !== undefined) next.startedAt = patch.startedAt;
    if (patch.completedAt !== undefined) next.completedAt = patch.completedAt;
    if (patch.jobId !== undefined) next.jobId = patch.jobId;
    if (patch.packId !== undefined) next.packId = patch.packId;
    if (patch.totalCount !== undefined) next.totalCount = patch.totalCount;
    if (patch.importedCount !== undefined) next.importedCount = patch.importedCount;
    if (patch.failedCount !== undefined) next.failedCount = patch.failedCount;
    if (patch.skippedCount !== undefined) next.skippedCount = patch.skippedCount;
    if (patch.attemptCount !== undefined) next.attemptCount = patch.attemptCount;
    if (patch.options !== undefined) next.optionsJson = serializeJson(patch.options) ?? "{}";
    const errorPatch = patch.errorJson !== undefined ? patch.errorJson : patch.error;
    if (errorPatch !== undefined) next.errorJson = serializeJson(errorPatch);
    const resultPatch = patch.resultJson !== undefined ? patch.resultJson : patch.result;
    if (resultPatch !== undefined) next.resultJson = serializeJson(resultPatch);
    const nextStatus = (patch.status ?? existing.status) as ImportStatus;
    if (patch.completedAt === undefined && !existing.completedAt && isTerminalImportStatus(nextStatus)) {
      next.completedAt = now;
    }
    if (patch.startedAt === undefined && !existing.startedAt && nextStatus === "running") {
      next.startedAt = now;
    }
    this.db.update(schema.imports).set(next).where(eq(schema.imports.id, id)).run();
    return this.getImport(id);
  }

  async beginImport(input: {
    sourceId?: string;
    vendor: string;
    mode: "copy" | "clear";
    filename?: string;
    options?: JsonObject;
    jobId?: string;
    hash?: string;
    profile?: MbsksaccProfile;
    container?: MbsksaccContainer;
    formatVersion?: number;
    schemaVersion?: number;
    scope?: string;
    byteSize?: number;
    origin?: string;
    vendors?: string[];
    sourceMeta?: JsonObject;
  }): Promise<{ import: LibraryImportRecord; packId: string }> {
    const vendor = input.vendor?.trim();
    if (!vendor) throw new Error("Import vendor is required");
    const now = new Date().toISOString();
    const importId = newId("import");
    const packId = newId("pack");
    const packRow: PackInsert = {
      id: packId,
      hash: input.hash?.trim() || `import:${newId("hash")}`,
      filename: input.filename?.trim() || `import-${importId}.mbsksacc`,
      profile: input.profile ?? "readable",
      container: input.container ?? "zip",
      formatVersion: input.formatVersion ?? 1,
      schemaVersion: input.schemaVersion ?? 1,
      scope: input.scope ?? "library",
      vendorsJson: JSON.stringify(
        input.vendors?.length ? Array.from(new Set(input.vendors)) : [vendor],
      ),
      projectCount: 0,
      sessionCount: 0,
      messageCount: 0,
      eventCount: 0,
      assetCount: 0,
      byteSize: input.byteSize ?? 0,
      importedAt: now,
      sourceMetaJson:
        serializeJson({
          origin: input.origin ?? "import",
          importId,
          ...(input.sourceId ? { sourceId: input.sourceId } : {}),
          ...(input.sourceMeta ?? {}),
          mode: input.mode === "clear" ? "clear" : "copy",
        }) ?? "{}",
      origin: input.origin ?? "import",
      importId,
    };
    const importRow: typeof schema.imports.$inferInsert = {
      id: importId,
      sourceId: input.sourceId ?? null,
      vendor,
      mode: input.mode === "clear" ? "clear" : "copy",
      status: "running",
      createdAt: now,
      startedAt: now,
      completedAt: null,
      jobId: input.jobId ?? null,
      packId,
      totalCount: 0,
      importedCount: 0,
      failedCount: 0,
      skippedCount: 0,
      attemptCount: 1,
      optionsJson: serializeJson(input.options ?? {}) ?? "{}",
      errorJson: null,
      resultJson: null,
      updatedAt: now,
    };
    this.sqlite.transaction(() => {
      this.db.insert(schema.packs).values(packRow).run();
      this.db.insert(schema.imports).values(importRow).run();
    })();
    const inserted = this.db
      .select()
      .from(schema.imports)
      .where(eq(schema.imports.id, importId))
      .get()!;
    return { import: rowToImport(inserted), packId };
  }

  async appendImportSession(
    importId: string,
    input: {
      project?: CanonicalProject;
      session: CanonicalSession;
      events?: CanonicalEvent[];
      messages: CanonicalMessage[];
      assets?: Map<string, { data: Uint8Array; mime: string; ext: string; name: string | null }>;
    },
  ): Promise<{
    sessionId: string;
    logicalId: string;
    messageCount: number;
    partCount: number;
    assetCount: number;
    skipped: boolean;
  }> {
    const importRow = this.db
      .select()
      .from(schema.imports)
      .where(eq(schema.imports.id, importId))
      .get();
    if (!importRow) throw new Error(`Import not found: ${importId}`);
    const packId = importRow.packId ?? (await this.getImportPackId(importId));
    if (!packId) throw new Error(`Import ${importId} has no backing pack`);

    const mappedSessionId = `${packId}:ses:${input.session.id}`;
    const existing = this.db
      .select()
      .from(schema.sessions)
      .where(
        or(
          eq(schema.sessions.id, mappedSessionId),
          and(
            eq(schema.sessions.importId, importId),
            eq(schema.sessions.originVendorSessionId, input.session.id),
          ),
        )!,
      )
      .all()[0];
    if (existing) {
      const counts = this.sqlite
        .query(
          `SELECT
             (SELECT COUNT(*) FROM messages WHERE session_id = ?) AS messages,
             (SELECT COUNT(*) FROM parts WHERE session_id = ?) AS parts,
             (SELECT COUNT(DISTINCT asset_sha256) FROM parts WHERE session_id = ? AND asset_sha256 IS NOT NULL) AS assets`,
        )
        .get(existing.id, existing.id, existing.id) as {
        messages: number;
        parts: number;
        assets: number;
      };
      const existingLogicalId =
        existing.logicalId ?? input.session.logicalId ?? `${input.session.vendor}:${input.session.id}`;
      this.attachSessionTag(existingLogicalId, importTagFor(importId, existing.vendor));
      return {
        sessionId: existing.id,
        logicalId: existingLogicalId,
        messageCount: Number(counts.messages ?? 0),
        partCount: Number(counts.parts ?? 0),
        assetCount: Number(counts.assets ?? 0),
        skipped: true,
      };
    }

    const logicalId =
      input.session.logicalId ?? `${input.session.vendor}:${input.session.id}`;
    let projectId: string | null = null;
    let newProjectRow: ProjectInsert | null = null;
    if (input.project) {
      const projectLogicalId = input.project.logicalId ?? input.project.id;
      const mappedProjectId = `${packId}:proj:${input.project.id}`;
      let projectRow = this.db
        .select()
        .from(schema.projects)
        .where(
          or(
            eq(schema.projects.logicalId, projectLogicalId),
            eq(schema.projects.id, mappedProjectId),
          )!,
        )
        .all()[0];
      if (!projectRow) {
        projectRow = this.db
          .select()
          .from(schema.projects)
          .where(
            and(
              eq(schema.projects.packId, packId),
              eq(schema.projects.vendorProjectId, input.project.id),
            )!,
          )
          .all()[0];
      }
      if (projectRow) {
        projectId = projectRow.id;
      } else {
        newProjectRow = {
          id: mappedProjectId,
          packId,
          vendorProjectId: input.project.id,
          logicalId: projectLogicalId,
          name: input.project.name,
          worktree: input.project.worktree ?? "",
          iconColor: input.project.iconColor ?? null,
          createdAt: parseTimestamp(input.project.createdAt),
          updatedAt: parseTimestamp(input.project.updatedAt),
          vendorMetaJson: serializeJson(input.project.vendorMeta),
          adapter: input.session.vendor,
          provenanceJson: serializeJson(input.project.provenance),
        };
        projectId = mappedProjectId;
      }
    } else if (input.session.projectId) {
      const key = input.session.projectId;
      const projectRow = this.db
        .select()
        .from(schema.projects)
        .where(
          or(
            eq(schema.projects.id, key),
            eq(schema.projects.logicalId, key),
            eq(schema.projects.vendorProjectId, key),
          )!,
        )
        .all()[0];
      if (projectRow) projectId = projectRow.id;
    }

    let parentId: string | null = null;
    if (input.session.parentId) {
      const parentKey = input.session.parentId;
      const parentRow = this.db
        .select({ id: schema.sessions.id })
        .from(schema.sessions)
        .where(
          or(
            eq(schema.sessions.id, parentKey),
            eq(schema.sessions.logicalId, parentKey),
            and(
              eq(schema.sessions.importId, importId),
              eq(schema.sessions.originVendorSessionId, parentKey),
            ),
          )!,
        )
        .all()[0];
      parentId = parentRow?.id ?? `${packId}:ses:${parentKey}`;
    }

    const sessionRow: SessionInsert = {
      id: mappedSessionId,
      packId,
      projectId,
      parentId,
      parentCallId: input.session.parentCallId ?? null,
      relation: input.session.relation ?? null,
      title: canonicalTitleFor(input.session, input.messages ?? []),
      summary: input.session.summary ?? null,
      directory: input.session.directory ?? null,
      status: input.session.status ?? null,
      vendor: input.session.vendor,
      sourcePath: input.session.sourcePath ?? null,
      createdAt: parseTimestamp(input.session.createdAt),
      updatedAt: parseTimestamp(input.session.updatedAt),
      vendorMetaJson: serializeJson(input.session.vendorMeta),
      logicalId,
      originVendorSessionId: input.session.id,
      originVendorProjectId: input.session.projectId ?? null,
      adapter: input.session.vendor,
      sourceId:
        typeof input.session.provenance?.sourceId === "string"
          ? input.session.provenance.sourceId
          : null,
      provenanceJson: serializeJson(input.session.provenance),
      lifecycle: input.session.lifecycle ?? "imported",
      hiddenAt: input.session.hidden ? Date.now() : null,
      trashedAt: input.session.trashed ? Date.now() : null,
      starred: input.session.starred ? 1 : 0,
      pinned: input.session.pinned ? 1 : 0,
      importedAt: new Date().toISOString(),
      importId,
    };

    const stagedAssets = input.assets ?? new Map<string, { data: Uint8Array; mime: string; ext: string; name: string | null }>();
    const { assetRows, writtenPaths } = this.stageAssetsToDisk(stagedAssets);
    const sessionIdMap = new Map<string, string>([[input.session.id, mappedSessionId]]);
    const eventRows = buildEventRows(
      packId,
      [{ session: input.session, events: input.events ?? [] }],
      sessionIdMap,
    );
    const { messageRows, partRows } = buildMessageAndPartRows(
      packId,
      [{ session: input.session, messages: input.messages }],
      sessionIdMap,
    );

    try {
      this.sqlite.transaction(() => {
        if (newProjectRow) {
          this.db.insert(schema.projects).values(newProjectRow).run();
        }
        batchInsert(assetRows, (chunk) => {
          this.db.insert(schema.assets).values(chunk).onConflictDoNothing().run();
        });
        this.db.insert(schema.sessions).values(sessionRow).run();
        batchInsert(eventRows, (chunk) => {
          this.db.insert(schema.events).values(chunk).run();
        });
        batchInsert(messageRows, (chunk) => {
          this.db.insert(schema.messages).values(chunk).run();
        });
        batchInsert(partRows, (chunk) => {
          this.db.insert(schema.parts).values(chunk).run();
        });
        this.seedSessionMetadata([sessionRow]);
        this.attachSessionTag(logicalId, importTagFor(importId, sessionRow.vendor));
        this.refreshPackCounts(packId);
      })();
    } catch (error) {
      for (const path of writtenPaths) {
        try {
          unlinkSync(path);
        } catch {
          // ignore cleanup failure
        }
      }
      throw error;
    }

    const referencedAssets = new Set(
      partRows
        .map((row) => row.assetSha256)
        .filter((sha): sha is string => typeof sha === "string" && sha.length > 0),
    );
    return {
      sessionId: mappedSessionId,
      logicalId,
      messageCount: messageRows.length,
      partCount: partRows.length,
      assetCount: referencedAssets.size || assetRows.length,
      skipped: false,
    };
  }

  async finalizeImport(
    importId: string,
    patch: {
      status: "completed" | "partial" | "failed" | "canceled";
      importedCount: number;
      failedCount: number;
      skippedCount: number;
      totalCount: number;
      errorJson?: JsonObject | null;
      resultJson?: JsonObject | null;
      completedAt?: string;
    },
  ): Promise<LibraryImportRecord | null> {
    const updated = await this.updateImport(importId, {
      status: patch.status,
      importedCount: patch.importedCount,
      failedCount: patch.failedCount,
      skippedCount: patch.skippedCount,
      totalCount: patch.totalCount,
      errorJson: patch.errorJson,
      resultJson: patch.resultJson,
      completedAt: patch.completedAt ?? new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    if (!updated) return null;
    const packId = updated.packId ?? (await this.getImportPackId(importId));
    if (packId) this.refreshPackCounts(packId);
    return updated;
  }

  async deleteImportData(
    id: string,
    hooks?: LibraryTaskHooks,
  ): Promise<LibraryImportDeleteResult> {
    const importRow = this.db.select().from(schema.imports).where(eq(schema.imports.id, id)).get();
    const packIds = new Set<string>();
    if (importRow?.packId) packIds.add(importRow.packId);
    const packsByImport = this.db
      .select({ id: schema.packs.id })
      .from(schema.packs)
      .where(eq(schema.packs.importId, id))
      .all();
    for (const row of packsByImport) packIds.add(row.id);
    const sessionsByImport = this.db
      .select({
        id: schema.sessions.id,
        packId: schema.sessions.packId,
        projectId: schema.sessions.projectId,
      })
      .from(schema.sessions)
      .where(eq(schema.sessions.importId, id))
      .all();
    for (const row of sessionsByImport) packIds.add(row.packId);
    const packIdList = Array.from(packIds);
    const existingPackRows = packIdList.length
      ? this.db
          .select({ id: schema.packs.id })
          .from(schema.packs)
          .where(inArray(schema.packs.id, packIdList))
          .all()
      : [];
    const deletedPacks = existingPackRows.length;

    const sessionRows = packIdList.length
      ? this.db
          .select({
            id: schema.sessions.id,
            packId: schema.sessions.packId,
            projectId: schema.sessions.projectId,
          })
          .from(schema.sessions)
          .where(
            or(
              inArray(schema.sessions.packId, packIdList),
              eq(schema.sessions.importId, id),
            )!,
          )
          .all()
      : sessionsByImport;
    const sessionIds = Array.from(new Set(sessionRows.map((row) => row.id)));
    if (!importRow && !packIdList.length && !sessionIds.length) {
      return {
        deleted: false,
        importId: id,
        packs: 0,
        sessions: 0,
        messages: 0,
        parts: 0,
        events: 0,
        projects: 0,
        assets: 0,
      };
    }

    const countForSessions = async (table: "messages" | "parts" | "events"): Promise<number> => {
      let total = 0;
      for (let i = 0; i < sessionIds.length; i += 400) {
        hooks?.throwIfCanceled?.();
        const chunk = sessionIds.slice(i, i + 400);
        const placeholders = chunk.map(() => "?").join(",");
        const row = this.sqlite
          .query(`SELECT count(*) AS count FROM ${table} WHERE session_id IN (${placeholders})`)
          .get(...chunk) as { count?: number } | null;
        total += Number(row?.count ?? 0);
        await yieldToEventLoop();
      }
      return total;
    };

    const messageCount = sessionIds.length ? await countForSessions("messages") : 0;
    const partCount = sessionIds.length ? await countForSessions("parts") : 0;
    const eventCount = sessionIds.length ? await countForSessions("events") : 0;

    const projectIds = new Set<string>();
    for (const row of sessionRows) {
      if (row.projectId) projectIds.add(row.projectId);
    }
    if (packIdList.length) {
      const projectRows = this.db
        .select({ id: schema.projects.id })
        .from(schema.projects)
        .where(inArray(schema.projects.packId, packIdList))
        .all();
      for (const row of projectRows) projectIds.add(row.id);
    }

    let assets = 0;
    if (sessionIds.length) {
      const removed = await this.deleteSessions(sessionIds, hooks);
      assets = Number((removed as { assets?: number }).assets ?? 0);
    }
    // Delete packs that remained (for example packs with no sessions) and
    // clear their FTS entries before removing the pack row.
    for (const packId of packIdList) {
      hooks?.throwIfCanceled?.();
      const stillThere = this.db
        .select({ id: schema.packs.id })
        .from(schema.packs)
        .where(eq(schema.packs.id, packId))
        .get();
      if (!stillThere) continue;
      deletePackFtsEntries(this.sqlite, packId);
      this.db.delete(schema.packRetention).where(eq(schema.packRetention.packId, packId)).run();
      this.db.delete(schema.packs).where(eq(schema.packs.id, packId)).run();
      await yieldToEventLoop();
    }
    let deletedProjects = 0;
    for (const projectId of projectIds) {
      hooks?.throwIfCanceled?.();
      const remaining = this.db
        .select({ id: schema.sessions.id })
        .from(schema.sessions)
        .where(eq(schema.sessions.projectId, projectId))
        .limit(1)
        .get();
      if (remaining) continue;
      this.db.delete(schema.projects).where(eq(schema.projects.id, projectId)).run();
      deletedProjects += this.lastChanges();
      await yieldToEventLoop();
    }
    if (importRow) {
      this.db.delete(schema.imports).where(eq(schema.imports.id, id)).run();
    }

    return {
      deleted: true,
      importId: id,
      packs: deletedPacks,
      sessions: sessionIds.length,
      messages: messageCount,
      parts: partCount,
      events: eventCount,
      projects: deletedProjects,
      assets,
    };
  }

  async renameSessionTitle(sessionId: string, title: string): Promise<SessionMutationResult> {
    const key = sessionId.trim();
    if (!key) return { updated: 0, sessionId: null };
    const matches = this.db
      .select({ id: schema.sessions.id })
      .from(schema.sessions)
      .where(or(eq(schema.sessions.id, key), eq(schema.sessions.logicalId, key))!)
      .all();
    if (!matches.length) return { updated: 0, sessionId: null };
    const nextTitle = title.trim();
    this.db
      .update(schema.sessions)
      .set({ title: nextTitle })
      .where(or(eq(schema.sessions.id, key), eq(schema.sessions.logicalId, key))!)
      .run();
    return { updated: matches.length, sessionId: matches[0].id };
  }

  async renameProject(projectIdOrName: string, name: string): Promise<SessionMutationResult> {
    const key = projectIdOrName.trim();
    if (!key) return { updated: 0, projectId: null };
    let matches = this.db
      .select({ id: schema.projects.id, logicalId: schema.projects.logicalId })
      .from(schema.projects)
      .where(
        or(
          eq(schema.projects.id, key),
          eq(schema.projects.logicalId, key),
          eq(schema.projects.name, key),
        )!,
      )
      .all();
    if (!matches.length) {
      const lowered = key.toLowerCase();
      matches = this.db
        .select({ id: schema.projects.id, logicalId: schema.projects.logicalId })
        .from(schema.projects)
        .where(sql`lower(${schema.projects.name}) = ${lowered}`)
        .all();
    }
    if (!matches.length) return { updated: 0, projectId: null };
    const ids = Array.from(new Set(matches.map((row) => row.id)));
    const logicalIds = Array.from(
      new Set(matches.map((row) => row.logicalId).filter((value): value is string => Boolean(value))),
    );
    const nameConditions: SQL[] = [inArray(schema.projects.id, ids)];
    if (logicalIds.length) nameConditions.push(inArray(schema.projects.logicalId, logicalIds));
    const targetCond = nameConditions.length === 1 ? nameConditions[0] : or(...nameConditions)!;
    const nextName = name.trim();
    this.db
      .update(schema.projects)
      .set({ name: nextName, updatedAt: Date.now() })
      .where(targetCond)
      .run();
    const updated = this.lastChanges();
    return { updated, projectId: matches[0].id };
  }

  private resolveProjectRow(key: string): ProjectRow | null {
    const trimmed = key.trim();
    if (!trimmed) return null;
    const direct = this.db
      .select()
      .from(schema.projects)
      .where(
        or(
          eq(schema.projects.id, trimmed),
          eq(schema.projects.logicalId, trimmed),
          eq(schema.projects.name, trimmed),
          eq(schema.projects.worktree, trimmed),
        )!,
      )
      .all()[0];
    if (direct) return direct;
    const lowered = trimmed.toLowerCase();
    return (
      this.db
        .select()
        .from(schema.projects)
        .where(
          sql`lower(${schema.projects.name}) = ${lowered} OR lower(${schema.projects.worktree}) = ${lowered} OR lower(${schema.projects.logicalId}) = ${lowered}`,
        )
        .all()[0] ?? null
    );
  }

  private createManualProject(
    name: string,
    worktree: string,
    parentId: string | null = null,
    source?: string | null,
  ): ProjectRow {
    const id = newId("proj");
    const now = Date.now();
    const effectiveWorktree = worktree.trim() || name.trim();
    const row: ProjectInsert = {
      id,
      packId: null,
      vendorProjectId: `manual:${id}`,
      logicalId: `manual:${effectiveWorktree.toLowerCase() || id}`,
      name: name.trim() || effectiveWorktree,
      worktree: effectiveWorktree,
      parentId,
      iconColor: null,
      createdAt: now,
      updatedAt: now,
      vendorMetaJson: null,
      adapter: "manual",
      sourceId: null,
      provenanceJson: serializeJson({
        origin: "manual",
        createdBy: "library",
        ...(source ? { source } : {}),
      }),
      metadataJson: null,
    };
    this.db.insert(schema.projects).values(row).run();
    return this.db.select().from(schema.projects).where(eq(schema.projects.id, id)).get()!;
  }

  async createLibraryProject(input: {
    name: string;
    parentId?: string | null;
    worktree?: string;
    source?: string | null;
  }): Promise<Project> {
    const name = input.name.trim();
    if (!name) throw new Error("Project name is required");
    const parentId = input.parentId?.trim() || null;
    if (parentId) {
      const parent = this.db
        .select({ id: schema.projects.id })
        .from(schema.projects)
        .where(eq(schema.projects.id, parentId))
        .get();
      if (!parent) throw new Error("Parent project not found");
    }
    const row = this.createManualProject(
      name,
      input.worktree?.trim() || name,
      parentId,
      input.source ?? null,
    );
    return rowToProject(row);
  }

  async updateLibraryProject(
    projectId: string,
    patch: { name?: string; parentId?: string | null },
  ): Promise<Project | null> {
    const id = projectId.trim();
    if (!id) return null;
    const existing = this.db
      .select()
      .from(schema.projects)
      .where(eq(schema.projects.id, id))
      .get();
    if (!existing) return null;
    const name = patch.name === undefined ? existing.name : patch.name.trim();
    if (!name) throw new Error("Project name is required");
    let parentId = existing.parentId ?? null;
    if (patch.parentId !== undefined) {
      const nextParentId = patch.parentId?.trim() || null;
      if (nextParentId) {
        if (nextParentId === id) {
          throw new Error("A project cannot be nested inside itself");
        }
        let cursor: string | null = nextParentId;
        const seen = new Set<string>();
        while (cursor) {
          if (cursor === id) {
            throw new Error("A project cannot be nested inside its own subproject");
          }
          if (seen.has(cursor)) break;
          seen.add(cursor);
          const parentRow = this.db
            .select({ parentId: schema.projects.parentId })
            .from(schema.projects)
            .where(eq(schema.projects.id, cursor))
            .get();
          if (!parentRow) throw new Error("Parent project not found");
          cursor = parentRow.parentId ?? null;
        }
      }
      parentId = nextParentId;
    }
    this.db
      .update(schema.projects)
      .set({ name, parentId, updatedAt: Date.now() })
      .where(eq(schema.projects.id, id))
      .run();
    return this.getProject(id);
  }

  async deleteLibraryProject(
    projectId: string,
    options: {
      mode?: "delete" | "move";
      moveToProjectId?: string | null;
      source?: string | null;
    } = {},
  ): Promise<{
    deletedProjects: number;
    deletedSessions: number;
    movedSessions: number;
    targetProjectId: string | null;
  } | null> {
    const key = projectId.trim();
    if (!key) return null;
    let root = this.db
      .select()
      .from(schema.projects)
      .where(eq(schema.projects.id, key))
      .get();
    if (!root) {
      root = this.db
        .select()
        .from(schema.projects)
        .where(or(eq(schema.projects.logicalId, key), eq(schema.projects.name, key))!)
        .get();
    }
    if (!root) return null;
    const allRows = this.db
      .select({ id: schema.projects.id, parentId: schema.projects.parentId })
      .from(schema.projects)
      .all();
    const childrenByParent = new Map<string, string[]>();
    for (const row of allRows) {
      if (!row.parentId) continue;
      const list = childrenByParent.get(row.parentId) ?? [];
      list.push(row.id);
      childrenByParent.set(row.parentId, list);
    }
    const subtree = new Set<string>([root.id]);
    const queue = [root.id];
    while (queue.length) {
      const current = queue.shift() as string;
      for (const child of childrenByParent.get(current) ?? []) {
        if (!subtree.has(child)) {
          subtree.add(child);
          queue.push(child);
        }
      }
    }
    const projectIds = Array.from(subtree);
    const sessionRows = this.db
      .select({ id: schema.sessions.id })
      .from(schema.sessions)
      .where(inArray(schema.sessions.projectId, projectIds))
      .all();
    const sessionIds = sessionRows.map((row) => row.id);
    const mode = options.mode === "move" ? "move" : "delete";
    let deletedSessions = 0;
    let movedSessions = 0;
    let targetProjectId: string | null = null;
    if (mode === "delete") {
      if (sessionIds.length) {
        const removed = await this.deleteSessions(sessionIds);
        deletedSessions = removed.removedSessions;
      }
    } else {
      const parentTarget =
        root.parentId && root.parentId.trim() && !subtree.has(root.parentId)
          ? root.parentId
          : null;
      const requestedTarget = options.moveToProjectId?.trim() || parentTarget;
      if (requestedTarget) {
        const target = this.db
          .select({ id: schema.projects.id })
          .from(schema.projects)
          .where(eq(schema.projects.id, requestedTarget))
          .get();
        if (target && !subtree.has(target.id)) targetProjectId = target.id;
      }
      if (!targetProjectId) {
        const existingDefault = this.db
          .select()
          .from(schema.projects)
          .where(eq(schema.projects.name, "No project"))
          .all()
          .find((row) => !subtree.has(row.id));
        if (existingDefault) {
          targetProjectId = existingDefault.id;
        } else {
          const row = this.createManualProject(
            "No project",
            "No project",
            null,
            options.source ?? null,
          );
          targetProjectId = row.id;
        }
      }
      if (sessionIds.length && targetProjectId) {
        this.db
          .update(schema.sessions)
          .set({ projectId: targetProjectId })
          .where(inArray(schema.sessions.projectId, projectIds))
          .run();
        movedSessions = this.lastChanges();
      }
    }
    this.db
      .delete(schema.projects)
      .where(inArray(schema.projects.id, projectIds))
      .run();
    return {
      deletedProjects: projectIds.length,
      deletedSessions,
      movedSessions,
      targetProjectId,
    };
  }

  async moveSessionProject(
    sessionId: string,
    target: string | { projectId?: string; projectName?: string; worktree?: string; name?: string },
  ): Promise<SessionMutationResult> {
    const key = sessionId.trim();
    if (!key) return { updated: 0, sessionId: null, projectId: null };
    const sessionMatches = this.db
      .select({ id: schema.sessions.id })
      .from(schema.sessions)
      .where(or(eq(schema.sessions.id, key), eq(schema.sessions.logicalId, key))!)
      .all();
    if (!sessionMatches.length) return { updated: 0, sessionId: null, projectId: null };

    let projectRow: ProjectRow | null = null;
    let createName = "";
    let createWorktree = "";
    if (typeof target === "string") {
      const lookup = target.trim();
      if (!lookup) return { updated: 0, sessionId: sessionMatches[0].id, projectId: null };
      projectRow = this.resolveProjectRow(lookup);
      createName = lookup.includes("/")
        ? lookup.split(/[\\/]/).filter(Boolean).pop() || lookup
        : lookup;
      createWorktree = lookup;
    } else {
      const candidates = [target.projectId, target.projectName, target.name, target.worktree]
        .filter((value): value is string => typeof value === "string" && value.trim().length > 0)
        .map((value) => value.trim());
      for (const candidate of candidates) {
        projectRow = this.resolveProjectRow(candidate);
        if (projectRow) break;
      }
      if (!projectRow) {
        createName = (target.projectName ?? target.name ?? target.projectId ?? target.worktree ?? "").trim();
        createWorktree = (target.worktree ?? (target.projectId?.includes("/") ? target.projectId : "") ?? createName).trim() || createName;
        if (!createName) {
          return { updated: 0, sessionId: sessionMatches[0].id, projectId: null };
        }
      }
    }
    if (!projectRow) {
      projectRow = this.createManualProject(createName, createWorktree);
    }
    this.db
      .update(schema.sessions)
      .set({ projectId: projectRow.id })
      .where(or(eq(schema.sessions.id, key), eq(schema.sessions.logicalId, key))!)
      .run();
    const updated = this.lastChanges();
    return { updated, sessionId: sessionMatches[0].id, projectId: projectRow.id };
  }

  async deleteLibraryMessage(
    sessionId: string,
    messageId: string,
    hooks?: LibraryTaskHooks,
  ): Promise<SessionMutationResult> {
    const sessionKey = sessionId.trim();
    const messageKey = messageId.trim();
    if (!sessionKey || !messageKey) {
      return { deleted: 0, sessionId: sessionKey || null, messageId: messageKey || null };
    }
    const sessionRow = this.db
      .select({ id: schema.sessions.id })
      .from(schema.sessions)
      .where(or(eq(schema.sessions.id, sessionKey), eq(schema.sessions.logicalId, sessionKey))!)
      .all()[0];
    const resolvedSessionId = sessionRow?.id ?? sessionKey;
    const messageRow = this.db
      .select({ id: schema.messages.id })
      .from(schema.messages)
      .where(
        and(
          eq(schema.messages.id, messageKey),
          eq(schema.messages.sessionId, resolvedSessionId),
        )!,
      )
      .get();
    if (!messageRow) {
      return { deleted: 0, sessionId: resolvedSessionId, messageId: messageKey, parts: 0 };
    }
    const partRows = this.db
      .select({ id: schema.parts.id, assetSha256: schema.parts.assetSha256 })
      .from(schema.parts)
      .where(eq(schema.parts.messageId, messageKey))
      .all();
    const candidateAssets = partRows
      .map((row) => row.assetSha256)
      .filter((sha): sha is string => typeof sha === "string" && SHA256_RE.test(sha));
    this.db
      .update(schema.messages)
      .set({ parentId: null })
      .where(eq(schema.messages.parentId, messageKey))
      .run();
    const batchSize = 200;
    let deletedParts = 0;
    while (true) {
      hooks?.throwIfCanceled?.();
      const result = this.sqlite
        .query(
          "DELETE FROM parts WHERE id IN (SELECT id FROM parts WHERE message_id = ? LIMIT ?)",
        )
        .run(messageKey, batchSize);
      const changes = Number(result.changes ?? 0);
      if (changes === 0) break;
      deletedParts += changes;
      await hooks?.onProgress?.({
        progress: deletedParts,
        message: `Deleting message parts (${deletedParts})`,
      });
      await yieldToEventLoop();
    }
    this.db.delete(schema.messages).where(eq(schema.messages.id, messageKey)).run();
    const assets = await this.pruneOrphanedAssets(candidateAssets, hooks);
    return {
      deleted: 1,
      sessionId: resolvedSessionId,
      messageId: messageKey,
      parts: partRows.length,
      assets,
    };
  }

  async deleteLibrarySession(
    sessionId: string,
    hooks?: LibraryTaskHooks,
  ): Promise<SessionMutationResult> {
    const key = sessionId.trim();
    if (!key) return { deleted: 0, sessionId: null };
    const allSessions = this.db
      .select({
        id: schema.sessions.id,
        parentId: schema.sessions.parentId,
        logicalId: schema.sessions.logicalId,
        vendor: schema.sessions.vendor,
        originVendorSessionId: schema.sessions.originVendorSessionId,
      })
      .from(schema.sessions)
      .all();
    const roots = allSessions.filter(
      (row) => row.id === key || row.logicalId === key || row.originVendorSessionId === key,
    );
    if (!roots.length) return { deleted: 0, sessionId: null };
    const childrenByParent = new Map<string, string[]>();
    for (const row of allSessions) {
      if (!row.parentId) continue;
      const children = childrenByParent.get(row.parentId) ?? [];
      children.push(row.id);
      childrenByParent.set(row.parentId, children);
    }
    const toDelete = new Set<string>();
    const queue: string[] = [];
    for (const row of roots) {
      if (toDelete.has(row.id)) continue;
      toDelete.add(row.id);
      queue.push(row.id);
    }
    while (queue.length) {
      const current = queue.shift() as string;
      for (const child of childrenByParent.get(current) ?? []) {
        if (toDelete.has(child)) continue;
        toDelete.add(child);
        queue.push(child);
      }
    }
    const deleteIds = Array.from(toDelete);
    const deleteRows = allSessions.filter((row) => toDelete.has(row.id));
    const logicalIds = new Set<string>();
    for (const row of deleteRows) {
      if (row.logicalId) logicalIds.add(row.logicalId);
      logicalIds.add(`${row.vendor}:${row.id}`);
    }
    const messageCount = Number(
      this.db
        .select({ count: sql<number>`count(*)` })
        .from(schema.messages)
        .where(inArray(schema.messages.sessionId, deleteIds))
        .get()?.count ?? 0,
    );
    const partRows = this.db
      .select({ count: sql<number>`count(*)` })
      .from(schema.parts)
      .where(inArray(schema.parts.sessionId, deleteIds))
      .get();
    const partCount = Number(partRows?.count ?? 0);
    const eventRow = this.db
      .select({ count: sql<number>`count(*)` })
      .from(schema.events)
      .where(inArray(schema.events.sessionId, deleteIds))
      .get();
    const eventCount = Number(eventRow?.count ?? 0);
    const logicalList = Array.from(logicalIds);
    let metadataDeleted = 0;
    let tagsDeleted = 0;
    if (logicalList.length) {
      this.db
        .delete(schema.sessionMetadata)
        .where(inArray(schema.sessionMetadata.logicalSessionId, logicalList))
        .run();
      metadataDeleted = this.lastChanges();
      this.db
        .delete(schema.sessionTags)
        .where(inArray(schema.sessionTags.logicalSessionId, logicalList))
        .run();
      tagsDeleted = this.lastChanges();
    }
    const removed = await this.deleteSessions(deleteIds, hooks);
    return {
      deleted: removed.removedSessions,
      sessionId: roots[0].id,
      sessions: removed.removedSessions,
      messages: messageCount,
      parts: partCount,
      events: eventCount,
      metadata: metadataDeleted,
      tags: tagsDeleted,
    };
  }

  async listSessionIdsByProvider(provider: string): Promise<string[]> {
    const target = String(provider ?? "").trim().toLowerCase();
    if (!target) return [];
    const rows = this.db
      .select({
        id: schema.sessions.id,
        vendor: schema.sessions.vendor,
        logicalId: schema.sessions.logicalId,
      })
      .from(schema.sessions)
      .all();
    const matches = (vendor: string, logicalId: string | null): boolean => {
      const values = [vendor.toLowerCase()];
      if (logicalId) values.push(logicalId.toLowerCase().split(":")[0] ?? "");
      const matchesOne = (raw: string): boolean => {
        const value = raw.toLowerCase();
        if (!value) return false;
        if (value === target) return true;
        if (target.includes("opencode")) return value.includes("opencode");
        if (target === "pi" || target.includes("pi-coding")) {
          return /^pi($|[-_: ])/.test(value) || value.includes("pi-coding");
        }
        if (target.includes("jcode") || target.includes("j-code")) {
          return value.includes("jcode") || value.includes("j-code");
        }
        if (target.includes("antigravity") || target === "agy") {
          return value.includes("antigravity") || value === "agy";
        }
        if (
          target.includes("claude-code") ||
          target.includes("claude_code") ||
          target.includes("claudecode")
        ) {
          return (
            value.includes("claude-code") ||
            value.includes("claude_code") ||
            value.includes("claudecode")
          );
        }
        if (target === "claude") {
          return value.includes("claude") && !value.includes("claude-code");
        }
        if (target.includes("codex")) return value.includes("codex");
        if (target.includes("chatgpt") || target.includes("openai")) {
          return value.includes("chatgpt") || value.includes("openai");
        }
        if (target.includes("gemini")) return value.includes("gemini");
        return value.includes(target);
      };
      return values.some(matchesOne);
    };
    return rows.filter((row) => matches(row.vendor, row.logicalId)).map((row) => row.id);
  }

  async previewLibraryCleanup(
    request: LibraryCleanupRequest,
    hooks?: LibraryTaskHooks,
  ): Promise<LibraryCleanupResult> {
    const exec = await runLibraryCleanup(
      this.sqlite,
      { assetsDir: this.assetsDir },
      request,
      false,
      hooks,
    );
    return { ...exec.result, previewOnly: true };
  }

  async applyLibraryCleanup(
    request: LibraryCleanupRequest,
    hooks?: LibraryTaskHooks,
  ): Promise<LibraryCleanupResult> {
    hooks?.throwIfCanceled?.();
    const exec = await runLibraryCleanup(
      this.sqlite,
      { assetsDir: this.assetsDir },
      request,
      true,
      hooks,
    );
    if (exec.changed) {
      for (const packId of exec.affectedPackIds) this.refreshPackCounts(packId);
      if (request.recordTransform !== false) {
        const record = await this.recordCleanupTransform({
          presetId: exec.result.summary.presetId,
          presetVersion: exec.result.summary.presetVersion,
          packId: request.packId ?? null,
          sourceHash: exec.sourceHash,
          summary: exec.result.summary,
          scope: exec.scope,
        });
        return { ...exec.result, previewOnly: false, transformRecordId: record.id };
      }
    }
    return { ...exec.result, previewOnly: false };
  }

  private expandSessionClosure(
    seedRows: Array<{ id: string; parentId: string | null }>,
  ): Map<string, string | null> {
    const closure = new Map<string, string | null>();
    for (const row of seedRows) {
      if (!row.id) continue;
      closure.set(row.id, row.parentId ?? null);
    }
    let frontier = Array.from(closure.keys());
    while (frontier.length) {
      const next: string[] = [];
      for (let i = 0; i < frontier.length; i += 400) {
        const chunk = frontier.slice(i, i + 400);
        const children = this.db
          .select({ id: schema.sessions.id, parentId: schema.sessions.parentId })
          .from(schema.sessions)
          .where(inArray(schema.sessions.parentId, chunk))
          .all();
        for (const child of children) {
          if (closure.has(child.id)) continue;
          closure.set(child.id, child.parentId ?? null);
          next.push(child.id);
        }
      }
      frontier = next;
    }
    return closure;
  }

  private resolvePruneClosure(scope: LibraryPruneScope): {
    hasSessionScope: boolean;
    seedIds: Set<string>;
    closure: Map<string, string | null> | null;
  } {
    const sessionKeys = Array.from(
      new Set([
        ...normalizeListInput(scope.sessionIds),
        ...normalizeListInput(scope.logicalSessionIds),
      ]),
    );
    const searchIds = normalizeListInput(scope.searchIds);
    const projectIds = normalizeListInput(scope.projectIds);
    const tagNames = normalizeListInput(scope.tagNames);
    const hasSessionScope =
      sessionKeys.length > 0 ||
      searchIds.length > 0 ||
      projectIds.length > 0 ||
      tagNames.length > 0;
    if (!hasSessionScope) {
      return { hasSessionScope: false, seedIds: new Set(), closure: null };
    }
    const conditions: SQL[] = [];
    if (sessionKeys.length) {
      conditions.push(
        or(
          inArray(schema.sessions.id, sessionKeys),
          inArray(schema.sessions.logicalId, sessionKeys),
          inArray(schema.sessions.originVendorSessionId, sessionKeys),
        )!,
      );
    }
    if (projectIds.length) {
      conditions.push(
        or(
          inArray(schema.sessions.projectId, projectIds),
          sql`${schema.sessions.projectId} IN (SELECT id FROM projects WHERE logical_id IN (${sql.join(projectIds.map((id) => sql`${id}`), sql`, `)}))`,
        )!,
      );
    }
    if (tagNames.length) {
      conditions.push(
        sql`EXISTS (SELECT 1 FROM session_tags st INNER JOIN tags t ON t.id = st.tag_id WHERE st.logical_session_id = COALESCE(${schema.sessions.logicalId}, ${schema.sessions.vendor} || ':' || ${schema.sessions.id}) AND t.name IN (${sql.join(tagNames.map((name) => sql`${name}`), sql`, `)}))`,
      );
    }
    if (searchIds.length) {
      const matched = new Set<string>();
      const sessionMatches = this.db
        .select({ id: schema.sessions.id })
        .from(schema.sessions)
        .where(
          or(
            inArray(schema.sessions.id, searchIds),
            inArray(schema.sessions.logicalId, searchIds),
            inArray(schema.sessions.originVendorSessionId, searchIds),
          )!,
        )
        .all();
      for (const row of sessionMatches) matched.add(row.id);
      const partMatches = this.db
        .selectDistinct({ id: schema.parts.sessionId })
        .from(schema.parts)
        .where(
          or(
            inArray(schema.parts.messageId, searchIds),
            inArray(schema.parts.id, searchIds),
          )!,
        )
        .all();
      for (const row of partMatches) matched.add(row.id);
      conditions.push(
        matched.size ? inArray(schema.sessions.id, Array.from(matched)) : sql`0 = 1`,
      );
    }
    const where =
      conditions.length === 1 ? conditions[0] : and(...conditions)!;
    const seeds = this.db
      .select({ id: schema.sessions.id, parentId: schema.sessions.parentId })
      .from(schema.sessions)
      .where(where)
      .all();
    const closure = this.expandSessionClosure(seeds);
    return {
      hasSessionScope: true,
      seedIds: new Set(seeds.map((row) => row.id)),
      closure,
    };
  }

  private resolveSubagentPruneTargets(
    scope: LibraryPruneScope,
    closureInfo: {
      hasSessionScope: boolean;
      closure: Map<string, string | null> | null;
    },
  ): string[] {
    if (closureInfo.closure) {
      return Array.from(closureInfo.closure.entries())
        .filter(([, parentId]) => parentId !== null)
        .map(([id]) => id);
    }
    const messageIds = normalizeListInput(scope.messageIds);
    const partIds = normalizeListInput(scope.partIds);
    if (messageIds.length || partIds.length) {
      const filters: SQL[] = [];
      if (messageIds.length) filters.push(inArray(schema.parts.messageId, messageIds));
      if (partIds.length) filters.push(inArray(schema.parts.id, partIds));
      const where = filters.length === 1 ? filters[0] : and(...filters)!;
      const seedIds = this.db
        .selectDistinct({ id: schema.parts.sessionId })
        .from(schema.parts)
        .where(where)
        .all()
        .map((row) => row.id);
      if (!seedIds.length) return [];
      const seeds = this.db
        .select({ id: schema.sessions.id, parentId: schema.sessions.parentId })
        .from(schema.sessions)
        .where(inArray(schema.sessions.id, seedIds))
        .all();
      const closure = this.expandSessionClosure(seeds);
      return Array.from(closure.entries())
        .filter(([, parentId]) => parentId !== null)
        .map(([id]) => id);
    }
    return this.db
      .select({ id: schema.sessions.id })
      .from(schema.sessions)
      .where(sql`${schema.sessions.parentId} IS NOT NULL`)
      .all()
      .map((row) => row.id);
  }

  private async prunePartClasses(args: {
    classes: Set<LibraryPrunePartClass>;
    sessionIds: string[] | null;
    messageIds: string[];
    partIds: string[];
    preview: boolean;
    checkCanceled: () => void;
    report: (message: string, totalKnown?: boolean) => Promise<void>;
  }): Promise<PruneAccumulator> {
    const totals = emptyPruneAccumulator();
    if (!args.classes.size) return totals;
    if (args.sessionIds !== null && args.sessionIds.length === 0) return totals;

    const toolTypeSql = sql`(${schema.parts.type} = 'tool' OR ${schema.parts.type} LIKE 'tool%')`;
    const outputSql = sql`(${schema.parts.dataJson} LIKE ${'%"output"%'} OR ${schema.parts.dataJson} LIKE ${'%"content"%'} OR ${schema.parts.dataJson} LIKE ${'%"error"%'} OR ${schema.parts.dataJson} LIKE ${'%"result"%'})`;
    const conditions: SQL[] = [];
    if (args.sessionIds !== null) {
      conditions.push(inArray(schema.parts.sessionId, args.sessionIds));
    }
    if (args.messageIds.length) {
      conditions.push(inArray(schema.parts.messageId, args.messageIds));
    }
    if (args.partIds.length) {
      conditions.push(inArray(schema.parts.id, args.partIds));
    }
    if (!conditions.length) conditions.push(sql`1 = 1`);

    const hasToolClass =
      args.classes.has("tool_call") || args.classes.has("tool_output");
    const hasOutputExpr: SQL<number> = hasToolClass
      ? sql<number>`CASE WHEN ${toolTypeSql} AND ${outputSql} THEN 1 ELSE 0 END`
      : sql<number>`0`;
    let matchedParts = 0;
    let prunedParts = 0;
    let lastId: string | null = null;
    const pageSize = 200;
    const updateBatchSize = 50;

    while (true) {
      args.checkCanceled();
      const pageConditions: SQL[] =
        lastId === null
          ? conditions
          : [...conditions, sql`${schema.parts.id} > ${lastId}`];
      const pageWhere: SQL =
        pageConditions.length === 1 ? pageConditions[0] : and(...pageConditions)!;
      const rows = this.db
        .select({
          id: schema.parts.id,
          type: schema.parts.type,
          messageId: schema.parts.messageId,
          sessionId: schema.parts.sessionId,
          hasOutput: hasOutputExpr,
        })
        .from(schema.parts)
        .where(pageWhere)
        .orderBy(asc(schema.parts.id))
        .limit(pageSize)
        .all();
      if (!rows.length) break;
      lastId = rows[rows.length - 1].id;

      const idsByClass: Record<LibraryPrunePartClass, string[]> = {
        thinking: [],
        tool_call: [],
        tool_output: [],
      };
      for (const row of rows) {
        args.checkCanceled();
        let cls: LibraryPrunePartClass | null = null;
        if (isThinkingPartType(row.type)) {
          if (args.classes.has("thinking")) cls = "thinking";
        } else if (isToolPartType(row.type)) {
          const hasOutput = Number(row.hasOutput) === 1;
          if (args.classes.has("tool_call") && args.classes.has("tool_output")) {
            cls = hasOutput ? "tool_output" : "tool_call";
          } else if (args.classes.has("tool_output")) {
            cls = hasOutput ? "tool_output" : null;
          } else if (args.classes.has("tool_call")) {
            cls = "tool_call";
          }
        }
        if (!cls) continue;
        totals.byClass[cls] += 1;
        idsByClass[cls].push(row.id);
        matchedParts += 1;
        totals.messageIds.add(row.messageId);
        totals.sessionIds.add(row.sessionId);
      }

      if (!args.preview) {
        for (const cls of PART_PRUNE_CLASSES) {
          const ids = idsByClass[cls];
          if (!ids.length) continue;
          const stub = PRUNE_STUBS[cls];
          for (let i = 0; i < ids.length; i += updateBatchSize) {
            args.checkCanceled();
            const chunk = ids.slice(i, i + updateBatchSize);
            this.db
              .update(schema.parts)
              .set({ textContent: stub, dataJson: "{}" })
              .where(inArray(schema.parts.id, chunk))
              .run();
            prunedParts += this.lastChanges();
            await yieldToEventLoop();
          }
        }
      }
      await args.report(
        args.preview
          ? `Scanning ${matchedParts} matching parts`
          : `Cleared ${prunedParts} / ${matchedParts} matching parts`,
      );
      await yieldToEventLoop();
    }

    totals.matchedParts += matchedParts;
    totals.prunedParts += args.preview ? 0 : prunedParts;
    if (!args.preview) {
      await args.report(`Cleared ${prunedParts} matching parts`, true);
    }
    return totals;
  }

  private async clearSubagentSessions(args: {
    sessionIds: string[];
    preview: boolean;
    checkCanceled: () => void;
    report: (message: string, totalKnown?: boolean) => Promise<void>;
  }): Promise<PruneAccumulator> {
    const totals = emptyPruneAccumulator();
    if (!args.sessionIds.length) return totals;
    const sessionChunkSize = 25;
    const deleteBatchSize = 100;
    let removedParts = 0;
    let removedMessages = 0;

    for (let offset = 0; offset < args.sessionIds.length; offset += sessionChunkSize) {
      args.checkCanceled();
      const chunk = args.sessionIds.slice(offset, offset + sessionChunkSize);
      const partRows = this.db
        .select({
          id: schema.parts.id,
          sessionId: schema.parts.sessionId,
          messageId: schema.parts.messageId,
          type: schema.parts.type,
          dataJson: schema.parts.dataJson,
        })
        .from(schema.parts)
        .where(inArray(schema.parts.sessionId, chunk))
        .all();
      const totalByMessage = new Map<string, number>();
      const removedByMessage = new Map<string, number>();
      const removedPartIds: string[] = [];

      for (const row of partRows) {
        args.checkCanceled();
        totalByMessage.set(row.messageId, (totalByMessage.get(row.messageId) ?? 0) + 1);
        let remove = false;
        if (isThinkingPartType(row.type)) {
          totals.byClass.thinking += 1;
          remove = true;
        } else if (isToolPartType(row.type)) {
          const cls = toolPartHasOutput(row.dataJson) ? "tool_output" : "tool_call";
          totals.byClass[cls] += 1;
          remove = true;
        } else if (!SUBAGENT_CLEAR_KEEP_TYPES.has(row.type)) {
          remove = true;
        }
        if (!remove) continue;
        removedPartIds.push(row.id);
        removedByMessage.set(row.messageId, (removedByMessage.get(row.messageId) ?? 0) + 1);
        totals.sessionIds.add(row.sessionId);
        totals.messageIds.add(row.messageId);
      }

      const deleteMessageIds = Array.from(removedByMessage.entries())
        .filter(([messageId, count]) => count === (totalByMessage.get(messageId) ?? 0))
        .map(([messageId]) => messageId);
      const eventRows = this.db
        .selectDistinct({ sessionId: schema.events.sessionId })
        .from(schema.events)
        .where(inArray(schema.events.sessionId, chunk))
        .all();
      for (const row of eventRows) totals.sessionIds.add(row.sessionId);

      totals.matchedParts += removedPartIds.length;
      if (!args.preview) {
        for (let i = 0; i < removedPartIds.length; i += deleteBatchSize) {
          args.checkCanceled();
          const ids = removedPartIds.slice(i, i + deleteBatchSize);
          this.db.delete(schema.parts).where(inArray(schema.parts.id, ids)).run();
          removedParts += this.lastChanges();
        }
        for (let i = 0; i < deleteMessageIds.length; i += deleteBatchSize) {
          args.checkCanceled();
          const ids = deleteMessageIds.slice(i, i + deleteBatchSize);
          this.db.delete(schema.messages).where(inArray(schema.messages.id, ids)).run();
          removedMessages += ids.length;
        }
        if (eventRows.length) {
          this.db.delete(schema.events).where(inArray(schema.events.sessionId, chunk)).run();
        }
      }
      await args.report(
        args.preview
          ? `Scanning ${totals.matchedParts} removable subagent parts`
          : `Cleared ${removedParts} subagent parts`,
      );
      await yieldToEventLoop();
    }

    totals.prunedParts = args.preview ? 0 : removedParts;
    if (!args.preview) {
      await args.report(
        `Cleared ${removedParts} parts and ${removedMessages} messages across ${totals.sessionIds.size} subagent sessions`,
        true,
      );
    }
    return totals;
  }

  async pruneLibraryParts(
    request: LibraryPruneRequest,
    hooks?: LibraryTaskHooks,
  ): Promise<LibraryPruneResult> {
    const requested =
      request.classes && request.classes.length
        ? request.classes
        : PART_PRUNE_CLASSES;
    const selected = new Set<LibraryPruneClass>(
      requested.filter((value): value is LibraryPruneClass => isPruneClass(value)),
    );
    const partClasses = new Set<LibraryPrunePartClass>(
      Array.from(selected).filter(isPartPruneClass),
    );
    const clearSubagents = selected.has("subagent_clear");
    const detailSubagents = selected.has("subagent_detail") && !clearSubagents;
    const emptyResult: LibraryPruneResult = {
      matchedParts: 0,
      affectedMessages: 0,
      affectedSessions: 0,
      prunedParts: 0,
      preview: Boolean(request.preview),
      byClass: { thinking: 0, tool_call: 0, tool_output: 0 },
    };
    if (!selected.size) return emptyResult;

    const preview = Boolean(request.preview);
    const scope = request.scope ?? {};
    const messageIds = normalizeListInput(scope.messageIds);
    const partIds = normalizeListInput(scope.partIds);
    const hasMessageScope = messageIds.length > 0 || partIds.length > 0;
    const closureInfo = this.resolvePruneClosure(scope);
    const totals = emptyPruneAccumulator();
    const aggregate = (next: PruneAccumulator) => {
      totals.matchedParts += next.matchedParts;
      totals.prunedParts += next.prunedParts;
      totals.byClass.thinking += next.byClass.thinking;
      totals.byClass.tool_call += next.byClass.tool_call;
      totals.byClass.tool_output += next.byClass.tool_output;
      for (const id of next.messageIds) totals.messageIds.add(id);
      for (const id of next.sessionIds) totals.sessionIds.add(id);
    };
    const checkCanceled = () => hooks?.throwIfCanceled?.();
    const report = async (message: string, totalKnown = false) => {
      await hooks?.onProgress?.({
        progress: totals.matchedParts,
        ...(totalKnown ? { total: totals.matchedParts } : {}),
        message,
      });
    };

    if (partClasses.size) {
      let sessionIds: string[] | null = null;
      if (closureInfo.hasSessionScope) {
        const ids = hasMessageScope
          ? Array.from(closureInfo.seedIds)
          : Array.from(closureInfo.closure?.keys() ?? []);
        sessionIds = ids;
      }
      aggregate(
        await this.prunePartClasses({
          classes: partClasses,
          sessionIds,
          messageIds,
          partIds,
          preview,
          checkCanceled,
          report,
        }),
      );
    }

    if (detailSubagents || clearSubagents) {
      const targetIds = this.resolveSubagentPruneTargets(scope, closureInfo);
      if (targetIds.length) {
        if (detailSubagents) {
          aggregate(
            await this.prunePartClasses({
              classes: new Set(PART_PRUNE_CLASSES),
              sessionIds: targetIds,
              messageIds: [],
              partIds: [],
              preview,
              checkCanceled,
              report,
            }),
          );
        }
        if (clearSubagents) {
          aggregate(
            await this.clearSubagentSessions({
              sessionIds: targetIds,
              preview,
              checkCanceled,
              report,
            }),
          );
        }
      }
    }

    return {
      matchedParts: totals.matchedParts,
      affectedMessages: totals.messageIds.size,
      affectedSessions: totals.sessionIds.size,
      prunedParts: preview ? 0 : totals.prunedParts,
      preview,
      byClass: totals.byClass,
    };
  }

  async searchLibrary(request: LibrarySearchRequest): Promise<LibrarySearchResult> {
    const req = request ?? {};
    const qRaw = (req.q ?? req.query ?? "").trim();
    const terms = qRaw.split(/\s+/).filter(Boolean);
    const tags = new Set<string>(normalizeListInput(req.tags));
    const excludeTags = new Set<string>(normalizeListInput(req.excludeTags));
    const providers = new Set<string>(normalizeListInput(req.provider));
    const vendors = new Set<string>(normalizeListInput(req.vendor));
    const scopes = new Set<LibrarySearchScope>();
    for (const item of req.roles ?? []) scopes.add(item);
    for (const item of req.scopes ?? []) scopes.add(item);
    if (req.scope && req.scope !== "all" && req.scope !== "title") scopes.add(req.scope);
    let titleOnly = req.scope === "title";
    let pinned = Boolean(req.pinned);
    let hasAssets = Boolean(req.hasAssets);
    let hasSubagent = Boolean(req.hasSubagent);
    let ascii = Boolean(req.ascii);
    let before = req.before;
    let after = req.after;
    let includeHidden = Boolean(req.includeHidden);
    let includeTrashed = Boolean(req.includeTrashed);
    let includePurged = Boolean(req.includePurged);
    const requiredHas = new Set<string>();
    const projectTerms: string[] = [];
    const chatTitleTerms: string[] = [];
    const importIds = new Set<string>();

    for (const token of req.tokens ?? []) {
      if (!token || typeof token !== "object") continue;
      const key = String(token.key ?? "").trim().toLowerCase();
      const value = String(token.value ?? "").trim();
      if (!key || !value) continue;
      if (key === "tag") tags.add(value);
      else if (key === "excludetag" || key === "exclude_tag") excludeTags.add(value);
      else if (key === "provider") providers.add(value);
      else if (key === "vendor") vendors.add(value);
      else if (key === "project") projectTerms.push(value);
      else if (key === "chattitle" || key === "chat_title" || key === "title") {
        chatTitleTerms.push(value);
      }
      else if (key === "import" || key === "batch") importIds.add(value);
      else if (key === "before") before = before ?? value;
      else if (key === "after") after = after ?? value;
      else if (key === "is") {
        const lower = value.toLowerCase();
        if (lower === "pinned") pinned = true;
        else if (lower === "ascii") ascii = true;
        else if (lower === "hidden") includeHidden = true;
      } else if (key === "has") {
        const lower = value.toLowerCase();
        if (lower === "thinking") {
          scopes.add("thinking");
          requiredHas.add("thinking");
        } else if (lower === "tools" || lower === "tool_call" || lower === "tool_output") {
          scopes.add("tools");
          requiredHas.add("tools");
        } else if (lower === "attachment" || lower === "attachments" || lower === "assets") {
          hasAssets = true;
        } else if (lower === "subagent" || lower === "subagents") {
          hasSubagent = true;
        }
      }
    }

    const conditions: SQL[] = [];
    const visibilityParts: SQL[] = [];
    if (!includeHidden) visibilityParts.push(sql`sm.hidden = 1`);
    if (!includeTrashed) visibilityParts.push(sql`sm.trashed = 1`);
    if (!includePurged) visibilityParts.push(sql`sm.lifecycle = 'purged'`);
    if (visibilityParts.length) {
      const logicalExpr = sql`COALESCE(${schema.sessions.logicalId}, ${schema.sessions.vendor} || ':' || ${schema.sessions.id})`;
      conditions.push(
        sql`NOT EXISTS (SELECT 1 FROM session_metadata sm WHERE sm.logical_session_id = ${logicalExpr} AND (${sql.join(visibilityParts, sql` OR `)}))`,
      );
    }
    const projectIds = Array.from(
      new Set(
        [
          ...(req.projectId ? [req.projectId] : []),
          ...(req.projectIds ?? []),
        ]
          .map((id) => id.trim())
          .filter(Boolean),
      ),
    );
    if (projectIds.length) {
      conditions.push(
        or(
          inArray(schema.sessions.projectId, projectIds),
          sql`${schema.sessions.projectId} IN (SELECT id FROM projects WHERE logical_id IN (${sql.join(projectIds.map((id) => sql`${id}`), sql`, `)}))`,
        )!,
      );
    }
    for (const term of projectTerms) {
      const pattern = `%${escapeLikePattern(term.toLowerCase())}%`;
      conditions.push(
        sql`(lower(COALESCE(${schema.projects.name}, '')) LIKE ${pattern} ESCAPE '\\' OR lower(COALESCE(${schema.projects.worktree}, '')) LIKE ${pattern} ESCAPE '\\' OR lower(COALESCE(${schema.projects.logicalId}, '')) LIKE ${pattern} ESCAPE '\\')`,
      );
    }
    for (const term of chatTitleTerms) {
      const pattern = `%${escapeLikePattern(term.toLowerCase())}%`;
      conditions.push(
        sql`lower(COALESCE(${schema.sessions.title}, '')) LIKE ${pattern} ESCAPE '\\'`,
      );
    }
    if (importIds.size) {
      const list = Array.from(importIds);
      conditions.push(
        or(
          ...list.map((value) => {
            const pattern = `%${escapeLikePattern(value.toLowerCase())}%`;
            return sql`lower(COALESCE(${schema.sessions.importId}, '')) LIKE ${pattern} ESCAPE '\\'`;
          }),
        )!,
      );
    }
    if (providers.size) {
      const list = Array.from(providers);
      conditions.push(
        or(
          ...list.map((value) => {
            const pattern = `%${escapeLikePattern(value.toLowerCase())}%`;
            return sql`(lower(COALESCE(${schema.messages.providerId}, '')) LIKE ${pattern} ESCAPE '\\' OR lower(COALESCE(${schema.sessions.vendor}, '')) LIKE ${pattern} ESCAPE '\\')`;
          }),
        )!,
      );
    }
    if (vendors.size) {
      const list = Array.from(vendors);
      conditions.push(
        or(
          ...list.map((value) => {
            const pattern = `%${escapeLikePattern(value.toLowerCase())}%`;
            return sql`lower(COALESCE(${schema.sessions.vendor}, '')) LIKE ${pattern} ESCAPE '\\'`;
          }),
        )!,
      );
    }
    if (tags.size) {
      const list = Array.from(tags);
      const tagList = sql.join(list.map((name) => sql`${name}`), sql`, `);
      if (req.tagMatchMode === "all" && list.length > 1) {
        conditions.push(
          sql`COALESCE(${schema.sessions.logicalId}, ${schema.sessions.vendor} || ':' || ${schema.sessions.id}) IN (SELECT st.logical_session_id FROM session_tags st INNER JOIN tags t ON t.id = st.tag_id WHERE t.name IN (${tagList}) GROUP BY st.logical_session_id HAVING COUNT(DISTINCT t.name) = ${list.length})`,
        );
      } else {
        conditions.push(
          sql`COALESCE(${schema.sessions.logicalId}, ${schema.sessions.vendor} || ':' || ${schema.sessions.id}) IN (SELECT st.logical_session_id FROM session_tags st INNER JOIN tags t ON t.id = st.tag_id WHERE t.name IN (${tagList}))`,
        );
      }
    }
    if (excludeTags.size) {
      const list = Array.from(excludeTags);
      conditions.push(
        sql`COALESCE(${schema.sessions.logicalId}, ${schema.sessions.vendor} || ':' || ${schema.sessions.id}) NOT IN (SELECT st.logical_session_id FROM session_tags st INNER JOIN tags t ON t.id = st.tag_id WHERE t.name IN (${sql.join(list.map((name) => sql`${name}`), sql`, `)}))`,
      );
    }
    if (scopes.size) {
      const scopeConditions: SQL[] = [];
      for (const scope of scopes) {
        if (scope === "user") {
          scopeConditions.push(eq(schema.messages.role, "user"));
        } else if (scope === "assistant") {
          scopeConditions.push(
            and(
              eq(schema.messages.role, "assistant"),
              sql`${schema.parts.type} NOT IN ('reasoning','thinking','tool','tool_result','tool-result','tool-output')`,
            )!,
          );
        } else if (scope === "tools") {
          scopeConditions.push(
            or(
              sql`${schema.parts.type} IN ('tool','tool_result','tool-result','tool-output')`,
              inArray(schema.messages.role, ["tool", "toolResult", "tool_result"]),
            )!,
          );
        } else if (scope === "thinking") {
          scopeConditions.push(sql`${schema.parts.type} IN ('reasoning','thinking')`);
        }
      }
      if (scopeConditions.length === 1) conditions.push(scopeConditions[0]);
      else if (scopeConditions.length > 1) conditions.push(or(...scopeConditions)!);
    }
    const fullHaystack = sql`COALESCE(${schema.parts.textContent}, '') || ' ' || COALESCE(${schema.parts.toolName}, '') || ' ' || COALESCE(${schema.sessions.title}, '') || ' ' || COALESCE(${schema.sessions.summary}, '') || ' ' || COALESCE(${schema.messages.agent}, '') || ' ' || COALESCE(${schema.messages.modelId}, '') || ' ' || COALESCE(${schema.messages.providerId}, '') || ' ' || COALESCE(${schema.messages.role}, '') || ' ' || COALESCE(${schema.messages.kind}, '')`;
    const titleHaystack = sql`COALESCE(${schema.sessions.title}, '') || ' ' || COALESCE(${schema.sessions.summary}, '')`;
    const haystack = titleOnly ? titleHaystack : fullHaystack;
    for (const term of terms) {
      const pattern = `%${escapeLikePattern(term.toLowerCase())}%`;
      if (titleOnly) {
        conditions.push(sql`${titleHaystack} LIKE ${pattern} ESCAPE '\\'`);
        continue;
      }
      const ftsQuery = escapeFtsPrefixQuery(term);
      const partRowid = sql.raw("parts.rowid");
      const termClauses: SQL[] = [
        ftsQuery
          ? sql`${partRowid} IN (SELECT rowid FROM messages_fts WHERE messages_fts MATCH ${ftsQuery})`
          : sql`lower(COALESCE(${schema.parts.textContent}, '')) LIKE ${pattern} ESCAPE '\\'`,
        sql`${partRowid} IN (SELECT part_rowid FROM part_tool_names WHERE lower(tool_name) LIKE ${pattern} ESCAPE '\\')`,
        sql`${schema.parts.sessionId} IN (SELECT id FROM sessions WHERE lower(COALESCE(title, '') || ' ' || COALESCE(summary, '')) LIKE ${pattern} ESCAPE '\\')`,
        sql`${schema.parts.messageId} IN (SELECT id FROM messages WHERE lower(COALESCE(agent, '') || ' ' || COALESCE(model_id, '') || ' ' || COALESCE(provider_id, '') || ' ' || COALESCE(role, '') || ' ' || COALESCE(kind, '')) LIKE ${pattern} ESCAPE '\\')`,
      ];
      conditions.push(or(...termClauses)!);
    }
    if (ascii) {
      conditions.push(
        sql`length(CAST(${haystack} AS BLOB)) = length(${haystack})`,
      );
    }
    const beforeTs = parseBoundaryTimestamp(before, "end");
    if (beforeTs !== null) {
      conditions.push(
        sql`COALESCE(${schema.messages.createdAt}, ${schema.sessions.updatedAt}, ${schema.sessions.createdAt}, 0) <= ${beforeTs}`,
      );
    }
    const afterTs = parseBoundaryTimestamp(after, "start");
    if (afterTs !== null) {
      conditions.push(
        sql`COALESCE(${schema.messages.createdAt}, ${schema.sessions.updatedAt}, ${schema.sessions.createdAt}, 0) >= ${afterTs}`,
      );
    }
    if (pinned) conditions.push(eq(schema.sessions.pinned, 1));
    if (hasAssets) {
      conditions.push(
        sql`EXISTS (SELECT 1 FROM parts p2 WHERE p2.session_id = ${schema.sessions.id} AND p2.asset_sha256 IS NOT NULL)`,
      );
    }
    if (hasSubagent) {
      conditions.push(
        sql`${schema.sessions.id} IN (SELECT parent_id FROM sessions WHERE parent_id IS NOT NULL)`,
      );
    }
    for (const kind of requiredHas) {
      if (kind === "thinking") {
        conditions.push(
          sql`EXISTS (SELECT 1 FROM parts p3 WHERE p3.session_id = ${schema.sessions.id} AND p3.type IN ('reasoning','thinking'))`,
        );
      } else if (kind === "tools") {
        conditions.push(
          sql`EXISTS (SELECT 1 FROM parts p4 INNER JOIN messages m4 ON m4.id = p4.message_id WHERE p4.session_id = ${schema.sessions.id} AND (p4.type IN ('tool','tool_result','tool-result','tool-output') OR m4.role IN ('tool','toolResult','tool_result')))`,
        );
      }
    }

    const page = Math.max(1, Math.floor(Number(req.page ?? 1)) || 1);
    const limit = Math.min(200, Math.max(1, Math.floor(Number(req.limit ?? 25)) || 25));
    const offset = (page - 1) * limit;
    const whereCond = conditions.length === 1 ? conditions[0] : and(...conditions)!;

    const totalRow = this.db
      .select({ count: sql<number>`count(*)` })
      .from(schema.parts)
      .innerJoin(schema.messages, eq(schema.parts.messageId, schema.messages.id))
      .innerJoin(schema.sessions, eq(schema.parts.sessionId, schema.sessions.id))
      .leftJoin(schema.projects, eq(schema.sessions.projectId, schema.projects.id))
      .where(whereCond)
      .get();
    const total = Number(totalRow?.count ?? 0);
    if (total === 0) {
      return { hits: [], total: 0, page, limit, hasMore: false };
    }
    const rows = this.db
      .select({
        sessionId: schema.sessions.id,
        logicalId: schema.sessions.logicalId,
        title: schema.sessions.title,
        vendor: schema.sessions.vendor,
        projectId: schema.sessions.projectId,
        projectName: schema.projects.name,
        sessionUpdatedAt: schema.sessions.updatedAt,
        messageId: schema.messages.id,
        role: schema.messages.role,
        providerId: schema.messages.providerId,
        messageCreatedAt: schema.messages.createdAt,
        partId: schema.parts.id,
        partType: schema.parts.type,
        textContent: schema.parts.textContent,
        toolName: schema.parts.toolName,
      })
      .from(schema.parts)
      .innerJoin(schema.messages, eq(schema.parts.messageId, schema.messages.id))
      .innerJoin(schema.sessions, eq(schema.parts.sessionId, schema.sessions.id))
      .leftJoin(schema.projects, eq(schema.sessions.projectId, schema.projects.id))
      .where(whereCond)
      .orderBy(
        sql`COALESCE(${schema.messages.createdAt}, ${schema.sessions.updatedAt}, ${schema.sessions.createdAt}, 0) DESC`,
        asc(schema.messages.ordinal),
        asc(schema.parts.ordinal),
        asc(schema.parts.id),
      )
      .limit(limit)
      .offset(offset)
      .all();

    const messageIds = Array.from(new Set(rows.map((row) => row.messageId)));
    const partTypesByMessage = new Map<string, string[]>();
    if (messageIds.length) {
      const typeRows = this.db
        .selectDistinct({ messageId: schema.parts.messageId, type: schema.parts.type })
        .from(schema.parts)
        .where(inArray(schema.parts.messageId, messageIds))
        .all();
      for (const typeRow of typeRows) {
        const list = partTypesByMessage.get(typeRow.messageId) ?? [];
        list.push(typeRow.type);
        partTypesByMessage.set(typeRow.messageId, list);
      }
    }
    const hits: LibrarySearchHit[] = rows.map((row) => {
      const rawText = (row.textContent ?? "").trim() || row.toolName || row.title || "";
      const snippet = buildSearchSnippet(rawText, terms);
      return {
        sessionId: row.sessionId,
        ...(row.logicalId ? { logicalId: row.logicalId } : {}),
        chatMessageId: row.messageId,
        messageId: row.messageId,
        partId: row.partId,
        role: row.role,
        kind: row.partType,
        snippet: snippet.html,
        matchRanges: snippet.ranges,
        snippetData: snippet,
        timestamp: row.messageCreatedAt ?? row.sessionUpdatedAt ?? null,
        projectId: row.projectId,
        projectName: row.projectName,
        title: row.title,
        provider: row.providerId ?? row.vendor ?? null,
        providerId: row.providerId,
        vendor: row.vendor,
        partTypes: partTypesByMessage.get(row.messageId) ?? [row.partType],
      };
    });
    return { hits, total, page, limit, hasMore: offset + hits.length < total };
  }

  close(): void {
    this.sqlite.close();
  }
}
