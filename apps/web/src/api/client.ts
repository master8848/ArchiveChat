import {
  extractHasMore,
  extractProjects,
  extractSessions,
  extractTotal,
  normalizeProject,
  normalizeSession,
  normalizeSessionDetail,
  normalizeSources,
} from "./normalize";
import type {
  ConfigResponse,
  JobRecord,
  Json,
  Project,
  ProjectSession,
  SavedListItemRecord,
  SavedListRecord,
  SessionDetail,
  SessionMetadata,
  SmartListRecord,
  SourceRegistration,
} from "../types";
import type { UiPreferences } from "../types/vault";
import type { SavedListItemKind } from "@archive-chat/shared/archive";

export async function fetchJson<T = any>(url: string, options?: RequestInit): Promise<T> {
  const response = await fetch(url, options);
  const text = await response.text();
  let payload: any = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = text;
    }
  }
  if (!response.ok) {
    const reason =
      (payload && typeof payload === "object" && (payload.error || payload.message)) ||
      (typeof payload === "string" && payload) ||
      response.statusText ||
      `HTTP ${response.status}`;
    if (response.status === 404) {
      throw new Error(`${String(reason)} (route not available)`);
    }
    throw new Error(String(reason));
  }
  return payload as T;
}

function jsonBody(method: string, body?: unknown): RequestInit {
  return {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  };
}

export function scopedUrl(url: string, sourceId?: string | null): string {
  if (!sourceId || /[?&]source=/.test(url)) return url;
  const scoped = /^\/api\/(projects|sessions|search|parts|assets|events|db|export|metadata|tags)/;
  if (!scoped.test(url)) return url;
  return `${url}${url.includes("?") ? "&" : "?"}source=${encodeURIComponent(sourceId)}`;
}

export function filenameFromDisposition(header: string | null, fallback: string): string {
  if (!header) return fallback;
  const utf8 = /filename\*=UTF-8''([^;]+)/i.exec(header);
  if (utf8?.[1]) {
    try {
      return decodeURIComponent(utf8[1]);
    } catch {
      return utf8[1];
    }
  }
  const plain = /filename="?([^";]+)"?/i.exec(header);
  return plain?.[1] || fallback;
}

export function downloadBlob(blob: Blob, filename: string, mime?: string): void {
  const typed = mime && blob.type !== mime ? new Blob([blob], { type: mime }) : blob;
  const objectUrl = URL.createObjectURL(typed);
  const anchor = document.createElement("a");
  anchor.href = objectUrl;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}

export async function getConfig(): Promise<ConfigResponse> {
  return fetchJson<ConfigResponse>("/api/config");
}

export async function getSources(config?: ConfigResponse): Promise<{
  sources: SourceRegistration[];
  activeSourceId: string | null;
}> {
  try {
    const payload = await fetchJson("/api/sources");
    return normalizeSources(payload, config?.sources);
  } catch (error) {
    if (Array.isArray(config?.sources)) {
      return normalizeSources({ sources: config.sources, activeSourceId: config.sourceId }, config.sources);
    }
    throw error;
  }
}

export async function revealSourceFolder(sourceId: string): Promise<any> {
  return fetchJson("/api/sources/reveal", jsonBody("POST", { sourceId }));
}

export async function getProjects(sourceId?: string | null): Promise<Project[]> {
  const payload = await fetchJson(scopedUrl("/api/projects", sourceId));
  return extractProjects(payload).map((item, index) => normalizeProject(item, index));
}

export interface SessionPage {
  sessions: ProjectSession[];
  hasMore: boolean;
  total: number | null;
}

export async function getSessionDetail(
  sessionId: string,
  sourceId?: string | null,
): Promise<SessionDetail> {
  const payload = await fetchJson(
    scopedUrl(`/api/sessions/${encodeURIComponent(sessionId)}`, sourceId),
  );
  return normalizeSessionDetail(payload);
}

export async function getSessionMetadata(
  sessionId: string,
  sourceId?: string | null,
): Promise<{ metadata: SessionMetadata; logicalSessionId?: string }> {
  return fetchJson(
    scopedUrl(`/api/sessions/${encodeURIComponent(sessionId)}/metadata`, sourceId),
  );
}

export async function patchSessionMetadata(
  sessionId: string,
  patch: SessionMetadata,
  sourceId?: string | null,
): Promise<{ metadata: SessionMetadata; logicalSessionId?: string }> {
  return fetchJson(
    scopedUrl(`/api/sessions/${encodeURIComponent(sessionId)}/metadata`, sourceId),
    jsonBody("PATCH", patch),
  );
}

export async function trashSession(sessionId: string, sourceId?: string | null): Promise<any> {
  return fetchJson(
    scopedUrl(`/api/sessions/${encodeURIComponent(sessionId)}/trash`, sourceId),
    jsonBody("POST", {}),
  );
}

export async function restoreSession(sessionId: string, sourceId?: string | null): Promise<any> {
  return fetchJson(
    scopedUrl(`/api/sessions/${encodeURIComponent(sessionId)}/restore`, sourceId),
    jsonBody("POST", {}),
  );
}

export async function purgeSession(sessionId: string, sourceId?: string | null): Promise<any> {
  return fetchJson(
    scopedUrl(`/api/sessions/${encodeURIComponent(sessionId)}/purge`, sourceId),
    jsonBody("POST", {}),
  );
}

export async function getSavedLists(): Promise<SavedListRecord[]> {
  const payload = await fetchJson("/api/lists");
  return Array.isArray(payload?.lists) ? payload.lists : [];
}

export async function getSavedList(id: string): Promise<SavedListRecord | null> {
  const payload = await fetchJson(`/api/lists/${encodeURIComponent(id)}`);
  return payload?.list ?? null;
}

export async function createSavedList(input: {
  name: string;
  pinned?: boolean;
  parentId?: string | null;
}): Promise<SavedListRecord> {
  const payload = await fetchJson("/api/lists", jsonBody("POST", input));
  return payload.list;
}

export async function updateSavedList(
  id: string,
  patch: { name?: string; pinned?: boolean; parentId?: string | null },
): Promise<SavedListRecord> {
  const payload = await fetchJson(`/api/lists/${encodeURIComponent(id)}`, jsonBody("PATCH", patch));
  return payload.list;
}

export async function deleteSavedList(
  id: string,
  deleteChats = false,
): Promise<any> {
  const query = deleteChats ? "?deleteChats=1" : "";
  return fetchJson(`/api/lists/${encodeURIComponent(id)}${query}`, { method: "DELETE" });
}

export async function addSavedListItem(
  listId: string,
  input: {
    kind: SavedListItemKind;
    chatId: string;
    messageId?: string;
    label: string;
  },
): Promise<SavedListItemRecord> {
  const payload = await fetchJson(
    `/api/lists/${encodeURIComponent(listId)}/items`,
    jsonBody("POST", input),
  );
  return payload.item;
}

export async function removeSavedListItem(listId: string, itemId: string): Promise<void> {
  await fetchJson(
    `/api/lists/${encodeURIComponent(listId)}/items/${encodeURIComponent(itemId)}`,
    { method: "DELETE" },
  );
}

export async function getSmartLists(): Promise<SmartListRecord[]> {
  const payload = await fetchJson("/api/smart-lists");
  return Array.isArray(payload?.smartLists) ? payload.smartLists : [];
}

export async function createSmartList(input: {
  name: string;
  pinned?: boolean;
  tokens?: Json[];
  freeText?: string;
  includeCold?: boolean;
  tagMatchMode?: "all" | "any";
}): Promise<SmartListRecord> {
  const payload = await fetchJson("/api/smart-lists", jsonBody("POST", input));
  return payload.smartList;
}

export async function updateSmartList(
  id: string,
  patch: {
    name?: string;
    pinned?: boolean;
    tokens?: Json[];
    freeText?: string;
    includeCold?: boolean;
    tagMatchMode?: "all" | "any";
  },
): Promise<SmartListRecord> {
  const payload = await fetchJson(
    `/api/smart-lists/${encodeURIComponent(id)}`,
    jsonBody("PATCH", patch),
  );
  return payload.smartList;
}

export async function deleteSmartList(id: string): Promise<void> {
  await fetchJson(`/api/smart-lists/${encodeURIComponent(id)}`, { method: "DELETE" });
}

async function archiveRequest(
  url: string,
  options: {
    file?: File;
    path?: string;
    validationMode?: "tolerant" | "strict";
    origin?: string;
    async?: boolean;
    password?: string;
  },
): Promise<any> {
  if (options.file) {
    const params = new URLSearchParams({
      validationMode: options.validationMode ?? "tolerant",
    });
    if (options.origin) params.set("origin", options.origin);
    if (options.async) params.set("async", "1");
    return fetchJson(`${url}?${params.toString()}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/octet-stream",
        "x-filename": encodeURIComponent(options.file.name || "archive.mbsksacc"),
        ...(options.password !== undefined
          ? { "x-backup-password": options.password }
          : {}),
      },
      body: options.file,
    });
  }
  return fetchJson(
    `${url}${options.async ? "?async=1" : ""}`,
    jsonBody("POST", {
      path: options.path,
      validationMode: options.validationMode ?? "tolerant",
      ...(options.origin ? { origin: options.origin } : {}),
      ...(options.password !== undefined ? { password: options.password } : {}),
    }),
  );
}

export async function previewArchive(options: {
  file?: File;
  path?: string;
  validationMode?: "tolerant" | "strict";
  password?: string;
}): Promise<any> {
  return archiveRequest("/api/archives/preview", options);
}

export async function importArchive(options: {
  file?: File;
  path?: string;
  validationMode?: "tolerant" | "strict";
  password?: string;
}): Promise<any> {
  const payload = await archiveRequest("/api/archives/import", {
    ...options,
    origin: "import",
    async: true,
  });
  if (payload?.job?.id) {
    const job = await waitForJob(payload.job.id);
    return job.result ?? {};
  }
  return payload;
}

export async function getUiPreferences(): Promise<UiPreferences> {
  const payload = await fetchJson<{ preferences?: UiPreferences }>("/api/preferences");
  return payload?.preferences ?? {};
}

export async function saveUiPreferences(preferences: UiPreferences): Promise<void> {
  await fetchJson("/api/preferences", jsonBody("PUT", preferences));
}

export async function exportLibraryArchive(body: Json): Promise<{ blob: Blob; filename: string }> {
  const response = await fetch("/api/export", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...(body as Record<string, unknown>), async: true }),
  });
  if (response.status === 202) {
    const payload = (await response.json()) as { job?: JobRecord };
    if (payload?.job?.id) {
      const job = await waitForJob(payload.job.id);
      return downloadJobFile(job.id);
    }
  }
  if (!response.ok) {
    const text = await response.text();
    let reason = response.statusText || `HTTP ${response.status}`;
    try {
      const parsed = JSON.parse(text);
      reason = parsed?.error || parsed?.message || reason;
    } catch {
      if (text) reason = text;
    }
    throw new Error(reason);
  }
  const blob = await response.blob();
  const encrypted =
    (body as Record<string, unknown>).encrypt === true ||
    typeof (body as Record<string, unknown>).password === "string";
  const extension =
    body.format === "mbsksacc" || !body.format
      ? encrypted
        ? "mbsksacc.enc"
        : "mbsksacc"
      : String(body.format);
  const fallback = `library-export.${extension}`;
  return {
    blob,
    filename: filenameFromDisposition(response.headers.get("Content-Disposition"), fallback),
  };
}

export async function exportSessionFile(
  sessionId: string,
  options: {
    format: string;
    profile?: string;
    includeSubagents?: boolean;
    sourceId?: string | null;
    deleteFromLibrary?: boolean;
    password?: string;
  },
): Promise<{ blob: Blob; filename: string }> {
  const params = new URLSearchParams({ format: options.format });
  if (options.format === "mbsksacc") {
    params.set("profile", options.password ? "compact" : options.profile || "readable");
  }
  if (options.password !== undefined) {
    params.set("encrypt", "1");
    params.set("password", options.password);
  }
  if (options.includeSubagents !== undefined) {
    params.set("includeSubagents", String(options.includeSubagents));
  }
  if (options.deleteFromLibrary) params.set("deleteFromLibrary", "true");
  params.set("async", "1");
  const url = scopedUrl(
    `/api/sessions/${encodeURIComponent(sessionId)}/export?${params.toString()}`,
    options.sourceId,
  );
  const response = await fetch(url);
  if (response.status === 202) {
    const payload = (await response.json()) as { job?: JobRecord };
    if (payload?.job?.id) {
      const job = await waitForJob(payload.job.id);
      return downloadJobFile(job.id);
    }
  }
  if (!response.ok) {
    const text = await response.text();
    let reason = `Export failed (HTTP ${response.status})`;
    try {
      const parsed = JSON.parse(text);
      reason = parsed?.error || parsed?.message || reason;
    } catch {
      if (text) reason = text;
    }
    throw new Error(reason);
  }
  const blob = await response.blob();
  return {
    blob,
    filename: filenameFromDisposition(
      response.headers.get("Content-Disposition"),
      `session.${options.format}`,
    ),
  };
}

export async function getJobs(): Promise<JobRecord[]> {
  const payload = await fetchJson("/api/jobs");
  return Array.isArray(payload?.jobs) ? payload.jobs : [];
}

export async function getJob(id: string): Promise<JobRecord> {
  const payload = await fetchJson(`/api/jobs/${encodeURIComponent(id)}`);
  return payload?.job as JobRecord;
}

export async function waitForJob(
  id: string,
  options: {
    pollMs?: number;
    onUpdate?: (job: JobRecord) => void;
  } = {},
): Promise<JobRecord> {
  const pollMs = options.pollMs ?? 300;
  // Poll in the background; the server runs the job in its SQLite queue.
  while (true) {
    const job = await getJob(id);
    options.onUpdate?.(job);
    if (job.status === "completed") return job;
    if (job.status === "failed") {
      throw new Error(job.error || job.message || "Job failed");
    }
    if (job.status === "canceled") throw new Error("Job canceled");
    if (job.status === "stalled") throw new Error("Job stalled");
    await new Promise((resolve) => setTimeout(resolve, pollMs));
  }
}

export async function downloadJobFile(
  id: string,
): Promise<{ blob: Blob; filename: string }> {
  const response = await fetch(`/api/jobs/${encodeURIComponent(id)}/download`);
  if (!response.ok) {
    const text = await response.text();
    let reason = response.statusText || `Download failed (HTTP ${response.status})`;
    try {
      const parsed = JSON.parse(text);
      reason = parsed?.error || parsed?.message || reason;
    } catch {
      if (text) reason = text;
    }
    throw new Error(reason);
  }
  const blob = await response.blob();
  return {
    blob,
    filename: filenameFromDisposition(
      response.headers.get("Content-Disposition"),
      "export.bin",
    ),
  };
}

export async function cancelJob(id: string): Promise<any> {
  return fetchJson(`/api/jobs/${encodeURIComponent(id)}`, { method: "DELETE" });
}

export async function retryJob(id: string): Promise<any> {
  return fetchJson(`/api/jobs/${encodeURIComponent(id)}/retry`, jsonBody("POST", {}));
}

export async function settleJob(id: string): Promise<any> {
  return fetchJson(`/api/jobs/${encodeURIComponent(id)}/settle`, jsonBody("POST", {}));
}

export function jobsEventsUrl(): string {
  return "/api/jobs/events";
}
