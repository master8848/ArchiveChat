import { applyCleanupToPack } from "../cleanup";
import type { DecodedPack, DecodedSessionEntry, LibraryStore } from "../core/ports";
import { StoreError } from "../core/registry";
import type {
  CanonicalEvent,
  CanonicalMessage,
  CanonicalProject,
  CanonicalSession,
  CleanupRules,
  CleanupTransformSummary,
  EvictionAuditRecord,
  JsonObject,
  LibraryImportPatch,
  LibraryImportRecord,
  MbsksaccManifest,
  MbsksaccProfile,
  Session,
  SessionStore,
  ValidationIssue,
} from "../core/types";
import { sha256Hex } from "../core/util";
import { importTagFor } from "../core/util";
import {
  collectCanonicalSessionTree,
  type CanonicalSessionTree,
} from "../export/canonical";
import { buildManifest } from "../export/manifest";
import type { JobContext } from "../jobs/service";
import type { MovePreflight, MovePreflightEntry } from "./move-service";

export type StreamImportMode = "copy" | "clear";

export type StreamImportDateFilter = {
  value: number;
  unit: "days" | "hours";
};

export type StreamImportTimeBasis = "updated" | "created";

export type StreamImportSelection = {
  sessionIds?: string[];
  olderThan?: StreamImportDateFilter;
  newerThan?: StreamImportDateFilter;
  after?: number;
  beforeAt?: number;
  timeBasis?: StreamImportTimeBasis;
  includeSubagents?: boolean;
};

export type StreamImportSessionInput = {
  project?: CanonicalProject;
  session: CanonicalSession;
  events?: CanonicalEvent[];
  messages: CanonicalMessage[];
  assets?: Map<string, { data: Uint8Array; mime: string; ext: string; name: string | null }>;
};

export type StreamImportAppendResult = {
  sessionId: string;
  logicalId?: string;
  messageCount: number;
  partCount: number;
  assetCount: number;
  skipped: boolean;
};

export type StreamImportFinalizePatch = {
  status: "completed" | "partial" | "failed" | "canceled";
  importedCount: number;
  failedCount: number;
  skippedCount: number;
  totalCount: number;
  errorJson?: JsonObject | null;
  resultJson?: JsonObject | null;
  completedAt?: string;
};

export type StreamImportRecord = LibraryImportRecord;

export type StreamImportLibraryContract = {
  beginImport(input: {
    sourceId?: string;
    vendor: string;
    mode: StreamImportMode;
    filename?: string;
    options?: JsonObject;
    jobId?: string;
    origin?: string;
    profile?: MbsksaccProfile;
  }): Promise<{ import: StreamImportRecord; packId: string }>;
  appendImportSession(
    importId: string,
    input: StreamImportSessionInput,
  ): Promise<StreamImportAppendResult>;
  finalizeImport(
    importId: string,
    patch: StreamImportFinalizePatch,
  ): Promise<StreamImportRecord | null>;
  getImport?(importId: string): Promise<StreamImportRecord | null>;
  getImportPackId?(importId: string): Promise<string | null>;
  updateImport?(
    importId: string,
    patch: LibraryImportPatch,
  ): Promise<StreamImportRecord | null>;
};

export type StreamImportInput = {
  sourceStore: SessionStore;
  sourceId?: string;
  library?: LibraryStore;
  job?: JobContext;
  origin?: string;
  profile?: MbsksaccProfile;
  mode?: StreamImportMode;
  sessionIds?: string[];
  olderThan?: StreamImportDateFilter;
  newerThan?: StreamImportDateFilter;
  after?: number;
  before?: number;
  olderThanDays?: number;
  timeBasis?: StreamImportTimeBasis;
  rules?: CleanupRules;
  presetId?: string;
  presetName?: string;
  presetVersion?: number;
  includeSubagents?: boolean;
  confirmIrreversible?: boolean;
  dryRun?: boolean;
  preview?: boolean;
  filename?: string;
  policyId?: string;
  policyName?: string;
  now?: number;
};

export type StreamImportRetryInput = StreamImportInput & { importId: string };

export type StreamImportCounts = {
  roots: number;
  imported: number;
  failed: number;
  skipped: number;
  sessions: number;
  messages: number;
  events: number;
  parts: number;
  assets: number;
};

export type StreamImportResult = {
  status: "completed" | "partial" | "failed" | "canceled" | "skipped" | "dry_run";
  ok: boolean;
  mode: StreamImportMode;
  sourceId: string;
  adapter: string;
  vendor: string;
  importId: string | null;
  packId: string | null;
  import: StreamImportRecord | null;
  preflight: MovePreflight;
  imported: string[];
  failed: Array<{ sessionId: string; error: string }>;
  skipped: Array<{ sessionId: string; reason: string }>;
  counts: StreamImportCounts;
  evicted?: string[];
  evictionFailed?: Array<{ sessionId: string; error: string }>;
  auditId?: string | null;
  auditSummary?: JsonObject;
  cleanup?: CleanupTransformSummary;
  importTag?: string;
  importedFiles?: Array<{ sessionId: string; title: string | null; sourcePath: string | null }>;
  attemptCount?: number;
  error?: string;
};

type AppendOutcome = {
  importedRoots: string[];
  importedFiles: Array<{ sessionId: string; title: string | null; sourcePath: string | null }>;
  failedRoots: string[];
  failed: Array<{ sessionId: string; error: string }>;
  skipped: Array<{ sessionId: string; reason: string }>;
  counts: {
    sessions: number;
    messages: number;
    events: number;
    parts: number;
    assets: number;
  };
  cleanup?: CleanupTransformSummary;
  canceled: boolean;
};

type SavedOptions = {
  origin?: string;
  sourceId?: string;
  vendor?: string;
  mode?: StreamImportMode;
  selection?: StreamImportSelection;
  rules?: CleanupRules | null;
  presetId?: string;
  presetName?: string;
  presetVersion?: number;
  includeSubagents?: boolean;
  policyId?: string;
  policyName?: string;
};

async function sessionIsActive(sourceStore: SessionStore, session: Session): Promise<boolean> {
  const status = String(session.status ?? "").toLowerCase();
  if (["active", "running", "in_progress", "in-progress", "pending", "working"].includes(status)) {
    return true;
  }
  const meta = session.vendorMeta ?? {};
  for (const key of ["active", "inProgress", "in_progress", "running", "pending"]) {
    if (meta[key] === true || String(meta[key]).toLowerCase() === "true") return true;
  }
  if (typeof meta.status === "string") {
    const metaStatus = meta.status.toLowerCase();
    if (["active", "running", "in_progress", "pending"].includes(metaStatus)) return true;
  }
  try {
    const messages = await sourceStore.getTranscript(session.id);
    const last = messages[messages.length - 1];
    if (!last) return false;
    const lastStatus = String((last.vendorMeta as JsonObject | undefined)?.status ?? "").toLowerCase();
    if (["active", "running", "in_progress", "pending"].includes(lastStatus)) return true;
    for (const part of last.parts ?? []) {
      const rec = part as JsonObject;
      if (rec.type !== "tool") continue;
      const toolStatus = String(rec.status ?? rec.state ?? "").toLowerCase();
      if (["running", "pending", "in_progress", "in-progress", "active"].includes(toolStatus)) {
        return true;
      }
    }
  } catch {
    /* transcript unavailable: treat as not active */
  }
  return false;
}

async function collectTree(
  sourceStore: SessionStore,
  root: Session,
  includeSubagents: boolean,
): Promise<{ treeIds: string[]; sessions: Session[] }> {
  const seen = new Set<string>();
  const treeIds: string[] = [];
  const sessions: Session[] = [];
  const queue: Session[] = [root];
  while (queue.length) {
    const current = queue.shift() as Session;
    if (seen.has(current.id)) continue;
    seen.add(current.id);
    treeIds.push(current.id);
    sessions.push(current);
    if (!includeSubagents) continue;
    const children =
      sourceStore.capabilities.subagents !== false && sourceStore.listSubagents
        ? await sourceStore.listSubagents(current.id)
        : [];
    for (const child of children) {
      if (!seen.has(child.id)) queue.push(child);
    }
  }
  return { treeIds, sessions };
}

function parseUpdatedAt(session: Session): number | null {
  if (typeof session.updatedAt === "number" && Number.isFinite(session.updatedAt)) {
    return session.updatedAt;
  }
  return null;
}

function parseCreatedAt(session: Session): number | null {
  if (typeof session.createdAt === "number" && Number.isFinite(session.createdAt)) {
    return session.createdAt;
  }
  return null;
}

function unitMs(unit: "days" | "hours"): number {
  return unit === "hours" ? 3600000 : 86400000;
}

function normalizeOlderThan(input: StreamImportInput): StreamImportDateFilter | undefined {
  if (input.olderThan) return input.olderThan;
  if (typeof input.olderThanDays === "number" && Number.isFinite(input.olderThanDays)) {
    return { value: input.olderThanDays, unit: "days" };
  }
  return undefined;
}

function toJsonObject(value: unknown): JsonObject {
  if (value === undefined || value === null) return {};
  return JSON.parse(JSON.stringify(value)) as JsonObject;
}

function parseJsonField(value: unknown): JsonObject | null {
  if (!value) return null;
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      return parsed && typeof parsed === "object" ? (parsed as JsonObject) : null;
    } catch {
      return null;
    }
  }
  if (typeof value === "object") return value as JsonObject;
  return null;
}

function firstNonEmptyJson(values: unknown[]): JsonObject | null {
  for (const value of values) {
    const parsed = parseJsonField(value);
    if (parsed && Object.keys(parsed).length > 0) return parsed;
  }
  return parseJsonField(values[0]);
}

function evictSupported(source: SessionStore): boolean {
  return source.capabilities.evict === true && typeof source.evictSessions === "function";
}

function readStreamLibrary(library: LibraryStore): StreamImportLibraryContract {
  const candidate = library as unknown as Partial<StreamImportLibraryContract>;
  if (
    typeof candidate.beginImport !== "function" ||
    typeof candidate.appendImportSession !== "function" ||
    typeof candidate.finalizeImport !== "function"
  ) {
    throw new StoreError("Library does not support streaming import", 400);
  }
  return candidate as StreamImportLibraryContract;
}

function wrapTreePack(tree: CanonicalSessionTree): DecodedPack {
  const sessions = new Map<string, DecodedSessionEntry>();
  for (const entry of tree.entries) sessions.set(entry.session.id, entry);
  const manifest: MbsksaccManifest = buildManifest({
    profile: "readable",
    container: "zip",
    scope: "session",
    vendors: tree.entries.map((entry) => entry.session.vendor).filter(Boolean),
    sourceKind: "stream",
    projects: [],
    sessions: [],
    assets: [],
  });
  const ids = tree.entries.map((entry) => entry.session.id).join(",");
  return {
    manifest,
    projects: tree.projects,
    sessions,
    assets: new Map(tree.assets),
    rawHash: sha256Hex(new TextEncoder().encode(ids)),
    byteSize: 0,
    warnings: [] as ValidationIssue[],
  };
}

function mergeCleanupSummaries(
  current: CleanupTransformSummary | undefined,
  next: CleanupTransformSummary,
): CleanupTransformSummary {
  if (!current) return next;
  const ops = new Set([...current.operations, ...next.operations]);
  const sum = (a: number, b: number) => a + b;
  return {
    ...next,
    operations: Array.from(ops).sort(),
    counts: {
      toolCalls: sum(current.counts.toolCalls, next.counts.toolCalls),
      reasoning: sum(current.counts.reasoning, next.counts.reasoning),
      messages: sum(current.counts.messages, next.counts.messages),
      events: sum(current.counts.events, next.counts.events),
      assets: sum(current.counts.assets, next.counts.assets),
      subagentMessages: sum(current.counts.subagentMessages, next.counts.subagentMessages),
    },
    beforeBytes: current.beforeBytes + next.beforeBytes,
    afterBytes: current.afterBytes + next.afterBytes,
    removedBytes: current.removedBytes + next.removedBytes,
  };
}

function collectReferencedAssets(entry: DecodedSessionEntry): Set<string> {
  const refs = new Set<string>();
  for (const message of entry.messages) {
    for (const part of message.parts ?? []) {
      const rec = part as JsonObject;
      const vendorMeta = rec.vendorMeta as JsonObject | undefined;
      if (vendorMeta) {
        if (typeof vendorMeta.sha256 === "string") refs.add(vendorMeta.sha256.toLowerCase());
        if (typeof vendorMeta.assetSha256 === "string") {
          refs.add(vendorMeta.assetSha256.toLowerCase());
        }
      }
      if (typeof rec.sha256 === "string") refs.add(rec.sha256.toLowerCase());
      if (typeof rec.assetId === "string" && /^[a-f0-9]{64}$/i.test(rec.assetId)) {
        refs.add(rec.assetId.toLowerCase());
      }
    }
  }
  return refs;
}

function selectEntryAssets(
  assets: Map<string, { data: Uint8Array; mime: string; ext: string; name: string | null }>,
  entry: DecodedSessionEntry,
): Map<string, { data: Uint8Array; mime: string; ext: string; name: string | null }> {
  if (assets.size === 0) return new Map();
  const refs = collectReferencedAssets(entry);
  const selected = new Map<
    string,
    { data: Uint8Array; mime: string; ext: string; name: string | null }
  >();
  for (const [sha, asset] of assets.entries()) {
    if (refs.size === 0 || refs.has(sha.toLowerCase())) selected.set(sha, asset);
  }
  return selected;
}

function isJobCanceledError(error: unknown): boolean {
  return error instanceof Error && error.name === "JobCanceledError";
}

function emptyPreflight(input: StreamImportInput, source: SessionStore): MovePreflight {
  const sourceId = input.sourceId ?? source.id;
  return {
    supported: source.capabilities.read !== false,
    sourceId,
    adapter: source.id,
    vendor: source.id,
    requestedCount: 0,
    eligibleRoots: [],
    entries: [],
    skipped: [],
    counts: { sessions: 0, messages: 0, events: 0 },
    updatedAtRange: { oldest: null, newest: null },
  };
}

export class StreamImportService {
  readonly library?: LibraryStore;

  constructor(options?: { library?: LibraryStore }) {
    this.library = options?.library;
  }

  private resolveLibrary(input: StreamImportInput): LibraryStore {
    const library = input.library ?? this.library;
    if (!library) throw new StoreError("Stream import requires a LibraryStore", 400);
    return library;
  }

  private async collectTagMap(library: LibraryStore): Promise<Map<string, string[]>> {
    const map = new Map<string, string[]>();
    if (!library.listSessionMetadata) return map;
    for (const meta of await library.listSessionMetadata()) {
      if (meta.tags.length) map.set(meta.logicalSessionId, meta.tags);
    }
    return map;
  }

  private matchesScope(
    root: Session,
    treeIds: string[],
    sessions: Session[],
    scope: NonNullable<CleanupRules["scope"]>,
    tagMap: Map<string, string[]>,
  ): boolean {
    if (scope.projectIds?.length && (!root.projectId || !scope.projectIds.includes(root.projectId))) {
      return false;
    }
    if (scope.vendors?.length && !scope.vendors.includes(root.vendor ?? "")) return false;
    if (scope.sessionIds?.length) {
      const candidates = new Set<string>(treeIds);
      for (const s of sessions) {
        if (s.logicalId) candidates.add(s.logicalId);
        const marker = s.id.indexOf(":ses:");
        if (marker >= 0) candidates.add(s.id.slice(marker + 5));
      }
      if (!scope.sessionIds.some((id) => candidates.has(id))) return false;
    }
    if (scope.tags?.length) {
      const tags = new Set<string>();
      for (const s of sessions) {
        for (const tag of tagMap.get(`${s.vendor}:${s.id}`) ?? []) tags.add(tag);
        for (const tag of tagMap.get(s.id) ?? []) tags.add(tag);
        if (s.logicalId) {
          for (const tag of tagMap.get(s.logicalId) ?? []) tags.add(tag);
        }
        const marker = s.id.indexOf(":ses:");
        if (marker >= 0) {
          for (const tag of tagMap.get(s.id.slice(marker + 5)) ?? []) tags.add(tag);
        }
      }
      if (!scope.tags.some((tag) => tags.has(tag))) return false;
    }
    return true;
  }

  private async buildPreflight(
    input: StreamImportInput,
    options: {
      sessionIds?: string[];
      olderThan?: StreamImportDateFilter;
      newerThan?: StreamImportDateFilter;
      includeSubagents?: boolean;
      rules?: CleanupRules;
    } = {},
  ): Promise<MovePreflight> {
    const source = input.sourceStore;
    const mode: StreamImportMode = input.mode === "clear" ? "clear" : "copy";
    const readable = source.capabilities.read !== false;
    const supported = readable && (mode !== "clear" || evictSupported(source));
    const vendor = source.id;
    const sourceId = input.sourceId ?? source.id;
    let allSessions: Session[] = source.listSessions ? await source.listSessions() : [];
    if (!allSessions.length && source.listProjects && source.listProjectSessions) {
      for (const project of await source.listProjects()) {
        const page = await source.listProjectSessions(project.id, {
          page: 1,
          limit: 100000,
          offset: 0,
        });
        allSessions = allSessions.concat(page.sessions);
      }
    }
    const allRoots = allSessions.filter((s) => !s.parentId);
    const selectionIds = options.sessionIds ?? input.sessionIds;
    const requestedRoots = selectionIds?.length
      ? Array.from(new Set(selectionIds))
      : allRoots.map((s) => s.id);
    const includeSubagents = options.includeSubagents ?? input.includeSubagents !== false;
    const rules = options.rules ?? input.rules;
    const olderThan = options.olderThan ?? normalizeOlderThan(input);
    const newerThan = options.newerThan ?? input.newerThan;
    const after =
      typeof input.after === "number" && Number.isFinite(input.after) ? input.after : undefined;
    const before =
      typeof input.before === "number" && Number.isFinite(input.before) ? input.before : undefined;
    const timeBasis: StreamImportTimeBasis =
      input.timeBasis === "created" ? "created" : "updated";
    const tagMap =
      rules?.scope && (rules.scope.tags?.length || this.library || input.library)
        ? await this.collectTagMap(this.library ?? input.library!)
        : new Map<string, string[]>();
    const now = input.now ?? Date.now();
    const entries: MovePreflightEntry[] = [];
    const skipped: Array<{ sessionId: string; reason: string }> = [];
    let totalMessages = 0;
    let totalEvents = 0;
    let oldest: number | null = null;
    let newest: number | null = null;

    for (const rootId of requestedRoots) {
      const root = await source.getSession(rootId);
      if (!root) {
        skipped.push({ sessionId: rootId, reason: "not_found" });
        continue;
      }
      const tree = await collectTree(source, root, includeSubagents);
      const treeIds = tree.treeIds;
      const sessions = tree.sessions;
      const active = (await Promise.all(sessions.map((s) => sessionIsActive(source, s)))).some(Boolean);
      let maxUpdated: number | null = null;
      let maxCreated: number | null = null;
      for (const s of sessions) {
        const updated = parseUpdatedAt(s);
        if (updated !== null && (maxUpdated === null || updated > maxUpdated)) maxUpdated = updated;
        const created = parseCreatedAt(s);
        if (created !== null && (maxCreated === null || created > maxCreated)) maxCreated = created;
      }
      const rootCreated = parseCreatedAt(root) ?? maxCreated;
      const filterTime = timeBasis === "created" ? rootCreated : maxUpdated;
      let reason: string | undefined;
      if (!supported) {
        reason = "not_supported";
      } else if (active) {
        reason = "active";
      } else if (rules?.scope && !this.matchesScope(root, treeIds, sessions, rules.scope, tagMap)) {
        reason = "scope";
      } else if (newerThan) {
        const cutoff = now - Math.max(0, newerThan.value) * unitMs(newerThan.unit);
        if (filterTime === null || filterTime < cutoff) reason = "too_old";
      }
      if (!reason && olderThan) {
        const cutoff = now - Math.max(0, olderThan.value) * unitMs(olderThan.unit);
        if (filterTime === null || filterTime > cutoff) reason = "too_recent";
      }
      if (!reason && after !== undefined) {
        if (filterTime === null || filterTime < after) reason = "too_old";
      }
      if (!reason && before !== undefined) {
        if (filterTime === null || filterTime > before) reason = "too_recent";
      }
      const eligible = reason === undefined;
      entries.push({
        rootId,
        treeIds,
        updatedAt: maxUpdated,
        createdAt: rootCreated,
        title: root.title,
        sourcePath: root.sourcePath ?? null,
        active,
        eligible,
        ...(reason ? { reason } : {}),
      });
      if (!eligible) {
        skipped.push({ sessionId: rootId, reason: reason ?? "ineligible" });
        continue;
      }
      for (const s of sessions) {
        totalMessages += (await source.getTranscript(s.id)).length;
        if (source.listEvents) totalEvents += (await source.listEvents(s.id)).length;
      }
      if (maxUpdated !== null) {
        if (oldest === null || maxUpdated < oldest) oldest = maxUpdated;
        if (newest === null || maxUpdated > newest) newest = maxUpdated;
      }
    }

    return {
      supported,
      sourceId,
      adapter: source.id,
      vendor,
      requestedCount: requestedRoots.length,
      eligibleRoots: entries.filter((e) => e.eligible).map((e) => e.rootId),
      entries,
      skipped,
      counts: {
        sessions: entries.filter((e) => e.eligible).reduce((sum, e) => sum + e.treeIds.length, 0),
        messages: totalMessages,
        events: totalEvents,
      },
      updatedAtRange: { oldest, newest },
    };
  }

  async preflight(input: StreamImportInput): Promise<MovePreflight> {
    return await this.buildPreflight(input);
  }

  async preview(input: StreamImportInput): Promise<MovePreflight> {
    return await this.preflight(input);
  }

  private async appendTree(
    source: SessionStore,
    library: StreamImportLibraryContract,
    fullLibrary: LibraryStore | undefined,
    importId: string,
    entry: MovePreflightEntry,
    options: {
      rules?: CleanupRules;
      presetId?: string;
      presetName?: string;
      presetVersion?: number;
      includeSubagents: boolean;
    },
  ): Promise<{
    errors: Array<{ sessionId: string; error: string }>;
    skipped: Array<{ sessionId: string; reason: string }>;
    sessionRows: number;
    messages: number;
    events: number;
    parts: number;
    assets: number;
    cleanup?: CleanupTransformSummary;
  }> {
    const errors: Array<{ sessionId: string; error: string }> = [];
    const skipped: Array<{ sessionId: string; reason: string }> = [];
    const counters = { sessionRows: 0, messages: 0, events: 0, parts: 0, assets: 0 };
    let cleanup: CleanupTransformSummary | undefined;
    const tree = await collectCanonicalSessionTree(source, entry.rootId, {
      includeSubagents: options.includeSubagents,
      lossless: false,
    });
    let pack = wrapTreePack(tree);
    const sqliteCleanup =
      Boolean(options.rules && fullLibrary?.applyLibraryCleanup);
    if (options.rules && !sqliteCleanup) {
      const rulesForPack: CleanupRules = { ...options.rules, scope: undefined };
      const cleaned = applyCleanupToPack(pack, rulesForPack, {
        presetId: options.presetId,
        presetName: options.presetName,
        presetVersion: options.presetVersion,
      });
      pack = cleaned.pack;
      cleanup = cleaned.summary;
    }
    const projectById = new Map(pack.projects.map((project) => [project.id, project]));
    let insertedRootId: string | null = null;
    for (const sessionEntry of pack.sessions.values()) {
      const sessionId = sessionEntry.session.id;
      try {
        const project = sessionEntry.session.projectId
          ? projectById.get(sessionEntry.session.projectId)
          : undefined;
        const result = await library.appendImportSession(importId, {
          ...(project ? { project } : {}),
          session: sessionEntry.session,
          events: sessionEntry.events,
          messages: sessionEntry.messages,
          assets: selectEntryAssets(pack.assets, sessionEntry),
        });
        if (result.skipped) {
          skipped.push({ sessionId, reason: "already_imported" });
        } else if (sessionId === entry.rootId) {
          insertedRootId = result.sessionId;
        }
        counters.sessionRows += 1;
        counters.messages += result.messageCount ?? sessionEntry.messages.length;
        counters.events += sessionEntry.events.length;
        counters.parts += result.partCount ?? 0;
        counters.assets += result.assetCount ?? 0;
      } catch (error) {
        errors.push({
          sessionId,
          error: error instanceof Error ? error.message : String(error),
        });
        if (sessionId === entry.rootId) break;
      }
    }
    if (options.rules && sqliteCleanup && insertedRootId && fullLibrary?.applyLibraryCleanup) {
      try {
        const rulesForLibrary: CleanupRules = { ...options.rules, scope: undefined };
        const cleaned = await fullLibrary.applyLibraryCleanup({
          sessionIds: [insertedRootId],
          rules: rulesForLibrary,
          ...(options.presetId ? { presetId: options.presetId } : {}),
          ...(options.presetName ? { presetName: options.presetName } : {}),
          ...(options.presetVersion !== undefined
            ? { presetVersion: options.presetVersion }
            : {}),
          recordTransform: false,
        });
        cleanup = cleaned.summary;
        counters.messages = Math.max(
          0,
          counters.messages - Number(cleaned.preview.removed.messages ?? 0),
        );
        counters.events = Math.max(
          0,
          counters.events - Number(cleaned.preview.removed.events ?? 0),
        );
        counters.assets = Math.max(
          0,
          counters.assets - Number(cleaned.preview.removed.assets ?? 0),
        );
      } catch (error) {
        errors.push({
          sessionId: entry.rootId,
          error: `Cleanup failed: ${error instanceof Error ? error.message : String(error)}`,
        });
      }
    }
    return { errors, skipped, ...counters, cleanup };
  }

  private async appendEligibleRoots(params: {
    sourceStore: SessionStore;
    library: LibraryStore;
    streamLibrary: StreamImportLibraryContract;
    importId: string;
    preflight: MovePreflight;
    rules?: CleanupRules;
    presetId?: string;
    presetName?: string;
    presetVersion?: number;
    includeSubagents: boolean;
    job?: JobContext;
  }): Promise<AppendOutcome> {
    const outcome: AppendOutcome = {
      importedRoots: [],
      importedFiles: [],
      failedRoots: [],
      failed: [],
      skipped: [],
      counts: { sessions: 0, messages: 0, events: 0, parts: 0, assets: 0 },
      canceled: false,
    };
    const eligible = params.preflight.entries.filter((entry) => entry.eligible);
    const total = eligible.length;
    let processed = 0;
    for (const entry of eligible) {
      if (params.job) {
        if (params.job.isCanceled()) {
          outcome.canceled = true;
          break;
        }
        try {
          params.job.throwIfCanceled();
        } catch (error) {
          if (isJobCanceledError(error)) {
            outcome.canceled = true;
            break;
          }
          throw error;
        }
      }
      try {
        const appended = await this.appendTree(
          params.sourceStore,
          params.streamLibrary,
          params.library,
          params.importId,
          entry,
          {
            rules: params.rules,
            presetId: params.presetId,
            presetName: params.presetName,
            presetVersion: params.presetVersion,
            includeSubagents: params.includeSubagents,
          },
        );
        outcome.skipped.push(...appended.skipped);
        outcome.counts.sessions += appended.sessionRows;
        outcome.counts.messages += appended.messages;
        outcome.counts.events += appended.events;
        outcome.counts.parts += appended.parts;
        outcome.counts.assets += appended.assets;
        if (appended.cleanup) {
          outcome.cleanup = mergeCleanupSummaries(outcome.cleanup, appended.cleanup);
        }
        if (appended.errors.length === 0) {
          outcome.importedRoots.push(entry.rootId);
          outcome.importedFiles.push({
            sessionId: entry.rootId,
            title: entry.title,
            sourcePath: entry.sourcePath ?? null,
          });
        } else {
          outcome.failedRoots.push(entry.rootId);
          outcome.failed.push(...appended.errors);
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        outcome.failedRoots.push(entry.rootId);
        outcome.failed.push({ sessionId: entry.rootId, error: message });
      }
      processed += 1;
      if (params.job) {
        await params.job.update({
          progress: processed,
          total,
          message: `Imported ${entry.title || entry.rootId}${entry.sourcePath ? ` (${entry.sourcePath})` : ""}`,
        });
      }
    }
    return outcome;
  }

  private async finalizeAndBuildResult(params: {
    input: StreamImportInput;
    source: SessionStore;
    library: LibraryStore;
    streamLibrary: StreamImportLibraryContract;
    importId: string;
    packId: string;
    preflight: MovePreflight;
    mode: StreamImportMode;
    outcome: AppendOutcome;
    previousImportedRoots?: string[];
    previousImportedFiles?: Array<{ sessionId: string; title: string | null; sourcePath: string | null }>;
    previousEvicted?: string[];
    previousAuditId?: string | null;
    previousAuditSummary?: JsonObject | null;
    attemptCount: number;
    totalRoots: number;
    skippedBefore: Array<{ sessionId: string; reason: string }>;
    includeSubagents: boolean;
  }): Promise<StreamImportResult> {
    const {
      input,
      source,
      library,
      streamLibrary,
      importId,
      packId,
      preflight,
      mode,
      outcome,
    } = params;

    const importedRoots = Array.from(
      new Set([...(params.previousImportedRoots ?? []), ...outcome.importedRoots]),
    );
    const importedFilesById = new Map<
      string,
      { sessionId: string; title: string | null; sourcePath: string | null }
    >();
    for (const file of params.previousImportedFiles ?? []) {
      importedFilesById.set(file.sessionId, file);
    }
    for (const file of outcome.importedFiles) {
      importedFilesById.set(file.sessionId, file);
    }
    const importedFiles = Array.from(importedFilesById.values());
    const failedRoots = Array.from(new Set(outcome.failedRoots));
    let failed = [...outcome.failed];
    const canceled = outcome.canceled;

    const evicted: string[] = [];
    let evictionFailed: Array<{ sessionId: string; error: string }> = [];
    let auditId: string | null = params.previousAuditId ?? null;
    let auditSummary: JsonObject | undefined;

    if (mode === "clear" && !canceled && outcome.importedRoots.length > 0) {
      const previouslyEvicted = new Set(params.previousEvicted ?? []);
      const toEvict = outcome.importedRoots.filter((rootId) => !previouslyEvicted.has(rootId));
      if (toEvict.length > 0) {
        const result = await this.evictRoots(source, toEvict, preflight, params.includeSubagents);
        evicted.push(...result.evicted);
        evictionFailed = result.failed;
        const auditOutcome = await this.recordAudit({
          library,
          source,
          sourceId: preflight.sourceId,
          vendor: preflight.vendor,
          packId,
          importId,
          roots: toEvict,
          evicted: result.evicted,
          failed: result.failed,
          counts: preflight.counts as unknown as JsonObject,
          existingAuditId: auditId,
          previousSummary: params.previousAuditSummary ?? null,
          mode,
        });
        auditId = auditOutcome.auditId;
        auditSummary = auditOutcome.summary;
      }
    }

    const allEvicted = Array.from(new Set([...(params.previousEvicted ?? []), ...evicted]));
    const status: "completed" | "partial" | "failed" | "canceled" = canceled
      ? "canceled"
      : failedRoots.length === 0
        ? "completed"
        : importedRoots.length > 0
          ? "partial"
          : "failed";

    const skippedAll = [...params.skippedBefore, ...outcome.skipped];
    const counts: StreamImportCounts = {
      roots: params.totalRoots,
      imported: importedRoots.length,
      failed: failedRoots.length,
      skipped: skippedAll.length,
      sessions: outcome.counts.sessions,
      messages: outcome.counts.messages,
      events: outcome.counts.events,
      parts: outcome.counts.parts,
      assets: outcome.counts.assets,
    };

    const resultJson: JsonObject = toJsonObject({
      attemptCount: params.attemptCount,
      totalRoots: params.totalRoots,
      importedRoots,
      importTag: importTagFor(importId, preflight.vendor),
      importedFiles,
      failedRoots,
      failed,
      skipped: skippedAll,
      evictedRoots: allEvicted,
      evicted: allEvicted,
      evictionFailed,
      auditId,
      auditSummary: auditSummary ?? params.previousAuditSummary ?? null,
      counts,
      cleanup: outcome.cleanup ?? null,
    });

    const finalizePatch: StreamImportFinalizePatch = {
      status,
      importedCount: importedRoots.length,
      failedCount: failedRoots.length,
      skippedCount: skippedAll.length,
      totalCount: params.totalRoots,
      errorJson: failed.length
        ? toJsonObject({ errors: failed, failedRoots })
        : {},
      resultJson,
      completedAt: new Date().toISOString(),
    };
    let importRecord: StreamImportRecord | null = null;
    importRecord = await streamLibrary.finalizeImport(importId, finalizePatch);
    if (streamLibrary.updateImport) {
      try {
        const updated = await streamLibrary.updateImport(importId, {
          attemptCount: params.attemptCount,
        });
        if (updated) importRecord = updated;
      } catch {
        /* attemptCount mirrored in resultJson; updateImport mismatch is non-fatal */
      }
    }

    const ok = status === "completed" || (status === "partial" && importedRoots.length > 0);
    return {
      status,
      ok,
      mode,
      sourceId: preflight.sourceId,
      adapter: preflight.adapter,
      vendor: preflight.vendor,
      importId,
      packId,
      import: importRecord,
      preflight,
      imported: importedRoots,
      importTag: importTagFor(importId, preflight.vendor),
      importedFiles,
      failed,
      skipped: skippedAll,
      counts,
      ...(mode === "clear"
        ? {
            evicted: allEvicted,
            evictionFailed,
            auditId,
            auditSummary: auditSummary ?? params.previousAuditSummary ?? undefined,
          }
        : {}),
      ...(outcome.cleanup ? { cleanup: outcome.cleanup } : {}),
      attemptCount: params.attemptCount,
      ...(status === "failed" || status === "partial" || status === "canceled"
        ? {
            error:
              status === "canceled"
                ? "Import canceled"
                : failed.map((f) => `${f.sessionId}: ${f.error}`).join("; "),
          }
        : {}),
    };
  }

  private async evictRoots(
    source: SessionStore,
    rootIds: string[],
    preflight: MovePreflight,
    includeSubagents: boolean,
  ): Promise<{ evicted: string[]; failed: Array<{ sessionId: string; error: string }> }> {
    if (!evictSupported(source)) {
      return {
        evicted: [],
        failed: rootIds.map((rootId) => ({ sessionId: rootId, error: "Eviction is not supported" })),
      };
    }
    let evicted: string[] = [];
    const failed: Array<{ sessionId: string; error: string }> = [];
    try {
      const result = await source.evictSessions!(rootIds, { includeSubagents });
      evicted = [...result.evicted];
      failed.push(...result.failed);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return {
        evicted: [],
        failed: rootIds.map((rootId) => ({ sessionId: rootId, error: message })),
      };
    }
    for (const rootId of [...evicted]) {
      const entry = preflight.entries.find((item) => item.rootId === rootId);
      const idsToCheck = entry?.treeIds ?? [rootId];
      try {
        for (const id of idsToCheck) {
          const remaining = await source.getSession(id);
          if (remaining) {
            evicted = evicted.filter((item) => item !== rootId);
            failed.push({
              sessionId: rootId,
              error: `Session still present after eviction: ${id}`,
            });
            break;
          }
        }
      } catch {
        evicted = evicted.filter((item) => item !== rootId);
        failed.push({ sessionId: rootId, error: "Unable to verify eviction" });
      }
    }
    for (const rootId of rootIds) {
      if (!evicted.includes(rootId) && !failed.some((f) => f.sessionId === rootId)) {
        failed.push({ sessionId: rootId, error: "Eviction was not confirmed" });
      }
    }
    return { evicted, failed };
  }

  private async recordAudit(params: {
    library: LibraryStore;
    source: SessionStore;
    sourceId: string;
    vendor: string;
    packId: string;
    importId: string;
    roots: string[];
    evicted: string[];
    failed: Array<{ sessionId: string; error: string }>;
    counts: JsonObject;
    existingAuditId: string | null;
    previousSummary: JsonObject | null;
    mode: StreamImportMode;
  }): Promise<{ auditId: string | null; summary: JsonObject }> {
    const results: JsonObject = {
      ...((params.previousSummary?.results as JsonObject | undefined) ?? {}),
    };
    const completedAt = new Date().toISOString();
    for (const rootId of params.roots) {
      results[rootId] = params.evicted.includes(rootId)
        ? { status: "evicted", completedAt }
        : {
            status: "failed",
            error: params.failed.find((f) => f.sessionId === rootId)?.error ?? "Unknown error",
          };
    }
    const status = params.failed.length === 0 ? "completed" : params.evicted.length > 0 ? "partial" : "failed";
    const error = params.failed.length
      ? params.failed.map((f) => `${f.sessionId}: ${f.error}`).join("; ")
      : null;
    let auditId = params.existingAuditId;
    const audit: EvictionAuditRecord | null =
      auditId && params.library.updateEvictionAudit
        ? await params.library.updateEvictionAudit(auditId, {
            status,
            error,
            targetPackId: params.packId,
            results,
            completedAt,
          })
        : params.library.createEvictionAudit
          ? await params.library.createEvictionAudit({
              sourceId: params.sourceId,
              adapter: params.source.id,
              vendor: params.vendor,
              sessionIds: params.roots,
              counts: params.counts,
              manifestHash: null,
              backupPackId: null,
              targetPackId: params.packId,
              status,
              error,
              results,
              startedAt: completedAt,
              completedAt,
            })
          : null;
    if (audit) auditId = audit.id;
    const summary: JsonObject = {
      sourceId: params.sourceId,
      adapter: params.source.id,
      vendor: params.vendor,
      mode: params.mode,
      importId: params.importId,
      packId: params.packId,
      sessionIds: params.roots,
      evictedRoots: params.evicted,
      failed: params.failed,
      counts: params.counts,
      status,
      error,
      results,
      completedAt,
      recorded: Boolean(audit),
      ...(auditId ? { auditId } : {}),
    };
    return { auditId, summary };
  }

  async execute(input: StreamImportInput): Promise<StreamImportResult> {
    const source = input.sourceStore;
    const mode: StreamImportMode = input.mode === "clear" ? "clear" : "copy";
    const dryRun = input.dryRun === true || input.preview === true;
    if (mode === "clear" && !dryRun) {
      if (!evictSupported(source)) {
        throw new StoreError(
          `Adapter "${source.id}" does not support safe eviction; use copy mode instead.`,
          403,
        );
      }
      if (!input.confirmIrreversible) {
        throw new StoreError(
          "Clear mode streaming import permanently removes source sessions after they are written. confirmIrreversible is required.",
          400,
        );
      }
    }
    if (source.capabilities.read === false) {
      throw new StoreError(`Adapter "${source.id}" does not support reading for import`, 403);
    }
    const includeSubagents = input.includeSubagents !== false;
    if (dryRun) {
      const preflight = await this.preflight(input);
      return {
        status: "dry_run",
        ok: true,
        mode,
        sourceId: preflight.sourceId,
        adapter: preflight.adapter,
        vendor: preflight.vendor,
        importId: null,
        packId: null,
        import: null,
        preflight,
        imported: [],
        failed: [],
        skipped: preflight.skipped,
        counts: {
          roots: preflight.eligibleRoots.length,
          imported: 0,
          failed: 0,
          skipped: preflight.skipped.length,
          sessions: preflight.counts.sessions,
          messages: preflight.counts.messages,
          events: preflight.counts.events,
          parts: 0,
          assets: 0,
        },
      };
    }

    const library = this.resolveLibrary(input);
    const streamLibrary = readStreamLibrary(library);
    const preflight = await this.preflight(input);
    if (preflight.eligibleRoots.length === 0) {
      return {
        status: "skipped",
        ok: true,
        mode,
        sourceId: preflight.sourceId,
        adapter: preflight.adapter,
        vendor: preflight.vendor,
        importId: null,
        packId: null,
        import: null,
        preflight,
        imported: [],
        failed: [],
        skipped: preflight.skipped,
        counts: {
          roots: 0,
          imported: 0,
          failed: 0,
          skipped: preflight.skipped.length,
          sessions: 0,
          messages: 0,
          events: 0,
          parts: 0,
          assets: 0,
        },
      };
    }

    const saved: SavedOptions = {
      origin: input.origin ?? (input.policyId ? "collection-policy" : "stream-import"),
      sourceId: preflight.sourceId,
      vendor: preflight.vendor,
      mode,
      selection: {
        ...(input.sessionIds?.length ? { sessionIds: Array.from(new Set(input.sessionIds)) } : {}),
        ...(normalizeOlderThan(input) ? { olderThan: normalizeOlderThan(input)! } : {}),
        ...(input.newerThan ? { newerThan: input.newerThan } : {}),
        ...(typeof input.after === "number" && Number.isFinite(input.after)
          ? { after: input.after }
          : {}),
        ...(typeof input.before === "number" && Number.isFinite(input.before)
          ? { beforeAt: input.before }
          : {}),
        timeBasis: input.timeBasis === "created" ? "created" : "updated",
        includeSubagents,
      },
      rules: input.rules ?? null,
      ...(input.presetId ? { presetId: input.presetId } : {}),
      ...(input.presetName ? { presetName: input.presetName } : {}),
      ...(input.presetVersion !== undefined ? { presetVersion: input.presetVersion } : {}),
      includeSubagents,
      ...(input.policyId ? { policyId: input.policyId } : {}),
      ...(input.policyName ? { policyName: input.policyName } : {}),
    };
    const filename =
      input.filename ?? `stream-import-${preflight.vendor}-${Date.now()}.mbsksacc`;
    const started = await streamLibrary.beginImport({
      sourceId: preflight.sourceId,
      vendor: preflight.vendor,
      mode,
      filename,
      options: toJsonObject(saved),
      ...(saved.origin ? { origin: saved.origin } : {}),
      ...(input.profile ? { profile: input.profile } : {}),
      ...(input.job?.jobId ? { jobId: input.job.jobId } : {}),
    });
    const importId = started.import.id;
    const packId = started.packId;

    if (input.job) {
      await input.job.update({
        progress: 0,
        total: preflight.eligibleRoots.length,
        message: "Starting streaming import",
      });
    }

    const outcome = await this.appendEligibleRoots({
      sourceStore: source,
      library,
      streamLibrary,
      importId,
      preflight,
      rules: input.rules,
      presetId: input.presetId,
      presetName: input.presetName,
      presetVersion: input.presetVersion,
      includeSubagents,
      job: input.job,
    });

    return await this.finalizeAndBuildResult({
      input,
      source,
      library,
      streamLibrary,
      importId,
      packId,
      preflight,
      mode,
      outcome,
      attemptCount: 1,
      totalRoots: preflight.eligibleRoots.length,
      skippedBefore: preflight.skipped,
      includeSubagents,
    });
  }

  async retry(input: StreamImportRetryInput): Promise<StreamImportResult> {
    const source = input.sourceStore;
    const library = this.resolveLibrary(input);
    const streamLibrary = readStreamLibrary(library);
    if (!streamLibrary.getImport) {
      throw new StoreError("Library does not support loading import records", 400);
    }
    const record = await streamLibrary.getImport(input.importId);
    if (!record) {
      throw new StoreError(`Import not found: ${input.importId}`, 404);
    }
    const saved = firstNonEmptyJson([
      record.options,
      record.optionsJson,
    ]) as SavedOptions | null;
    const previous = firstNonEmptyJson([record.resultJson, record.result]);
    const mode: StreamImportMode =
      input.mode ?? (saved?.mode === "clear" || record.mode === "clear" ? "clear" : "copy");
    const dryRun = input.dryRun === true || input.preview === true;
    if (mode === "clear" && !dryRun) {
      if (!evictSupported(source)) {
        throw new StoreError(
          `Adapter "${source.id}" does not support safe eviction; use copy mode instead.`,
          403,
        );
      }
      if (!input.confirmIrreversible) {
        throw new StoreError(
          "Clear mode streaming import permanently removes source sessions after they are written. confirmIrreversible is required.",
          400,
        );
      }
    }
    const previousFailedRoots = Array.isArray(previous?.failedRoots)
      ? (previous!.failedRoots as unknown[]).map(String)
      : Array.isArray(previous?.failed)
        ? Array.from(
            new Set(
              (previous!.failed as Array<{ sessionId?: string }>).map((f) => String(f?.sessionId ?? "")),
            ),
          ).filter(Boolean)
        : [];
    const previousImportedRoots = Array.isArray(previous?.importedRoots)
      ? (previous!.importedRoots as unknown[]).map(String)
      : Array.isArray(previous?.imported)
        ? (previous!.imported as unknown[]).map(String)
        : [];
    const previousImportedFiles = Array.isArray(previous?.importedFiles)
      ? (previous!.importedFiles as Array<Record<string, unknown>>).map((file) => ({
          sessionId: String(file.sessionId ?? ""),
          title: typeof file.title === "string" ? file.title : null,
          sourcePath: typeof file.sourcePath === "string" ? file.sourcePath : null,
        }))
      : [];
    const previousEvictedRoots = Array.isArray(previous?.evictedRoots)
      ? (previous!.evictedRoots as unknown[]).map(String)
      : Array.isArray(previous?.evicted)
        ? (previous!.evicted as unknown[]).map(String)
        : [];
    const previousAuditId =
      typeof previous?.auditId === "string"
        ? previous.auditId
        : typeof (record as unknown as { auditId?: unknown }).auditId === "string"
          ? ((record as unknown as { auditId: string }).auditId)
          : null;
    const previousAuditSummary =
      previous?.auditSummary && typeof previous.auditSummary === "object"
        ? (previous.auditSummary as JsonObject)
        : null;
    const previousAttempts =
      typeof previous?.attemptCount === "number"
        ? previous.attemptCount
        : typeof record.attemptCount === "number"
          ? record.attemptCount
          : 1;
    const attemptCount = previousAttempts + 1;
    const includeSubagents =
      input.includeSubagents ?? saved?.includeSubagents ?? saved?.selection?.includeSubagents ?? true;
    const savedRules = saved?.rules ?? undefined;
    const rules = input.rules ?? savedRules ?? undefined;
    const rulesWithoutScope: CleanupRules | undefined = rules
      ? { ...rules, scope: undefined }
      : undefined;
    const presetId = input.presetId ?? saved?.presetId;
    const presetName = input.presetName ?? saved?.presetName;
    const presetVersion = input.presetVersion ?? saved?.presetVersion;

    if (previousFailedRoots.length === 0) {
      return {
        status: "completed",
        ok: true,
        mode,
        sourceId: input.sourceId ?? saved?.sourceId ?? source.id,
        adapter: source.id,
        vendor: saved?.vendor ?? source.id,
        importId: input.importId,
        packId: typeof record.packId === "string" ? record.packId : null,
        import: record,
        preflight: emptyPreflight(input, source),
        imported: previousImportedRoots,
        failed: [],
        skipped: [],
        counts: {
          roots: previousImportedRoots.length,
          imported: previousImportedRoots.length,
          failed: 0,
          skipped: 0,
          sessions: Number(record.importedCount ?? 0) || previousImportedRoots.length,
          messages: 0,
          events: 0,
          parts: 0,
          assets: 0,
        },
        ...(mode === "clear"
          ? {
              evicted: previousEvictedRoots,
              evictionFailed: [],
              auditId: previousAuditId,
              auditSummary: previousAuditSummary ?? undefined,
            }
          : {}),
        attemptCount,
      };
    }

    const preflight = await this.buildPreflight(
      { ...input, mode },
      {
        sessionIds: previousFailedRoots,
        includeSubagents,
        rules: rulesWithoutScope,
      },
    );
    if (dryRun) {
      return {
        status: "dry_run",
        ok: true,
        mode,
        sourceId: preflight.sourceId,
        adapter: preflight.adapter,
        vendor: preflight.vendor,
        importId: input.importId,
        packId: typeof record.packId === "string" ? record.packId : null,
        import: record,
        preflight,
        imported: previousImportedRoots,
        failed: [],
        skipped: preflight.skipped,
        counts: {
          roots: previousFailedRoots.length,
          imported: previousImportedRoots.length,
          failed: 0,
          skipped: preflight.skipped.length,
          sessions: preflight.counts.sessions,
          messages: preflight.counts.messages,
          events: preflight.counts.events,
          parts: 0,
          assets: 0,
        },
        attemptCount,
      };
    }

    const packId =
      typeof record.packId === "string" && record.packId.length > 0
        ? record.packId
        : await this.resolvePackIdFromImport(streamLibrary, record);
    const outcome = await this.appendEligibleRoots({
      sourceStore: source,
      library,
      streamLibrary,
      importId: input.importId,
      preflight,
      rules: rulesWithoutScope,
      presetId,
      presetName,
      presetVersion,
      includeSubagents,
      job: input.job,
    });

    const resolvedRoots = new Set([...outcome.importedRoots, ...outcome.failedRoots]);
    for (const rootId of previousFailedRoots) {
      if (resolvedRoots.has(rootId)) continue;
      const skippedEntry = preflight.skipped.find((s) => s.sessionId === rootId);
      outcome.failedRoots.push(rootId);
      outcome.failed.push({
        sessionId: rootId,
        error: skippedEntry ? `Skipped: ${skippedEntry.reason}` : "Session not eligible for retry",
      });
    }

    const totalRoots =
      typeof previous?.totalRoots === "number"
        ? previous.totalRoots
        : typeof record.totalCount === "number" && record.totalCount > 0
          ? record.totalCount
          : previousImportedRoots.length + previousFailedRoots.length;

    return await this.finalizeAndBuildResult({
      input,
      source,
      library,
      streamLibrary,
      importId: input.importId,
      packId: packId ?? "",
      preflight,
      mode,
      outcome,
      previousImportedRoots,
      previousImportedFiles,
      previousEvicted: previousEvictedRoots,
      previousAuditId,
      previousAuditSummary,
      attemptCount,
      totalRoots,
      skippedBefore: [],
      includeSubagents,
    });
  }

  private async resolvePackIdFromImport(
    streamLibrary: StreamImportLibraryContract,
    record: StreamImportRecord,
  ): Promise<string> {
    if (typeof record.packId === "string") return record.packId;
    if (streamLibrary.getImportPackId) {
      const packId = await streamLibrary.getImportPackId(record.id);
      if (typeof packId === "string") return packId;
    }
    if (streamLibrary.getImport) {
      const refreshed = await streamLibrary.getImport(record.id);
      if (refreshed && typeof refreshed.packId === "string") return refreshed.packId;
    }
    return "";
  }
}

export function assertStreamSourceReadable(source: SessionStore): void {
  if (source.capabilities.read === false) {
    throw new StoreError(`Adapter "${source.id}" does not support reading for streaming import`, 403);
  }
}
