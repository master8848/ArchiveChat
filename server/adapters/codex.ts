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
import type { SessionIndexEntry } from "../core/session-index";
import type {
  AdapterDefinition,
  Capabilities,
  ImagePayload,
  JsonObject,
  Message,
  Part,
  Project,
  Session,
  SessionBranch,
  SessionEvent,
  SessionPage,
  SessionQuery,
  SessionStore,
  SourceDescriptor,
  ToolPart,
  Transcript,
} from "../core/types";
import { dataUriToImage, parseTimestamp, pathBasename } from "../core/util";

type CodexContentItem = JsonObject & {
  type?: string;
  text?: string;
  image_url?: string | JsonObject;
  url?: string;
  content?: unknown;
};

type CodexPayload = JsonObject & {
  type?: string;
  id?: string;
  role?: string;
  content?: CodexContentItem[] | string;
  name?: string;
  arguments?: string;
  input?: unknown;
  call_id?: string;
  output?: unknown;
  status?: string;
  is_error?: boolean;
  summary?: unknown;
  message?: string;
  cwd?: string;
  model?: string;
  model_provider?: string;
  info?: JsonObject;
  instructions?: unknown;
  timestamp?: string;
  originator?: string;
  cli_version?: string;
  source?: unknown;
  git?: JsonObject;
  title?: string;
  parent_id?: string;
  parent_session_id?: string;
  forked_from_id?: string;
};

type CodexRecord = JsonObject & {
  timestamp?: string;
  type?: string;
  payload?: CodexPayload;
};

type CodexEntry = SessionIndexEntry & {
  session: Session;
  mtimeMs: number;
};

type ParsedSession = {
  mtimeMs: number;
  messages: Message[];
  events: SessionEvent[];
  branches: SessionBranch[];
};

type CodexParseContext = {
  sessionId: string;
  messages: Message[];
  toolParts: Map<string, ToolPart>;
  currentAssistant: Message | null;
  modelId: string | null;
  providerId: string | null;
  assistantCounter: number;
};

type CodexFallbackMessage = {
  role: "user" | "assistant";
  text: string;
  ts: number | null;
};

function readHead(path: string, maxBytes = 262144): string {
  let fd: number | null = null;
  try {
    fd = openSync(path, "r");
    const buffer = Buffer.alloc(maxBytes);
    const bytesRead = readSync(fd, buffer, 0, maxBytes, 0);
    return buffer.subarray(0, bytesRead).toString("utf8");
  } catch {
    return "";
  } finally {
    try {
      if (fd !== null) closeSync(fd);
    } catch {
      /* ignore */
    }
  }
}

function parseRecords(text: string): CodexRecord[] {
  const records: CodexRecord[] = [];
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        records.push(parsed as CodexRecord);
      }
    } catch {
      /* ignore malformed lines */
    }
  }
  return records;
}

function firstLine(value: string, max = 90): string {
  const line = value.split(/\r?\n/).find((item) => item.trim()) ?? value;
  const trimmed = line.trim();
  return trimmed.length > max ? `${trimmed.slice(0, max - 1)}…` : trimmed;
}

function asObject(value: unknown): JsonObject | null {
  if (value && typeof value === "object" && !Array.isArray(value)) return value as JsonObject;
  return null;
}

function sanitizeCodexValue(value: unknown, depth = 0): unknown {
  if (depth > 8) return "[truncated]";
  if (typeof value === "string") {
    if (value.startsWith("data:image")) return "[data-image]";
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeCodexValue(item, depth + 1));
  }
  if (value && typeof value === "object") {
    const copy: JsonObject = {};
    for (const [key, entry] of Object.entries(value as JsonObject)) {
      if (key === "encrypted_content" && typeof entry === "string") {
        copy[key] = "[encrypted]";
        continue;
      }
      if (key === "signature" && typeof entry === "string") {
        copy[key] = "[signature]";
        continue;
      }
      if (key === "instructions") {
        copy[key] = "[instructions]";
        continue;
      }
      if (key === "image_url" && typeof entry === "string" && entry.startsWith("data:")) {
        copy[key] = "[data-image]";
        continue;
      }
      copy[key] = sanitizeCodexValue(entry, depth + 1);
    }
    return copy;
  }
  return value;
}

function sanitizePayload(payload: CodexPayload | undefined): JsonObject {
  const sanitized = sanitizeCodexValue(payload ?? {});
  return asObject(sanitized) ?? {};
}

function firstUserText(records: CodexRecord[]): string | null {
  for (const record of records) {
    const payload = record.payload;
    if (!payload) continue;
    if (record.type === "response_item" && payload.type === "message" && payload.role === "user") {
      const content = payload.content;
      if (typeof content === "string" && content.trim()) return content.trim();
      if (Array.isArray(content)) {
        const text = content
          .map((item) =>
            item && typeof item === "object" && typeof (item as CodexContentItem).text === "string"
              ? String((item as CodexContentItem).text)
              : null,
          )
          .filter((item): item is string => typeof item === "string")
          .join("\n")
          .trim();
        if (text) return text;
      }
    }
    if (
      record.type === "event_msg" &&
      payload.type === "user_message" &&
      typeof payload.message === "string" &&
      payload.message.trim()
    ) {
      return payload.message.trim();
    }
  }
  return null;
}

function extractCodexMeta(records: CodexRecord[]) {
  const info = {
    id: null as string | null,
    cwd: null as string | null,
    timestamp: null as number | null,
    model: null as string | null,
    provider: null as string | null,
    originator: null as string | null,
    cliVersion: null as string | null,
    source: null as unknown,
    git: null as JsonObject | null,
    title: null as string | null,
    parentId: null as string | null,
  };
  for (const record of records) {
    if (info.timestamp === null) info.timestamp = parseTimestamp(record.timestamp);
    const payload = record.payload;
    if (record.type === "session_meta" && payload) {
      if (!info.id && typeof payload.id === "string" && payload.id) info.id = payload.id;
      if (!info.cwd && typeof payload.cwd === "string" && payload.cwd) info.cwd = payload.cwd;
      if (info.timestamp === null)
        info.timestamp = parseTimestamp(payload.timestamp ?? record.timestamp);
      if (!info.provider && typeof payload.model_provider === "string") {
        info.provider = payload.model_provider;
      }
      if (!info.model && typeof payload.model === "string") info.model = payload.model;
      if (!info.originator && typeof payload.originator === "string") {
        info.originator = payload.originator;
      }
      if (!info.cliVersion && typeof payload.cli_version === "string") {
        info.cliVersion = payload.cli_version;
      }
      if (info.source === null && payload.source !== undefined) info.source = payload.source;
      if (!info.git && payload.git) info.git = asObject(payload.git);
      if (!info.title && typeof payload.title === "string" && payload.title.trim()) {
        info.title = payload.title.trim();
      }
      if (!info.parentId) {
        for (const key of ["parent_id", "parent_session_id", "forked_from_id"] as const) {
          const value = payload[key];
          if (typeof value === "string" && value) {
            info.parentId = value;
            break;
          }
        }
      }
      continue;
    }
    if (record.type === "turn_context" && payload) {
      if (!info.cwd && typeof payload.cwd === "string" && payload.cwd) info.cwd = payload.cwd;
      if (!info.model && typeof payload.model === "string" && payload.model) {
        info.model = payload.model;
      }
      continue;
    }
    if (
      !record.type &&
      typeof record.id === "string" &&
      record.id &&
      (typeof record.timestamp === "string" || "instructions" in record)
    ) {
      if (!info.id) info.id = record.id;
      if (!info.cwd && typeof record.cwd === "string" && record.cwd) info.cwd = record.cwd;
      if (info.timestamp === null) info.timestamp = parseTimestamp(record.timestamp);
    }
  }
  return info;
}

function looksLikeCodexRecords(records: CodexRecord[]): boolean {
  const first = records.find(Boolean);
  if (!first) return false;
  if (first.type === "session_meta" && asObject(first.payload)) return true;
  if (
    !first.type &&
    typeof first.id === "string" &&
    (typeof first.timestamp === "string" || "instructions" in first)
  ) {
    return true;
  }
  return records.slice(0, 10).some((record) => record.type === "session_meta");
}

function codexTokens(usage: JsonObject | null): unknown {
  if (!usage) return null;
  const num = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : 0);
  const input = num(usage.input_tokens ?? usage.input);
  const output = num(usage.output_tokens ?? usage.output);
  const cached = num(usage.cached_input_tokens ?? usage.cache_read_input_tokens);
  const reasoning = num(usage.reasoning_output_tokens ?? usage.reasoning_tokens);
  const total = typeof usage.total_tokens === "number" ? usage.total_tokens : input + output;
  return {
    input,
    output,
    reasoning: reasoning || undefined,
    cache: { read: cached, write: 0 },
    total,
  };
}

function codexOutput(value: unknown): { output: unknown; content: unknown } {
  if (typeof value === "string") {
    return { output: value, content: [{ type: "text", text: value }] };
  }
  if (Array.isArray(value)) {
    const blocks = value.map((item) => sanitizeCodexValue(item));
    const texts = value
      .map((item) => {
        if (typeof item === "string") return item;
        if (item && typeof item === "object" && !Array.isArray(item)) {
          const block = item as CodexContentItem;
          if (typeof block.text === "string") return block.text;
          if (typeof block.content === "string") return block.content;
        }
        return null;
      })
      .filter((item): item is string => typeof item === "string");
    const allText = texts.length === value.length && texts.length > 0;
    return { output: allText ? texts.join("\n") : blocks, content: blocks };
  }
  const object = asObject(value);
  if (object) {
    if (typeof object.content === "string") {
      return { output: object.content, content: [{ type: "text", text: object.content }] };
    }
    if (object.output !== undefined) return codexOutput(object.output);
    return { output: sanitizeCodexValue(object), content: undefined };
  }
  return {
    output: value === undefined || value === null ? "" : value,
    content: undefined,
  };
}

function parseToolInput(raw: unknown): unknown {
  if (raw === undefined || raw === null) return {};
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
      return { value: parsed };
    } catch {
      return { raw };
    }
  }
  return raw;
}

function imageUrlFromItem(block: CodexContentItem): string {
  if (typeof block.image_url === "string") return block.image_url;
  const image = asObject(block.image_url);
  if (image && typeof image.url === "string") return image.url;
  if (typeof block.url === "string") return block.url;
  return "";
}

function imageMimeFromUrl(url: string): string {
  const match = url.match(/^data:(image\/[^;]+);/i);
  return match ? match[1] : "image/png";
}

function codexContentParts(sessionId: string, recordIndex: number, payload: CodexPayload): Part[] {
  const content = payload.content;
  if (typeof content === "string") {
    return content ? [{ id: `${sessionId}::${recordIndex}::0`, type: "text", text: content }] : [];
  }
  if (!Array.isArray(content)) return [];
  const parts: Part[] = [];
  content.forEach((item, contentIndex) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return;
    const block = item as CodexContentItem;
    const partId = `${sessionId}::${recordIndex}::${contentIndex}`;
    const blockType = typeof block.type === "string" ? block.type : "";
    if (blockType === "input_image" || blockType === "output_image" || blockType === "image") {
      const url = imageUrlFromItem(block);
      const mime = imageMimeFromUrl(url);
      parts.push({
        id: partId,
        type: "file",
        filename: `image-${contentIndex + 1}`,
        mime,
        mimeType: mime,
        hasImage: true,
        raw: sanitizeCodexValue(block) as JsonObject,
      });
      return;
    }
    if (typeof block.text === "string") {
      parts.push({ id: partId, type: "text", text: block.text });
      return;
    }
    parts.push({
      id: partId,
      type: blockType || "control",
      raw: sanitizeCodexValue(block) as JsonObject,
    } as Part);
  });
  return parts;
}

function textItems(value: unknown): string[] {
  if (typeof value === "string") return value ? [value] : [];
  if (Array.isArray(value)) {
    const result: string[] = [];
    for (const item of value) {
      if (typeof item === "string") {
        if (item) result.push(item);
        continue;
      }
      const object = asObject(item);
      if (!object) continue;
      if (typeof object.text === "string" && object.text) result.push(object.text);
      else if (typeof object.content === "string" && object.content) result.push(object.content);
    }
    return result;
  }
  const object = asObject(value);
  if (object) {
    if (typeof object.text === "string") return object.text ? [object.text] : [];
    if (typeof object.content === "string") return object.content ? [object.content] : [];
  }
  return [];
}

function codexReasoningText(payload: CodexPayload): string {
  const summary = textItems(payload.summary).join("\n").trim();
  if (summary) return summary;
  const content = textItems(payload.content).join("\n").trim();
  if (content) return content;
  return typeof payload.text === "string" ? payload.text.trim() : "";
}

function ensureCodexAssistant(ctx: CodexParseContext, ts: number | null, itemId?: string): Message {
  if (!ctx.currentAssistant) {
    const id = itemId
      ? `${ctx.sessionId}:${itemId}`
      : `${ctx.sessionId}:assistant:${ctx.assistantCounter++}`;
    const message: Message = {
      id,
      sessionId: ctx.sessionId,
      ordinal: ctx.messages.length,
      createdAt: ts,
      updatedAt: ts,
      role: "assistant",
      kind: "message",
      modelId: ctx.modelId,
      providerId: ctx.providerId ?? (ctx.modelId ? "openai" : null),
      cost: null,
      tokens: null,
      parts: [],
      raw: {},
    };
    ctx.currentAssistant = message;
    ctx.messages.push(message);
    return message;
  }
  const current = ctx.currentAssistant;
  if (ts !== null) current.updatedAt = ts;
  if (ctx.modelId) current.modelId = ctx.modelId;
  if (ctx.providerId) current.providerId = ctx.providerId;
  return current;
}

function appendCodexAssistantParts(
  ctx: CodexParseContext,
  parts: Part[],
  ts: number | null,
  itemId?: string,
): void {
  if (!parts.length) return;
  const message = ensureCodexAssistant(ctx, ts, itemId);
  message.parts.push(...parts);
}

function codexToolOutputRecord(
  ctx: CodexParseContext,
  payload: CodexPayload,
  ts: number | null,
  recordIndex: number,
): void {
  const callId =
    typeof payload.call_id === "string"
      ? payload.call_id
      : typeof payload.id === "string"
        ? payload.id
        : null;
  const { output, content } = codexOutput(payload.output);
  const status =
    payload.is_error === true || payload.status === "error" || payload.status === "failed"
      ? "error"
      : "completed";
  const existing = callId ? ctx.toolParts.get(callId) : undefined;
  if (existing) {
    const existingState =
      existing.state && typeof existing.state === "object" ? existing.state : {};
    existing.output = output;
    existing.content = content;
    existing.status = status;
    existing.executed = true;
    existing.state = { ...existingState, status, output, content };
    if (status === "error") existing.error = output;
    return;
  }
  const part: ToolPart = {
    id: `${ctx.sessionId}::r${recordIndex}::tool`,
    type: "tool",
    callId,
    name: typeof payload.name === "string" ? payload.name : "tool",
    input: {},
    output,
    content,
    status,
    executed: true,
    state: { status, output, content },
    raw: sanitizePayload(payload),
  };
  ctx.messages.push({
    id: `${ctx.sessionId}:tool:${recordIndex}`,
    sessionId: ctx.sessionId,
    ordinal: ctx.messages.length,
    createdAt: ts,
    updatedAt: ts,
    role: "tool",
    kind: "message",
    parts: [part],
    raw: sanitizePayload(payload),
  });
}

function codexToolCallPart(
  ctx: CodexParseContext,
  payload: CodexPayload,
  recordIndex: number,
  defaultName: string,
  inputValue: unknown,
  status = "pending",
): void {
  const callId =
    typeof payload.call_id === "string"
      ? payload.call_id
      : typeof payload.id === "string"
        ? payload.id
        : null;
  const name = typeof payload.name === "string" && payload.name ? payload.name : defaultName;
  const input = parseToolInput(inputValue);
  const part: ToolPart = {
    id: `${ctx.sessionId}::r${recordIndex}::tool`,
    type: "tool",
    callId,
    name,
    input,
    output: undefined,
    status,
    state: { status, input },
    raw: sanitizePayload(payload),
  };
  if (callId) ctx.toolParts.set(callId, part);
  appendCodexAssistantParts(ctx, [part], parseTimestamp(payload.timestamp));
}

function handleCodexResponseItem(
  ctx: CodexParseContext,
  record: CodexRecord,
  payload: CodexPayload,
  recordIndex: number,
  ts: number | null,
): void {
  const type = typeof payload.type === "string" ? payload.type : "";
  if (type === "message") {
    const role = typeof payload.role === "string" ? payload.role.toLowerCase() : "assistant";
    const parts = codexContentParts(ctx.sessionId, recordIndex, payload);
    if (!parts.length) return;
    if (role === "user") {
      ctx.currentAssistant = null;
      ctx.messages.push({
        id:
          typeof payload.id === "string"
            ? `${ctx.sessionId}:${payload.id}`
            : `${ctx.sessionId}:user:${recordIndex}`,
        sessionId: ctx.sessionId,
        ordinal: ctx.messages.length,
        createdAt: ts,
        updatedAt: ts,
        role: "user",
        kind: "message",
        parts,
        raw: sanitizePayload(payload),
      });
      return;
    }
    if (role === "assistant") {
      appendCodexAssistantParts(
        ctx,
        parts,
        ts,
        typeof payload.id === "string" ? payload.id : undefined,
      );
      return;
    }
    ctx.currentAssistant = null;
    ctx.messages.push({
      id:
        typeof payload.id === "string"
          ? `${ctx.sessionId}:${payload.id}`
          : `${ctx.sessionId}:system:${recordIndex}`,
      sessionId: ctx.sessionId,
      ordinal: ctx.messages.length,
      createdAt: ts,
      updatedAt: ts,
      role: "system",
      kind: "system",
      parts,
      raw: sanitizePayload(payload),
    });
    return;
  }
  if (type === "reasoning") {
    const text = codexReasoningText(payload);
    if (!text) return;
    appendCodexAssistantParts(
      ctx,
      [
        {
          id: `${ctx.sessionId}::r${recordIndex}::reasoning`,
          type: "reasoning",
          text,
          raw: sanitizePayload(payload),
        },
      ],
      ts,
    );
    return;
  }
  if (type === "function_call") {
    codexToolCallPart(ctx, payload, recordIndex, "function", payload.arguments ?? payload.input);
    return;
  }
  if (type === "custom_tool_call") {
    codexToolCallPart(ctx, payload, recordIndex, "custom_tool", payload.input ?? payload.arguments);
    return;
  }
  if (type === "local_shell_call") {
    codexToolCallPart(
      ctx,
      payload,
      recordIndex,
      "shell",
      payload.action ?? payload.input ?? payload,
      typeof payload.status === "string" ? payload.status : "pending",
    );
    return;
  }
  if (type === "web_search_call") {
    codexToolCallPart(
      ctx,
      payload,
      recordIndex,
      "web_search",
      payload.action ?? payload.input ?? {},
      typeof payload.status === "string" ? payload.status : "pending",
    );
    return;
  }
  if (
    type === "function_call_output" ||
    type === "custom_tool_call_output" ||
    type === "local_shell_call_output"
  ) {
    codexToolOutputRecord(ctx, payload, ts, recordIndex);
    return;
  }
  if (record.type === "response_item" && type === "compacted") {
    return;
  }
}

function handleCodexEventMessage(
  ctx: CodexParseContext,
  payload: CodexPayload,
  fallback: CodexFallbackMessage[],
  ts: number | null,
): void {
  if (payload.type === "user_message" && typeof payload.message === "string") {
    fallback.push({ role: "user", text: payload.message, ts });
    return;
  }
  if (payload.type === "agent_message" && typeof payload.message === "string") {
    fallback.push({ role: "assistant", text: payload.message, ts });
    return;
  }
  if (payload.type !== "token_count") return;
  const info = asObject(payload.info);
  if (!info) return;
  const usage = asObject(info.last_token_usage) ?? asObject(info.total_token_usage);
  if (!usage) return;
  const tokens = codexTokens(usage);
  const target =
    ctx.currentAssistant ??
    [...ctx.messages].reverse().find((message) => message.role === "assistant");
  if (target) {
    target.tokens = tokens;
    target.usage = usage;
  }
}

function codexCompactionMessage(
  record: CodexRecord,
  sessionId: string,
  ts: number | null,
  ordinal: number,
): Message {
  const payload = record.payload ?? {};
  const summary =
    typeof payload.message === "string" && payload.message.trim()
      ? payload.message.trim()
      : "Session compacted";
  const raw = sanitizeCodexValue(record) as JsonObject;
  return {
    id:
      typeof payload.id === "string"
        ? `${sessionId}:${payload.id}`
        : `${sessionId}:compaction:${ordinal}`,
    sessionId,
    ordinal,
    createdAt: ts,
    updatedAt: ts,
    role: "system",
    kind: "compaction",
    parts: [
      {
        id: `${sessionId}:compaction:${ordinal}:text`,
        type: "compaction",
        summary,
        text: summary,
        raw,
      },
    ],
    raw,
  };
}

function normalizeCodexRecords(records: CodexRecord[], sessionId: string): Message[] {
  const ctx: CodexParseContext = {
    sessionId,
    messages: [],
    toolParts: new Map(),
    currentAssistant: null,
    modelId: null,
    providerId: null,
    assistantCounter: 0,
  };
  const fallback: CodexFallbackMessage[] = [];
  let sawResponseItem = false;
  records.forEach((record, index) => {
    const ts = parseTimestamp(record.timestamp ?? record.payload?.timestamp);
    const payload = record.payload ?? {};
    if (record.type === "session_meta") {
      if (typeof payload.model_provider === "string" && !ctx.providerId) {
        ctx.providerId = payload.model_provider;
      }
      if (typeof payload.model === "string" && !ctx.modelId) ctx.modelId = payload.model;
      return;
    }
    if (record.type === "turn_context") {
      if (typeof payload.model === "string" && payload.model) ctx.modelId = payload.model;
      return;
    }
    if (record.type === "compacted") {
      ctx.currentAssistant = null;
      ctx.messages.push(codexCompactionMessage(record, sessionId, ts, ctx.messages.length));
      return;
    }
    if (record.type === "event_msg") {
      handleCodexEventMessage(ctx, payload, fallback, ts);
      return;
    }
    if (record.type === "response_item") {
      sawResponseItem = true;
      handleCodexResponseItem(ctx, record, payload, index, ts);
    }
  });
  if (!sawResponseItem && fallback.length) {
    for (const item of fallback) {
      ctx.messages.push({
        id: `${sessionId}:${item.role}:${ctx.messages.length}`,
        sessionId,
        ordinal: ctx.messages.length,
        createdAt: item.ts,
        updatedAt: item.ts,
        role: item.role,
        kind: "message",
        parts: [
          {
            id: `${sessionId}:${item.role}:${ctx.messages.length}:text`,
            type: "text",
            text: item.text,
          },
        ],
        raw: {},
      });
    }
  }
  ctx.messages = ctx.messages.filter(
    (message) => message.role !== "assistant" || message.parts.length > 0,
  );
  ctx.messages.forEach((message, index) => {
    message.ordinal = index;
  });
  return ctx.messages;
}

function collectCodexEvents(records: CodexRecord[], sessionId: string): SessionEvent[] {
  const events: SessionEvent[] = [];
  records.forEach((record, index) => {
    const type = typeof record.type === "string" ? record.type : "event";
    if (type === "response_item") return;
    const payload = record.payload;
    let kind = type;
    if (type === "event_msg" && typeof payload?.type === "string") {
      kind = `event_msg:${payload.type}`;
    }
    events.push({
      id: `${sessionId}:evt:${index}`,
      sessionId,
      ordinal: events.length,
      kind,
      createdAt: parseTimestamp(record.timestamp),
      data: sanitizeCodexValue(record) as JsonObject,
      vendorMeta: { type, ...(payload?.type ? { payloadType: payload.type } : {}) },
    });
  });
  return events;
}

function buildCodexEntry(
  filePath: string,
  records: CodexRecord[],
  mtimeMs: number,
): CodexEntry | null {
  if (!records.length) return null;
  const fileName = filePath.split(/[\\/]/).pop() ?? "session.jsonl";
  const uuidMatch = fileName.match(
    /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/i,
  );
  const fallbackId = uuidMatch?.[1] ?? fileName.replace(/\.jsonl$/, "");
  const info = extractCodexMeta(records);
  const id = info.id ?? fallbackId;
  if (!id) return null;
  const cwd = info.cwd;
  const projectId = cwd ?? "codex";
  const sourceText = firstUserText(records);
  const title = info.title ?? (sourceText ? firstLine(sourceText, 90) : fallbackId);
  const summary = sourceText ? sourceText.slice(0, 240) : null;
  const createdAt = info.timestamp ?? (Number.isFinite(mtimeMs) ? Math.floor(mtimeMs) : null);
  const updatedAt = Number.isFinite(mtimeMs) ? Math.floor(mtimeMs) : createdAt;
  const vendorMeta: JsonObject = {};
  if (info.model) vendorMeta.model = info.model;
  if (info.provider) vendorMeta.modelProvider = info.provider;
  if (info.originator) vendorMeta.originator = info.originator;
  if (info.cliVersion) vendorMeta.cliVersion = info.cliVersion;
  if (info.source !== null) vendorMeta.source = info.source;
  if (info.git) vendorMeta.git = info.git;
  const session: Session = {
    id,
    projectId,
    parentId: info.parentId,
    vendor: "codex",
    title,
    summary,
    directory: cwd,
    createdAt,
    updatedAt,
    sourcePath: filePath,
    vendorMeta: Object.keys(vendorMeta).length ? vendorMeta : undefined,
    raw: { fileName },
  };
  return {
    id,
    projectId,
    parentId: info.parentId,
    title,
    summary,
    directory: cwd,
    createdAt,
    updatedAt,
    sourcePath: filePath,
    vendorMeta: session.vendorMeta,
    session,
    mtimeMs,
  };
}

function resolveCodexRoots(path: string): string[] {
  const raw = String(path ?? "").trim();
  if (!raw || !existsSync(raw)) return [];
  let stats;
  try {
    stats = statSync(raw);
  } catch {
    return [];
  }
  if (!stats.isDirectory()) return [];
  const nested = join(raw, "sessions");
  try {
    if (existsSync(nested) && statSync(nested).isDirectory()) {
      const roots = [nested];
      const archived = join(raw, "archived_sessions");
      if (existsSync(archived) && statSync(archived).isDirectory()) roots.push(archived);
      return roots;
    }
  } catch {
    /* ignore */
  }
  return [raw];
}

function walkCodexFiles(roots: string[]): string[] {
  const files: string[] = [];
  for (const root of roots) {
    const stack = [root];
    while (stack.length) {
      const dir = stack.pop() as string;
      let entries;
      try {
        entries = readdirSync(dir, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const entry of entries) {
        if (entry.name.startsWith(".")) continue;
        const full = join(dir, entry.name);
        if (entry.isDirectory()) stack.push(full);
        else if (entry.isFile() && entry.name.endsWith(".jsonl")) files.push(full);
      }
    }
  }
  return files.sort();
}

function looksLikeCodexDirectory(path: string): boolean {
  const roots = resolveCodexRoots(path);
  if (!roots.length) return false;
  const files = walkCodexFiles(roots);
  for (const file of files.slice(0, 400)) {
    if (looksLikeCodexRecords(parseRecords(readHead(file, 8192)))) return true;
  }
  return false;
}

export class CodexSessionStore implements SessionStore {
  readonly id = "codex";
  readonly label = "Codex";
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
    events: true,
    vacuum: false,
    checkpoint: false,
    live: true,
  };

  private readonly roots: string[];
  private entriesById = new Map<string, CodexEntry>();
  private projectMap = new Map<string, Project>();
  private indexed = false;
  private fileCache = new Map<string, { mtimeMs: number; records: CodexRecord[] }>();
  private parsedCache = new Map<string, ParsedSession>();
  private searchCache = new Map<string, { mtimeMs: number; user: string; assistant: string }>();

  constructor(source: SourceDescriptor) {
    this.source = source;
    const roots = resolveCodexRoots(source.path);
    if (!roots.length) {
      throw new StoreError(`Codex sessions directory not found at: ${source.path}`, 400);
    }
    this.roots = roots;
  }

  private registerEntryProjects(pending: CodexEntry[]): void {
    const pendingById = new Map<string, CodexEntry>();
    for (const entry of pending) pendingById.set(entry.id, entry);
    for (const entry of pending) {
      if (!entry.parentId) continue;
      const parent = pendingById.get(entry.parentId) ?? this.entriesById.get(entry.parentId);
      if (parent) {
        entry.projectId = parent.projectId;
        entry.session.projectId = parent.projectId;
      }
    }
    for (const entry of pending) {
      if (this.entriesById.has(entry.id)) continue;
      this.entriesById.set(entry.id, entry);
      const existing = this.projectMap.get(entry.projectId);
      const worktree = entry.projectId === "codex" ? "" : entry.projectId;
      if (!existing) {
        this.projectMap.set(entry.projectId, {
          id: entry.projectId,
          name: worktree ? pathBasename(worktree) : "Codex",
          worktree,
          iconColor: null,
          createdAt: entry.createdAt,
          updatedAt: entry.updatedAt,
          raw: { id: entry.projectId, worktree, name: worktree ? pathBasename(worktree) : "Codex" },
        });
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
    const pending: CodexEntry[] = [];
    for (const filePath of walkCodexFiles(this.roots)) {
      let mtimeMs = 0;
      try {
        mtimeMs = statSync(filePath).mtimeMs;
      } catch {
        continue;
      }
      const records = parseRecords(readHead(filePath));
      if (!looksLikeCodexRecords(records)) continue;
      const entry = buildCodexEntry(filePath, records, mtimeMs);
      if (entry) pending.push(entry);
    }
    this.registerEntryProjects(pending);
  }

  private recordsForEntry(entry: CodexEntry): CodexRecord[] {
    const cached = this.fileCache.get(entry.sourcePath);
    if (cached && cached.mtimeMs === entry.mtimeMs) return cached.records;
    let records: CodexRecord[] = [];
    try {
      records = parseRecords(readFileSync(entry.sourcePath, "utf8"));
    } catch {
      records = [];
    }
    this.fileCache.set(entry.sourcePath, { mtimeMs: entry.mtimeMs, records });
    return records;
  }

  private parsedFor(entry: CodexEntry): ParsedSession {
    const cached = this.parsedCache.get(entry.id);
    if (cached && cached.mtimeMs === entry.mtimeMs) return cached;
    const records = this.recordsForEntry(entry);
    const messages = normalizeCodexRecords(records, entry.id);
    const events = collectCodexEvents(records, entry.id);
    const parsed: ParsedSession = {
      mtimeMs: entry.mtimeMs,
      messages,
      events,
      branches: [],
    };
    this.parsedCache.set(entry.id, parsed);
    return parsed;
  }

  async refresh(): Promise<void> {
    this.indexed = false;
    this.entriesById.clear();
    this.projectMap.clear();
    this.fileCache.clear();
    this.parsedCache.clear();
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
        (entry) => !entry.parentId && (projectId === undefined || entry.projectId === projectId),
      )
      .map((entry) => entry.session)
      .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0) || b.id.localeCompare(a.id));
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
      .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0) || b.id.localeCompare(a.id));
    return {
      total: matched.length,
      sessions: matched.slice(query.offset, query.offset + query.limit),
    };
  }

  private searchableFor(entry: CodexEntry): { user: string; assistant: string } {
    const cached = this.searchCache.get(entry.id);
    if (cached && cached.mtimeMs === entry.mtimeMs) return cached;
    const parsed = this.parsedFor(entry);
    const userParts: string[] = [];
    const assistantParts: string[] = [];
    for (const message of parsed.messages) {
      for (const part of message.parts) {
        if (part.type === "text" && typeof part.text === "string") {
          if (message.role === "user") userParts.push(part.text);
          else if (message.role === "assistant") assistantParts.push(part.text);
        } else if (
          part.type === "reasoning" &&
          message.role === "assistant" &&
          typeof part.text === "string"
        ) {
          assistantParts.push(part.text);
        }
      }
    }
    const result = {
      mtimeMs: entry.mtimeMs,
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

  async getEntry(sessionId: string): Promise<CodexEntry | null> {
    this.ensureIndex();
    return this.entriesById.get(sessionId) ?? null;
  }

  async getSession(sessionId: string): Promise<Session | null> {
    const entry = await this.getEntry(sessionId);
    if (!entry) return null;
    return { ...entry.session };
  }

  async getTranscript(sessionId: string): Promise<Message[]> {
    const entry = await this.getEntry(sessionId);
    if (!entry) return [];
    return this.parsedFor(entry).messages;
  }

  async listEvents(sessionId: string): Promise<SessionEvent[]> {
    const entry = await this.getEntry(sessionId);
    if (!entry) return [];
    return this.parsedFor(entry).events;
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
    const entry = await this.getEntry(sessionId);
    if (!entry) return null;
    const parsed = this.parsedFor(entry);
    const subagents = await this.listSubagents(sessionId);
    return {
      session: { ...entry.session },
      events: parsed.events,
      messages: parsed.messages,
      branches: parsed.branches,
      subagents,
    };
  }

  async getPartImage(partId: string): Promise<ImagePayload | null> {
    const pieces = partId.split("::");
    if (pieces.length !== 3) return null;
    const [sessionId, recordIndexRaw, contentIndexRaw] = pieces;
    const recordIndex = Number(recordIndexRaw);
    const contentIndex = Number(contentIndexRaw);
    if (
      !sessionId ||
      !Number.isInteger(recordIndex) ||
      recordIndex < 0 ||
      !Number.isInteger(contentIndex) ||
      contentIndex < 0
    ) {
      return null;
    }
    const entry = await this.getEntry(sessionId);
    if (!entry) return null;
    const record = this.recordsForEntry(entry)[recordIndex];
    if (!record || record.type !== "response_item" || !record.payload) return null;
    const content = record.payload.content;
    if (!Array.isArray(content)) return null;
    const item = content[contentIndex];
    if (!item || typeof item !== "object" || Array.isArray(item)) return null;
    const url = imageUrlFromItem(item as CodexContentItem);
    if (!url.startsWith("data:image")) return null;
    return dataUriToImage(url);
  }

  entriesList(): Session[] {
    this.ensureIndex();
    return Array.from(this.entriesById.values()).map((entry) => entry.session);
  }
}

export const codexAdapter: AdapterDefinition = {
  vendor: "codex",
  label: "Codex",
  kind: "directory",
  description: "OpenAI Codex CLI rollout JSONL sessions",
  aliases: ["openai-codex", "codex-cli"],
  detect(source) {
    if (source.kind !== "directory" && source.kind !== "jsonl-dir" && source.kind !== "custom") {
      return false;
    }
    return looksLikeCodexDirectory(source.path);
  },
  open(context) {
    return new CodexSessionStore(context.source);
  },
};
