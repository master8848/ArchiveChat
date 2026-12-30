import type { Chat, Part } from '../types/vault';
import { SOURCE_LABELS, formatShortDate } from './format';

const FONT_STACK =
  "-apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif";
const MONO_STACK =
  "ui-monospace, SFMono-Regular, Menlo, Consolas, 'Liberation Mono', monospace";
const C = {
  ink: '#161b22',
  muted: '#5b6575',
  border: '#d9dee6',
  codeBg: '#f3f5f8',
  accent: '#1d5b79',
  quote: '#424b59',
};

const DOC_STYLE = `font-family:${FONT_STACK};font-size:15px;line-height:1.65;color:${C.ink};background:#ffffff;padding:24px 28px;max-width:780px;margin:0 auto;word-break:break-word;`;
const LINK_STYLE = `color:${C.accent};text-decoration:underline;`;
const STRONG_STYLE = `font-weight:600;color:${C.ink};`;
const EM_STYLE = `font-style:italic;`;
const CODE_SPAN_STYLE = `font-family:${MONO_STACK};font-size:0.88em;background:${C.codeBg};border:1px solid ${C.border};border-radius:4px;padding:1px 4px;`;
const CODE_BLOCK_STYLE = `margin:12px 0;padding:12px 14px;background:${C.codeBg};border:1px solid ${C.border};border-radius:8px;overflow-x:auto;font-family:${MONO_STACK};font-size:12.5px;line-height:1.55;color:${C.ink};white-space:pre-wrap;`;
const CODE_LANG_STYLE = `margin:12px 0 4px;font-family:${MONO_STACK};font-size:11px;color:${C.muted};`;
const P_STYLE = `margin:10px 0;`;
const BLOCKQUOTE_STYLE = `margin:12px 0;padding:4px 14px;border-left:3px solid ${C.accent};color:${C.quote};`;
const LIST_STYLE = `margin:8px 0;padding-left:24px;`;
const LI_STYLE = `margin:4px 0;`;
const HR_STYLE = `border:0;border-top:1px solid ${C.border};margin:16px 0;`;
const TABLE_STYLE = `border-collapse:collapse;width:100%;margin:12px 0;font-size:14px;`;
const TH_STYLE = `border:1px solid ${C.border};padding:6px 10px;text-align:left;background:${C.codeBg};font-weight:600;`;
const TD_STYLE = `border:1px solid ${C.border};padding:6px 10px;text-align:left;vertical-align:top;`;

const HEADING_STYLES: Record<number, string> = {
  1: `font-size:24px;font-weight:700;line-height:1.3;margin:18px 0 10px;color:${C.ink};`,
  2: `font-size:20px;font-weight:700;line-height:1.35;margin:18px 0 8px;color:${C.ink};`,
  3: `font-size:17px;font-weight:600;line-height:1.4;margin:16px 0 8px;color:${C.ink};`,
  4: `font-size:15px;font-weight:600;line-height:1.4;margin:14px 0 6px;color:${C.ink};`,
  5: `font-size:14px;font-weight:600;line-height:1.4;margin:12px 0 6px;color:${C.ink};`,
  6: `font-size:13px;font-weight:600;line-height:1.4;margin:12px 0 6px;color:${C.muted};`,
};

const LIST_ITEM_RE = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;

function escapeHtml(value: string): string {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function safeUrl(raw: string): string | null {
  const url = String(raw ?? '').trim();
  if (!url) return null;
  if (/^(#|\/|\.\/|\.\.\/)/.test(url)) return url;
  try {
    const parsed = new URL(url);
    if (
      parsed.protocol === 'http:' ||
      parsed.protocol === 'https:' ||
      parsed.protocol === 'mailto:'
    ) {
      return url;
    }
  } catch {
    return null;
  }
  return null;
}

function renderInline(raw: string): string {
  const tokens: string[] = [];
  const stash = (html: string) => {
    const key = `\u0000${tokens.length}\u0000`;
    tokens.push(html);
    return key;
  };

  let text = String(raw ?? '');

  text = text.replace(/`([^`\n]+)`/g, (_match, code: string) =>
    stash(`<code style="${CODE_SPAN_STYLE}">${escapeHtml(code)}</code>`)
  );

  text = text.replace(
    /!\[([^\]]*)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)/g,
    (_match, alt: string, url: string, title?: string) => {
      const safe = safeUrl(url);
      if (!safe) return alt;
      return stash(
        `<img src="${escapeHtml(safe)}" alt="${escapeHtml(alt)}"${
          title ? ` title="${escapeHtml(title)}"` : ''
        } style="max-width:100%;border-radius:6px;margin:8px 0;" />`
      );
    }
  );

  text = text.replace(
    /\[([^\]]+)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)/g,
    (_match, label: string, url: string, title?: string) => {
      const safe = safeUrl(url);
      const inner = renderInline(label);
      if (!safe) return inner;
      return stash(
        `<a href="${escapeHtml(safe)}"${
          title ? ` title="${escapeHtml(title)}"` : ''
        } style="${LINK_STYLE}">${inner}</a>`
      );
    }
  );

  text = text.replace(/<(https?:\/\/[^>\s]+)>/g, (_match, url: string) =>
    stash(
      `<a href="${escapeHtml(url)}" style="${LINK_STYLE}">${escapeHtml(url)}</a>`
    )
  );

  text = escapeHtml(text);

  text = text.replace(
    /\*\*\*([^*]+)\*\*\*/g,
    (_match, inner: string) =>
      `<strong style="${STRONG_STYLE}"><em style="${EM_STYLE}">${inner}</em></strong>`
  );
  text = text.replace(
    /\*\*([^*]+)\*\*/g,
    (_match, inner: string) => `<strong style="${STRONG_STYLE}">${inner}</strong>`
  );
  text = text.replace(
    /\*([^*\n]+)\*/g,
    (_match, inner: string) => `<em style="${EM_STYLE}">${inner}</em>`
  );
  text = text.replace(
    /~~([^~]+)~~/g,
    (_match, inner: string) =>
      `<span style="text-decoration:line-through;">${inner}</span>`
  );
  text = text.replace(/\n/g, '<br />');

  return text.replace(/\u0000(\d+)\u0000/g, (_match, index: string) => {
    return tokens[Number(index)] ?? '';
  });
}

function isHr(line: string): boolean {
  return /^\s*([-*_])(\s*\1){2,}\s*$/.test(line);
}

function isTableSeparator(line: string): boolean {
  return (
    line.includes('|') &&
    /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(line)
  );
}

function splitTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.trim());
}

function isTableStart(lines: string[], index: number): boolean {
  return (
    lines[index]?.includes('|') === true &&
    index + 1 < lines.length &&
    isTableSeparator(lines[index + 1])
  );
}

function startsBlock(lines: string[], index: number): boolean {
  const line = lines[index] ?? '';
  return (
    /^\s*(```|~~~)/.test(line) ||
    /^\s*\$\$\s*$/.test(line) ||
    /^#{1,6}\s+/.test(line) ||
    isHr(line) ||
    /^\s*>\s?/.test(line) ||
    LIST_ITEM_RE.test(line) ||
    isTableStart(lines, index)
  );
}

function renderCodeBlock(code: string, lang?: string): string {
  const language = (lang ?? '').trim();
  const label = language
    ? `<div style="${CODE_LANG_STYLE}">${escapeHtml(language)}</div>`
    : '';
  const preStyle = language ? CODE_BLOCK_STYLE.replace('margin:12px 0;', 'margin:0;') : CODE_BLOCK_STYLE;
  return `<div style="${language ? 'margin:12px 0;' : ''}">${label}<pre style="${preStyle}"><code style="font-family:inherit;">${escapeHtml(code)}</code></pre></div>`;
}

function renderTable(lines: string[], start: number): { html: string; next: number } {
  const header = splitTableRow(lines[start]);
  const separator = splitTableRow(lines[start + 1]);
  const alignClass = (index: number) => {
    const cell = separator[index] ?? '';
    if (cell.startsWith(':') && cell.endsWith(':')) return 'text-align:center;';
    if (cell.endsWith(':')) return 'text-align:right;';
    return 'text-align:left;';
  };
  const headerCells = header
    .map(
      (cell, index) =>
        `<th style="${TH_STYLE}${alignClass(index)}">${renderInline(cell)}</th>`
    )
    .join('');
  let i = start + 2;
  const rows: string[] = [];
  while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
    if (isTableSeparator(lines[i])) {
      i++;
      continue;
    }
    const cells = splitTableRow(lines[i]);
    const rowCells = header
      .map((_, index) => {
        const cell = cells[index] ?? '';
        return `<td style="${TD_STYLE}${alignClass(index)}">${renderInline(cell)}</td>`;
      })
      .join('');
    rows.push(`<tr>${rowCells}</tr>`);
    i++;
  }
  return {
    html: `<table style="${TABLE_STYLE}"><thead><tr>${headerCells}</tr></thead><tbody>${rows.join('')}</tbody></table>`,
    next: i,
  };
}

function renderListItemContent(content: string): string {
  const task = content.match(/^\[([ xX])\]\s+([\s\S]*)$/);
  if (!task) return renderInline(content);
  const checked = task[1].toLowerCase() === 'x';
  return `${checked ? '☑' : '☐'} ${renderInline(task[2])}`;
}

function renderList(
  lines: string[],
  start: number
): { html: string; next: number } {
  const first = lines[start].match(LIST_ITEM_RE);
  if (!first) return { html: '', next: start + 1 };
  const baseIndent = first[1].length;
  const ordered = /\d/.test(first[2]);
  const items: string[] = [];
  let i = start;

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) break;
    const match = line.match(LIST_ITEM_RE);
    if (!match) {
      if (items.length > 0 && !startsBlock(lines, i) && /^\s+/.test(line)) {
        items[items.length - 1] += ` ${renderInline(line.trim())}`;
        i++;
        continue;
      }
      break;
    }
    const indent = match[1].length;
    if (indent < baseIndent) break;
    if (indent > baseIndent) {
      const nested = renderList(lines, i);
      if (items.length > 0) items[items.length - 1] += nested.html;
      else items.push(nested.html);
      i = nested.next;
      continue;
    }

    let content = match[3].trim();
    i++;
    const continuation: string[] = [];
    while (i < lines.length) {
      const nextLine = lines[i];
      if (!nextLine.trim()) break;
      const nextMatch = nextLine.match(LIST_ITEM_RE);
      if (nextMatch && nextMatch[1].length <= baseIndent) break;
      if (nextMatch && nextMatch[1].length > baseIndent) break;
      if (!nextMatch && !/^\s+/.test(nextLine)) break;
      continuation.push(nextLine.trim());
      i++;
    }
    if (continuation.length > 0) content += `\n${continuation.join('\n')}`;
    items.push(renderListItemContent(content));
  }

  const tag = ordered ? 'ol' : 'ul';
  const body = items
    .map((item) => `<li style="${LI_STYLE}">${item}</li>`)
    .join('');
  return { html: `<${tag} style="${LIST_STYLE}">${body}</${tag}>`, next: i };
}

function renderBlocks(lines: string[]): string {
  let html = '';
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }

    const fence = line.match(/^\s*(```|~~~)\s*([\w+#.-]*)\s*$/);
    if (fence) {
      const marker = fence[1];
      const lang = fence[2];
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !new RegExp(`^\\s*${marker}\\s*$`).test(lines[i])) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      html += renderCodeBlock(codeLines.join('\n'), lang);
      continue;
    }

    if (/^\s*\$\$\s*$/.test(line)) {
      const mathLines: string[] = [];
      i++;
      while (i < lines.length && !/^\s*\$\$\s*$/.test(lines[i])) {
        mathLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      html += renderCodeBlock(mathLines.join('\n'), 'math');
      continue;
    }

    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    if (heading) {
      const level = heading[1].length;
      const style = HEADING_STYLES[level] ?? HEADING_STYLES[6];
      html += `<h${level} style="${style}">${renderInline(heading[2])}</h${level}>`;
      i++;
      continue;
    }

    if (isHr(line)) {
      html += `<hr style="${HR_STYLE}" />`;
      i++;
      continue;
    }

    if (/^\s*>\s?/.test(line)) {
      const quoteLines: string[] = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        quoteLines.push(lines[i].replace(/^\s*>\s?/, ''));
        i++;
      }
      html += `<blockquote style="${BLOCKQUOTE_STYLE}">${renderBlocks(quoteLines)}</blockquote>`;
      continue;
    }

    if (isTableStart(lines, i)) {
      const table = renderTable(lines, i);
      html += table.html;
      i = table.next;
      continue;
    }

    if (LIST_ITEM_RE.test(line)) {
      const list = renderList(lines, i);
      html += list.html;
      i = list.next;
      continue;
    }

    const paragraph: string[] = [line];
    i++;
    while (i < lines.length && lines[i].trim() && !startsBlock(lines, i)) {
      paragraph.push(lines[i]);
      i++;
    }
    html += `<p style="${P_STYLE}">${renderInline(paragraph.join('\n'))}</p>`;
  }

  return html;
}

export function renderMarkdownToStyledHtml(markdown: string): string {
  const lines = String(markdown ?? '').replace(/\r\n?/g, '\n').split('\n');
  return renderBlocks(lines).trim();
}

export function buildStyledDocumentHtml(markdown: string): string {
  const body = renderMarkdownToStyledHtml(markdown);
  return `<div style="${DOC_STYLE}">${body}</div>`;
}

export interface ChatCopyOptions {
  showThinking?: boolean;
  showTools?: boolean;
  compact?: boolean;
}

function getMessagePartsForCopy(
  parts: Part[],
  options?: ChatCopyOptions
): Part[] {
  const live = parts.filter((part) => part.state === 'live' && part.content?.trim());
  if (options?.compact) {
    return live.filter((part) => part.class === 'text');
  }
  if (options && (options.showThinking !== undefined || options.showTools !== undefined)) {
    return live.filter((part) => {
      if (part.class === 'thinking') return options.showThinking !== false;
      if (part.class === 'tool_call' || part.class === 'tool_output') {
        return options.showTools !== false;
      }
      return true;
    });
  }
  const textParts = live.filter((part) => part.class === 'text');
  return textParts.length > 0 ? textParts : live;
}

function formatPartForCopy(part: Part, options?: ChatCopyOptions): string {
  const content = part.content!.trim();
  if (!options || options.compact || part.class === 'text') return content;
  if (part.class === 'thinking') {
    return `**Thinking**\n\n${content}`;
  }
  if (part.class === 'tool_call') {
    const name = part.tool_name ? ` · ${part.tool_name}` : '';
    return `**Tool call${name}**\n\n\`\`\`\n${content}\n\`\`\``;
  }
  if (part.class === 'tool_output') {
    const name = part.tool_name ? ` · ${part.tool_name}` : '';
    return `**Tool output${name}**\n\n\`\`\`\n${content}\n\`\`\``;
  }
  if (part.class === 'attachment') {
    const name = part.attachment_name ? ` · ${part.attachment_name}` : '';
    return `**Attachment${name}**\n\n${content}`;
  }
  return content;
}

export function getMessageMarkdown(
  parts: Part[],
  options?: ChatCopyOptions
): string {
  return getMessagePartsForCopy(parts, options)
    .map((part) => formatPartForCopy(part, options))
    .join('\n\n')
    .trim();
}

export function getMessagePlainText(parts: Part[]): string {
  return getMessageMarkdown(parts);
}

export function getChatMarkdown(chat: Chat, options?: ChatCopyOptions): string {
  const lines: string[] = [
    `# ${chat.title}`,
    '',
    `*${SOURCE_LABELS[chat.source]} · ${chat.project_name} · ${formatShortDate(chat.created_at)}*`,
    '',
  ];
  if (chat.note?.trim()) {
    lines.push(`> **Note:** ${chat.note.trim()}`, '');
  }
  for (const message of chat.messages) {
    const body = getMessageMarkdown(message.parts, options);
    if (!body) continue;
    lines.push(
      `## ${message.system ? 'System' : message.role === 'user' ? 'User' : 'Assistant'}`,
      '',
      body,
      ''
    );
  }
  return lines.join('\n').trimEnd();
}

export function getChatPlainText(chat: Chat, options?: ChatCopyOptions): string {
  const lines: string[] = [
    chat.title,
    `${SOURCE_LABELS[chat.source]} · ${chat.project_name} · ${formatShortDate(chat.created_at)}`,
  ];
  if (chat.note?.trim()) {
    lines.push('', `Note: ${chat.note.trim()}`);
  }
  for (const message of chat.messages) {
    const body = getMessageMarkdown(message.parts, options);
    if (!body) continue;
    lines.push(
      '',
      message.system ? 'System:' : message.role === 'user' ? 'User:' : 'Assistant:',
      body
    );
  }
  return lines.join('\n');
}

export async function copyPlainText(text: string): Promise<void> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
    }
  } catch {
    // Clipboard can be unavailable in restricted contexts.
  }
}

export async function copyRichText(html: string, plain: string): Promise<void> {
  try {
    if (
      navigator.clipboard?.write &&
      typeof ClipboardItem !== 'undefined'
    ) {
      const item = new ClipboardItem({
        'text/html': new Blob([html], { type: 'text/html' }),
        'text/plain': new Blob([plain], { type: 'text/plain' }),
      });
      await navigator.clipboard.write([item]);
      return;
    }
  } catch {
    // Fall through to the DOM selection fallback.
  }

  try {
    const container = document.createElement('div');
    container.setAttribute('contenteditable', 'true');
    container.style.position = 'fixed';
    container.style.left = '-10000px';
    container.style.top = '0';
    container.style.opacity = '0';
    container.innerHTML = html;
    document.body.appendChild(container);
    const range = document.createRange();
    range.selectNodeContents(container);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    const copied = document.execCommand('copy');
    selection?.removeAllRanges();
    container.remove();
    if (copied) return;
  } catch {
    // Fall back to plain text below.
  }

  await copyPlainText(plain);
}

export function buildStyledMessageHtml(parts: Part[]): string {
  return buildStyledDocumentHtml(getMessageMarkdown(parts));
}

export function buildStyledChatHtml(chat: Chat): string {
  return buildStyledDocumentHtml(getChatMarkdown(chat));
}

export type ChatCopyFormat = 'text' | 'markdown' | 'styled';
