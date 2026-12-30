import { For, Show, createSignal, onCleanup, onMount } from "solid-js";
import ProjectsPanel from "./components/ProjectsPanel";
import SessionsPanel from "./components/SessionsPanel";
import MessagesPanel from "./components/MessagesPanel";
import LibraryModal, { type ImportRequest } from "./components/LibraryModal";
import {
  activeCapabilities,
  clearSelection,
  config,
  libraryOpen,
  navigateBack,
  notify,
  plugins,
  pluginsOpen,
  pluginsVersion,
  projects,
  selectAllProjects,
  selectAllSessions,
  selectMode,
  selectProject,
  selectSession,
  selectedProjectId,
  selectedProjectIds,
  selectedSessionId,
  selectedSessionIds,
  sessionStack,
  sessions,
  setLibraryOpen,
  setLibraryTab,
  setPluginsOpen,
  status,
  toast,
} from "./state/store";
import type { PluginAction } from "./types";

function eventHasFiles(event: DragEvent): boolean {
  const dt = event.dataTransfer;
  if (!dt) return false;
  if (dt.files && dt.files.length > 0) return true;
  return Array.from(dt.types || []).includes("Files");
}

export default function App() {
  const [dropVisible, setDropVisible] = createSignal(false);
  const [lightboxSrc, setLightboxSrc] = createSignal<string | null>(null);
  const [importRequest, setImportRequest] = createSignal<ImportRequest | null>(null);
  let dragDepth = 0;
  let nonce = 0;

  const statusView = () => {
    const message = toast();
    if (message) return { label: message, notice: true };
    return status();
  };

  const canWrite = () =>
    Boolean(config()?.write) && activeCapabilities().write !== false;

  const bulkActions = (): PluginAction[] => {
    pluginsVersion();
    return window.OCV?.listBulkActions?.() ?? [];
  };

  const visibleBulkActions = () =>
    bulkActions()
      .filter((action) => !action.write || canWrite())
      .filter((action) => !action.danger || activeCapabilities().delete !== false);

  const selectionCount = () => selectedProjectIds().size + selectedSessionIds().size;

  const allProjectsSelected = () =>
    projects().length > 0 && projects().every((project) => selectedProjectIds().has(project.id));

  const allSessionsSelected = () =>
    sessions().length > 0 && sessions().every((session) => selectedSessionIds().has(session.id));

  const runBulkAction = async (action: PluginAction) => {
    if (action.write && !canWrite()) return;
    if (action.danger && activeCapabilities().delete === false) return;
    try {
      await action.handler({
        projectIds: [...selectedProjectIds()],
        sessionIds: [...selectedSessionIds()],
        host: window.OCV?.host,
      });
    } catch (error) {
      console.error("Bulk action failed:", error);
      notify(`Action failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  };

  const handleDroppedFiles = (files: File[]) => {
    if (!files.length) return;
    nonce += 1;
    setImportRequest({ files, nonce });
    setLibraryTab("packs");
    setLibraryOpen(true);
  };

  const onDocumentClick = (event: MouseEvent) => {
    const target = event.target as HTMLElement | null;
    if (!target) return;
    const image = target.closest<HTMLImageElement>("img.part-image");
    if (image && image.src) {
      event.preventDefault();
      setLightboxSrc(image.src);
    }
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Escape") return;
    if (lightboxSrc()) {
      setLightboxSrc(null);
      return;
    }
    window.dispatchEvent(new CustomEvent("ocv:escape"));
    if (libraryOpen()) {
      setLibraryOpen(false);
      return;
    }
    if (pluginsOpen()) {
      setPluginsOpen(false);
      return;
    }
    if (sessionStack().length > 0) {
      event.preventDefault();
      void navigateBack();
      return;
    }
    if (selectedSessionId()) {
      void selectSession(null);
      return;
    }
    if (selectedProjectId()) {
      void selectProject(null);
    }
  };

  const onDragEnter = (event: DragEvent) => {
    if (!eventHasFiles(event)) return;
    event.preventDefault();
    dragDepth += 1;
    setDropVisible(true);
  };

  const onDragOver = (event: DragEvent) => {
    if (!eventHasFiles(event)) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
  };

  const onDragLeave = (event: DragEvent) => {
    if (!eventHasFiles(event)) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) setDropVisible(false);
  };

  const onDrop = (event: DragEvent) => {
    if (!eventHasFiles(event)) return;
    event.preventDefault();
    dragDepth = 0;
    setDropVisible(false);
    const files = Array.from(event.dataTransfer?.files ?? []);
    handleDroppedFiles(files);
  };

  onMount(() => {
    document.addEventListener("click", onDocumentClick);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("dragenter", onDragEnter);
    window.addEventListener("dragover", onDragOver);
    window.addEventListener("dragleave", onDragLeave);
    window.addEventListener("drop", onDrop);
  });

  onCleanup(() => {
    document.removeEventListener("click", onDocumentClick);
    document.removeEventListener("keydown", onKeyDown);
    window.removeEventListener("dragenter", onDragEnter);
    window.removeEventListener("dragover", onDragOver);
    window.removeEventListener("dragleave", onDragLeave);
    window.removeEventListener("drop", onDrop);
  });

  return (
    <>
      <ProjectsPanel />
      <SessionsPanel />
      <MessagesPanel />

      <Show when={selectMode()}>
        <div class="bulk-bar">
          <span class="bulk-count">{selectionCount()} selected</span>
          <button
            class="bulk-btn"
            classList={{ active: allProjectsSelected() }}
            disabled={projects().length === 0}
            onClick={() => selectAllProjects(!allProjectsSelected())}
          >
            All projects
          </button>
          <button
            class="bulk-btn"
            classList={{ active: allSessionsSelected() }}
            disabled={sessions().length === 0}
            onClick={() => selectAllSessions(!allSessionsSelected())}
          >
            All sessions
          </button>
          <button
            class="bulk-btn ghost"
            disabled={selectionCount() === 0}
            onClick={() => clearSelection()}
          >
            Clear
          </button>
          <Show when={selectionCount() > 0 && visibleBulkActions().length > 0}>
            <For each={visibleBulkActions()}>
              {(action) => (
                <button
                  class="bulk-btn"
                  classList={{ danger: Boolean(action.danger) }}
                  onClick={() => void runBulkAction(action)}
                >
                  {action.label}
                </button>
              )}
            </For>
          </Show>
        </div>
      </Show>

      <Show when={statusView()}>
        {(state) => {
          const progress = () =>
            typeof state().current === "number" &&
            typeof state().total === "number" &&
            (state().total as number) > 0;
          const percent = () =>
            progress()
              ? Math.max(
                  0,
                  Math.min(
                    100,
                    Math.round(((state().current as number) / (state().total as number)) * 100),
                  ),
                )
              : 0;
          return (
            <div
              class="status-toast"
              classList={{ "is-notice": Boolean(state().notice) }}
              role="status"
            >
              <span class="status-spinner" aria-hidden="true" />
              <div class="status-body">
                <div class="status-label">{state().label || "Working…"}</div>
                <Show when={progress()}>
                  <div class="status-progress">
                    <div class="status-progress-fill" style={{ width: `${percent()}%` }} />
                  </div>
                  <div class="status-count">
                    {state().current} / {state().total}
                  </div>
                </Show>
              </div>
            </div>
          );
        }}
      </Show>

      <Show when={dropVisible()}>
        <div class="drop-overlay">
          <div class="drop-overlay-card">
            <div class="drop-overlay-icon" aria-hidden="true">
              📦
            </div>
            <div class="drop-overlay-title">Drop .mbsksacc archive to import</div>
            <div class="drop-overlay-subtitle">Imports into your local Library (read-only)</div>
          </div>
        </div>
      </Show>

      <Show when={pluginsOpen()}>
        <div
          class="modal-overlay"
          onClick={(event) => {
            if (event.target === event.currentTarget) setPluginsOpen(false);
          }}
        >
          <div class="modal" role="dialog" aria-label="Plugins">
            <div class="modal-header">
              <h3>Plugins</h3>
              <button class="header-btn" onClick={() => setPluginsOpen(false)}>
                Close
              </button>
            </div>
            <div class="modal-body">
              <Show
                when={plugins().length > 0}
                fallback={<div class="state">No plugins found in public/plugins/.</div>}
              >
                <For each={plugins()}>
                  {(plugin) => (
                    <label class="plugin-row">
                      <input
                        type="checkbox"
                        checked={plugin.enabled}
                        onChange={(event) =>
                          window.OCV?.setEnabled?.(plugin.id, event.currentTarget.checked)
                        }
                      />
                      <span class="plugin-info">
                        <span class="plugin-name">{plugin.name}</span>
                        <Show when={plugin.description}>
                          <span class="plugin-desc">{plugin.description}</span>
                        </Show>
                      </span>
                    </label>
                  )}
                </For>
              </Show>
            </div>
          </div>
        </div>
      </Show>

      <LibraryModal importRequest={importRequest()} />

      <Show when={lightboxSrc()}>
        {(src) => (
          <div class="lightbox-overlay" onClick={() => setLightboxSrc(null)}>
            <img class="lightbox-image" src={src()} alt="Expanded attachment" />
          </div>
        )}
      </Show>
    </>
  );
}
