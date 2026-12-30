import { For, Show, createSignal } from "solid-js";
import {
  activeCapabilities,
  activeSource,
  activeSourceId,
  config,
  cycleThemeMode,
  globalSearch,
  hasBulkActions,
  libraryOpen,
  pluginsOpen,
  setPluginsOpen,
  loadProjects,
  loadSources,
  notify,
  openSourcePath,
  plugins,
  projects,
  projectsError,
  projectsLoading,
  runSearch,
  selectMode,
  sessionQuery,
  setLibraryOpen,
  setSessionQuery,
  setSessionScope,
  sessionScope,
  sources,
  switchSource,
  themeMode,
  toggleSelectMode,
  toggleProjectSelection,
  selectedProjectIds,
  selectProject,
  selectedProjectId,
  setStatus,
} from "../state/store";
import { vacuumDb } from "../api/client";
import { formatDate, shortDate, timeAgo } from "../api/normalize";
import { pathBasename, safeColor, truncate } from "../utils/format";
import VirtualList from "./VirtualList";

export default function ProjectsPanel() {
  const [openSourceOpen, setOpenSourceOpen] = createSignal(false);
  const [sourcePath, setSourcePath] = createSignal("");
  const [sourceVendor, setSourceVendor] = createSignal("");

  const readOnly = () => !config()?.write || activeCapabilities().write !== true;
  const vendor = () => config()?.label || config()?.vendor || activeSource()?.vendor || "local";
  const packCount = () => {
    const lib = config()?.library;
    return typeof lib?.packs === "number" ? lib.packs : null;
  };
  const canReclaim = () =>
    Boolean(config()?.write) &&
    (activeCapabilities().vacuum !== false || activeCapabilities().checkpoint !== false);

  const handleSearchInput = (value: string) => {
    setSessionQuery(value);
    if (!value.trim()) void runSearch("");
  };

  const submitSource = async () => {
    const path = sourcePath().trim();
    if (!path) return;
    setOpenSourceOpen(false);
    await openSourcePath(path, sourceVendor() || undefined);
    setSourcePath("");
    setSourceVendor("");
  };

  const reclaim = async () => {
    try {
      setStatus({ label: "Reclaiming database…" });
      await vacuumDb(activeSourceId());
      notify("Database reclaimed");
      await loadProjects();
    } catch (error) {
      notify(`Reclaim failed: ${(error as Error).message}`);
    } finally {
      setStatus(null);
    }
  };

  return (
    <aside id="projects-panel" class="panel">
      <div class="panel-header">
        <div class="projects-header-top">
          <div style={{ "min-width": "0" }}>
            <h2 class="panel-title">Projects</h2>
            <div class="panel-subtitle">
              {projects().length} total · {vendor()}
              <Show when={readOnly()}>
                {" "}
                <span class="ro-badge">read-only</span>
              </Show>
            </div>
          </div>
          <button
            class="header-btn theme-toggle"
            title={`Theme: ${themeMode()} (click to change)`}
            aria-label={`Theme: ${themeMode()}`}
            onClick={() => cycleThemeMode()}
          >
            {themeMode() === "dark" ? "☾" : themeMode() === "light" ? "☀" : "◐"}
          </button>
        </div>
        <div class="source-selector-bar">
          <span
            class="source-dot"
            classList={{
              available: activeSource()?.available !== false && Boolean(activeSource()),
              unavailable: activeSource()?.available === false,
            }}
            title={activeSource()?.error}
          />
          <select
            class="source-select"
            aria-label="Active source"
            disabled={!sources().length}
            value={activeSourceId() ?? ""}
            onChange={(event) => void switchSource(event.currentTarget.value || null)}
          >
            <Show
              when={sources().length}
              fallback={<option value="">No sources detected</option>}
            >
              <For each={sources()}>
                {(source) => {
                  const parts = [source.label || source.vendor || source.id];
                  if (source.kind === "library") parts.push("library");
                  if (source.kind === "archive") parts.push("archive");
                  if (source.available === false) parts.push("unavailable");
                  return (
                    <option value={source.id} disabled={source.available === false}>
                      {parts.join(" · ")}
                    </option>
                  );
                }}
              </For>
            </Show>
          </select>
          <button
            class="header-btn"
            title="Open a local source path"
            onClick={() => setOpenSourceOpen(true)}
          >
            +
          </button>
        </div>
        <div class="projects-quick-actions">
          <button
            class="header-btn"
            classList={{ active: libraryOpen() }}
            onClick={() => setLibraryOpen(!libraryOpen())}
          >
            {packCount() !== null ? `Library (${packCount()})` : "Library"}
          </button>
          <Show when={config()?.write}>
            <button class="header-btn" onClick={() => setOpenSourceOpen(true)}>
              Open path
            </button>
          </Show>
          <Show when={canReclaim()}>
            <button class="header-btn" onClick={() => void reclaim()}>
              Reclaim
            </button>
          </Show>
          <Show when={hasBulkActions()}>
            <button
              class="header-btn"
              classList={{ active: selectMode() }}
              onClick={() => toggleSelectMode()}
            >
              {selectMode() ? "Done" : "Select"}
            </button>
          </Show>
          <button
            class="header-btn"
            classList={{ active: pluginsOpen() }}
            onClick={() => {
              setPluginsOpen(!pluginsOpen());
              setLibraryOpen(false);
            }}
          >
            Plugins{plugins().length ? ` (${plugins().length})` : ""}
          </button>
        </div>
      </div>
      <div class="sessions-toolbar">
        <input
          type="search"
          class="sessions-search"
          aria-label="Search sessions across projects by keyword"
          placeholder="Search all sessions..."
          value={sessionQuery()}
          autocomplete="off"
          spellcheck={false}
          onInput={(event) => handleSearchInput(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") void runSearch(event.currentTarget.value);
          }}
        />
        <select
          class="sessions-scope"
          aria-label="Search scope"
          value={sessionScope()}
          onChange={(event) => {
            setSessionScope(event.currentTarget.value);
            if (globalSearch() || sessionQuery().trim()) void runSearch(sessionQuery());
          }}
        >
          <option value="all">All messages</option>
          <option value="user">User input</option>
          <option value="assistant">Model response</option>
        </select>
      </div>
      <Show when={projectsLoading()}>
        <div class="state">Loading...</div>
      </Show>
      <Show when={projectsError()}>
        <div class="state error">{projectsError()}</div>
      </Show>
      <Show when={!projectsLoading() && !projectsError() && projects().length === 0}>
        <div class="state">No projects found.</div>
      </Show>
      <VirtualList
        items={projects()}
        key={(project) => project.id}
        estimateSize={() => 72}
        class="panel-body"
        empty={<div class="state">No projects found.</div>}
        renderItem={(project) => {
          const inner = (
            <>
              <div class="project-top">
                <span
                  class="dot"
                  style={{ background: safeColor(project.iconColor) }}
                />
                <span class="project-name" title={project.name}>
                  {project.name}
                </span>
                <span
                  class="project-time"
                  title={project.updatedAt ? formatDate(project.updatedAt) : "Unknown"}
                >
                  {project.updatedAt
                    ? `${shortDate(project.updatedAt)} · ${timeAgo(project.updatedAt)}`
                    : timeAgo(null)}
                </span>
              </div>
              <div class="project-path" title={project.worktree || ""}>
                {truncate(project.worktree || "(no worktree path)", 44)}
              </div>
            </>
          );
          return (
            <Show
              when={selectMode()}
              fallback={
                <button
                  class="project-row"
                  classList={{ selected: project.id === selectedProjectId() }}
                  onClick={() => void selectProject(project.id)}
                >
                  {inner}
                </button>
              }
            >
              <div
                class="project-row selectable"
                classList={{ checked: selectedProjectIds().has(project.id) }}
                role="checkbox"
                aria-checked={selectedProjectIds().has(project.id)}
                tabindex="0"
                onClick={() => toggleProjectSelection(project.id)}
              >
                <span
                  class="checkbox"
                  classList={{ checked: selectedProjectIds().has(project.id) }}
                />
                <div class="project-row-body">{inner}</div>
              </div>
            </Show>
          );
        }}
      />
      <Show when={openSourceOpen()}>
        <div class="modal-overlay" onClick={(e) => e.target === e.currentTarget && setOpenSourceOpen(false)}>
          <div class="modal" role="dialog" aria-label="Open source">
            <div class="modal-header">
              <h3>Open source</h3>
              <button class="header-btn" onClick={() => setOpenSourceOpen(false)}>
                Close
              </button>
            </div>
            <div class="modal-body">
              <div class="library-control-box">
                <div class="library-control-desc">
                  Register and open a local vendor storage path.
                </div>
                <div class="form-grid">
                  <label class="form-field">
                    <span>Path</span>
                    <input
                      class="library-input"
                      type="text"
                      placeholder="/path/to/source or vendor:/path"
                      value={sourcePath()}
                      onInput={(e) => setSourcePath(e.currentTarget.value)}
                    />
                  </label>
                  <label class="form-field">
                    <span>Vendor (optional)</span>
                    <input
                      class="library-input"
                      type="text"
                      placeholder="opencode-v1, pi, antigravity…"
                      value={sourceVendor()}
                      onInput={(e) => setSourceVendor(e.currentTarget.value)}
                    />
                  </label>
                </div>
                <div class="form-actions">
                  <button class="header-btn primary" onClick={() => void submitSource()}>
                    Open source
                  </button>
                  <button class="header-btn" onClick={() => void loadSources()}>
                    Refresh sources
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </Show>
    </aside>
  );
}
