import { For, Show, createMemo, createSignal, onCleanup, onMount } from "solid-js";
import VirtualList from "./VirtualList";
import {
  activeCapabilities,
  activeSource,
  activeSourceId,
  config,
  loadConfig,
  loadProjects,
  loadSessions,
  loadSources,
  navigateBack,
  notify,
  pluginsVersion,
  restoreSessionFromTrash,
  selectSession,
  selectedSessionId,
  sessionDetail,
  sessionDetailError,
  sessionDetailLoading,
  sessionMetadata,
  sessionStack,
  purgeSessionCompletely,
  updateSessionMetadata,
  moveSessionToTrash,
} from "../state/store";
import {
  downloadBlob,
  exportLibraryArchive,
  exportSessionFile,
  getCleanupPresets,
  scopedUrl,
} from "../api/client";
import type { CleanupPreset, NormalizedMessage } from "../types";
import {
  escapeHtml,
  formatDate,
  renderBranchPills,
  renderEvent,
  renderMessage,
  resolveImageUrl,
  shortDate,
  sortEntriesByOrdinal,
  timeAgo,
  toDisplayString,
} from "../transcript/renderer";
import { slugify, truncate } from "../utils/format";

interface TimelineEntry {
  kind: "message" | "event" | "subagent";
  item: any;
  key: string;
}

interface CleanupAction {
  id?: string;
  label?: string;
  description?: string;
  estimatedBytes?: number;
  estimatedCount?: number;
  [key: string]: unknown;
}

function extractCleanupActions(preview: any): CleanupAction[] {
  if (!preview) return [];
  if (Array.isArray(preview.items)) return preview.items;
  if (Array.isArray(preview.actions)) return preview.actions;
  if (Array.isArray(preview.candidates)) return preview.candidates;
  return [];
}

function sessionExportBaseName(detail: any, fallbackTitle: string): string {
  const raw = detail?.title || fallbackTitle || "session";
  return slugify(String(raw), 60) || "session";
}

function messagePreview(message: any): string {
  for (const part of message?.parts ?? []) {
    const type = String(part?.type ?? "text").toLowerCase();
    if (type !== "text" && type !== "reasoning") continue;
    const text = toDisplayString(part?.text ?? part?.content ?? part?.value)
      .replace(/\s+/g, " ")
      .trim();
    if (text) return truncate(text, 86);
  }
  return "(empty user input)";
}

export default function MessagesPanel() {
  const [outlineCollapsed, setOutlineCollapsed] = createSignal(false);
  const [exportMenuOpen, setExportMenuOpen] = createSignal(false);
  const [includeSubagents, setIncludeSubagents] = createSignal(true);
  const [profile, setProfile] = createSignal<"readable" | "compact">("readable");
  const [presets, setPresets] = createSignal<CleanupPreset[]>([]);
  const [presetId, setPresetId] = createSignal("");
  const [deleteFromLibrary, setDeleteFromLibrary] = createSignal(false);
  const [exporting, setExporting] = createSignal(false);
  let rootRef: HTMLDivElement | undefined;
  let menuRef: HTMLDivElement | undefined;

  const detail = () => sessionDetail();
  const messages = () => detail()?.messages ?? [];
  const events = () => detail()?.events ?? [];
  const branches = () => detail()?.branches ?? [];
  const isLibrarySource = () => {
    const source = activeSource();
    if (source?.kind === "library") return true;
    const vendor = String(source?.vendor ?? config()?.vendor ?? "").toLowerCase();
    return vendor === "library" || activeSourceId() === "library";
  };

  const timeline = createMemo<TimelineEntry[]>(() => {
    const sorted = sortEntriesByOrdinal(messages() as any, events() as any);
    return sorted.map((entry: any, idx: number) => ({
      kind: entry.kind,
      item: entry.item,
      key: `${entry.kind}-${entry.item?.id ?? idx}`,
    }));
  });

  const userMessages = createMemo(() =>
    messages().filter((message: NormalizedMessage) => message._type !== "subagent" && message.role === "user"),
  );

  const transcriptOptions = () => ({
    plugins: pluginsVersion(),
    searchQuery: "",
    getPartRenderer: (type: string) => window.OCV?.getPartRenderer?.(type) ?? null,
    resolveAssetUrl: (assetRef: unknown, part: any) => {
      const ref = String(assetRef ?? "");
      if (/^data:/.test(ref)) return ref;
      if (/^[a-f0-9]{64}$/i.test(ref)) {
        return scopedUrl(`/api/assets/${encodeURIComponent(ref)}`, activeSourceId());
      }
      const sha = part?.sha256 ?? part?.assetId ?? part?.asset_id;
      if (typeof sha === "string" && /^[a-f0-9]{64}$/i.test(sha)) {
        return scopedUrl(`/api/assets/${encodeURIComponent(sha)}`, activeSourceId());
      }
      if (part?.id) {
        return scopedUrl(`/api/parts/${encodeURIComponent(part.id)}/image`, activeSourceId());
      }
      return null;
    },
    getPartImageUrl: (part: any) => {
      const direct = resolveImageUrl(part, {});
      if (direct) return direct;
      const sha = part?.sha256 ?? part?.assetId ?? part?.asset_id;
      if (typeof sha === "string" && /^[a-f0-9]{64}$/i.test(sha)) {
        return scopedUrl(`/api/assets/${encodeURIComponent(sha)}`, activeSourceId());
      }
      if (part?.hasImage && part?.id) {
        return scopedUrl(`/api/parts/${encodeURIComponent(part.id)}/image`, activeSourceId());
      }
      return null;
    },
  });

  const renderEntry = (entry: TimelineEntry) => {
    const options = transcriptOptions();
    if (entry.kind === "subagent") return renderMessage({ ...entry.item, _type: "subagent" }, options);
    if (entry.kind === "event") return renderEvent(entry.item, options);
    return renderMessage(entry.item, options);
  };

  const handleRootClick = (event: Event) => {
    const target = event.target as HTMLElement | null;
    if (!target) return;
    if (exportMenuOpen() && menuRef && !menuRef.contains(target)) {
      setExportMenuOpen(false);
    }
    const actionTarget = target.closest<HTMLElement>("[data-action]");
    if (!actionTarget) return;
    const action = actionTarget.dataset.action;
    if (action === "toggle-result") {
      event.preventDefault();
      const shortEl = document.getElementById(actionTarget.dataset.shortId ?? "");
      const fullEl = document.getElementById(actionTarget.dataset.fullId ?? "");
      if (!shortEl || !fullEl) return;
      const expanded = actionTarget.dataset.expanded === "true";
      shortEl.hidden = !expanded;
      fullEl.hidden = expanded;
      actionTarget.dataset.expanded = expanded ? "false" : "true";
      actionTarget.textContent = expanded ? "Show more" : "Show less";
      return;
    }
    if (action === "navigate-subagent") {
      const sessionId = actionTarget.dataset.sessionId;
      if (sessionId) void selectSession(sessionId);
    }
  };

  onMount(() => {
    document.addEventListener("click", (event) => {
      const target = event.target as Node | null;
      if (!exportMenuOpen()) return;
      if (menuRef && target && menuRef.contains(target)) return;
      if (rootRef && target && rootRef.contains(target)) return;
      setExportMenuOpen(false);
    });
    const onEscape = () => {
      if (exportMenuOpen()) setExportMenuOpen(false);
    };
    window.addEventListener("ocv:escape", onEscape);
    onCleanup(() => window.removeEventListener("ocv:escape", onEscape));
  });

  const toggleExportMenu = async () => {
    const next = !exportMenuOpen();
    setExportMenuOpen(next);
    if (next) {
      try {
        const loaded = await getCleanupPresets();
        setPresets(Array.isArray(loaded) ? loaded : []);
      } catch {
        setPresets([]);
      }
      if (!isLibrarySource()) setDeleteFromLibrary(false);
    }
  };

  const runPluginExport = (formatId: string, format: any) => {
    try {
      const content = format.build({
        session: detail(),
        messages: messages(),
        state: {
          selectedSessionId: selectedSessionId(),
          activeSourceId: activeSourceId(),
          sessionMeta: sessionMetadata(),
          messages: messages(),
          sessionData: detail(),
          includeSubagents: includeSubagents(),
        },
      });
      const base = sessionExportBaseName(detail(), detail()?.title ?? "session");
      downloadBlob(
        content,
        `${base}.${format.extension || "txt"}`,
        format.mime || "text/plain",
      );
    } catch (error) {
      console.error("OCV export format failed:", error);
      notify(`Export failed: ${(error as Error).message}`);
    }
  };

  const runExport = async (format: string, requestedProfile?: "readable" | "compact") => {
    const sessionId = selectedSessionId();
    if (!sessionId || exporting()) return;
    setExporting(true);
    try {
      if (format === "mbsksacc") {
        const selectedProfile = requestedProfile ?? profile();
        const result = await exportLibraryArchive({
          sessionId,
          sourceId: activeSourceId(),
          format: "mbsksacc",
          profile: selectedProfile,
          includeSubagents: includeSubagents(),
          rules: presetId() || undefined,
          presetId: presetId() || undefined,
          deleteFromLibrary: isLibrarySource() ? deleteFromLibrary() : false,
        });
        downloadBlob(result.blob, result.filename, result.blob.type);
        // Notify plugins/host about downloads where supported.
        if (isLibrarySource() && deleteFromLibrary()) {
          notify("Export completed; session removed from library.");
          await Promise.all([loadConfig(), loadSources(), loadProjects()]);
          await loadSessions({ reset: true });
        } else {
          notify("Export completed.");
        }
      } else {
        const result = await exportSessionFile(sessionId, {
          format,
          sourceId: activeSourceId(),
          includeSubagents: includeSubagents(),
          deleteFromLibrary: isLibrarySource() ? deleteFromLibrary() : false,
        });
        downloadBlob(result.blob, result.filename, result.blob.type);
        if (isLibrarySource() && deleteFromLibrary()) {
          notify("Export completed; session removed from library.");
          await Promise.all([loadConfig(), loadSources(), loadProjects()]);
          await loadSessions({ reset: true });
        } else {
          notify("Export completed.");
        }
      }
    } catch (error) {
      console.error("Export failed:", error);
      notify(`Export failed: ${(error as Error).message}`);
    } finally {
      setExporting(false);
      setExportMenuOpen(false);
    }
  };

  const runSessionAction = (actionId: string) => {
    const action = (window.OCV?.listSessionActions?.() ?? []).find((item) => item.id === actionId);
    if (!action) return;
    try {
      action.handler({
        session: detail(),
        messages: messages(),
        state: {
          selectedSessionId: selectedSessionId(),
          activeSourceId: activeSourceId(),
          sessionMeta: sessionMetadata(),
          messages: messages(),
          sessionData: detail(),
          includeSubagents: includeSubagents(),
        },
      });
    } catch (error) {
      console.error("OCV session action failed:", error);
      notify(`Plugin action failed: ${(error as Error).message}`);
    }
  };

  const editTags = () => {
    const sessionId = selectedSessionId();
    if (!sessionId) return;
    const current = Array.isArray(sessionMetadata()?.tags) ? sessionMetadata()!.tags! : [];
    const raw = window.prompt("Tags (comma separated)", current.join(", "));
    if (raw === null) return;
    const tags = raw
      .split(",")
      .map((tag) => tag.trim())
      .filter(Boolean);
    void updateSessionMetadata(sessionId, { tags });
  };

  const deleteSession = async () => {
    const sessionId = selectedSessionId();
    const capabilities = activeCapabilities();
    if (!sessionId || capabilities.delete === false) return;
    const title = detail()?.title || sessionId;
    if (!window.confirm(`Delete session "${title}"? This cannot be undone.`)) return;
    try {
      await window.OCV?.host?.api?.deleteSession?.(sessionId);
      notify("Session deleted.");
      await loadSessions({ reset: true });
    } catch (error) {
      notify(`Delete failed: ${(error as Error).message}`);
    }
  };

  const purgeTrashed = () => {
    const sessionId = selectedSessionId();
    if (!sessionId) return;
    void purgeSessionCompletely(sessionId);
  };

  const pluginActions = () => {
    pluginsVersion();
    return window.OCV?.listSessionActions?.() ?? [];
  };

  const pluginExportFormats = () => {
    pluginsVersion();
    return window.OCV?.listExportFormats?.() ?? [];
  };

  const fallbackTitle = () => {
    const selected = sessionIdFromList();
    return selected?.title || "Session";
  };

  const sessionIdFromList = () => {
    const id = selectedSessionId();
    if (!id) return null;
    return messages().length >= 0 ? (detail()?.session as any) ?? null : null;
  };

  const title = () => detail()?.title ?? detail()?.session?.title ?? fallbackTitle();
  const subtitle = () => {
    if (!selectedSessionId()) return "";
    const section = detail()?.session;
    const count = messages().length;
    const updated = detail()?.updatedAt;
    const parts = [`${count} message${count === 1 ? "" : "s"}`];
    if (updated) parts.push(`updated ${timeAgo(updated)}`);
    void section;
    return parts.join(" · ");
  };

  const metaActionsVisible = () =>
    Boolean(config()?.library && config()!.library!.available !== false) || isLibrarySource();

  const preview = () => messages();
  const meta = () => sessionMetadata();

  return (
    <section id="messages-panel" class="panel" ref={rootRef} onClick={handleRootClick}>
      <div class="panel-header">
        <div style={{ flex: "1", "min-width": "0" }}>
          <h2 class="panel-title">{title() || "Session"}</h2>
          <div class="panel-subtitle">{subtitle()}</div>
        </div>
        <Show when={selectedSessionId() && !sessionDetailLoading() && !sessionDetailError()}>
          <div class="header-actions">
            <Show when={metaActionsVisible()}>
              <button
                class="header-btn"
                title="Star session"
                onClick={() => {
                  const id = selectedSessionId();
                  if (id) void updateSessionMetadata(id, { starred: !meta()?.starred });
                }}
              >
                {meta()?.starred ? "★" : "☆"}
              </button>
              <button
                class="header-btn"
                classList={{ active: Boolean(meta()?.pinned) }}
                onClick={() => {
                  const id = selectedSessionId();
                  if (id) void updateSessionMetadata(id, { pinned: !meta()?.pinned });
                }}
              >
                Pin
              </button>
              <button class="header-btn" title="Edit tags" onClick={editTags}>
                Tags{(meta()?.tags?.length ?? 0) > 0 ? ` (${meta()!.tags!.length})` : ""}
              </button>
              <button
                class="header-btn"
                onClick={() => {
                  const id = selectedSessionId();
                  if (id) void updateSessionMetadata(id, { hidden: !meta()?.hidden });
                }}
              >
                {meta()?.hidden ? "Unhide" : "Hide"}
              </button>
              <Show
                when={meta()?.trashed}
                fallback={
                  <button
                    class="header-btn danger"
                    onClick={() => {
                      const id = selectedSessionId();
                      if (id) void moveSessionToTrash(id);
                    }}
                  >
                    Trash
                  </button>
                }
              >
                <button
                  class="header-btn"
                  onClick={() => {
                    const id = selectedSessionId();
                    if (id) void restoreSessionFromTrash(id);
                  }}
                >
                  Restore
                </button>
                <button class="header-btn danger" onClick={purgeTrashed}>
                  Purge
                </button>
              </Show>
            </Show>
            <Show when={activeCapabilities().delete !== false && metaActionsVisible()}>
              <button class="header-btn danger" onClick={() => void deleteSession()}>
                Delete
              </button>
            </Show>
            <For each={pluginActions()}>
              {(action) => (
                <button
                  class="header-btn"
                  onClick={() => runSessionAction(action.id)}
                >
                  {action.label}
                </button>
              )}
            </For>
            <div class="export-menu-wrap" ref={menuRef}>
              <button
                class="header-btn"
                aria-haspopup="true"
                aria-expanded={exportMenuOpen()}
                onClick={() => void toggleExportMenu()}
              >
                Export ▾
              </button>
              <Show when={exportMenuOpen()}>
                <div class="export-menu">
                  <div class="export-menu-section">Canonical archive</div>
                  <div class="export-menu-presets">
                    <label class="export-menu-option">
                      <span>Profile</span>
                      <select
                        class="export-menu-select"
                        value={profile()}
                        onChange={(event) => {
                          const value = event.currentTarget.value;
                          setProfile(value === "compact" ? "compact" : "readable");
                        }}
                      >
                        <option value="readable">Readable (zip)</option>
                        <option value="compact">Compact (tar.xz)</option>
                      </select>
                    </label>
                    <label class="export-menu-option">
                      <span>Cleanup preset</span>
                      <select
                        class="export-menu-select"
                        value={presetId()}
                        onChange={(event) => setPresetId(event.currentTarget.value)}
                      >
                        <option value="">No cleanup</option>
                        <For each={presets()}>
                          {(preset) => <option value={preset.id}>{preset.name || preset.id}</option>}
                        </For>
                      </select>
                    </label>
                  </div>
                  <button
                    class="export-menu-item"
                    disabled={exporting()}
                    onClick={() => void runExport("mbsksacc")}
                  >
                    <span>.mbsksacc ({profile() === "compact" ? "Compact" : "Readable"})</span>
                    <span class="export-menu-hint">{profile() === "compact" ? "tar.xz" : "zip"}</span>
                  </button>
                  <div class="export-menu-divider" />
                  <div class="export-menu-section">Legacy formats</div>
                  <button
                    class="export-menu-item"
                    disabled={exporting()}
                    onClick={() => void runExport("md")}
                  >
                    <span>Markdown (.md)</span>
                  </button>
                  <button
                    class="export-menu-item"
                    disabled={exporting()}
                    onClick={() => void runExport("json")}
                  >
                    <span>JSON (.json)</span>
                  </button>
                  <button
                    class="export-menu-item"
                    disabled={exporting()}
                    onClick={() => void runExport("html")}
                  >
                    <span>HTML (.html)</span>
                  </button>
                  <Show when={pluginExportFormats().length > 0}>
                    <div class="export-menu-divider" />
                    <div class="export-menu-section">Plugins</div>
                    <For each={pluginExportFormats()}>
                      {(format) => (
                        <button
                          class="export-menu-item"
                          onClick={() => {
                            runPluginExport(format.id, format);
                            setExportMenuOpen(false);
                          }}
                        >
                          <span>{format.label || format.id}</span>
                          <span class="export-menu-hint">plugin</span>
                        </button>
                      )}
                    </For>
                  </Show>
                  <div class="export-menu-divider" />
                  <label class="export-menu-check">
                    <input
                      type="checkbox"
                      checked={includeSubagents()}
                      onChange={(event) => setIncludeSubagents(event.currentTarget.checked)}
                    />{" "}
                    Include subagents
                  </label>
                  <Show when={isLibrarySource()}>
                    <label class="export-menu-check export-menu-danger">
                      <input
                        type="checkbox"
                        checked={deleteFromLibrary()}
                        onChange={(event) => setDeleteFromLibrary(event.currentTarget.checked)}
                      />{" "}
                      Delete from library after export
                    </label>
                    <Show when={deleteFromLibrary()}>
                      <div class="export-menu-warning">
                        Warning: the session will be permanently removed from the library after a
                        successful export.
                      </div>
                    </Show>
                  </Show>
                  <Show when={!isLibrarySource()}>
                    <div class="export-menu-hint export-menu-note">
                      "Delete from library after export" is only available for library sources.
                    </div>
                  </Show>
                </div>
              </Show>
            </div>
          </div>
        </Show>
        <Show when={sessionStack().length > 0}>
          <button class="back-btn" onClick={() => void navigateBack()}>
            ← Back
          </button>
        </Show>
      </div>

      <Show
        when={selectedSessionId()}
        fallback={
          <div class="messages-shell">
            <div class="panel-body">
              <div class="state">Select a session.</div>
            </div>
          </div>
        }
      >
        <Show
          when={!sessionDetailLoading()}
          fallback={
            <div class="messages-shell">
              <div class="panel-body">
                <div class="state">Loading...</div>
              </div>
            </div>
          }
        >
          <Show
            when={!sessionDetailError()}
            fallback={
              <div class="messages-shell">
                <div class="panel-body">
                  <div class="state error">{sessionDetailError()}</div>
                </div>
              </div>
            }
          >
            <div class="messages-shell">
              <div class="panel-body">
                <Show
                  when={timeline().length > 0}
                  fallback={<div class="state">No messages for this session.</div>}
                >
                  <Show when={branches().length > 0}>
                    <div
                      class="branch-pills-wrap"
                      innerHTML={renderBranchPills(branches() as any, {})}
                    />
                  </Show>
                  <VirtualList
                    items={timeline()}
                    key={(entry) => entry.key}
                    estimateSize={(entry) => (entry.kind === "event" ? 48 : 180)}
                    class="messages"
                    renderItem={(entry) => (
                      <div class={`transcript-entry transcript-${entry.kind}`}>
                        <div innerHTML={renderEntry(entry)} />
                      </div>
                    )}
                  />
                </Show>
              </div>
              <aside
                class="message-outline"
                classList={{ collapsed: outlineCollapsed() }}
                aria-label="User input navigation"
              >
                <div class="message-outline-header">
                  <div
                    class="message-outline-title"
                    title={`${userMessages().length} user input${userMessages().length === 1 ? "" : "s"}`}
                  >
                    {userMessages().length} user input{userMessages().length === 1 ? "" : "s"}
                  </div>
                  <button
                    class="message-outline-toggle"
                    aria-label={
                      outlineCollapsed()
                        ? "Expand user input navigation"
                        : "Collapse user input navigation"
                    }
                    onClick={() => setOutlineCollapsed((value) => !value)}
                  >
                    {outlineCollapsed() ? "‹" : "›"}
                  </button>
                </div>
                <Show when={!outlineCollapsed()}>
                  <div class="message-outline-list">
                    <For
                      each={userMessages()}
                      fallback={<div class="message-outline-empty">No user inputs in this session.</div>}
                    >
                      {(message, index) => {
                        const label = messagePreview(message);
                        const time = message.timestamp
                          ? shortDate(message.timestamp) || timeAgo(message.timestamp)
                          : "";
                        return (
                          <button
                            class="message-outline-item"
                            title={label}
                            onClick={() => {
                              const domId = `message-${String(message.id ?? "").replace(/[^a-zA-Z0-9_-]/g, "_")}`;
                              const el = document.getElementById(domId);
                              if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
                            }}
                          >
                            <div class="message-outline-item-title">{label}</div>
                            <div class="message-outline-item-time">
                              {time || `Input ${index() + 1}`}
                            </div>
                          </button>
                        );
                      }}
                    </For>
                  </div>
                </Show>
              </aside>
            </div>
          </Show>
        </Show>
      </Show>
    </section>
  );
}
