import { useCallback, useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  addSavedListItem,
  createSavedList,
  createSmartList,
  deleteSavedList,
  deleteSmartList,
  fetchJson,
  getConfig,
  getProjects,
  getSavedList,
  getSavedLists,
  getSessionDetail,
  getSessionMetadata,
  getSmartLists,
  getSources,
  patchSessionMetadata,
  purgeSession,
  removeSavedListItem,
  restoreSession,
  scopedUrl,
  trashSession,
  updateSavedList,
  updateSmartList,
} from '../api/client';
import { searchLibrary } from '../api/library';
import { ARCHIVE_LIST_ID } from '@archive-chat/shared/archive';
import type { SavedListItemKind } from '@archive-chat/shared/archive';
import { SEARCH_DEBOUNCE_MS, useDebouncedValue } from '../utils/debounce';
import {
  extractHasMore,
  extractSessions,
  extractTotal,
  normalizeSession,
} from '../api/normalize';
import type {
  SavedListRecord,
  SmartListRecord,
  ConfigResponse,
  NormalizedMessage,
  Project,
  ProjectSession,
  SessionDetail,
  SessionMetadata,
  SourceRegistration,
} from '../types';
import type {
  Chat,
  ChatTier,
  Message,
  OmittedPartCounts,
  Part,
  PartClass,
  ParsedFilterToken,
  SavedList,
  SearchRole,
  SearchScope,
  SmartList,
  SourcePlatform,
  TagMatchMode,
} from '../types/vault';
import type { LibrarySearchRequest, LibrarySearchHit } from '../types/library';

const ACTIVE_SOURCE_KEY = '__active__';
const SESSION_PAGE_LIMIT = 200;

export interface ChatRef {
  sourceId: string | null;
  sessionId: string;
}

export function encodeChatId(sourceId: string | null, sessionId: string): string {
  return `${sourceId ?? ACTIVE_SOURCE_KEY}::${sessionId}`;
}

export function decodeChatId(chatId: string): ChatRef {
  const index = chatId.indexOf('::');
  if (index === -1) return { sourceId: null, sessionId: chatId };
  const prefix = chatId.slice(0, index);
  const sessionId = chatId.slice(index + 2);
  return {
    sourceId: prefix === ACTIVE_SOURCE_KEY ? null : prefix,
    sessionId,
  };
}

export const vaultKeys = {
  config: ['vault', 'config'] as const,
  sources: ['vault', 'sources'] as const,
  projects: (sourceId: string | null) => ['vault', 'projects', sourceId] as const,
  sessions: (sourceId: string | null) => ['vault', 'sessions', sourceId] as const,
  metadataMap: (sourceId: string | null) => ['vault', 'metadata-map', sourceId] as const,
  metadata: (sourceId: string | null, sessionId: string) =>
    ['vault', 'metadata', sourceId, sessionId] as const,
  detail: (sourceId: string | null, sessionId: string) =>
    ['vault', 'detail', sourceId, sessionId] as const,
  search: (sourceId: string | null, query: string, scope: string) =>
    ['vault', 'search', sourceId, query, scope] as const,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function parseMs(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  const numeric = Number(value);
  if (Number.isFinite(numeric) && numeric > 0) return numeric;
  const parsed = Date.parse(String(value));
  return Number.isNaN(parsed) ? null : parsed;
}

function toIso(ms: number | null, fallbackMs?: number | null): string {
  const value = ms ?? fallbackMs ?? Date.now();
  return new Date(value).toISOString();
}

function contentToString(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value)) {
    const chunks = value
      .map((item) => {
        if (isRecord(item) && typeof item.text === 'string') return item.text;
        return contentToString(item);
      })
      .filter((chunk) => chunk.length > 0);
    if (chunks.length > 0) return chunks.join('\n');
  }
  if (isRecord(value)) {
    if (typeof value.text === 'string') return value.text;
    if (typeof value.content === 'string') return value.content;
    if (typeof value.summary === 'string') return value.summary;
    try {
      return JSON.stringify(value, null, 2);
    } catch {
      return String(value);
    }
  }
  return String(value);
}

function jsonText(value: unknown): string {
  if (value === undefined || value === null) return '';
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

const ASCII_PATTERN = /[\u2500-\u257F]|^\s*\+[-+]+\+\s*$/m;

function byteLength(text: string): number {
  if (!text) return 0;
  try {
    return new TextEncoder().encode(text).length;
  } catch {
    return text.length;
  }
}

function makePart(
  id: string,
  partClass: PartClass,
  content: string,
  extras: Partial<Part> = {},
): Part {
  const bytes = byteLength(content);
  const trimmed = content.trim();
  return {
    part_id: id,
    class: partClass,
    state: 'live',
    raw_bytes: bytes,
    compressed_bytes: bytes,
    content,
    has_ascii: partClass === 'text' && ASCII_PATTERN.test(trimmed),
    ...extras,
  };
}

function mapRawPartToDesignParts(
  raw: Record<string, unknown>,
  messageId: string,
  index: number,
): Part[] {
  const rawId = String(raw.id ?? raw.part_id ?? raw.partId ?? `${messageId}:part-${index}`);
  const type = String(raw.type ?? raw.part_type ?? 'text').toLowerCase();
  const state = isRecord(raw.state) ? raw.state : null;

  if (type === 'reasoning' || type === 'thinking') {
    const text = contentToString(raw.text ?? raw.content ?? raw.reasoning ?? state?.text);
    return text ? [makePart(rawId, 'thinking', text, { tool_name: undefined })] : [];
  }

  if (type === 'tool' || type === 'tool_call' || type === 'tool_use' || type === 'tool-output') {
    const toolName = String(
      raw.name ?? raw.tool ?? raw.tool_name ?? state?.title ?? raw.title ?? 'tool',
    );
    const input =
      raw.input ?? raw.args ?? raw.arguments ?? state?.input ?? raw.parameters ?? undefined;
    const outputCandidate =
      raw.output ?? state?.output ?? raw.result ?? raw.content ?? state?.content;
    const errorCandidate = raw.error ?? state?.error;
    const output =
      outputCandidate !== undefined && outputCandidate !== null && outputCandidate !== ''
        ? contentToString(outputCandidate)
        : errorCandidate !== undefined && errorCandidate !== null && errorCandidate !== ''
          ? contentToString(errorCandidate)
          : undefined;

    const parts: Part[] = [];
    const callContent = input !== undefined ? jsonText(input) : '';
    if (callContent || output !== undefined) {
      parts.push(
        makePart(`${rawId}:call`, 'tool_call', callContent, {
          tool_name: toolName,
          has_ascii: false,
        }),
      );
    }
    if (output !== undefined) {
      parts.push(
        makePart(`${rawId}:output`, 'tool_output', output, {
          tool_name: toolName,
          has_ascii: false,
        }),
      );
    }
    return parts;
  }

  if (
    type === 'file' ||
    type === 'attachment' ||
    type === 'image' ||
    type === 'media' ||
    type === 'asset'
  ) {
    const name = String(
      raw.filename ?? raw.name ?? raw.title ?? raw.mime ?? raw.mimeType ?? 'attachment',
    );
    const url = typeof raw.url === 'string' ? raw.url : '';
    let content = '';
    if (typeof raw.text === 'string' && raw.text) content = raw.text;
    else if (url && !url.startsWith('data:')) content = url;
    else content = name;
    return [
      makePart(rawId, 'attachment', content, {
        attachment_name: name,
        has_ascii: false,
      }),
    ];
  }

  const text = contentToString(
    raw.text ??
      raw.content ??
      raw.summary ??
      raw.value ??
      (type === 'compaction' ? raw.summary : undefined),
  );
  return text ? [makePart(rawId, 'text', text)] : [];
}

function emptyOmittedCounts(): OmittedPartCounts {
  return { thinking: 0, toolCalls: 0 };
}

function readOmittedCounts(raw: Record<string, unknown>): OmittedPartCounts {
  const omitted = emptyOmittedCounts();
  const vendorMeta = isRecord(raw.vendorMeta) ? raw.vendorMeta : null;
  const metaRecord =
    vendorMeta && isRecord(vendorMeta.cleanupOmitted)
      ? vendorMeta.cleanupOmitted
      : isRecord(raw.cleanupOmitted)
        ? raw.cleanupOmitted
        : null;
  if (!metaRecord) return omitted;
  const thinking = Number(metaRecord.reasoning ?? metaRecord.thinking ?? 0);
  const toolCalls = Number(metaRecord.toolCalls ?? metaRecord.tools ?? 0);
  if (Number.isFinite(thinking) && thinking > 0) omitted.thinking = thinking;
  if (Number.isFinite(toolCalls) && toolCalls > 0) omitted.toolCalls = toolCalls;
  return omitted;
}

function omittedPlaceholderKind(
  part: Record<string, unknown>,
): keyof OmittedPartCounts | null {
  const type = String(part.type ?? 'text').toLowerCase();
  const vendorMeta = isRecord(part.vendorMeta) ? part.vendorMeta : null;
  const cleanup = typeof vendorMeta?.cleanup === 'string' ? vendorMeta.cleanup : '';
  if (cleanup === 'drop_reasoning') return 'thinking';
  if (cleanup === 'drop_tool_call') return 'toolCalls';
  if (type !== 'text') return null;
  const text = typeof part.text === 'string' ? part.text.trim() : '';
  if (text === '[reasoning omitted]') return 'thinking';
  if (/^\[tool call dropped: .*\]$/.test(text)) return 'toolCalls';
  return null;
}

function mapMessageParts(message: NormalizedMessage): {
  parts: Part[];
  omitted?: OmittedPartCounts;
} {
  const parts: Part[] = [];
  const omitted = readOmittedCounts(message.raw ?? {});
  message.parts.forEach((part, index) => {
    if (!isRecord(part)) {
      const text = contentToString(part);
      if (text) parts.push(makePart(`${message.id}:text-${index}`, 'text', text));
      return;
    }
    const placeholder = omittedPlaceholderKind(part);
    if (placeholder) {
      omitted[placeholder] += 1;
      return;
    }
    parts.push(...mapRawPartToDesignParts(part, message.id, index));
  });
  if (parts.length === 0 && message._type === 'message') {
    const raw = message.raw ?? {};
    const fallback = contentToString(raw.text ?? raw.content ?? raw.summary);
    if (fallback) parts.push(makePart(`${message.id}:text`, 'text', fallback));
  }
  const hasOmitted = omitted.thinking > 0 || omitted.toolCalls > 0;
  return { parts, ...(hasOmitted ? { omitted } : {}) };
}

function hasOmittedParts(message: Message): boolean {
  return Boolean(
    message.omitted && (message.omitted.thinking > 0 || message.omitted.toolCalls > 0),
  );
}

function isActivityOnlyMessage(message: Message): boolean {
  if (message.role !== 'assistant' || message.system || message.subagent) return false;
  if (message.parts.length === 0) return hasOmittedParts(message);
  return message.parts.every((part) => part.class !== 'text');
}

function mergeActivityRun(run: Message[]): Message {
  if (run.length === 1) return run[0];
  const parts: Part[] = [];
  const partMessageIds: Record<string, string> = {};
  for (const message of run) {
    for (const part of message.parts) {
      parts.push(part);
      partMessageIds[part.part_id] = message.message_id;
    }
  }
  return {
    message_id: run[0].message_id,
    role: 'assistant',
    timestamp: run[0].timestamp,
    parts,
    source_message_ids: run.map((message) => message.message_id),
    part_message_ids: partMessageIds,
    ...(run.some((message) => hasOmittedParts(message))
      ? {
          omitted: run.reduce<OmittedPartCounts>(
            (acc, message) => ({
              thinking: acc.thinking + (message.omitted?.thinking ?? 0),
              toolCalls: acc.toolCalls + (message.omitted?.toolCalls ?? 0),
            }),
            emptyOmittedCounts(),
          ),
        }
      : {}),
  };
}

/**
 * OpenCode stores each assistant step (thinking, tool call, tool output) as its
 * own message. Consecutive activity-only steps belong to the same turn, so
 * collapse them into one row and keep a final text-bearing step attached to the
 * end (its activity stays before its visible text).
 */
export function groupConsecutiveActivityMessages(messages: Message[]): Message[] {
  const grouped: Message[] = [];
  let index = 0;
  while (index < messages.length) {
    const current = messages[index];
    if (!isActivityOnlyMessage(current)) {
      grouped.push(current);
      index += 1;
      continue;
    }
    const run: Message[] = [current];
    let nextIndex = index + 1;
    while (nextIndex < messages.length) {
      const next = messages[nextIndex];
      if (
        !next ||
        next.role !== 'assistant' ||
        next.system ||
        next.subagent ||
        (next.parts.length === 0 && !hasOmittedParts(next))
      ) {
        break;
      }
      run.push(next);
      nextIndex += 1;
      if (next.parts.some((part) => part.class === 'text')) break;
    }
    grouped.push(mergeActivityRun(run));
    index = nextIndex;
  }
  return grouped;
}

export function mapSessionDetailToMessages(detail: SessionDetail | undefined | null): {
  messages: Chat['messages'];
  hasAscii: boolean;
  asciiRatio: number;
  sizeBytes: number;
} {
  if (!detail) return { messages: [], hasAscii: false, asciiRatio: 0, sizeBytes: 0 };
  const fallbackTime = detail.updatedAt ?? Date.now();
  const messages: Chat['messages'] = [];
  let totalBytes = 0;
  let asciiBytes = 0;
  let hasAscii = false;
  let sizeBytes = 0;

  for (const item of detail.messages) {
    if (item._type === 'subagent') {
      const title = item.title ?? 'Subagent';
      const content = `Subagent session: ${title}`;
      const part = makePart(`${item.id}:subagent`, 'text', content, { has_ascii: false });
      totalBytes += part.raw_bytes;
      sizeBytes += part.raw_bytes;
      const summary =
        typeof item.summary === 'string'
          ? item.summary
          : item.summary && typeof item.summary === 'object'
            ? JSON.stringify(item.summary)
            : undefined;
      messages.push({
        message_id: `subagent:${item.id}`,
        role: 'assistant',
        subagent: true,
        subagent_session_id: item.id,
        subagent_title: title,
        ...(summary ? { subagent_summary: summary } : {}),
        timestamp: toIso(item.timestamp ?? detail.updatedAt, fallbackTime),
        parts: [part],
      });
      continue;
    }
    const rawRole = String(item.role ?? '').toLowerCase();
    const isSystem = rawRole === 'system' || rawRole === 'developer';
    const role = rawRole === 'user' ? 'user' : 'assistant';
    const mapped = mapMessageParts(item);
    const parts = mapped.parts;
    if (parts.length === 0 && !mapped.omitted) continue;
    for (const part of parts) {
      sizeBytes += part.raw_bytes;
      if (part.class === 'text' || part.class === 'thinking') {
        totalBytes += part.raw_bytes;
        if (part.has_ascii) {
          hasAscii = true;
          asciiBytes += part.raw_bytes;
        }
      }
    }
    messages.push({
      message_id: item.id,
      role,
      ...(isSystem ? { system: true } : {}),
      timestamp: toIso(item.timestamp ?? detail.updatedAt, fallbackTime),
      parts,
      ...(mapped.omitted ? { omitted: mapped.omitted } : {}),
    });
  }

  return {
    messages: groupConsecutiveActivityMessages(messages),
    hasAscii,
    asciiRatio: totalBytes > 0 ? Math.round((asciiBytes / totalBytes) * 100) / 100 : 0,
    sizeBytes,
  };
}

export function platformForSource(
  source: SourceRegistration | null | undefined,
  session?: ProjectSession | null,
): SourcePlatform {
  const raw = session?.raw ?? {};
  const provenance = isRecord(raw.provenance) ? raw.provenance : {};
  const logical = typeof raw.logicalId === 'string' ? raw.logicalId : '';
  const candidates = [
    provenance.vendor,
    provenance.adapter,
    provenance.sourceVendor,
    raw.vendor,
    raw.adapter,
    raw.vendorName,
    logical.split(':')[0],
    source?.vendor,
    source?.kind,
    source?.id,
  ]
    .filter((value): value is string => typeof value === 'string' && value.length > 0)
    .map((value) => value.toLowerCase());

  for (const candidate of candidates) {
    if (candidate.includes('opencode')) return 'opencode';
    if (/^pi($|[-_: ])/.test(candidate)) return 'pi';
    if (candidate.includes('jcode') || candidate.includes('j-code')) return 'jcode';
    if (candidate.includes('antigravity') || candidate === 'agy') return 'antigravity';
    if (candidate.includes('gemini')) return 'gemini';
    if (
      candidate.includes('claude-code') ||
      candidate.includes('claude_code') ||
      candidate.includes('claudecode')
    ) {
      return 'claude_code';
    }
    if (candidate.includes('codex')) return 'codex';
    if (candidate.includes('claude')) return 'claude';
    if (candidate.includes('chatgpt') || candidate.includes('openai')) return 'chatgpt';
  }
  return 'opencode';
}

function pathBase(path: string | null | undefined): string | null {
  const clean = String(path ?? '').trim();
  if (!clean) return null;
  const parts = clean.split(/[\\/]/).filter(Boolean);
  return parts.length ? parts[parts.length - 1] : null;
}

function filesTouchedFromRaw(raw: Record<string, unknown>): string[] | undefined {
  const direct = raw.files_touched ?? raw.filesTouched ?? raw.files;
  if (Array.isArray(direct)) {
    const list = direct.filter((item): item is string => typeof item === 'string');
    if (list.length) return list;
  }
  const summary = raw.summary_files;
  return undefined;
}

export function sessionToChat(
  sourceId: string | null,
  source: SourceRegistration | null | undefined,
  session: ProjectSession,
  meta: SessionMetadata | null | undefined,
  projects: Project[],
): Chat {
  const raw = session.raw ?? {};
  const project =
    (session.projectId && projects.find((item) => item.id === session.projectId)) || null;
  const createdMs =
    parseMs(raw.time_created ?? raw.created_at ?? raw.createdAt) ??
    session.updatedAt ??
    Date.now();
  const workspace =
    session.projectWorktree ??
    (typeof raw.directory === 'string' ? raw.directory : undefined) ??
    project?.worktree ??
    undefined;
  const projectName =
    session.projectName ??
    project?.name ??
    pathBase(workspace) ??
    'Unknown project';
  const tags = meta?.tags ?? session.tags ?? [];
  const hidden = meta?.hidden ?? session.hidden;
  const trashed = meta?.trashed ?? session.trashed;
  const pinned = meta?.pinned ?? session.pinned;
  const noteValue = meta?.note ?? (typeof raw.note === 'string' ? raw.note : null);
  const lifecycle = typeof raw.lifecycle === 'string' ? raw.lifecycle : null;
  const provenance = isRecord(raw.provenance) ? raw.provenance : {};
  const importIdRaw = session.importId ?? raw.import_id ?? raw.importId ?? '';
  const createdIso = toIso(createdMs);
  const updatedMs =
    parseMs(raw.time_updated ?? raw.updated_at ?? raw.updatedAt) ??
    session.updatedAt ??
    createdMs;
  const importedMs =
    parseMs(raw.imported_at ?? raw.importedAt ?? provenance.importedAt) ?? createdMs;
  const hasAscii =
    raw.has_ascii === true ||
    raw.hasAscii === true ||
    raw.contains_ascii === true ||
    false;
  const asciiRatioRaw = Number(raw.ascii_ratio ?? raw.asciiRatio ?? 0);
  const parentIdRaw =
    session.parentId ??
    (typeof raw.parent_id === 'string'
      ? raw.parent_id
      : typeof raw.parentId === 'string'
        ? raw.parentId
        : null);
  const rawByteSize = raw.byte_size ?? raw.byteSize;
  const rawByteSizeNumber = Number(rawByteSize);
  const sizeBytes =
    typeof session.byteSize === 'number' && Number.isFinite(session.byteSize)
      ? session.byteSize
      : rawByteSize !== undefined &&
          rawByteSize !== null &&
          rawByteSize !== '' &&
          Number.isFinite(rawByteSizeNumber)
        ? rawByteSizeNumber
        : undefined;
  return {
    chat_id: encodeChatId(sourceId, session.id),
    title: session.title || 'Untitled',
    source: platformForSource(source, session),
    source_session_id: session.id,
    workspace_path: workspace,
    project_name: projectName,
    batch_id: String(
      raw.pack_id ?? raw.packId ?? raw.batch_id ?? provenance.packId ?? '',
    ),
    import_id: typeof importIdRaw === 'string' ? importIdRaw : String(importIdRaw ?? ''),
    import_tags: Array.isArray(tags) ? tags : [],
    created_at: createdIso,
    updated_at: toIso(updatedMs, createdMs),
    imported_at: toIso(importedMs, createdMs),
    size_bytes: sizeBytes,
    parent_id: parentIdRaw,
    tier: 'live',
    hidden,
    trashed,
    trashed_at: trashed ? toIso(session.updatedAt ?? createdMs, createdMs) : undefined,
    pinned,
    has_ascii: hasAscii,
    ascii_ratio: Number.isFinite(asciiRatioRaw) ? asciiRatioRaw : 0,
    note: typeof noteValue === 'string' && noteValue.length > 0 ? noteValue : undefined,
    files_touched: filesTouchedFromRaw(raw),
    messages: [],
  };
}

export function applyMetadataToChat(chat: Chat, meta: SessionMetadata | null | undefined): Chat {
  if (!meta) return chat;
  return {
    ...chat,
    import_tags: Array.isArray(meta.tags) ? meta.tags : chat.import_tags,
    pinned: typeof meta.pinned === 'boolean' ? meta.pinned : chat.pinned,
    hidden: typeof meta.hidden === 'boolean' ? meta.hidden : chat.hidden,
    trashed: typeof meta.trashed === 'boolean' ? meta.trashed : chat.trashed,
    note:
      meta.note === null || meta.note === undefined
        ? undefined
        : String(meta.note).length > 0
          ? String(meta.note)
          : undefined,
  };
}

async function listProjectSessionsIncludingFlags(
  projectId: string,
  sourceId: string | null,
  projects: Project[],
): Promise<ProjectSession[]> {
  const out: ProjectSession[] = [];
  let page = 1;
  while (page <= 20) {
    const params = new URLSearchParams({
      page: String(page),
      limit: String(SESSION_PAGE_LIMIT),
      includeHidden: '1',
      includeTrashed: '1',
    });
    const url = scopedUrl(
      `/api/projects/${encodeURIComponent(projectId)}/sessions?${params.toString()}`,
      sourceId,
    );
    const payload = await fetchJson(url);
    const raw = extractSessions(payload);
    const total = extractTotal(payload);
    const normalized = raw.map((item, index) =>
      normalizeSession(item, (page - 1) * SESSION_PAGE_LIMIT + index, projects),
    );
    out.push(...normalized);
    const hasMore = extractHasMore(
      payload,
      out.length,
      SESSION_PAGE_LIMIT,
      raw.length,
      total,
    );
    if (!hasMore || raw.length === 0) break;
    page += 1;
  }
  return out;
}

function dedupeSessions(list: ProjectSession[]): ProjectSession[] {
  const seen = new Set<string>();
  const out: ProjectSession[] = [];
  for (const session of list) {
    if (seen.has(session.id)) continue;
    seen.add(session.id);
    out.push(session);
  }
  return out;
}

async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let cursor = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await worker(items[index]);
    }
  });
  await Promise.all(runners);
  return results;
}

async function fetchMetadataMap(
  sessionIds: string[],
  sourceId: string | null,
): Promise<Record<string, SessionMetadata>> {
  const entries = await mapWithConcurrency(sessionIds, 8, async (sessionId) => {
    try {
      const result = await getSessionMetadata(sessionId, sourceId);
      return [sessionId, result.metadata ?? {}] as const;
    } catch {
      return [sessionId, null] as const;
    }
  });
  const map: Record<string, SessionMetadata> = {};
  for (const [id, metadata] of entries) {
    if (metadata) map[id] = metadata;
  }
  return map;
}

interface SessionsBundle {
  projects: Project[];
  sessions: ProjectSession[];
}

function sourceFallbackFromConfig(config: ConfigResponse | undefined): SourceRegistration[] {
  if (!config) return [];
  if (Array.isArray(config.sources) && config.sources.length > 0) return config.sources;
  if (!config.vendor) return [];
  const id = config.sourceId ?? config.vendor;
  return [
    {
      id,
      vendor: config.vendor,
      label: config.label ?? config.vendor,
      kind: config.vendor,
      available: true,
      readOnly: true,
      capabilities: config.capabilities ?? {},
    },
  ];
}

export function useVault() {
  const queryClient = useQueryClient();

  const configQuery = useQuery({
    queryKey: vaultKeys.config,
    queryFn: () => getConfig(),
    staleTime: 30_000,
  });

  const sourcesQuery = useQuery({
    queryKey: vaultKeys.sources,
    queryFn: () => getSources(configQuery.data),
    enabled: configQuery.isFetched,
    staleTime: 30_000,
  });

  const config = configQuery.data;
  const sources = useMemo(() => {
    const data = sourcesQuery.data;
    if (data && data.sources.length > 0) return data.sources;
    return sourceFallbackFromConfig(config);
  }, [sourcesQuery.data, config]);

  const [activeSourceId, setActiveSourceIdRaw] = useState<string | null>(null);
  const [sourceResolved, setSourceResolved] = useState(false);

  const applySourceId = useCallback((id: string | null) => {
    setActiveSourceIdRaw(id);
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      if (id) url.searchParams.set('source', id);
      else url.searchParams.delete('source');
      window.history.replaceState(null, '', url.toString());
    }
  }, []);

  const setActiveSourceId = useCallback(
    (id: string | null) => {
      setSourceResolved(true);
      applySourceId(id);
    },
    [applySourceId],
  );

  useEffect(() => {
    if (sourceResolved) return;
    if (!config && !sourcesQuery.isFetched) return;
    const exists = activeSourceId && sources.some((source) => source.id === activeSourceId);
    if (exists) {
      setSourceResolved(true);
      return;
    }
    const librarySource = sources.find(
      (source) =>
        source.available !== false &&
        (source.kind === 'library' || String(source.vendor ?? '').toLowerCase() === 'library'),
    );
    const serverActive = sourcesQuery.data?.activeSourceId;
    const candidate =
      (librarySource ? librarySource.id : null) ??
      (serverActive && sources.some((source) => source.id === serverActive)
        ? serverActive
        : null) ??
      (config?.sourceId && sources.some((source) => source.id === config.sourceId)
        ? config.sourceId
        : null) ??
      sources.find((source) => source.available !== false)?.id ??
      sources[0]?.id ??
      null;
    setActiveSourceIdRaw(candidate);
    if (candidate && typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      if (!url.searchParams.get('source')) {
        url.searchParams.set('source', candidate);
        window.history.replaceState(null, '', url.toString());
      }
    }
    setSourceResolved(true);
  }, [config, sources, sourcesQuery.data, sourcesQuery.isFetched, activeSourceId, sourceResolved]);

  const activeSource = useMemo(
    () => sources.find((source) => source.id === activeSourceId) ?? null,
    [sources, activeSourceId],
  );

  const effectiveSourceId = activeSourceId ?? null;

  const projectsQuery = useQuery({
    queryKey: vaultKeys.projects(effectiveSourceId),
    queryFn: () => getProjects(effectiveSourceId),
    enabled: sourceResolved && Boolean(effectiveSourceId || config),
    staleTime: 30_000,
  });

  const sessionsQuery = useQuery({
    queryKey: vaultKeys.sessions(effectiveSourceId),
    queryFn: async (): Promise<SessionsBundle> => {
      const projects = await queryClient.fetchQuery({
        queryKey: vaultKeys.projects(effectiveSourceId),
        queryFn: () => getProjects(effectiveSourceId),
      });
      const perProject = await Promise.all(
        projects.map(async (project) => {
          try {
            return await listProjectSessionsIncludingFlags(
              project.id,
              effectiveSourceId,
              projects,
            );
          } catch {
            return [];
          }
        }),
      );
      return { projects, sessions: dedupeSessions(perProject.flat()) };
    },
    enabled: sourceResolved && Boolean(effectiveSourceId || config),
    staleTime: 30_000,
  });

  const projects = sessionsQuery.data?.projects ?? projectsQuery.data ?? [];
  const sessions = sessionsQuery.data?.sessions ?? [];

  const libraryAvailable = Boolean(config?.library?.available);
  const metadataEligible =
    libraryAvailable && sessions.length > 0 && activeSource?.kind !== 'library';
  const sessionIdsKey = useMemo(
    () => sessions.map((session) => session.id).sort().join('|'),
    [sessions],
  );

  const metadataMapQuery = useQuery({
    queryKey: [...vaultKeys.metadataMap(effectiveSourceId), sessionIdsKey],
    queryFn: () =>
      fetchMetadataMap(
        sessions.map((session) => session.id),
        effectiveSourceId,
      ),
    enabled: metadataEligible,
    staleTime: 120_000,
  });

  const metadataMap = metadataMapQuery.data ?? {};

  const chats = useMemo(
    () =>
      sessions.map((session) =>
        sessionToChat(
          effectiveSourceId,
          activeSource,
          session,
          metadataMap[session.id] ?? null,
          projects,
        ),
      ),
    [sessions, effectiveSourceId, activeSource, metadataMap, projects],
  );

  const loading =
    configQuery.isPending ||
    (configQuery.isSuccess && sourcesQuery.isPending && !sourcesQuery.isFetched) ||
    (sourceResolved && (projectsQuery.isPending || sessionsQuery.isPending));

  const queryError =
    sessionsQuery.error ??
    projectsQuery.error ??
    (sources.length === 0 ? sourcesQuery.error : null) ??
    configQuery.error;

  const error = queryError
    ? queryError instanceof Error
      ? queryError.message
      : String(queryError)
    : null;

  const refresh = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: vaultKeys.projects(effectiveSourceId) });
    void queryClient.invalidateQueries({ queryKey: vaultKeys.sessions(effectiveSourceId) });
    void queryClient.invalidateQueries({ queryKey: vaultKeys.metadataMap(effectiveSourceId) });
    void queryClient.invalidateQueries({ queryKey: vaultKeys.sources });
    void queryClient.invalidateQueries({ queryKey: vaultKeys.config });
  }, [queryClient, effectiveSourceId]);

  return {
    config,
    sources,
    activeSource,
    activeSourceId,
    setActiveSourceId,
    projects,
    sessions,
    chats,
    loading,
    refreshing:
      configQuery.isFetching ||
      sourcesQuery.isFetching ||
      projectsQuery.isFetching ||
      sessionsQuery.isFetching,
    error,
    refresh,
    configError: configQuery.error
      ? configQuery.error instanceof Error
        ? configQuery.error.message
        : String(configQuery.error)
      : null,
  };
}

export function useSessionDetail(chatId: string | null) {
  const ref = chatId ? decodeChatId(chatId) : null;
  return useQuery({
    queryKey: vaultKeys.detail(ref?.sourceId ?? null, ref?.sessionId ?? ''),
    queryFn: () => getSessionDetail(ref!.sessionId, ref!.sourceId),
    enabled: Boolean(ref),
    staleTime: 30_000,
    retry: 1,
  });
}

export function useSessionMetadataFor(chatId: string | null) {
  const ref = chatId ? decodeChatId(chatId) : null;
  return useQuery({
    queryKey: vaultKeys.metadata(ref?.sourceId ?? null, ref?.sessionId ?? ''),
    queryFn: async () => {
      const result = await getSessionMetadata(ref!.sessionId, ref!.sourceId);
      return result.metadata ?? {};
    },
    enabled: Boolean(ref),
    staleTime: 60_000,
    retry: 0,
  });
}

export interface LibrarySearchUiHit extends LibrarySearchHit {
  chatId: string;
}

export function buildLibrarySearchRequest(input: {
  query: string;
  tokens: ParsedFilterToken[];
  tagMatchMode: TagMatchMode;
  searchScope: SearchScope;
  role: SearchRole;
  projects: Project[];
  limit?: number;
}): LibrarySearchRequest {
  const tags: string[] = [];
  const excludeTags: string[] = [];
  const providers: string[] = [];
  const projectIds: string[] = [];
  const lists: string[] = [];
  const scopes = new Set<'user' | 'assistant' | 'tools' | 'thinking'>();
  const request: LibrarySearchRequest = {
    q: input.query.trim(),
    page: 1,
    limit: input.limit ?? 100,
    tagMatchMode: input.tagMatchMode,
  };
  if (input.role === 'user' || input.role === 'assistant') scopes.add(input.role);
  if (input.role === 'tools') {
    scopes.add('tools');
    scopes.add('thinking');
  }
  for (const token of input.tokens) {
    const value = token.value.trim();
    const lower = value.toLowerCase();
    if (!value) continue;
    if (token.key === 'tag') tags.push(value);
    else if (token.key === 'excludeTag') excludeTags.push(value);
    else if (token.key === 'list') lists.push(value);
    else if (token.key === 'import') {
      request.tokens = [...(request.tokens ?? []), { key: 'import', value }];
    } else if (token.key === 'provider') providers.push(value);
    else if (token.key === 'chatTitle') {
      request.tokens = [...(request.tokens ?? []), { key: 'chatTitle', value }];
    }
    else if (token.key === 'project') {
      const project = input.projects.find((item) => {
        const candidates = [
          item.id,
          item.name,
          item.worktree,
        ].map((candidate) => candidate.toLowerCase());
        return candidates.some(
          (candidate) => candidate === lower || candidate.includes(lower),
        );
      });
      if (project) projectIds.push(project.id);
      else request.tokens = [...(request.tokens ?? []), { key: 'project', value }];
    } else if (token.key === 'before') {
      request.before = value;
    } else if (token.key === 'after') {
      request.after = value;
    } else if (token.key === 'is') {
      if (lower === 'pinned') request.pinned = true;
      else if (lower === 'ascii') request.ascii = true;
      else if (lower === 'hidden' || lower === 'archived') {
        request.tokens = [...(request.tokens ?? []), { key: 'is', value: 'archived' }];
      }
    } else if (token.key === 'has') {
      if (lower === 'thinking') scopes.add('thinking');
      else if (lower === 'tools' || lower === 'tool' || lower.startsWith('tool_')) {
        scopes.add('tools');
      } else if (lower === 'attachment' || lower === 'attachments' || lower === 'assets') {
        request.hasAssets = true;
      } else if (lower === 'subagent' || lower === 'subagents') {
        request.hasSubagent = true;
      }
    }
  }
  if (input.searchScope === 'title') request.scope = 'title';
  else request.scope = 'all';
  if (input.role === 'user' || input.role === 'assistant') {
    request.scope = 'all';
  }
  if (scopes.size) request.scopes = Array.from(scopes);
  if (tags.length) request.tags = Array.from(new Set(tags));
  if (excludeTags.length) request.excludeTags = Array.from(new Set(excludeTags));
  if (providers.length) request.provider = Array.from(new Set(providers));
  if (projectIds.length) request.projectIds = Array.from(new Set(projectIds));
  if (lists.length) request.lists = Array.from(new Set(lists));
  return request;
}

export function useLibrarySearch(options: {
  sourceId: string | null;
  query: string;
  tokens: ParsedFilterToken[];
  tagMatchMode: TagMatchMode;
  searchScope: SearchScope;
  role: SearchRole;
  enabled: boolean;
  projects: Project[];
  limit?: number;
}) {
  const {
    sourceId,
    query,
    tokens,
    tagMatchMode,
    searchScope,
    role,
    enabled,
    projects,
    limit,
  } = options;
  const debouncedValue = useDebouncedValue(query, SEARCH_DEBOUNCE_MS);
  const debounced = query.trim() ? debouncedValue : '';

  const request = useMemo(
    () =>
      buildLibrarySearchRequest({
        query: debounced,
        tokens,
        tagMatchMode,
        searchScope,
        role,
        projects,
        limit,
      }),
    [debounced, tokens, tagMatchMode, searchScope, role, projects, limit],
  );
  const trimmed = debounced.trim();
  const tokenNeedsRemote = (token: ParsedFilterToken) =>
    token.key === 'has' ||
    token.key === 'list' ||
    (token.key === 'is' &&
      ['stub', 'archived', 'hidden'].includes(token.value.toLowerCase()));
  // Single-character prefixes can match most of a large library and stall the
  // server while typing. Wait for two characters unless a remote-only token
  // filter is active on its own.
  const active =
    enabled &&
    (trimmed.length >= 2 || (trimmed.length === 0 && tokens.some(tokenNeedsRemote)));
  const requestKey = useMemo(() => JSON.stringify(request), [request]);

  const searchQuery = useQuery({
    queryKey: ['vault', 'library-search', sourceId, requestKey] as const,
    queryFn: () => searchLibrary(request),
    enabled: active,
    staleTime: 15_000,
    retry: 0,
  });

  const hits: LibrarySearchUiHit[] = useMemo(() => {
    const data = searchQuery.data;
    if (!data) return [];
    const seen = new Set<string>();
    const list: LibrarySearchUiHit[] = [];
    for (const hit of data.hits) {
      const chatId = encodeChatId(sourceId, hit.sessionId);
      const key = `${chatId}:${hit.messageId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      list.push({
        ...hit,
        chatId,
        snippet: hit.snippetData?.text || hit.snippet,
      });
    }
    return list;
  }, [searchQuery.data, sourceId]);

  const ids = useMemo(() => {
    const set = new Set<string>();
    for (const hit of hits) set.add(hit.chatId);
    return set;
  }, [hits]);

  const hitByChatId = useMemo(() => {
    const map = new Map<string, LibrarySearchUiHit>();
    for (const hit of hits) {
      if (!map.has(hit.chatId)) map.set(hit.chatId, hit);
    }
    return map;
  }, [hits]);

  return {
    query: trimmed,
    requestKey,
    active,
    hits,
    ids,
    hitByChatId,
    loading: active && searchQuery.isFetching,
    error: searchQuery.error
      ? searchQuery.error instanceof Error
        ? searchQuery.error.message
        : String(searchQuery.error)
      : null,
    total: searchQuery.data?.total ?? null,
  };
}

function updateSessionsCache(
  queryClient: ReturnType<typeof useQueryClient>,
  sourceId: string | null,
  sessionId: string,
  updater: (session: ProjectSession) => ProjectSession | null,
) {
  queryClient.setQueryData<SessionsBundle>(vaultKeys.sessions(sourceId), (old) => {
    if (!old) return old;
    const next: ProjectSession[] = [];
    for (const session of old.sessions) {
      if (session.id !== sessionId) {
        next.push(session);
        continue;
      }
      const updated = updater(session);
      if (updated) next.push(updated);
    }
    return { ...old, sessions: next };
  });
}

export function useVaultActions() {
  const queryClient = useQueryClient();

  const applyMetadataToCaches = useCallback(
    (sourceId: string | null, sessionId: string, meta: SessionMetadata) => {
      queryClient.setQueryData(vaultKeys.metadata(sourceId, sessionId), meta);
      queryClient.setQueriesData<Record<string, SessionMetadata>>(
        { queryKey: vaultKeys.metadataMap(sourceId) },
        (old) => ({ ...(old ?? {}), [sessionId]: meta }),
      );
      updateSessionsCache(queryClient, sourceId, sessionId, (session) => ({
        ...session,
        tags: Array.isArray(meta.tags) ? meta.tags : session.tags,
        pinned: typeof meta.pinned === 'boolean' ? meta.pinned : session.pinned,
        hidden: typeof meta.hidden === 'boolean' ? meta.hidden : session.hidden,
        trashed: typeof meta.trashed === 'boolean' ? meta.trashed : session.trashed,
        starred: typeof meta.starred === 'boolean' ? meta.starred : session.starred,
      }));
    },
    [queryClient],
  );

  const updateMetadata = useCallback(
    async (chatId: string, patch: SessionMetadata) => {
      const { sourceId, sessionId } = decodeChatId(chatId);
      const result = await patchSessionMetadata(sessionId, patch, sourceId);
      const meta = result.metadata ?? patch;
      applyMetadataToCaches(sourceId, sessionId, meta);
      return meta;
    },
    [applyMetadataToCaches],
  );

  const trashChat = useCallback(
    async (chatId: string) => {
      const { sourceId, sessionId } = decodeChatId(chatId);
      const result = await trashSession(sessionId, sourceId);
      const meta: SessionMetadata = result?.metadata ?? { trashed: true };
      applyMetadataToCaches(sourceId, sessionId, { ...meta, trashed: true });
    },
    [applyMetadataToCaches],
  );

  const restoreChat = useCallback(
    async (chatId: string) => {
      const { sourceId, sessionId } = decodeChatId(chatId);
      const result = await restoreSession(sessionId, sourceId);
      const meta: SessionMetadata = result?.metadata ?? { trashed: false, hidden: false };
      applyMetadataToCaches(sourceId, sessionId, { ...meta, trashed: false, hidden: false });
    },
    [applyMetadataToCaches],
  );

  const purgeChat = useCallback(
    async (chatId: string) => {
      const { sourceId, sessionId } = decodeChatId(chatId);
      const result = await purgeSession(sessionId, sourceId);
      const meta: SessionMetadata = { ...(result?.metadata ?? {}), lifecycle: 'purged' };
      queryClient.setQueryData(vaultKeys.metadata(sourceId, sessionId), meta);
      queryClient.setQueriesData<Record<string, SessionMetadata>>(
        { queryKey: vaultKeys.metadataMap(sourceId) },
        (old) => ({ ...(old ?? {}), [sessionId]: meta }),
      );
      updateSessionsCache(queryClient, sourceId, sessionId, () => null);
    },
    [queryClient],
  );

  return {
    updateMetadata,
    trashChat,
    restoreChat,
    purgeChat,
  };
}

const FILTER_TOKEN_KEYS = new Set<ParsedFilterToken['key']>([
  'provider',
  'tag',
  'project',
  'tier',
  'is',
  'has',
  'before',
  'after',
  'excludeTag',
  'chatTitle',
  'list',
]);

function recordToSavedList(record: SavedListRecord): SavedList {
  return {
    list_id: record.id,
    name: record.name,
    pinned: record.pinned,
    parent_id: record.parentId ?? null,
    created_at: record.createdAt,
    items: record.items.map((item) => ({
      id: item.id,
      kind: item.kind,
      chat_id: item.chatId,
      message_id: item.messageId ?? undefined,
      label: item.label,
      added_at: item.addedAt,
    })),
  };
}

function recordToSmartList(record: SmartListRecord): SmartList {
  const tokens: ParsedFilterToken[] = [];
  for (const raw of record.tokens) {
    const key = String(raw.key ?? '');
    const value = String(raw.value ?? '');
    if (FILTER_TOKEN_KEYS.has(key as ParsedFilterToken['key']) && value) {
      tokens.push({ key: key as ParsedFilterToken['key'], value });
    }
  }
  return {
    smart_id: record.id,
    name: record.name,
    pinned: record.pinned,
    tokens,
    freeText: record.freeText,
    includeCold: record.includeCold,
    tagMatchMode: record.tagMatchMode,
    created_at: record.createdAt,
  };
}

export function useLists() {
  const queryClient = useQueryClient();
  const savedQuery = useQuery({
    queryKey: ['vault', 'saved-lists'],
    queryFn: () => getSavedLists(),
    staleTime: 30_000,
    retry: 0,
  });
  const smartQuery = useQuery({
    queryKey: ['vault', 'smart-lists'],
    queryFn: () => getSmartLists(),
    staleTime: 30_000,
    retry: 0,
  });
  const archiveQuery = useQuery({
    queryKey: ['vault', 'archive-list'],
    queryFn: () => getSavedList(ARCHIVE_LIST_ID),
    staleTime: 30_000,
    retry: 0,
  });

  const invalidate = useCallback(async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['vault', 'saved-lists'] }),
      queryClient.invalidateQueries({ queryKey: ['vault', 'smart-lists'] }),
      queryClient.invalidateQueries({ queryKey: ['vault', 'archive-list'] }),
    ]);
  }, [queryClient]);

  const run = useCallback(
    async <T,>(action: () => Promise<T>): Promise<T> => {
      const result = await action();
      await invalidate();
      return result;
    },
    [invalidate],
  );

  return {
    savedLists: useMemo(
      () => (savedQuery.data ?? []).map(recordToSavedList),
      [savedQuery.data],
    ),
    smartLists: useMemo(
      () => (smartQuery.data ?? []).map(recordToSmartList),
      [smartQuery.data],
    ),
    archiveList: useMemo<SavedList>(() => {
      const record = archiveQuery.data;
      if (record) return recordToSavedList(record);
      return {
        list_id: ARCHIVE_LIST_ID,
        name: 'Archived',
        pinned: false,
        parent_id: null,
        items: [],
      };
    }, [archiveQuery.data]),
    archiveListLoading: archiveQuery.isLoading,
    listsError:
      savedQuery.error instanceof Error
        ? savedQuery.error.message
        : smartQuery.error instanceof Error
          ? smartQuery.error.message
          : null,
    createList: (name: string, parentId?: string | null) =>
      run(async () =>
        recordToSavedList(
          await createSavedList({
            name,
            ...(parentId !== undefined ? { parentId } : {}),
          }),
        ),
      ),
    updateList: (
      id: string,
      patch: { name?: string; pinned?: boolean; parentId?: string | null },
    ) =>
      run(async () => recordToSavedList(await updateSavedList(id, patch))),
    deleteList: (id: string, deleteChats = false) =>
      run(() => deleteSavedList(id, deleteChats)),
    addItem: (
      listId: string,
      item: { kind: SavedListItemKind; chatId: string; messageId?: string; label: string },
    ) => run(() => addSavedListItem(listId, item)),
    removeItem: (listId: string, itemId: string) =>
      run(() => removeSavedListItem(listId, itemId)),
    createSmart: (input: {
      name: string;
      tokens: ParsedFilterToken[];
      freeText: string;
      includeCold: boolean;
      tagMatchMode: 'all' | 'any';
    }) =>
      run(async () =>
        recordToSmartList(
          await createSmartList({
            name: input.name,
            tokens: input.tokens.map((token) => ({ key: token.key, value: token.value })),
            freeText: input.freeText,
            includeCold: input.includeCold,
            tagMatchMode: input.tagMatchMode,
          }),
        ),
      ),
    updateSmart: (id: string, patch: { name?: string; pinned?: boolean }) =>
      run(async () => recordToSmartList(await updateSmartList(id, patch))),
    deleteSmart: (id: string) => run(() => deleteSmartList(id)),
  };
}
