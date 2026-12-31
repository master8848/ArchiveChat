/**
 * store-helpers.ts
 *
 * What is in this file:
 * - Constants and capability flags shared by the Drizzle library store
 *   (SHA-256/extension validation, batch size, read-only capabilities).
 * - Row types inferred from the Drizzle schema plus insert/update row shapes.
 * - Pure row mappers from database rows to domain records (packs, projects,
 *   sessions, events, parts, messages, assets, imports, metadata).
 * - Pure builders that turn canonical decoded packs into insertable rows
 *   (project, session, event, message/part, normalized pack rows).
 * - Small text/query utilities used by the store (search snippets, LIKE
 *   escaping, timestamp boundary parsing, list normalization).
 * - SQL WHERE-clause and raw session-join helpers.
 *
 * The split store classes in store-base.ts and store-*.ts import from here;
 * nothing in this file owns state or touches the database directly, except
 * type-only references to the Drizzle schema.
 */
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
  CleanupTransformSummary,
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
import {
  deletePackFtsEntries,
  ensureFtsTables,
  escapeFtsPrefixQuery,
  escapeFtsQuery,
} from "./fts";
import * as schema from "./schema";

export const SHA256_RE = /^[a-f0-9]{64}$/;
export const EXT_RE = /^[a-z0-9]{1,10}$/;
export const INSERT_BATCH_SIZE = 200;

export const LIBRARY_CAPABILITIES: Capabilities = {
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

export type PackRow = typeof schema.packs.$inferSelect;
export type ProjectRow = typeof schema.projects.$inferSelect;
export type SessionRow = typeof schema.sessions.$inferSelect;
export type EventRow = typeof schema.events.$inferSelect;
export type MessageRow = typeof schema.messages.$inferSelect;
export type PartRow = typeof schema.parts.$inferSelect;
export type AssetRow = typeof schema.assets.$inferSelect;

export type PackInsert = typeof schema.packs.$inferInsert;
export type ProjectInsert = typeof schema.projects.$inferInsert;
export type SessionInsert = typeof schema.sessions.$inferInsert;
export type EventInsert = typeof schema.events.$inferInsert;
export type MessageInsert = typeof schema.messages.$inferInsert;
export type PartInsert = typeof schema.parts.$inferInsert;

export type NormalizedPackRows = {
  packRow: PackInsert;
  projectRows: ProjectInsert[];
  sessionRows: SessionInsert[];
  eventRows: EventInsert[];
  messageRows: MessageInsert[];
  partRows: PartInsert[];
};

export function sanitizeSha256(raw: string): string {
  const normalized = raw.trim().toLowerCase();
  if (!SHA256_RE.test(normalized)) {
    throw new Error(`Invalid asset sha256: ${raw}`);
  }
  return normalized;
}

export function sanitizeExt(raw: string, mime?: string | null, name?: string | null): string {
  const candidate = raw.trim().toLowerCase().replace(/^\./, "");
  if (EXT_RE.test(candidate)) return candidate;
  const fallback = extFromMime(mime, name);
  return EXT_RE.test(fallback) ? fallback : "bin";
}

export function resolveSafeAssetPath(assetsDir: string, sha256: string, ext: string): string {
  const safeSha = sanitizeSha256(sha256);
  const safeExt = sanitizeExt(ext);
  const base = resolve(assetsDir);
  const target = resolve(base, `${safeSha}.${safeExt}`);
  if (!target.startsWith(`${base}${sep}`)) {
    throw new Error("Resolved asset path escapes assets directory");
  }
  return target;
}

export function serializeJson(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  try {
    return JSON.stringify(value);
  } catch {
    return null;
  }
}

export function parseStringArray(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === "string")
      : [];
  } catch {
    return [];
  }
}

export function rowToPack(row: PackRow): LibraryPackRecord {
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
    ...(parseJSON(row.cleanupJson)
      ? { cleanup: parseJSON(row.cleanupJson) as CleanupTransformSummary }
      : {}),
    ...(row.deletedAt ? { deletedAt: row.deletedAt } : {}),
    importId: row.importId ?? null,
  };
}

export function rowToImport(row: typeof schema.imports.$inferSelect): LibraryImportRecord {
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

export function escapeLikePattern(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/%/g, "\\%").replace(/_/g, "\\_");
}

export function escapeHtmlText(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function parseBoundaryTimestamp(value: string | number | undefined, edge: "start" | "end"): number | null {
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

export function normalizeListInput(value: string | string[] | undefined): string[] {
  if (value === undefined) return [];
  const list = Array.isArray(value) ? value : [value];
  return Array.from(new Set(list.map((item) => String(item).trim()).filter(Boolean)));
}

export function buildSearchSnippet(rawText: string, terms: string[]): {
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

export function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export const PART_PRUNE_CLASSES: LibraryPrunePartClass[] = [
  "thinking",
  "tool_call",
  "tool_output",
];

export const SUBAGENT_CLEAR_KEEP_TYPES = new Set(["text", "file", "attachment"]);

export const PRUNE_STUBS: Record<LibraryPrunePartClass, string> = {
  thinking: "[pruned thinking]",
  tool_call: "[pruned tool call]",
  tool_output: "[pruned tool output]",
};

export function isThinkingPartType(type: string): boolean {
  return type === "reasoning" || type === "thinking";
}

export function isToolPartType(type: string): boolean {
  return (
    type === "tool" ||
    type.startsWith("tool_") ||
    type.startsWith("tool-") ||
    type === "tool_result" ||
    type === "toolresult"
  );
}

export function toolPartHasOutput(dataJson: string): boolean {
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

export function isPartPruneClass(value: string): value is LibraryPrunePartClass {
  return value === "thinking" || value === "tool_call" || value === "tool_output";
}

export function isPruneClass(value: string): value is LibraryPruneClass {
  return (
    isPartPruneClass(value) ||
    value === "subagent_detail" ||
    value === "subagent_clear"
  );
}

export type PruneAccumulator = {
  byClass: Record<LibraryPrunePartClass, number>;
  matchedParts: number;
  prunedParts: number;
  messageIds: Set<string>;
  sessionIds: Set<string>;
};

export function emptyPruneAccumulator(): PruneAccumulator {
  return {
    byClass: { thinking: 0, tool_call: 0, tool_output: 0 },
    matchedParts: 0,
    prunedParts: 0,
    messageIds: new Set<string>(),
    sessionIds: new Set<string>(),
  };
}

export function isTerminalImportStatus(status: ImportStatus): boolean {
  return (
    status === "completed" ||
    status === "partial" ||
    status === "failed" ||
    status === "canceled" ||
    status === "stalled"
  );
}

export function rowToProject(row: ProjectRow): Project {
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

export function rowToSession(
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

export function canonicalTextFromMessage(message: CanonicalMessage): string | null {
  for (const part of message.parts ?? []) {
    const record = part as unknown as JsonObject;
    if (record.type !== "text") continue;
    if (typeof record.text === "string" && record.text.trim()) return record.text;
  }
  return null;
}

export function canonicalTitleFor(session: CanonicalSession, messages: CanonicalMessage[]): string | null {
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

export function rowToEvent(row: EventRow): SessionEvent {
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

export function rowToPart(row: PartRow): Part {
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

export function rowToMessage(row: MessageRow, parts: Part[]): Message {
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

export function rowToAsset(row: AssetRow, includeData: boolean): StoredAsset {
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

export function extractPartText(part: CanonicalPart): string | null {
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

export function extractPartAssetSha(part: CanonicalPart): string | null {
  if (part.type !== "file" && part.type !== "attachment") return null;
  const raw = typeof part.sha256 === "string" ? part.sha256.trim().toLowerCase() : "";
  return SHA256_RE.test(raw) ? raw : null;
}

export function batchInsert<T>(rows: T[], insertFn: (chunk: T[]) => void): void {
  for (let i = 0; i < rows.length; i += INSERT_BATCH_SIZE) {
    insertFn(rows.slice(i, i + INSERT_BATCH_SIZE));
  }
}

export function buildProjectRows(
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

export function buildSessionRows(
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

export function buildEventRows(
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

export function buildMessageAndPartRows(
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

export function normalizePackRows(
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

export function buildSearchWhereClause(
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

export type RawSessionJoinRow = {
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

export function rawJoinRowToSession(row: RawSessionJoinRow): Session {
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

