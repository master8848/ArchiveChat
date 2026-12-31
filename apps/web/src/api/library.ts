import { fetchJson, waitForJob } from './client';
import type { JobRecord } from '../types';
import type {
  ArchiveMark,
  ArchiveMarkKind,
  ImportSelectionBody,
  LibraryPruneRequest,
  LibraryPruneResult,
  LibrarySearchRequest,
  LibrarySearchResult,
  LibraryStats,
} from '../types/library';

export async function getArchiveMarks(): Promise<ArchiveMark[]> {
  const payload = await fetchJson('/api/library/archive');
  return Array.isArray(payload?.marks) ? (payload.marks as ArchiveMark[]) : [];
}

export async function setArchiveMark(
  kind: ArchiveMarkKind,
  ref: string,
  archived: boolean,
): Promise<ArchiveMark[]> {
  const payload = await fetchJson(
    '/api/library/archive',
    jsonBody('POST', { kind, ref, archived }),
  );
  return Array.isArray(payload?.marks) ? (payload.marks as ArchiveMark[]) : [];
}

function jsonBody(method: string, body?: unknown): RequestInit {
  return {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  };
}

export async function getLibraryStats(): Promise<LibraryStats> {
  const payload = await fetchJson('/api/library/stats');
  const stats = payload?.stats ?? payload;
  return {
    packs: Number(stats?.packs ?? 0),
    projects: Number(stats?.projects ?? 0),
    sessions: Number(stats?.sessions ?? 0),
    messages: Number(stats?.messages ?? 0),
    events: Number(stats?.events ?? 0),
    assets: Number(stats?.assets ?? 0),
    dbPath: String(stats?.dbPath ?? ''),
    dbSizeBytes: Number(stats?.dbSizeBytes ?? 0),
  };
}

export async function updateLibrarySession(
  sessionId: string,
  patch: {
    title?: string;
    projectId?: string;
    projectName?: string;
    worktree?: string;
  },
): Promise<any> {
  return fetchJson(
    `/api/library/sessions/${encodeURIComponent(sessionId)}`,
    jsonBody('PATCH', patch),
  );
}

export async function updateLibraryProject(
  projectId: string,
  patch: { name?: string; worktree?: string; parentId?: string | null },
): Promise<any> {
  return fetchJson(
    `/api/library/projects/${encodeURIComponent(projectId)}`,
    jsonBody('PATCH', patch),
  );
}

export async function createLibraryProject(input: {
  name: string;
  parentId?: string | null;
  worktree?: string;
  source?: string | null;
}): Promise<any> {
  return fetchJson('/api/library/projects', jsonBody('POST', input));
}

export async function deleteLibraryProject(
  projectId: string,
  options: {
    mode?: 'delete' | 'move';
    moveToProjectId?: string | null;
    source?: string | null;
  } = {},
): Promise<any> {
  return fetchJson(
    `/api/library/projects/${encodeURIComponent(projectId)}`,
    jsonBody('DELETE', options),
  );
}

export async function deleteLibrarySession(sessionId: string): Promise<any> {
  return fetchJson(`/api/library/sessions/${encodeURIComponent(sessionId)}`, {
    method: 'DELETE',
  });
}

export async function deleteLibraryMessage(
  sessionId: string,
  messageId: string,
): Promise<any> {
  return fetchJson(
    `/api/library/sessions/${encodeURIComponent(sessionId)}/messages/${encodeURIComponent(messageId)}`,
    { method: 'DELETE' },
  );
}

export interface PruneLibraryResponse {
  job?: JobRecord;
  result?: LibraryPruneResult;
}

function normalizePruneResult(
  raw: any,
  fallbackClasses: LibraryPruneRequest['classes'],
  fallbackPreview: boolean,
): LibraryPruneResult {
  const result = raw?.result ?? raw ?? {};
  return {
    classes: Array.isArray(result.classes) ? result.classes : fallbackClasses,
    preview: Boolean(result.preview ?? fallbackPreview),
    matchedParts: Number(result.matchedParts ?? 0),
    prunedParts: Number(result.prunedParts ?? 0),
    affectedMessages: Number(result.affectedMessages ?? 0),
    affectedSessions: Number(result.affectedSessions ?? 0),
  };
}

export async function pruneLibraryParts(
  request: LibraryPruneRequest,
): Promise<PruneLibraryResponse> {
  const payload = await fetchJson(
    '/api/library/prune',
    jsonBody('POST', { ...request, async: !request.preview }),
  );
  if (payload?.job) return { job: payload.job as JobRecord };
  return {
    result: normalizePruneResult(payload, request.classes, Boolean(request.preview)),
  };
}

export async function pruneLibraryMessageParts(
  sessionId: string,
  messageId: string,
  request: { classes?: LibraryPruneRequest['classes']; preview?: boolean } = {},
): Promise<PruneLibraryResponse> {
  const payload = await fetchJson(
    `/api/library/sessions/${encodeURIComponent(sessionId)}/messages/${encodeURIComponent(messageId)}/prune`,
    jsonBody('POST', { ...request, async: request.preview !== true }),
  );
  if (payload?.job) return { job: payload.job as JobRecord };
  return {
    result: normalizePruneResult(payload, request.classes ?? [], request.preview === true),
  };
}

export async function waitForJobResult<T = any>(jobId: string): Promise<T> {
  const job = await waitForJob(jobId);
  return (job.result ?? {}) as T;
}

export async function deleteLibrarySessions(sessionIds: string[]): Promise<any> {
  return fetchJson(
    '/api/library/delete',
    jsonBody('POST', { scope: { sessionIds }, deleteChats: true }),
  );
}

export async function deleteLibraryProvider(provider: string): Promise<any> {
  return fetchJson(
    `/api/library/providers/${encodeURIComponent(provider)}`,
    jsonBody('POST', {}),
  );
}

export async function searchLibrary(request: LibrarySearchRequest): Promise<LibrarySearchResult> {
  const payload = await fetchJson('/api/library/search', jsonBody('POST', request));
  const result = payload?.result ?? payload ?? {};
  const hits = Array.isArray(result.hits) ? result.hits : [];
  const limit = Number(result.limit ?? request.limit ?? 50);
  const page = Number(result.page ?? request.page ?? 1);
  const total = Number(result.total ?? hits.length);
  return {
    hits,
    total,
    page,
    limit,
    hasMore: Boolean(result.hasMore ?? page * limit < total),
  };
}

export async function previewVendorImport(body: ImportSelectionBody): Promise<any> {
  return fetchJson('/api/import/vendor/preview', jsonBody('POST', body));
}

export async function startVendorImport(body: ImportSelectionBody): Promise<any> {
  return fetchJson('/api/import/vendor', jsonBody('POST', { ...body, async: body.async !== false }));
}
