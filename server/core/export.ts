import type {
  ExportAttachment,
  ExportDocument,
  Message,
  Part,
  Project,
  Session,
  SessionStore,
  SubagentExport,
} from "./types";
import { dataUriToImage, extractPartImageDataUri, slugify, stringifyValue } from "./util";

function imageToDataUri(data: Uint8Array, mime: string): string {
  return `data:${mime};base64,${Buffer.from(data).toString("base64")}`;
}

function collectAttachmentsFromParts(
  sessionId: string,
  messageId: string,
  parts: Part[],
  target: Map<string, ExportAttachment>,
): Array<{ part: Part; dataUri: string }> {
  const found: Array<{ part: Part; dataUri: string }> = [];
  for (const part of parts) {
    const hasImageFlag = part.hasImage === true || part.hasAttachments === true;
    const partRecord = part as Record<string, unknown>;
    const direct = extractPartImageDataUri(partRecord);
    if (direct) {
      found.push({ part, dataUri: direct });
    } else if (hasImageFlag) {
      // Resolved later through store.getPartImage
      found.push({ part, dataUri: "" });
    }
  }
  return found;
}

export class CanonicalExporter {
  constructor(private readonly store: SessionStore) {}

  async buildDocument(sessionId: string): Promise<ExportDocument | null> {
    const session = await this.store.getSession(sessionId);
    if (!session) return null;

    const project = await this.resolveProject(session);
    const messages = await this.store.getTranscript(session.id);
    const attachments = new Map<string, ExportAttachment>();
    await this.collectAttachments(session.id, messages, attachments);

    const subagents = await this.buildSubagents(session.id, new Set([session.id]), attachments);

    return {
      schemaVersion: 1,
      vendor: this.store.id,
      source: this.store.source,
      exportedAt: new Date().toISOString(),
      project,
      session,
      messages,
      subagents,
      attachments: Array.from(attachments.values()),
      vendorMeta: session.vendorMeta ?? {},
      branches: session.branches ?? [],
    };
  }

  private async resolveProject(session: Session): Promise<Project | null> {
    if (!session.projectId) return null;
    if (this.store.getProject) {
      const direct = await this.store.getProject(session.projectId);
      if (direct) return direct;
    }
    const projects = await this.store.listProjects();
    return projects.find((project) => project.id === session.projectId) ?? null;
  }

  private async buildSubagents(
    sessionId: string,
    seen: Set<string>,
    attachments: Map<string, ExportAttachment>,
  ): Promise<SubagentExport[]> {
    if (!this.store.capabilities.subagents) return [];
    const children = await this.store.listSubagents(sessionId);
    const result: SubagentExport[] = [];
    for (const child of children) {
      if (seen.has(child.id)) continue;
      seen.add(child.id);
      const messages = await this.store.getTranscript(child.id);
      await this.collectAttachments(child.id, messages, attachments);
      const nested = await this.buildSubagents(child.id, seen, attachments);
      result.push({ session: child, messages, subagents: nested });
    }
    return result;
  }

  private async collectAttachments(
    sessionId: string,
    messages: Message[],
    target: Map<string, ExportAttachment>,
  ): Promise<void> {
    for (const message of messages) {
      const candidates = collectAttachmentsFromParts(sessionId, message.id, message.parts, target);
      for (const { part, dataUri: direct } of candidates) {
        const key = `${sessionId}:${message.id}:${part.id}`;
        if (target.has(key)) continue;
        let dataUri = direct;
        if (!dataUri && this.store.capabilities.images && this.store.getPartImage) {
          const image = await this.store.getPartImage(part.id);
          if (image) dataUri = imageToDataUri(image.data, image.mime);
        }
        if (!dataUri) continue;
        const size = (() => {
          try {
            const match = dataUri.match(/^data:[^;]+;base64,([\s\S]+)$/);
            return match ? Buffer.from(match[1].replace(/\s+/g, ""), "base64").length : undefined;
          } catch {
            return undefined;
          }
        })();
        const partRecord = part as Record<string, unknown>;
        target.set(key, {
          id: `${message.id}:${part.id}`,
          sessionId,
          messageId: message.id,
          partId: part.id,
          type: part.type,
          filename:
            (typeof partRecord.filename === "string" && partRecord.filename) ||
            (typeof partRecord.name === "string" && partRecord.name) ||
            null,
          mime:
            (typeof partRecord.mime === "string" && partRecord.mime) ||
            (typeof partRecord.mimeType === "string" && partRecord.mimeType) ||
            null,
          size,
          dataUri,
        });
      }
    }
  }

  renderJson(doc: ExportDocument): string {
    return JSON.stringify(doc, null, 2);
  }

  filenameBase(doc: ExportDocument): string {
    return slugify(doc.session.title ?? "session");
  }

  renderMarkdown(doc: ExportDocument): string {
    const lines: string[] = [];
    const session = doc.session;
    lines.push(`# ${session.title ?? "Untitled session"}`);
    lines.push("");
    lines.push(`- **Session ID:** \`${session.id}\``);
    lines.push(`- **Vendor:** ${doc.vendor}`);
    if (doc.project?.id ?? session.projectId) {
      lines.push(`- **Project ID:** \`${doc.project?.id ?? session.projectId}\``);
    }
    if (session.directory) lines.push(`- **Directory:** \`${session.directory}\``);
    if (session.parentId) lines.push(`- **Parent session:** \`${session.parentId}\``);
    if (session.updatedAt && Number.isFinite(session.updatedAt)) {
      lines.push(`- **Updated:** ${new Date(session.updatedAt).toISOString()}`);
    }
    lines.push("");

    this.renderMessagesMarkdown(doc.messages, lines, 2);

    if (doc.subagents.length) {
      lines.push("## Subagents");
      lines.push("");
      this.renderSubagentsMarkdown(doc.subagents, lines, 3);
    }

    if (doc.branches.length) {
      lines.push("## Branches");
      lines.push("");
      for (const branch of doc.branches) {
        lines.push(`### Branch \`${branch.id}\` (${branch.eventCount} events)`);
        lines.push("");
        this.renderMessagesMarkdown(branch.messages, lines, 3);
      }
    }

    if (doc.attachments.length) {
      lines.push("## Attachments");
      lines.push("");
      for (const attachment of doc.attachments) {
        lines.push(
          `- \`${attachment.partId}\` ${attachment.filename ?? attachment.type}${attachment.mime ? ` (${attachment.mime})` : ""}`,
        );
      }
      lines.push("");
    }

    return lines.join("\n");
  }

  private renderMessagesMarkdown(messages: Message[], lines: string[], level: number): void {
    const hashes = "#".repeat(Math.min(6, level));
    for (const message of messages) {
      const role = String(message.role ?? "unknown");
      lines.push(`${hashes} ${role.charAt(0).toUpperCase()}${role.slice(1)}`);
      const meta: string[] = [];
      if (message.modelId) meta.push(`model: ${message.modelId}`);
      if (message.providerId) meta.push(`provider: ${message.providerId}`);
      if (message.agent) meta.push(`agent: ${message.agent}`);
      if (meta.length) lines.push(`*${meta.join(" · ")}*`);
      lines.push("");

      for (const part of message.parts) {
        this.renderPartMarkdown(part, lines, Math.min(6, level + 1));
      }
    }
  }

  private renderPartMarkdown(part: Part, lines: string[], level: number): void {
    const hashes = "#".repeat(Math.min(6, level));
    const type = String(part.type ?? "text");
    const record = part as Record<string, unknown>;
    if (type === "text" || type === "reasoning") {
      const text = stringifyValue(record.text).trim();
      if (text) {
        lines.push(text);
        lines.push("");
      }
      return;
    }
    if (type === "tool") {
      const name = String(record.name ?? record.tool ?? "unknown");
      lines.push(`${hashes} Tool: ${name}`);
      const status = record.status ?? (record.state as Record<string, unknown> | undefined)?.status;
      if (status) lines.push(`*status: ${String(status)}*`);
      lines.push("```json");
      lines.push(
        stringifyValue(
          record.input ?? (record.state as Record<string, unknown> | undefined)?.input,
        ) || "{}",
      );
      lines.push("```");
      const output =
        record.output ??
        (record.state as Record<string, unknown> | undefined)?.output ??
        record.content;
      if (output !== undefined && output !== null) {
        lines.push("");
        lines.push("Output:");
        lines.push("```");
        lines.push(stringifyValue(output).trim());
        lines.push("```");
      }
      lines.push("");
      return;
    }
    if (type === "patch") {
      const hash = String(record.hash ?? "").slice(0, 7);
      lines.push(`${hashes} Patch \`${hash || "unknown"}\``);
      const files = Array.isArray(record.files) ? record.files : [];
      for (const file of files) lines.push(`- ${String(file)}`);
      lines.push("");
      return;
    }
    if (type === "file" || type === "attachment") {
      const filename = String(record.filename ?? record.attachment ?? "attachment");
      lines.push(`${hashes} File: ${filename}`);
      lines.push("");
      return;
    }
    if (type === "compaction") {
      lines.push("── context compacted ──");
      const summary = record.summary ?? record.text;
      if (summary) {
        lines.push("");
        lines.push(stringifyValue(summary).trim());
      }
      lines.push("");
      return;
    }
    if (type === "step-start" || type === "step" || type === "snapshot") return;
    const text = record.text ?? record.content ?? record.value;
    if (typeof text === "string" && text.trim()) {
      lines.push(text.trim());
      lines.push("");
    } else {
      lines.push("```json");
      lines.push(stringifyValue(record) || "{}");
      lines.push("```");
      lines.push("");
    }
  }

  private renderSubagentsMarkdown(
    subagents: SubagentExport[],
    lines: string[],
    level: number,
  ): void {
    const hashes = "#".repeat(Math.min(6, level));
    for (const subagent of subagents) {
      lines.push(`${hashes} Subagent: ${subagent.session.title ?? subagent.session.id}`);
      lines.push("");
      lines.push(`- **Session ID:** \`${subagent.session.id}\``);
      if (subagent.session.parentId) lines.push(`- **Parent:** \`${subagent.session.parentId}\``);
      lines.push("");
      this.renderMessagesMarkdown(subagent.messages, lines, Math.min(6, level + 1));
      if (subagent.subagents.length) {
        this.renderSubagentsMarkdown(subagent.subagents, lines, Math.min(6, level + 1));
      }
    }
  }

  renderHtml(doc: ExportDocument): string {
    const escape = (value: unknown) =>
      String(value ?? "")
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;");
    const title = doc.session.title ?? doc.session.id;
    const meta = [
      `ID: ${doc.session.id}`,
      `Vendor: ${doc.vendor}`,
      doc.session.directory ? `Directory: ${doc.session.directory}` : "",
      doc.session.updatedAt ? `Updated: ${new Date(doc.session.updatedAt).toISOString()}` : "",
    ]
      .filter(Boolean)
      .map(escape)
      .join(" · ");

    const renderPart = (part: Part): string => {
      const record = part as Record<string, unknown>;
      const type = String(record.type ?? "text");
      if (type === "text" || type === "reasoning") {
        const label = type === "reasoning" ? "<h4>Reasoning</h4>" : "";
        return `${label}<div class="part"><pre>${escape(stringifyValue(record.text).trim())}</pre></div>`;
      }
      if (type === "tool") {
        const name = String(record.name ?? record.tool ?? "unknown");
        const state = (
          record.state && typeof record.state === "object" ? record.state : {}
        ) as Record<string, unknown>;
        const input = record.input ?? state.input;
        const output = record.output ?? state.output ?? record.content;
        return `<div class="part"><details><summary>Tool: ${escape(name)}</summary><pre>${escape(stringifyValue(input) || "{}")}</pre>${
          output !== undefined && output !== null
            ? `<pre>${escape(stringifyValue(output))}</pre>`
            : ""
        }</details></div>`;
      }
      if (type === "patch") {
        const files = Array.isArray(record.files)
          ? record.files.map((f) => escape(f)).join(", ")
          : "";
        return `<div class="part"><h4>Patch <code>${escape(String(record.hash ?? "").slice(0, 7))}</code></h4>${files ? `<div>${files}</div>` : ""}</div>`;
      }
      if (type === "file" || type === "attachment") {
        return `<div class="part"><h4>File: ${escape(record.filename ?? "attachment")}</h4></div>`;
      }
      if (type === "compaction") {
        return `<div class="part"><hr/><em>context compacted</em>${record.summary ? `<pre>${escape(record.summary)}</pre>` : ""}</div>`;
      }
      if (type === "step-start" || type === "step" || type === "snapshot") return "";
      const text = record.text ?? record.content ?? record.value;
      if (typeof text === "string" && text.trim()) {
        return `<div class="part"><pre>${escape(text)}</pre></div>`;
      }
      return `<div class="part"><pre>${escape(stringifyValue(record))}</pre></div>`;
    };

    const renderMessage = (message: Message): string => {
      const role = String(message.role ?? "unknown");
      const parts = message.parts.map(renderPart).join("\n");
      const model = message.modelId
        ? `<div class="meta">model: ${escape(message.modelId)}</div>`
        : "";
      return `<article class="message role-${escape(role)}"><h2>${escape(role)}</h2>${model}${parts}</article>`;
    };

    const renderSubagent = (subagent: SubagentExport): string => {
      const subMessages = subagent.messages.map(renderMessage).join("\n");
      const nested = subagent.subagents.map(renderSubagent).join("\n");
      return `<section class="subagent"><h2>Subagent: ${escape(subagent.session.title ?? subagent.session.id)}</h2>${subMessages}${nested}</section>`;
    };

    const body = doc.messages.map(renderMessage).join("\n");
    const subagents = doc.subagents.map(renderSubagent).join("\n");
    const attachments = doc.attachments.length
      ? `<section class="attachments"><h2>Attachments</h2>${doc.attachments
          .map(
            (attachment) =>
              `<div class="part"><h4>${escape(attachment.filename ?? attachment.partId)}${attachment.mime ? ` <span class="meta">(${escape(attachment.mime)})</span>` : ""}</h4>${
                attachment.mime?.startsWith("image/") && attachment.dataUri
                  ? `<img src="${escape(attachment.dataUri)}" alt="${escape(attachment.filename ?? attachment.partId)}" style="max-width:100%;border-radius:8px"/>`
                  : attachment.dataUri
                    ? `<a href="${escape(attachment.dataUri)}" download="${escape(attachment.filename ?? "attachment")}">Download attachment</a>`
                    : ""
              }</div>`,
          )
          .join("\n")}</section>`
      : "";
    const branches = doc.branches.length
      ? `<section class="branches"><h2>Branches</h2>${doc.branches
          .map(
            (branch) =>
              `<section class="branch"><h3>Branch ${escape(branch.id)} (${branch.eventCount} events)</h3>${branch.messages
                .map(renderMessage)
                .join("\n")}</section>`,
          )
          .join("\n")}</section>`
      : "";

    return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1"/>
<title>${escape(title)}</title><style>
body { font-family: system-ui, -apple-system, sans-serif; margin: 0 auto; max-width: 920px; padding: 32px 20px; color: #1c1b18; background: #fbfaf7; line-height: 1.55; }
h1 { font-size: 1.6rem; margin: 0 0 4px; } h2 { font-size: 1.1rem; margin: 28px 0 8px; padding-top: 12px; border-top: 1px solid #e8e6df; }
.meta { color: #6f6d66; font-size: 0.85rem; margin: 0 0 8px; } .part { margin: 10px 0; }
pre { background: #f5f4f0; border: 1px solid #e8e6df; border-radius: 8px; padding: 12px; overflow-x: auto; font-size: 0.85rem; white-space: pre-wrap; word-break: break-word; }
details { border: 1px solid #e8e6df; border-radius: 8px; padding: 8px 12px; } summary { cursor: pointer; font-weight: 600; }
code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
</style></head>
<body>
<h1>${escape(title)}</h1>
<p class="meta">${meta}</p>
${body}
${subagents}
${branches}
${attachments}
</body></html>
`;
  }
}

export function createExporter(store: SessionStore): CanonicalExporter {
  return new CanonicalExporter(store);
}

export function decodeDataUri(dataUri: string) {
  return dataUriToImage(dataUri);
}
