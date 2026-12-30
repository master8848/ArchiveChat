import { useEffect, useMemo, useRef, useState } from "react";
import type { DragEvent, ChangeEvent } from "react";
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
  const [archive, setArchive] = useState<ParsedArchive | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const transcriptEl = useRef<HTMLDivElement | null>(null);
  const dragDepth = useRef(0);

  const sessions = useMemo(() => archive?.sessions ?? [], [archive]);
  const selectedSession = useMemo<ArchiveSession | null>(() => {
    return sessions.find((session) => sessionId(session) === selectedId) ?? sessions[0] ?? null;
  }, [sessions, selectedId]);
  const assetUrls = useMemo(() => {
    const urls = new Map<string, string>();
    if (!archive) return urls;
    for (const [sha, asset] of archive.assets) {
      urls.set(sha, `data:${asset.mime};base64,${toBase64(asset.data)}`);
    }
    return urls;
  }, [archive]);
  const messageRows = useMemo(() => {
    if (!selectedSession) return [];
    return selectedSession.messages.map((message, index) => ({
      ...message,
      id: message.id ?? `msg-${index}`,
      sessionId: selectedSession.session.id,
      ordinal: typeof message.ordinal === "number" ? message.ordinal : index,
      createdAt: message.createdAt ?? null,
      updatedAt: message.updatedAt ?? null,
      role: message.role ?? null,
      kind: message.kind ?? "message",
      parts: Array.isArray(message.parts) ? message.parts : [],
    }));
  }, [selectedSession]);

  useEffect(() => {
    const container = transcriptEl.current;
    if (!container) return;
    if (!selectedSession) {
      container.innerHTML = '<div class="state">No sessions in archive.</div>';
      return;
    }
    renderTranscript(
      container,
      { messages: messageRows, events: selectedSession.events },
      {
        resolveAssetUrl: (ref: unknown) => assetUrls.get(String(ref ?? "")) ?? null,
        getPartImageUrl: () => null,
      },
    );
  }, [selectedSession, assetUrls, messageRows]);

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

  function pickFile(event: ChangeEvent<HTMLInputElement>): void {
    const file = event.currentTarget.files?.[0];
    if (file) void loadFile(file);
    event.currentTarget.value = "";
  }

  function onDragEnter(event: DragEvent<HTMLDivElement>): void {
    event.preventDefault();
    dragDepth.current += 1;
    setDragging(true);
  }

  function onDragOver(event: DragEvent<HTMLDivElement>): void {
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
  }

  function onDragLeave(event: DragEvent<HTMLDivElement>): void {
    event.preventDefault();
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setDragging(false);
  }

  function onDrop(event: DragEvent<HTMLDivElement>): void {
    event.preventDefault();
    dragDepth.current = 0;
    setDragging(false);
    const file = event.dataTransfer?.files?.[0];
    if (file) void loadFile(file);
  }

  return (
    <div
      className={`standalone-page${dragging ? " standalone-dragging" : ""}`}
      onDragEnter={onDragEnter}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      {archive ? (
        <div className="standalone-shell">
          <header className="standalone-header">
            <div>
              <h1>Standalone Archive Viewer</h1>
              <p className="tiny-muted">
                Offline .mbsksacc viewer{" "}
                {archive.manifest.cleanup ? <span className="badge">cleaned</span> : null}
              </p>
            </div>
            <div className="header-actions">
              {loading ? <span className="tiny-muted">Reading archive...</span> : null}
              <label className="header-btn primary">
                Open .mbsksacc
                <input type="file" accept=".mbsksacc" hidden onChange={pickFile} />
              </label>
            </div>
          </header>
          {error ? <div className="state error standalone-error">{error}</div> : null}
          <div className="standalone-body">
            <aside className="standalone-sessions">
              <div className="tiny-muted">Sessions ({sessions.length})</div>
              {sessions.length > 0 ? (
                sessions.map((session) => (
                  <button
                    key={sessionId(session)}
                    type="button"
                    className={`standalone-session${selectedSession === session ? " active" : ""}`}
                    onClick={() => setSelectedId(sessionId(session))}
                  >
                    <span>{sessionTitle(session)}</span>
                    <span className="tiny-muted">{session.messages.length} messages</span>
                  </button>
                ))
              ) : (
                <div className="state">No sessions</div>
              )}
            </aside>
            <main className="standalone-transcript" id="standalone-transcript" ref={transcriptEl} />
          </div>
        </div>
      ) : (
        <div className={`standalone-drop${dragging ? " dragging" : ""}`}>
          <h1>Standalone Archive Viewer</h1>
          <p>
            Drop a <code>.mbsksacc</code> archive here, or choose a file. Everything runs locally in
            your browser.
          </p>
          <label className="header-btn primary">
            Open .mbsksacc
            <input type="file" accept=".mbsksacc" hidden onChange={pickFile} />
          </label>
          {loading ? <div className="tiny-muted">Reading archive...</div> : null}
          {error ? <div className="state error">{error}</div> : null}
        </div>
      )}
    </div>
  );
}
