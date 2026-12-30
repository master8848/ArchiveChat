import {
  closeSync,
  existsSync,
  openSync,
  readFileSync,
  readSync,
  readdirSync,
  statSync,
} from "node:fs";
import { join, relative, sep } from "node:path";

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

type ClaudeBlock = JsonObject & {
  type?: string;
  text?: string;
  thinking?: string;
  id?: string;
  name?: string;
  input?: unknown;
  tool_use_id?: string;
  content?: unknown;
  is_error?: boolean;
  source?: JsonObject;
  signature?: string;
};

type ClaudeMessage = JsonObject & {
  id?: string;
  role?: string;
  model?: string;
  provider?: string;
  content?: ClaudeBlock[] | string;
  usage?: JsonObject;
  cost?: number;
};

type ClaudeRecord = JsonObject & {
  type?: string;
  uuid?: string;
  parentUuid?: string | null;
  sessionId?: string;
  timestamp?: string;
  cwd?: string;
  version?: string;
  gitBranch?: string;
  isSidechain?: boolean;
  isMeta?: boolean;
  agentId?: string;
  message?: ClaudeMessage;
  summary?: string;
  leafUuid?: string;
  customTitle?: string;
  subtype?: string;
  content?: unknown;
  compactMetadata?: JsonObject;
  costUSD?: number;
  cost_usd?: number;
};

type ClaudeEntry = SessionIndexEntry & {
  session: Session;
  branchKind: "main" | "file" | "sidechain";
  sidechainGroup?: string;
  mtimeMs: number;
};

type ParsedSession = {
  mtimeMs: number;
  messages: Message[];
  events: SessionEvent[];
  branches: SessionBranch[];
};

type ClaudeParseContext = {
  sessionId: string;
  messages: Message[];
  toolParts: Map<string, ToolPart>;
};

type ClaudeTree = {
  path: ClaudeRecord[];
  mainIds: Set<string>;
  leaves: Array<{ key: string; record: ClaudeRecord }>;
  byKey: Map<string, ClaudeRecord>;
};

function readHead(path: string, maxBytes = 131072): string {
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

function parseRecords(text: string): ClaudeRecord[] {
  const records: ClaudeRecord[] = [];
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        records.push(parsed as ClaudeRecord);
      }
    } catch {
      /* ignore malformed lines */
    }
  }
  return records;
}

function readJsonFile(path: string): JsonObject | null {
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed as JsonObject;
  } catch {
    /* ignore */
  }
  return null;
}

function firstLine(value: string, max = 90): string {
  const line = value.split(/\r?\n/).find((item) => item.trim()) ?? value;
  const trimmed = line.trim();
  return trimmed.length > max ? `${trimmed.slice(0, max - 1)}…` : trimmed;
}

function blocksOf(content: ClaudeMessage["content"]): ClaudeBlock[] {
  if (Array.isArray(content)) {
    return content.filter(
      (block): block is ClaudeBlock =>
        Boolean(block) && typeof block === "object" && !Array.isArray(block),
    );
  }
  if (typeof content === "string" && content) return [{ type: "text", text: content }];
  return [];
}

function sanitizeBlock(block: ClaudeBlock): JsonObject {
  const copy: JsonObject = { ...block };
  if (copy.type === "thinking" && typeof copy.signature === "string") {
    copy.signature = "[signature]";
  }
  const source = copy.source;
  if (source && typeof source === "object" && !Array.isArray(source)) {
    const sourceObject = source as JsonObject;
    if (typeof sourceObject.data === "string") {
      copy.source = { ...sourceObject, data: "[base64-image]" };
    }
  }
  if (Array.isArray(copy.content)) {
    copy.content = copy.content.map((item) =>
      item && typeof item === "object" && !Array.isArray(item)
        ? sanitizeBlock(item as ClaudeBlock)
        : item,
    );
  }
  return copy;
}

function sanitizeClaudeMessage(message: ClaudeMessage | undefined): JsonObject {
  const copy: JsonObject = { ...message };
  delete copy.content;
  return copy;
}

function sanitizeRecord(record: ClaudeRecord): JsonObject {
  const copy: JsonObject = { ...record };
  if (record.message && typeof record.message === "object") {
    copy.message = sanitizeClaudeMessage(record.message);
  }
  if (Array.isArray(copy.content)) {
    copy.content = copy.content.map((item) =>
      item && typeof item === "object" && !Array.isArray(item)
        ? sanitizeBlock(item as ClaudeBlock)
        : item,
    );
  }
  return copy;
}

function claudePartId(sessionId: string, recordKey: string, index: number): string {
  return `${sessionId}::${recordKey}::${index}`;
}

function recordKeyFor(record: ClaudeRecord, index: number): string {
  return typeof record.uuid === "string" && record.uuid ? record.uuid : `r${index}`;
}

function claudeToolOutput(content: unknown): { output: unknown; content: unknown } {
  if (typeof content === "string") {
    return { output: content, content: [{ type: "text", text: content }] };
  }
  if (Array.isArray(content)) {
    const blocks = content.map((item) =>
      item && typeof item === "object" && !Array.isArray(item)
        ? sanitizeBlock(item as ClaudeBlock)
        : item,
    );
    const texts = content
      .map((item) => {
        if (typeof item === "string") return item;
        if (item && typeof item === "object" && !Array.isArray(item)) {
          const block = item as ClaudeBlock;
          return typeof block.text === "string" ? block.text : null;
        }
        return null;
      })
      .filter((item): item is string => typeof item === "string");
    const allText = texts.length === content.length && texts.length > 0;
    return { output: allText ? texts.join("\n") : blocks, content: blocks };
  }
  return {
    output: content === undefined || content === null ? "" : content,
    content: content === undefined || content === null ? undefined : content,
  };
}

function claudeImagePart(
  sessionId: string,
  recordKey: string,
  block: ClaudeBlock,
  blockIndex: number,
): Part {
  const source =
    block.source && typeof block.source === "object" && !Array.isArray(block.source)
      ? (block.source as JsonObject)
      : {};
  const mime = typeof source.media_type === "string" ? source.media_type : "image/png";
  return {
    id: claudePartId(sessionId, recordKey, blockIndex),
    type: "file",
    filename: `image-${blockIndex + 1}`,
    mime,
    mimeType: mime,
    hasImage: true,
    raw: sanitizeBlock(block),
  };
}

function claudeTokens(usage: JsonObject | null): unknown {
  if (!usage) return null;
  const num = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : 0);
  const input = num(usage.input_tokens);
  const output = num(usage.output_tokens);
  const cacheRead = num(usage.cache_read_input_tokens);
  const cacheWrite = num(usage.cache_creation_input_tokens);
  const total =
    typeof usage.total_tokens === "number"
      ? usage.total_tokens
      : input + output + cacheRead + cacheWrite;
  return {
    input,
    output,
    cache: { read: cacheRead, write: cacheWrite },
    total,
  };
}

function firstUserText(records: ClaudeRecord[]): string | null {
  for (const record of records) {
    if (record.type !== "user" && record.message?.role !== "user") continue;
    const blocks = blocksOf(record.message?.content);
    const text = blocks
      .filter((block) => block.type === "text" && typeof block.text === "string")
      .map((block) => String(block.text))
      .join("\n")
      .trim();
    if (text) return text;
  }
  return null;
}

function extractHeadInfo(records: ClaudeRecord[]) {
  const info = {
    sessionId: null as string | null,
    cwd: null as string | null,
    timestamp: null as number | null,
    summary: null as string | null,
    customTitle: null as string | null,
    version: null as string | null,
    gitBranch: null as string | null,
    model: null as string | null,
  };
  for (const record of records) {
    if (!info.sessionId && typeof record.sessionId === "string" && record.sessionId) {
      info.sessionId = record.sessionId;
    }
    if (!info.cwd && typeof record.cwd === "string" && record.cwd) info.cwd = record.cwd;
    if (info.timestamp === null) info.timestamp = parseTimestamp(record.timestamp);
    if (record.type === "summary" && typeof record.summary === "string" && record.summary.trim()) {
      info.summary = record.summary.trim();
    }
    if (
      record.type === "custom-title" &&
      typeof record.customTitle === "string" &&
      record.customTitle.trim()
    ) {
      info.customTitle = record.customTitle.trim();
    }
    if (!info.version && typeof record.version === "string") info.version = record.version;
    if (!info.gitBranch && typeof record.gitBranch === "string") info.gitBranch = record.gitBranch;
    if (
      !info.model &&
      record.type === "assistant" &&
      typeof record.message?.model === "string" &&
      record.message.model
    ) {
      info.model = record.message.model;
    }
  }
  return info;
}

function looksLikeClaudeRecords(records: ClaudeRecord[]): boolean {
  return records.slice(0, 30).some((record) => {
    const type = record.type;
    const known =
      type === "user" ||
      type === "assistant" ||
      type === "summary" ||
      type === "system" ||
      type === "custom-title";
    if (!known) return false;
    if (typeof record.sessionId === "string" && record.sessionId) return true;
    if (
      typeof record.uuid === "string" &&
      record.uuid &&
      Object.prototype.hasOwnProperty.call(record, "parentUuid")
    ) {
      return true;
    }
    return type === "summary" && typeof record.leafUuid === "string";
  });
}

function parentSessionFromParts(parts: string[]): string | null {
  const index = parts.lastIndexOf("subagents");
  if (index > 0 && parts[index - 1]) return parts[index - 1];
  return null;
}

function buildClaudeEntry(
  root: string,
  filePath: string,
  records: ClaudeRecord[],
  mtimeMs: number,
): ClaudeEntry | null {
  if (!records.length) return null;
  const parts = relative(root, filePath).split(sep);
  const fileName = parts[parts.length - 1] ?? "";
  const projectDirName = parts[0] ?? "claude-code";
  const isSubagentFile = fileName.startsWith("agent-");
  const info = extractHeadInfo(records);
  const fallbackId = fileName.replace(/\.jsonl$/, "");
  const agentPart = isSubagentFile ? fileName.replace(/^agent-/, "").replace(/\.jsonl$/, "") : null;
  const parentId = isSubagentFile
    ? (parentSessionFromParts(parts) ??
      (info.sessionId && info.sessionId !== fallbackId ? info.sessionId : null))
    : null;
  const id = isSubagentFile
    ? parentId
      ? `${parentId}:agent:${agentPart}`
      : `agent:${agentPart}`
    : (info.sessionId ?? fallbackId);
  if (!id) return null;
  const cwd = info.cwd;
  const projectId = cwd ?? projectDirName;
  const sourceText = firstUserText(records);
  const createdAt = info.timestamp ?? (Number.isFinite(mtimeMs) ? Math.floor(mtimeMs) : null);
  const updatedAt = Number.isFinite(mtimeMs) ? Math.floor(mtimeMs) : createdAt;
  const meta = isSubagentFile ? readJsonFile(filePath.replace(/\.jsonl$/, ".meta.json")) : null;
  const metaTask =
    typeof meta?.description === "string"
      ? meta.description
      : typeof meta?.task === "string"
        ? meta.task
        : null;
  const metaAgent =
    typeof meta?.agentType === "string"
      ? meta.agentType
      : typeof meta?.agent_type === "string"
        ? meta.agent_type
        : typeof meta?.subagent_type === "string"
          ? meta.subagent_type
          : null;
  let title: string;
  if (isSubagentFile) {
    if (metaTask) {
      title = `${metaAgent ?? "subagent"}: ${firstLine(metaTask, 80)}`;
    } else if (info.customTitle) {
      title = info.customTitle;
    } else if (sourceText) {
      title = firstLine(sourceText, 90);
    } else {
      title = `Subagent ${agentPart}`;
    }
  } else {
    title =
      info.customTitle ?? info.summary ?? (sourceText ? firstLine(sourceText, 90) : fallbackId);
  }
  const summary = sourceText ? sourceText.slice(0, 240) : null;
  const vendorMeta: JsonObject = {};
  if (info.version) vendorMeta.version = info.version;
  if (info.gitBranch) vendorMeta.gitBranch = info.gitBranch;
  if (info.model) vendorMeta.model = info.model;
  if (info.customTitle) vendorMeta.customTitle = info.customTitle;
  if (meta) Object.assign(vendorMeta, meta);
  if (isSubagentFile) {
    if (metaAgent) vendorMeta.agentType = metaAgent;
    if (metaTask) vendorMeta.description = metaTask;
  }
  const session: Session = {
    id,
    projectId,
    parentId,
    vendor: "claude-code",
    title,
    summary,
    directory: cwd,
    createdAt,
    updatedAt,
    sourcePath: filePath,
    vendorMeta: Object.keys(vendorMeta).length ? vendorMeta : undefined,
    raw: { projectDirName, fileName, subagent: isSubagentFile },
  };
  return {
    id,
    projectId,
    parentId,
    title,
    summary,
    directory: cwd,
    createdAt,
    updatedAt,
    sourcePath: filePath,
    vendorMeta: session.vendorMeta,
    session,
    branchKind: isSubagentFile ? "file" : "main",
    mtimeMs,
  };
}

function handleClaudeToolResult(
  ctx: ClaudeParseContext,
  block: ClaudeBlock,
  recordKey: string,
  blockIndex: number,
  ts: number | null,
  messageRaw: JsonObject,
): void {
  const callId = typeof block.tool_use_id === "string" ? block.tool_use_id : null;
  const { output, content } = claudeToolOutput(block.content);
  const status = block.is_error === true ? "error" : "completed";
  const existing = callId ? ctx.toolParts.get(callId) : undefined;
  if (existing) {
    const existingState =
      existing.state && typeof existing.state === "object" ? existing.state : {};
    existing.output = output;
    existing.content = content;
    existing.status = status;
    existing.executed = true;
    existing.state = { ...existingState, status, output, content };
    if (block.is_error) existing.error = output;
    return;
  }
  const part: ToolPart = {
    id: claudePartId(ctx.sessionId, recordKey, blockIndex),
    type: "tool",
    callId,
    name: "tool",
    input: {},
    output,
    content,
    status,
    executed: true,
    state: { status, output, content },
    raw: sanitizeBlock(block),
  };
  ctx.messages.push({
    id: `${ctx.sessionId}:${recordKey}:tool:${blockIndex}`,
    sessionId: ctx.sessionId,
    ordinal: ctx.messages.length,
    createdAt: ts,
    updatedAt: ts,
    role: "tool",
    kind: "message",
    parts: [part],
    raw: messageRaw,
  });
}

function handleClaudeUserRecord(
  ctx: ClaudeParseContext,
  record: ClaudeRecord,
  recordKey: string,
  ts: number | null,
): void {
  const message = record.message;
  if (!message) return;
  const blocks = blocksOf(message.content);
  const parts: Part[] = [];
  const messageRaw = sanitizeClaudeMessage(message);
  blocks.forEach((block, blockIndex) => {
    if (block.type === "tool_result") {
      handleClaudeToolResult(ctx, block, recordKey, blockIndex, ts, messageRaw);
      return;
    }
    if (block.type === "image") {
      parts.push(claudeImagePart(ctx.sessionId, recordKey, block, blockIndex));
      return;
    }
    const partId = claudePartId(ctx.sessionId, recordKey, blockIndex);
    if (block.type === "text" || block.type === "input_text") {
      if (typeof block.text === "string" && block.text) {
        parts.push({ id: partId, type: "text", text: block.text });
      }
      return;
    }
    parts.push({
      id: partId,
      type: block.type ?? "control",
      ...(typeof block.text === "string" ? { text: block.text } : {}),
      raw: sanitizeBlock(block),
    } as Part);
  });
  if (!parts.length) return;
  const isMeta = record.isMeta === true;
  ctx.messages.push({
    id: `${ctx.sessionId}:${recordKey}`,
    sessionId: ctx.sessionId,
    ordinal: ctx.messages.length,
    createdAt: ts,
    updatedAt: ts,
    role: isMeta ? "system" : "user",
    kind: isMeta ? "system" : "message",
    parts,
    raw: messageRaw,
  });
}

function handleClaudeAssistantRecord(
  ctx: ClaudeParseContext,
  record: ClaudeRecord,
  recordKey: string,
  ts: number | null,
): void {
  const message = record.message;
  if (!message) return;
  const blocks = blocksOf(message.content);
  const parts: Part[] = [];
  blocks.forEach((block, blockIndex) => {
    const partId = claudePartId(ctx.sessionId, recordKey, blockIndex);
    if (block.type === "text") {
      if (typeof block.text === "string")
        parts.push({ id: partId, type: "text", text: block.text });
      return;
    }
    if (block.type === "thinking") {
      const text =
        typeof block.thinking === "string"
          ? block.thinking
          : typeof block.text === "string"
            ? block.text
            : "";
      parts.push({ id: partId, type: "reasoning", text, raw: sanitizeBlock(block) });
      return;
    }
    if (block.type === "redacted_thinking") {
      parts.push({
        id: partId,
        type: "reasoning",
        text: "[redacted thinking]",
        raw: sanitizeBlock(block),
      });
      return;
    }
    if (block.type === "tool_use") {
      const callId = typeof block.id === "string" ? block.id : null;
      const input = block.input ?? {};
      const part: ToolPart = {
        id: partId,
        type: "tool",
        callId,
        name: typeof block.name === "string" ? block.name : "unknown",
        input,
        output: undefined,
        status: "pending",
        state: { status: "pending", input },
        raw: sanitizeBlock(block),
      };
      parts.push(part);
      if (callId) ctx.toolParts.set(callId, part);
      return;
    }
    if (block.type === "image") {
      parts.push(claudeImagePart(ctx.sessionId, recordKey, block, blockIndex));
      return;
    }
    if (typeof block.text === "string") {
      parts.push({ id: partId, type: "text", text: block.text, raw: sanitizeBlock(block) });
    } else {
      parts.push({ id: partId, type: block.type ?? "control", raw: sanitizeBlock(block) } as Part);
    }
  });
  if (!parts.length) return;
  const modelId = typeof message.model === "string" && message.model ? message.model : null;
  const providerId =
    typeof message.provider === "string" && message.provider
      ? message.provider
      : modelId
        ? "anthropic"
        : null;
  const usage =
    message.usage && typeof message.usage === "object" && !Array.isArray(message.usage)
      ? (message.usage as JsonObject)
      : null;
  const tokens = claudeTokens(usage);
  const cost =
    typeof record.costUSD === "number"
      ? record.costUSD
      : typeof record.cost_usd === "number"
        ? record.cost_usd
        : typeof message.cost === "number"
          ? message.cost
          : null;
  const apiId = typeof message.id === "string" && message.id ? message.id : null;
  const previous = ctx.messages[ctx.messages.length - 1];
  if (
    apiId &&
    previous &&
    previous.role === "assistant" &&
    previous.kind === "message" &&
    previous.vendorMeta?.apiMessageId === apiId
  ) {
    previous.parts.push(...parts);
    if (ts !== null) previous.updatedAt = ts;
    if (modelId) previous.modelId = modelId;
    if (providerId) previous.providerId = providerId;
    if (usage) {
      previous.tokens = tokens;
      previous.usage = usage;
    }
    if (cost !== null) previous.cost = cost;
    return;
  }
  ctx.messages.push({
    id: `${ctx.sessionId}:${recordKey}`,
    sessionId: ctx.sessionId,
    ordinal: ctx.messages.length,
    createdAt: ts,
    updatedAt: ts,
    role: "assistant",
    kind: "message",
    modelId,
    providerId,
    agent: typeof record.agentId === "string" ? record.agentId : null,
    cost,
    tokens,
    usage,
    parts,
    vendorMeta: apiId ? { apiMessageId: apiId } : undefined,
    raw: sanitizeClaudeMessage(message),
  });
}

function handleClaudeCompaction(
  record: ClaudeRecord,
  sessionId: string,
  ts: number | null,
  ordinal: number,
): Message {
  const raw = sanitizeRecord(record);
  const summary =
    typeof record.summary === "string" && record.summary.trim()
      ? record.summary.trim()
      : typeof record.content === "string" && record.content.trim()
        ? record.content.trim()
        : "Conversation compacted";
  return {
    id: record.uuid ?? `${sessionId}:compaction:${ordinal}`,
    sessionId,
    ordinal,
    createdAt: ts,
    updatedAt: ts,
    role: "system",
    kind: "compaction",
    parts: [
      {
        id: `${record.uuid ?? ordinal}:compaction`,
        type: "compaction",
        summary,
        text: summary,
        raw,
      },
    ],
    raw,
  };
}

function normalizeClaudeRecords(records: ClaudeRecord[], sessionId: string): Message[] {
  const ctx: ClaudeParseContext = { sessionId, messages: [], toolParts: new Map() };
  records.forEach((record, index) => {
    const type =
      typeof record.type === "string" ? record.type : (record.message?.role as string | undefined);
    const ts = parseTimestamp(record.timestamp);
    const key = recordKeyFor(record, index);
    if (type === "user") {
      handleClaudeUserRecord(ctx, record, key, ts);
    } else if (type === "assistant") {
      handleClaudeAssistantRecord(ctx, record, key, ts);
    } else if (type === "system" && record.subtype === "compact_boundary") {
      ctx.messages.push(handleClaudeCompaction(record, sessionId, ts, ctx.messages.length));
    }
  });
  ctx.messages.forEach((message, index) => {
    message.ordinal = index;
  });
  return ctx.messages;
}

function collectClaudeEvents(records: ClaudeRecord[], sessionId: string): SessionEvent[] {
  const events: SessionEvent[] = [];
  records.forEach((record, index) => {
    const type = typeof record.type === "string" ? record.type : "unknown";
    if (type === "user" || type === "assistant") return;
    let kind = type;
    if (type === "system") {
      kind =
        typeof record.subtype === "string" && record.subtype
          ? `system:${record.subtype}`
          : "system";
    } else if (type === "custom-title") {
      kind = "custom_title";
    }
    events.push({
      id: typeof record.uuid === "string" ? record.uuid : `${sessionId}:evt:${index}`,
      sessionId,
      ordinal: events.length,
      kind,
      createdAt: parseTimestamp(record.timestamp),
      data: sanitizeRecord(record),
      vendorMeta: { type },
    });
  });
  return events;
}

function buildClaudeTree(records: ClaudeRecord[]): ClaudeTree {
  const keyed: Array<{ key: string; record: ClaudeRecord; index: number }> = [];
  records.forEach((record, index) => {
    if (typeof record.uuid === "string" && record.uuid) {
      keyed.push({ key: record.uuid, record, index });
    }
  });
  if (!keyed.length) {
    return { path: records, mainIds: new Set(), leaves: [], byKey: new Map() };
  }
  const byKey = new Map<string, ClaudeRecord>();
  const children = new Map<string, string[]>();
  for (const item of keyed) {
    byKey.set(item.key, item.record);
    const parent = typeof item.record.parentUuid === "string" ? item.record.parentUuid : "";
    const list = children.get(parent);
    if (list) list.push(item.key);
    else children.set(parent, [item.key]);
  }
  const leafKeys = keyed
    .filter((item) => !(children.get(item.key)?.length ?? 0))
    .sort((a, b) => a.index - b.index);
  const leafKey = (leafKeys[leafKeys.length - 1] ?? keyed[keyed.length - 1]).key;
  const pathItems: ClaudeRecord[] = [];
  const mainIds = new Set<string>();
  const seen = new Set<string>();
  let currentKey: string | null = leafKey;
  while (currentKey && !seen.has(currentKey)) {
    seen.add(currentKey);
    const record = byKey.get(currentKey);
    if (!record) break;
    pathItems.push(record);
    mainIds.add(currentKey);
    currentKey = typeof record.parentUuid === "string" ? record.parentUuid : null;
  }
  pathItems.reverse();
  const leaves = leafKeys
    .filter((item) => !mainIds.has(item.key))
    .map((item) => ({ key: item.key, record: item.record }));
  return { path: pathItems, mainIds, leaves, byKey };
}

function buildClaudeBranches(
  records: ClaudeRecord[],
  sessionId: string,
  tree: ClaudeTree,
): SessionBranch[] {
  const branches: SessionBranch[] = [];
  for (const leaf of tree.leaves) {
    const pathRev: ClaudeRecord[] = [];
    const seen = new Set<string>();
    let currentKey: string | null = leaf.key;
    while (currentKey && !seen.has(currentKey)) {
      if (tree.mainIds.has(currentKey)) break;
      seen.add(currentKey);
      const record = tree.byKey.get(currentKey);
      if (!record) break;
      pathRev.push(record);
      currentKey = typeof record.parentUuid === "string" ? record.parentUuid : null;
    }
    if (!pathRev.length) continue;
    pathRev.reverse();
    const messages = normalizeClaudeRecords(pathRev, sessionId);
    if (!messages.length) continue;
    branches.push({
      id: leaf.key,
      leafId: leaf.key,
      createdAt: parseTimestamp(pathRev[0]?.timestamp),
      eventCount: pathRev.length,
      messages,
    });
  }
  return branches;
}

function sidechainGroupKey(record: ClaudeRecord): string {
  return typeof record.agentId === "string" && record.agentId ? record.agentId : "sidechain";
}

function resolveClaudeRoot(path: string): string | null {
  const raw = String(path ?? "").trim();
  if (!raw || !existsSync(raw)) return null;
  let stats;
  try {
    stats = statSync(raw);
  } catch {
    return null;
  }
  if (!stats.isDirectory()) return null;
  const nested = join(raw, "projects");
  try {
    if (existsSync(nested) && statSync(nested).isDirectory()) return nested;
  } catch {
    /* ignore */
  }
  return raw;
}

function walkClaudeFiles(root: string): string[] {
  const files: string[] = [];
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
      if (entry.isDirectory()) {
        if (entry.name === "memory" || entry.name === "debug" || entry.name === "cache") continue;
        stack.push(full);
      } else if (entry.isFile() && entry.name.endsWith(".jsonl")) {
        files.push(full);
      }
    }
  }
  return files.sort();
}

function looksLikeClaudeDirectory(path: string): boolean {
  const root = resolveClaudeRoot(path);
  if (!root) return false;
  const stack = [root];
  let inspected = 0;
  while (stack.length && inspected < 400) {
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
      if (entry.isDirectory()) {
        if (entry.name === "memory" || entry.name === "debug" || entry.name === "cache") continue;
        stack.push(full);
        continue;
      }
      if (!entry.isFile() || !entry.name.endsWith(".jsonl")) continue;
      inspected++;
      if (looksLikeClaudeRecords(parseRecords(readHead(full, 8192)))) return true;
      if (inspected >= 400) return false;
    }
  }
  return false;
}

export class ClaudeCodeSessionStore implements SessionStore {
  readonly id = "claude-code";
  readonly label = "Claude Code";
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

  private readonly root: string;
  private entriesById = new Map<string, ClaudeEntry>();
  private projectMap = new Map<string, Project>();
  private indexed = false;
  private fileCache = new Map<string, { mtimeMs: number; records: ClaudeRecord[] }>();
  private parsedCache = new Map<string, ParsedSession>();
  private searchCache = new Map<string, { mtimeMs: number; user: string; assistant: string }>();
  private sidechainScanned = new Set<string>();

  constructor(source: SourceDescriptor) {
    this.source = source;
    const root = resolveClaudeRoot(source.path);
    if (!root) {
      throw new StoreError(`Claude Code sessions directory not found at: ${source.path}`, 400);
    }
    this.root = root;
  }

  private registerEntryProjects(pending: ClaudeEntry[]): void {
    const pendingById = new Map<string, ClaudeEntry>();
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
      const worktree = entry.projectId;
      if (!existing) {
        this.projectMap.set(entry.projectId, {
          id: entry.projectId,
          name: pathBasename(worktree),
          worktree,
          iconColor: null,
          createdAt: entry.createdAt,
          updatedAt: entry.updatedAt,
          raw: { id: entry.projectId, worktree, name: pathBasename(worktree) },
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
    const pending: ClaudeEntry[] = [];
    for (const filePath of walkClaudeFiles(this.root)) {
      let mtimeMs = 0;
      try {
        mtimeMs = statSync(filePath).mtimeMs;
      } catch {
        continue;
      }
      const records = parseRecords(readHead(filePath));
      if (!looksLikeClaudeRecords(records)) continue;
      const entry = buildClaudeEntry(this.root, filePath, records, mtimeMs);
      if (entry) pending.push(entry);
    }
    this.registerEntryProjects(pending);
  }

  private fileRecordsFor(entry: ClaudeEntry): ClaudeRecord[] {
    const cached = this.fileCache.get(entry.sourcePath);
    if (cached && cached.mtimeMs === entry.mtimeMs) return cached.records;
    let records: ClaudeRecord[] = [];
    try {
      records = parseRecords(readFileSync(entry.sourcePath, "utf8"));
    } catch {
      records = [];
    }
    this.fileCache.set(entry.sourcePath, { mtimeMs: entry.mtimeMs, records });
    return records;
  }

  private recordsForEntry(entry: ClaudeEntry): ClaudeRecord[] {
    const all = this.fileRecordsFor(entry);
    if (entry.branchKind === "main") return all.filter((record) => !record.isSidechain);
    if (entry.branchKind === "sidechain") {
      return all.filter(
        (record) => record.isSidechain && sidechainGroupKey(record) === entry.sidechainGroup,
      );
    }
    return all;
  }

  private ensureSidechainEntries(mainEntry: ClaudeEntry): void {
    if (this.sidechainScanned.has(mainEntry.id)) return;
    this.sidechainScanned.add(mainEntry.id);
    if (mainEntry.branchKind !== "main") return;
    const all = this.fileRecordsFor(mainEntry);
    const groups = new Map<string, ClaudeRecord[]>();
    for (const record of all) {
      if (!record.isSidechain) continue;
      const key = sidechainGroupKey(record);
      const list = groups.get(key);
      if (list) list.push(record);
      else groups.set(key, [record]);
    }
    for (const [key, records] of groups) {
      const id = `${mainEntry.id}:sidechain:${key}`;
      if (this.entriesById.has(id)) continue;
      const info = extractHeadInfo(records);
      const sourceText = firstUserText(records);
      const title = sourceText ? firstLine(sourceText, 90) : `Subagent ${key}`;
      const summary = sourceText ? sourceText.slice(0, 240) : null;
      const createdAt = info.timestamp ?? mainEntry.createdAt;
      const updatedAt = mainEntry.updatedAt;
      const vendorMeta: JsonObject = {
        ...mainEntry.session.vendorMeta,
        agentId: key,
        embedded: true,
      };
      const session: Session = {
        id,
        projectId: mainEntry.projectId,
        parentId: mainEntry.id,
        vendor: "claude-code",
        title,
        summary,
        directory: mainEntry.directory,
        createdAt,
        updatedAt,
        sourcePath: mainEntry.sourcePath,
        vendorMeta,
        raw: { sidechain: true, group: key },
      };
      const entry: ClaudeEntry = {
        id,
        projectId: mainEntry.projectId,
        parentId: mainEntry.id,
        title,
        summary,
        directory: mainEntry.directory,
        createdAt,
        updatedAt,
        sourcePath: mainEntry.sourcePath,
        vendorMeta,
        session,
        branchKind: "sidechain",
        sidechainGroup: key,
        mtimeMs: mainEntry.mtimeMs,
      };
      this.entriesById.set(id, entry);
    }
  }

  private parsedFor(entry: ClaudeEntry): ParsedSession {
    const cached = this.parsedCache.get(entry.id);
    if (cached && cached.mtimeMs === entry.mtimeMs) return cached;
    const records = this.recordsForEntry(entry);
    const tree = buildClaudeTree(records);
    const messages = normalizeClaudeRecords(tree.path, entry.id);
    const events = collectClaudeEvents(records, entry.id);
    const branches = buildClaudeBranches(records, entry.id, tree);
    const parsed: ParsedSession = { mtimeMs: entry.mtimeMs, messages, events, branches };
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
    this.sidechainScanned.clear();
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

  private searchableFor(entry: ClaudeEntry): { user: string; assistant: string } {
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

  async getEntry(sessionId: string): Promise<ClaudeEntry | null> {
    this.ensureIndex();
    const existing = this.entriesById.get(sessionId);
    if (existing) return existing;
    const marker = ":sidechain:";
    const index = sessionId.lastIndexOf(marker);
    if (index > 0) {
      const parent = this.entriesById.get(sessionId.slice(0, index));
      if (parent) {
        this.ensureSidechainEntries(parent);
        return this.entriesById.get(sessionId) ?? null;
      }
    }
    return null;
  }

  async getSession(sessionId: string): Promise<Session | null> {
    const entry = await this.getEntry(sessionId);
    if (!entry) return null;
    const parsed = this.parsedFor(entry);
    return { ...entry.session, branches: parsed.branches.length ? parsed.branches : undefined };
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
    const entry = await this.getEntry(sessionId);
    if (!entry) return [];
    this.ensureSidechainEntries(entry);
    return Array.from(this.entriesById.values())
      .filter((candidate) => candidate.parentId === sessionId)
      .map((candidate) => candidate.session)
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
    const session: Session = {
      ...entry.session,
      branches: parsed.branches.length ? parsed.branches : undefined,
    };
    return {
      session,
      events: parsed.events,
      messages: parsed.messages,
      branches: parsed.branches,
      subagents,
    };
  }

  async getPartImage(partId: string): Promise<ImagePayload | null> {
    const pieces = partId.split("::");
    if (pieces.length !== 3) return null;
    const [sessionId, recordKey, indexRaw] = pieces;
    const blockIndex = Number(indexRaw);
    if (!sessionId || !recordKey || !Number.isInteger(blockIndex) || blockIndex < 0) return null;
    const entry = await this.getEntry(sessionId);
    if (!entry) return null;
    const records = this.recordsForEntry(entry);
    let record: ClaudeRecord | undefined;
    if (/^r\d+$/.test(recordKey)) {
      record = records[Number(recordKey.slice(1))];
    } else {
      record = records.find((item) => typeof item.uuid === "string" && item.uuid === recordKey);
    }
    if (!record?.message) return null;
    const block = blocksOf(record.message.content)[blockIndex];
    if (!block || block.type !== "image") return null;
    const source =
      block.source && typeof block.source === "object" && !Array.isArray(block.source)
        ? (block.source as JsonObject)
        : {};
    if (typeof source.data === "string" && source.data) {
      const mime = typeof source.media_type === "string" ? source.media_type : "image/png";
      return dataUriToImage(`data:${mime};base64,${source.data}`);
    }
    if (typeof source.url === "string" && source.url.startsWith("data:image")) {
      return dataUriToImage(source.url);
    }
    return null;
  }

  entriesList(): Session[] {
    this.ensureIndex();
    return Array.from(this.entriesById.values()).map((entry) => entry.session);
  }
}

export const claudeCodeAdapter: AdapterDefinition = {
  vendor: "claude-code",
  label: "Claude Code",
  kind: "directory",
  description:
    "Claude Code project transcripts (JSONL with UUID parent links and subagent sidechains)",
  aliases: ["claude_code", "claudecode"],
  detect(source) {
    if (source.kind !== "directory" && source.kind !== "jsonl-dir" && source.kind !== "custom") {
      return false;
    }
    return looksLikeClaudeDirectory(source.path);
  },
  open(context) {
    return new ClaudeCodeSessionStore(context.source);
  },
};
