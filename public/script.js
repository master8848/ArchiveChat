const state = {
  projects: [],
  projectsLoading: false,
  projectsError: null,

  selectedProjectId: null,
  sessions: [],
  sessionsLoading: false,
  sessionsLoadingMore: false,
  sessionsError: null,
  sessionsPage: 1,
  sessionsLimit: 50,
  sessionsHasMore: false,
  sessionsTotal: null,
  sessionsQuery: "",
  sessionsScope: "all",

  selectedSessionId: null,
  sessionLoading: false,
  sessionError: null,
  sessionData: null,
  messages: [],
  events: [],
  branches: [],
  messageOutlineCollapsed: false,
  sessionStack: [],
  exportMenuOpen: false,
  includeSubagents: true,
  selectMode: false,
  selectedProjectIds: new Set(),
  selectedSessionIds: new Set(),
  pluginsOpen: false,
  libraryOpen: false,
  libraryLoading: false,
  libraryError: null,
  archives: { packs: [], stats: null },
  sessionMeta: null,
  cleanupPresets: [],
  cleanupPreview: null,
  cleanupError: null,
  libraryTab: "packs",
  movePreflight: null,
  moveResult: null,
  moveError: null,
  jobs: [],
  retention: { days: 7, records: [], packs: [] },
  audits: [],
  jobStream: null,

  sources: [],
  activeSourceId: null,
  configWrite: false,
  configCapabilities: {},
  configLibrary: null,
  writeEnabled: false,
  editMode: false,
  capabilities: {},
  vendor: null,
  vendorLabel: null,

  themePreference: "system",
  status: null,
};

const el = {
  projects: document.getElementById("projects-panel"),
  sessions: document.getElementById("sessions-panel"),
  messages: document.getElementById("messages-panel"),
  bulkBar: document.getElementById("bulk-bar"),
  statusToast: document.getElementById("status-toast"),
  modal: document.getElementById("modal-root"),
  dropOverlay: document.getElementById("drop-overlay"),
};

const THEME_ORDER = ["system", "light", "dark"];
const LEGACY_EXPORT_FORMATS = [
  { id: "md", label: "Markdown (.md)", hint: "legacy" },
  { id: "json", label: "JSON (.json)", hint: "legacy" },
  { id: "html", label: "HTML (.html)", hint: "legacy" },
];

let projectsRequestId = 0;
let sessionsRequestId = 0;
let sessionRequestId = 0;
let sessionsSearchDebounceTimer = null;
let noticeTimer = null;
let dragDepth = 0;

function escapeHtml(value) {
  return window.OCVTranscript?.escapeHtml?.(value) ?? String(value ?? "");
}

function parseTimestamp(value) {
  return window.OCVTranscript?.parseTimestamp?.(value) ?? null;
}

function timeAgo(timestamp) {
  return window.OCVTranscript?.timeAgo?.(timestamp) ?? "unknown";
}

function formatDate(timestamp) {
  return window.OCVTranscript?.formatDate?.(timestamp) ?? "Unknown";
}

function shortDate(timestamp) {
  return window.OCVTranscript?.shortDate?.(timestamp) ?? "";
}

function toDisplayString(value) {
  return window.OCVTranscript?.toDisplayString?.(value) ?? String(value ?? "");
}

function truncate(str, len) {
  const value = String(str ?? "");
  if (value.length <= len) return value;
  return `${value.slice(0, Math.max(0, len - 1))}…`;
}

function pathBasename(path) {
  const clean = String(path ?? "").trim();
  if (!clean) return "Unknown";
  const parts = clean.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] || "Unknown";
}

function formatBytes(bytes) {
  const num = Number(bytes);
  if (!Number.isFinite(num) || num < 0) return "—";
  if (num < 1024) return `${num} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = num / 1024;
  let index = 0;
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024;
    index += 1;
  }
  return `${value.toFixed(value >= 10 ? 0 : 1)} ${units[index]}`;
}

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

function appendSourceParam(url) {
  const sourceId = state.activeSourceId;
  if (!sourceId || /[?&]source=/.test(url)) return url;
  const scoped = /^\/api\/(projects|sessions|search|parts|assets|events|db|export)/;
  if (!scoped.test(url)) return url;
  return `${url}${url.includes("?") ? "&" : "?"}source=${encodeURIComponent(sourceId)}`;
}

function activeSource() {
  return (
    state.sources.find((source) => String(source?.id ?? "") === String(state.activeSourceId ?? "")) ||
    null
  );
}

function applyActiveSourceState() {
  const source = activeSource();
  const sourceCaps =
    source?.capabilities && typeof source.capabilities === "object" ? source.capabilities : null;
  state.capabilities = { ...(sourceCaps || state.configCapabilities || {}) };
  if (source) {
    state.vendor = source.vendor ? String(source.vendor) : state.vendor;
    state.vendorLabel = source.label ? String(source.label) : state.vendor;
  }
  const writable = source
    ? sourceCaps?.write === true && !source.readOnly
    : state.configCapabilities?.write !== false;
  state.writeEnabled = Boolean(state.configWrite && writable);
  if (!state.writeEnabled) state.editMode = false;
}

function storedThemePreference() {
  try {
    const raw = localStorage.getItem("ocv.theme");
    return THEME_ORDER.includes(raw) ? raw : null;
  } catch {
    return null;
  }
}

function resolveTheme(pref) {
  if (pref === "light" || pref === "dark") return pref;
  const prefersDark =
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-color-scheme: dark)").matches;
  return prefersDark ? "dark" : "light";
}

function updateThemeButtons() {
  const pref = state.themePreference;
  const icon = pref === "dark" ? "☾" : pref === "light" ? "☀" : "◐";
  const label = pref === "dark" ? "Dark" : pref === "light" ? "Light" : "System";
  for (const button of document.querySelectorAll('[data-action="cycle-theme"]')) {
    button.textContent = icon;
    button.title = `Theme: ${label} (click to change)`;
    button.setAttribute("aria-label", `Theme: ${label}. Click to change theme.`);
  }
}

function applyThemePreference(pref, options = {}) {
  const next = THEME_ORDER.includes(pref) ? pref : "system";
  const resolved = resolveTheme(next);
  const root = document.documentElement;
  root.dataset.theme = resolved;
  root.dataset.themePreference = next;
  root.style.colorScheme = resolved;
  state.themePreference = next;
  if (options.persist !== false) {
    try {
      localStorage.setItem("ocv.theme", next);
    } catch {
      /* storage unavailable */
    }
  }
  updateThemeButtons();
}

function initTheme() {
  const initial = storedThemePreference() || document.documentElement.dataset.themePreference || "system";
  applyThemePreference(initial, { persist: false });
  if (typeof window.matchMedia !== "function") return;
  const media = window.matchMedia("(prefers-color-scheme: dark)");
  const onChange = () => {
    if (state.themePreference === "system") applyThemePreference("system", { persist: false });
  };
  if (typeof media.addEventListener === "function") media.addEventListener("change", onChange);
  else if (typeof media.addListener === "function") media.addListener(onChange);
}

function cycleThemePreference() {
  const index = THEME_ORDER.indexOf(state.themePreference);
  const next = THEME_ORDER[(index + 1) % THEME_ORDER.length];
  applyThemePreference(next);
}

function notify(message) {
  state.status = { label: message, notice: true };
  renderStatus();
  if (noticeTimer) clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => {
    noticeTimer = null;
    if (state.status?.notice) {
      state.status = null;
      renderStatus();
    }
  }, 4200);
}

function renderStatus() {
  if (!el.statusToast) return;
  const status = state.status;
  if (!status || (!status.label && status.current === undefined)) {
    el.statusToast.hidden = true;
    el.statusToast.innerHTML = "";
    return;
  }
  const { label = "", current, total } = status;
  let progressHtml = "";
  if (typeof current === "number" && typeof total === "number" && total > 0) {
    const pct = Math.max(0, Math.min(100, Math.round((current / total) * 100)));
    progressHtml = `<div class="status-progress"><div class="status-progress-fill" style="width:${pct}%"></div></div><div class="status-count">${current} / ${total}</div>`;
  }
  el.statusToast.hidden = false;
  el.statusToast.classList.toggle("is-notice", Boolean(status.notice));
  el.statusToast.innerHTML = `<span class="status-spinner" aria-hidden="true"></span><div class="status-body"><div class="status-label">${escapeHtml(label || "Working…")}</div>${progressHtml}</div>`;
}

function firstArray(candidates) {
  for (const candidate of candidates) {
    if (Array.isArray(candidate)) return candidate;
  }
  return [];
}

function extractProjects(payload) {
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

function extractSessions(payload) {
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

function extractMessages(payload) {
  return firstArray([
    payload?.messages,
    payload?.session?.messages,
    payload?.data?.messages,
    payload?.data?.session?.messages,
    payload,
  ]);
}

function extractEvents(payload) {
  return firstArray([payload?.events, payload?.data?.events, payload?.session?.events]);
}

function extractSubagents(payload) {
  return firstArray([payload?.subagents, payload?.data?.subagents, payload?.session?.subagents]);
}

function normalizeProject(item, index) {
  const worktree = item?.worktree_path ?? item?.worktreePath ?? item?.worktree ?? item?.path ?? "";
  const id = String(
    item?.id ?? item?.project_id ?? item?.projectId ?? item?.uuid ?? worktree ?? `project-${index}`,
  );
  return {
    raw: item,
    id,
    name:
      item?.name ?? item?.project_name ?? item?.projectName ?? item?.title ?? pathBasename(worktree),
    worktree,
    iconColor: item?.icon_color ?? item?.iconColor ?? null,
    updatedAt: parseTimestamp(
      item?.time_updated ?? item?.updated_at ?? item?.updatedAt ?? item?.last_updated,
    ),
  };
}

function normalizeSession(item, index) {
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
  const project = state.projects.find((entry) => entry.id === String(projectId));
  const projectWorktree =
    item?.project_worktree ?? item?.projectWorktree ?? project?.worktree ?? null;
  return {
    raw: item,
    id,
    projectId: projectId === null || projectId === undefined ? null : String(projectId),
    projectName: item?.project_name ?? item?.projectName ?? project?.name ?? null,
    projectWorktree,
    title: item?.title ?? item?.name ?? item?.session_title ?? item?.sessionTitle ?? "Untitled",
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
    tags: Array.isArray(item?.tags)
      ? item.tags.filter((tag) => typeof tag === "string")
      : [],
    lifecycle: item?.lifecycle ?? null,
    hidden: Boolean(item?.hidden),
    trashed: Boolean(item?.trashed),
  };
}

function extractTokenCount(item) {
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
  return (
    (Number.isFinite(inputTokens) ? inputTokens : 0) +
    (Number.isFinite(outputTokens) ? outputTokens : 0)
  );
}

function normalizeMessageParts(item) {
  const parts = item?.parts ?? item?.content ?? item?.blocks ?? item?.message;
  if (Array.isArray(parts)) {
    return parts.map((part) => {
      if (typeof part === "string") return { type: "text", text: part };
      if (part && typeof part === "object") return part;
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

function normalizeOrdinal(value) {
  const num = Number(value);
  return Number.isFinite(num) ? num : undefined;
}

function normalizeMessage(item, index) {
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
      time_created: timeCreated,
      time_updated: timeUpdated,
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
    raw: item,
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

function normalizeEvents(rawEvents) {
  const list = Array.isArray(rawEvents) ? rawEvents : [];
  return list
    .map((event, index) => {
      if (!event || typeof event !== "object") return null;
      const ts = parseTimestamp(
        event.time_created ?? event.createdAt ?? event.created_at ?? event.timestamp,
      );
      return {
        ...event,
        _type: "event",
        id: String(event.id ?? `event-${index}`),
        ordinal: normalizeOrdinal(event.ordinal),
        time_created: ts ?? event.time_created ?? null,
        timestamp: ts ?? null,
      };
    })
    .filter(Boolean);
}

function appendSubagentRefs(messages, subagents) {
  const list = Array.isArray(subagents) ? subagents : [];
  if (!list.length) return messages;
  const existing = new Set(
    messages.filter((item) => item?._type === "subagent").map((item) => String(item.id)),
  );
  const combined = [...messages];
  let ordinal = combined.length;
  for (const subagent of list) {
    const id = String(subagent?.id ?? subagent?.session_id ?? subagent?.sessionId ?? "");
    if (!id || existing.has(id)) continue;
    existing.add(id);
    combined.push({ ...subagent, _type: "subagent", id, ordinal: ordinal++ });
  }
  return combined;
}

function getSelectedProject() {
  return state.projects.find((project) => project.id === state.selectedProjectId) || null;
}

function getSelectedSession() {
  return state.sessions.find((session) => session.id === state.selectedSessionId) || null;
}

function hasBulkActions() {
  return (window.OCV?.listBulkActions?.() ?? []).length > 0;
}

function libraryPackCount() {
  if (Array.isArray(state.archives.packs) && state.archives.packs.length > 0) {
    return state.archives.packs.length;
  }
  const configured = Number(state.configLibrary?.packs);
  return Number.isFinite(configured) ? configured : null;
}

function buildThemeButtonHtml() {
  const pref = state.themePreference;
  const icon = pref === "dark" ? "☾" : pref === "light" ? "☀" : "◐";
  const label = pref === "dark" ? "Dark" : pref === "light" ? "Light" : "System";
  return `<button class="header-btn theme-toggle" data-action="cycle-theme" title="Theme: ${escapeHtml(label)} (click to change)" aria-label="Theme: ${escapeHtml(label)}">${icon}</button>`;
}

function buildSourceSelectorHtml() {
  const active = activeSource();
  const options = state.sources.length
    ? state.sources
        .map((source) => {
          const id = String(source?.id ?? "");
          const parts = [source?.label || source?.vendor || id];
          if (source?.kind === "library") parts.push("library");
          if (source?.kind === "archive") parts.push("archive");
          if (source?.available === false) parts.push("unavailable");
          const selected = id === String(state.activeSourceId ?? "") ? " selected" : "";
          const disabled = source?.available === false ? " disabled" : "";
          return `<option value="${escapeHtml(id)}"${selected}${disabled}>${escapeHtml(parts.join(" · "))}</option>`;
        })
        .join("")
    : `<option value="">No sources detected</option>`;
  const dotClass = active?.available === false ? "unavailable" : active ? "available" : "";
  const title = active?.error ? ` title="${escapeHtml(active.error)}"` : "";
  return `<div class="source-selector-bar"><span class="source-dot ${dotClass}"${title}></span><select class="source-select" data-action="select-source" aria-label="Active source"${state.sources.length ? "" : " disabled"}>${options}</select></div>`;
}

function buildProjectsQuickActions() {
  const plugins = window.OCV?.list?.() ?? [];
  const packCount = libraryPackCount();
  const libraryLabel = packCount !== null ? `Library (${packCount})` : "Library";
  const canEdit = state.writeEnabled && state.editMode;
  const canReclaim =
    canEdit && (state.capabilities.vacuum !== false || state.capabilities.checkpoint !== false);
  return `<div class="projects-quick-actions">
    <button class="header-btn ${state.libraryOpen ? "active" : ""}" data-action="open-library">${escapeHtml(libraryLabel)}</button>
    ${state.writeEnabled ? `<button class="header-btn ${state.editMode ? "active" : ""}" data-action="toggle-edit-mode">${state.editMode ? "Editing" : "Edit"}</button>` : ""}
    ${canReclaim ? `<button class="header-btn" data-action="vacuum-db">Reclaim</button>` : ""}
    ${hasBulkActions() ? `<button class="header-btn ${state.selectMode ? "active" : ""}" data-action="toggle-select-mode">${state.selectMode ? "Done" : "Select"}</button>` : ""}
    <button class="header-btn ${state.pluginsOpen ? "active" : ""}" data-action="toggle-plugins">Plugins${plugins.length ? ` (${plugins.length})` : ""}</button>
  </div>`;
}

function buildProjectsHeaderHtml() {
  const readOnly = !state.writeEnabled || state.capabilities.write !== true;
  const vendor = state.vendorLabel || state.vendor || "local";
  return `<div class="panel-header">
    <div class="projects-header-top">
      <div style="min-width:0;">
        <h2 class="panel-title">Projects</h2>
        <div class="panel-subtitle">${state.projects.length} total · ${escapeHtml(vendor)}${readOnly ? ' <span class="ro-badge">read-only</span>' : ""}</div>
      </div>
      ${buildThemeButtonHtml()}
    </div>
    ${buildSourceSelectorHtml()}
    ${buildProjectsQuickActions()}
  </div>`;
}

function buildProjectRowInner(project) {
  const titleDate = project.updatedAt ? formatDate(project.updatedAt) : "Unknown";
  const relativeTime = timeAgo(project.updatedAt);
  const compactDate = shortDate(project.updatedAt);
  const displayTime = compactDate ? `${compactDate} · ${relativeTime}` : relativeTime;
  return `<div class="project-top">
      <span class="dot" style="background:${safeColor(project.iconColor)}"></span>
      <span class="project-name" title="${escapeHtml(project.name)}">${escapeHtml(project.name)}</span>
      <span class="project-time" title="${escapeHtml(titleDate)}">${escapeHtml(displayTime)}</span>
    </div>
    <div class="project-path" title="${escapeHtml(project.worktree || "")}">${escapeHtml(truncate(project.worktree || "(no worktree path)", 44))}</div>`;
}

function safeColor(color) {
  if (typeof color !== "string") return "#bbb";
  const value = color.trim();
  if (/^#([a-fA-F0-9]{3}|[a-fA-F0-9]{6})$/.test(value)) return value;
  return "#bbb";
}

function buildProjectRowHtml(project) {
  const inner = buildProjectRowInner(project);
  if (state.selectMode) {
    const checked = state.selectedProjectIds.has(project.id);
    return `<div class="project-row selectable ${checked ? "checked" : ""}" data-action="toggle-project-select" data-project-id="${escapeHtml(project.id)}" role="checkbox" aria-checked="${checked}" tabindex="0"><span class="checkbox ${checked ? "checked" : ""}"></span><div class="project-row-body">${inner}</div></div>`;
  }
  const selected = project.id === state.selectedProjectId ? "selected" : "";
  return `<button class="project-row ${selected}" data-action="select-project" data-project-id="${escapeHtml(project.id)}">${inner}</button>`;
}

function buildProjectsBodyHtml() {
  if (state.projectsLoading) return `<div class="state">Loading...</div>`;
  if (state.projectsError) return `<div class="state error">${escapeHtml(state.projectsError)}</div>`;
  if (!state.projects.length) return `<div class="state">No projects found.</div>`;
  return state.projects.map(buildProjectRowHtml).join("");
}

function renderProjectsPanel() {
  el.projects.innerHTML = `${buildProjectsHeaderHtml()}${buildSessionsToolbarHtml()}<div class="panel-body">${buildProjectsBodyHtml()}</div>`;
  updateThemeButtons();
  renderBulkBar();
}

function buildSessionsHeaderHtml(projectName, subtitleText) {
  return `<div class="panel-header"><div style="flex:1;min-width:0;"><h2 class="panel-title">${escapeHtml(projectName)}</h2><div class="panel-subtitle">${escapeHtml(subtitleText)}</div></div>${hasBulkActions() && state.sessions.length ? `<div class="header-actions"><button class="header-btn ${state.selectMode ? "active" : ""}" data-action="toggle-select-mode">${state.selectMode ? "Done" : "Select"}</button></div>` : ""}</div>`;
}

function buildSessionsToolbarHtml() {
  const scope = state.sessionsScope;
  return `<div class="sessions-toolbar">
    <input type="search" class="sessions-search" data-action="search-sessions" aria-label="Search sessions across projects by keyword" placeholder="Search all sessions..." value="${escapeHtml(state.sessionsQuery)}" autocomplete="off" spellcheck="false" />
    <select class="sessions-scope" data-action="scope-sessions" aria-label="Search scope">
      <option value="all"${scope === "all" ? " selected" : ""}>All messages</option>
      <option value="user"${scope === "user" ? " selected" : ""}>User input</option>
      <option value="assistant"${scope === "assistant" ? " selected" : ""}>Model response</option>
    </select>
  </div>`;
}

function buildSessionInnerHtml(session, isSearching) {
  const time = session.updatedAt ? timeAgo(session.updatedAt) : "unknown";
  const date = shortDate(session.updatedAt);
  const displayTime = date ? `${date} · ${time}` : time;
  const exact = session.updatedAt ? formatDate(session.updatedAt) : "Unknown";
  const projectName =
    session.projectName ||
    (session.projectWorktree ? pathBasename(session.projectWorktree) : "Unknown project");
  const projectPath = session.projectWorktree || "";
  const projectContext = projectPath
    ? `${projectName} · ${truncate(projectPath, 48)}`
    : projectName;
  const tags = Array.isArray(session.tags) ? session.tags : [];
  const tagHtml = tags.length
    ? `<div class="session-tags">${tags.slice(0, 4).map((tag) => `<span class="session-tag">${escapeHtml(tag)}</span>`).join("")}${tags.length > 4 ? `<span class="session-tag">+${tags.length - 4}</span>` : ""}</div>`
    : "";
  return `<p class="session-title" title="${escapeHtml(session.title || "Untitled")}">${escapeHtml(session.title || "Untitled")}</p>
    ${isSearching ? `<div class="session-project-context" title="${escapeHtml(projectPath || projectName)}">${escapeHtml(projectContext)}</div>` : ""}
    <div class="session-meta"><span title="${escapeHtml(exact)}">${escapeHtml(displayTime)}</span>${session.starred ? '<span class="badge" title="Starred">★</span>' : ""}${session.pinned ? '<span class="badge" title="Pinned">Pinned</span>' : ""}${session.hasSummary ? '<span class="badge">summarized</span>' : ""}</div>${tagHtml}`;
}

function buildSessionCardHtml(session, isSearching) {
  const inner = buildSessionInnerHtml(session, isSearching);
  if (state.selectMode) {
    const checked = state.selectedSessionIds.has(session.id);
    return `<div class="session-card selectable ${checked ? "checked" : ""}" data-action="toggle-session-select" data-session-id="${escapeHtml(session.id)}" role="checkbox" aria-checked="${checked}" tabindex="0"><span class="checkbox ${checked ? "checked" : ""}"></span><div class="session-card-body">${inner}</div></div>`;
  }
  const selected = session.id === state.selectedSessionId ? "selected" : "";
  return `<button class="session-card ${selected}" data-action="select-session" data-session-id="${escapeHtml(session.id)}">${inner}</button>`;
}

function buildSessionsBodyHtml() {
  const isSearching = Boolean(state.sessionsQuery);
  if (!state.selectedProjectId && !isSearching) {
    return `<div class="state">Select a project or search all projects.</div>`;
  }
  if (state.sessionsLoading && state.sessions.length === 0) {
    return `<div class="state">Loading...</div>`;
  }
  if (state.sessionsError) return `<div class="state error">${escapeHtml(state.sessionsError)}</div>`;
  if (!state.sessions.length) {
    if (state.sessionsQuery) {
      const scopeLabel =
        state.sessionsScope === "user"
          ? " in user messages"
          : state.sessionsScope === "assistant"
            ? " in model responses"
            : "";
      return `<div class="state">No sessions match "${escapeHtml(state.sessionsQuery)}"${scopeLabel}.</div>`;
    }
    return `<div class="state">No sessions found.</div>`;
  }
  let body = state.sessions.map((session) => buildSessionCardHtml(session, isSearching)).join("");
  if (state.sessionsHasMore) {
    body += `<div class="load-more-wrap"><button class="load-more-btn" data-action="load-more-sessions"${state.sessionsLoadingMore ? " disabled" : ""}>${state.sessionsLoadingMore ? "Loading..." : "Load more"}</button></div>`;
  }
  return body;
}

function renderSessionsPanel() {
  const selectedProject = getSelectedProject();
  const isSearching = Boolean(state.sessionsQuery);
  const projectName = isSearching
    ? "Search results"
    : selectedProject
      ? selectedProject.name
      : "Sessions";
  const totalLabel = state.sessionsTotal !== null ? ` / ${state.sessionsTotal}` : "";
  const subtitleText = isSearching
    ? `${state.sessions.length}${totalLabel} matching sessions across projects`
    : `${state.sessions.length}${totalLabel} sessions`;
  el.sessions.innerHTML = `${buildSessionsHeaderHtml(projectName, subtitleText)}<div class="panel-body">${buildSessionsBodyHtml()}</div>`;
  renderBulkBar();
}

function renderBulkBar() {
  if (!el.bulkBar) return;
  if (!state.selectMode) {
    el.bulkBar.hidden = true;
    el.bulkBar.innerHTML = "";
    return;
  }
  const count = state.selectedProjectIds.size + state.selectedSessionIds.size;
  const allProjectsSelected =
    state.projects.length > 0 &&
    state.projects.every((project) => state.selectedProjectIds.has(project.id));
  const allSessionsSelected =
    state.sessions.length > 0 &&
    state.sessions.every((session) => state.selectedSessionIds.has(session.id));
  const buttons = (window.OCV?.listBulkActions?.() ?? [])
    .filter((action) => !action.write || (state.writeEnabled && state.editMode))
    .filter((action) => !action.danger || state.capabilities.delete !== false)
    .map(
      (action) =>
        `<button class="bulk-btn ${action.danger ? "danger" : ""}" data-action="bulk-run" data-bulk-id="${escapeHtml(action.id)}">${escapeHtml(action.label)}</button>`,
    )
    .join("");
  el.bulkBar.hidden = false;
  el.bulkBar.innerHTML = `<span class="bulk-count">${count} selected</span>
    <button class="bulk-btn ${allProjectsSelected ? "active" : ""}" data-action="bulk-select-all-projects"${state.projects.length === 0 ? " disabled" : ""}>All projects</button>
    <button class="bulk-btn ${allSessionsSelected ? "active" : ""}" data-action="bulk-select-all-sessions"${state.sessions.length === 0 ? " disabled" : ""}>All sessions</button>
    <button class="bulk-btn ghost" data-action="bulk-clear"${count === 0 ? " disabled" : ""}>Clear</button>
    ${count > 0 ? buttons : ""}`;
}

function buildPluginsModalHtml() {
  const plugins = window.OCV?.list?.() ?? [];
  const rows = plugins.length
    ? plugins
        .map(
          (plugin) =>
            `<label class="plugin-row"><input type="checkbox" data-action="toggle-plugin" data-plugin-id="${escapeHtml(plugin.id)}"${plugin.enabled ? " checked" : ""} /><span class="plugin-info"><span class="plugin-name">${escapeHtml(plugin.name)}</span>${plugin.description ? `<span class="plugin-desc">${escapeHtml(plugin.description)}</span>` : ""}</span></label>`,
        )
        .join("")
    : `<div class="state">No plugins found in public/plugins/.</div>`;
  return `<div class="modal-overlay"><div class="modal" role="dialog" aria-label="Plugins"><div class="modal-header"><h3>Plugins</h3><button class="header-btn" data-action="close-plugins">Close</button></div><div class="modal-body">${rows}</div></div></div>`;
}

function libraryStatsView(packs) {
  const stats =
    state.archives.stats && typeof state.archives.stats === "object" ? state.archives.stats : {};
  const sum = (key) => packs.reduce((total, pack) => total + (Number(pack?.[key]) || 0), 0);
  const packsCount = Number.isFinite(Number(stats.packs))
    ? Number(stats.packs)
    : Number.isFinite(Number(stats.packCount))
      ? Number(stats.packCount)
      : packs.length;
  const sessions = Number.isFinite(Number(stats.sessions))
    ? Number(stats.sessions)
    : sum("sessionCount");
  const assets = Number.isFinite(Number(stats.assets))
    ? Number(stats.assets)
    : sum("assetCount");
  return { packs: packsCount, sessions, assets };
}

function buildLibraryStatsHtml(packs) {
  const stats = libraryStatsView(packs);
  return `<div class="library-stats">
    <div class="library-stat"><div class="library-stat-value">${stats.packs}</div><div class="library-stat-label">Packs</div></div>
    <div class="library-stat"><div class="library-stat-value">${stats.sessions}</div><div class="library-stat-label">Sessions</div></div>
    <div class="library-stat"><div class="library-stat-value">${stats.assets}</div><div class="library-stat-label">Assets</div></div>
  </div>`;
}

function buildLibraryControlsHtml() {
  return `<div class="library-controls">
    <div class="library-control-box">
      <div class="library-control-title">Import archive to Library</div>
      <div class="library-control-desc">Pick a .mbsksacc file or drop one anywhere on the window. Archives are read-only and copied into the app-owned Library.</div>
      <div><input id="library-file-input" class="file-input-hidden" type="file" data-action="library-file-input" accept=".mbsksacc" multiple /><button class="header-btn primary" data-action="library-pick-file">Choose .mbsksacc file…</button></div>
    </div>
    <div class="library-control-box">
      <div class="library-control-title">Open archive in place</div>
      <div class="library-control-desc">Open a local archive file or unpacked folder directly, without importing it.</div>
      <div class="library-open-form"><input id="library-open-path-input" class="library-input" type="text" placeholder="/path/to/archive.mbsksacc" autocomplete="off" spellcheck="false" /><button class="header-btn" data-action="library-open-path">Open</button></div>
    </div>
  </div>`;
}

function buildPackCardHtml(pack) {
  const profile = String(pack?.profile || "readable");
  const badgeClass = profile === "compact" ? "compact" : "readable";
  const vendors = Array.isArray(pack?.vendors) ? pack.vendors : [];
  const vendorHtml = vendors
    .map((vendor) => `<span class="vendor-chip">${escapeHtml(String(vendor))}</span>`)
    .join("");
  const importedAt = pack?.importedAt ? formatDate(pack.importedAt) : "Unknown";
  const packId = String(pack?.id ?? "");
  const canOpen = Boolean(findPackSource(packId));
  return `<div class="pack-card">
    <div class="pack-card-main">
      <div class="pack-card-top"><span class="pack-name">${escapeHtml(pack?.filename || packId || "Archive")}</span><span class="pack-profile-badge ${badgeClass}">${escapeHtml(profile)}</span></div>
      ${vendorHtml ? `<div class="pack-vendors">${vendorHtml}</div>` : ""}
      <div class="pack-meta"><span>${pack?.projectCount ?? 0} projects</span><span>${pack?.sessionCount ?? 0} sessions</span><span>${pack?.messageCount ?? 0} messages</span><span>${formatBytes(pack?.byteSize)}</span><span>${escapeHtml(importedAt)}</span></div>
    </div>
    <div class="pack-actions">
      ${canOpen ? `<button class="header-btn" data-action="library-open-pack" data-pack-id="${escapeHtml(packId)}">Open</button>` : ""}
      <button class="header-btn danger" data-action="library-delete-pack" data-pack-id="${escapeHtml(packId)}">Delete</button>
    </div>
  </div>`;
}

function buildLibraryPackListHtml() {
  if (state.libraryLoading && state.archives.packs.length === 0) {
    return `<div class="state">Loading library…</div>`;
  }
  if (state.libraryError) return `<div class="state error">${escapeHtml(state.libraryError)}</div>`;
  if (!state.archives.packs.length) {
    return `<div class="state">No imported archives yet. Drop a .mbsksacc file anywhere or choose one above.</div>`;
  }
  return state.archives.packs.map(buildPackCardHtml).join("");
}


function buildCleanupRuleFields(prefix) {
  const id = (name) => `${prefix}-${name}`;
  return `<div class="form-grid">
    <label class="form-field"><span>Tool calls</span>
      <select id="${id("tool-mode")}" class="library-input">
        <option value="keep_full">Keep full</option>
        <option value="drop_output">Drop output</option>
        <option value="summary_only">Summary only</option>
        <option value="drop">Drop with placeholder</option>
      </select>
    </label>
    <label class="form-field"><span>Reasoning</span>
      <select id="${id("reasoning")}" class="library-input">
        <option value="keep">Keep</option>
        <option value="drop">Drop</option>
      </select>
    </label>
    <label class="form-check"><input type="checkbox" id="${id("collapse")}" checked /> Collapse subagent transcript</label>
    <label class="form-check"><input type="checkbox" id="${id("drop-events")}" checked /> Drop subagent events</label>
    <label class="form-check"><input type="checkbox" id="${id("gc")}" checked /> GC unreferenced assets</label>
  </div>`;
}

function readCleanupRuleFields(prefix) {
  const value = (name, fallback) => {
    const node = document.getElementById(`${prefix}-${name}`);
    return node ? node.value : fallback;
  };
  const checked = (name, fallback = false) => {
    const node = document.getElementById(`${prefix}-${name}`);
    return node ? Boolean(node.checked) : fallback;
  };
  const rules = {
    toolCalls: value("tool-mode", "keep_full"),
    reasoning: value("reasoning", "keep"),
    subagents: {
      collapseTranscript: checked("collapse", true),
      dropEvents: checked("drop-events", true),
      reasoning: value("reasoning", "keep"),
    },
    assets: { gcUnreferenced: checked("gc", true) },
  };
  const preset = document.getElementById(`${prefix}-preset`);
  if (preset && preset.value) return { rules, presetId: preset.value };
  const ageRaw = document.getElementById(`${prefix}-age-days`);
  const ageDays = ageRaw ? Number(ageRaw.value) : NaN;
  if (Number.isFinite(ageDays) && ageDays > 0) {
    rules.scope = { olderThanDays: ageDays };
  }
  return { rules };
}

function buildPresetSelectHtml(prefix, includeCustom = true) {
  const options = state.cleanupPresets
    .map(
      (preset) =>
        `<option value="${escapeHtml(preset.id)}">${escapeHtml(preset.name)}${preset.builtin ? "" : " (custom)"}</option>`,
    )
    .join("");
  return `<select id="${prefix}-preset" class="library-input">
    ${includeCustom ? '<option value="">Custom rules</option>' : ""}${options}
  </select>`;
}

function buildCleanupTabHtml() {
  const preview = state.cleanupPreview;
  const previewHtml = preview
    ? `<div class="preview-box">
        <div><strong>Before:</strong> ${preview.before?.sessions ?? 0} sessions · ${preview.before?.messages ?? 0} messages · ${formatBytes(preview.before?.bytes)}</div>
        <div><strong>After:</strong> ${preview.after?.sessions ?? 0} sessions · ${preview.after?.messages ?? 0} messages · ${formatBytes(preview.after?.bytes)}</div>
        <div><strong>Removed:</strong> ${preview.removed?.toolCalls ?? 0} tool calls · ${preview.removed?.reasoning ?? 0} reasoning · ${preview.removed?.assets ?? 0} assets</div>
        <div class="tiny-muted">${escapeHtml((preview.operations ?? []).join(", ") || "No transformations")}</div>
      </div>`
    : "";
  const customPresets = state.cleanupPresets
    .filter((preset) => !preset.builtin)
    .map(
      (preset) =>
        `<span class="vendor-chip">${escapeHtml(preset.name)} v${preset.version}<button class="chip-remove" data-action="delete-cleanup-preset" data-preset-id="${escapeHtml(preset.id)}" title="Delete preset">×</button></span>`,
    )
    .join("");
  const selected = state.selectedSessionId
    ? `<label class="form-check"><input type="checkbox" id="cleanup-only-selected" checked /> Apply cleanup only to selected session</label>`
    : "";
  return `<div class="library-control-box">
    <div class="library-control-title">Cleanup preset &amp; preview</div>
    <div class="library-control-desc">Cleanup works on a copy. Vendor data and imported archives are never mutated.</div>
    <div class="form-row"><span>Preset</span>${buildPresetSelectHtml("cleanup")}</div>
    ${buildCleanupRuleFields("cleanup")}
    ${selected}
    ${state.cleanupError ? `<div class="state error">${escapeHtml(state.cleanupError)}</div>` : ""}
    ${previewHtml}
    <div class="form-actions">
      <button class="header-btn" data-action="cleanup-preview">Preview cleanup</button>
      <button class="header-btn primary" data-action="cleanup-apply-download">Download cleaned .mbsksacc</button>
      <button class="header-btn" data-action="cleanup-apply-import">Import cleaned copy</button>
    </div>
  </div>
  <div class="library-control-box">
    <div class="library-control-title">Save reusable preset</div>
    <div class="form-row"><input id="cleanup-preset-name" class="library-input" type="text" placeholder="Preset name" autocomplete="off" /></div>
    <div class="form-actions"><button class="header-btn" data-action="save-cleanup-preset">Save current rules as preset</button>${customPresets}</div>
  </div>`;
}

function buildMoveResultHtml() {
  const result = state.moveResult;
  if (!result) return state.moveError ? `<div class="state error">${escapeHtml(state.moveError)}</div>` : "";
  const failed = (result.failed ?? []).map((item) => `${item.sessionId}: ${item.error}`).join("; ");
  const skipped = (result.skipped ?? []).map((item) => `${item.sessionId} (${item.reason})`).join(", ");
  return `<div class="preview-box">
    <div><strong>Status:</strong> ${escapeHtml(result.status)}${result.error ? ` — ${escapeHtml(result.error)}` : ""}</div>
    <div>Evicted: ${escapeHtml((result.evicted ?? []).join(", ") || "none")}</div>
    ${failed ? `<div>Failed: ${escapeHtml(failed)}</div>` : ""}
    ${skipped ? `<div>Skipped: ${escapeHtml(skipped)}</div>` : ""}
    ${result.backupPackId ? `<div>Backup pack: ${escapeHtml(result.backupPackId)}${result.retentionUntil ? ` (retained until ${escapeHtml(result.retentionUntil)})` : ""}</div>` : ""}
    ${result.targetPackId ? `<div>Library pack: ${escapeHtml(result.targetPackId)}</div>` : ""}
  </div>`;
}

function buildMoveTabHtml() {
  if (state.capabilities.evict !== true) {
    return `<div class="library-control-box"><div class="library-control-title">Move / Evict unavailable</div><div class="library-control-desc">The active adapter does not support safe family-aware eviction. Use Export, Import/Copy or Cleanup instead; nothing will be deleted from the vendor source.</div></div>`;
  }
  const preflight = state.movePreflight;
  const entries = Array.isArray(preflight?.entries) ? preflight.entries : [];
  const preflightHtml = preflight
    ? `<div class="preview-box">
        <div><strong>Eligible:</strong> ${preflight.eligibleRoots?.length ?? 0} root session(s) · ${preflight.counts?.sessions ?? 0} total session(s) · ${preflight.counts?.messages ?? 0} messages</div>
        ${preflight.skipped?.length ? `<div>Skipped: ${escapeHtml(preflight.skipped.map((item) => `${item.sessionId} (${item.reason})`).join(", "))}</div>` : ""}
        <div class="tiny-muted">${escapeHtml(entries.map((entry) => `${entry.rootId}${entry.eligible ? " ✓" : ` ✕ ${entry.reason ?? "skipped"}`}`).join(" · "))}</div>
      </div>`
    : "";
  const selectedOnly = state.selectedSessionId
    ? `<label class="form-check"><input type="checkbox" id="move-only-selected" checked /> Only selected session (with its subagent tree)</label>`
    : "";
  return `<div class="library-control-box">
    <div class="library-control-title">Move / Evict to Library</div>
    <div class="library-control-desc">Stages a raw backup, imports a cleaned copy, verifies it, then deletes only the selected sessions from the vendor source. Active sessions are skipped and projects are never deleted.</div>
    <div class="form-row"><span>Cleanup preset</span>${buildPresetSelectHtml("move")}</div>
    ${buildCleanupRuleFields("move")}
    ${selectedOnly}
    <div class="form-grid">
      <label class="form-field"><span>Older than (days, by last activity)</span><input id="move-age-days" class="library-input" type="number" min="0" placeholder="any" /></label>
      <label class="form-field"><span>Backup retention (days)</span><input id="move-retention-days" class="library-input" type="number" min="1" value="7" /></label>
    </div>
    <label class="form-check"><input type="checkbox" id="move-skip-backup" /> Skip raw backup (irreversible)</label>
    <label class="form-check"><input type="checkbox" id="move-confirm-irreversible" /> I understand skipping backup cannot be undone</label>
    ${state.moveError ? `<div class="state error">${escapeHtml(state.moveError)}</div>` : ""}
    ${preflightHtml}
    ${buildMoveResultHtml()}
    <div class="form-actions">
      <button class="header-btn" data-action="move-preflight">Preflight policy</button>
      <button class="header-btn danger" data-action="move-execute">Move / Evict…</button>
    </div>
  </div>`;
}

function buildJobsTabHtml() {
  const jobs = Array.isArray(state.jobs) ? state.jobs : [];
  const rows = jobs.length
    ? jobs
        .map((job) => {
          const pct = job.total > 0 ? Math.min(100, Math.round((job.progress / job.total) * 100)) : 0;
          const active = job.status === "queued" || job.status === "running";
          return `<div class="job-row">
            <div class="job-row-top"><span class="job-type">${escapeHtml(job.type)}</span><span class="job-status ${escapeHtml(job.status)}">${escapeHtml(job.status)}</span>${active ? `<button class="header-btn" data-action="cancel-job" data-job-id="${escapeHtml(job.id)}">Cancel</button>` : ""}</div>
            <div class="job-message">${escapeHtml(job.message || "")} ${job.error ? `— ${escapeHtml(job.error)}` : ""}</div>
            <div class="status-progress"><div class="status-progress-fill" style="width:${pct}%"></div></div>
            <div class="tiny-muted">${escapeHtml(job.id)} · ${job.total ? `${job.progress}/${job.total}` : ""}</div>
          </div>`;
        })
        .join("")
    : `<div class="state">No jobs yet.</div>`;
  return `<div class="library-control-box">
    <div class="library-control-title">Job center</div>
    <div class="library-control-desc">Long-running move/evict and import jobs stream progress over SSE.</div>
    <div class="form-actions"><button class="header-btn" data-action="refresh-jobs">Refresh jobs</button></div>
    <div class="library-pack-list">${rows}</div>
  </div>`;
}

function buildRetentionTabHtml() {
  const days = state.retention?.settings?.days ?? state.retention?.days ?? 7;
  const packs = Array.isArray(state.retention?.packs) ? state.retention.packs : [];
  const packRows = packs.length
    ? packs
        .map(
          (pack) =>
            `<div class="pack-card"><div class="pack-card-main"><div class="pack-card-top"><span class="pack-name">${escapeHtml(pack.filename || pack.id)}</span><span class="pack-profile-badge compact">${escapeHtml(pack.origin || "import")}</span></div><div class="pack-meta"><span>${escapeHtml(pack.id)}</span><span>${pack.retentionUntil ? `expires ${formatDate(pack.retentionUntil)}` : "no expiry"}</span></div></div></div>`,
        )
        .join("")
    : `<div class="state">No backup packs are being retained.</div>`;
  return `<div class="library-control-box">
    <div class="library-control-title">Backup retention</div>
    <div class="library-control-desc">Raw backup packs created by Move/Evict are kept for the configured retention window unless pinned by an audit.</div>
    <div class="form-row"><span>Retention days</span><input id="retention-days-input" class="library-input" type="number" min="1" value="${Number(days) || 7}" /><button class="header-btn" data-action="save-retention">Save</button><button class="header-btn danger" data-action="cleanup-retention">Purge expired backups</button></div>
    <div class="library-pack-list">${packRows}</div>
  </div>
  <div class="library-control-box">
    <div class="library-control-title">Audit log</div>
    ${(state.audits?.length ? state.audits : []).map((audit) => `<div class="job-row"><div class="job-row-top"><span class="job-type">${escapeHtml(audit.adapter)} · ${escapeHtml(audit.status)}</span><span class="tiny-muted">${escapeHtml(audit.id)}</span></div><div class="tiny-muted">${escapeHtml((audit.sessionIds ?? []).join(", "))}${audit.backupPackId ? ` · backup ${escapeHtml(audit.backupPackId)}` : ""}${audit.targetPackId ? ` · target ${escapeHtml(audit.targetPackId)}` : ""}${audit.error ? ` · ${escapeHtml(audit.error)}` : ""}</div></div>`).join("") || `<div class="state">No eviction audits yet.</div>`}
  </div>`;
}

function buildLibraryTabsHtml() {
  const tabs = [
    ["packs", "Packs"],
    ["cleanup", "Cleanup"],
    ["move", "Move / Evict"],
    ["jobs", "Jobs"],
    ["retention", "Retention &amp; Audits"],
  ];
  return `<div class="modal-tabs">${tabs.map(([id, label]) => `<button class="tab-btn ${state.libraryTab === id ? "active" : ""}" data-action="library-tab" data-tab="${id}">${label}</button>`).join("")}</div>`;
}

async function loadCleanupPresets() {
  try {
    const payload = await fetchJson("/api/cleanup/presets");
    state.cleanupPresets = Array.isArray(payload?.presets) ? payload.presets : [];
  } catch {
    state.cleanupPresets = [];
  }
}

async function loadJobs() {
  try {
    const payload = await fetchJson("/api/jobs");
    state.jobs = Array.isArray(payload?.jobs) ? payload.jobs : [];
  } catch {
    state.jobs = [];
  }
}

async function loadRetention() {
  try {
    const payload = await fetchJson("/api/retention");
    state.retention = {
      settings: payload?.settings ?? { days: 7 },
      records: Array.isArray(payload?.records) ? payload.records : [],
      packs: Array.isArray(payload?.packs) ? payload.packs : [],
    };
  } catch {
    /* keep defaults */
  }
}

async function loadAudits() {
  try {
    const payload = await fetchJson("/api/audits");
    state.audits = Array.isArray(payload?.audits) ? payload.audits : [];
  } catch {
    state.audits = [];
  }
}

function ensureJobStream() {
  if (state.jobStream || typeof EventSource !== "function") return;
  try {
    const stream = new EventSource("/api/jobs/events");
    const onJob = (event) => {
      try {
        const payload = JSON.parse(event.data);
        const job = payload?.job ?? payload;
        if (!job?.id) return;
        const index = state.jobs.findIndex((item) => item.id === job.id);
        if (index >= 0) state.jobs[index] = job;
        else state.jobs.unshift(job);
        if (state.status?.jobId === job.id) {
          state.status = { label: job.message || job.type, current: job.progress, total: job.total, jobId: job.id };
          renderStatus();
        }
        if (state.libraryOpen && state.libraryTab === "jobs") renderModals();
      } catch {
        /* ignore malformed event */
      }
    };
    stream.addEventListener("job", onJob);
    stream.onmessage = onJob;
    state.jobStream = stream;
  } catch {
    state.jobStream = null;
  }
}

function selectedCleanupTarget() {
  const body = {};
  const preset = document.getElementById("cleanup-preset");
  if (preset?.value) body.presetId = preset.value;
  else body.rules = readCleanupRuleFields("cleanup").rules;
  const onlySelected = document.getElementById("cleanup-only-selected");
  if (state.selectedSessionId && (!onlySelected || onlySelected.checked)) {
    body.sessionId = state.selectedSessionId;
    body.sourceId = state.activeSourceId;
  }
  return body;
}

async function actionCleanupPreview() {
  state.cleanupError = null;
  try {
    const payload = await fetchJson("/api/cleanup/preview", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(selectedCleanupTarget()),
    });
    state.cleanupPreview = payload;
    state.libraryTab = "cleanup";
    renderModals();
  } catch (error) {
    state.cleanupError = errorMessage(error);
    renderModals();
  }
}

async function actionCleanupApply(mode) {
  state.cleanupError = null;
  try {
    const body = selectedCleanupTarget();
    notify("Applying cleanup…");
    if (mode === "download") {
      const response = await fetch("/api/cleanup/apply?download=1", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!response.ok) throw new Error(`Cleanup failed (HTTP ${response.status})`);
      const blob = await response.blob();
      downloadBlob(blob, "cleaned.mbsksacc", blob.type || "application/vnd.mbsksacc");
      notify("Downloaded cleaned archive.");
      return;
    }
    const payload = await fetchJson("/api/cleanup/apply", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...body, import: true }),
    });
    state.cleanupPreview = payload?.cleaned?.preview ?? state.cleanupPreview;
    notify("Imported cleaned copy into library.");
    await loadArchives();
    await loadSources();
    renderModals();
  } catch (error) {
    state.cleanupError = errorMessage(error);
    renderModals();
  }
}

async function actionSaveCleanupPreset() {
  const nameNode = document.getElementById("cleanup-preset-name");
  const name = nameNode ? nameNode.value.trim() : "";
  if (!name) {
    state.cleanupError = "Preset name is required.";
    renderModals();
    return;
  }
  try {
    const { rules } = readCleanupRuleFields("cleanup");
    await fetchJson("/api/cleanup/presets", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, rules }),
    });
    notify(`Saved cleanup preset: ${name}`);
    await loadCleanupPresets();
    renderModals();
  } catch (error) {
    state.cleanupError = errorMessage(error);
    renderModals();
  }
}

async function actionDeleteCleanupPreset(target) {
  const id = target.dataset.presetId;
  if (!id) return;
  try {
    await fetchJson(`/api/cleanup/presets/${encodeURIComponent(id)}`, { method: "DELETE" });
    await loadCleanupPresets();
    renderModals();
  } catch (error) {
    state.cleanupError = errorMessage(error);
    renderModals();
  }
}

function selectedMoveInput() {
  const body = { sourceId: state.activeSourceId };
  const onlySelected = document.getElementById("move-only-selected");
  if (state.selectedSessionId && (!onlySelected || onlySelected.checked)) {
    body.sessionIds = [state.selectedSessionId];
  }
  const { rules, presetId } = readCleanupRuleFields("move");
  if (presetId) body.presetId = presetId;
  else body.rules = rules;
  const ageNode = document.getElementById("move-age-days");
  const age = ageNode ? Number(ageNode.value) : NaN;
  if (Number.isFinite(age) && age > 0) {
    body.rules = { ...(body.rules ?? {}), scope: { ...(rules.scope ?? {}), olderThanDays: age } };
  }
  const retentionNode = document.getElementById("move-retention-days");
  const retention = retentionNode ? Number(retentionNode.value) : 7;
  if (Number.isFinite(retention) && retention > 0) body.retentionDays = retention;
  const skipNode = document.getElementById("move-skip-backup");
  const confirmNode = document.getElementById("move-confirm-irreversible");
  if (skipNode?.checked) {
    body.skipBackup = true;
    body.confirmIrreversible = Boolean(confirmNode?.checked);
  }
  return body;
}

async function actionMovePreflight() {
  state.moveError = null;
  state.moveResult = null;
  try {
    const payload = await fetchJson("/api/move/preflight", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(selectedMoveInput()),
    });
    state.movePreflight = payload?.preflight ?? null;
    state.libraryTab = "move";
    renderModals();
  } catch (error) {
    state.moveError = errorMessage(error);
    renderModals();
  }
}

async function actionMoveExecute() {
  const body = selectedMoveInput();
  if (body.skipBackup && !body.confirmIrreversible) {
    state.moveError = "Confirm the irreversible skip-backup checkbox first.";
    renderModals();
    return;
  }
  const count = state.movePreflight?.eligibleRoots?.length;
  const ok = window.confirm(
    `Move/Evict${count !== undefined ? ` ${count}` : ""} session tree(s) from ${state.vendorLabel || state.vendor || "the vendor source"}?\n\nA verified library copy is committed before vendor rows are deleted.${body.skipBackup ? "\n\nWARNING: raw backup is disabled for this irreversible move." : ""}`,
  );
  if (!ok) return;
  state.moveError = null;
  try {
    notify("Running move/evict…");
    const payload = await fetchJson("/api/move?async=1", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...body, async: true }),
    });
    const job = payload?.job;
    if (job?.id) {
      state.status = { label: "Move/evict queued", current: 0, total: job.total || 8, jobId: job.id };
      renderStatus();
      await loadJobs();
    }
    renderModals();
    await loadArchives();
    renderProjectsPanel();
  } catch (error) {
    state.moveError = errorMessage(error);
    renderModals();
  }
}

async function actionCancelJob(target) {
  const id = target.dataset.jobId;
  if (!id) return;
  try {
    await fetchJson(`/api/jobs/${encodeURIComponent(id)}`, { method: "DELETE" });
    await loadJobs();
    renderModals();
  } catch (error) {
    notify(`Cancel failed: ${errorMessage(error)}`);
  }
}

async function actionSaveRetention() {
  const node = document.getElementById("retention-days-input");
  const days = Number(node?.value);
  if (!Number.isFinite(days) || days <= 0) return;
  try {
    await fetchJson("/api/retention", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ days }),
    });
    notify(`Backup retention set to ${Math.floor(days)} day(s).`);
    await loadRetention();
    renderModals();
  } catch (error) {
    notify(`Retention update failed: ${errorMessage(error)}`);
  }
}

async function actionCleanupRetention() {
  const ok = window.confirm("Purge expired backup packs from the library? Target packs are kept.");
  if (!ok) return;
  try {
    const payload = await fetchJson("/api/retention/cleanup", { method: "POST" });
    notify(`Purged ${payload?.removed?.length ?? 0} expired backup pack(s).`);
    await loadRetention();
    await loadArchives();
    renderModals();
  } catch (error) {
    notify(`Retention cleanup failed: ${errorMessage(error)}`);
  }
}

async function actionLibraryTab(target) {
  const tab = target.dataset.tab || "packs";
  state.libraryTab = tab;
  if (tab === "packs" || tab === "retention") await loadAudits();
  if (tab === "cleanup" || tab === "move") await loadCleanupPresets();
  if (tab === "jobs") await loadJobs();
  if (tab === "retention") await loadRetention();
  renderModals();
}

function buildLibraryModalBodyHtml() {
  if (state.libraryTab === "cleanup") return buildCleanupTabHtml();
  if (state.libraryTab === "move") return buildMoveTabHtml();
  if (state.libraryTab === "jobs") return buildJobsTabHtml();
  if (state.libraryTab === "retention") return buildRetentionTabHtml();
  const packs = state.archives.packs;
  return `${buildLibraryStatsHtml(packs)}${buildLibraryControlsHtml()}<div class="library-pack-list">${buildLibraryPackListHtml()}</div>`;
}

function buildLibraryModalHtml() {
  return `<div class="modal-overlay">
    <div class="modal modal-wide" role="dialog" aria-label="Library and archives">
      <div class="modal-header"><h3>Library &amp; Archives</h3><div class="header-actions"><a class="standalone-link" href="/standalone.html" target="_blank" rel="noopener noreferrer">Open standalone viewer</a><button class="header-btn" data-action="close-library">Close</button></div></div>
      <div class="modal-body">
        ${buildLibraryTabsHtml()}
        ${buildLibraryModalBodyHtml()}
      </div>
      <div class="modal-footer"><span class="tiny-muted">Deleting a pack only removes it from the App Library. Original archives are untouched.</span></div>
    </div>
  </div>`;
}

function renderModals() {
  if (!el.modal) return;
  if (state.libraryOpen) {
    el.modal.innerHTML = buildLibraryModalHtml();
    return;
  }
  if (state.pluginsOpen) {
    el.modal.innerHTML = buildPluginsModalHtml();
    return;
  }
  el.modal.innerHTML = "";
}

function transcriptOptions() {
  return {
    searchQuery: state.sessionsQuery || "",
    getPartRenderer: (type) => window.OCV?.getPartRenderer?.(type) ?? null,
    resolveAssetUrl: (assetRef, part) => {
      const ref = String(assetRef ?? "");
      if (/^data:/.test(ref)) return ref;
      if (/^[a-f0-9]{64}$/i.test(ref)) {
        return appendSourceParam(`/api/assets/${encodeURIComponent(ref)}`);
      }
      const sha = part?.sha256 ?? part?.assetId ?? part?.asset_id;
      if (typeof sha === "string" && /^[a-f0-9]{64}$/i.test(sha)) {
        return appendSourceParam(`/api/assets/${encodeURIComponent(sha)}`);
      }
      if (part?.id) return appendSourceParam(`/api/parts/${encodeURIComponent(part.id)}/image`);
      return null;
    },
    getPartImageUrl: (part) => {
      const sha = part?.sha256 ?? part?.assetId ?? part?.asset_id;
      if (typeof sha === "string" && /^[a-f0-9]{64}$/i.test(sha)) {
        return appendSourceParam(`/api/assets/${encodeURIComponent(sha)}`);
      }
      if (part?.hasImage && part?.id) {
        return appendSourceParam(`/api/parts/${encodeURIComponent(part.id)}/image`);
      }
      return null;
    },
  };
}

function renderSubagentCard(entry) {
  if (window.OCVTranscript?.renderSubagentCard) {
    return window.OCVTranscript.renderSubagentCard(entry);
  }
  return `<div class="subagent-card" data-action="navigate-subagent" data-session-id="${escapeHtml(entry?.id ?? "")}"><div class="subagent-card-content"><div class="subagent-card-title">${escapeHtml(entry?.title || entry?.id || "Subagent")}</div></div></div>`;
}

function messageDomId(messageId) {
  return window.OCVTranscript?.messageDomId?.(messageId) ?? `message-${String(messageId ?? "").replace(/[^a-zA-Z0-9_-]/g, "_")}`;
}

function getMessagePreview(message) {
  for (const part of message?.parts ?? []) {
    const type = String(part?.type ?? "text").toLowerCase();
    if (type !== "text" && type !== "reasoning") continue;
    const text = toDisplayString(part?.text ?? part?.content ?? part?.value)
      .replace(/\s+/g, " ")
      .trim();
    if (text) return truncate(text, 86);
  }
  for (const part of message?.parts ?? []) {
    const text = toDisplayString(part?.text ?? part?.content ?? part?.value)
      .replace(/\s+/g, " ")
      .trim();
    if (text) return truncate(text, 86);
  }
  return "(empty user input)";
}

function getUserInputMessages() {
  return state.messages.filter(
    (message) => message?._type !== "subagent" && message.role === "user",
  );
}

function renderMessageOutline() {
  const collapsed = state.messageOutlineCollapsed;
  const userMessages = getUserInputMessages();
  const title = `${userMessages.length} user input${userMessages.length === 1 ? "" : "s"}`;
  const items = userMessages.length
    ? userMessages
        .map((message, index) => {
          const label = getMessagePreview(message);
          const time = message.timestamp
            ? shortDate(message.timestamp) || timeAgo(message.timestamp)
            : "";
          return `<button class="message-outline-item" data-action="scroll-message" data-message-id="${escapeHtml(message.id)}" title="${escapeHtml(label)}"><div class="message-outline-item-title">${escapeHtml(label)}</div><div class="message-outline-item-time">${escapeHtml(time || `Input ${index + 1}`)}</div></button>`;
        })
        .join("")
    : `<div class="message-outline-empty">No user inputs in this session.</div>`;
  return `<aside class="message-outline ${collapsed ? "collapsed" : ""}" aria-label="User input navigation">
    <div class="message-outline-header">
      <div class="message-outline-title" title="${escapeHtml(title)}">${escapeHtml(title)}</div>
      <button class="message-outline-toggle" data-action="toggle-message-outline" aria-label="${collapsed ? "Expand user input navigation" : "Collapse user input navigation"}">${collapsed ? "‹" : "›"}</button>
    </div>
    <div class="message-outline-list">${items}</div>
  </aside>`;
}

function buildExportItemHtml(format) {
  const profileAttr = format.profile ? ` data-profile="${escapeHtml(format.profile)}"` : "";
  const pluginAttr = format.plugin ? ' data-plugin="true"' : "";
  const hint = format.hint ? `<span class="export-menu-hint">${escapeHtml(format.hint)}</span>` : "";
  return `<button class="export-menu-item" data-action="export-session" data-format="${escapeHtml(format.id)}"${profileAttr}${pluginAttr}><span>${escapeHtml(format.label)}</span>${hint}</button>`;
}

function buildExportMenuItemsHtml() {
  const archiveFormats = [
    { id: "mbsksacc", profile: "readable", label: ".mbsksacc (Readable)", hint: "zip" },
    { id: "mbsksacc", profile: "compact", label: ".mbsksacc (Compact)", hint: "tar.xz" },
  ];
  const pluginFormats = (window.OCV?.listExportFormats?.() ?? []).map((format) => ({
    id: format.id,
    label: format.label || format.id,
    hint: "plugin",
    plugin: true,
  }));
  const archiveHtml = archiveFormats.map(buildExportItemHtml).join("");
  const legacyHtml = LEGACY_EXPORT_FORMATS.map(buildExportItemHtml).join("");
  const pluginHtml = pluginFormats.length
    ? `<div class="export-menu-divider"></div><div class="export-menu-section">Plugins</div>${pluginFormats.map(buildExportItemHtml).join("")}`
    : "";
  return `<div class="export-menu-section">Canonical archive</div>${archiveHtml}<div class="export-menu-divider"></div><div class="export-menu-section">Legacy formats</div>${legacyHtml}${pluginHtml}<div class="export-menu-divider"></div><label class="export-menu-check"><input type="checkbox" data-action="toggle-include-subagents"${state.includeSubagents ? " checked" : ""} /> Include subagents</label>`;
}

function buildExportMenuHtml() {
  return `<div class="export-menu-wrap"><button class="header-btn" data-action="toggle-export-menu" aria-haspopup="true" aria-expanded="${state.exportMenuOpen}">Export ▾</button>${state.exportMenuOpen ? `<div class="export-menu">${buildExportMenuItemsHtml()}</div>` : ""}</div>`;
}

function buildMetaActionsHtml() {
  if (!state.configLibrary || state.configLibrary.available === false) return "";
  const meta = state.sessionMeta;
  const trashed = Boolean(meta?.trashed);
  const starred = Boolean(meta?.starred);
  const pinned = Boolean(meta?.pinned);
  const tags = Array.isArray(meta?.tags) ? meta.tags : [];
  return `<button class="header-btn" data-action="toggle-star" title="Star session">${starred ? "★" : "☆"}</button>
    <button class="header-btn ${pinned ? "active" : ""}" data-action="toggle-pin">Pin</button>
    <button class="header-btn" data-action="edit-tags" title="Edit tags">Tags${tags.length ? ` (${tags.length})` : ""}</button>
    <button class="header-btn" data-action="toggle-hide">${meta?.hidden ? "Unhide" : "Hide"}</button>
    ${trashed ? `<button class="header-btn" data-action="restore-session">Restore</button><button class="header-btn danger" data-action="purge-session">Purge</button>` : `<button class="header-btn danger" data-action="trash-session">Trash</button>`}`;
}

function buildHeaderActions() {
  if (!state.selectedSessionId || state.sessionLoading || state.sessionError) return "";
  const pluginActions = (window.OCV?.listSessionActions?.() ?? [])
    .map(
      (action) =>
        `<button class="header-btn" data-action="plugin-session-action" data-action-id="${escapeHtml(action.id)}">${escapeHtml(action.label)}</button>`,
    )
    .join("");
  const editActions =
    state.writeEnabled && state.editMode && state.capabilities.delete !== false
      ? `<button class="header-btn danger" data-action="delete-session">Delete</button>`
      : "";
  return `<div class="header-actions">${buildMetaActionsHtml()}${editActions}${pluginActions}${buildExportMenuHtml()}</div>`;
}

function buildMessagesBodyHtml() {
  if (!state.selectedSessionId) return `<div class="state">Select a session.</div>`;
  if (state.sessionLoading) return `<div class="state">Loading...</div>`;
  if (state.sessionError) return `<div class="state error">${escapeHtml(state.sessionError)}</div>`;
  if (!state.messages.length && !state.events.length) {
    return `<div class="state">No messages for this session.</div>`;
  }
  if (!window.OCVTranscript?.renderTranscript) {
    return `<div class="messages">${state.messages.map(renderSubagentCard).join("")}</div>`;
  }
  return window.OCVTranscript.renderTranscript(
    null,
    { messages: state.messages, events: state.events, branches: state.branches },
    transcriptOptions(),
  );
}

function renderMessagesPanel() {
  const fallbackTitle = getSelectedSession()?.title || "Session";
  const title = state.sessionData?.title ?? fallbackTitle;
  const sessionUpdatedAt = state.sessionData?.updatedAt ?? getSelectedSession()?.updatedAt ?? null;
  const subtitle = state.selectedSessionId
    ? `${state.messages.length} messages${sessionUpdatedAt ? ` · updated ${timeAgo(sessionUpdatedAt)}` : ""}`
    : "";
  const backBtn =
    state.sessionStack.length > 0
      ? '<button class="back-btn" data-action="navigate-back">← Back</button>'
      : "";
  const header = `<div class="panel-header"><div style="flex:1;min-width:0;"><h2 class="panel-title">${escapeHtml(title || "Session")}</h2><div class="panel-subtitle">${escapeHtml(subtitle)}</div></div>${buildHeaderActions()}${backBtn}</div>`;
  const body = state.selectedSessionId ? buildMessagesBodyHtml() : `<div class="state">Select a session.</div>`;
  const outline =
    state.selectedSessionId && !state.sessionLoading && !state.sessionError
      ? renderMessageOutline()
      : "";
  el.messages.innerHTML = `${header}<div class="messages-shell"><div class="panel-body">${body}</div>${outline}</div>`;
}

function extractTotal(payload) {
  const raw =
    payload?.total ?? payload?.count ?? payload?.pagination?.total ?? payload?.meta?.total;
  const num = Number(raw);
  return Number.isFinite(num) ? num : null;
}

function extractHasMore(payload, loadedCount, pageSize, receivedCount, totalCount) {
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

async function fetchJson(url, options) {
  const response = await fetch(url, options);
  const text = await response.text();
  let payload = null;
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
    throw new Error(String(reason));
  }
  return payload;
}

async function loadConfig() {
  try {
    const config = await fetchJson("/api/config");
    state.configCapabilities =
      config?.capabilities && typeof config.capabilities === "object"
        ? config.capabilities
        : {};
    state.configWrite = Boolean(config?.write);
    state.configLibrary =
      config?.library && typeof config.library === "object" ? config.library : null;
    state.vendor = config?.vendor ? String(config.vendor) : null;
    state.vendorLabel = config?.label ? String(config.label) : state.vendor;
    if (Array.isArray(config?.sources)) state.sources = config.sources;
    if (config?.sourceId) state.activeSourceId = String(config.sourceId);
    if (!storedThemePreference() && THEME_ORDER.includes(config?.theme)) {
      applyThemePreference(config.theme, { persist: false });
    }
    applyActiveSourceState();
  } catch {
    state.configCapabilities = {};
    state.configWrite = false;
    state.writeEnabled = false;
    applyActiveSourceState();
  }
}

async function loadSources() {
  try {
    const payload = await fetchJson("/api/sources");
    if (Array.isArray(payload?.sources)) state.sources = payload.sources;
    if (!state.activeSourceId && payload?.activeSourceId) {
      state.activeSourceId = String(payload.activeSourceId);
    }
    const activeExists = state.sources.some(
      (source) => String(source?.id ?? "") === String(state.activeSourceId ?? ""),
    );
    if (!activeExists) {
      const fallback = payload?.activeSourceId
        ? String(payload.activeSourceId)
        : state.sources[0]?.id
          ? String(state.sources[0].id)
          : null;
      state.activeSourceId = fallback;
    }
    applyActiveSourceState();
  } catch (error) {
    console.warn("Failed to load sources:", error);
  }
}

async function loadProjects() {
  const requestId = ++projectsRequestId;
  state.projectsLoading = true;
  state.projectsError = null;
  renderProjectsPanel();
  try {
    const payload = await fetchJson(appendSourceParam("/api/projects"));
    if (requestId !== projectsRequestId) return;
    state.projects = extractProjects(payload).map((item, index) => normalizeProject(item, index));
  } catch (error) {
    if (requestId !== projectsRequestId) return;
    state.projectsError = errorMessage(error);
  } finally {
    if (requestId === projectsRequestId) {
      state.projectsLoading = false;
      renderProjectsPanel();
    }
  }
}

async function loadSessions({ reset = false } = {}) {
  const requestQuery = state.sessionsQuery;
  const requestScope = state.sessionsScope;
  const isGlobalSearch = Boolean(requestQuery);
  if (!state.selectedProjectId && !isGlobalSearch) {
    sessionsRequestId++;
    if (reset) {
      state.sessions = [];
      state.sessionsLoading = false;
      state.sessionsLoadingMore = false;
      state.sessionsError = null;
      state.sessionsPage = 1;
      state.sessionsHasMore = false;
      state.sessionsTotal = null;
      renderSessionsPanel();
    }
    return;
  }
  if (reset) {
    state.sessionsLoading = true;
    state.sessionsError = null;
    state.sessionsPage = 1;
    state.sessionsHasMore = false;
    state.sessionsTotal = null;
  } else {
    if (state.sessionsLoadingMore || !state.sessionsHasMore) return;
    state.sessionsLoadingMore = true;
  }
  renderSessionsPanel();
  const projectId = state.selectedProjectId;
  const nextPage = reset ? 1 : state.sessionsPage + 1;
  const requestId = ++sessionsRequestId;
  try {
    const params = new URLSearchParams({ page: String(nextPage), limit: String(state.sessionsLimit) });
    if (requestQuery) params.set("q", requestQuery);
    if (requestScope && requestScope !== "all") params.set("scope", requestScope);
    const base = isGlobalSearch
      ? state.activeSourceId === "all"
        ? "/api/search"
        : "/api/sessions/search"
      : `/api/projects/${encodeURIComponent(projectId)}/sessions`;
    const url = appendSourceParam(`${base}?${params.toString()}`);
    const payload = await fetchJson(url);
    if (
      requestId !== sessionsRequestId ||
      projectId !== state.selectedProjectId ||
      requestQuery !== state.sessionsQuery ||
      requestScope !== state.sessionsScope
    )
      return;
    const incoming = extractSessions(payload).map((item, index) => normalizeSession(item, index));
    if (reset) {
      state.sessions = incoming;
    } else {
      const byId = new Map(state.sessions.map((session) => [session.id, session]));
      for (const item of incoming) byId.set(item.id, item);
      state.sessions = Array.from(byId.values());
    }
    state.sessionsTotal = extractTotal(payload);
    state.sessionsHasMore = extractHasMore(
      payload,
      state.sessions.length,
      state.sessionsLimit,
      incoming.length,
      state.sessionsTotal,
    );
    state.sessionsPage = nextPage;
  } catch (error) {
    if (
      requestId !== sessionsRequestId ||
      projectId !== state.selectedProjectId ||
      requestQuery !== state.sessionsQuery ||
      requestScope !== state.sessionsScope
    )
      return;
    state.sessionsError = errorMessage(error);
  } finally {
    if (
      requestId === sessionsRequestId &&
      projectId === state.selectedProjectId &&
      requestQuery === state.sessionsQuery &&
      requestScope === state.sessionsScope
    ) {
      state.sessionsLoading = false;
      state.sessionsLoadingMore = false;
      renderSessionsPanel();
    }
  }
}

function extractBranches(sessionPayload, sessionObject) {
  const raw = firstArray([
    sessionPayload?.branches,
    sessionObject?.branches,
    sessionPayload?.data?.branches,
  ]);
  return raw.map((branch, index) => ({
    ...branch,
    id: String(branch?.id ?? branch?.name ?? `branch-${index}`),
    label: branch?.label ?? branch?.name ?? branch?.id ?? `Branch ${index + 1}`,
  }));
}

async function loadSessionMetadata(sessionId) {
  state.sessionMeta = null;
  try {
    const payload = await fetchJson(appendSourceParam(`/api/sessions/${encodeURIComponent(sessionId)}/metadata`));
    if (state.selectedSessionId !== sessionId) return;
    state.sessionMeta = payload?.metadata ?? null;
  } catch {
    if (state.selectedSessionId === sessionId) state.sessionMeta = null;
  }
  if (state.selectedSessionId === sessionId) renderMessagesPanel();
}

async function loadSession(sessionId) {
  state.selectedSessionId = sessionId;
  state.sessionLoading = true;
  state.sessionError = null;
  state.sessionData = null;
  state.sessionMeta = null;
  state.messages = [];
  state.events = [];
  state.branches = [];
  renderSessionsPanel();
  renderMessagesPanel();
  void loadSessionMetadata(sessionId);
  const requestId = ++sessionRequestId;
  try {
    const payload = await fetchJson(appendSourceParam(`/api/sessions/${encodeURIComponent(sessionId)}`));
    if (requestId !== sessionRequestId || state.selectedSessionId !== sessionId) return;
    const sessionObject = payload?.session ?? payload?.data?.session ?? payload;
    const selectedSession = getSelectedSession();
    state.sessionData = {
      id: String(sessionObject?.id ?? sessionObject?.session_id ?? sessionId),
      title: sessionObject?.title ?? sessionObject?.name ?? selectedSession?.title ?? "Untitled",
      parentId: sessionObject?.parent_id ?? sessionObject?.parentId ?? null,
      updatedAt: parseTimestamp(
        sessionObject?.time_updated ??
          sessionObject?.updated_at ??
          sessionObject?.time_created ??
          sessionObject?.created_at,
      ),
    };
    const rawMessages = extractMessages(payload);
    const withSubagents = appendSubagentRefs(rawMessages, extractSubagents(payload));
    state.messages = withSubagents.map((item, index) => normalizeMessage(item, index));
    state.events = normalizeEvents(extractEvents(payload));
    state.branches = extractBranches(payload, sessionObject);
  } catch (error) {
    if (requestId !== sessionRequestId || state.selectedSessionId !== sessionId) return;
    state.sessionError = errorMessage(error);
  } finally {
    if (requestId === sessionRequestId && state.selectedSessionId === sessionId) {
      state.sessionLoading = false;
      renderMessagesPanel();
    }
  }
}

function downloadBlob(content, filename, mime) {
  const blob =
    content instanceof Blob ? content : new Blob([content], { type: mime || "text/plain" });
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = objectUrl;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}

function sessionExportBaseName() {
  const raw = state.sessionData?.title || getSelectedSession()?.title || "session";
  const slug = String(raw)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return slug || "session";
}

function exportExtension(format, isPlugin, plugin) {
  if (isPlugin) return plugin?.extension || "txt";
  if (format === "mbsksacc") return "mbsksacc";
  if (format === "json") return "json";
  if (format === "html") return "html";
  return "md";
}

async function exportPluginSession(format, base) {
  const plugin = (window.OCV?.listExportFormats?.() ?? []).find((item) => item.id === format);
  if (!plugin) return;
  const content = plugin.build({ session: state.sessionData, messages: state.messages, state });
  downloadBlob(
    content,
    `${base}.${exportExtension(format, true, plugin)}`,
    plugin.mime || "text/plain",
  );
}

async function exportSession(format, options = {}) {
  if (!state.selectedSessionId || !format) return;
  const base = sessionExportBaseName();
  try {
    if (options.isPlugin) {
      await exportPluginSession(format, base);
      return;
    }
    const params = new URLSearchParams({ format });
    if (format === "mbsksacc") params.set("profile", options.profile || "readable");
    params.set("includeSubagents", String(state.includeSubagents));
    const url = appendSourceParam(
      `/api/sessions/${encodeURIComponent(state.selectedSessionId)}/export?${params.toString()}`,
    );
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Export failed (HTTP ${response.status})`);
    const blob = await response.blob();
    downloadBlob(blob, `${base}.${exportExtension(format, false)}`, blob.type);
  } catch (error) {
    console.error("Export failed:", error);
    notify(`Export failed: ${errorMessage(error)}`);
  } finally {
    if (state.exportMenuOpen) {
      state.exportMenuOpen = false;
      renderMessagesPanel();
    }
  }
}

function runSessionAction(actionId) {
  const action = (window.OCV?.listSessionActions?.() ?? []).find((item) => item.id === actionId);
  if (!action) return;
  try {
    action.handler({ session: state.sessionData, messages: state.messages, state });
  } catch (error) {
    console.error("OCV session action failed:", error);
  }
}

function clearSelectedSession() {
  state.selectedSessionId = null;
  state.sessionLoading = false;
  state.sessionError = null;
  state.sessionData = null;
  state.messages = [];
  state.events = [];
  state.branches = [];
  state.sessionStack = [];
  renderSessionsPanel();
  renderMessagesPanel();
}

function clearSelectedProject() {
  if (sessionsSearchDebounceTimer) {
    clearTimeout(sessionsSearchDebounceTimer);
    sessionsSearchDebounceTimer = null;
  }
  state.selectedProjectId = null;
  state.sessions = [];
  state.sessionsLoading = false;
  state.sessionsLoadingMore = false;
  state.sessionsError = null;
  state.sessionsPage = 1;
  state.sessionsHasMore = false;
  state.sessionsTotal = null;
  state.sessionsQuery = "";
  state.sessionsScope = "all";
  clearSelectedSession();
  renderProjectsPanel();
  renderSessionsPanel();
}

function resetWorkspaceForSource() {
  if (sessionsSearchDebounceTimer) {
    clearTimeout(sessionsSearchDebounceTimer);
    sessionsSearchDebounceTimer = null;
  }
  state.projects = [];
  state.projectsError = null;
  state.selectedProjectId = null;
  state.sessions = [];
  state.sessionsLoading = false;
  state.sessionsLoadingMore = false;
  state.sessionsError = null;
  state.sessionsPage = 1;
  state.sessionsHasMore = false;
  state.sessionsTotal = null;
  state.sessionsQuery = "";
  state.sessionsScope = "all";
  state.selectedSessionId = null;
  state.sessionLoading = false;
  state.sessionError = null;
  state.sessionData = null;
  state.messages = [];
  state.events = [];
  state.branches = [];
  state.sessionStack = [];
  state.selectMode = false;
  state.selectedProjectIds.clear();
  state.selectedSessionIds.clear();
  state.exportMenuOpen = false;
}

async function switchSource(sourceId) {
  const nextId = sourceId ? String(sourceId) : null;
  if (nextId && nextId === String(state.activeSourceId ?? "")) {
    renderProjectsPanel();
    return;
  }
  state.activeSourceId = nextId;
  applyActiveSourceState();
  resetWorkspaceForSource();
  renderProjectsPanel();
  renderSessionsPanel();
  renderMessagesPanel();
  renderBulkBar();
  await loadProjects();
}

function getMessagesScrollTop() {
  const panelBody = el.messages.querySelector(".panel-body");
  return panelBody ? panelBody.scrollTop : 0;
}

function restoreMessagesScrollTop(scrollTop) {
  requestAnimationFrame(() => {
    const panelBody = el.messages.querySelector(".panel-body");
    if (!panelBody) return;
    panelBody.scrollTop = Number.isFinite(scrollTop) ? scrollTop : 0;
  });
}

async function navigateBack() {
  const previous = state.sessionStack.pop();
  if (!previous?.sessionId) return;
  await loadSession(previous.sessionId);
  restoreMessagesScrollTop(previous.scrollTop);
}

function findPackSource(packId) {
  const pack = state.archives.packs.find((item) => String(item?.id ?? "") === String(packId));
  const direct =
    state.sources.find(
      (source) =>
        String(source?.packId ?? source?.pack_id ?? "") === String(packId) ||
        String(source?.id ?? "") === `pack:${packId}` ||
        String(source?.id ?? "") === `library:${packId}`,
    ) ||
    state.sources.find((source) => {
      if (source?.kind !== "archive") return false;
      const haystack = `${source?.id ?? ""} ${source?.label ?? ""} ${source?.path ?? ""}`;
      return (
        haystack.includes(String(packId)) ||
        Boolean(pack?.filename && haystack.includes(String(pack.filename)))
      );
    });
  return direct || state.sources.find((source) => source?.kind === "library") || null;
}

async function loadArchives() {
  state.libraryLoading = true;
  state.libraryError = null;
  if (state.libraryOpen) renderModals();
  try {
    const payload = await fetchJson("/api/archives");
    state.archives = {
      packs: Array.isArray(payload?.packs) ? payload.packs : [],
      stats: payload?.stats && typeof payload.stats === "object" ? payload.stats : null,
    };
  } catch (error) {
    state.libraryError = errorMessage(error);
  } finally {
    state.libraryLoading = false;
    if (state.libraryOpen) {
      renderModals();
      renderProjectsPanel();
    }
  }
}

async function importArchiveFile(file) {
  if (!file) return;
  try {
    notify(`Importing ${file.name}…`);
    const form = new FormData();
    form.append("file", file, file.name);
    const payload = await fetchJson("/api/archives/import", { method: "POST", body: form });
    const pack = payload?.pack;
    const name = pack?.filename || file.name;
    notify(payload?.deduplicated ? `Archive already in library: ${name}` : `Imported archive: ${name}`);
    await loadSources();
    if (state.libraryOpen) await loadArchives();
    renderProjectsPanel();
  } catch (error) {
    const message = errorMessage(error);
    notify(`Import failed: ${message}`);
    if (state.libraryOpen) {
      state.libraryError = message;
      renderModals();
    }
  }
}

async function importArchiveFiles(fileList) {
  const files = Array.from(fileList ?? []).filter(Boolean);
  for (const file of files) await importArchiveFile(file);
}

async function openArchivePath(rawPath) {
  const path = String(rawPath ?? "").trim();
  if (!path) {
    state.libraryError = "Enter an archive file or unpacked folder path.";
    renderModals();
    return;
  }
  try {
    notify("Opening archive…");
    const payload = await fetchJson("/api/sources/open", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path }),
    });
    const source = payload?.source;
    if (!source?.id) throw new Error("Server did not return a source registration");
    const id = String(source.id);
    const index = state.sources.findIndex((item) => String(item?.id ?? "") === id);
    if (index >= 0) state.sources[index] = source;
    else state.sources.push(source);
    state.libraryOpen = false;
    state.libraryError = null;
    renderModals();
    await switchSource(id);
  } catch (error) {
    state.libraryError = errorMessage(error);
    if (state.libraryOpen) renderModals();
    else notify(`Open failed: ${state.libraryError}`);
  }
}

function eventHasFiles(event) {
  const dt = event.dataTransfer;
  if (!dt) return false;
  if (dt.files && dt.files.length > 0) return true;
  return Array.from(dt.types || []).includes("Files");
}

function setDropOverlayVisible(visible) {
  if (!el.dropOverlay) return;
  el.dropOverlay.hidden = !visible;
}

async function actionSelectProject(target) {
  const projectId = target.dataset.projectId;
  if (!projectId || projectId === state.selectedProjectId) return;
  if (sessionsSearchDebounceTimer) {
    clearTimeout(sessionsSearchDebounceTimer);
    sessionsSearchDebounceTimer = null;
  }
  state.selectedProjectId = projectId;
  state.sessions = [];
  state.sessionsError = null;
  state.sessionsHasMore = false;
  state.sessionsQuery = "";
  state.sessionsScope = "all";
  clearSelectedSession();
  renderProjectsPanel();
  renderSessionsPanel();
  await loadSessions({ reset: true });
}

async function actionSelectSession(target) {
  const sessionId = target.dataset.sessionId;
  if (!sessionId) return;
  state.sessionStack = [];
  await loadSession(sessionId);
}

async function actionNavigateSubagent(target) {
  const sessionId = target.dataset.sessionId;
  if (!sessionId || !state.selectedSessionId || sessionId === state.selectedSessionId) return;
  state.sessionStack.push({ sessionId: state.selectedSessionId, scrollTop: getMessagesScrollTop() });
  await loadSession(sessionId);
}

async function actionToggleResult(target) {
  const shortEl = document.getElementById(target.dataset.shortId || "");
  const fullEl = document.getElementById(target.dataset.fullId || "");
  if (!shortEl || !fullEl) return;
  const expanded = target.dataset.expanded === "true";
  shortEl.hidden = !expanded;
  fullEl.hidden = expanded;
  target.dataset.expanded = expanded ? "false" : "true";
  target.textContent = expanded ? "Show more" : "Show less";
}

async function actionExportSession(target) {
  state.exportMenuOpen = false;
  await exportSession(target.dataset.format, {
    profile: target.dataset.profile,
    isPlugin: target.dataset.plugin === "true",
  });
}

async function patchSessionMetadata(patch, notifyLabel) {
  const sessionId = state.selectedSessionId;
  if (!sessionId) return null;
  try {
    const payload = await fetchJson(
      appendSourceParam(`/api/sessions/${encodeURIComponent(sessionId)}/metadata`),
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      },
    );
    state.sessionMeta = payload?.metadata ?? state.sessionMeta;
    if (notifyLabel) notify(notifyLabel);
    renderSessionsPanel();
    renderMessagesPanel();
    return state.sessionMeta;
  } catch (error) {
    notify(`Update failed: ${errorMessage(error)}`);
    return null;
  }
}

async function actionToggleSessionMeta(field, label) {
  const meta = state.sessionMeta ?? {};
  await patchSessionMetadata(
    { [field]: !meta[field] },
    `${label}: ${meta[field] ? "off" : "on"}`,
  );
}

async function actionEditTags() {
  const current = Array.isArray(state.sessionMeta?.tags) ? state.sessionMeta.tags : [];
  const raw = window.prompt("Tags (comma separated)", current.join(", "));
  if (raw === null) return;
  const tags = raw
    .split(",")
    .map((tag) => tag.trim())
    .filter(Boolean);
  await patchSessionMetadata({ tags }, "Tags updated.");
}

async function actionTrashSession() {
  const sessionId = state.selectedSessionId;
  if (!sessionId) return;
  const ok = window.confirm("Move this session to Trash? You can restore it later; data is not purged.");
  if (!ok) return;
  try {
    const payload = await fetchJson(
      appendSourceParam(`/api/sessions/${encodeURIComponent(sessionId)}/trash`),
      { method: "POST" },
    );
    state.sessionMeta = payload?.metadata ?? state.sessionMeta;
    notify("Moved to Trash.");
    await loadSessions({ reset: true });
    renderMessagesPanel();
  } catch (error) {
    notify(`Trash failed: ${errorMessage(error)}`);
  }
}

async function actionRestoreSession() {
  const sessionId = state.selectedSessionId;
  if (!sessionId) return;
  try {
    const payload = await fetchJson(
      appendSourceParam(`/api/sessions/${encodeURIComponent(sessionId)}/restore`),
      { method: "POST" },
    );
    state.sessionMeta = payload?.metadata ?? state.sessionMeta;
    notify("Session restored.");
    await loadSessions({ reset: true });
    renderMessagesPanel();
  } catch (error) {
    notify(`Restore failed: ${errorMessage(error)}`);
  }
}

async function actionPurgeSession() {
  const sessionId = state.selectedSessionId;
  if (!sessionId) return;
  const ok = window.confirm(
    "Purge this session permanently? It is removed from library views and cannot be restored.",
  );
  if (!ok) return;
  try {
    await fetchJson(appendSourceParam(`/api/sessions/${encodeURIComponent(sessionId)}/purge`), {
      method: "POST",
    });
    notify("Session purged.");
    clearSelectedSession();
    await loadSessions({ reset: true });
  } catch (error) {
    notify(`Purge failed: ${errorMessage(error)}`);
  }
}

async function actionDeleteSession() {
  if (!state.writeEnabled || state.capabilities.delete === false) return;
  const sessionId = state.selectedSessionId;
  if (!sessionId) return;
  const title = state.sessionData?.title || getSelectedSession()?.title || sessionId;
  const ok = window.confirm(`Delete session "${title}"? This cannot be undone.`);
  if (!ok) return;
  try {
    window.OCV?.host?.setStatus?.("Deleting session…");
    await window.OCV.host.api.deleteSession(sessionId);
    clearSelectedSession();
    await loadSessions({ reset: true });
  } catch (error) {
    console.error("Delete session failed:", error);
    notify(`Delete failed: ${errorMessage(error)}`);
  } finally {
    window.OCV?.host?.clearStatus?.();
  }
}

async function promptPurgeEvents() {
  if (state.capabilities.events === false) return { aggregates: 0, events: 0 };
  const events = await window.OCV.host.eventLogInfo();
  if (!events.available || events.orphanedAggregates <= 0) return { aggregates: 0, events: 0 };
  const ok = window.confirm(
    `The event log holds ${events.events.toLocaleString()} rows across ${events.aggregates.toLocaleString()} aggregates.\n\n` +
      `${events.orphanedAggregates.toLocaleString()} aggregate(s) (~${events.orphanedEvents.toLocaleString()} rows) belong to deleted sessions.\n\nPurge them before reclaiming space?`,
  );
  if (!ok) return { aggregates: 0, events: 0 };
  window.OCV.host.setStatus("Purging orphaned event log…");
  return await window.OCV.host.purgeEvents();
}

async function reclaimVacuum(info, startSize) {
  const mb = (bytes) => (bytes / (1024 * 1024)).toFixed(1);
  let reclaimed = 0;
  if (info.freelistPages <= 0 || state.capabilities.vacuum === false) return reclaimed;
  if (info.autoVacuum === 0) {
    const ok = window.confirm(
      `Reclaim about ${mb(info.reclaimableBytes)} MB?\n\nThe database is not in incremental mode, so the first pass is a one-time full rewrite.`,
    );
    if (!ok) return reclaimed;
    window.OCV.host.setStatus("One-time conversion (full rewrite)…");
    const converted = await window.OCV.host.vacuum("convert");
    return Math.max(0, startSize - converted.info.size);
  }
  const total = info.reclaimableBytes || 1;
  let lastSize = startSize;
  for (let step = 0; step < 5000; step += 1) {
    window.OCV.host.setProgress(Math.max(0, startSize - lastSize), total, "Reclaiming ~200 MB…");
    const result = await window.OCV.host.vacuum("step", 200);
    const current = result.info;
    lastSize = current.size;
    if (current.freelistPages === 0 || current.size >= lastSize) break;
  }
  reclaimed = Math.max(0, startSize - lastSize);
  return reclaimed;
}

async function actionVacuumDb() {
  if (!state.writeEnabled) return;
  const mb = (bytes) => (bytes / (1024 * 1024)).toFixed(1);
  try {
    const startSize = (await window.OCV.host.dbInfo()).size;
    const purged = await promptPurgeEvents();
    const info = await window.OCV.host.dbInfo();
    const startWal = info.walSize;
    const reclaimed = await reclaimVacuum(info, startSize);
    window.OCV.host.setStatus("Checkpointing WAL…");
    const checkpoint =
      state.capabilities.checkpoint !== false
        ? await window.OCV.host.checkpoint()
        : { walSize: 0 };
    const finalInfo = await window.OCV.host.dbInfo();
    const purgeLine = purged.events
      ? `Purged ${purged.events.toLocaleString()} event rows from ${purged.aggregates.toLocaleString()} aggregate(s).\n`
      : "";
    notify(
      `${purgeLine}Done. Database: ${mb(startSize)} MB → ${mb(finalInfo.size)} MB (reclaimed ${mb(reclaimed)} MB) · WAL: ${mb(startWal)} MB → ${mb(checkpoint.walSize)} MB`,
    );
  } catch (error) {
    notify(`Reclaim failed: ${errorMessage(error)}`);
  } finally {
    window.OCV.host.clearStatus();
  }
}

async function actionBulkRun(target) {
  const actionDef = (window.OCV?.listBulkActions?.() ?? []).find(
    (item) => item.id === target.dataset.bulkId,
  );
  if (!actionDef) return;
  if (actionDef.write && !(state.writeEnabled && state.editMode)) return;
  if (actionDef.danger && state.capabilities.delete === false) return;
  try {
    await actionDef.handler({
      projectIds: [...state.selectedProjectIds],
      sessionIds: [...state.selectedSessionIds],
      host: window.OCV?.host,
    });
  } catch (error) {
    console.error("Bulk action failed:", error);
    notify(`Action failed: ${errorMessage(error)}`);
  }
}

async function actionOpenLibrary() {
  state.libraryOpen = true;
  state.pluginsOpen = false;
  renderModals();
  renderProjectsPanel();
  ensureJobStream();
  await Promise.all([
    loadArchives(),
    loadCleanupPresets(),
    loadJobs(),
    loadRetention(),
    loadAudits(),
  ]);
  if (state.libraryOpen) renderModals();
}

async function actionLibraryOpenPath() {
  const input = document.getElementById("library-open-path-input");
  await openArchivePath(input ? input.value : "");
}

async function actionLibraryOpenPack(target) {
  const packId = target.dataset.packId || "";
  let source = findPackSource(packId);
  if (!source || String(source.id ?? "") === String(state.activeSourceId ?? "")) {
    await loadSources();
    source = findPackSource(packId);
  }
  if (!source) {
    notify("No source registration found for this pack.");
    return;
  }
  state.libraryOpen = false;
  renderModals();
  if (String(source.id ?? "") !== String(state.activeSourceId ?? "")) {
    await switchSource(String(source.id));
  } else {
    renderProjectsPanel();
  }
}

async function actionLibraryDeletePack(target) {
  const packId = target.dataset.packId;
  if (!packId) return;
  const pack = state.archives.packs.find((item) => String(item?.id ?? "") === String(packId));
  const name = pack?.filename || packId;
  const ok = window.confirm(
    `Delete "${name}" from the App Library?\n\nThis only removes the imported copy from the library; the original archive file is untouched.`,
  );
  if (!ok) return;
  try {
    const response = await fetch(`/api/archives/${encodeURIComponent(packId)}`, {
      method: "DELETE",
    });
    if (!response.ok) throw new Error(`Delete failed (HTTP ${response.status})`);
    notify(`Removed from library: ${name}`);
    await loadSources();
    await loadArchives();
    renderProjectsPanel();
  } catch (error) {
    state.libraryError = errorMessage(error);
    renderModals();
  }
}

async function actionScrollMessage(target) {
  const messageId = target.dataset.messageId;
  if (!messageId) return;
  const messageEl = document.getElementById(messageDomId(messageId));
  if (!messageEl) return;
  messageEl.scrollIntoView({ behavior: "smooth", block: "start" });
}

const ACTION_HANDLERS = {
  "select-project": actionSelectProject,
  "select-session": actionSelectSession,
  "navigate-subagent": actionNavigateSubagent,
  "navigate-back": async () => {
    if (state.sessionStack.length) await navigateBack();
  },
  "load-more-sessions": async () => {
    loadSessions({ reset: false });
  },
  "toggle-result": actionToggleResult,
  "toggle-message-outline": async () => {
    state.messageOutlineCollapsed = !state.messageOutlineCollapsed;
    renderMessagesPanel();
  },
  "toggle-export-menu": async () => {
    state.exportMenuOpen = !state.exportMenuOpen;
    renderMessagesPanel();
  },
  "export-session": actionExportSession,
  "plugin-session-action": async (target) => {
    runSessionAction(target.dataset.actionId);
  },
  "delete-session": actionDeleteSession,
  "toggle-star": async () => actionToggleSessionMeta("starred", "Star"),
  "toggle-pin": async () => actionToggleSessionMeta("pinned", "Pin"),
  "toggle-hide": async () => actionToggleSessionMeta("hidden", "Hide"),
  "edit-tags": actionEditTags,
  "trash-session": actionTrashSession,
  "restore-session": actionRestoreSession,
  "purge-session": actionPurgeSession,
  "vacuum-db": actionVacuumDb,
  "toggle-edit-mode": async () => {
    if (!state.writeEnabled) return;
    state.editMode = !state.editMode;
    renderProjectsPanel();
    renderSessionsPanel();
    renderMessagesPanel();
    renderBulkBar();
  },
  "toggle-select-mode": async () => {
    state.selectMode = !state.selectMode;
    if (!state.selectMode) {
      state.selectedProjectIds.clear();
      state.selectedSessionIds.clear();
    }
    renderProjectsPanel();
    renderSessionsPanel();
    renderBulkBar();
  },
  "toggle-project-select": async (target) => {
    const projectId = target.dataset.projectId;
    if (!projectId) return;
    if (state.selectedProjectIds.has(projectId)) state.selectedProjectIds.delete(projectId);
    else state.selectedProjectIds.add(projectId);
    renderProjectsPanel();
    renderBulkBar();
  },
  "toggle-session-select": async (target) => {
    const sessionId = target.dataset.sessionId;
    if (!sessionId) return;
    if (state.selectedSessionIds.has(sessionId)) state.selectedSessionIds.delete(sessionId);
    else state.selectedSessionIds.add(sessionId);
    renderSessionsPanel();
    renderBulkBar();
  },
  "bulk-select-all-projects": async () => {
    const allSelected =
      state.projects.length > 0 &&
      state.projects.every((project) => state.selectedProjectIds.has(project.id));
    for (const project of state.projects) {
      if (allSelected) state.selectedProjectIds.delete(project.id);
      else state.selectedProjectIds.add(project.id);
    }
    renderProjectsPanel();
    renderBulkBar();
  },
  "bulk-select-all-sessions": async () => {
    const allSelected =
      state.sessions.length > 0 &&
      state.sessions.every((session) => state.selectedSessionIds.has(session.id));
    for (const session of state.sessions) {
      if (allSelected) state.selectedSessionIds.delete(session.id);
      else state.selectedSessionIds.add(session.id);
    }
    renderSessionsPanel();
    renderBulkBar();
  },
  "bulk-clear": async () => {
    state.selectedProjectIds.clear();
    state.selectedSessionIds.clear();
    renderProjectsPanel();
    renderSessionsPanel();
    renderBulkBar();
  },
  "bulk-run": actionBulkRun,
  "toggle-plugins": async () => {
    state.pluginsOpen = !state.pluginsOpen;
    if (state.pluginsOpen) state.libraryOpen = false;
    renderModals();
    renderProjectsPanel();
  },
  "close-plugins": async () => {
    state.pluginsOpen = false;
    renderModals();
    renderProjectsPanel();
  },
  "open-library": actionOpenLibrary,
  "close-library": async () => {
    state.libraryOpen = false;
    state.libraryError = null;
    renderModals();
    renderProjectsPanel();
  },
  "library-pick-file": async () => {
    const input = document.getElementById("library-file-input");
    if (input) input.click();
  },
  "library-open-path": actionLibraryOpenPath,
  "library-open-pack": actionLibraryOpenPack,
  "library-delete-pack": actionLibraryDeletePack,
  "library-tab": actionLibraryTab,
  "cleanup-preview": actionCleanupPreview,
  "cleanup-apply-download": async () => actionCleanupApply("download"),
  "cleanup-apply-import": async () => actionCleanupApply("import"),
  "save-cleanup-preset": actionSaveCleanupPreset,
  "delete-cleanup-preset": actionDeleteCleanupPreset,
  "move-preflight": actionMovePreflight,
  "move-execute": actionMoveExecute,
  "refresh-jobs": async () => {
    await loadJobs();
    renderModals();
  },
  "cancel-job": actionCancelJob,
  "save-retention": actionSaveRetention,
  "cleanup-retention": actionCleanupRetention,
  "cycle-theme": async () => {
    cycleThemePreference();
  },
  "scroll-message": actionScrollMessage,
};

async function onAction(action, target) {
  const handler = Object.prototype.hasOwnProperty.call(ACTION_HANDLERS, action)
    ? ACTION_HANDLERS[action]
    : null;
  if (!handler) return;
  await handler(target);
}

function handleSessionsSearchInput(target) {
  const trimmed = (target.value ?? "").trim();
  if (target.value !== trimmed) target.value = trimmed;
  state.sessionsQuery = trimmed;
  if (sessionsSearchDebounceTimer) clearTimeout(sessionsSearchDebounceTimer);
  if (!trimmed) {
    sessionsSearchDebounceTimer = null;
    loadSessions({ reset: true });
    return;
  }
  sessionsSearchDebounceTimer = setTimeout(() => {
    sessionsSearchDebounceTimer = null;
    loadSessions({ reset: true });
  }, 300);
}

document.addEventListener("input", (event) => {
  const target = event.target;
  if (!target || target.dataset?.action !== "search-sessions") return;
  handleSessionsSearchInput(target);
});

document.addEventListener(
  "search",
  (event) => {
    const target = event.target;
    if (!target || target.dataset?.action !== "search-sessions") return;
    handleSessionsSearchInput(target);
  },
  true,
);

document.addEventListener("change", (event) => {
  const target = event.target;
  if (!target) return;
  const action = target.dataset?.action;
  if (action === "toggle-plugin") {
    window.OCV?.setEnabled?.(target.dataset.pluginId, target.checked);
    return;
  }
  if (action === "toggle-include-subagents") {
    state.includeSubagents = Boolean(target.checked);
    return;
  }
  if (action === "select-source") {
    void switchSource(target.value);
    return;
  }
  if (action === "library-file-input") {
    const files = Array.from(target.files ?? []);
    target.value = "";
    if (files.length) void importArchiveFiles(files);
    return;
  }
  if (action !== "scope-sessions") return;
  const value = target.value;
  state.sessionsScope = value === "user" || value === "assistant" ? value : "all";
  if (sessionsSearchDebounceTimer) {
    clearTimeout(sessionsSearchDebounceTimer);
    sessionsSearchDebounceTimer = null;
  }
  loadSessions({ reset: true });
});

function closeTopModal() {
  if (state.libraryOpen) {
    state.libraryOpen = false;
    state.libraryError = null;
    renderModals();
    renderProjectsPanel();
    return true;
  }
  if (state.pluginsOpen) {
    state.pluginsOpen = false;
    renderModals();
    renderProjectsPanel();
    return true;
  }
  return false;
}

document.addEventListener("click", (event) => {
  if (event.target.classList?.contains("part-image")) {
    event.preventDefault();
    const src = event.target.src;
    if (!src) return;
    const overlay = document.createElement("div");
    overlay.className = "lightbox-overlay";
    const img = document.createElement("img");
    img.src = src;
    img.className = "lightbox-image";
    overlay.appendChild(img);
    overlay.addEventListener("click", () => overlay.remove());
    document.body.appendChild(overlay);
    return;
  }
  if (event.target.classList?.contains("modal-overlay")) {
    closeTopModal();
    return;
  }
  if (
    state.exportMenuOpen &&
    !event.target.closest(".export-menu-wrap") &&
    !event.target.closest('[data-action="toggle-export-menu"]')
  ) {
    state.exportMenuOpen = false;
    renderMessagesPanel();
  }
  const target = event.target.closest("[data-action]");
  if (!target) return;
  const action = target.dataset.action;
  if (
    action === "search-sessions" ||
    action === "scope-sessions" ||
    action === "toggle-plugin" ||
    action === "select-source" ||
    action === "toggle-include-subagents" ||
    action === "library-file-input"
  ) {
    return;
  }
  event.preventDefault();
  void onAction(action, target);
});

document.addEventListener("keydown", async (event) => {
  if (event.key !== "Escape") return;
  const lightbox = document.querySelector(".lightbox-overlay");
  if (lightbox) {
    lightbox.remove();
    return;
  }
  if (state.exportMenuOpen) {
    state.exportMenuOpen = false;
    renderMessagesPanel();
    return;
  }
  if (closeTopModal()) return;
  const activeEl = document.activeElement;
  if (activeEl && activeEl.dataset?.action === "search-sessions") {
    event.preventDefault();
    if (state.sessionsQuery) {
      state.sessionsQuery = "";
      activeEl.value = "";
      if (sessionsSearchDebounceTimer) {
        clearTimeout(sessionsSearchDebounceTimer);
        sessionsSearchDebounceTimer = null;
      }
      loadSessions({ reset: true });
      return;
    }
    activeEl.blur();
    return;
  }
  if (state.sessionStack.length > 0) {
    event.preventDefault();
    await navigateBack();
    return;
  }
  if (state.selectedSessionId) {
    clearSelectedSession();
    return;
  }
  if (state.selectedProjectId) clearSelectedProject();
});

window.addEventListener("dragenter", (event) => {
  if (!eventHasFiles(event)) return;
  event.preventDefault();
  dragDepth += 1;
  setDropOverlayVisible(true);
});

window.addEventListener("dragover", (event) => {
  if (!eventHasFiles(event)) return;
  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
});

window.addEventListener("dragleave", (event) => {
  if (!eventHasFiles(event)) return;
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) setDropOverlayVisible(false);
});

window.addEventListener("drop", (event) => {
  if (!eventHasFiles(event)) return;
  event.preventDefault();
  dragDepth = 0;
  setDropOverlayVisible(false);
  const files = Array.from(event.dataTransfer?.files ?? []);
  if (files.length) void importArchiveFiles(files);
});

function initialRender() {
  renderProjectsPanel();
  renderSessionsPanel();
  renderMessagesPanel();
  renderBulkBar();
  renderModals();
  renderStatus();
}

if (window.OCV?.host) {
  Object.assign(window.OCV.host, {
    getActiveSourceId: () => state.activeSourceId,
    getSources: () => state.sources.map((source) => ({ ...source })),
    getProjects: () =>
      state.projects.map((project) => ({
        id: project.id,
        name: project.name,
        worktree: project.worktree,
      })),
    getSessions: () =>
      state.sessions.map((session) => ({
        id: session.id,
        title: session.title,
        projectId: session.projectId,
      })),
    getSelection: () => ({
      projectIds: [...state.selectedProjectIds],
      sessionIds: [...state.selectedSessionIds],
    }),
    clearSelection: () => {
      state.selectedProjectIds.clear();
      state.selectedSessionIds.clear();
      renderProjectsPanel();
      renderSessionsPanel();
      renderBulkBar();
    },
    download: (filename, content, mime) => downloadBlob(content, filename, mime),
    createZip: (entries) => window.OCV.helpers.createZip(entries),
    dbInfo: () => fetchJson(appendSourceParam("/api/db")),
    eventLogInfo: () => fetchJson(appendSourceParam("/api/events")),
    purgeEvents: async () => {
      const response = await fetch(appendSourceParam("/api/purge-events"), { method: "POST" });
      if (!response.ok) throw new Error(`Purge failed (HTTP ${response.status})`);
      return response.json();
    },
    vacuum: async (mode = "full", mb = 200) => {
      const response = await fetch(appendSourceParam("/api/vacuum"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode, mb }),
      });
      if (!response.ok) throw new Error(`Vacuum failed (HTTP ${response.status})`);
      return response.json();
    },
    checkpoint: async () => {
      const response = await fetch(appendSourceParam("/api/checkpoint"), { method: "POST" });
      if (!response.ok) throw new Error(`Checkpoint failed (HTTP ${response.status})`);
      return response.json();
    },
    notify: (message) => notify(String(message)),
    setStatus: (label) => {
      state.status = { label };
      renderStatus();
    },
    setProgress: (current, total, label) => {
      state.status = { label, current, total };
      renderStatus();
    },
    clearStatus: () => {
      state.status = null;
      renderStatus();
    },
    refresh: () => {
      loadProjects();
      if (state.selectedProjectId) loadSessions({ reset: true });
    },
    render: () => {
      renderProjectsPanel();
      renderSessionsPanel();
      renderMessagesPanel();
      renderBulkBar();
    },
    onPluginsChanged: () => {
      if (!hasBulkActions()) {
        state.selectMode = false;
        state.selectedProjectIds.clear();
        state.selectedSessionIds.clear();
      }
      renderProjectsPanel();
      renderSessionsPanel();
      renderMessagesPanel();
      renderBulkBar();
      renderModals();
    },
    api: {
      getProjectSessions: async (projectId) => {
        const sessions = [];
        let page = 1;
        const limit = 200;
        while (true) {
          const url = appendSourceParam(
            `/api/projects/${encodeURIComponent(projectId)}/sessions?page=${page}&limit=${limit}`,
          );
          const payload = await fetchJson(url);
          const items = Array.isArray(payload?.sessions) ? payload.sessions : [];
          sessions.push(...items);
          const total = Number(payload?.total);
          if (
            !Number.isFinite(total) ||
            sessions.length >= total ||
            items.length === 0 ||
            page > 100
          ) {
            break;
          }
          page += 1;
        }
        return sessions;
      },
      getSessionDetail: (sessionId) =>
        fetchJson(appendSourceParam(`/api/sessions/${encodeURIComponent(sessionId)}`)),
      deleteProject: async (id) => {
        const response = await fetch(
          appendSourceParam(`/api/projects/${encodeURIComponent(id)}`),
          { method: "DELETE" },
        );
        if (!response.ok) throw new Error(`Delete project failed (HTTP ${response.status})`);
        return response.json();
      },
      deleteSession: async (id) => {
        const response = await fetch(
          appendSourceParam(`/api/sessions/${encodeURIComponent(id)}`),
          { method: "DELETE" },
        );
        if (!response.ok) throw new Error(`Delete session failed (HTTP ${response.status})`);
        return response.json();
      },
      getSessionMetadata: (sessionId) =>
        fetchJson(appendSourceParam(`/api/sessions/${encodeURIComponent(sessionId)}/metadata`)),
      patchSessionMetadata: (sessionId, patch) =>
        fetchJson(appendSourceParam(`/api/sessions/${encodeURIComponent(sessionId)}/metadata`), {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(patch),
        }),
      trashSession: (sessionId) =>
        fetchJson(appendSourceParam(`/api/sessions/${encodeURIComponent(sessionId)}/trash`), {
          method: "POST",
        }),
      restoreSession: (sessionId) =>
        fetchJson(appendSourceParam(`/api/sessions/${encodeURIComponent(sessionId)}/restore`), {
          method: "POST",
        }),
      purgeSession: (sessionId) =>
        fetchJson(appendSourceParam(`/api/sessions/${encodeURIComponent(sessionId)}/purge`), {
          method: "POST",
        }),
      cleanupPreview: (body) =>
        fetchJson("/api/cleanup/preview", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }),
      movePreflight: (body) =>
        fetchJson("/api/move/preflight", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }),
      moveExecute: (body) =>
        fetchJson("/api/move", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }),
      bulkDelete: async (projectIds, sessionIds) => {
        const response = await fetch("/api/bulk-delete", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ projectIds, sessionIds, sourceId: state.activeSourceId }),
        });
        if (!response.ok) throw new Error(`Bulk delete failed (HTTP ${response.status})`);
        return response.json();
      },
    },
  });
}

async function loadPlugins() {
  try {
    const payload = await fetchJson("/api/plugins");
    const files = Array.isArray(payload?.plugins) ? payload.plugins : [];
    for (const file of files) {
      await new Promise((resolve) => {
        const script = document.createElement("script");
        script.src = `/plugins/${encodeURIComponent(file)}`;
        script.onload = resolve;
        script.onerror = resolve;
        document.head.appendChild(script);
      });
    }
    window.OCV?._activateAll?.();
    window.OCV?._markReady?.();
  } catch (error) {
    console.warn("Failed to load plugins:", error);
  }
}

(async () => {
  initTheme();
  await loadConfig();
  await loadSources();
  await loadPlugins();
  initialRender();
  await loadProjects();
})();
