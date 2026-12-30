import type { Database } from "bun:sqlite";
import { existsSync, unlinkSync } from "node:fs";
import { resolve, sep } from "node:path";

import type {
  CleanupRules,
  CleanupToolMode,
  CleanupTransformSummary,
  JsonObject,
  LibraryCleanupPreview,
  LibraryCleanupRemoved,
  LibraryCleanupRequest,
  LibraryCleanupResult,
  LibraryCleanupStats,
  LibraryTaskHooks,
} from "../core/types";
import { stringifyValue, yieldToEventLoop } from "../core/util";

type SessionRow = {
  id: string;
  pack_id: string;
  project_id: string | null;
  parent_id: string | null;
  vendor: string;
  status: string | null;
  updated_at: number | null;
  logical_id: string | null;
  origin_vendor_session_id: string | null;
  vendor_meta_json: string | null;
};

type MessageRow = {
  id: string;
  pack_id: string;
  session_id: string;
  ordinal: number;
  role: string | null;
  vendor_meta_json: string | null;
};

type PartRow = {
  id: string;
  pack_id: string;
  message_id: string;
  session_id: string;
  ordinal: number;
  type: string;
  text_content: string | null;
  tool_call_id: string | null;
  tool_name: string | null;
  asset_sha256: string | null;
  data_json: string;
};

type EventRow = {
  id: string;
  pack_id: string;
  session_id: string;
  data_json: string;
  vendor_meta_json: string | null;
};

type AssetRow = {
  sha256: string;
  storage_path: string | null;
  size: number;
};

type PartUpdate = {
  type: string;
  textContent: string | null;
  toolCallId: string | null;
  toolName: string | null;
  assetSha256: string | null;
  dataJson: string;
};

type MessageUpdate = {
  role: string | null;
  vendorMetaJson: string | null;
};

type MessageInsert = {
  id: string;
  packId: string;
  sessionId: string;
  parentId: string | null;
  ordinal: number;
  role: string | null;
  kind: string;
  modelId: string | null;
  providerId: string | null;
  agent: string | null;
  usageJson: string | null;
  createdAt: number | null;
  updatedAt: number | null;
  vendorMetaJson: string | null;
};

type PartInsert = {
  id: string;
  packId: string;
  messageId: string;
  sessionId: string;
  ordinal: number;
  type: string;
  textContent: string | null;
  toolCallId: string | null;
  toolName: string | null;
  assetSha256: string | null;
  dataJson: string;
};

export type LibraryCleanupExecution = {
  result: LibraryCleanupResult;
  affectedPackIds: string[];
  sourceHash: string;
  scope: JsonObject;
  changed: boolean;
};

const SHA_RE = /([a-f0-9]{64})/gi;
const SAFE_TOOL_KEYS = [
  "command",
  "cmd",
  "path",
  "file",
  "filePath",
  "file_path",
  "url",
  "pattern",
  "query",
  "exitCode",
  "cwd",
];

function all<T>(sqlite: Database, query: string, ...params: unknown[]): T[] {
  return sqlite.query(query).all(...(params as never[])) as unknown as T[];
}

function run(sqlite: Database, query: string, ...params: unknown[]): void {
  sqlite.query(query).run(...(params as never[]));
}

function len(value: string | null | undefined): number {
  return typeof value === "string" ? value.length : 0;
}

function parseObject(raw: string | null | undefined): JsonObject {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as JsonObject;
    }
  } catch {
    // ignore malformed json
  }
  return {};
}

function asObject(value: unknown): JsonObject {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return { ...(value as JsonObject) };
  }
  return {};
}

function addRefsFromString(value: string | null | undefined, refs: Set<string>): void {
  if (typeof value !== "string" || !value) return;
  let match: RegExpExecArray | null;
  SHA_RE.lastIndex = 0;
  while ((match = SHA_RE.exec(value)) !== null) {
    refs.add(match[1].toLowerCase());
  }
}

function addRefsFromPart(row: Pick<PartRow, "asset_sha256" | "data_json">, refs: Set<string>): void {
  if (typeof row.asset_sha256 === "string" && /^[a-f0-9]{64}$/i.test(row.asset_sha256)) {
    refs.add(row.asset_sha256.toLowerCase());
  }
  addRefsFromString(row.data_json, refs);
}

function containsSha(value: string | null | undefined, sha: string): boolean {
  return typeof value === "string" && value.toLowerCase().includes(sha);
}

function safeToolInput(input: unknown): unknown {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return typeof input === "string" && input.length <= 400 ? input : undefined;
  }
  const out: JsonObject = {};
  for (const key of SAFE_TOOL_KEYS) {
    if (!(key in (input as JsonObject))) continue;
    const value = (input as JsonObject)[key];
    if (typeof value === "string") out[key] = value.slice(0, 400);
    else if (typeof value === "number" || typeof value === "boolean") out[key] = value;
  }
  return Object.keys(out).length ? out : undefined;
}

function extractPartText(part: JsonObject): string | null {
  const type = String(part.type ?? "");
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
  const pieces: string[] = [];
  if (typeof part.text === "string" && part.text) pieces.push(part.text);
  if (typeof part.summary === "string" && part.summary) pieces.push(part.summary);
  if (Array.isArray(part.files)) {
    const files = part.files.filter((item): item is string => typeof item === "string");
    if (files.length) pieces.push(files.join("\n"));
  }
  return pieces.length ? pieces.join("\n") : null;
}

function partText(row: PartRow): string {
  const rec = parseObject(row.data_json);
  if (typeof rec.text === "string") return rec.text;
  return row.text_content ?? "";
}

function messageHasNonEmptyText(msg: MessageRow, parts: PartRow[]): boolean {
  return parts.some((part) => {
    if (String(part.type) !== "text") return false;
    return partText(part).trim().length > 0;
  });
}

function messageText(msg: MessageRow, parts: PartRow[]): string {
  const chunks: string[] = [];
  for (const part of parts) {
    const rec = parseObject(part.data_json);
    let text = typeof rec.text === "string" ? rec.text : undefined;
    if (text === undefined && (part.type === "text" || part.type === "reasoning")) {
      text = part.text_content ?? "";
    }
    if (typeof text === "string" && text.trim()) chunks.push(text);
  }
  return chunks.join("\n").trim();
}

function roleLower(role: string | null): string {
  return String(role ?? "").toLowerCase();
}

function computeStats(sqlite: Database): LibraryCleanupStats {
  const row = sqlite
    .query(
      `SELECT
         (SELECT COUNT(*) FROM sessions) AS sessions,
         (SELECT COUNT(*) FROM messages) AS messages,
         (SELECT COUNT(*) FROM events) AS events,
         (SELECT COUNT(*) FROM assets) AS assets,
         (
           (SELECT COALESCE(SUM(LENGTH(COALESCE(text_content, '')) + LENGTH(COALESCE(data_json, ''))), 0) FROM parts)
           + (SELECT COALESCE(SUM(LENGTH(COALESCE(vendor_meta_json, ''))), 0) FROM messages)
           + (SELECT COALESCE(SUM(LENGTH(COALESCE(data_json, '')) + LENGTH(COALESCE(vendor_meta_json, ''))), 0) FROM events)
           + (SELECT COALESCE(SUM(LENGTH(COALESCE(vendor_meta_json, ''))), 0) FROM sessions)
           + (SELECT COALESCE(SUM(size), 0) FROM assets)
         ) AS bytes`,
    )
    .get() as {
    sessions: number;
    messages: number;
    events: number;
    assets: number;
    bytes: number;
  };
  return {
    sessions: Number(row?.sessions ?? 0),
    messages: Number(row?.messages ?? 0),
    events: Number(row?.events ?? 0),
    assets: Number(row?.assets ?? 0),
    bytes: Number(row?.bytes ?? 0),
  };
}

async function loadRowsForSessions<T>(
  sqlite: Database,
  table: "messages" | "parts" | "events",
  columns: string,
  sessionIds: string[],
  hooks?: LibraryTaskHooks,
): Promise<T[]> {
  const out: T[] = [];
  const CHUNK = 200;
  for (let i = 0; i < sessionIds.length; i += CHUNK) {
    hooks?.throwIfCanceled?.();
    const chunk = sessionIds.slice(i, i + CHUNK);
    const placeholders = chunk.map(() => "?").join(",");
    out.push(
      ...all<T>(
        sqlite,
        `SELECT ${columns} FROM ${table} WHERE session_id IN (${placeholders})`,
        ...chunk,
      ),
    );
    await hooks?.onProgress?.({
      message: `Loading ${table} (${Math.min(i + CHUNK, sessionIds.length)}/${sessionIds.length} sessions)`,
    });
    await yieldToEventLoop();
  }
  return out;
}

function sanitizeStringList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((value): value is string => typeof value === "string" && value.length > 0);
}

function sessionIdCandidates(session: SessionRow): Set<string> {
  const candidates = new Set<string>([session.id]);
  if (session.logical_id) candidates.add(session.logical_id);
  if (session.origin_vendor_session_id) {
    candidates.add(session.origin_vendor_session_id);
    candidates.add(`${session.vendor}:${session.origin_vendor_session_id}`);
  }
  const marker = session.id.indexOf(":ses:");
  if (marker >= 0) candidates.add(session.id.slice(marker + 5));
  return candidates;
}

function sessionTagKeys(session: SessionRow): string[] {
  const keys = new Set<string>();
  if (session.logical_id) keys.add(session.logical_id);
  keys.add(session.id);
  if (session.origin_vendor_session_id) {
    keys.add(session.origin_vendor_session_id);
    keys.add(`${session.vendor}:${session.origin_vendor_session_id}`);
  }
  const marker = session.id.indexOf(":ses:");
  if (marker >= 0) keys.add(session.id.slice(marker + 5));
  return Array.from(keys);
}

export async function runLibraryCleanup(
  sqlite: Database,
  options: { assetsDir: string },
  request: LibraryCleanupRequest,
  apply: boolean,
  hooks?: LibraryTaskHooks,
): Promise<LibraryCleanupExecution> {
  const rules: CleanupRules = request.rules ?? {};
  let cooperativeCounter = 0;
  const cooperate = async () => {
    hooks?.throwIfCanceled?.();
    cooperativeCounter += 1;
    if (cooperativeCounter >= 250) {
      cooperativeCounter = 0;
      await yieldToEventLoop();
    }
  };
  const now = typeof request.now === "number" && Number.isFinite(request.now) ? request.now : Date.now();
  const before = computeStats(sqlite);
  const ops = new Set<string>();
  const counts: LibraryCleanupRemoved = {
    toolCalls: 0,
    reasoning: 0,
    messages: 0,
    events: 0,
    assets: 0,
    subagentMessages: 0,
  };

  const allSessions = all<SessionRow>(
    sqlite,
    `SELECT id, pack_id, project_id, parent_id, vendor, status, updated_at, logical_id, origin_vendor_session_id, vendor_meta_json
     FROM sessions`,
  );
  const sessionById = new Map(allSessions.map((session) => [session.id, session]));
  const childrenByParent = new Map<string, string[]>();
  for (const session of allSessions) {
    if (!session.parent_id) continue;
    const children = childrenByParent.get(session.parent_id) ?? [];
    children.push(session.id);
    childrenByParent.set(session.parent_id, children);
  }

  const projectRows = all<{ id: string; logical_id: string | null }>(
    sqlite,
    "SELECT id, logical_id FROM projects",
  );
  const projectLogicalById = new Map(projectRows.map((row) => [row.id, row.logical_id]));

  const tagRows = all<{ logical_session_id: string; name: string }>(
    sqlite,
    "SELECT st.logical_session_id AS logical_session_id, t.name AS name FROM session_tags st INNER JOIN tags t ON t.id = st.tag_id",
  );
  const tagMap = new Map<string, Set<string>>();
  for (const row of tagRows) {
    const set = tagMap.get(row.logical_session_id) ?? new Set<string>();
    set.add(row.name);
    tagMap.set(row.logical_session_id, set);
  }

  const topSessionIds = sanitizeStringList(request.sessionIds);
  const topProjectIds = sanitizeStringList(request.projectIds);
  const scope = rules.scope ?? {};

  const matchesProjectIds = (session: SessionRow, ids: string[]): boolean => {
    if (!ids.length) return true;
    if (session.project_id && ids.includes(session.project_id)) return true;
    if (session.project_id) {
      const logical = projectLogicalById.get(session.project_id);
      if (logical && ids.includes(logical)) return true;
    }
    return false;
  };
  const matchesSessionIds = (session: SessionRow, ids: string[]): boolean => {
    if (!ids.length) return true;
    const candidates = sessionIdCandidates(session);
    return ids.some((id) => candidates.has(id));
  };
  const matchesTags = (session: SessionRow, names: string[]): boolean => {
    if (!names.length) return true;
    const sessionTags = new Set<string>();
    for (const key of sessionTagKeys(session)) {
      for (const tag of tagMap.get(key) ?? []) sessionTags.add(tag);
    }
    return names.some((name) => sessionTags.has(name));
  };

  const selectedRoots = new Set<string>();
  for (const session of allSessions) {
    if (session.parent_id) continue;
    if (request.packId && session.pack_id !== request.packId) continue;
    if (topSessionIds.length && !matchesSessionIds(session, topSessionIds)) continue;
    if (topProjectIds.length && !matchesProjectIds(session, topProjectIds)) continue;
    if (scope.projectIds?.length && !matchesProjectIds(session, scope.projectIds)) continue;
    if (scope.vendors?.length && !scope.vendors.includes(session.vendor)) continue;
    if (scope.sessionIds?.length && !matchesSessionIds(session, scope.sessionIds)) continue;
    if (scope.tags?.length && !matchesTags(session, scope.tags)) continue;
    if (scope.olderThanDays !== undefined) {
      const cutoff = now - scope.olderThanDays * 86400000;
      if (session.updated_at === null || session.updated_at > cutoff) continue;
    }
    selectedRoots.add(session.id);
  }

  const includeSubagents = scope.includeSubagents !== false && scope.rootOnly !== true;
  const selected = new Set<string>(selectedRoots);
  if (includeSubagents) {
    const queue = Array.from(selectedRoots);
    while (queue.length) {
      const current = queue.shift() as string;
      for (const child of childrenByParent.get(current) ?? []) {
        if (selected.has(child)) continue;
        selected.add(child);
        queue.push(child);
      }
    }
  }

  const selectedIds = Array.from(selected);
  const messages = selectedIds.length
    ? await loadRowsForSessions<MessageRow>(
        sqlite,
        "messages",
        "id, pack_id, session_id, ordinal, role, vendor_meta_json",
        selectedIds,
        hooks,
      )
    : [];
  const parts = selectedIds.length
    ? await loadRowsForSessions<PartRow>(
        sqlite,
        "parts",
        "id, pack_id, message_id, session_id, ordinal, type, text_content, tool_call_id, tool_name, asset_sha256, data_json",
        selectedIds,
        hooks,
      )
    : [];
  const events = selectedIds.length
    ? await loadRowsForSessions<EventRow>(
        sqlite,
        "events",
        "id, pack_id, session_id, data_json, vendor_meta_json",
        selectedIds,
        hooks,
      )
    : [];

  const messagesBySession = new Map<string, MessageRow[]>();
  for (const row of messages) {
    const list = messagesBySession.get(row.session_id) ?? [];
    list.push(row);
    messagesBySession.set(row.session_id, list);
  }
  const partsByMessage = new Map<string, PartRow[]>();
  const partsBySession = new Map<string, PartRow[]>();
  for (const row of parts) {
    const byMessage = partsByMessage.get(row.message_id) ?? [];
    byMessage.push(row);
    partsByMessage.set(row.message_id, byMessage);
    const bySession = partsBySession.get(row.session_id) ?? [];
    bySession.push(row);
    partsBySession.set(row.session_id, bySession);
  }
  for (const list of partsByMessage.values()) {
    list.sort((a, b) => a.ordinal - b.ordinal || a.id.localeCompare(b.id));
  }
  const eventsBySession = new Map<string, EventRow[]>();
  for (const row of events) {
    const list = eventsBySession.get(row.session_id) ?? [];
    list.push(row);
    eventsBySession.set(row.session_id, list);
  }

  const partDeletes = new Map<string, PartRow>();
  const partUpdates = new Map<string, PartUpdate>();
  const partInserts: PartInsert[] = [];
  const messageDeletes = new Map<string, MessageRow>();
  const messageUpdates = new Map<string, MessageUpdate>();
  const messageInserts: MessageInsert[] = [];
  const eventDeletes = new Map<string, EventRow>();
  const sessionDeletes = new Map<string, SessionRow>();
  const sessionUpdates = new Map<string, string | null>();
  const candidateRefs = new Set<string>();
  const touchedPackIds = new Set<string>();
  let bytesDelta = 0;

  const touch = (packId: string | null | undefined) => {
    if (packId) touchedPackIds.add(packId);
  };

  const recordPartDelete = (row: PartRow): boolean => {
    if (partDeletes.has(row.id)) return false;
    if (partUpdates.has(row.id)) {
      const existing = partUpdates.get(row.id)!;
      bytesDelta -= len(existing.textContent) + len(existing.dataJson);
      partUpdates.delete(row.id);
    }
    partDeletes.set(row.id, row);
    addRefsFromPart(row, candidateRefs);
    bytesDelta -= len(row.text_content) + len(row.data_json);
    touch(row.pack_id);
    return true;
  };

  const recordPartUpdate = (row: PartRow, next: PartUpdate): boolean => {
    if (partDeletes.has(row.id)) return false;
    const unchanged =
      (row.type ?? null) === (next.type ?? null) &&
      (row.text_content ?? null) === (next.textContent ?? null) &&
      (row.tool_call_id ?? null) === (next.toolCallId ?? null) &&
      (row.tool_name ?? null) === (next.toolName ?? null) &&
      (row.asset_sha256 ?? null) === (next.assetSha256 ?? null) &&
      row.data_json === next.dataJson;
    if (unchanged) return false;
    addRefsFromPart(row, candidateRefs);
    bytesDelta += len(next.textContent) + len(next.dataJson) - (len(row.text_content) + len(row.data_json));
    partUpdates.set(row.id, next);
    touch(row.pack_id);
    return true;
  };

  const recordPartInsert = (row: PartInsert): void => {
    partInserts.push(row);
    bytesDelta += len(row.textContent) + len(row.dataJson);
    touch(row.packId);
  };

  const recordMessageDelete = (row: MessageRow): boolean => {
    if (messageDeletes.has(row.id)) return false;
    messageDeletes.set(row.id, row);
    addRefsFromString(row.vendor_meta_json, candidateRefs);
    bytesDelta -= len(row.vendor_meta_json);
    touch(row.pack_id);
    for (const part of partsByMessage.get(row.id) ?? []) recordPartDelete(part);
    return true;
  };

  const recordMessageUpdate = (
    row: MessageRow,
    role: string | null,
    vendorMetaJson: string | null,
  ): boolean => {
    if (messageDeletes.has(row.id)) return false;
    if ((row.role ?? null) === (role ?? null) && (row.vendor_meta_json ?? null) === (vendorMetaJson ?? null)) {
      return false;
    }
    addRefsFromString(row.vendor_meta_json, candidateRefs);
    bytesDelta += len(vendorMetaJson) - len(row.vendor_meta_json);
    messageUpdates.set(row.id, { role, vendorMetaJson });
    touch(row.pack_id);
    return true;
  };

  const recordMessageInsert = (row: MessageInsert): void => {
    messageInserts.push(row);
    bytesDelta += len(row.vendorMetaJson);
    touch(row.packId);
  };

  const recordEventDelete = (row: EventRow): boolean => {
    if (eventDeletes.has(row.id)) return false;
    eventDeletes.set(row.id, row);
    addRefsFromString(row.data_json, candidateRefs);
    addRefsFromString(row.vendor_meta_json, candidateRefs);
    bytesDelta -= len(row.data_json) + len(row.vendor_meta_json);
    touch(row.pack_id);
    return true;
  };

  const recordSessionDelete = (row: SessionRow): boolean => {
    if (sessionDeletes.has(row.id)) return false;
    sessionDeletes.set(row.id, row);
    addRefsFromString(row.vendor_meta_json, candidateRefs);
    bytesDelta -= len(row.vendor_meta_json);
    touch(row.pack_id);
    return true;
  };

  const recordSessionUpdate = (row: SessionRow, vendorMetaJson: string | null): boolean => {
    if (sessionDeletes.has(row.id)) return false;
    if ((row.vendor_meta_json ?? null) === (vendorMetaJson ?? null)) return false;
    addRefsFromString(row.vendor_meta_json, candidateRefs);
    bytesDelta += len(vendorMetaJson) - len(row.vendor_meta_json);
    sessionUpdates.set(row.id, vendorMetaJson);
    touch(row.pack_id);
    return true;
  };

  const transformToolPart = (
    row: PartRow,
    mode: CleanupToolMode | undefined,
  ): { fields: PartUpdate; op: string } | null => {
    if (!mode || mode === "keep_full") return null;
    const rec = parseObject(row.data_json);
    const name = typeof rec.name === "string" ? rec.name : row.tool_name || "tool";
    if (mode === "drop") {
      const text = `[tool call dropped: ${name}]`;
      const newPart: JsonObject = {
        type: "text",
        id: typeof rec.id === "string" ? rec.id : row.id,
        text,
        vendorMeta: { cleanup: "drop_tool_call", originalType: "tool", toolName: name },
      };
      return {
        op: "drop_tool_call",
        fields: {
          type: "text",
          textContent: text,
          toolCallId: null,
          toolName: null,
          assetSha256: null,
          dataJson: JSON.stringify(newPart),
        },
      };
    }
    const vendorMeta = asObject(rec.vendorMeta);
    if (mode === "drop_output") {
      const next: JsonObject = { ...rec, vendorMeta: { ...vendorMeta, cleanup: "drop_tool_output" } };
      delete next.output;
      delete next.content;
      if (typeof next.type !== "string") next.type = "tool";
      if (JSON.stringify(next) === JSON.stringify(rec)) return null;
      return {
        op: "drop_tool_output",
        fields: {
          type: row.type,
          textContent: extractPartText(next),
          toolCallId: row.tool_call_id,
          toolName: row.tool_name ?? (typeof next.name === "string" ? next.name : null),
          assetSha256: row.asset_sha256,
          dataJson: JSON.stringify(next),
        },
      };
    }
    const summaryInput = safeToolInput(rec.input);
    const next: JsonObject = {
      ...rec,
      vendorMeta: { ...vendorMeta, cleanup: "summary_only", safeMetadata: summaryInput ?? {} },
    };
    if (summaryInput === undefined) delete next.input;
    else next.input = summaryInput;
    delete next.output;
    delete next.content;
    delete next.error;
    if (JSON.stringify(next) === JSON.stringify(rec)) return null;
    return {
      op: "summarize_tool_call",
      fields: {
        type: row.type,
        textContent: extractPartText(next),
        toolCallId: row.tool_call_id,
        toolName: row.tool_name ?? (typeof next.name === "string" ? next.name : null),
        assetSha256: row.asset_sha256,
        dataJson: JSON.stringify(next),
      },
    };
  };

  const dropReasoningPart = (row: PartRow): PartUpdate => {
    const rec = parseObject(row.data_json);
    const originalText = typeof rec.text === "string" ? rec.text : row.text_content ?? "";
    const originalBytes = new TextEncoder().encode(originalText).length;
    const newPart: JsonObject = {
      type: "text",
      id: typeof rec.id === "string" ? rec.id : row.id,
      text: "[reasoning omitted]",
      vendorMeta: { cleanup: "drop_reasoning", originalBytes },
    };
    return {
      type: "text",
      textContent: "[reasoning omitted]",
      toolCallId: null,
      toolName: null,
      assetSha256: null,
      dataJson: JSON.stringify(newPart),
    };
  };

  const subagentRules = rules.subagents ?? {};
  const subagentReasoning = subagentRules.reasoning ?? rules.reasoning ?? "keep";
  const subagentTools = subagentRules.toolCalls ?? rules.toolCalls;
  const collapseSubagents = subagentRules.collapseTranscript === true;
  const keepNested = subagentRules.keepNested === true;
  const dropSubagentEvents = subagentRules.dropEvents === true;

  const depthOf = (session: SessionRow): number => {
    let depth = 0;
    let current: SessionRow | undefined = session;
    const seen = new Set<string>([session.id]);
    while (current?.parent_id && !seen.has(current.parent_id)) {
      seen.add(current.parent_id);
      depth += 1;
      current = sessionById.get(current.parent_id);
    }
    return depth;
  };

  const deletedSessionIds = new Set<string>();
  if (collapseSubagents && !keepNested) {
    for (const id of selected) {
      await cooperate();
      const session = sessionById.get(id);
      if (!session || depthOf(session) < 2) continue;
      deletedSessionIds.add(id);
      const sessionParts = partsBySession.get(id) ?? [];
      for (const part of sessionParts) {
        if (String(part.type) === "tool") counts.toolCalls += 1;
        else if (String(part.type) === "reasoning") counts.reasoning += 1;
      }
      for (const msg of messagesBySession.get(id) ?? []) {
        counts.messages += 1;
        recordMessageDelete(msg);
      }
      for (const evt of eventsBySession.get(id) ?? []) {
        counts.events += 1;
        recordEventDelete(evt);
      }
      recordSessionDelete(session);
      ops.add("drop_nested_subagent");
    }
  }

  for (const id of selected) {
    await cooperate();
    if (deletedSessionIds.has(id)) continue;
    const session = sessionById.get(id);
    if (!session) continue;
    const isSubagent = Boolean(session.parent_id);
    const sessionMessages = (messagesBySession.get(id) ?? []).slice().sort(
      (a, b) => a.ordinal - b.ordinal || a.id.localeCompare(b.id),
    );
    const sessionEvents = eventsBySession.get(id) ?? [];
    const sessionParts = partsBySession.get(id) ?? [];

    if (isSubagent && collapseSubagents) {
      for (const part of sessionParts) {
        if (String(part.type) === "tool") counts.toolCalls += 1;
        else if (String(part.type) === "reasoning") counts.reasoning += 1;
      }
      let firstUser: MessageRow | undefined = sessionMessages.find((msg) => roleLower(msg.role) === "user");
      let lastAssistant: MessageRow | undefined;
      let lastAssistantWithText: MessageRow | undefined;
      for (let i = sessionMessages.length - 1; i >= 0; i -= 1) {
        const msg = sessionMessages[i];
        if (roleLower(msg.role) !== "assistant") continue;
        if (!lastAssistant) lastAssistant = msg;
        if (messageHasNonEmptyText(msg, partsByMessage.get(msg.id) ?? [])) {
          lastAssistantWithText = msg;
          break;
        }
      }
      lastAssistant = lastAssistantWithText ?? lastAssistant;

      const keptRows: Array<{ msg: MessageRow; role: string | null; roleMarker: string }> = [];
      if (firstUser) {
        keptRows.push({ msg: firstUser, role: firstUser.role, roleMarker: "task_input" });
      }
      if (lastAssistant && lastAssistant !== firstUser) {
        keptRows.push({ msg: lastAssistant, role: "assistant", roleMarker: "final_result" });
      }
      const synthetic =
        !firstUser &&
        keptRows.length === 0 &&
        (sessionMessages.length > 0 || sessionEvents.length > 0);
      let fallbackText = "";
      if (synthetic) {
        fallbackText =
          sessionMessages
            .map((msg) => messageText(msg, partsByMessage.get(msg.id) ?? []))
            .filter(Boolean)
            .join("\n") || "(no subagent output)";
      }

      let changed = false;
      const keptIds = new Set(keptRows.map((entry) => entry.msg.id));
      for (const msg of sessionMessages) {
        if (keptIds.has(msg.id) && !synthetic) continue;
        if (recordMessageDelete(msg)) changed = true;
      }
      if (synthetic) {
        const messageId = `${session.id}:msg:collapsed`;
        const partId = `${session.id}:prt:collapsed`;
        const vendorMetaJson = JSON.stringify({ cleanupCollapsed: true, role: "final_result" });
        const partPayload: JsonObject = { type: "text", id: "collapsed", text: fallbackText };
        recordMessageInsert({
          id: messageId,
          packId: session.pack_id,
          sessionId: session.id,
          parentId: null,
          ordinal: 0,
          role: "assistant",
          kind: "message",
          modelId: null,
          providerId: null,
          agent: null,
          usageJson: null,
          createdAt: session.updated_at ?? null,
          updatedAt: session.updated_at ?? null,
          vendorMetaJson,
        });
        recordPartInsert({
          id: partId,
          packId: session.pack_id,
          messageId,
          sessionId: session.id,
          ordinal: 0,
          type: "text",
          textContent: fallbackText,
          toolCallId: null,
          toolName: null,
          assetSha256: null,
          dataJson: JSON.stringify(partPayload),
        });
        changed = true;
      } else {
        for (const kept of keptRows) {
          for (const part of partsByMessage.get(kept.msg.id) ?? []) {
            if (String(part.type) !== "text") {
              if (recordPartDelete(part)) changed = true;
            }
          }
          const oldMeta = parseObject(kept.msg.vendor_meta_json);
          const nextMetaJson = JSON.stringify({
            ...oldMeta,
            cleanupCollapsed: true,
            role: kept.roleMarker,
          });
          if (recordMessageUpdate(kept.msg, kept.role, nextMetaJson)) changed = true;
        }
      }
      for (const evt of sessionEvents) {
        if (recordEventDelete(evt)) changed = true;
      }
      const keptCount = keptRows.length + (synthetic ? 1 : 0);
      const removedMessages = Math.max(0, sessionMessages.length - keptCount);
      counts.subagentMessages += removedMessages;
      counts.messages += removedMessages;
      counts.events += sessionEvents.length;
      const oldMeta = parseObject(session.vendor_meta_json);
      const originalMessageCount =
        typeof oldMeta.originalMessageCount === "number"
          ? oldMeta.originalMessageCount
          : sessionMessages.length;
      const nextMetaJson = JSON.stringify({
        ...oldMeta,
        cleanupCollapsed: true,
        originalMessageCount,
        status: session.status ?? null,
        updatedAt: session.updated_at ?? null,
      });
      if (recordSessionUpdate(session, nextMetaJson)) changed = true;
      if (changed) ops.add("collapse_subagent_transcript");
      continue;
    }

    const toolMode: CleanupToolMode | undefined = isSubagent ? subagentTools : rules.toolCalls;
    const reasoningMode = isSubagent ? subagentReasoning : rules.reasoning ?? "keep";
    for (const msg of sessionMessages) {
      await cooperate();
      for (const part of partsByMessage.get(msg.id) ?? []) {
        await cooperate();
        if (String(part.type) === "tool") {
          const transformed = transformToolPart(part, toolMode);
          if (!transformed) continue;
          if (recordPartUpdate(part, transformed.fields)) {
            ops.add(transformed.op);
            counts.toolCalls += 1;
          }
          continue;
        }
        if (String(part.type) === "reasoning" && reasoningMode === "drop") {
          if (recordPartUpdate(part, dropReasoningPart(part))) {
            ops.add("drop_reasoning");
            counts.reasoning += 1;
          }
        }
      }
    }
    if (isSubagent && dropSubagentEvents) {
      let deleted = 0;
      for (const evt of sessionEvents) {
        if (recordEventDelete(evt)) deleted += 1;
      }
      if (deleted > 0) {
        counts.events += deleted;
        ops.add("drop_subagent_events");
      }
    }
  }

  const assetRows = all<AssetRow>(sqlite, "SELECT sha256, storage_path, size FROM assets");
  const assetBySha = new Map(assetRows.map((row) => [row.sha256.toLowerCase(), row]));
  const assetsToDelete: AssetRow[] = [];
  if (rules.assets?.gcUnreferenced !== false) {
    const isStillReferenced = (sha: string): boolean => {
      const pattern = `%${sha}%`;
      const partMatches = all<{ id: string; asset_sha256: string | null; data_json: string }>(
        sqlite,
        "SELECT id, asset_sha256, data_json FROM parts WHERE asset_sha256 = ? OR data_json LIKE ?",
        sha,
        pattern,
      );
      for (const row of partMatches) {
        if (partDeletes.has(row.id)) continue;
        const update = partUpdates.get(row.id);
        if (update) {
          if ((update.assetSha256 ?? "").toLowerCase() === sha) return true;
          if (containsSha(update.dataJson, sha)) return true;
          continue;
        }
        if ((row.asset_sha256 ?? "").toLowerCase() === sha) return true;
        if (containsSha(row.data_json, sha)) return true;
      }
      for (const update of partUpdates.values()) {
        if ((update.assetSha256 ?? "").toLowerCase() === sha) return true;
        if (containsSha(update.dataJson, sha)) return true;
      }
      for (const insert of partInserts) {
        if ((insert.assetSha256 ?? "").toLowerCase() === sha) return true;
        if (containsSha(insert.dataJson, sha)) return true;
      }
      const messageMatches = all<{ id: string; vendor_meta_json: string | null }>(
        sqlite,
        "SELECT id, vendor_meta_json FROM messages WHERE vendor_meta_json LIKE ?",
        pattern,
      );
      for (const row of messageMatches) {
        if (messageDeletes.has(row.id)) continue;
        const update = messageUpdates.get(row.id);
        if (update) {
          if (containsSha(update.vendorMetaJson, sha)) return true;
          continue;
        }
        if (containsSha(row.vendor_meta_json, sha)) return true;
      }
      for (const update of messageUpdates.values()) {
        if (containsSha(update.vendorMetaJson, sha)) return true;
      }
      for (const insert of messageInserts) {
        if (containsSha(insert.vendorMetaJson, sha)) return true;
      }
      const eventMatches = all<{ id: string; data_json: string; vendor_meta_json: string | null }>(
        sqlite,
        "SELECT id, data_json, vendor_meta_json FROM events WHERE data_json LIKE ? OR vendor_meta_json LIKE ?",
        pattern,
        pattern,
      );
      for (const row of eventMatches) {
        if (eventDeletes.has(row.id)) continue;
        if (containsSha(row.data_json, sha)) return true;
        if (containsSha(row.vendor_meta_json, sha)) return true;
      }
      const sessionMatches = all<{ id: string; vendor_meta_json: string | null }>(
        sqlite,
        "SELECT id, vendor_meta_json FROM sessions WHERE vendor_meta_json LIKE ?",
        pattern,
      );
      for (const row of sessionMatches) {
        if (sessionDeletes.has(row.id)) continue;
        const update = sessionUpdates.get(row.id);
        if (update !== undefined) {
          if (containsSha(update, sha)) return true;
          continue;
        }
        if (containsSha(row.vendor_meta_json, sha)) return true;
      }
      for (const update of sessionUpdates.values()) {
        if (containsSha(update, sha)) return true;
      }
      return false;
    };
    for (const sha of candidateRefs) {
      await cooperate();
      const asset = assetBySha.get(sha);
      if (!asset) continue;
      if (isStillReferenced(sha)) continue;
      assetsToDelete.push(asset);
    }
    if (assetsToDelete.length) {
      ops.add("gc_unreferenced_assets");
      counts.assets += assetsToDelete.length;
      for (const asset of assetsToDelete) bytesDelta -= Number(asset.size ?? 0);
    }
  }

  const after: LibraryCleanupStats = {
    sessions: before.sessions - sessionDeletes.size,
    messages: before.messages - messageDeletes.size + messageInserts.length,
    events: before.events - eventDeletes.size,
    assets: before.assets - assetsToDelete.length,
    bytes: Math.max(0, before.bytes + bytesDelta),
  };

  const hasMutations =
    partDeletes.size > 0 ||
    partUpdates.size > 0 ||
    partInserts.length > 0 ||
    messageDeletes.size > 0 ||
    messageUpdates.size > 0 ||
    messageInserts.length > 0 ||
    eventDeletes.size > 0 ||
    sessionDeletes.size > 0 ||
    sessionUpdates.size > 0 ||
    assetsToDelete.length > 0;

  const appliedAt = new Date().toISOString();
  let sourceHash = `library:${now}`;
  if (request.packId) {
    const packRow = sqlite
      .query("SELECT hash FROM packs WHERE id = ?")
      .get(request.packId) as { hash?: string } | null;
    if (packRow?.hash) sourceHash = packRow.hash;
  }
  const operations = Array.from(ops).sort();
  const summary: CleanupTransformSummary = {
    presetId: request.presetId ?? "custom",
    ...(request.presetName ? { presetName: request.presetName } : {}),
    presetVersion: request.presetVersion ?? 1,
    appliedAt,
    operations,
    counts: { ...counts },
    beforeBytes: before.bytes,
    afterBytes: after.bytes,
    removedBytes: Math.max(0, before.bytes - after.bytes),
    sourceSnapshotHash: sourceHash,
  };
  const preview: LibraryCleanupPreview = {
    before,
    after,
    removed: { ...counts },
    operations,
  };

  if (apply && hasMutations) {
    const assetPathsToUnlink: string[] = [];
    for (const asset of assetsToDelete) {
      if (!asset.storage_path) continue;
      const base = resolve(options.assetsDir);
      const resolved = resolve(asset.storage_path);
      if (resolved.startsWith(`${base}${sep}`)) assetPathsToUnlink.push(resolved);
    }
    const runBatched = async <T>(items: T[], applyItem: (item: T) => void) => {
      const BATCH = 200;
      for (let i = 0; i < items.length; i += BATCH) {
        hooks?.throwIfCanceled?.();
        const chunk = items.slice(i, i + BATCH);
        sqlite.transaction(() => {
          for (const item of chunk) applyItem(item);
        })();
        await hooks?.onProgress?.({
          progress: Math.min(i + BATCH, items.length),
          total: items.length,
          message: "Applying cleanup changes",
        });
        await yieldToEventLoop();
      }
    };
    await runBatched(Array.from(partDeletes.values()), (row) => {
      run(sqlite, "DELETE FROM parts WHERE id = ?", row.id);
    });
    await runBatched(Array.from(partUpdates.entries()), ([id, next]) => {
      run(
        sqlite,
        "UPDATE parts SET type = ?, text_content = ?, tool_call_id = ?, tool_name = ?, asset_sha256 = ?, data_json = ? WHERE id = ?",
        next.type,
        next.textContent,
        next.toolCallId,
        next.toolName,
        next.assetSha256,
        next.dataJson,
        id,
      );
    });
    await runBatched(Array.from(messageDeletes.values()), (row) => {
      run(sqlite, "DELETE FROM messages WHERE id = ?", row.id);
    });
    await runBatched(Array.from(messageUpdates.entries()), ([id, next]) => {
      run(
        sqlite,
        "UPDATE messages SET role = ?, vendor_meta_json = ? WHERE id = ?",
        next.role,
        next.vendorMetaJson,
        id,
      );
    });
    await runBatched(Array.from(eventDeletes.values()), (row) => {
      run(sqlite, "DELETE FROM events WHERE id = ?", row.id);
    });
    await runBatched(Array.from(sessionDeletes.values()), (row) => {
      run(sqlite, "DELETE FROM sessions WHERE id = ?", row.id);
    });
    await runBatched(messageInserts, (row) => {
      run(
        sqlite,
        `INSERT INTO messages
           (id, pack_id, session_id, parent_id, ordinal, role, kind, model_id, provider_id, agent, usage_json, created_at, updated_at, vendor_meta_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        row.id,
        row.packId,
        row.sessionId,
        row.parentId,
        row.ordinal,
        row.role,
        row.kind,
        row.modelId,
        row.providerId,
        row.agent,
        row.usageJson,
        row.createdAt,
        row.updatedAt,
        row.vendorMetaJson,
      );
    });
    await runBatched(partInserts, (row) => {
      run(
        sqlite,
        `INSERT INTO parts
           (id, pack_id, message_id, session_id, ordinal, type, text_content, tool_call_id, tool_name, asset_sha256, data_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        row.id,
        row.packId,
        row.messageId,
        row.sessionId,
        row.ordinal,
        row.type,
        row.textContent,
        row.toolCallId,
        row.toolName,
        row.assetSha256,
        row.dataJson,
      );
    });
    await runBatched(Array.from(sessionUpdates.entries()), ([id, vendorMetaJson]) => {
      run(sqlite, "UPDATE sessions SET vendor_meta_json = ? WHERE id = ?", vendorMetaJson, id);
    });
    await runBatched(assetsToDelete, (asset) => {
      run(sqlite, "DELETE FROM assets WHERE sha256 = ?", asset.sha256);
    });
    for (const path of assetPathsToUnlink) {
      if (!existsSync(path)) continue;
      try {
        unlinkSync(path);
      } catch {
        // ignore unlink failure
      }
    }
  }

  const result: LibraryCleanupResult = {
    preview,
    summary,
    previewOnly: !apply,
  };
  return {
    result,
    affectedPackIds: Array.from(touchedPackIds),
    sourceHash,
    scope: {
      ...(request.packId ? { packId: request.packId } : {}),
      ...(topSessionIds.length ? { sessionIds: topSessionIds } : {}),
      ...(topProjectIds.length ? { projectIds: topProjectIds } : {}),
      rules: rules as JsonObject,
    },
    changed: hasMutations,
  };
}
