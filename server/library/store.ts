import { Database } from "bun:sqlite";
import { existsSync, mkdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";

import { asc, desc, eq, inArray, sql } from "drizzle-orm";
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
  LibraryPackRecord,
  LibraryStore,
  MbsksaccContainer,
  MbsksaccProfile,
  Message,
  Part,
  Project,
  Session,
  SessionEvent,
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
  newId,
  parseJSON,
  parseTimestamp,
  stringifyValue,
} from "../core/util";
import { deletePackFtsEntries, ensureFtsTables, escapeFtsQuery } from "./fts";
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
  };
}

function rowToProject(row: ProjectRow): Project {
  const vendorMeta = parseJSON(row.vendorMetaJson);
  return {
    id: row.id,
    name: row.name,
    worktree: row.worktree,
    iconColor: row.iconColor,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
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
    projectName: project?.name ?? null,
    projectWorktree: project?.worktree ?? null,
  };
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
  const rows: SessionInsert[] = entries.map(({ session }) => ({
    id: idMap.get(session.id) ?? `${packId}:ses:${session.id}`,
    packId,
    projectId: session.projectId ? (projectIdMap.get(session.projectId) ?? null) : null,
    parentId: session.parentId ? (idMap.get(session.parentId) ?? session.parentId) : null,
    parentCallId: session.parentCallId ?? null,
    relation: session.relation ?? null,
    title: session.title ?? null,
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
    return sessions.map((session) => this.applyMetaToSession(session, metadataMap));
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

  async deletePack(packId: string): Promise<{ deleted: boolean; removedSessions: number }> {
    const existing = this.db.select().from(schema.packs).where(eq(schema.packs.id, packId)).get();
    if (!existing) {
      return { deleted: false, removedSessions: 0 };
    }

    const sessionCountRow = this.db
      .select({ count: sql<number>`count(*)` })
      .from(schema.sessions)
      .where(eq(schema.sessions.packId, packId))
      .get();
    const removedSessions = Number(sessionCountRow?.count ?? 0);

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

    this.pruneOrphanedAssets(candidateAssets);
    return { deleted: true, removedSessions };
  }

  async deleteSessions(sessionIds: string[]): Promise<{ removedSessions: number }> {
    const requested = Array.from(
      new Set(sessionIds.filter((id): id is string => typeof id === "string" && id.length > 0)),
    );
    if (!requested.length) return { removedSessions: 0 };

    const allSessions = this.db
      .select({
        id: schema.sessions.id,
        parentId: schema.sessions.parentId,
        packId: schema.sessions.packId,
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

    const toDelete = new Set<string>();
    const queue: string[] = [];
    for (const id of requested) {
      if (byId.has(id) && !toDelete.has(id)) {
        toDelete.add(id);
        queue.push(id);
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
    const candidateAssets = this.db
      .selectDistinct({ sha256: schema.parts.assetSha256 })
      .from(schema.parts)
      .where(inArray(schema.parts.sessionId, deleteIds))
      .all()
      .map((row) => row.sha256)
      .filter((sha): sha is string => typeof sha === "string" && SHA256_RE.test(sha));

    this.sqlite.transaction(() => {
      for (const id of deleteIds) {
        this.sqlite.query("DELETE FROM messages_fts WHERE session_id = ?").run(id);
        this.sqlite.query("DELETE FROM sessions_fts WHERE session_id = ?").run(id);
      }
      this.db.delete(schema.sessions).where(inArray(schema.sessions.id, deleteIds)).run();

      for (const packId of affectedPacks) {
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
      }
    })();

    this.pruneOrphanedAssets(candidateAssets);
    return { removedSessions: deleteIds.length };
  }

  private pruneOrphanedAssets(candidateShas: string[]): void {
    for (const sha of candidateShas) {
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
    return rows.map(rowToProject);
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
  }> {
    const countOf = (table: unknown): number => {
      const row = this.db
        .select({ count: sql<number>`count(*)` })
        .from(table as typeof schema.packs)
        .get();
      return Number(row?.count ?? 0);
    };
    const dbSizeBytes = existsSync(this.dbPath) ? statSync(this.dbPath).size : 0;
    return {
      packs: countOf(schema.packs),
      projects: countOf(schema.projects),
      sessions: countOf(schema.sessions),
      messages: countOf(schema.messages),
      events: countOf(schema.events),
      assets: countOf(schema.assets),
      dbPath: this.dbPath,
      dbSizeBytes,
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

  async createSavedList(input: { name: string; pinned?: boolean }): Promise<SavedListRecord> {
    const name = input.name.trim();
    if (!name) throw new Error("List name is required");
    const now = new Date().toISOString();
    const row = {
      id: newId("list"),
      name,
      pinned: input.pinned ? 1 : 0,
      createdAt: now,
      updatedAt: now,
    };
    this.db.insert(schema.savedLists).values(row).run();
    return this.savedListToRecord(row, []);
  }

  async updateSavedList(
    id: string,
    patch: { name?: string; pinned?: boolean },
  ): Promise<SavedListRecord | null> {
    const existing = this.db
      .select()
      .from(schema.savedLists)
      .where(eq(schema.savedLists.id, id))
      .get();
    if (!existing) return null;
    const name = patch.name === undefined ? existing.name : patch.name.trim();
    if (!name) throw new Error("List name is required");
    this.db
      .update(schema.savedLists)
      .set({
        name,
        pinned: patch.pinned === undefined ? existing.pinned : patch.pinned ? 1 : 0,
        updatedAt: new Date().toISOString(),
      })
      .where(eq(schema.savedLists.id, id))
      .run();
    return this.savedListById(id);
  }

  async deleteSavedList(id: string): Promise<boolean> {
    const existing = this.db
      .select()
      .from(schema.savedLists)
      .where(eq(schema.savedLists.id, id))
      .get();
    if (!existing) return false;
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

  close(): void {
    this.sqlite.close();
  }
}
