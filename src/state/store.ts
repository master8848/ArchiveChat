import { createSignal } from "solid-js";
import {
  bulkDelete as apiBulkDelete,
  cancelJob,
  deleteProject as apiDeleteProject,
  deleteSession as apiDeleteSession,
  downloadBlob,
  fetchJson,
  getConfig,
  getEventLogInfo,
  getJobs,
  getProjects,
  getProjectSessions,
  getSessionDetail,
  getSessionMetadata,
  getSources,
  getDbInfo,
  checkpointDb,
  jobsEventsUrl,
  openSource,
  patchSessionMetadata,
  purgeEvents,
  restoreSession,
  retryJob,
  scopedUrl,
  searchSessions,
  trashSession,
  purgeSession,
  vacuumDb,
} from "../api/client";
import type {
  ConfigResponse,
  JobRecord,
  PluginInfo,
  Project,
  ProjectSession,
  SessionDetail,
  SessionMetadata,
  SourceRegistration,
  StatusState,
} from "../types";

export type ThemeMode = "system" | "light" | "dark";
export const THEME_STORAGE_KEY = "ocv.theme";

const [config, setConfig] = createSignal<ConfigResponse | null>(null);
const [sources, setSources] = createSignal<SourceRegistration[]>([]);
const [activeSourceId, setActiveSourceId] = createSignal<string | null>(null);
const [themeMode, setThemeModeSignal] = createSignal<ThemeMode>(readThemeMode());
const [projects, setProjects] = createSignal<Project[]>([]);
const [projectsLoading, setProjectsLoading] = createSignal(false);
const [projectsError, setProjectsError] = createSignal<string | null>(null);
const [selectedProjectId, setSelectedProjectId] = createSignal<string | null>(null);
const [sessions, setSessions] = createSignal<ProjectSession[]>([]);
const [sessionsLoading, setSessionsLoading] = createSignal(false);
const [sessionsError, setSessionsError] = createSignal<string | null>(null);
const [sessionsHasMore, setSessionsHasMore] = createSignal(false);
const [sessionsTotal, setSessionsTotal] = createSignal<number | null>(null);
const [sessionsPage, setSessionsPage] = createSignal(1);
const [sessionQuery, setSessionQuery] = createSignal("");
const [sessionScope, setSessionScope] = createSignal("all");
const [globalSearch, setGlobalSearch] = createSignal(false);
const [selectedSessionId, setSelectedSessionId] = createSignal<string | null>(null);
const [sessionStack, setSessionStack] = createSignal<string[]>([]);
const [sessionDetail, setSessionDetail] = createSignal<SessionDetail | null>(null);
const [sessionDetailLoading, setSessionDetailLoading] = createSignal(false);
const [sessionDetailError, setSessionDetailError] = createSignal<string | null>(null);
const [sessionMetadata, setSessionMetadata] = createSignal<SessionMetadata | null>(null);
const [status, setStatus] = createSignal<StatusState | null>(null);
const [toast, setToast] = createSignal<string | null>(null);
const [selectMode, setSelectMode] = createSignal(false);
const [selectedProjectIds, setSelectedProjectIds] = createSignal<Set<string>>(new Set());
const [selectedSessionIds, setSelectedSessionIds] = createSignal<Set<string>>(new Set());
const [plugins, setPlugins] = createSignal<PluginInfo[]>([]);
const [libraryOpen, setLibraryOpen] = createSignal(false);
const [libraryTab, setLibraryTab] = createSignal<string>("packs");
const [pluginsOpen, setPluginsOpen] = createSignal(false);
const [jobs, setJobs] = createSignal<JobRecord[]>([]);
const [pluginsVersion, bumpPluginsVersion] = createSignal(0);

let toastTimer: ReturnType<typeof setTimeout> | null = null;
let jobSource: EventSource | null = null;
let mediaQuery: MediaQueryList | null = null;
let themeListenerAttached = false;
let initialized = false;
const SESSION_LIMIT = 50;

export function readThemeMode(): ThemeMode {
  try {
    const stored = localStorage.getItem(THEME_STORAGE_KEY);
    if (stored === "light" || stored === "dark" || stored === "system") return stored;
  } catch {
    /* ignore storage errors */
  }
  return "system";
}

function resolveTheme(mode: ThemeMode): "light" | "dark" {
  if (mode === "light" || mode === "dark") return mode;
  if (typeof window !== "undefined" && window.matchMedia) {
    return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }
  return "light";
}

function applyTheme(mode: ThemeMode, persist = true): void {
  if (typeof document === "undefined") return;
  const resolved = resolveTheme(mode);
  document.documentElement.dataset.theme = resolved;
  document.documentElement.dataset.themeMode = mode;
  document.documentElement.style.colorScheme = resolved;
  if (persist) {
    try {
      localStorage.setItem(THEME_STORAGE_KEY, mode);
    } catch {
      /* ignore */
    }
  }
}

export function setThemeMode(mode: ThemeMode): void {
  setThemeModeSignal(mode);
  applyTheme(mode);
}

export function cycleThemeMode(): void {
  const current = themeMode();
  const order: ThemeMode[] = ["system", "light", "dark"];
  setThemeMode(order[(order.indexOf(current) + 1) % order.length]);
}

export function initTheme(): void {
  applyTheme(themeMode(), false);
  if (!themeListenerAttached && typeof window !== "undefined" && window.matchMedia) {
    mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
    mediaQuery.addEventListener?.("change", () => {
      if (themeMode() === "system") applyTheme("system", false);
    });
    themeListenerAttached = true;
  }
}

export function notify(message: string): void {
  setToast(message);
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => setToast(null), 4200);
}

export function dismissToast(): void {
  setToast(null);
  if (toastTimer) clearTimeout(toastTimer);
}

export function activeCapabilities() {
  const cfg = config();
  if (activeSourceId() === null) return cfg?.capabilities ?? {};
  const source = sources().find((item) => item.id === activeSourceId());
  return source?.capabilities ?? (source?.id === cfg?.sourceId ? cfg?.capabilities : undefined) ?? {};
}

export function activeSource(): SourceRegistration | null {
  const id = activeSourceId();
  if (!id) return null;
  return sources().find((source) => source.id === id) ?? null;
}

export async function loadConfig(): Promise<void> {
  try {
    const cfg = await getConfig();
    setConfig(cfg);
    if (!sources().length && Array.isArray(cfg.sources)) {
      setSources(cfg.sources);
    }
  } catch (error) {
    notify(`Failed to load config: ${(error as Error).message}`);
  }
}

export async function loadSources(): Promise<void> {
  try {
    const payload = await getSources(config() ?? undefined);
    setSources(payload.sources);
    if (activeSourceId() === null && payload.activeSourceId && sources().some((s) => s.id === payload.activeSourceId)) {
      setActiveSourceId(payload.activeSourceId);
    }
  } catch (error) {
    notify(`Failed to load sources: ${(error as Error).message}`);
  }
}

export async function loadProjects(): Promise<void> {
  setProjectsLoading(true);
  setProjectsError(null);
  try {
    const list = await getProjects(activeSourceId());
    setProjects(list);
  } catch (error) {
    setProjects([]);
    setProjectsError((error as Error).message);
  } finally {
    setProjectsLoading(false);
  }
}

export async function switchSource(id: string | null): Promise<void> {
  if (id === activeSourceId()) return;
  setActiveSourceId(id);
  setSelectedProjectId(null);
  setSelectedSessionId(null);
  setSessionStack([]);
  setSessionDetail(null);
  setSessionMetadata(null);
  setSessions([]);
  setProjects([]);
  await loadProjects();
  const url = new URL(window.location.href);
  if (id) url.searchParams.set("source", id);
  else url.searchParams.delete("source");
  window.history.replaceState(null, "", url.toString());
}

export async function openSourcePath(path: string, vendor?: string): Promise<void> {
  try {
    setStatus({ label: "Opening source…" });
    const result = await openSource(path, vendor);
    await loadSources();
    const nextId = result?.source?.id ?? result?.activeSourceId ?? activeSourceId();
    if (nextId) {
      setActiveSourceId(nextId);
      await loadProjects();
    }
    notify(`Opened source ${result?.source?.label || result?.source?.path || path}`);
  } catch (error) {
    notify(`Open source failed: ${(error as Error).message}`);
  } finally {
    setStatus(null);
  }
}

export async function readInitialSourceFromUrl(): Promise<void> {
  const url = new URL(window.location.href);
  const id = url.searchParams.get("source");
  if (id && sources().some((source) => source.id === id)) {
    setActiveSourceId(id);
  }
}

export async function loadSessions(options: { reset?: boolean; append?: boolean } = {}): Promise<void> {
  const reset = options.reset !== false && !options.append;
  setSessionsLoading(true);
  setSessionsError(null);
  try {
    const projectId = selectedProjectId();
    const query = sessionQuery().trim();
    const page = reset ? 1 : sessionsPage() + 1;
    let result;
    if (projectId && !globalSearch()) {
      result = await getProjectSessions(
        projectId,
        {
          sourceId: activeSourceId(),
          page,
          limit: SESSION_LIMIT,
          query,
          scope: sessionScope(),
        },
        projects(),
      );
    } else {
      result = await searchSessions(
        {
          sourceId: activeSourceId(),
          query,
          scope: sessionScope(),
          page,
          limit: SESSION_LIMIT,
        },
        projects(),
      );
    }
    setSessions((prev) => (reset ? result.sessions : dedupeSessions([...prev, ...result.sessions])));
    setSessionsPage(page);
    setSessionsHasMore(result.hasMore);
    setSessionsTotal(result.total);
  } catch (error) {
    if (reset) setSessions([]);
    setSessionsError((error as Error).message);
  } finally {
    setSessionsLoading(false);
  }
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

export async function loadMoreSessions(): Promise<void> {
  if (sessionsLoading() || !sessionsHasMore()) return;
  await loadSessions({ append: true });
}

export async function selectProject(projectId: string | null): Promise<void> {
  setSelectedProjectId(projectId);
  setSelectedSessionId(null);
  setSessionDetail(null);
  setSessionMetadata(null);
  setSessionStack([]);
  if (projectId) {
    setGlobalSearch(false);
    setSessions([]);
    await loadSessions({ reset: true });
  } else {
    setSessions([]);
    setSessionsTotal(null);
    setSessionsHasMore(false);
  }
}

export async function runSearch(query: string): Promise<void> {
  setSessionQuery(query);
  if (!query.trim()) {
    if (selectedProjectId()) {
      setGlobalSearch(false);
      await loadSessions({ reset: true });
    } else {
      setSessions([]);
      setSessionsTotal(null);
      setSessionsHasMore(false);
    }
    return;
  }
  setGlobalSearch(true);
  await loadSessions({ reset: true });
}

export async function refreshSessions(): Promise<void> {
  await loadProjects();
  if (selectedProjectId() || globalSearch()) await loadSessions({ reset: true });
}

export async function selectSession(sessionId: string | null, push = true): Promise<void> {
  if (!sessionId) {
    setSelectedSessionId(null);
    setSessionDetail(null);
    setSessionMetadata(null);
    setSessionDetailError(null);
    return;
  }
  if (push && selectedSessionId() && selectedSessionId() !== sessionId) {
    setSessionStack((stack) => [...stack, selectedSessionId()!]);
  }
  setSelectedSessionId(sessionId);
  await loadSessionDetail(sessionId);
}

export async function loadSessionDetail(sessionId: string): Promise<void> {
  setSessionDetailLoading(true);
  setSessionDetailError(null);
  try {
    const detail = await getSessionDetail(sessionId, activeSourceId());
    if (selectedSessionId() !== sessionId) return;
    setSessionDetail(detail);
  } catch (error) {
    setSessionDetail(null);
    setSessionDetailError((error as Error).message);
  } finally {
    setSessionDetailLoading(false);
  }
  void loadMetadataFor(sessionId);
}

export async function loadMetadataFor(sessionId: string): Promise<void> {
  try {
    const payload = await getSessionMetadata(sessionId, activeSourceId());
    if (selectedSessionId() === sessionId) setSessionMetadata(payload.metadata ?? {});
  } catch {
    if (selectedSessionId() === sessionId) setSessionMetadata(null);
  }
}

export async function navigateBack(): Promise<void> {
  const stack = sessionStack();
  if (!stack.length) return;
  const previous = stack[stack.length - 1];
  setSessionStack(stack.slice(0, -1));
  await selectSession(previous, false);
}

export async function updateSessionMetadata(
  sessionId: string,
  patch: SessionMetadata,
): Promise<void> {
  try {
    const payload = await patchSessionMetadata(sessionId, patch, activeSourceId());
    setSessionMetadata(payload.metadata ?? { ...(sessionMetadata() ?? {}), ...patch });
    setSessions((list) =>
      list.map((session) =>
        session.id === sessionId
          ? {
              ...session,
              starred: Boolean(payload.metadata?.starred ?? patch.starred ?? session.starred),
              pinned: Boolean(payload.metadata?.pinned ?? patch.pinned ?? session.pinned),
              hidden: Boolean(payload.metadata?.hidden ?? patch.hidden ?? session.hidden),
              trashed: Boolean(payload.metadata?.trashed ?? patch.trashed ?? session.trashed),
              tags: Array.isArray(payload.metadata?.tags)
                ? payload.metadata!.tags!
                : Array.isArray(patch.tags)
                  ? patch.tags
                  : session.tags,
            }
          : session,
      ),
    );
  } catch (error) {
    notify(`Metadata update failed: ${(error as Error).message}`);
  }
}

export async function moveSessionToTrash(sessionId: string): Promise<void> {
  try {
    const payload = await trashSession(sessionId, activeSourceId());
    setSessionMetadata(payload?.metadata ?? { ...(sessionMetadata() ?? {}), trashed: true });
    setSessions((list) =>
      list.map((s) => (s.id === sessionId ? { ...s, trashed: true } : s)),
    );
    notify("Session moved to trash");
  } catch (error) {
    notify(`Trash failed: ${(error as Error).message}`);
  }
}

export async function restoreSessionFromTrash(sessionId: string): Promise<void> {
  try {
    const payload = await restoreSession(sessionId, activeSourceId());
    setSessionMetadata(payload?.metadata ?? { ...(sessionMetadata() ?? {}), trashed: false });
    setSessions((list) =>
      list.map((s) => (s.id === sessionId ? { ...s, trashed: false, hidden: false } : s)),
    );
    notify("Session restored");
  } catch (error) {
    notify(`Restore failed: ${(error as Error).message}`);
  }
}

export async function purgeSessionCompletely(sessionId: string): Promise<void> {
  if (!window.confirm("Purge this session permanently? This cannot be undone.")) return;
  try {
    await purgeSession(sessionId, activeSourceId());
    setSessions((list) => list.filter((s) => s.id !== sessionId));
    if (selectedSessionId() === sessionId) {
      setSelectedSessionId(null);
      setSessionDetail(null);
      setSessionMetadata(null);
    }
    notify("Session purged");
  } catch (error) {
    notify(`Purge failed: ${(error as Error).message}`);
  }
}

export function toggleSelectMode(force?: boolean): void {
  const next = force ?? !selectMode();
  setSelectMode(next);
  if (!next) clearSelection();
}

export function clearSelection(): void {
  setSelectedProjectIds(new Set<string>());
  setSelectedSessionIds(new Set<string>());
}

export function toggleProjectSelection(projectId: string): void {
  const next = new Set(selectedProjectIds());
  if (next.has(projectId)) next.delete(projectId);
  else next.add(projectId);
  setSelectedProjectIds(next);
}

export function toggleSessionSelection(sessionId: string): void {
  const next = new Set(selectedSessionIds());
  if (next.has(sessionId)) next.delete(sessionId);
  else next.add(sessionId);
  setSelectedSessionIds(next);
}

export function selectAllProjects(selected: boolean): void {
  setSelectedProjectIds(selected ? new Set(projects().map((project) => project.id)) : new Set<string>());
}

export function selectAllSessions(selected: boolean): void {
  setSelectedSessionIds(selected ? new Set(sessions().map((session) => session.id)) : new Set<string>());
}

export function hasBulkActions(): boolean {
  pluginsVersion();
  return (window.OCV?.listBulkActions?.() ?? []).length > 0;
}

export async function loadPlugins(): Promise<void> {
  try {
    const payload = await fetchJson<{ plugins?: string[] }>("/api/plugins");
    const files = Array.isArray(payload?.plugins) ? payload.plugins : [];
    for (const file of files) {
      await new Promise<void>((resolve) => {
        const script = document.createElement("script");
        script.src = `/plugins/${encodeURIComponent(file)}`;
        script.onload = () => resolve();
        script.onerror = () => resolve();
        document.head.appendChild(script);
      });
    }
    window.OCV?._activateAll?.();
    window.OCV?._markReady?.();
    setPlugins(window.OCV?.list?.() ?? []);
    bumpPluginsVersion((n) => n + 1);
  } catch (error) {
    console.warn("Failed to load plugins:", error);
  }
}

export async function loadJobs(): Promise<JobRecord[]> {
  try {
    const list = await getJobs();
    setJobs(list);
    return list;
  } catch {
    return [];
  }
}

export function startJobsStream(): void {
  if (jobSource || typeof EventSource === "undefined") return;
  jobSource = new EventSource(jobsEventsUrl());
  jobSource.addEventListener("job", (event) => {
    try {
      const data = JSON.parse((event as MessageEvent).data);
      const job: JobRecord | undefined = data?.job;
      if (!job) return;
      setJobs((prev) => {
        const index = prev.findIndex((item) => item.id === job.id);
        if (index < 0) return [job, ...prev];
        const next = [...prev];
        next[index] = job;
        return next;
      });
      if (job.status === "completed" || job.status === "failed" || job.status === "canceled") {
        setStatus((current) => (current && current.jobId === job.id ? null : current));
        if (job.status === "completed") notify(`Job completed: ${job.type}`);
        else if (job.status === "failed") notify(`Job failed: ${job.error ?? job.type}`);
        else notify("Job canceled");
      }
    } catch {
      /* ignore malformed event */
    }
  });
  jobSource.onerror = () => {
    // EventSource reconnects automatically; nothing to do.
  };
}

export function stopJobsStream(): void {
  jobSource?.close();
  jobSource = null;
}

export async function cancelJobById(id: string): Promise<void> {
  try {
    const payload = await cancelJob(id);
    const job = payload?.job as JobRecord | undefined;
    if (job) setJobs((prev) => prev.map((item) => (item.id === job.id ? job : item)));
    notify("Job canceled");
  } catch (error) {
    notify(`Cancel failed: ${(error as Error).message}`);
  }
}

export async function retryJobById(id: string): Promise<void> {
  try {
    const payload = await retryJob(id);
    const job = payload?.job as JobRecord | undefined;
    if (job) setJobs((prev) => prev.map((item) => (item.id === job.id ? job : item)));
    notify("Job retried");
  } catch (error) {
    notify(`Retry failed: ${(error as Error).message}`);
  }
}

export function installPluginHost(): void {
  const OCV = window.OCV;
  if (!OCV) return;
  const host = {
    getActiveSourceId: () => activeSourceId(),
    getSources: () => sources().map((source) => ({ ...source })),
    getProjects: () =>
      projects().map((project) => ({
        id: project.id,
        name: project.name,
        worktree: project.worktree,
      })),
    getSessions: () =>
      sessions().map((session) => ({
        id: session.id,
        title: session.title,
        projectId: session.projectId,
      })),
    getSelection: () => ({
      projectIds: [...selectedProjectIds()],
      sessionIds: [...selectedSessionIds()],
    }),
    clearSelection: () => clearSelection(),
    download: (filename: string, content: Blob | string | ArrayBuffer, mime?: string) => {
      const blob =
        content instanceof Blob
          ? content
          : new Blob([content as BlobPart], mime ? { type: mime } : undefined);
      downloadBlob(blob, filename, mime);
    },
    createZip: (entries: any[]) => OCV.helpers?.createZip(entries),
    dbInfo: () => getDbInfo(activeSourceId()),
    eventLogInfo: () => getEventLogInfo(activeSourceId()),
    purgeEvents: () => purgeEvents(activeSourceId()),
    vacuum: async (mode = "full", mb = 200, sourceId?: string | null) => {
      return fetchJson(scopedUrl("/api/vacuum", sourceId ?? activeSourceId()), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode, mb }),
      });
    },
    checkpoint: () => checkpointDb(activeSourceId()),
    notify: (message: string) => notify(String(message)),
    setStatus: (label: string) => setStatus({ label }),
    setProgress: (current: number, total: number, label?: string) =>
      setStatus({ label, current, total }),
    clearStatus: () => setStatus(null),
    refresh: () => {
      void refreshSessions();
    },
    render: () => bumpPluginsVersion((n) => n + 1),
    onPluginsChanged: () => {
      const listed = OCV.list?.() ?? [];
      setPlugins(listed);
      if (!hasBulkActions()) clearSelection();
      bumpPluginsVersion((n) => n + 1);
    },
    api: {
      getProjectSessions: async (projectId: string) => {
        const items: any[] = [];
        let page = 1;
        while (true) {
          const payload = await fetchJson(
            scopedUrl(
              `/api/projects/${encodeURIComponent(projectId)}/sessions?page=${page}&limit=200`,
              activeSourceId(),
            ),
          );
          const batch = Array.isArray(payload?.sessions) ? payload.sessions : [];
          items.push(...batch);
          const total = Number(payload?.total);
          if (!Number.isFinite(total) || items.length >= total || batch.length === 0 || page > 100) break;
          page += 1;
        }
        return items;
      },
      getSessionDetail: (sessionId: string) =>
        fetchJson(scopedUrl(`/api/sessions/${encodeURIComponent(sessionId)}`, activeSourceId())),
      deleteProject: (id: string) => apiDeleteProject(id, activeSourceId()),
      deleteSession: (id: string) => apiDeleteSession(id, activeSourceId()),
      getSessionMetadata: (sessionId: string) =>
        getSessionMetadata(sessionId, activeSourceId()),
      patchSessionMetadata: (sessionId: string, patch: SessionMetadata) =>
        patchSessionMetadata(sessionId, patch, activeSourceId()),
      trashSession: (sessionId: string) => trashSession(sessionId, activeSourceId()),
      restoreSession: (sessionId: string) => restoreSession(sessionId, activeSourceId()),
      purgeSession: (sessionId: string) => purgeSession(sessionId, activeSourceId()),
      cleanupPreview: (body: any) =>
        fetchJson("/api/cleanup/preview", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }),
      movePreflight: (body: any) =>
        fetchJson("/api/move/preflight", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }),
      moveExecute: (body: any) =>
        fetchJson("/api/move", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }),
      bulkDelete: (projectIds: string[], sessionIds: string[]) =>
        apiBulkDelete(projectIds, sessionIds, activeSourceId()),
    },
  };
  OCV._registerHost?.(host);
}

export async function initApp(): Promise<void> {
  if (initialized) return;
  initialized = true;
  initTheme();
  installPluginHost();
  await loadConfig();
  await loadSources();
  await readInitialSourceFromUrl();
  await loadPlugins();
  await loadProjects();
  startJobsStream();
}

export {
  config,
  sources,
  activeSourceId,
  themeMode,
  projects,
  projectsLoading,
  projectsError,
  selectedProjectId,
  sessions,
  sessionsLoading,
  sessionsError,
  sessionsHasMore,
  sessionsTotal,
  sessionQuery,
  sessionScope,
  globalSearch,
  selectedSessionId,
  sessionStack,
  sessionDetail,
  sessionDetailLoading,
  sessionDetailError,
  sessionMetadata,
  status,
  toast,
  selectMode,
  selectedProjectIds,
  selectedSessionIds,
  plugins,
  pluginsVersion,
  libraryOpen,
  libraryTab,
  pluginsOpen,
  jobs,
  setLibraryOpen,
  setLibraryTab,
  setPluginsOpen,
  setSessionScope,
  setSelectedProjectId,
  setSessionQuery,
  setSessions,
  setSessionDetail,
  setSessionMetadata,
  setStatus,
  setSessionDetailError,
};
