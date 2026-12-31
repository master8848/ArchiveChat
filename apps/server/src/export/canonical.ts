import { encodeJsonl } from "../codecs/json";
import { toolCallNormalizationCodec } from "../codecs/tool-call";
import type { DecodedSessionEntry, Exporter, ExportOptions } from "../core/ports";
import { ContainerRegistry, StoreError } from "../core/registry";
import type {
  ArchivePackEntry,
  CanonicalEvent,
  CanonicalMessage,
  CanonicalPart,
  CanonicalProject,
  CanonicalSession,
  ExportAttachment,
  ExportDocument,
  JsonObject,
  ManifestAssetIndex,
  ManifestProjectIndex,
  ManifestSessionIndex,
  MbsksaccManifest,
  MbsksaccProfile,
  Message,
  Part,
  Project,
  Session,
  SessionEvent,
  SessionStore,
  SubagentExport,
} from "../core/types";
import {
  dataUriToImage,
  extFromMime,
  extractPartImageDataUri,
  sha256Hex,
  slugify,
  stringifyValue,
  toIsoUtc,
} from "../core/util";
import { buildManifest, MBSKSACC_EXT } from "./manifest";
import { TarXzContainerCodec } from "./tar-xz-codec";
import { ZipContainerCodec } from "./zip-codec";

const utf8Encoder = new TextEncoder();

function createDefaultContainers(): ContainerRegistry {
  const registry = new ContainerRegistry();
  registry.register(new ZipContainerCodec());
  registry.register(new TarXzContainerCodec());
  return registry;
}

function imageToDataUri(data: Uint8Array, mime: string): string {
  return `data:${mime};base64,${Buffer.from(data).toString("base64")}`;
}

function parseAnyDataUri(dataUri: string): { data: Uint8Array; mime: string } | null {
  const match = dataUri.match(/^data:([^;]+);base64,([\s\S]+)$/);
  if (!match) return null;
  const mime = match[1].trim().toLowerCase();
  const base64Payload = match[2].replace(/\s+/g, "");
  try {
    const data = Buffer.from(base64Payload, "base64");
    if (!data.length) return null;
    return { data: new Uint8Array(data), mime };
  } catch {
    return null;
  }
}

function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function sanitizeSessionStem(sessionId: string, used: Set<string>): string {
  const base = sessionId.replace(/[^A-Za-z0-9._-]/g, "_").replace(/^\.+/, "").slice(0, 80) || "ses";
  if (!used.has(base)) {
    used.add(base);
    return base;
  }
  const suffix = sha256Hex(sessionId).slice(0, 8);
  let candidate = `${base.slice(0, 71)}_${suffix}`;
  let counter = 1;
  while (used.has(candidate)) {
    candidate = `${base.slice(0, 68)}_${suffix}_${counter}`;
    counter += 1;
  }
  used.add(candidate);
  return candidate;
}

type AssetCollector = {
  entries: Map<string, { data: Uint8Array; index: ManifestAssetIndex }>;
  register(data: Uint8Array, mime: string, name: string | null): ManifestAssetIndex;
};

function createAssetCollector(): AssetCollector {
  const entries = new Map<string, { data: Uint8Array; index: ManifestAssetIndex }>();
  return {
    entries,
    register(data: Uint8Array, mime: string, name: string | null): ManifestAssetIndex {
      const normalizedMime = (mime || "application/octet-stream").split(";")[0].trim().toLowerCase();
      const sha256 = sha256Hex(data);
      const existing = entries.get(sha256);
      if (existing) {
        if (!existing.index.name && name) existing.index.name = name;
        return existing.index;
      }
      const ext = extFromMime(normalizedMime, name);
      const path = `assets/${sha256}.${ext}`;
      const index: ManifestAssetIndex = {
        sha256,
        path,
        mime: normalizedMime,
        size: data.byteLength,
        name: name ?? null,
      };
      entries.set(sha256, { data, index });
      return index;
    },
  };
}

function toCanonicalProject(project: Project, lossless: boolean): CanonicalProject {
  const vendorMeta: JsonObject = { ...(project.vendorMeta ?? {}) };
  if (lossless && project.raw) vendorMeta.raw = project.raw;
  const out: CanonicalProject = {
    id: project.id,
    name: project.name,
    worktree: project.worktree,
    iconColor: project.iconColor ?? null,
    createdAt: toIsoUtc(project.createdAt),
    updatedAt: toIsoUtc(project.updatedAt),
  };
  if (project.logicalId) out.logicalId = project.logicalId;
  if (project.provenance && Object.keys(project.provenance).length > 0) {
    out.provenance = project.provenance;
  }
  if (Object.keys(vendorMeta).length > 0) out.vendorMeta = vendorMeta;
  return out;
}

function toCanonicalSession(session: Session, vendor: string, lossless: boolean): CanonicalSession {
  const vendorMeta: JsonObject = { ...(session.vendorMeta ?? {}) };
  if (lossless && session.raw) vendorMeta.raw = session.raw;
  const out: CanonicalSession = {
    type: "session",
    id: session.id,
    projectId: session.projectId ?? null,
    parentId: session.parentId ?? null,
    parentCallId: session.parentCallId ?? null,
    relation: session.relation ?? null,
    title: session.title ?? null,
    summary: session.summary ?? null,
    directory: session.directory ?? null,
    createdAt: toIsoUtc(session.createdAt),
    updatedAt: toIsoUtc(session.updatedAt),
    status: session.status ?? null,
    vendor: session.vendor ?? vendor,
  };
  if (session.sourcePath) out.sourcePath = session.sourcePath;
  if (session.logicalId) out.logicalId = session.logicalId;
  if (session.lifecycle) out.lifecycle = session.lifecycle;
  if (session.hidden) out.hidden = true;
  if (session.trashed) out.trashed = true;
  if (session.starred) out.starred = true;
  if (session.pinned) out.pinned = true;
  if (session.tags && session.tags.length > 0) out.tags = [...session.tags];
  if (session.provenance && Object.keys(session.provenance).length > 0) {
    out.provenance = session.provenance;
  }
  if (Object.keys(vendorMeta).length > 0) out.vendorMeta = vendorMeta;
  return out;
}

function toCanonicalEvent(event: SessionEvent): CanonicalEvent {
  const out: CanonicalEvent = {
    type: "event",
    id: event.id,
    sessionId: event.sessionId,
    ordinal: event.ordinal,
    kind: event.kind,
    createdAt: toIsoUtc(event.createdAt),
    data: event.data,
  };
  if (event.vendorMeta && Object.keys(event.vendorMeta).length > 0) {
    out.vendorMeta = event.vendorMeta;
  }
  return out;
}

async function resolvePartAsset(
  store: SessionStore,
  part: Part,
  assets: AssetCollector,
): Promise<ManifestAssetIndex | null> {
  const record = part as JsonObject;
  const directUri = extractPartImageDataUri(record);
  const name =
    (typeof record.filename === "string" && record.filename) ||
    (typeof record.name === "string" && record.name) ||
    null;
  if (directUri) {
    const decoded = parseAnyDataUri(directUri);
    if (decoded) return assets.register(decoded.data, decoded.mime, name);
  }
  const shouldFetch =
    (part.hasImage === true || part.hasAttachments === true) &&
    store.capabilities.images &&
    Boolean(store.getPartImage);
  if (shouldFetch && store.getPartImage) {
    const fetched = await store.getPartImage(part.id);
    if (fetched) return assets.register(fetched.data, fetched.mime, name);
  }
  if (typeof record.sha256 === "string" && /^[a-f0-9]{64}$/i.test(record.sha256) && store.getAsset) {
    const stored = await store.getAsset(record.sha256);
    if (stored?.data) return assets.register(stored.data, stored.mime, stored.name ?? name);
  }
  return null;
}

function stripBase64Fields(value: unknown): unknown {
  if (typeof value === "string") {
    return value.startsWith("data:") && value.includes(";base64,") ? "[asset-extracted]" : value;
  }
  if (Array.isArray(value)) return value.map(stripBase64Fields);
  if (value && typeof value === "object") {
    const out: JsonObject = {};
    for (const [k, v] of Object.entries(value as JsonObject)) {
      out[k] = stripBase64Fields(v);
    }
    return out;
  }
  return value;
}

async function toCanonicalPart(
  store: SessionStore,
  part: Part,
  assets: AssetCollector,
  lossless: boolean,
): Promise<CanonicalPart> {
  const record = part as JsonObject;
  const type = String(record.type ?? "unknown");
  const vendorMeta: JsonObject = {};
  if (lossless && record.raw && typeof record.raw === "object") {
    vendorMeta.raw = stripBase64Fields(record.raw);
  }

  if (type === "text" || type === "reasoning") {
    const out: CanonicalPart = {
      type,
      id: part.id,
      text: typeof record.text === "string" ? record.text : "",
    };
    if (Object.keys(vendorMeta).length > 0) out.vendorMeta = vendorMeta;
    return out;
  }

  if (type === "tool") {
    const normalized = toolCallNormalizationCodec.decode(record);
    const out: CanonicalPart = {
      type: "tool",
      id: part.id,
      callId: normalized.callId,
      name: normalized.name,
      status: normalized.status,
      ...(normalized.input !== undefined ? { input: stripBase64Fields(normalized.input) } : {}),
      ...(normalized.output !== undefined ? { output: stripBase64Fields(normalized.output) } : {}),
      ...(normalized.content !== undefined
        ? { content: stripBase64Fields(normalized.content) }
        : {}),
      ...(normalized.error !== undefined ? { error: stripBase64Fields(normalized.error) } : {}),
    };
    const extracted = await resolvePartAsset(store, part, assets);
    if (extracted) {
      out.vendorMeta = { ...vendorMeta, assetRef: extracted.path, sha256: extracted.sha256 };
    } else if (Object.keys(vendorMeta).length > 0) {
      out.vendorMeta = vendorMeta;
    }
    return out;
  }

  if (type === "file" || type === "attachment") {
    const extracted = await resolvePartAsset(store, part, assets);
    const name =
      extracted?.name ??
      (typeof record.filename === "string" && record.filename) ??
      (typeof record.name === "string" && record.name) ??
      null;
    const out: CanonicalPart = {
      type,
      id: part.id,
      assetId: extracted?.sha256 ?? (typeof record.assetId === "string" ? record.assetId : null),
      name: name || null,
      mime:
        extracted?.mime ??
        (typeof record.mime === "string" ? record.mime : null) ??
        (typeof record.mimeType === "string" ? record.mimeType : null),
      size: extracted?.size ?? (typeof record.size === "number" ? record.size : null),
      sha256: extracted?.sha256 ?? (typeof record.sha256 === "string" ? record.sha256 : null),
      path: extracted?.path ?? (typeof record.path === "string" ? record.path : null),
    };
    if (Object.keys(vendorMeta).length > 0) out.vendorMeta = vendorMeta;
    return out;
  }

  if (
    type === "patch" ||
    type === "step" ||
    type === "snapshot" ||
    type === "control" ||
    type === "compaction" ||
    type === "agent" ||
    type === "retry"
  ) {
    const out: CanonicalPart = {
      type,
      id: part.id,
      ...(typeof record.text === "string" ? { text: record.text } : {}),
      ...(typeof record.summary === "string" ? { summary: record.summary } : {}),
      ...(typeof record.hash === "string" ? { hash: record.hash } : {}),
      ...(Array.isArray(record.files) ? { files: record.files.map(String) } : {}),
    };
    if (Object.keys(vendorMeta).length > 0) out.vendorMeta = vendorMeta;
    return out;
  }

  const sanitized = stripBase64Fields(record) as JsonObject;
  return { ...sanitized, type, id: part.id };
}

async function toCanonicalMessage(
  store: SessionStore,
  message: Message,
  assets: AssetCollector,
  lossless: boolean,
): Promise<CanonicalMessage> {
  const parts: CanonicalPart[] = [];
  for (const part of message.parts) {
    parts.push(await toCanonicalPart(store, part, assets, lossless));
  }
  const vendorMeta: JsonObject = { ...(message.vendorMeta ?? {}) };
  if (lossless && message.raw) vendorMeta.raw = stripBase64Fields(message.raw);
  const out: CanonicalMessage = {
    type: "message",
    id: message.id,
    sessionId: message.sessionId,
    parentId: message.parentId ?? null,
    ordinal: message.ordinal,
    role: message.role ?? null,
    kind: message.kind,
    modelId: message.modelId ?? null,
    providerId: message.providerId ?? null,
    agent: message.agent ?? null,
    usage: message.usage ?? null,
    createdAt: toIsoUtc(message.createdAt),
    updatedAt: toIsoUtc(message.updatedAt),
    parts,
  };
  if (Object.keys(vendorMeta).length > 0) out.vendorMeta = vendorMeta;
  return out;
}

type CollectedSession = {
  store: SessionStore;
  session: Session;
};

async function collectSessionTree(
  store: SessionStore,
  sessionId: string,
  includeSubagents: boolean,
  seen: Set<string>,
  out: CollectedSession[],
): Promise<void> {
  const key = `${store.id}::${sessionId}`;
  if (seen.has(key)) return;
  const session = await store.getSession(sessionId);
  if (!session) return;
  seen.add(key);
  out.push({ store, session });
  if (!includeSubagents || !store.capabilities.subagents) return;
  const children = await store.listSubagents(sessionId);
  for (const child of children) {
    await collectSessionTree(store, child.id, true, seen, out);
  }
}

async function resolveProjectFromStore(store: SessionStore, session: Session): Promise<Project | null> {
  if (!session.projectId) return null;
  if (store.getProject) {
    const direct = await store.getProject(session.projectId);
    if (direct) return direct;
  }
  const projects = await store.listProjects();
  return projects.find((p) => p.id === session.projectId) ?? null;
}

function collectAttachmentsFromParts(
  parts: Part[],
): Array<{ part: Part; dataUri: string }> {
  const found: Array<{ part: Part; dataUri: string }> = [];
  for (const part of parts) {
    const hasImageFlag = part.hasImage === true || part.hasAttachments === true;
    const direct = extractPartImageDataUri(part as JsonObject);
    if (direct) found.push({ part, dataUri: direct });
    else if (hasImageFlag) found.push({ part, dataUri: "" });
  }
  return found;
}

function renderPartMarkdown(part: Part, lines: string[], level: number): void {
  const hashes = "#".repeat(Math.min(6, level));
  const type = String(part.type ?? "text");
  const record = part as JsonObject;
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
    const state = record.state as JsonObject | undefined;
    const status = record.status ?? state?.status;
    if (status) lines.push(`*status: ${String(status)}*`);
    lines.push("```json");
    lines.push(stringifyValue(record.input ?? state?.input) || "{}");
    lines.push("```");
    const output = record.output ?? state?.output ?? record.content;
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
    lines.push(`${hashes} Patch \`${String(record.hash ?? "").slice(0, 7) || "unknown"}\``);
    const files = Array.isArray(record.files) ? record.files : [];
    for (const file of files) lines.push(`- ${String(file)}`);
    lines.push("");
    return;
  }
  if (type === "file" || type === "attachment") {
    lines.push(`${hashes} File: ${String(record.filename ?? record.name ?? "attachment")}`);
    lines.push("");
    return;
  }
  if (type === "compaction") {
    lines.push("── context compacted ──");
    const summary = record.summary ?? record.text;
    if (summary) lines.push("", stringifyValue(summary).trim());
    lines.push("");
    return;
  }
  if (type === "step-start" || type === "step" || type === "snapshot") return;
  const text = record.text ?? record.content ?? record.value;
  if (typeof text === "string" && text.trim()) {
    lines.push(text.trim(), "");
  } else {
    lines.push("```json", stringifyValue(record) || "{}", "```", "");
  }
}

function renderMessagesMarkdown(messages: Message[], lines: string[], level: number): void {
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
    for (const part of message.parts) renderPartMarkdown(part, lines, Math.min(6, level + 1));
    const omitted = omittedSummaryFor(message);
    if (omitted) lines.push(`_${omitted}_`, "");
  }
}

function omittedSummaryFor(message: Message): string | null {
  const meta = message.vendorMeta;
  const raw = meta?.cleanupOmitted;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const record = raw as JsonObject;
  const thinking = typeof record.reasoning === "number" ? record.reasoning : 0;
  const toolCalls = typeof record.toolCalls === "number" ? record.toolCalls : 0;
  const pieces: string[] = [];
  if (thinking > 0) pieces.push(`${thinking} thinking`);
  if (toolCalls > 0) pieces.push(`${toolCalls} tool call${toolCalls === 1 ? "" : "s"}`);
  return pieces.length > 0 ? `${pieces.join(" · ")} omitted` : null;
}

function renderSubagentsMarkdown(subagents: SubagentExport[], lines: string[], level: number): void {
  const hashes = "#".repeat(Math.min(6, level));
  for (const subagent of subagents) {
    lines.push(`${hashes} Subagent: ${subagent.session.title ?? subagent.session.id}`, "");
    lines.push(`- **Session ID:** \`${subagent.session.id}\``);
    if (subagent.session.parentId) lines.push(`- **Parent:** \`${subagent.session.parentId}\``);
    lines.push("");
    renderMessagesMarkdown(subagent.messages, lines, Math.min(6, level + 1));
    if (subagent.subagents.length) {
      renderSubagentsMarkdown(subagent.subagents, lines, Math.min(6, level + 1));
    }
  }
}

function renderPartHtml(part: Part): string {
  const record = part as JsonObject;
  const type = String(record.type ?? "text");
  if (type === "text" || type === "reasoning") {
    const label = type === "reasoning" ? "<h4>Reasoning</h4>" : "";
    return `${label}<div class="part"><pre>${escapeHtml(stringifyValue(record.text).trim())}</pre></div>`;
  }
  if (type === "tool") {
    const name = String(record.name ?? record.tool ?? "unknown");
    const state =
      record.state && typeof record.state === "object" ? (record.state as JsonObject) : {};
    const input = record.input ?? state.input;
    const output = record.output ?? state.output ?? record.content;
    const outHtml =
      output !== undefined && output !== null
        ? `<pre>${escapeHtml(stringifyValue(output))}</pre>`
        : "";
    return `<div class="part"><details><summary>Tool: ${escapeHtml(name)}</summary><pre>${escapeHtml(stringifyValue(input) || "{}")}</pre>${outHtml}</details></div>`;
  }
  if (type === "patch") {
    const files = Array.isArray(record.files)
      ? record.files.map((f) => escapeHtml(f)).join(", ")
      : "";
    return `<div class="part"><h4>Patch <code>${escapeHtml(String(record.hash ?? "").slice(0, 7))}</code></h4>${files ? `<div>${files}</div>` : ""}</div>`;
  }
  if (type === "file" || type === "attachment") {
    return `<div class="part"><h4>File: ${escapeHtml(record.filename ?? record.name ?? "attachment")}</h4></div>`;
  }
  if (type === "compaction") {
    const sum = record.summary ? `<pre>${escapeHtml(record.summary)}</pre>` : "";
    return `<div class="part"><hr/><em>context compacted</em>${sum}</div>`;
  }
  if (type === "step-start" || type === "step" || type === "snapshot") return "";
  const text = record.text ?? record.content ?? record.value;
  if (typeof text === "string" && text.trim()) {
    return `<div class="part"><pre>${escapeHtml(text)}</pre></div>`;
  }
  return `<div class="part"><pre>${escapeHtml(stringifyValue(record))}</pre></div>`;
}

function renderMessageHtml(message: Message): string {
  const role = String(message.role ?? "unknown");
  const parts = message.parts.map(renderPartHtml).join("\n");
  const model = message.modelId ? `<div class="meta">model: ${escapeHtml(message.modelId)}</div>` : "";
  const omitted = omittedSummaryFor(message);
  const omittedHtml = omitted ? `<div class="meta omitted">${escapeHtml(omitted)}</div>` : "";
  return `<article class="message role-${escapeHtml(role)}"><h2>${escapeHtml(role)}</h2>${model}${parts}${omittedHtml}</article>`;
}

function renderSubagentHtml(subagent: SubagentExport): string {
  const subMessages = subagent.messages.map(renderMessageHtml).join("\n");
  const nested = subagent.subagents.map(renderSubagentHtml).join("\n");
  return `<section class="subagent"><h2>Subagent: ${escapeHtml(subagent.session.title ?? subagent.session.id)}</h2>${subMessages}${nested}</section>`;
}

async function listAllSessionsFromStore(store: SessionStore): Promise<Session[]> {
  if (store.listSessions) return await store.listSessions();
  const collected: Session[] = [];
  const projects = await store.listProjects();
  for (const project of projects) {
    let page = 1;
    while (true) {
      const res = await store.listProjectSessions(project.id, {
        page,
        limit: 200,
        offset: (page - 1) * 200,
      });
      collected.push(...res.sessions);
      if (collected.length >= res.total || res.sessions.length === 0) break;
      page += 1;
    }
  }
  return collected;
}

export class MbsksaccExporter implements Exporter {
  private readonly defaultStore?: SessionStore;
  private readonly containers: ContainerRegistry;

  constructor(storeOrContainers?: SessionStore | ContainerRegistry, containers?: ContainerRegistry) {
    if (storeOrContainers instanceof ContainerRegistry) {
      this.containers = storeOrContainers;
    } else {
      this.defaultStore = storeOrContainers;
      this.containers = containers ?? createDefaultContainers();
    }
  }

  private resolveStore(store?: SessionStore): SessionStore {
    const resolved = store ?? this.defaultStore;
    if (!resolved) throw new StoreError("No SessionStore provided to exporter", 400);
    return resolved;
  }

  async buildDocument(sessionId: string): Promise<ExportDocument | null>;
  async buildDocument(store: SessionStore, sessionId: string): Promise<ExportDocument | null>;
  async buildDocument(
    storeOrSessionId: SessionStore | string,
    maybeSessionId?: string,
  ): Promise<ExportDocument | null> {
    const store =
      typeof storeOrSessionId === "string"
        ? this.resolveStore(undefined)
        : this.resolveStore(storeOrSessionId);
    const sessionId = typeof storeOrSessionId === "string" ? storeOrSessionId : maybeSessionId!;
    const session = await store.getSession(sessionId);
    if (!session) return null;

    const project = await resolveProjectFromStore(store, session);
    const messages = await store.getTranscript(session.id);
    const attachments = new Map<string, ExportAttachment>();
    await this.collectAttachments(store, session.id, messages, attachments);
    const subagents = await this.buildSubagents(store, session.id, new Set([session.id]), attachments);
    return {
      schemaVersion: 1,
      vendor: store.id,
      source: store.source,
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

  private async buildSubagents(
    store: SessionStore,
    sessionId: string,
    seen: Set<string>,
    attachments: Map<string, ExportAttachment>,
  ): Promise<SubagentExport[]> {
    if (!store.capabilities.subagents) return [];
    const children = await store.listSubagents(sessionId);
    const result: SubagentExport[] = [];
    for (const child of children) {
      if (seen.has(child.id)) continue;
      seen.add(child.id);
      const messages = await store.getTranscript(child.id);
      await this.collectAttachments(store, child.id, messages, attachments);
      const nested = await this.buildSubagents(store, child.id, seen, attachments);
      result.push({ session: child, messages, subagents: nested });
    }
    return result;
  }

  private async collectAttachments(
    store: SessionStore,
    sessionId: string,
    messages: Message[],
    target: Map<string, ExportAttachment>,
  ): Promise<void> {
    for (const message of messages) {
      const candidates = collectAttachmentsFromParts(message.parts);
      for (const { part, dataUri: direct } of candidates) {
        const key = `${sessionId}:${message.id}:${part.id}`;
        if (target.has(key)) continue;
        let dataUri = direct;
        if (!dataUri && store.capabilities.images && store.getPartImage) {
          const image = await store.getPartImage(part.id);
          if (image) dataUri = imageToDataUri(image.data, image.mime);
        }
        if (!dataUri) continue;
        const decoded = parseAnyDataUri(dataUri);
        const record = part as JsonObject;
        target.set(key, {
          id: `${message.id}:${part.id}`,
          sessionId,
          messageId: message.id,
          partId: part.id,
          type: part.type,
          filename:
            (typeof record.filename === "string" && record.filename) ||
            (typeof record.name === "string" && record.name) ||
            null,
          mime:
            (typeof record.mime === "string" && record.mime) ||
            (typeof record.mimeType === "string" && record.mimeType) ||
            decoded?.mime ||
            null,
          size: decoded?.data.byteLength,
          dataUri,
        });
      }
    }
  }

  private async packCollected(
    collected: CollectedSession[],
    scope: "session" | "library",
    profile: MbsksaccProfile,
    lossless: boolean,
    sourceKind: string,
    filenameStem: string,
  ): Promise<{ bytes: Uint8Array; manifest: MbsksaccManifest; filename: string }> {
    const codec = this.containers.findByProfile(profile);
    if (!codec) {
      throw new StoreError(`No container codec registered for profile "${profile}"`, 500);
    }
    const assets = createAssetCollector();
    const projectMap = new Map<string, CanonicalProject>();
    const projectSessionCounts = new Map<string, number>();
    const sessionIndices: ManifestSessionIndex[] = [];
    const vendors = new Set<string>();
    const packEntries: ArchivePackEntry[] = [];
    const usedStems = new Set<string>();

    const sortedCollected = [...collected].sort((a, b) =>
      a.session.id < b.session.id ? -1 : a.session.id > b.session.id ? 1 : 0,
    );

    for (const item of sortedCollected) {
      const { store, session } = item;
      const vendor = session.vendor ?? store.id;
      vendors.add(vendor);

      if (session.projectId && !projectMap.has(session.projectId)) {
        const proj = await resolveProjectFromStore(store, session);
        if (proj) projectMap.set(proj.id, toCanonicalProject(proj, lossless));
      }
      if (session.projectId) {
        projectSessionCounts.set(
          session.projectId,
          (projectSessionCounts.get(session.projectId) ?? 0) + 1,
        );
      }

      const rawEvents = store.listEvents ? await store.listEvents(session.id) : [];
      const sortedEvents = [...rawEvents].sort((a, b) => a.ordinal - b.ordinal);
      const rawMessages = await store.getTranscript(session.id);
      const sortedMessages = [...rawMessages].sort((a, b) => a.ordinal - b.ordinal);

      const canonicalSession = toCanonicalSession(session, vendor, lossless);
      const canonicalEvents = sortedEvents.map(toCanonicalEvent);
      const canonicalMessages: CanonicalMessage[] = [];
      for (const msg of sortedMessages) {
        canonicalMessages.push(await toCanonicalMessage(store, msg, assets, lossless));
      }

      const stem = sanitizeSessionStem(session.id, usedStems);
      const entryPath = `sessions/${stem}.jsonl`;
      packEntries.push({
        path: entryPath,
        data: encodeJsonl([canonicalSession, ...canonicalEvents, ...canonicalMessages]),
        compress: true,
      });

      sessionIndices.push({
        id: canonicalSession.id,
        projectId: canonicalSession.projectId,
        parentId: canonicalSession.parentId,
        title: canonicalSession.title,
        vendor: canonicalSession.vendor,
        path: entryPath,
        messageCount: canonicalMessages.length,
        eventCount: canonicalEvents.length,
        createdAt: canonicalSession.createdAt,
        updatedAt: canonicalSession.updatedAt,
      });
    }

    const sortedProjects = Array.from(projectMap.values()).sort((a, b) =>
      a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
    );
    const projectIndices: ManifestProjectIndex[] = sortedProjects.map((p) => ({
      id: p.id,
      name: p.name,
      worktree: p.worktree,
      sessionCount: projectSessionCounts.get(p.id) ?? 0,
    }));

    packEntries.push({
      path: "projects.jsonl",
      data: encodeJsonl(sortedProjects),
      compress: true,
    });

    const assetIndices: ManifestAssetIndex[] = [];
    const sortedAssets = Array.from(assets.entries.values()).sort((a, b) =>
      a.index.sha256 < b.index.sha256 ? -1 : a.index.sha256 > b.index.sha256 ? 1 : 0,
    );
    for (const asset of sortedAssets) {
      assetIndices.push(asset.index);
      packEntries.push({ path: asset.index.path, data: asset.data, compress: false });
    }

    const manifest = buildManifest({
      profile,
      container: codec.container,
      scope,
      vendors: Array.from(vendors),
      sourceKind,
      projects: projectIndices,
      sessions: sessionIndices,
      assets: assetIndices,
    });
    packEntries.push({
      path: "manifest.json",
      data: utf8Encoder.encode(JSON.stringify(manifest, null, 2)),
      compress: true,
    });

    const bytes = await codec.pack(packEntries);
    return { bytes, manifest, filename: `${slugify(filenameStem)}${MBSKSACC_EXT}` };
  }

  async exportSession(
    store: SessionStore,
    sessionId: string,
    options?: ExportOptions,
  ): Promise<{ bytes: Uint8Array; manifest: MbsksaccManifest; filename: string }> {
    const targetStore = this.resolveStore(store);
    const profile = options?.profile ?? "readable";
    const includeSubagents = options?.includeSubagents !== false;
    const lossless = options?.lossless === true;
    const collected: CollectedSession[] = [];
    await collectSessionTree(targetStore, sessionId, includeSubagents, new Set(), collected);
    if (collected.length === 0) {
      throw new StoreError(`Session not found: ${sessionId}`, 404);
    }
    const rootTitle = collected[0].session.title ?? collected[0].session.id;
    return await this.packCollected(
      collected,
      "session",
      profile,
      lossless,
      targetStore.source.kind,
      rootTitle,
    );
  }

  async exportLibrary(
    stores: SessionStore[],
    options?: ExportOptions & { sessionIds?: string[]; projectIds?: string[] },
  ): Promise<{ bytes: Uint8Array; manifest: MbsksaccManifest; filename: string }> {
    const profile = options?.profile ?? "readable";
    const includeSubagents = options?.includeSubagents !== false;
    const lossless = options?.lossless === true;
    const sessionFilter = options?.sessionIds ? new Set(options.sessionIds) : null;
    const projectFilter = options?.projectIds ? new Set(options.projectIds) : null;
    const seen = new Set<string>();
    const collected: CollectedSession[] = [];

    for (const store of stores) {
      if (sessionFilter) {
        for (const id of sessionFilter) {
          await collectSessionTree(store, id, includeSubagents, seen, collected);
        }
        continue;
      }
      const sessions = await listAllSessionsFromStore(store);
      for (const session of sessions) {
        if (projectFilter && (!session.projectId || !projectFilter.has(session.projectId))) {
          continue;
        }
        await collectSessionTree(store, session.id, includeSubagents, seen, collected);
      }
    }

    return await this.packCollected(
      collected,
      "library",
      profile,
      lossless,
      "library",
      "library-export",
    );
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
    lines.push(`# ${session.title ?? "Untitled session"}`, "");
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
    renderMessagesMarkdown(doc.messages, lines, 2);
    if (doc.subagents.length) {
      lines.push("## Subagents", "");
      renderSubagentsMarkdown(doc.subagents, lines, 3);
    }
    if (doc.branches.length) {
      lines.push("## Branches", "");
      for (const branch of doc.branches) {
        lines.push(`### Branch \`${branch.id}\` (${branch.eventCount} events)`, "");
        renderMessagesMarkdown(branch.messages, lines, 3);
      }
    }
    if (doc.attachments.length) {
      lines.push("## Attachments", "");
      for (const att of doc.attachments) {
        lines.push(
          `- \`${att.partId}\` ${att.filename ?? att.type}${att.mime ? ` (${att.mime})` : ""}`,
        );
      }
      lines.push("");
    }
    return lines.join("\n");
  }

  renderHtml(doc: ExportDocument): string {
    const title = doc.session.title ?? doc.session.id;
    const meta = [
      `ID: ${doc.session.id}`,
      `Vendor: ${doc.vendor}`,
      doc.session.directory ? `Directory: ${doc.session.directory}` : "",
      doc.session.updatedAt ? `Updated: ${new Date(doc.session.updatedAt).toISOString()}` : "",
    ]
      .filter(Boolean)
      .map(escapeHtml)
      .join(" · ");
    const body = doc.messages.map(renderMessageHtml).join("\n");
    const subagents = doc.subagents.map(renderSubagentHtml).join("\n");
    const attachments = doc.attachments.length
      ? `<section class="attachments"><h2>Attachments</h2>${doc.attachments
          .map((att) => {
            const label = escapeHtml(att.filename ?? att.partId);
            const mime = att.mime ? ` <span class="meta">(${escapeHtml(att.mime)})</span>` : "";
            const preview =
              att.mime?.startsWith("image/") && att.dataUri
                ? `<img src="${escapeHtml(att.dataUri)}" alt="${label}" style="max-width:100%;border-radius:8px"/>`
                : att.dataUri
                  ? `<a href="${escapeHtml(att.dataUri)}" download="${escapeHtml(att.filename ?? "attachment")}">Download attachment</a>`
                  : "";
            return `<div class="part"><h4>${label}${mime}</h4>${preview}</div>`;
          })
          .join("\n")}</section>`
      : "";
    const branches = doc.branches.length
      ? `<section class="branches"><h2>Branches</h2>${doc.branches
          .map(
            (b) =>
              `<section class="branch"><h3>Branch ${escapeHtml(b.id)} (${b.eventCount} events)</h3>${b.messages.map(renderMessageHtml).join("\n")}</section>`,
          )
          .join("\n")}</section>`
      : "";
    return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1"/>
<title>${escapeHtml(title)}</title><style>
:root { --bg: #fbfaf7; --surface: #f5f4f0; --ink: #1c1b18; --muted: #6f6d66; --hair: #e8e6df; --accent: oklch(0.52 0.145 42); }
@media (prefers-color-scheme: dark) {
  :root { --bg: #141413; --surface: #1e1d1b; --ink: #f0eee8; --muted: #9b988f; --hair: #2e2d29; --accent: oklch(0.73 0.12 48); }
}
body { font-family: system-ui, -apple-system, sans-serif; margin: 0 auto; max-width: 920px; padding: 32px 20px; color: var(--ink); background: var(--bg); line-height: 1.55; }
h1 { font-size: 1.6rem; margin: 0 0 4px; } h2 { font-size: 1.1rem; margin: 28px 0 8px; padding-top: 12px; border-top: 1px solid var(--hair); }
a { color: var(--accent); } .meta { color: var(--muted); font-size: 0.85rem; margin: 0 0 8px; } .part { margin: 10px 0; }
pre { background: var(--surface); border: 1px solid var(--hair); border-radius: 8px; padding: 12px; overflow-x: auto; font-size: 0.85rem; white-space: pre-wrap; word-break: break-word; }
details { border: 1px solid var(--hair); border-radius: 8px; padding: 8px 12px; } summary { cursor: pointer; font-weight: 600; }
code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
</style></head>
<body>
<h1>${escapeHtml(title)}</h1>
<p class="meta">${meta}</p>
${body}
${subagents}
${branches}
${attachments}
</body></html>
`;
  }
}

export const CanonicalExporter = MbsksaccExporter;
export type CanonicalExporter = MbsksaccExporter;

export function createExporter(
  storeOrContainers?: SessionStore | ContainerRegistry,
  containers?: ContainerRegistry,
): MbsksaccExporter {
  return new MbsksaccExporter(storeOrContainers, containers);
}

export function decodeDataUri(dataUri: string) {
  return dataUriToImage(dataUri);
}

export type CanonicalSessionTreeOptions = {
  includeSubagents?: boolean;
  lossless?: boolean;
};

export type CanonicalSessionTreeAsset = {
  data: Uint8Array;
  mime: string;
  ext: string;
  name: string | null;
};

export type CanonicalSessionTree = {
  projects: CanonicalProject[];
  entries: DecodedSessionEntry[];
  assets: Map<string, CanonicalSessionTreeAsset>;
};

export async function collectCanonicalSessionTree(
  store: SessionStore,
  sessionId: string,
  options: CanonicalSessionTreeOptions = {},
): Promise<CanonicalSessionTree> {
  const includeSubagents = options.includeSubagents !== false;
  const lossless = options.lossless === true;
  const collected: CollectedSession[] = [];
  await collectSessionTree(store, sessionId, includeSubagents, new Set(), collected);
  if (collected.length === 0) {
    throw new StoreError(`Session not found: ${sessionId}`, 404);
  }

  const collector = createAssetCollector();
  const projectMap = new Map<string, CanonicalProject>();
  const entries: DecodedSessionEntry[] = [];

  for (const item of collected) {
    const { store: itemStore, session } = item;
    const vendor = session.vendor ?? itemStore.id;
    if (session.projectId && !projectMap.has(session.projectId)) {
      const project = await resolveProjectFromStore(itemStore, session);
      if (project) projectMap.set(project.id, toCanonicalProject(project, lossless));
    }
    const rawEvents = itemStore.listEvents ? await itemStore.listEvents(session.id) : [];
    const sortedEvents = [...rawEvents].sort((a, b) => a.ordinal - b.ordinal);
    const rawMessages = await itemStore.getTranscript(session.id);
    const sortedMessages = [...rawMessages].sort((a, b) => a.ordinal - b.ordinal);

    const canonicalMessages: CanonicalMessage[] = [];
    for (const message of sortedMessages) {
      canonicalMessages.push(await toCanonicalMessage(itemStore, message, collector, lossless));
    }

    entries.push({
      session: toCanonicalSession(session, vendor, lossless),
      events: sortedEvents.map(toCanonicalEvent),
      messages: canonicalMessages,
    });
  }

  const assets = new Map<string, CanonicalSessionTreeAsset>();
  for (const [sha256, asset] of collector.entries.entries()) {
    assets.set(sha256, {
      data: asset.data,
      mime: asset.index.mime,
      ext: extFromMime(asset.index.mime, asset.index.name),
      name: asset.index.name ?? null,
    });
  }

  const projects = Array.from(projectMap.values()).sort((a, b) =>
    a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
  );

  return { projects, entries, assets };
}
