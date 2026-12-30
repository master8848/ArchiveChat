import { Show } from "solid-js";
import {
  globalSearch,
  hasBulkActions,
  loadMoreSessions,
  projects,
  selectMode,
  selectSession,
  selectedProjectId,
  selectedSessionId,
  selectedSessionIds,
  sessionQuery,
  sessionScope,
  sessions,
  sessionsError,
  sessionsHasMore,
  sessionsLoading,
  sessionsTotal,
  sessionScope as scope,
  toggleSelectMode,
  toggleSessionSelection,
} from "../state/store";
import { formatDate, shortDate, timeAgo } from "../api/normalize";
import { pathBasename, truncate } from "../utils/format";
import VirtualList from "./VirtualList";

export default function SessionsPanel() {
  const selectedProject = () =>
    projects().find((project) => project.id === selectedProjectId()) ?? null;
  const isSearching = () => Boolean(sessionQuery());
  const projectName = () =>
    isSearching() ? "Search results" : selectedProject()?.name ?? "Sessions";
  const subtitleText = () => {
    const totalLabel = sessionsTotal() !== null ? ` / ${sessionsTotal()}` : "";
    return isSearching()
      ? `${sessions().length}${totalLabel} matching sessions across projects`
      : `${sessions().length}${totalLabel} sessions`;
  };

  return (
    <section id="sessions-panel" class="panel">
      <div class="panel-header">
        <div style={{ flex: "1", "min-width": "0" }}>
          <h2 class="panel-title">{projectName()}</h2>
          <div class="panel-subtitle">{subtitleText()}</div>
        </div>
        <Show when={hasBulkActions() && sessions().length}>
          <div class="header-actions">
            <button
              class="header-btn"
              classList={{ active: selectMode() }}
              onClick={() => toggleSelectMode()}
            >
              {selectMode() ? "Done" : "Select"}
            </button>
          </div>
        </Show>
      </div>
      <Show
        when={
          selectedProjectId() || isSearching() || sessionsLoading() || sessionsError() || sessions().length
        }
        fallback={<div class="panel-body"><div class="state">Select a project or search all projects.</div></div>}
      >
        <VirtualList
          items={sessions()}
          key={(session) => session.id}
          estimateSize={() => 86}
          class="panel-body"
          onEndReached={() => void loadMoreSessions()}
          empty={
            <Show when={!sessionsLoading()} fallback={<div class="state">Loading...</div>}>
              <Show when={!sessionsError()} fallback={<div class="state error">{sessionsError()}</div>}>
                <div class="state">
                  {isSearching()
                    ? `No sessions match "${sessionQuery()}"${
                        scope() === "user"
                          ? " in user messages"
                          : scope() === "assistant"
                            ? " in model responses"
                            : ""
                      }.`
                    : "No sessions found."}
                </div>
              </Show>
            </Show>
          }
          renderItem={(session) => {
            const time = session.updatedAt ? timeAgo(session.updatedAt) : "unknown";
            const date = shortDate(session.updatedAt);
            const displayTime = date ? `${date} · ${time}` : time;
            const exact = session.updatedAt ? formatDate(session.updatedAt) : "Unknown";
            const projectNameValue =
              session.projectName ||
              (session.projectWorktree ? pathBasename(session.projectWorktree) : "Unknown project");
            const projectPath = session.projectWorktree || "";
            const projectContext = projectPath
              ? `${projectNameValue} · ${truncate(projectPath, 48)}`
              : projectNameValue;
            const tags = Array.isArray(session.tags) ? session.tags : [];
            const inner = (
              <>
                <p
                  class="session-title"
                  title={session.title || "Untitled"}
                >
                  {session.title || "Untitled"}
                </p>
                <Show when={isSearching()}>
                  <div
                    class="session-project-context"
                    title={projectPath || projectNameValue}
                  >
                    {projectContext}
                  </div>
                </Show>
                <div class="session-meta">
                  <span title={exact}>{displayTime}</span>
                  <Show when={session.starred}>
                    <span class="badge" title="Starred">★</span>
                  </Show>
                  <Show when={session.pinned}>
                    <span class="badge" title="Pinned">Pinned</span>
                  </Show>
                  <Show when={session.hasSummary}>
                    <span class="badge">summarized</span>
                  </Show>
                </div>
                <Show when={tags.length}>
                  <div class="session-tags">
                    {tags.slice(0, 4).map((tag) => (
                      <span class="session-tag">{tag}</span>
                    ))}
                    <Show when={tags.length > 4}>
                      <span class="session-tag">+{tags.length - 4}</span>
                    </Show>
                  </div>
                </Show>
              </>
            );
            return (
              <Show
                when={selectMode()}
                fallback={
                  <button
                    class="session-card"
                    classList={{ selected: session.id === selectedSessionId() }}
                    onClick={() => void selectSession(session.id)}
                  >
                    {inner}
                  </button>
                }
              >
                <div
                  class="session-card selectable"
                  classList={{ checked: selectedSessionIds().has(session.id) }}
                  role="checkbox"
                  aria-checked={selectedSessionIds().has(session.id)}
                  tabindex="0"
                  onClick={() => toggleSessionSelection(session.id)}
                >
                  <span
                    class="checkbox"
                    classList={{ checked: selectedSessionIds().has(session.id) }}
                  />
                  <div class="session-card-body">{inner}</div>
                </div>
              </Show>
            );
          }}
        />
        <Show when={sessionsHasMore()}>
          <div class="load-more-wrap">
            <button
              class="load-more-btn"
              disabled={sessionsLoading()}
              onClick={() => void loadMoreSessions()}
            >
              {sessionsLoading() ? "Loading..." : "Load more"}
            </button>
          </div>
        </Show>
      </Show>
      <Show when={sessionsError() && sessions().length === 0 && sessionsLoading()}>
        <div class="state error">{sessionsError()}</div>
      </Show>
    </section>
  );
}
