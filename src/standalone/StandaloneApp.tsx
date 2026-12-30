import { For, Show, createEffect, createMemo, createSignal } from "solid-js";
import { renderTranscript } from "../transcript/renderer";
import { readArchive, toBase64, type ArchiveSession, type ParsedArchive } from "./archive";

function sessionId(session: ArchiveSession): string {
  return String(session.session.id ?? "");
}

function sessionTitle(session: ArchiveSession): string {
  return String(session.session.title ?? "Untitled session");
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export default function StandaloneApp() {
  const [archive, setArchive] = createSignal<ParsedArchive | null>(null);
  const [selectedId, setSelectedId] = createSignal<string | null>(null);
  const [error, setError] = createSignal<string | null>(null);
  const [loading, setLoading] = createSignal(false);
  const [dragging, setDragging] = createSignal(false);
  let transcriptEl: HTMLDivElement | undefined;
  let dragDepth = 0;

  const sessions = createMemo(() => archive()?.sessions ?? []);
  const selectedSession = createMemo<ArchiveSession | null>(() => {
    const list = sessions();
    const id = selectedId();
    return list.find((session) => sessionId(session) === id) ?? list[0] ?? null;
  });
  const assetUrls = createMemo(() => {
    const urls = new Map<string, string>();
    const loaded = archive();
    if (!loaded) return urls;
    for (const [sha, asset] of loaded.assets) {
      urls.set(sha, `data:${asset.mime};base64,${toBase64(asset.data)}`);
    }
    return urls;
  });
  const messageRows = createMemo(() => {
    const selected = selectedSession();
    if (!selected) return [];
    return selected.messages.map((message, index) => ({
      ...message,
      id: message.id ?? `msg-${index}`,
      sessionId: selected.session.id,
      ordinal: typeof message.ordinal === "number" ? message.ordinal : index,
      createdAt: message.createdAt ?? null,
      updatedAt: message.updatedAt ?? null,
      role: message.role ?? null,
      kind: message.kind ?? "message",
      parts: Array.isArray(message.parts) ? message.parts : [],
    }));
  });

  createEffect(() => {
    const selected = selectedSession();
    const urls = assetUrls();
    const rows = messageRows();
    const container = transcriptEl;
    if (!container) return;
    if (!selected) {
      container.innerHTML = '<div class="state">No sessions in archive.</div>';
      return;
    }
    renderTranscript(
      container,
      { messages: rows, events: selected.events },
      {
        resolveAssetUrl: (ref: unknown) => urls.get(String(ref ?? "")) ?? null,
        getPartImageUrl: () => null,
      },
    );
  });

  async function loadFile(file: File): Promise<void> {
    setLoading(true);
    setError(null);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const parsed = await readArchive(bytes);
      setArchive(parsed);
      setSelectedId(null);
      document.title = `${file.name} - Standalone Archive Viewer`;
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setLoading(false);
    }
  }

  function pickFile(event: Event & { currentTarget: HTMLInputElement }): void {
    const file = event.currentTarget.files?.[0];
    if (file) void loadFile(file);
    event.currentTarget.value = "";
  }

  function onDragEnter(event: DragEvent): void {
    event.preventDefault();
    dragDepth += 1;
    setDragging(true);
  }

  function onDragOver(event: DragEvent): void {
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
  }

  function onDragLeave(event: DragEvent): void {
    event.preventDefault();
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) setDragging(false);
  }

  function onDrop(event: DragEvent): void {
    event.preventDefault();
    dragDepth = 0;
    setDragging(false);
    const file = event.dataTransfer?.files?.[0];
    if (file) void loadFile(file);
  }

  return (
    <div
      class="standalone-page"
      classList={{ "standalone-dragging": dragging() }}
      onDragEnter={onDragEnter}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      <Show
        when={archive()}
        fallback={
          <div class="standalone-drop" classList={{ dragging: dragging() }}>
            <h1>Standalone Archive Viewer</h1>
            <p>
              Drop a <code>.mbsksacc</code> archive here, or choose a file. Everything runs locally
              in your browser.
            </p>
            <label class="header-btn primary">
              Open .mbsksacc
              <input type="file" accept=".mbsksacc" hidden onChange={pickFile} />
            </label>
            <Show when={loading()}>
              <div class="tiny-muted">Reading archive...</div>
            </Show>
            <Show when={error()}>
              <div class="state error">{error()}</div>
            </Show>
          </div>
        }
      >
        <div class="standalone-shell">
          <header class="standalone-header">
            <div>
              <h1>Standalone Archive Viewer</h1>
              <p class="tiny-muted">
                Offline .mbsksacc viewer{" "}
                <Show when={Boolean(archive()?.manifest.cleanup)}>
                  <span class="badge">cleaned</span>
                </Show>
              </p>
            </div>
            <div class="header-actions">
              <Show when={loading()}>
                <span class="tiny-muted">Reading archive...</span>
              </Show>
              <label class="header-btn primary">
                Open .mbsksacc
                <input type="file" accept=".mbsksacc" hidden onChange={pickFile} />
              </label>
            </div>
          </header>
          <Show when={error()}>
            <div class="state error standalone-error">{error()}</div>
          </Show>
          <div class="standalone-body">
            <aside class="standalone-sessions">
              <div class="tiny-muted">Sessions ({sessions().length})</div>
              <Show
                when={sessions().length > 0}
                fallback={<div class="state">No sessions</div>}
              >
                <For each={sessions()}>
                  {(session) => (
                    <button
                      type="button"
                      class="standalone-session"
                      classList={{
                        active: selectedSession() === session,
                      }}
                      onClick={() => setSelectedId(sessionId(session))}
                    >
                      <span>{sessionTitle(session)}</span>
                      <span class="tiny-muted">{session.messages.length} messages</span>
                    </button>
                  )}
                </For>
              </Show>
            </aside>
            <main class="standalone-transcript" id="standalone-transcript" ref={transcriptEl} />
          </div>
        </div>
      </Show>
    </div>
  );
}
