import {
  closeSync,
  existsSync,
  openSync,
  readFileSync,
  readSync,
  readdirSync,
  statSync,
} from "node:fs";
import { join } from "node:path";

import { StoreError } from "../core/registry";
import type {
  AdapterDefinition,
  Capabilities,
  ImagePayload,
  JsonObject,
  Message,
  Part,
  Project,
  Session,
  SessionPage,
  SessionQuery,
  SessionStore,
  SourceDescriptor,
  ToolPart,
  Transcript,
} from "../core/types";
import { dataUriToImage, parseTimestamp, pathBasename } from "../core/util";

type JcodeBlock = JsonObject & {
  type?: string;
  text?: string;
  id?: string;
  name?: string;
  input?: unknown;
  tool_use_id?: string;
  content?: unknown;
  is_error?: boolean;
  data?: string;
  media_type?: string;
  tool_name?: string;
};

type JcodeMessage = JsonObject & {
  id?: string;
  role?: string;
  content?: JcodeBlock[] | string;
  display_role?: string | null;
  timestamp?: string;
  token_usage?: JsonObject;
};

type JcodeSessionData = JsonObject & {
  id?: string;
  parent_id?: string | null;
  title?: string | null;
  created_at?: string;
  updated_at?: string;
  messages?: JcodeMessage[];
  compaction?: JsonObject | null;
  working_dir?: string | null;
  model?: string | null;
  provider_key?: string | null;
  status?: string | null;
  last_active_at?: string | null;
  last_pid?: number | null;
  short_name?: string | null;
  saved?: boolean;
  is_debug?: boolean;
  is_canary?: boolean;
};

type JcodeJournal = {
  meta: JsonObject | null;
  appendMessages: JcodeMessage[];
};

type JcodeEntry = {
  id: string;
  projectId: string;
  parentId: string | null;
  filePath: string;
  journalPath: string;
  journalExists: boolean;
  mtimeMs: number;
  journalMtimeMs: number;
  session: Session;
  title: string;
  summary: string | null;
  directory: string | null;
  createdAt: number | null;
  updatedAt: number | null;
  model: string | null;
  providerKey: string | null;
  compaction: JsonObject | null;
};

function contentBlocks(content: JcodeMessage["content"]): JcodeBlock[] {
  if (Array.isArray(content)) {
    return content.filter(
      (block): block is JcodeBlock =>
        Boolean(block) && typeof block === "object" && !Array.isArray(block),
    );
  }
  if (typeof content === "string" && content) return [{ type: "text", text: content }];
  return [];
}

function sanitizeBlock(block: JcodeBlock): JsonObject {
  const copy: JsonObject = { ...block };
  if (copy.type === "image" && typeof copy.data === "string") {
    copy.data = "[base64-image]";
  }
  return copy;
}

function messageMeta(message: JcodeMessage): JsonObject {
  const copy: JsonObject = { ...message };
  delete copy.content;
  return copy;
}

function firstUserText(messages: JcodeMessage[]): string | null {
  let fallback: string | null = null;
  for (const message of messages) {
    if (String(message.role ?? "").toLowerCase() !== "user") continue;
    if (typeof message.display_role === "string" && message.display_role.length > 0) continue;
    const text = contentBlocks(message.content)
      .filter((block) => block.type === "text" && typeof block.text === "string")
      .map((block) => String(block.text))
      .join("\n")
      .trim();
    if (text) return text;
  }
  for (const message of messages) {
    if (String(message.role ?? "").toLowerCase() !== "user") continue;
    const text = contentBlocks(message.content)
      .filter((block) => block.type === "text" && typeof block.text === "string")
      .map((block) => String(block.text))
      .join("\n")
      .trim();
    if (text) {
      fallback = text;
      break;
    }
  }
  return fallback;
}

function firstLine(value: string, max = 90): string {
  const line = value.split(/\r?\n/).find((item) => item.trim()) ?? value;
  const trimmed = line.trim();
  return trimmed.length > max ? `${trimmed.slice(0, max - 1)}…` : trimmed;
}

function fileMtimeMs(path: string): number {
  try {
    return statSync(path).mtimeMs;
  } catch {
    return 0;
  }
}

function hasJcodeSessionFiles(dir: string): boolean {
  try {
    const entries = readdirSync(dir, { withFileTypes: true });
    return entries.some(
      (entry) =>
        entry.isFile() &&
        (/^session_.+\.json$/.test(entry.name) || entry.name.endsWith(".journal.jsonl")),
    );
  } catch {
    return false;
  }
}

export function resolveJcodeSessionsDir(path: string): string | null {
  const raw = String(path ?? "").trim();
  if (!raw) return null;
  let stats;
  try {
    stats = statSync(raw);
  } catch {
    return null;
  }
  if (!stats.isDirectory()) return null;
  if (hasJcodeSessionFiles(raw)) return raw;
  const nested = join(raw, "sessions");
  try {
    if (statSync(nested).isDirectory() && hasJcodeSessionFiles(nested)) return nested;
  } catch {
    /* ignore */
  }
  return null;
}

function readLastLine(path: string): string | null {
  if (!existsSync(path)) return null;
  let fd: number | null = null;
  try {
    const size = statSync(path).size;
    if (size <= 0) return null;
    fd = openSync(path, "r");
    let position = size;
    let data = Buffer.alloc(0);
    while (position > 0) {
      const readSize = Math.min(65536, position);
      position -= readSize;
      const chunk = Buffer.alloc(readSize);
      readSync(fd, chunk, 0, readSize, position);
      data = Buffer.concat([chunk, data]);
      const text = data.toString("utf8").replace(/\s+$/, "");
      if (!text) continue;
      const lastNewline = text.lastIndexOf("\n");
      if (lastNewline >= 0 || position === 0) {
        return (lastNewline >= 0 ? text.slice(lastNewline + 1) : text).trim();
      }
    }
    return null;
  } catch {
    return null;
  } finally {
    try {
      if (fd !== null) closeSync(fd);
    } catch {
      /* ignore */
    }
  }
}

function readJournalMeta(path: string): JsonObject | null {
  const line = readLastLine(path);
  if (!line) return null;
  try {
    const parsed = JSON.parse(line) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const record = parsed as JsonObject;
      const meta = record.meta;
      if (meta && typeof meta === "object" && !Array.isArray(meta)) return meta as JsonObject;
    }
  } catch {
    /* ignore malformed tail */
  }
  return null;
}

function readJournal(path: string): JcodeJournal {
  let text = "";
  try {
    if (existsSync(path)) text = readFileSync(path, "utf8");
  } catch {
    return { meta: null, appendMessages: [] };
  }
  let meta: JsonObject | null = null;
  const appendMessages: JcodeMessage[] = [];
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) continue;
      const record = parsed as JsonObject;
      if (record.meta && typeof record.meta === "object" && !Array.isArray(record.meta)) {
        meta = { ...(meta ?? {}), ...(record.meta as JsonObject) };
      }
      if (Array.isArray(record.append_messages)) {
        for (const message of record.append_messages) {
          if (message && typeof message === "object" && !Array.isArray(message)) {
            appendMessages.push(message as JcodeMessage);
          }
        }
      }
    } catch {
      /* ignore malformed journal line */
    }
  }
  return { meta, appendMessages };
}

function applyJournalMeta(data: JcodeSessionData, meta: JsonObject | null): JcodeSessionData {
  if (!meta) return data;
  const merged: JcodeSessionData = { ...data };
  for (const [key, value] of Object.entries(meta)) {
    if (value !== undefined) merged[key] = value;
  }
  return merged;
}

function mergeMessages(snapshot: JcodeMessage[], journal: JcodeMessage[]): JcodeMessage[] {
  const merged = [...snapshot];
  const seen = new Set<string>();
  for (const message of snapshot) {
    if (typeof message.id === "string" && message.id) seen.add(message.id);
  }
  for (const message of journal) {
    if (typeof message.id === "string" && message.id) {
      if (seen.has(message.id)) continue;
      seen.add(message.id);
    }
    merged.push(message);
  }
  return merged;
}

function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

const ACTIVE_SESSION_WINDOW_MS = 5 * 60 * 1000;

function sessionStatus(data: JcodeSessionData, updatedAt: number | null): string {
  const raw = String(data.status ?? "").toLowerCase();
  if (raw === "active") {
    const recent =
      updatedAt !== null && Date.now() - updatedAt <= ACTIVE_SESSION_WINDOW_MS;
    return isProcessAlive(Number(data.last_pid)) && recent ? "active" : "closed";
  }
  return raw || "closed";
}

function tokensFromUsage(usage: JsonObject | null | undefined): unknown {
  if (!usage || typeof usage !== "object") return null;
  const num = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : 0);
  const input = num(usage.input_tokens ?? usage.prompt_tokens);
  const output = num(usage.output_tokens);
  const cacheRead = num(usage.cache_read_input_tokens ?? usage.cache_read_tokens);
  const total = typeof usage.total_tokens === "number" ? usage.total_tokens : input + output;
  return {
    input,
    output,
    cache: { read: cacheRead, write: 0 },
    total,
  };
}

function buildProject(projectId: string): Project {
  const worktree = projectId === "jcode" ? "" : projectId;
  return {
    id: projectId,
    name: worktree ? pathBasename(worktree) : "Jcode",
    worktree,
    iconColor: null,
    createdAt: null,
    updatedAt: null,
    raw: { id: projectId, worktree, name: worktree ? pathBasename(worktree) : "Jcode" },
  };
}

function buildEntry(input: {
  filePath: string;
  journalPath: string;
  snapshot: JcodeSessionData | null;
  journalMeta: JsonObject | null;
  messages: JcodeMessage[];
  fallbackId: string;
}): JcodeEntry | null {
  const snapshot = input.snapshot ?? {};
  const data = applyJournalMeta(snapshot, input.journalMeta);
  const id =
    typeof data.id === "string" && data.id.trim()
      ? data.id.trim()
      : typeof snapshot.id === "string" && snapshot.id.trim()
        ? snapshot.id.trim()
        : input.fallbackId;
  if (!id) return null;

  const parentId =
    typeof data.parent_id === "string" && data.parent_id.trim() ? data.parent_id.trim() : null;
  const directory =
    typeof data.working_dir === "string" && data.working_dir.trim()
      ? data.working_dir.trim()
      : null;
  const projectId = directory ?? "jcode";
  const createdAt =
    parseTimestamp(data.created_at) ?? parseTimestamp(snapshot.created_at) ?? parseTimestamp(data.updated_at);
  const updatedAt =
    parseTimestamp(data.updated_at) ??
    parseTimestamp(data.last_active_at) ??
    parseTimestamp(snapshot.updated_at) ??
    createdAt;
  const sourceText = firstUserText(input.messages);
  const rawTitle = typeof data.title === "string" ? data.title.trim() : "";
  const title = rawTitle || (sourceText ? firstLine(sourceText) : id);
  const summary = sourceText ? sourceText.slice(0, 240) : null;
  const model = typeof data.model === "string" && data.model ? data.model : null;
  const providerKey =
    typeof data.provider_key === "string" && data.provider_key ? data.provider_key : null;
  const compaction =
    data.compaction && typeof data.compaction === "object" && !Array.isArray(data.compaction)
      ? (data.compaction as JsonObject)
      : null;
  const status = sessionStatus(data, updatedAt);
  const mtimeMs = fileMtimeMs(input.filePath);
  const journalMtimeMs = fileMtimeMs(input.journalPath);
  const vendorMeta: JsonObject = {};
  if (model) vendorMeta.model = model;
  if (providerKey) vendorMeta.providerKey = providerKey;
  vendorMeta.status = status;
  if (typeof data.short_name === "string") vendorMeta.shortName = data.short_name;
  if (typeof data.last_active_at === "string") vendorMeta.lastActiveAt = data.last_active_at;
  if (typeof data.saved === "boolean") vendorMeta.saved = data.saved;
  if (typeof data.is_canary === "boolean") vendorMeta.isCanary = data.is_canary;
  if (typeof data.is_debug === "boolean") vendorMeta.isDebug = data.is_debug;
  if (compaction) vendorMeta.hasCompaction = true;
  const raw: JsonObject = {
    id,
    parent_id: parentId,
    title: rawTitle || null,
    created_at: data.created_at ?? null,
    updated_at: data.updated_at ?? null,
    working_dir: directory,
    model,
    provider_key: providerKey,
    status: data.status ?? null,
    short_name: data.short_name ?? null,
  };
  const session: Session = {
    id,
    projectId,
    parentId,
    vendor: "jcode",
    title,
    summary,
    directory,
    createdAt,
    updatedAt,
    sourcePath: input.filePath,
    status,
    vendorMeta: Object.keys(vendorMeta).length ? vendorMeta : undefined,
    raw,
  };
  return {
    id,
    projectId,
    parentId,
    filePath: input.filePath,
    journalPath: input.journalPath,
    journalExists: existsSync(input.journalPath),
    mtimeMs,
    journalMtimeMs,
    session,
    title,
    summary,
    directory,
    createdAt,
    updatedAt,
    model,
    providerKey,
    compaction,
  };
}

function parseSessionFile(path: string): JcodeSessionData | null {
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as JcodeSessionData;
    }
  } catch {
    /* ignore malformed snapshot */
  }
  return null;
}

function compactionMessage(
  sessionId: string,
  compaction: JsonObject,
  createdAt: number | null,
): Message | null {
  const summary = typeof compaction.summary_text === "string" ? compaction.summary_text : "";
  if (!summary.trim()) return null;
  const meta: JsonObject = {};
  for (const key of ["covers_up_to_turn", "original_turn_count", "compacted_count"]) {
    if (compaction[key] !== undefined) meta[key] = compaction[key];
  }
  return {
    id: `${sessionId}:compaction`,
    sessionId,
    ordinal: 0,
    createdAt,
    updatedAt: createdAt,
    role: "system",
    kind: "compaction",
    parts: [
      {
        id: `${sessionId}:compaction:summary`,
        type: "compaction",
        summary,
        text: summary,
        raw: meta,
      },
    ],
    raw: meta,
  };
}

export class JcodeSessionStore implements SessionStore {
  readonly id = "jcode";
  readonly label = "Jcode";
  readonly kind = "directory" as const;
  readonly source: SourceDescriptor;
  readonly capabilities: Capabilities = {
    read: true,
    write: false,
    delete: false,
    search: true,
    subagents: true,
    toolCalls: true,
    images: true,
    events: false,
    vacuum: false,
    checkpoint: false,
    live: true,
    evict: false,
  };

  private readonly sessionsDir: string;
  private entriesById = new Map<string, JcodeEntry>();
  private projectMap = new Map<string, Project>();
  private indexed = false;
  private rawCache = new Map<
    string,
    { key: string; data: JcodeSessionData; messages: JcodeMessage[] }
  >();
  private transcriptCache = new Map<string, { key: string; messages: Message[] }>();
  private searchCache = new Map<string, { key: string; user: string; assistant: string }>();

  constructor(source: SourceDescriptor) {
    this.source = source;
    const resolved = resolveJcodeSessionsDir(source.path);
    if (!resolved) {
      throw new StoreError(`Jcode sessions directory not found or invalid at: ${source.path}`, 400);
    }
    this.sessionsDir = resolved;
  }

  private cacheKey(entry: JcodeEntry): string {
    return `${entry.mtimeMs}:${entry.journalMtimeMs}:${entry.journalExists ? 1 : 0}`;
  }

  private registerEntryProjects(pending: JcodeEntry[]): void {
    const byId = new Map<string, JcodeEntry>();
    for (const entry of pending) byId.set(entry.id, entry);
    for (const entry of pending) {
      let projectId = entry.projectId;
      let current = entry.parentId;
      const seen = new Set<string>([entry.id]);
      while (current && !seen.has(current)) {
        seen.add(current);
        const parent = byId.get(current);
        if (!parent) break;
        projectId = parent.projectId;
        current = parent.parentId;
      }
      entry.projectId = projectId;
      entry.session.projectId = projectId;
    }
    for (const entry of pending) {
      this.entriesById.set(entry.id, entry);
      const existing = this.projectMap.get(entry.projectId);
      if (!existing) {
        const project = buildProject(entry.projectId);
        project.createdAt = entry.createdAt;
        project.updatedAt = entry.updatedAt;
        this.projectMap.set(entry.projectId, project);
      } else {
        if (
          entry.createdAt !== null &&
          (existing.createdAt === null || entry.createdAt < existing.createdAt)
        ) {
          existing.createdAt = entry.createdAt;
        }
        if (
          entry.updatedAt !== null &&
          (existing.updatedAt === null || entry.updatedAt > existing.updatedAt)
        ) {
          existing.updatedAt = entry.updatedAt;
        }
      }
    }
  }

  private ensureIndex(): void {
    if (this.indexed) return;
    this.indexed = true;
    let names: string[] = [];
    try {
      names = readdirSync(this.sessionsDir, { withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => entry.name);
    } catch {
      names = [];
    }
    const snapshotNames = new Set(names.filter((name) => name.endsWith(".json")));
    const pending: JcodeEntry[] = [];
    for (const name of snapshotNames) {
      const filePath = join(this.sessionsDir, name);
      const journalPath = filePath.replace(/\.json$/, ".journal.jsonl");
      const snapshot = parseSessionFile(filePath);
      const journalMeta = readJournalMeta(journalPath);
      const messages = Array.isArray(snapshot?.messages)
        ? (snapshot?.messages as JcodeMessage[])
        : [];
      const entry = buildEntry({
        filePath,
        journalPath,
        snapshot,
        journalMeta,
        messages,
        fallbackId: name.replace(/\.json$/, ""),
      });
      if (entry) pending.push(entry);
    }
    for (const name of names) {
      if (!name.endsWith(".journal.jsonl")) continue;
      const baseName = name.slice(0, -".journal.jsonl".length);
      if (snapshotNames.has(`${baseName}.json`)) continue;
      const journalPath = join(this.sessionsDir, name);
      const filePath = join(this.sessionsDir, `${baseName}.json`);
      const journal = readJournal(journalPath);
      const entry = buildEntry({
        filePath,
        journalPath,
        snapshot: null,
        journalMeta: journal.meta,
        messages: journal.appendMessages,
        fallbackId: baseName,
      });
      if (entry) pending.push(entry);
    }
    this.registerEntryProjects(pending);
  }

  private rawFor(entry: JcodeEntry): {
    data: JcodeSessionData;
    messages: JcodeMessage[];
  } {
    const key = this.cacheKey(entry);
    const cached = this.rawCache.get(entry.id);
    if (cached && cached.key === key) return cached;
    const snapshot = parseSessionFile(entry.filePath) ?? {};
    const journal = readJournal(entry.journalPath);
    const data = applyJournalMeta(snapshot, journal.meta);
    const snapshotMessages = Array.isArray(data.messages)
      ? (data.messages as JcodeMessage[])
      : [];
    const messages = mergeMessages(snapshotMessages, journal.appendMessages);
    const result = { data: { ...data, id: data.id ?? entry.id }, messages };
    this.rawCache.set(entry.id, { key, ...result });
    return result;
  }

  private transcriptFor(entry: JcodeEntry): Message[] {
    const key = this.cacheKey(entry);
    const cached = this.transcriptCache.get(entry.id);
    if (cached && cached.key === key) return cached.messages;
    const raw = this.rawFor(entry);
    const messages: Message[] = [];
    const toolParts = new Map<string, ToolPart>();
    let lastTimestamp: number | null = entry.createdAt;
    for (let index = 0; index < raw.messages.length; index += 1) {
      const rawMessage = raw.messages[index];
      const messageId =
        typeof rawMessage.id === "string" && rawMessage.id
          ? rawMessage.id
          : `${entry.id}:msg:${index}`;
      const blocks = contentBlocks(rawMessage.content);
      const parts: Part[] = [];
      let matchedToolResult = false;
      blocks.forEach((block, blockIndex) => {
        const blockType = String(block.type ?? "text");
        const partId = `${messageId}:${blockIndex}`;
        if (blockType === "text") {
          const text = typeof block.text === "string" ? block.text : "";
          if (text) parts.push({ id: partId, type: "text", text, raw: block });
          return;
        }
        if (blockType === "reasoning") {
          parts.push({
            id: partId,
            type: "reasoning",
            text: typeof block.text === "string" ? block.text : "",
            raw: block,
          });
          return;
        }
        if (blockType === "image") {
          const mime = typeof block.media_type === "string" ? block.media_type : "image/png";
          parts.push({
            id: `${entry.id}::${messageId}::${blockIndex}`,
            type: "file",
            filename: `image-${blockIndex}`,
            mime,
            mimeType: mime,
            hasImage: true,
            raw: sanitizeBlock(block),
          });
          return;
        }
        if (blockType === "tool_use") {
          const callId = typeof block.id === "string" ? block.id : null;
          const input = block.input ?? {};
          const toolPart: ToolPart = {
            id: partId,
            type: "tool",
            callId,
            name: typeof block.name === "string" ? block.name : "unknown",
            input,
            output: undefined,
            status: "pending",
            executed: false,
            state: { status: "pending", input },
            raw: sanitizeBlock(block),
          };
          parts.push(toolPart);
          if (callId) toolParts.set(callId, toolPart);
          return;
        }
        if (blockType === "tool_result") {
          const callId = typeof block.tool_use_id === "string" ? block.tool_use_id : null;
          const output = block.content;
          const isError = block.is_error === true;
          const existing = callId ? toolParts.get(callId) : undefined;
          if (existing) {
            const status = isError ? "error" : "completed";
            const existingState =
              existing.state && typeof existing.state === "object" ? existing.state : {};
            existing.output = output;
            existing.status = status;
            existing.content = output;
            existing.executed = true;
            existing.state = {
              ...existingState,
              status,
              output,
              content: output,
            };
            if (isError) existing.error = output;
            matchedToolResult = true;
            return;
          }
          const status = isError ? "error" : "completed";
          parts.push({
            id: partId,
            type: "tool",
            callId,
            name: "tool",
            input: {},
            output,
            status,
            content: output,
            executed: true,
            state: { status, output },
            raw: sanitizeBlock(block),
          });
          return;
        }
        parts.push({
          ...sanitizeBlock(block),
          id: partId,
          type: blockType,
          raw: sanitizeBlock(block),
        } as Part);
      });
      if (matchedToolResult && parts.length === 0) continue;
      if (parts.length === 0) continue;
      const timestamp = parseTimestamp(rawMessage.timestamp) ?? lastTimestamp;
      if (timestamp !== null) lastTimestamp = timestamp;
      const role = typeof rawMessage.role === "string" ? rawMessage.role : "unknown";
      const displayRole =
        typeof rawMessage.display_role === "string" && rawMessage.display_role
          ? rawMessage.display_role
          : null;
      const usage =
        rawMessage.token_usage &&
        typeof rawMessage.token_usage === "object" &&
        !Array.isArray(rawMessage.token_usage)
          ? rawMessage.token_usage
          : null;
      messages.push({
        id: messageId,
        sessionId: entry.id,
        ordinal: messages.length,
        createdAt: timestamp,
        updatedAt: timestamp,
        role,
        kind: displayRole ?? "message",
        modelId: role === "assistant" ? entry.model : null,
        providerId: role === "assistant" ? entry.providerKey : null,
        agent: null,
        cost: null,
        tokens: tokensFromUsage(usage) as Message["tokens"],
        usage,
        parts,
        raw: messageMeta(rawMessage),
      });
    }
    if (entry.compaction) {
      const compaction = compactionMessage(
        entry.id,
        entry.compaction,
        messages[0]?.createdAt ?? entry.createdAt,
      );
      if (compaction) messages.unshift(compaction);
    }
    if (entry.session.status !== "active") {
      for (const part of toolParts.values()) {
        if (part.status === "pending") {
          part.status = "interrupted";
          const state = part.state && typeof part.state === "object" ? part.state : {};
          part.state = { ...state, status: "interrupted" };
        }
      }
    }
    messages.forEach((message, ordinal) => {
      message.ordinal = ordinal;
    });
    this.transcriptCache.set(entry.id, { key, messages });
    return messages;
  }

  private searchableFor(entry: JcodeEntry): { user: string; assistant: string } {
    const key = this.cacheKey(entry);
    const cached = this.searchCache.get(entry.id);
    if (cached && cached.key === key) return cached;
    const userParts: string[] = [];
    const assistantParts: string[] = [];
    for (const message of this.transcriptFor(entry)) {
      const role = String(message.role ?? "").toLowerCase();
      for (const part of message.parts) {
        if (part.type !== "text" && part.type !== "reasoning") continue;
        const text = typeof part.text === "string" ? part.text : "";
        if (!text) continue;
        if (role === "user") userParts.push(text);
        else if (role === "assistant") assistantParts.push(text);
      }
    }
    const result = {
      key,
      user: userParts.join("\n").toLowerCase(),
      assistant: assistantParts.join("\n").toLowerCase(),
    };
    this.searchCache.set(entry.id, result);
    return result;
  }

  private sessionMatches(session: Session, qRaw: string, scope: string): boolean {
    const needle = qRaw.toLowerCase();
    if ((session.title ?? "").toLowerCase().includes(needle)) return true;
    if ((session.summary ?? "").toLowerCase().includes(needle)) return true;
    const entry = this.entriesById.get(session.id);
    if (!entry) return false;
    const searchable = this.searchableFor(entry);
    if (scope !== "assistant" && searchable.user.includes(needle)) return true;
    if (scope !== "user" && searchable.assistant.includes(needle)) return true;
    return false;
  }

  async refresh(): Promise<void> {
    this.indexed = false;
    this.entriesById.clear();
    this.projectMap.clear();
    this.rawCache.clear();
    this.transcriptCache.clear();
    this.searchCache.clear();
    this.ensureIndex();
  }

  async listProjects(): Promise<Project[]> {
    this.ensureIndex();
    return Array.from(this.projectMap.values()).sort(
      (a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0),
    );
  }

  async getProject(id: string): Promise<Project | null> {
    this.ensureIndex();
    return this.projectMap.get(id) ?? null;
  }

  async listSessions(projectId?: string): Promise<Session[]> {
    this.ensureIndex();
    return Array.from(this.entriesById.values())
      .filter(
        (entry) =>
          !entry.parentId && (projectId === undefined || entry.projectId === projectId),
      )
      .map((entry) => entry.session)
      .sort(
        (a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0) || b.id.localeCompare(a.id),
      );
  }

  async listProjectSessions(projectId: string, query: SessionQuery): Promise<SessionPage> {
    const qRaw = (query.q ?? "").trim();
    const sessions = await this.listSessions(projectId);
    if (!qRaw) {
      return {
        total: sessions.length,
        sessions: sessions.slice(query.offset, query.offset + query.limit),
      };
    }
    const matched = sessions.filter((session) =>
      this.sessionMatches(session, qRaw, query.scope ?? "all"),
    );
    return {
      total: matched.length,
      sessions: matched.slice(query.offset, query.offset + query.limit),
    };
  }

  async searchSessions(query: SessionQuery): Promise<SessionPage> {
    const qRaw = (query.q ?? "").trim();
    if (!qRaw) return { total: 0, sessions: [] };
    this.ensureIndex();
    const matched = Array.from(this.entriesById.values())
      .filter((entry) => !entry.parentId)
      .map((entry) => entry.session)
      .filter((session) => this.sessionMatches(session, qRaw, query.scope ?? "all"))
      .sort(
        (a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0) || b.id.localeCompare(a.id),
      );
    return {
      total: matched.length,
      sessions: matched.slice(query.offset, query.offset + query.limit),
    };
  }

  async getSession(sessionId: string): Promise<Session | null> {
    this.ensureIndex();
    const entry = this.entriesById.get(sessionId);
    if (!entry) return null;
    return { ...entry.session };
  }

  async getTranscript(sessionId: string): Promise<Message[]> {
    this.ensureIndex();
    const entry = this.entriesById.get(sessionId);
    if (!entry) return [];
    return this.transcriptFor(entry);
  }

  async listEvents(): Promise<[]> {
    return [];
  }

  async listSubagents(sessionId: string): Promise<Session[]> {
    this.ensureIndex();
    return Array.from(this.entriesById.values())
      .filter((entry) => entry.parentId === sessionId)
      .map((entry) => entry.session)
      .sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0));
  }

  async getSubagents(sessionId: string): Promise<Session[]> {
    return this.listSubagents(sessionId);
  }

  async getFullTranscript(sessionId: string): Promise<Transcript | null> {
    this.ensureIndex();
    const entry = this.entriesById.get(sessionId);
    if (!entry) return null;
    const messages = this.transcriptFor(entry);
    const subagents = await this.listSubagents(sessionId);
    return {
      session: { ...entry.session },
      events: [],
      messages,
      branches: [],
      subagents,
    };
  }

  async getPartImage(partId: string): Promise<ImagePayload | null> {
    const pieces = partId.split("::");
    if (pieces.length !== 3) return null;
    const [sessionId, messageId, indexRaw] = pieces;
    const blockIndex = Number(indexRaw);
    if (!sessionId || !messageId || !Number.isInteger(blockIndex) || blockIndex < 0) return null;
    this.ensureIndex();
    const entry = this.entriesById.get(sessionId);
    if (!entry) return null;
    const raw = this.rawFor(entry);
    const message = raw.messages.find(
      (item) => typeof item.id === "string" && item.id === messageId,
    );
    if (!message) return null;
    const block = contentBlocks(message.content)[blockIndex];
    if (!block || block.type !== "image") return null;
    const data = typeof block.data === "string" ? block.data : null;
    if (!data) return null;
    const mime = typeof block.media_type === "string" ? block.media_type : "image/png";
    return dataUriToImage(`data:${mime};base64,${data}`);
  }
}

export const jcodeAdapter: AdapterDefinition = {
  vendor: "jcode",
  label: "Jcode",
  kind: "directory",
  description: "Jcode session JSON snapshots with append-only journals",
  aliases: ["j-code", "jcode-sessions"],
  detect(source) {
    if (source.kind !== "directory" && source.kind !== "custom") return false;
    return resolveJcodeSessionsDir(source.path) !== null;
  },
  open(context) {
    return new JcodeSessionStore(context.source);
  },
};
