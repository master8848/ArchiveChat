import { fetchJson, waitForJob } from './client';
import type { JobRecord } from '../types';
import type {
  ImportRecord,
  ImportSelectionBody,
  LibraryPruneRequest,
  LibraryPruneResult,
  LibrarySearchRequest,
  LibrarySearchResult,
  LibraryStats,
} from '../types/library';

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

function normalizeImport(raw: any): ImportRecord {
  return {
    id: String(raw?.id ?? raw?.importId ?? ''),
    packId: raw?.packId ?? raw?.pack_id ?? null,
    sourceId: raw?.sourceId ?? raw?.source_id ?? null,
    vendor: String(raw?.vendor ?? ''),
    mode: raw?.mode === 'clear' ? 'clear' : 'copy',
    status: String(raw?.status ?? 'running') as ImportRecord['status'],
    createdAt: String(raw?.createdAt ?? raw?.created_at ?? ''),
    startedAt: raw?.startedAt ?? raw?.started_at ?? null,
    completedAt: raw?.completedAt ?? raw?.completed_at ?? null,
    updatedAt: raw?.updatedAt ?? raw?.updated_at ?? null,
    jobId: raw?.jobId ?? raw?.job_id ?? null,
    totalCount: Number(raw?.totalCount ?? raw?.total_count ?? 0),
    importedCount: Number(raw?.importedCount ?? raw?.imported_count ?? 0),
    failedCount: Number(raw?.failedCount ?? raw?.failed_count ?? 0),
    skippedCount: Number(raw?.skippedCount ?? raw?.skipped_count ?? 0),
    attemptCount: Number(raw?.attemptCount ?? raw?.attempt_count ?? 1),
    options:
      raw?.options && typeof raw.options === 'object'
        ? raw.options
        : raw?.optionsJson
          ? raw.optionsJson
          : undefined,
    error: raw?.error ?? raw?.errorJson ?? null,
    result: raw?.result ?? raw?.resultJson ?? null,
  };
}

export async function getImports(): Promise<ImportRecord[]> {
  const payload = await fetchJson('/api/imports');
  const rows = Array.isArray(payload?.imports)
    ? payload.imports
    : Array.isArray(payload)
      ? payload
      : [];
  return rows.map(normalizeImport);
}

export async function getImport(id: string): Promise<ImportRecord> {
  const payload = await fetchJson(`/api/imports/${encodeURIComponent(id)}`);
  return normalizeImport(payload?.import ?? payload);
}

export async function previewVendorImport(body: ImportSelectionBody): Promise<any> {
  return fetchJson('/api/imports/preview', jsonBody('POST', body));
}

export async function startVendorImport(body: ImportSelectionBody): Promise<any> {
  return fetchJson('/api/imports', jsonBody('POST', { ...body, async: body.async !== false }));
}

export async function retryImport(
  id: string,
  body: { async?: boolean; confirmIrreversible?: boolean } = {},
): Promise<any> {
  return fetchJson(
    `/api/imports/${encodeURIComponent(id)}/retry`,
    jsonBody('POST', {
      async: body.async !== false,
      ...(body.confirmIrreversible ? { confirmIrreversible: true } : {}),
    }),
  );
}

export async function deleteImport(id: string): Promise<any> {
  const payload = await fetchJson(
    `/api/imports/${encodeURIComponent(id)}?async=1`,
    { method: 'DELETE' },
  );
  if (payload?.job?.id) {
    const job = await waitForJob(payload.job.id);
    return job.result ?? payload;
  }
  return payload;
}

export async function evaluateSmartList(
  id: string,
  body: { page?: number; limit?: number } = {},
): Promise<LibrarySearchResult> {
  const payload = await fetchJson(
    `/api/smart-lists/${encodeURIComponent(id)}/run`,
    jsonBody('POST', body),
  );
  const result = payload?.result ?? payload ?? {};
  const hits = Array.isArray(result.hits) ? result.hits : [];
  const limit = Number(result.limit ?? body.limit ?? 200);
  const page = Number(result.page ?? body.page ?? 1);
  const total = Number(result.total ?? hits.length);
  return {
    hits,
    total,
    page,
    limit,
    hasMore: Boolean(result.hasMore ?? page * limit < total),
  };
}
