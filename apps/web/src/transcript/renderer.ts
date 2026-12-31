// @ts-nocheck
// Shared transcript renderer extracted from public/transcript-renderer.js.
// Used by both the Solid app and the offline standalone viewer.
  let toolResultCounter = 0;

  function escapeHtml(text) {
    return String(text ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#39;");
  }

  function escapeRegExp(text) {
    return String(text ?? "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  function sanitizeUrl(rawUrl) {
    const decoded = String(rawUrl ?? "")
      .replace(/&amp;/g, "&")
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .trim();
    if (!decoded) return null;
    if (/^(#|\/|\.\/|\.\.\/)/.test(decoded)) return decoded;
    try {
      const parsed = new URL(decoded, "https://example.invalid");
      if (parsed.protocol === "http:" || parsed.protocol === "https:" || parsed.protocol === "mailto:") {
        return decoded;
      }
      return null;
    } catch {
      return null;
    }
  }

  function parseTimestamp(value) {
    if (value === null || value === undefined || value === "") return null;
    const asNumber = Number(value);
    if (Number.isFinite(asNumber) && asNumber > 0) return asNumber;
    const asDate = Date.parse(String(value));
    return Number.isNaN(asDate) ? null : asDate;
  }

  function timeAgo(timestamp) {
    const ms = parseTimestamp(timestamp);
    if (!ms) return "unknown";
    const diff = Date.now() - ms;
    if (diff < 0) return "just now";
    const sec = Math.floor(diff / 1000);
    if (sec < 45) return "just now";
    if (sec < 3600) return Math.floor(sec / 60) + "m ago";
    if (sec < 86400) return Math.floor(sec / 3600) + "h ago";
    if (sec < 604800) return Math.floor(sec / 86400) + "d ago";
    if (sec < 2592000) return Math.floor(sec / 604800) + "w ago";
    if (sec < 31536000) return Math.floor(sec / 2592000) + "mo ago";
    return Math.floor(sec / 31536000) + "y ago";
  }

  function formatDate(timestamp) {
    const ms = parseTimestamp(timestamp);
    if (!ms) return "Unknown";
    return new Intl.DateTimeFormat("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
    }).format(new Date(ms));
  }

  function shortDate(timestamp) {
    const ms = parseTimestamp(timestamp);
    if (!ms) return "";
    const d = new Date(ms);
    const now = new Date();
    const month = d.toLocaleString("en-US", { month: "short" });
    const day = d.getDate();
    if (d.getFullYear() !== now.getFullYear()) return `${month} ${day}, ${d.getFullYear()}`;
    return `${month} ${day}`;
  }

  function formatDuration(start, end) {
    const startMs = parseTimestamp(start);
    const endMs = parseTimestamp(end);
    if (startMs === null || endMs === null) return null;
    const durationMs = endMs - startMs;
    if (!Number.isFinite(durationMs) || durationMs < 0) return null;
    if (durationMs < 1000) return `${Math.round(durationMs)}ms`;
    const seconds = durationMs / 1000;
    const fixed = seconds >= 10 ? seconds.toFixed(1) : seconds.toFixed(2);
    return `${fixed.replace(/\.0+$/, "").replace(/(\.\d*?)0+$/, "$1")}s`;
  }

  function formatCost(value) {
    const num = Number(value);
    if (!Number.isFinite(num)) return null;
    return `$${num.toFixed(num < 0.01 ? 5 : 4)}`;
  }

  function formatTokenValue(value) {
    const num = Number(value);
    return Number.isFinite(num) ? num.toLocaleString() : "?";
  }

  function pathTail(path) {
    const clean = String(path ?? "").trim();
    if (!clean) return "Unknown";
    const parts = clean.split(/[\\/]/).filter(Boolean);
    if (parts.length <= 2) return parts.join("/") || "Unknown";
    return `${parts[parts.length - 2]}/${parts[parts.length - 1]}`;
  }

  function toDisplayString(value) {
    if (value === null || value === undefined) return "";
    if (typeof value === "string") return value;
    if (typeof value === "number" || typeof value === "boolean") return String(value);
    try {
      return JSON.stringify(value, null, 2);
    } catch {
      return String(value);
    }
  }

  function hasContent(value) {
    if (value === null || value === undefined) return false;
    if (typeof value === "string") return value.trim().length > 0;
    if (Array.isArray(value)) return value.length > 0;
    if (typeof value === "object") return Object.keys(value).length > 0;
    return true;
  }

  function normalizeToolStatus(status) {
    const raw = String(status ?? "")
      .trim()
      .toLowerCase();
    if (!raw) return "pending";
    if (
      raw === "completed" ||
      raw === "complete" ||
      raw === "success" ||
      raw === "succeeded" ||
      raw === "done"
    ) {
      return "completed";
    }
    if (raw === "error" || raw === "failed" || raw === "failure") return "error";
    return "pending";
  }

  function messageDomId(messageId) {
    return `message-${String(messageId ?? "").replace(/[^a-zA-Z0-9_-]/g, "_")}`;
  }

  function applySearchHighlight(html, query) {
    const trimmed = String(query ?? "").trim();
    if (!trimmed) return html;
    const regex = new RegExp(`(${escapeRegExp(escapeHtml(trimmed))})`, "gi");
    const tokens = html.split(/(<[^>]+>)/g);
    let inCode = 0;
    return tokens
      .map((token) => {
        if (token.startsWith("<")) {
          if (/^<(pre|code)\b/i.test(token)) inCode += 1;
          else if (/^<\/(pre|code)>/i.test(token)) inCode = Math.max(0, inCode - 1);
          return token;
        }
        if (inCode > 0 || !token) return token;
        return token.replace(regex, '<mark class="search-hit">$1</mark>');
      })
      .join("");
  }

  function renderCodeBlock(rawCode) {
    const match = String(rawCode ?? "").match(/^([a-zA-Z0-9_+#.-]+)?\r?\n([\s\S]*)$/);
    const lang = match && match[1] ? match[1].trim() : "";
    const codeBody = (match ? match[2] : String(rawCode ?? "")).replace(/^\n+|\n+$/g, "");
    const safeLang = lang.replace(/[^a-zA-Z0-9_+#.-]/g, "");
    const langClass = safeLang ? ` class="language-${escapeHtml(safeLang)}"` : "";
    if (safeLang && (safeLang.toLowerCase() === "diff" || safeLang.toLowerCase() === "patch")) {
      return `<div class="code-block-wrap"><div class="code-lang">${escapeHtml(safeLang)}</div>${renderDiff(decodeBasicEntities(codeBody))}</div>`;
    }
    const header = safeLang ? `<div class="code-lang">${escapeHtml(safeLang)}</div>` : "";
    return `<div class="code-block-wrap">${header}<pre><code${langClass}>${codeBody}</code></pre></div>`;
  }

  function decodeBasicEntities(text) {
    return String(text ?? "")
      .replaceAll("&lt;", "<")
      .replaceAll("&gt;", ">")
      .replaceAll("&quot;", '"')
      .replaceAll("&#39;", "'")
      .replaceAll("&amp;", "&");
  }

  function parseTableBlock(tableLines) {
    if (
      tableLines.length < 2 ||
      !/^\|[\s\-:|]+\|$/.test(tableLines[1]) ||
      !tableLines[1].includes("---")
    ) {
      return null;
    }
    const parseRow = (row) =>
      row
        .split("|")
        .slice(1, -1)
        .map((cell) => cell.trim());
    const aligns = parseRow(tableLines[1]).map((cell) => {
      if (cell.startsWith(":") && cell.endsWith(":")) return "center";
      if (cell.endsWith(":")) return "right";
      return "left";
    });
    const headerHtml = parseRow(tableLines[0])
      .map((cell, ci) => {
        const align = aligns[ci] || "left";
        return `<th${align !== "left" ? ` style="text-align:${align}"` : ""}>${cell}</th>`;
      })
      .join("");
    const bodyHtml = tableLines
      .slice(2)
      .map((line) => {
        const cells = parseRow(line)
          .map((cell, ci) => {
            const align = aligns[ci] || "left";
            return `<td${align !== "left" ? ` style="text-align:${align}"` : ""}>${cell}</td>`;
          })
          .join("");
        return `<tr>${cells}</tr>`;
      })
      .join("");
    return `<div class="md-table-wrap"><table class="md-table"><thead><tr>${headerHtml}</tr></thead><tbody>${bodyHtml}</tbody></table></div>`;
  }

  function extractTables(html, ph) {
    const lines = html.split("\n");
    const output = [];
    let i = 0;
    while (i < lines.length) {
      if (/^\|(.+)\|$/.test(lines[i].trim())) {
        const tableLines = [];
        let j = i;
        while (j < lines.length && /^\|(.+)\|$/.test(lines[j].trim())) {
          tableLines.push(lines[j].trim());
          j += 1;
        }
        const tableHtml = parseTableBlock(tableLines);
        if (tableHtml) {
          output.push(ph(tableHtml));
          i = j;
          continue;
        }
      }
      output.push(lines[i]);
      i += 1;
    }
    return output.join("\n");
  }

  function renderInlineMarkdown(html) {
    return html
      .replace(/`([^`\n]+)`/g, "<code>$1</code>")
      .replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>")
      .replace(/(?<!\*)\*([^*\n]+)\*(?!\*)/g, "<em>$1</em>")
      .replace(/~~([^~\n]+)~~/g, "<del>$1</del>")
      .replace(/\[([^\]\n]+)\]\(([^)\n]+)\)/g, (match, label, href) => {
        const safe = sanitizeUrl(href);
        if (!safe) return `${label} (${href})`;
        return `<a href="${escapeHtml(safe)}" target="_blank" rel="noopener noreferrer">${label}</a>`;
      });
  }

  function extractBlocks(html, ph) {
    const lines = html.split("\n");
    const out = [];
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      const trimmed = line.trim();
      const heading = line.match(/^(#{1,6})\s+(.+)$/);
      if (heading) {
        const level = heading[1].length;
        out.push(ph(`<h${level} class="md-h">${heading[2]}</h${level}>`));
        i += 1;
        continue;
      }
      if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed) && !trimmed.startsWith("|")) {
        out.push(ph('<hr class="md-hr">'));
        i += 1;
        continue;
      }
      if (/^&gt;\s?/.test(line)) {
        const parts = [];
        while (i < lines.length && /^&gt;\s?/.test(lines[i])) {
          parts.push(lines[i].replace(/^&gt;\s?/, ""));
          i += 1;
        }
        out.push(ph(`<blockquote class="md-blockquote">${parts.join("<br>")}</blockquote>`));
        continue;
      }
      if (/^[-*]\s+/.test(trimmed)) {
        const items = [];
        while (i < lines.length && /^[-*]\s+/.test(lines[i].trim())) {
          items.push(`<li>${lines[i].trim().replace(/^[-*]\s+/, "")}</li>`);
          i += 1;
        }
        out.push(ph(`<ul class="md-list">${items.join("")}</ul>`));
        continue;
      }
      if (/^\d+\.\s+/.test(trimmed)) {
        const items = [];
        while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
          items.push(`<li>${lines[i].trim().replace(/^\d+\.\s+/, "")}</li>`);
          i += 1;
        }
        out.push(ph(`<ol class="md-list">${items.join("")}</ol>`));
        continue;
      }
      out.push(line);
      i += 1;
    }
    return out.join("\n");
  }

  function renderMarkdown(text, options) {
    const placeholders = [];
    // Random nonce prevents user content that literally contains a placeholder
    // token from colliding with generated markup and being substituted.
    const nonce = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    const tokenPrefix = `@@OCV_PH_${nonce}_`;
    const ph = (html) => {
      const token = `${tokenPrefix}${placeholders.length}@@`;
      placeholders.push(html);
      return token;
    };

    let html = escapeHtml(String(text ?? ""));
    html = html.replace(/```([\s\S]*?)```/g, (_, code) => ph(renderCodeBlock(code)));
    html = extractTables(html, ph);
    html = renderInlineMarkdown(html);
    html = extractBlocks(html, ph);
    html = html.replace(/\n/g, "<br>");
    const tokenRegex = new RegExp(`@@OCV_PH_${nonce}_(\\d+)@@`, "g");
    html = html.replace(tokenRegex, (_, idx) => placeholders[Number(idx)] || "");
    if (options && options.searchQuery) {
      html = applySearchHighlight(html, options.searchQuery);
    }
    return html;
  }

  function renderDiff(text) {
    const lines = String(text ?? "").split(/\r?\n/);
    const rendered = lines
      .map((line) => {
        let cls = "diff-ctx";
        if (/^(diff --git|index |--- |\+\+\+ )/.test(line)) cls = "diff-meta";
        else if (/^@@/.test(line)) cls = "diff-hunk";
        else if (line.startsWith("+")) cls = "diff-add";
        else if (line.startsWith("-")) cls = "diff-del";
        return `<span class="diff-line ${cls}">${escapeHtml(line) || " "}</span>`;
      })
      .join("");
    return `<pre class="diff-block"><code>${rendered}</code></pre>`;
  }

  function resolveEventKind(event) {
    return String(event?.kind ?? event?.type ?? "system")
      .trim()
      .toLowerCase();
  }

  function formatEventMeta(kind, event) {
    const data = event?.data && typeof event.data === "object" ? event.data : event;
    if (kind.includes("model")) {
      const from = data?.from ?? data?.previousModel ?? data?.prevModel;
      const to = data?.to ?? data?.model ?? data?.modelID ?? data?.modelId;
      if (from && to) return `${from} → ${to}`;
      if (to) return String(to);
    }
    if (kind.includes("thinking")) {
      const level = data?.level ?? data?.thinkingLevel ?? data?.to ?? data?.value;
      if (level !== undefined && level !== null) return `level: ${level}`;
    }
    if (kind.includes("location") || kind.includes("agent")) {
      return String(data?.name ?? data?.agent ?? data?.location ?? data?.path ?? data?.to ?? "");
    }
    if (kind.includes("shell")) {
      return String(data?.command ?? data?.cmd ?? data?.text ?? "");
    }
    return String(event?.summary ?? event?.label ?? event?.text ?? data?.summary ?? data?.message ?? "");
  }

  function renderEvent(event, options) {
    const kind = resolveEventKind(event);
    const meta = formatEventMeta(kind, event);
    const ts = parseTimestamp(event?.time_created ?? event?.timestamp ?? event?.createdAt);
    const timeLabel = ts ? formatDate(ts) : "";
    const detailText = event?.detail ?? event?.payload ?? (event?.data && typeof event.data === "object" ? event.data : null);

    let icon = "•";
    let label = kind.replace(/[_-]+/g, " ");
    let cls = "event-system";
    if (kind.includes("model")) {
      icon = "⇄";
      label = "Model changed";
      cls = "event-model-change";
    } else if (kind.includes("thinking")) {
      icon = "◐";
      label = "Thinking level";
      cls = "event-thinking";
    } else if (kind.includes("compact")) {
      icon = "⊟";
      label = "Context compacted";
      cls = "event-compaction";
    } else if (kind.includes("idle")) {
      icon = "○";
      label = "Idle";
      cls = "event-idle";
    } else if (kind.includes("shell")) {
      icon = "$";
      label = "Shell";
      cls = "event-shell";
    } else if (kind.includes("agent")) {
      icon = "◈";
      label = "Agent switched";
      cls = "event-agent";
    } else if (kind.includes("location")) {
      icon = "⌖";
      label = "Location changed";
      cls = "event-location";
    }

    const searchQuery = options?.searchQuery || "";
    const metaHtml = meta ? `<span class="event-summary">${applySearchHighlight(escapeHtml(meta), searchQuery)}</span>` : "";
    const timeHtml = timeLabel ? `<span class="event-time">${escapeHtml(timeLabel)}</span>` : "";
    const detailStr = detailText ? toDisplayString(detailText) : "";
    const hasExtra = Boolean(detailStr && detailStr !== meta && detailStr.length > 0 && detailStr !== "{}");
    const detailsHtml = hasExtra
      ? `<details class="event-details"><summary>Details</summary><pre>${escapeHtml(detailStr)}</pre></details>`
      : "";

    return `<div class="event-row ${cls}" data-event-kind="${escapeHtml(kind)}">
      <div class="event-row-main">
        <span class="event-badge"><span aria-hidden="true">${icon}</span> ${escapeHtml(label)}</span>
        ${metaHtml}
        ${timeHtml}
      </div>
      ${detailsHtml}
    </div>`;
  }

  function renderToolOutput(output, isError) {
    const full = toDisplayString(output);
    const preClass = isError ? ' class="tool-error"' : "";
    if (full.length <= 2000) {
      return `<pre${preClass}>${escapeHtml(full || "(empty)")}</pre>`;
    }
    const shortId = `tool-short-${++toolResultCounter}`;
    const fullId = `tool-full-${toolResultCounter}`;
    const shortText = `${full.slice(0, 2000)}\n… (truncated)`;
    return `<pre id="${shortId}"${preClass}>${escapeHtml(shortText)}</pre>
      <pre id="${fullId}"${preClass} hidden>${escapeHtml(full)}</pre>
      <button class="mini-btn" data-action="toggle-result" data-short-id="${shortId}" data-full-id="${fullId}" data-expanded="false">Show more</button>`;
  }

  function resolveImageUrl(part, options) {
    const assetRef = part?.assetId ?? part?.asset_id ?? part?.sha256;
    if (assetRef && typeof options?.resolveAssetUrl === "function") {
      const url = options.resolveAssetUrl(assetRef, part);
      if (url) return url;
    }
    if (part?.dataUrl && /^data:image\//i.test(String(part.dataUrl))) {
      return String(part.dataUrl);
    }
    if (typeof options?.getPartImageUrl === "function") {
      return options.getPartImageUrl(part) || null;
    }
    if (part?.hasImage && part?.id) {
      return `/api/parts/${encodeURIComponent(part.id)}/image`;
    }
    return null;
  }

  function renderToolPart(part, options) {
    const stateObj = part?.state && typeof part.state === "object" ? part.state : {};
    const toolName = part?.name ?? part?.tool ?? "Unknown";
    const statusClass = normalizeToolStatus(part?.status ?? stateObj?.status);
    const title = stateObj?.title ?? part?.title;
    const input = part?.input ?? stateObj?.input ?? {};
    const output = part?.output ?? stateObj?.output ?? part?.content;
    const errorVal = part?.error ?? stateObj?.error;
    const duration = formatDuration(stateObj?.time?.start, stateObj?.time?.end);
    const attachmentUrl = part?.hasAttachments || part?.assetId || part?.sha256 ? resolveImageUrl(part, options) : null;

    const attachmentHtml = attachmentUrl
      ? `<div class="part-tool-section"><div class="tiny-muted">Attachment</div><img src="${escapeHtml(attachmentUrl)}" loading="lazy" class="part-image" alt="Tool attachment" /></div>`
      : "";
    const errorHtml = hasContent(errorVal)
      ? `<div class="part-tool-section"><div class="tiny-muted tool-error-label">Error</div>${renderToolOutput(errorVal, true)}</div>`
      : "";
    const outputHtml = hasContent(output)
      ? `<div class="part-tool-section"><div class="tiny-muted">Output</div>${renderToolOutput(output, statusClass === "error" && !hasContent(errorVal))}</div>`
      : "";
    const inputIsDiff = typeof input === "string" && /^(diff --git|@@ |\+\+\+ |--- )/m.test(input);
    const inputHtml = inputIsDiff ? renderDiff(input) : `<pre>${escapeHtml(toDisplayString(input) || "{}")}</pre>`;

    return `<div class="part part-tool">
      <details>
        <summary class="summary-tool"><span class="tool-icon" aria-hidden="true">⚙</span> ${escapeHtml(String(toolName))}<span class="tool-status ${statusClass}">${escapeHtml(statusClass)}</span></summary>
        ${title ? `<div class="tiny-muted part-tool-section">${escapeHtml(String(title))}</div>` : ""}
        <div class="tiny-muted part-tool-section">Input</div>
        ${inputHtml}
        ${outputHtml}
        ${errorHtml}
        ${duration ? `<div class="tiny-muted part-tool-section">Execution time: ${escapeHtml(duration)}</div>` : ""}
        ${attachmentHtml}
      </details>
    </div>`;
  }

  function renderFilePart(part, options) {
    const filename = part?.filename ?? part?.name ?? "Attachment";
    const mime = part?.mime ?? part?.mimeType ?? "unknown";
    const isImage = Boolean(part?.hasImage || (typeof mime === "string" && mime.toLowerCase().startsWith("image/")));
    const isText = typeof mime === "string" && mime.toLowerCase().startsWith("text/");
    const imageUrl = isImage ? resolveImageUrl(part, options) : null;
    const assetRef = part?.assetId ?? part?.asset_id ?? part?.sha256;
    const downloadUrl = assetRef && typeof options?.resolveAssetUrl === "function"
      ? options.resolveAssetUrl(assetRef, part)
      : null;

    const imageHtml = imageUrl
      ? `<img src="${escapeHtml(imageUrl)}" loading="lazy" class="part-image" alt="${escapeHtml(String(filename))}" />`
      : "";
    const downloadHtml = downloadUrl
      ? `<a class="part-file-link" href="${escapeHtml(downloadUrl)}" target="_blank" rel="noopener noreferrer">Open</a>`
      : "";
    const missingAsset =
      (isImage && !imageUrl) || (assetRef && !downloadUrl)
        ? `<div class="tiny-muted part-asset-missing">Asset unavailable</div>`
        : "";

    return `<div class="part part-file-wrap">
      <div class="part-file">
        <span aria-hidden="true">📎</span>
        <div class="part-file-info">
          <div>${escapeHtml(String(filename))}</div>
          <div class="tiny-muted">${escapeHtml(String(mime))}${isText ? " · text file" : ""}</div>
        </div>
        ${downloadHtml}
      </div>
      ${missingAsset}
      ${imageHtml}
    </div>`;
  }

  function renderPart(part, options) {
    const opts = options || {};
    const type = String(part?.type ?? "text").toLowerCase();
    if (type === "step-start" || type === "snapshot") {
      if (type === "snapshot" && part?.diff) {
        return `<div class="part part-snapshot">${renderDiff(part.diff)}</div>`;
      }
      return "";
    }
    if (type === "text") {
      return `<div class="part">${renderMarkdown(toDisplayString(part?.text ?? ""), opts)}</div>`;
    }
    if (type === "reasoning") {
      return `<div class="part"><details><summary class="summary-reasoning">Reasoning</summary><pre>${escapeHtml(toDisplayString(part?.text ?? "") || "(empty)")}</pre></details></div>`;
    }
    if (type === "tool") return renderToolPart(part, opts);
    if (type === "patch") {
      const shortHash = String(part?.hash ?? "").slice(0, 7) || "unknown";
      const files = Array.isArray(part?.files) ? part.files : [];
      const fileList = files.map((file) => escapeHtml(pathTail(file))).join("<br>");
      const diffText = part?.diff ?? part?.patch ?? "";
      return `<div class="part part-patch">
        <div><strong>Patch</strong> <code>${escapeHtml(shortHash)}</code></div>
        ${fileList ? `<div class="part-patch-files">${fileList}</div>` : ""}
        ${diffText ? renderDiff(diffText) : ""}
      </div>`;
    }
    if (type === "file" || type === "attachment") return renderFilePart(part, opts);
    if (type === "agent") {
      const name = String(part?.name ?? part?.source?.value ?? "agent").replace(/^@+/, "") || "agent";
      return `<div class="part"><span class="part-agent">@${escapeHtml(name)}</span></div>`;
    }
    if (type === "step-finish" || type === "step") {
      const cost = formatCost(part?.cost);
      const inTok = formatTokenValue(part?.tokens?.input);
      const outTok = formatTokenValue(part?.tokens?.output);
      return `<div class="part part-step-finish"><span>Step complete</span>${cost ? `<span>· ${escapeHtml(cost)}</span>` : ""}<span>· ${escapeHtml(`${inTok}→${outTok} tokens`)}</span></div>`;
    }
    if (type === "compaction") {
      const summary = part?.summary ?? part?.text;
      return `<div class="part part-compaction">── context compacted ──${summary ? `<details><summary class="summary-reasoning">Summary</summary><pre>${escapeHtml(toDisplayString(summary))}</pre></details>` : ""}</div>`;
    }
    if (type === "retry") return `<div class="part part-retry">Retried</div>`;
    if (type === "parse_error") {
      return `<div class="part part-parse-error"><span class="tiny-muted">Unreadable record</span><pre>${escapeHtml(toDisplayString(part?.text ?? "Record could not be parsed"))}</pre></div>`;
    }

    const text = part?.text ?? part?.content ?? part?.value;
    if (typeof text === "string" && text.trim()) {
      return `<div class="part">${renderMarkdown(toDisplayString(text), opts)}</div>`;
    }
    return `<div class="part"><pre>${escapeHtml(toDisplayString(part) || "(empty)")}</pre></div>`;
  }

  function renderSubagentCard(entry) {
    const title = entry?.title || entry?.id || "Subagent";
    const time = entry?.time_created ? formatDate(entry.time_created) : "";
    const ago = entry?.time_created ? timeAgo(entry.time_created) : "";
    const timeLabel = [time, ago].filter(Boolean).join(" · ");
    return `<div class="subagent-card" data-action="navigate-subagent" data-session-id="${escapeHtml(entry?.id ?? "")}">
      <div class="subagent-card-icon" aria-hidden="true">◈</div>
      <div class="subagent-card-content">
        <div class="subagent-card-title">${escapeHtml(title)}</div>
        <div class="subagent-card-time">${escapeHtml(timeLabel || "Unknown")}</div>
      </div>
      <div class="subagent-card-arrow" aria-hidden="true">→</div>
    </div>`;
  }

  function renderBranchPills(branches, options) {
    if (!Array.isArray(branches) || branches.length === 0) return "";
    const activeId = options?.activeBranchId ?? null;
    const pills = branches
      .map((branch, idx) => {
        const id = branch?.id ?? branch?.name ?? `branch-${idx}`;
        const label = branch?.label ?? branch?.name ?? id;
        const active = activeId && id === activeId ? " active" : "";
        return `<span class="branch-pill${active}" title="${escapeHtml(String(id))}">${escapeHtml(String(label))}</span>`;
      })
      .join("");
    return `<div class="branch-pills" aria-label="Branches"><span class="branch-pills-label">Branches</span>${pills}</div>`;
  }

  function omittedCountsForMessage(message) {
    const counts = { thinking: 0, toolCalls: 0 };
    const vendorMeta = message?.vendorMeta && typeof message.vendorMeta === "object" ? message.vendorMeta : null;
    const meta = vendorMeta?.cleanupOmitted && typeof vendorMeta.cleanupOmitted === "object"
      ? vendorMeta.cleanupOmitted
      : null;
    if (meta) {
      const thinking = Number(meta.reasoning ?? meta.thinking ?? 0);
      const toolCalls = Number(meta.toolCalls ?? meta.tools ?? 0);
      if (Number.isFinite(thinking) && thinking > 0) counts.thinking = thinking;
      if (Number.isFinite(toolCalls) && toolCalls > 0) counts.toolCalls = toolCalls;
    }
    return counts;
  }

  function omittedPlaceholderKind(part) {
    const type = String(part?.type ?? "text").toLowerCase();
    const cleanup = part?.vendorMeta && typeof part.vendorMeta.cleanup === "string" ? part.vendorMeta.cleanup : "";
    if (cleanup === "drop_reasoning") return "thinking";
    if (cleanup === "drop_tool_call") return "toolCalls";
    if (type !== "text") return null;
    const text = typeof part?.text === "string" ? part.text.trim() : "";
    if (text === "[reasoning omitted]") return "thinking";
    if (/^\[tool call dropped: .*\]$/.test(text)) return "toolCalls";
    return null;
  }

  function summarizeOmittedCounts(counts) {
    const pieces = [];
    if (counts.thinking > 0) pieces.push(`${counts.thinking} thinking`);
    if (counts.toolCalls > 0) {
      pieces.push(`${counts.toolCalls} tool call${counts.toolCalls === 1 ? "" : "s"}`);
    }
    return pieces.length > 0 ? `${pieces.join(" · ")} omitted` : "";
  }

  function renderMessage(message, options) {
    if (message?._type === "subagent") return renderSubagentCard(message);
    if (message?._type === "event") return renderEvent(message, options);

    const role = String(message?.role ?? "unknown").toLowerCase();
    const roleClass = role === "user" ? "role-user" : role === "assistant" ? "role-assistant" : "role-other";
    const roleLabel = role ? role.charAt(0).toUpperCase() + role.slice(1) : "Unknown";
    const timeLabel = message?.timestamp ? formatDate(message.timestamp) : "Unknown time";
    const meta = [
      `<span class="pill role-pill">${escapeHtml(roleLabel)}</span>`,
      `<span>${escapeHtml(timeLabel)}</span>`,
    ];
    if (role === "assistant" && message?.model) {
      meta.splice(1, 0, `<span class="pill">${escapeHtml(message.model)}</span>`);
    }
    const cost = formatCost(message?.cost);
    if (role === "assistant" && cost) meta.push(`<span class="pill">cost ${escapeHtml(cost)}</span>`);
    if (role === "assistant" && typeof message?.tokens === "number") {
      meta.push(`<span class="pill">${message.tokens.toLocaleString()} tokens</span>`);
    }
    if (message?.branch) {
      meta.push(`<span class="pill branch-tag">${escapeHtml(String(message.branch))}</span>`);
    }

    const omitted = omittedCountsForMessage(message);
    const renderedParts = [];
    for (const part of Array.isArray(message?.parts) ? message.parts : []) {
      const placeholder = omittedPlaceholderKind(part);
      if (placeholder) {
        omitted[placeholder] += 1;
        continue;
      }
      const html = renderPart(part, options);
      if (html) renderedParts.push(html);
    }
    const omittedSummary = summarizeOmittedCounts(omitted);
    if (omittedSummary) {
      renderedParts.push(
        `<div class="part tiny-muted" data-testid="omitted-summary">${escapeHtml(omittedSummary)}</div>`,
      );
    }
    const body = renderedParts.length
      ? renderedParts.join("")
      : `<div class="part tiny-muted">(no message content)</div>`;

    return `<article class="message ${roleClass}" id="${escapeHtml(messageDomId(message?.id))}" data-message-id="${escapeHtml(message?.id ?? "")}">
      <div class="message-meta">${meta.join("")}</div>
      ${body}
    </article>`;
  }

  function sortEntriesByOrdinal(messages, events) {
    const items = [];
    (Array.isArray(messages) ? messages : []).forEach((item, idx) => {
      const ord = Number(item?.ordinal ?? item?.raw?.ordinal);
      const ts = parseTimestamp(item?.timestamp ?? item?.time_created ?? item?.created_at);
      items.push({
        kind: item?._type === "subagent" ? "subagent" : item?._type === "event" ? "event" : "message",
        item,
        ordinal: Number.isFinite(ord) ? ord : null,
        ts: ts ?? 0,
        idx,
      });
    });
    (Array.isArray(events) ? events : []).forEach((event, idx) => {
      const ord = Number(event?.ordinal);
      const ts = parseTimestamp(event?.time_created ?? event?.timestamp ?? event?.createdAt);
      items.push({
        kind: "event",
        item: event,
        ordinal: Number.isFinite(ord) ? ord : null,
        ts: ts ?? 0,
        idx: 100000 + idx,
      });
    });

    items.sort((a, b) => {
      if (a.ordinal !== null && b.ordinal !== null && a.ordinal !== b.ordinal) {
        return a.ordinal - b.ordinal;
      }
      if (a.ts && b.ts && a.ts !== b.ts) return a.ts - b.ts;
      return a.idx - b.idx;
    });
    return items;
  }

  function renderTranscript(container, data, options) {
    const opts = options || {};
    const messages = Array.isArray(data?.messages) ? data.messages : Array.isArray(data) ? data : [];
    const events = Array.isArray(data?.events) ? data.events : [];
    const branches = Array.isArray(data?.branches) ? data.branches : [];
    const timeline = sortEntriesByOrdinal(messages, events);

    const branchesHtml = renderBranchPills(branches, opts);
    const itemsHtml = timeline.length
      ? timeline
          .map((entry) => {
            if (entry.kind === "subagent") return renderSubagentCard(entry.item);
            if (entry.kind === "event") return renderEvent(entry.item, opts);
            return renderMessage(entry.item, opts);
          })
          .join("")
      : `<div class="state">No messages for this session.</div>`;

    const html = `${branchesHtml}<div class="messages">${itemsHtml}</div>`;
    if (container && typeof container.innerHTML === "string") {
      container.innerHTML = html;
    }
    return html;
  }

export {
  escapeHtml,
  escapeRegExp,
  sanitizeUrl,
  parseTimestamp,
  timeAgo,
  formatDate,
  shortDate,
  formatDuration,
  formatCost,
  formatTokenValue,
  pathTail,
  toDisplayString,
  hasContent,
  normalizeToolStatus,
  messageDomId,
  applySearchHighlight,
  renderCodeBlock,
  decodeBasicEntities,
  parseTableBlock,
  extractTables,
  renderInlineMarkdown,
  extractBlocks,
  renderMarkdown,
  renderDiff,
  resolveEventKind,
  formatEventMeta,
  renderEvent,
  renderToolOutput,
  resolveImageUrl,
  renderToolPart,
  renderFilePart,
  renderPart,
  renderSubagentCard,
  renderBranchPills,
  renderMessage,
  sortEntriesByOrdinal,
  renderTranscript,
};

export const transcriptApi = {
  escapeHtml,
  sanitizeUrl,
  renderMarkdown,
  renderDiff,
  renderEvent,
  renderPart,
  renderSubagentCard,
  renderBranchPills,
  renderMessage,
  renderTranscript,
  parseTimestamp,
  timeAgo,
  formatDate,
  shortDate,
  formatDuration,
  formatCost,
  formatTokenValue,
  normalizeToolStatus,
  toDisplayString,
  pathTail,
  messageDomId,
  applySearchHighlight,
  sortEntriesByOrdinal,
};

export type TranscriptApi = typeof transcriptApi;
