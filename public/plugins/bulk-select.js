// Bulk select plugin: select multiple projects and sessions, then export them
// as a single .zip or delete them (when the active source is writable).

OCV.define({
  id: "bulk-select",
  name: "Bulk select · export & delete",
  description:
    "Select multiple projects and sessions to export as a .zip (json/xml/html) or delete.",

  setup(api) {
    api.registerBulkAction({
      id: "bulk-export-zip",
      label: "Export selected (.zip)",
      handler: runBulkExportZip,
    });

    api.registerBulkAction({
      id: "bulk-delete",
      label: "Delete selected",
      danger: true,
      write: true,
      handler: runBulkDelete,
    });
  },
});

function buildSourceQuery(host) {
  const sourceId = typeof host?.getActiveSourceId === "function" ? host.getActiveSourceId() : null;
  return sourceId ? `&source=${encodeURIComponent(sourceId)}` : "";
}

async function collectExportTasks({ projectIds, sessionIds, host, entries }) {
  const seenSessions = new Set();
  const projectsById = new Map(host.getProjects().map((project) => [project.id, project]));
  const tasks = [];

  for (const projectId of projectIds) {
    const project = projectsById.get(projectId) || { id: projectId };
    const folderName = sanitize(`${project.name || projectId}-${projectId}`);
    const base = `projects/${folderName}`;

    entries.push({ name: `${base}/project.json`, data: JSON.stringify(project, null, 2) });
    entries.push({ name: `${base}/project.xml`, data: toXmlDocument("project", project) });
    entries.push({ name: `${base}/project.html`, data: toProjectHtml(project) });

    const sessions = await host.api.getProjectSessions(projectId);
    for (const session of sessions) {
      if (seenSessions.has(session.id)) continue;
      seenSessions.add(session.id);
      tasks.push({
        sessionId: session.id,
        folder: `${base}/sessions/${sanitize(session.id)}`,
      });
    }
  }

  for (const sessionId of sessionIds) {
    if (seenSessions.has(sessionId)) continue;
    seenSessions.add(sessionId);
    tasks.push({ sessionId, folder: `sessions/${sanitize(sessionId)}` });
  }

  return tasks;
}

async function fetchSessionExportEntries(task, host, sourceQuery) {
  let exportDoc = null;
  try {
    const response = await fetch(
      `/api/sessions/${encodeURIComponent(task.sessionId)}/export?format=json${sourceQuery}`,
    );
    if (response.ok) exportDoc = await response.json();
  } catch {
    exportDoc = null;
  }

  const detail = exportDoc ? null : await host.api.getSessionDetail(task.sessionId);
  const doc = exportDoc ?? detail;
  const title = doc?.session?.title || task.sessionId;

  let html = "";
  try {
    const response = await fetch(
      `/api/sessions/${encodeURIComponent(task.sessionId)}/export?format=html${sourceQuery}`,
    );
    if (response.ok) html = await response.text();
  } catch {
    html = "";
  }
  if (!html) {
    html = exportDoc
      ? toHtmlDocument(title, { session: exportDoc.session, messages: exportDoc.messages })
      : toHtmlDocument(title, detail);
  }

  return [
    { name: `${task.folder}/session.json`, data: JSON.stringify(doc, null, 2) },
    { name: `${task.folder}/session.xml`, data: toXmlDocument("export", doc) },
    { name: `${task.folder}/session.html`, data: html },
  ];
}

async function runBulkExportZip({ projectIds, sessionIds, host }) {
  const entries = [];
  const sourceQuery = buildSourceQuery(host);

  try {
    host.setStatus("Preparing export…");
    const tasks = await collectExportTasks({ projectIds, sessionIds, host, entries });
    const total = tasks.length;
    if (total === 0) host.setStatus("Building archive…");
    else host.setProgress(0, total, "Collecting sessions…");

    let done = 0;
    for (const task of tasks) {
      const taskEntries = await fetchSessionExportEntries(task, host, sourceQuery);
      entries.push(...taskEntries);
      done += 1;
      host.setProgress(done, total, "Collecting sessions…");
    }

    host.setStatus("Building archive…");
    entries.push({
      name: "manifest.json",
      data: JSON.stringify(
        {
          exportedAt: new Date().toISOString(),
          formats: ["json", "xml", "html"],
          projectIds,
          sessionIds,
          files: entries.length + 1,
        },
        null,
        2,
      ),
    });

    const blob = host.createZip(entries);
    host.download(`ocv-export-${Date.now()}.zip`, blob, "application/zip");
    host.notify(`Exported ${entries.length} files (json/xml/html).`);
  } finally {
    host.clearStatus();
  }
}

async function runBulkDelete({ projectIds, sessionIds, host }) {
  const parts = [];
  if (projectIds.length) parts.push(`${projectIds.length} project(s) (and all their sessions)`);
  if (sessionIds.length) parts.push(`${sessionIds.length} session(s)`);
  if (!parts.length) return;

  const ok = await confirmAction(host, {
    title: `Delete ${parts.join(" and ")}?`,
    description: "This cannot be undone.",
    confirmLabel: "Delete",
    destructive: true,
  });
  if (!ok) return;

  const total = projectIds.length + sessionIds.length;
  try {
    host.setStatus(`Deleting ${total} item(s)…`);
    if (typeof host.api.bulkDelete === "function") {
      await host.api.bulkDelete(projectIds, sessionIds);
    } else {
      for (const projectId of projectIds) await host.api.deleteProject(projectId);
      for (const sessionId of sessionIds) await host.api.deleteSession(sessionId);
    }
  } finally {
    host.clearStatus();
  }

  host.clearSelection();
  host.refresh();
  host.notify(`Deleted ${total} item(s).`);
}

function sanitize(value) {
  return (
    String(value ?? "item")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "item"
  );
}

function confirmDialog({
  title,
  description,
  confirmLabel = "Confirm",
  destructive = false,
}) {
  return new Promise((resolve) => {
    const overlay = document.createElement("div");
    overlay.style.cssText =
      "position:fixed;inset:0;z-index:9999;display:flex;align-items:center;justify-content:center;padding:16px;background:rgba(0,0,0,.35);backdrop-filter:blur(4px);font-family:var(--cv-font-body,system-ui,sans-serif);";
    const panel = document.createElement("div");
    panel.setAttribute("role", "alertdialog");
    panel.setAttribute("aria-modal", "true");
    panel.style.cssText =
      "width:min(400px,100%);border:1px solid var(--cv-border,#30363d);border-radius:12px;background:var(--cv-surface,#161b22);color:var(--cv-ink,#e6edf3);padding:16px;box-shadow:0 24px 60px rgba(0,0,0,.45);";
    const titleEl = document.createElement("div");
    titleEl.textContent = title;
    titleEl.style.cssText = "font-size:15px;font-weight:600;line-height:1.3;";
    const descEl = document.createElement("p");
    descEl.textContent = description;
    descEl.style.cssText =
      "margin:6px 0 0;font-size:13px;line-height:1.45;color:var(--cv-ink-muted,#b1bac4);";
    const footer = document.createElement("div");
    footer.style.cssText =
      "display:flex;justify-content:flex-end;gap:8px;margin-top:16px;";
    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.textContent = "Cancel";
    cancelBtn.style.cssText =
      "border:1px solid var(--cv-border,#30363d);border-radius:8px;background:transparent;color:inherit;padding:6px 12px;font-size:13px;cursor:pointer;";
    const acceptBtn = document.createElement("button");
    acceptBtn.type = "button";
    acceptBtn.textContent = confirmLabel;
    acceptBtn.style.cssText = `border:1px solid ${
      destructive ? "var(--cv-danger,#f85149)" : "var(--cv-accent,#58a6ff)"
    };border-radius:8px;background:${
      destructive ? "var(--cv-danger,#f85149)" : "var(--cv-accent,#58a6ff)"
    };color:#fff;padding:6px 12px;font-size:13px;cursor:pointer;`;
    const close = (ok) => {
      document.removeEventListener("keydown", onKey);
      overlay.remove();
      resolve(ok);
    };
    const onKey = (event) => {
      if (event.key === "Escape") close(false);
      if (event.key === "Enter") close(true);
    };
    cancelBtn.addEventListener("click", () => close(false));
    acceptBtn.addEventListener("click", () => close(true));
    footer.append(cancelBtn, acceptBtn);
    panel.append(titleEl, descEl, footer);
    overlay.appendChild(panel);
    document.addEventListener("keydown", onKey);
    document.body.appendChild(overlay);
    acceptBtn.focus();
  });
}

async function confirmAction(host, options) {
  if (typeof host?.confirm === "function") {
    return Boolean(await host.confirm(options));
  }
  return confirmDialog(options);
}

function xmlEscape(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function xmlTag(name) {
  const clean = String(name).replace(/[^a-zA-Z0-9_.-]/g, "_");
  return /^[a-zA-Z_]/.test(clean) ? clean : `_${clean}`;
}

function jsonToXml(name, value, indent) {
  const pad = `${indent}  `;
  if (value === null || value === undefined) return `${indent}<${name}/>`;
  if (Array.isArray(value)) {
    if (!value.length) return `${indent}<${name}/>`;
    const inner = value.map((item) => jsonToXml("item", item, pad)).join("\n");
    return `${indent}<${name}>\n${inner}\n${indent}</${name}>`;
  }
  if (typeof value === "object") {
    const keys = Object.keys(value);
    if (!keys.length) return `${indent}<${name}/>`;
    const inner = keys.map((key) => jsonToXml(xmlTag(key), value[key], pad)).join("\n");
    return `${indent}<${name}>\n${inner}\n${indent}</${name}>`;
  }
  return `${indent}<${name}>${xmlEscape(value)}</${name}>`;
}

function toXmlDocument(rootName, value) {
  return `<?xml version="1.0" encoding="UTF-8"?>\n${jsonToXml(rootName, value, "")}\n`;
}

function htmlEscape(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function stringify(value) {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

const PAGE_CSS = `
  :root { color-scheme: light dark; }
  body { font-family: system-ui, -apple-system, sans-serif; margin: 0 auto; max-width: 900px; padding: 32px 20px; color: #1c1b18; background: #fbfaf7; line-height: 1.55; }
  @media (prefers-color-scheme: dark) {
    body { color: #ecebe4; background: #141412; }
    h2 { border-top-color: #2e2e29; }
    .meta { color: #9e9c93; }
    pre { background: #1c1c19; border-color: #2e2e29; }
    details { border-color: #2e2e29; }
  }
  h1 { font-size: 1.6rem; margin: 0 0 4px; }
  h2 { font-size: 1.1rem; margin: 28px 0 8px; padding-top: 12px; border-top: 1px solid #e8e6df; }
  h3 { font-size: 0.95rem; margin: 16px 0 4px; }
  .meta { color: #6f6d66; font-size: 0.85rem; margin: 0 0 8px; }
  .part { margin: 10px 0; }
  pre { background: #f5f4f0; border: 1px solid #e8e6df; border-radius: 8px; padding: 12px; overflow-x: auto; font-size: 0.85rem; white-space: pre-wrap; word-break: break-word; }
  details { border: 1px solid #e8e6df; border-radius: 8px; padding: 8px 12px; }
  summary { cursor: pointer; font-weight: 600; }
  code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
  .role-user h2 { color: oklch(0.50 0.10 185); }
`;

function toProjectHtml(project) {
  const title = project?.name || project?.id || "Project";
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1"/>
<title>${htmlEscape(title)}</title><style>${PAGE_CSS}</style></head>
<body>
<h1>${htmlEscape(title)}</h1>
<p class="meta">${htmlEscape(project?.worktree || "")}</p>
<pre>${htmlEscape(JSON.stringify(project, null, 2))}</pre>
</body></html>
`;
}

function renderPartHtml(part) {
  const type = String(part?.type ?? "text");
  if (type === "text" || type === "reasoning") {
    const label = type === "reasoning" ? `<h3>Reasoning</h3>` : "";
    return `${label}<div class="part"><pre>${htmlEscape(stringify(part.text).trim())}</pre></div>`;
  }
  if (type === "tool") {
    const output =
      part.state && part.state.output !== undefined ? stringify(part.state.output) : "";
    return `<div class="part"><details><summary>Tool: ${htmlEscape(String(part.tool ?? "unknown"))}</summary>
<pre>${htmlEscape(stringify(part.state && part.state.input) || "{}")}</pre>
${output ? `<pre>${htmlEscape(output)}</pre>` : ""}
</details></div>`;
  }
  if (type === "patch") {
    return `<div class="part"><h3>Patch <code>${htmlEscape(String(part.hash ?? "").slice(0, 7))}</code></h3></div>`;
  }
  if (type === "file") {
    return `<div class="part"><h3>File: ${htmlEscape(String(part.filename ?? "attachment"))}</h3></div>`;
  }
  return "";
}

function toHtmlDocument(title, detail) {
  const session = detail?.session ?? {};
  const messages = Array.isArray(detail?.messages) ? detail.messages : [];
  const updated = Number(session.time_updated);
  const meta = [
    `ID: ${session.id ?? ""}`,
    session.directory ? `Directory: ${session.directory}` : "",
    Number.isFinite(updated) && updated > 0 ? `Updated: ${new Date(updated).toISOString()}` : "",
  ]
    .filter(Boolean)
    .map(htmlEscape)
    .join(" · ");

  const body = messages
    .map((message) => {
      if (message._type === "subagent") {
        return `<h2>Subagent: ${htmlEscape(message.title || message.id)}</h2>`;
      }
      const role = String(message.role ?? "unknown");
      const parts = (message.parts ?? []).map(renderPartHtml).join("\n");
      const model = message.modelID
        ? `<div class="meta">model: ${htmlEscape(message.modelID)}</div>`
        : "";
      return `<div class="role-${htmlEscape(role)}"><h2>${htmlEscape(role)}</h2>${model}${parts}</div>`;
    })
    .join("\n");

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1"/>
<title>${htmlEscape(title)}</title><style>${PAGE_CSS}</style></head>
<body>
<h1>${htmlEscape(title)}</h1>
<p class="meta">${meta}</p>
${body}
</body></html>
`;
}
