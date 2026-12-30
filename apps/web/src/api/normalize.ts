import { transcriptApi } from "../transcript/renderer";
import { isPlaceholderTitle, titleFromText } from "../utils/format";
import type {
  Json,
  NormalizedEvent,
  NormalizedMessage,
  Project,
  ProjectSession,
  SessionDetail,
  SourceRegistration,
} from "../types";

const { parseTimestamp, toDisplayString, pathTail, formatDate, shortDate, timeAgo } = transcriptApi;

function firstArray(candidates: unknown[]): unknown[] {
  for (const candidate of candidates) {
    if (Array.isArray(candidate)) return candidate;
  }
  return [];
}

export function extractProjects(payload: any): unknown[] {
  return firstArray([
    payload,
    payload?.projects,
    payload?.items,
    payload?.results,
    payload?.data,
    payload?.data?.projects,
    payload?.data?.items,
    payload?.data?.results,
  ]);
}

export function extractSessions(payload: any): unknown[] {
  return firstArray([
    payload,
    payload?.sessions,
    payload?.items,
    payload?.results,
    payload?.data,
    payload?.data?.sessions,
    payload?.data?.items,
    payload?.data?.results,
  ]);
}

function extractMessages(payload: any): unknown[] {
  return firstArray([
    payload?.messages,
    payload?.session?.messages,
    payload?.data?.messages,
    payload?.data?.session?.messages,
    payload,
  ]);
}

function extractEvents(payload: any): unknown[] {
  return firstArray([payload?.events, payload?.data?.events, payload?.session?.events]);
}

function extractSubagents(payload: any): unknown[] {
  return firstArray([payload?.subagents, payload?.data?.subagents, payload?.session?.subagents]);
}

function extractBranches(payload: any): Json[] {
  const list = firstArray([payload?.branches, payload?.data?.branches, payload?.session?.branches]);
  return list.filter((v): v is Json => Boolean(v) && typeof v === "object") as Json[];
}

function normalizeOrdinal(value: unknown): number | undefined {
  const num = Number(value);
  return Number.isFinite(num) ? num : undefined;
}

function normalizeByteSize(value: unknown): number | undefined {
  if (value === null || value === undefined || value === "") return undefined;
  const num = Number(value);
  return Number.isFinite(num) && num >= 0 ? num : undefined;
}

export function normalizeProject(item: any, index: number): Project {
  const worktree = item?.worktree_path ?? item?.worktreePath ?? item?.worktree ?? item?.path ?? "";
  const id = String(
    item?.id ?? item?.project_id ?? item?.projectId ?? item?.uuid ?? worktree ?? `project-${index}`,
  );
  const parentIdRaw = item?.parent_id ?? item?.parentId ?? null;
  return {
    raw: item ?? {},
    id,
    name: item?.name ?? item?.project_name ?? item?.projectName ?? item?.title ?? pathTail(worktree) ?? "Unknown",
    worktree,
    parentId:
      parentIdRaw === null || parentIdRaw === undefined || parentIdRaw === ""
        ? null
        : String(parentIdRaw),
    adapter: item?.adapter ?? null,
    iconColor: item?.icon_color ?? item?.iconColor ?? null,
    updatedAt: parseTimestamp(
      item?.time_updated ?? item?.updated_at ?? item?.updatedAt ?? item?.last_updated,
    ),
    byteSize: normalizeByteSize(item?.byteSize ?? item?.byte_size),
  };
}

export function normalizeSession(item: any, index: number, projects: Project[]): ProjectSession {
  const id = String(
    item?.id ?? item?.session_id ?? item?.sessionId ?? item?.uuid ?? `session-${index}`,
  );
  const summaryValue =
    item?.summary ??
    item?.summary_text ??
    item?.summaryText ??
    item?.has_summary ??
    item?.hasSummary;
  const projectId = item?.project_id ?? item?.projectId ?? null;
  const project = projects.find((entry) => entry.id === String(projectId));
  const projectWorktree =
    item?.project_worktree ?? item?.projectWorktree ?? project?.worktree ?? null;
  const rawTitle = item?.title ?? item?.name ?? item?.session_title ?? item?.sessionTitle ?? "Untitled";
  const fallbackTitle = titleFromText(item?.summary ?? item?.summary_text ?? item?.summaryText);
  const importIdRaw = item?.import_id ?? item?.importId ?? null;
  const parentIdRaw = item?.parent_id ?? item?.parentId ?? null;
  return {
    raw: item ?? {},
    id,
    projectId: projectId === null || projectId === undefined ? null : String(projectId),
    parentId:
      parentIdRaw === null || parentIdRaw === undefined || parentIdRaw === ""
        ? null
        : String(parentIdRaw),
    projectName: item?.project_name ?? item?.projectName ?? project?.name ?? null,
    projectWorktree,
    title: isPlaceholderTitle(rawTitle) ? fallbackTitle ?? "Untitled" : String(rawTitle),
    updatedAt: parseTimestamp(
      item?.time_updated ??
        item?.updated_at ??
        item?.updatedAt ??
        item?.time_created ??
        item?.created_at,
    ),
    hasSummary: Boolean(summaryValue),
    starred: Boolean(item?.starred),
    pinned: Boolean(item?.pinned),
    tags: Array.isArray(item?.tags) ? item.tags.filter((tag: unknown): tag is string => typeof tag === "string") : [],
    lifecycle: item?.lifecycle ?? null,
    hidden: Boolean(item?.hidden),
    trashed: Boolean(item?.trashed),
    importId: importIdRaw === null || importIdRaw === undefined || importIdRaw === "" ? null : String(importIdRaw),
    byteSize: normalizeByteSize(item?.byteSize ?? item?.byte_size),
  };
}

function extractTokenCount(item: any): number | null {
  const direct = item?.token_count ?? item?.tokenCount ?? item?.total_tokens ?? item?.totalTokens;
  if (typeof direct === "number" && Number.isFinite(direct)) return direct;
  const tokensObj = item?.tokens;
  if (tokensObj && typeof tokensObj === "object") {
    const total = tokensObj.total ?? tokensObj.total_tokens ?? tokensObj.totalTokens;
    if (typeof total === "number" && Number.isFinite(total)) return total;
    const input = Number(tokensObj.input ?? tokensObj.input_tokens ?? tokensObj.prompt_tokens ?? NaN);
    const output = Number(
      tokensObj.output ?? tokensObj.output_tokens ?? tokensObj.completion_tokens ?? NaN,
    );
    if (Number.isFinite(input) || Number.isFinite(output)) {
      return (Number.isFinite(input) ? input : 0) + (Number.isFinite(output) ? output : 0);
    }
  }
  const inputTokens = Number(item?.input_tokens ?? item?.prompt_tokens ?? NaN);
  const outputTokens = Number(item?.output_tokens ?? item?.completion_tokens ?? NaN);
  if (!Number.isFinite(inputTokens) && !Number.isFinite(outputTokens)) return null;
  return (Number.isFinite(inputTokens) ? inputTokens : 0) + (Number.isFinite(outputTokens) ? outputTokens : 0);
}

function normalizeMessageParts(item: any): Record<string, unknown>[] {
  const parts = item?.parts ?? item?.content ?? item?.blocks ?? item?.message;
  if (Array.isArray(parts)) {
    return parts.map((part: unknown) => {
      if (typeof part === "string") return { type: "text", text: part };
      if (part && typeof part === "object") return part as Record<string, unknown>;
      return { type: "text", text: String(part ?? "") };
    });
  }
  if (typeof parts === "string") return [{ type: "text", text: parts }];
  if (item?.text) return [{ type: "text", text: item.text }];
  if (item?.content && typeof item.content === "object") {
    return [{ type: "text", text: toDisplayString(item.content) }];
  }
  return [];
}

export function normalizeMessage(item: any, index: number): NormalizedMessage {
  if (item?._type === "subagent" || item?.kind === "subagent") {
    const id = String(item?.id ?? item?.session_id ?? item?.sessionId ?? `subagent-${index}`);
    const timeCreated = parseTimestamp(item?.time_created ?? item?.created_at ?? item?.createdAt);
    const timeUpdated = parseTimestamp(item?.time_updated ?? item?.updated_at ?? item?.updatedAt);
    return {
      raw: item,
      _type: "subagent",
      id,
      ordinal: normalizeOrdinal(item?.ordinal),
      title: item?.title ?? item?.name ?? "Subagent",
      summary: item?.summary ?? null,
      timestamp: timeCreated ?? timeUpdated,
      role: null,
      model: null,
      cost: null,
      tokens: null,
      parts: [],
    };
  }
  const role = String(item?.role ?? item?.author ?? "unknown").toLowerCase();
  return {
    raw: item ?? {},
    _type: "message",
    id: String(item?.id ?? item?.message_id ?? item?.messageId ?? `message-${index}`),
    ordinal: normalizeOrdinal(item?.ordinal),
    role,
    model:
      item?.model ??
      item?.modelId ??
      item?.modelID ??
      item?.model_name ??
      item?.modelName ??
      item?.metadata?.model ??
      null,
    timestamp: parseTimestamp(
      item?.time_created ??
        item?.created_at ??
        item?.createdAt ??
        item?.time_updated ??
        item?.updated_at,
    ),
    cost: item?.cost_usd ?? item?.cost ?? item?.metadata?.cost_usd ?? item?.metadata?.cost ?? null,
    tokens: extractTokenCount(item),
    parts: normalizeMessageParts(item),
  };
}

function normalizeEvents(rawEvents: unknown): NormalizedEvent[] {
  const list = Array.isArray(rawEvents) ? rawEvents : [];
  const normalized: (NormalizedEvent | null)[] = list.map((event, index) => {
    if (!event || typeof event !== "object") return null;
    const record = event as Json;
    const ts = parseTimestamp(
      record.time_created ?? record.createdAt ?? record.created_at ?? record.timestamp,
    );
    return {
      ...record,
      _type: "event",
      id: String(record.id ?? `event-${index}`),
      ordinal: normalizeOrdinal(record.ordinal),
      time_created: ts ?? (record.time_created as number | null | undefined) ?? null,
      timestamp: ts ?? null,
    };
  });
  return normalized.filter((entry): entry is NormalizedEvent => entry !== null);
}

function appendSubagentRefs(messages: NormalizedMessage[], subagents: unknown[]): NormalizedMessage[] {
  const list = Array.isArray(subagents) ? subagents : [];
  if (!list.length) return messages;
  const existing = new Set(
    messages.filter((item) => item?._type === "subagent").map((item) => String(item.id)),
  );
  const combined = [...messages];
  let ordinal = combined.length;
  for (const raw of list) {
    const subagent = raw as any;
    const id = String(subagent?.id ?? subagent?.session_id ?? subagent?.sessionId ?? "");
    if (!id || existing.has(id)) continue;
    existing.add(id);
    combined.push({
      raw: subagent,
      _type: "subagent",
      id,
      ordinal: ordinal++,
      title: subagent?.title ?? subagent?.name ?? "Subagent",
      summary: subagent?.summary ?? null,
      role: null,
      model: null,
      timestamp: parseTimestamp(subagent?.time_created ?? subagent?.created_at ?? subagent?.createdAt),
      cost: null,
      tokens: null,
      parts: [],
    });
  }
  return combined;
}

export function normalizeSessionDetail(payload: any): SessionDetail {
  const session = payload?.session ?? payload?.data?.session ?? {};
  const messages = extractMessages(payload).map((item, index) => normalizeMessage(item, index));
  const events = normalizeEvents(extractEvents(payload));
  const withSubagents = appendSubagentRefs(messages, extractSubagents(payload));
  if (Array.isArray(session?.subagents)) {
    const merged = appendSubagentRefs(withSubagents, session.subagents);
    withSubagents.splice(0, withSubagents.length, ...merged);
  }
  return {
    payload,
    session,
    title: String(session?.title ?? session?.name ?? "Session"),
    updatedAt: parseTimestamp(
      session?.time_updated ?? session?.updated_at ?? session?.updatedAt ?? session?.time_created,
    ),
    messages: withSubagents,
    events,
    branches: extractBranches(payload),
  };
}

export function extractTotal(payload: any): number | null {
  const raw = payload?.total ?? payload?.count ?? payload?.pagination?.total ?? payload?.meta?.total;
  const num = Number(raw);
  return Number.isFinite(num) ? num : null;
}

export function extractHasMore(
  payload: any,
  loadedCount: number,
  pageSize: number,
  receivedCount: number,
  totalCount: number | null,
): boolean {
  const explicit =
    payload?.has_more ??
    payload?.hasMore ??
    payload?.pagination?.has_more ??
    payload?.pagination?.hasMore ??
    payload?.meta?.has_more ??
    payload?.meta?.hasMore;
  if (typeof explicit === "boolean") return explicit;
  if (totalCount !== null) return loadedCount < totalCount;
  return receivedCount === pageSize;
}

export function normalizeSources(payload: any, configSources?: SourceRegistration[]): {
  sources: SourceRegistration[];
  activeSourceId: string | null;
} {
  const raw = Array.isArray(payload?.sources)
    ? payload.sources
    : Array.isArray(payload)
      ? payload
      : Array.isArray(configSources)
        ? configSources
        : [];
  const sources: SourceRegistration[] = raw
    .filter((item: unknown): item is Json => Boolean(item) && typeof item === "object")
    .map((item: Json) => ({
      ...(item as unknown as SourceRegistration),
      id: String(item.id ?? ""),
      capabilities:
        item.capabilities && typeof item.capabilities === "object"
          ? (item.capabilities as Record<string, unknown>)
          : {},
    }));
  const activeSourceId =
    typeof payload?.activeSourceId === "string"
      ? payload.activeSourceId
      : typeof payload?.activeSourceId === "number"
        ? String(payload.activeSourceId)
        : null;
  return { sources, activeSourceId };
}

export { formatDate, shortDate, timeAgo };
