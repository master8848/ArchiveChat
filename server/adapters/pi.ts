import {
  closeSync,
  existsSync,
  openSync,
  readFileSync,
  readSync,
  readdirSync,
  statSync,
  unlinkSync,
} from "node:fs";
import { join, relative, resolve, sep } from "node:path";

import { StoreError } from "../core/registry";
import type { SessionIndex, SessionIndexEntry } from "../core/session-index";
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

type PiBlock = JsonObject & { type?: string };
type PiMessage = JsonObject & {
  role?: string;
  content?: PiBlock[] | string;
  timestamp?: number;
  provider?: string;
  model?: string;
  usage?: JsonObject;
  toolCallId?: string;
  toolName?: string;
  isError?: boolean;
  details?: unknown;
  command?: string;
  output?: string;
  exitCode?: number;
};
type PiEvent = JsonObject & {
  type?: string;
  id?: string;
  parentId?: string | null;
  timestamp?: string;
  message?: PiMessage;
  [key: string]: unknown;
};

type PiEntry = SessionIndexEntry & {
  session: Session;
  slug: string;
  isNested: boolean;
  runId: string | null;
  cwd: string | null;
  mtimeMs: number;
};

type ParsedSession = {
  mtimeMs: number;
  messages: Message[];
  events: SessionEvent[];
  branches: SessionBranch[];
};

const PI_CONTROL_EVENT_TYPES = new Set([
  "session",
  "session_info",
  "model_change",
  "thinking_level_change",
  "compaction",
  "custom",
  "context_edit",
  "branch",
  "branch_summary",
]);

function firstLine(value: string, max = 100): string {
  const line = value.split(/\r?\n/).find((item) => item.trim()) ?? value;
  const trimmed = line.trim();
  return trimmed.length > max ? `${trimmed.slice(0, max - 1)}…` : trimmed;
}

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

function parseJsonLines(text: string): PiEvent[] {
  const events: PiEvent[] = [];
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        events.push(parsed as PiEvent);
      }
    } catch {
      /* ignore malformed lines */
    }
  }
  return events;
}

function blocksFrom(value: PiBlock[] | string | undefined): PiBlock[] {
  if (Array.isArray(value)) return value.filter((item) => item && typeof item === "object");
  if (typeof value === "string" && value) return [{ type: "text", text: value }];
  return [];
}

function textFromBlocks(blocks: PiBlock[]): string {
  return blocks
    .filter((block) => block.type === "text" && typeof block.text === "string")
    .map((block) => String(block.text))
    .join("\n");
}

function sanitizeBlock(block: PiBlock): JsonObject {
  const copy: JsonObject = { ...block };
  if (copy.type === "image" && typeof copy.data === "string") {
    copy.data = "[base64-image]";
  }
  return copy;
}

function sanitizeMessageRaw(message: PiMessage): JsonObject {
  const copy: JsonObject = { ...message };
  delete copy.content;
  return copy;
}

function contentToOutput(content: PiBlock[] | string | undefined): unknown {
  const blocks = blocksFrom(content);
  if (blocks.length === 1 && blocks[0].type === "text" && typeof blocks[0].text === "string") {
    return blocks[0].text;
  }
  const texts = blocks
    .filter((block) => block.type === "text" && typeof block.text === "string")
    .map((block) => String(block.text));
  if (texts.length && texts.length === blocks.length) return texts.join("\n");
  return blocks.map((block) => sanitizeBlock(block));
}

function compactionMessage(
  event: PiEvent,
  sessionId: string,
  ordinal: number,
  eventTs: number | null,
): Message {
  const summary = typeof event.summary === "string" ? event.summary : "";
  return {
    id: event.id ?? `${sessionId}:compaction:${ordinal}`,
    sessionId,
    ordinal,
    createdAt: eventTs,
    updatedAt: eventTs,
    role: "system",
    kind: "compaction",
    parts: [
      {
        id: `${event.id ?? ordinal}:compaction`,
        type: "compaction",
        summary,
        text: summary,
        raw: event,
      },
    ],
    raw: event,
  };
}

function toolResultMessage(
  event: PiEvent,
  message: PiMessage,
  blocks: PiBlock[],
  sessionId: string,
  ordinal: number,
  eventTs: number | null,
  toolParts: Map<string, ToolPart>,
): Message | null {
  const callId = typeof message.toolCallId === "string" ? message.toolCallId : null;
  const toolName = typeof message.toolName === "string" ? message.toolName : "unknown";
  const output = contentToOutput(message.content);
  const status = message.isError ? "error" : "completed";
  const content = Array.isArray(message.content)
    ? message.content.map((block) => sanitizeBlock(block))
    : blocks.map((block) => sanitizeBlock(block));
  const existing = callId ? toolParts.get(callId) : undefined;
  if (existing) {
    const existingState = existing.state && typeof existing.state === "object" ? existing.state : {};
    existing.output = output;
    existing.content = content;
    existing.status = status;
    existing.executed = true;
    existing.state = { ...existingState, status, output, content };
    (existing as Record<string, unknown>).durationMs =
      typeof (message as JsonObject).durationMs === "number"
        ? (message as JsonObject).durationMs
        : undefined;
    if (message.details !== undefined) {
      (existing as Record<string, unknown>).details = message.details;
    }
    if (message.isError) (existing as Record<string, unknown>).isError = true;
    return null;
  }
  const createdAt = (typeof message.timestamp === "number" ? message.timestamp : eventTs) ?? eventTs;
  return {
    id: event.id ?? `${sessionId}:tool:${ordinal}`,
    sessionId,
    ordinal,
    createdAt,
    updatedAt: createdAt,
    role: "tool",
    kind: "message",
    modelId: null,
    providerId: null,
    parts: [
      {
        id: `${event.id ?? ordinal}:tool`,
        type: "tool",
        callId,
        name: toolName,
        input: {},
        output,
        status,
        content,
        executed: true,
        state: { status, output, content },
        raw: sanitizeMessageRaw(message),
      },
    ],
    raw: sanitizeMessageRaw(message),
  };
}

function bashExecutionMessage(
  event: PiEvent,
  message: PiMessage,
  sessionId: string,
  ordinal: number,
  eventTs: number | null,
): Message {
  const exitCode = typeof message.exitCode === "number" ? message.exitCode : undefined;
  const status = exitCode !== undefined && exitCode !== 0 ? "error" : "completed";
  const command = typeof message.command === "string" ? message.command : "";
  const output = typeof message.output === "string" ? message.output : "";
  const createdAt = (typeof message.timestamp === "number" ? message.timestamp : eventTs) ?? eventTs;
  return {
    id: event.id ?? `${sessionId}:bash:${ordinal}`,
    sessionId,
    ordinal,
    createdAt,
    updatedAt: createdAt,
    role: "bashExecution",
    kind: "message",
    parts: [
      {
        id: `${event.id ?? ordinal}:bash`,
        type: "tool",
        callId: null,
        name: "bash",
        input: { command },
        output,
        status,
        content: [{ type: "text", text: output }],
        executed: true,
        state: { status, input: { command }, output },
        raw: sanitizeMessageRaw(message),
      } as Part,
    ],
    raw: sanitizeMessageRaw(message),
  };
}

function partsFromPiBlocks(
  blocks: PiBlock[],
  event: PiEvent,
  sessionId: string,
  ordinal: number,
  toolParts: Map<string, ToolPart>,
): Part[] {
  const parts: Part[] = [];
  blocks.forEach((block, index) => {
    const blockType = String(block.type ?? "text");
    const partId = `${event.id ?? ordinal}:${index}`;
    if (blockType === "text") {
      parts.push({ id: partId, type: "text", text: typeof block.text === "string" ? block.text : "", raw: block });
      return;
    }
    if (blockType === "thinking") {
      parts.push({
        id: partId,
        type: "reasoning",
        text:
          typeof block.thinking === "string"
            ? block.thinking
            : typeof block.text === "string"
              ? block.text
              : "",
        raw: block,
      });
      return;
    }
    if (blockType === "toolCall") {
      const callId = typeof block.id === "string" ? block.id : null;
      const input = block.arguments ?? block.input ?? {};
      const part: ToolPart = {
        id: partId,
        type: "tool",
        callId,
        name: typeof block.name === "string" ? block.name : "unknown",
        input,
        output: undefined,
        status: "pending",
        state: { status: "pending", input },
        raw: block,
      };
      parts.push(part);
      if (callId) toolParts.set(callId, part);
      return;
    }
    if (blockType === "image") {
      const mime = typeof block.mimeType === "string" ? block.mimeType : "image/png";
      parts.push({
        id: `${sessionId}::${event.id ?? ordinal}::${index}`,
        type: "file",
        filename: typeof block.filename === "string" ? block.filename : `image-${index}`,
        mime,
        mimeType: mime,
        hasImage: true,
        raw: { ...sanitizeBlock(block), mimeType: mime },
      });
      return;
    }
    const sanitized = sanitizeBlock(block);
    parts.push({ ...sanitized, id: partId, type: blockType, raw: sanitized } as Part);
  });
  return parts;
}

function standardPiMessage(
  event: PiEvent,
  message: PiMessage,
  blocks: PiBlock[],
  sessionId: string,
  ordinal: number,
  eventTs: number | null,
  toolParts: Map<string, ToolPart>,
  modelId: string | null,
  providerId: string | null,
): Message {
  const role = typeof message.role === "string" ? message.role : "unknown";
  const createdAt = (typeof message.timestamp === "number" ? message.timestamp : eventTs) ?? eventTs;
  const parts = partsFromPiBlocks(blocks, event, sessionId, ordinal, toolParts);
  if (!parts.length && role === "system" && message.sections && typeof message.sections === "object") {
    const sections = message.sections as JsonObject;
    const text = Object.values(sections)
      .filter((value): value is string => typeof value === "string" && value.trim().length > 0)
      .join("\n\n");
    if (text) parts.push({ id: `${event.id ?? ordinal}:system`, type: "text", text });
  }
  const usage =
    message.usage && typeof message.usage === "object" && !Array.isArray(message.usage)
      ? (message.usage as JsonObject)
      : null;
  const usageCost = usage?.cost;
  let cost: number | null = null;
  if (typeof usageCost === "number") cost = usageCost;
  else if (usageCost && typeof usageCost === "object" && !Array.isArray(usageCost)) {
    const total = (usageCost as JsonObject).total;
    if (typeof total === "number") cost = total;
  }
  const resolvedModel =
    typeof message.model === "string" && message.model
      ? message.model
      : role === "assistant"
        ? modelId
        : null;
  const resolvedProvider =
    typeof message.provider === "string" && message.provider
      ? message.provider
      : role === "assistant"
        ? providerId
        : null;
  const tokens = usage
    ? {
        input: usage.input ?? 0,
        output: usage.output ?? 0,
        reasoning: usage.reasoning ?? undefined,
        cache: { read: usage.cacheRead ?? 0, write: usage.cacheWrite ?? 0 },
        total: usage.totalTokens ?? undefined,
      }
    : null;
  return {
    id: event.id ?? `${sessionId}:msg:${ordinal}`,
    sessionId,
    ordinal,
    createdAt,
    updatedAt: createdAt,
    role,
    kind: role === "system" ? "system" : "message",
    modelId: resolvedModel,
    providerId: resolvedProvider,
    agent: null,
    cost,
    tokens,
    parts,
    raw: sanitizeMessageRaw(message),
  };
}

function normalizeEvents(events: PiEvent[], sessionId: string): Message[] {
  const messages: Message[] = [];
  const toolParts = new Map<string, ToolPart>();
  let modelId: string | null = null;
  let providerId: string | null = null;

  for (const event of events) {
    const type = event.type;
    const eventTs = parseTimestamp(event.timestamp);
    if (type === "model_change") {
      if (typeof event.modelId === "string") modelId = event.modelId;
      if (typeof event.provider === "string") providerId = event.provider;
      continue;
    }
    if (type === "compaction") {
      messages.push(compactionMessage(event, sessionId, messages.length, eventTs));
      continue;
    }
    if (type !== "message") continue;

    const message = event.message ?? {};
    const role = typeof message.role === "string" ? message.role : "unknown";
    const blocks = blocksFrom(message.content);
    if (role === "toolResult") {
      const msg = toolResultMessage(event, message, blocks, sessionId, messages.length, eventTs, toolParts);
      if (msg) messages.push(msg);
      continue;
    }
    if (role === "bashExecution") {
      messages.push(bashExecutionMessage(event, message, sessionId, messages.length, eventTs));
      continue;
    }
    messages.push(
      standardPiMessage(event, message, blocks, sessionId, messages.length, eventTs, toolParts, modelId, providerId),
    );
  }

  messages.forEach((message, index) => {
    message.ordinal = index;
  });
  return messages;
}

function sessionEventsFromPi(events: PiEvent[], sessionId: string): SessionEvent[] {
  const sessionEvents: SessionEvent[] = [];
  const childCounts = new Map<string, number>();
  for (const event of events) {
    const parentId = typeof event.parentId === "string" ? event.parentId : null;
    if (parentId) childCounts.set(parentId, (childCounts.get(parentId) ?? 0) + 1);
  }
  const branchParents = new Set<string>();
  for (const [parentId, count] of childCounts) {
    if (count > 1) branchParents.add(parentId);
  }

  for (const event of events) {
    const type = typeof event.type === "string" ? event.type : "unknown";
    const eventTs = parseTimestamp(event.timestamp);
    const isSystemMessage = type === "message" && event.message?.role === "system";
    const isBranchChild =
      typeof event.parentId === "string" && branchParents.has(event.parentId);
    if (PI_CONTROL_EVENT_TYPES.has(type) || type !== "message" || isSystemMessage) {
      const data: JsonObject = isSystemMessage && event.message ? sanitizeMessageRaw(event.message) : { ...event };
      sessionEvents.push({
        id: typeof event.id === "string" ? event.id : `${sessionId}:evt:${sessionEvents.length}`,
        sessionId,
        ordinal: sessionEvents.length,
        kind: isSystemMessage ? "system" : type,
        createdAt: eventTs,
        data,
        vendorMeta: {
          type,
          parentId: typeof event.parentId === "string" ? event.parentId : null,
          ...(isBranchChild ? { branchPoint: true } : {}),
        },
      });
    } else if (isBranchChild) {
      sessionEvents.push({
        id: `${event.id ?? sessionEvents.length}:branch`,
        sessionId,
        ordinal: sessionEvents.length,
        kind: "branch",
        createdAt: eventTs,
        data: {
          parentId: event.parentId ?? null,
          eventId: event.id ?? null,
        },
        vendorMeta: { branchPoint: true },
      });
    }
  }
  return sessionEvents;
}

function mainPath(events: PiEvent[]): { path: PiEvent[]; mainIds: Set<string>; leaves: PiEvent[] } {
  const byId = new Map<string, PiEvent>();
  for (const event of events) {
    if (typeof event.id === "string" && event.id && event.type !== "session") {
      byId.set(event.id, event);
    }
  }
  const children = new Map<string, PiEvent[]>();
  for (const event of byId.values()) {
    const parent = typeof event.parentId === "string" ? event.parentId : "";
    const list = children.get(parent);
    if (list) list.push(event);
    else children.set(parent, [event]);
  }
  let leaf: PiEvent | undefined;
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i];
    if (typeof event.id === "string" && byId.has(event.id)) {
      leaf = event;
      break;
    }
  }
  const path: PiEvent[] = [];
  const mainIds = new Set<string>();
  let current: PiEvent | undefined = leaf;
  const seen = new Set<string>();
  while (current && typeof current.id === "string" && !seen.has(current.id)) {
    seen.add(current.id);
    path.push(current);
    mainIds.add(current.id);
    const parentId = typeof current.parentId === "string" ? current.parentId : null;
    current = parentId ? byId.get(parentId) : undefined;
  }
  path.reverse();

  const leaves: PiEvent[] = [];
  for (const event of byId.values()) {
    if (typeof event.id !== "string") continue;
    const kids = children.get(event.id) ?? [];
    if (!kids.length && !mainIds.has(event.id)) leaves.push(event);
  }
  return { path, mainIds, leaves };
}

function buildBranches(
  events: PiEvent[],
  sessionId: string,
  mainIds: Set<string>,
  mainLeafId: string | null,
): SessionBranch[] {
  const { leaves } = mainPath(events);
  const byId = new Map<string, PiEvent>();
  for (const event of events) {
    if (typeof event.id === "string" && event.id && event.type !== "session")
      byId.set(event.id, event);
  }
  const branches: SessionBranch[] = [];
  for (const leaf of leaves) {
    if (!leaf.id || leaf.id === mainLeafId) continue;
    const path: PiEvent[] = [];
    let current: PiEvent | undefined = leaf;
    const seen = new Set<string>();
    while (current && current.id && !seen.has(current.id)) {
      if (mainIds.has(current.id)) break;
      seen.add(current.id);
      path.push(current);
      const parentId: string | null =
        typeof current.parentId === "string" ? current.parentId : null;
      current = parentId ? byId.get(parentId) : undefined;
    }
    if (!path.length) continue;
    path.reverse();
    const messages = normalizeEvents(path, sessionId);
    if (!messages.length) continue;
    branches.push({
      id: leaf.id,
      leafId: leaf.id,
      createdAt: parseTimestamp(path[0]?.timestamp),
      eventCount: path.length,
      messages,
    });
  }
  return branches;
}

function extractHeadInfo(text: string) {
  const result = {
    sessionId: null as string | null,
    cwd: null as string | null,
    timestamp: null as number | null,
    title: null as string | null,
    firstUserText: null as string | null,
  };
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || !trimmed.endsWith("}")) continue;
    let parsed: PiEvent;
    try {
      parsed = JSON.parse(trimmed) as PiEvent;
    } catch {
      continue;
    }
    if (parsed.type === "session") {
      if (typeof parsed.id === "string") result.sessionId = parsed.id;
      if (typeof parsed.cwd === "string") result.cwd = parsed.cwd;
      const ts = parseTimestamp(parsed.timestamp);
      if (ts) result.timestamp = ts;
    } else if (parsed.type === "session_info") {
      if (typeof parsed.name === "string" && parsed.name.trim()) result.title = parsed.name.trim();
    } else if (
      parsed.type === "message" &&
      parsed.message?.role === "user" &&
      !result.firstUserText
    ) {
      const textValue = textFromBlocks(blocksFrom(parsed.message.content));
      if (textValue.trim()) result.firstUserText = textValue.trim();
    }
  }
  return result;
}

function walkJsonl(root: string): string[] {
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
      if (entry.name === ".DS_Store") continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) stack.push(full);
      else if (entry.isFile() && entry.name.endsWith(".jsonl")) files.push(full);
    }
  }
  return files;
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

function resolveSubagentMeta(
  root: string,
  slug: string,
  parts: string[],
): { parentId: string | null; runId: string | null; meta: JsonObject | null } {
  const parentDir = parts[1] ?? "";
  const underscore = parentDir.indexOf("_");
  const parentId =
    underscore >= 0 && underscore + 1 < parentDir.length ? parentDir.slice(underscore + 1) : null;
  const runId = parts[2] ?? null;
  let meta: JsonObject | null = null;
  if (runId) {
    const metaDir = join(root, slug, "subagent-artifacts");
    if (existsSync(metaDir)) {
      try {
        const metaFile = readdirSync(metaDir).find(
          (name) => name.startsWith(`${runId}_`) && name.endsWith("_meta.json"),
        );
        if (metaFile) meta = readJsonFile(join(metaDir, metaFile));
      } catch {
        /* ignore */
      }
    }
  }
  return { parentId, runId, meta };
}

function buildPiEntry(root: string, filePath: string): PiEntry | null {
  const rel = relative(root, filePath);
  const parts = rel.split(/[\\/]/);
  if (!parts.length) return null;
  const slug = parts[0];
  const isNested = parts.length > 2;
  const fileName = parts[parts.length - 1];
  const info = extractHeadInfo(readHead(filePath));
  let mtimeMs = 0;
  try {
    mtimeMs = statSync(filePath).mtimeMs;
  } catch {
    /* ignore */
  }
  const idFromFile = fileName.replace(/\.jsonl$/, "").replace(/^.*?_/, "");
  const sessionId = info.sessionId ?? (idFromFile || fileName);
  const createdAt = info.timestamp ?? (Number.isFinite(mtimeMs) ? Math.floor(mtimeMs) : null);
  const updatedAt = Number.isFinite(mtimeMs) ? Math.floor(mtimeMs) : createdAt;
  const { parentId, runId, meta } = isNested
    ? resolveSubagentMeta(root, slug, parts)
    : { parentId: null, runId: null, meta: null };
  const cwd = info.cwd ?? null;
  const ownProjectId = cwd ?? slug;
  let title = info.title;
  let summary = info.firstUserText ? info.firstUserText.slice(0, 240) : null;
  if (isNested) {
    const metaAgent = typeof meta?.agent === "string" ? meta.agent : null;
    const metaTask = typeof meta?.task === "string" ? meta.task : null;
    if (metaTask) {
      title = `${metaAgent ?? "subagent"}: ${firstLine(metaTask, 80)}`;
      if (!summary) summary = metaTask.slice(0, 240);
    } else if (!title) {
      title = `Subagent ${runId ?? sessionId.slice(0, 8)}`;
    }
  }
  if (!title) {
    title = info.firstUserText ? firstLine(info.firstUserText, 90) : fileName.replace(/\.jsonl$/, "");
  }
  const vendorMeta: JsonObject = {};
  if (meta) Object.assign(vendorMeta, meta);
  if (runId) vendorMeta.runId = runId;
  const session: Session = {
    id: sessionId,
    projectId: ownProjectId,
    parentId,
    vendor: "pi",
    title,
    summary,
    directory: cwd,
    createdAt,
    updatedAt,
    sourcePath: filePath,
    vendorMeta: Object.keys(vendorMeta).length ? vendorMeta : undefined,
    raw: { slug, nested: isNested },
  };
  return {
    id: sessionId,
    projectId: ownProjectId,
    parentId,
    title,
    summary,
    directory: cwd,
    createdAt,
    updatedAt,
    sourcePath: filePath,
    vendorMeta: session.vendorMeta,
    session,
    slug,
    isNested,
    runId,
    cwd,
    mtimeMs,
  };
}

export class PiSessionStore implements SessionStore, SessionIndex<PiEntry> {
  readonly id = "pi";
  readonly label = "Pi coding agent";
  readonly kind = "jsonl-dir" as const;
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
    evict: true,
  };

  private readonly root: string;
  private entriesById = new Map<string, PiEntry>();
  private projectMap = new Map<string, Project>();
  private indexed = false;
  private eventCache = new Map<string, { mtimeMs: number; events: PiEvent[] }>();
  private parsedCache = new Map<string, ParsedSession>();
  private searchCache = new Map<string, { mtimeMs: number; user: string; assistant: string }>();

  constructor(source: SourceDescriptor) {
    this.source = source;
    this.root = source.path;
    if (!existsSync(this.root)) {
      throw new StoreError(`Pi sessions directory not found at: ${this.root}`, 400);
    }
  }

  private registerEntryProjects(pending: PiEntry[]): void {
    const byId = new Map<string, PiEntry>();
    for (const entry of pending) byId.set(entry.id, entry);
    for (const entry of pending) {
      if (entry.parentId) {
        const parent = byId.get(entry.parentId);
        if (parent) {
          entry.projectId = parent.projectId;
          entry.session.projectId = parent.projectId;
        }
      }
    }
    for (const entry of pending) {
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
    const pending: PiEntry[] = [];
    for (const filePath of walkJsonl(this.root)) {
      const entry = buildPiEntry(this.root, filePath);
      if (entry) pending.push(entry);
    }
    this.registerEntryProjects(pending);
  }

  private eventsFor(entry: PiEntry): PiEvent[] {
    const cached = this.eventCache.get(entry.id);
    if (cached && cached.mtimeMs === entry.mtimeMs) return cached.events;
    let text: string;
    try {
      text = readFileSync(entry.sourcePath, "utf8");
    } catch {
      text = "";
    }
    const events = parseJsonLines(text);
    this.eventCache.set(entry.id, { mtimeMs: entry.mtimeMs, events });
    this.parsedCache.delete(entry.id);
    this.searchCache.delete(entry.id);
    return events;
  }

  private parsedFor(entry: PiEntry): ParsedSession {
    const cached = this.parsedCache.get(entry.id);
    if (cached && cached.mtimeMs === entry.mtimeMs) return cached;
    const events = this.eventsFor(entry);
    const { path, mainIds } = mainPath(events);
    const messages = normalizeEvents(path, entry.id);
    const sessionEvents = sessionEventsFromPi(events, entry.id);
    const mainLeafId =
      typeof path[path.length - 1]?.id === "string" ? String(path[path.length - 1].id) : null;
    const branches = buildBranches(events, entry.id, mainIds, mainLeafId);
    const parsed: ParsedSession = { mtimeMs: entry.mtimeMs, messages, events: sessionEvents, branches };
    this.parsedCache.set(entry.id, parsed);
    return parsed;
  }

  async refresh(): Promise<void> {
    this.indexed = false;
    this.entriesById.clear();
    this.projectMap.clear();
    this.eventCache.clear();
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
      .filter((entry) => !entry.parentId && (projectId === undefined || entry.projectId === projectId))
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

  private searchableFor(entry: PiEntry): { user: string; assistant: string } {
    const cached = this.searchCache.get(entry.id);
    if (cached && cached.mtimeMs === entry.mtimeMs) return cached;
    const events = this.eventsFor(entry);
    const userParts: string[] = [];
    const assistantParts: string[] = [];
    for (const event of events) {
      if (event.type !== "message") continue;
      const message = event.message;
      if (!message) continue;
      const blocks = blocksFrom(message.content);
      if (message.role === "user") {
        const text = textFromBlocks(blocks);
        if (text) userParts.push(text);
      } else if (message.role === "assistant") {
        for (const block of blocks) {
          if (block.type === "text" && typeof block.text === "string")
            assistantParts.push(block.text);
          else if (block.type === "thinking" && typeof block.thinking === "string")
            assistantParts.push(block.thinking);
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

  async getEntry(sessionId: string): Promise<PiEntry | null> {
    this.ensureIndex();
    return this.entriesById.get(sessionId) ?? null;
  }

  async getSession(sessionId: string): Promise<Session | null> {
    const entry = await this.getEntry(sessionId);
    if (!entry) return null;
    const parsed = this.parsedFor(entry);
    return {
      ...entry.session,
      branches: parsed.branches.length ? parsed.branches : undefined,
    };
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


  async evictSessions(
    sessionIds: string[],
    options?: { includeSubagents?: boolean },
  ): Promise<{ evicted: string[]; failed: Array<{ sessionId: string; error: string }> }> {
    this.ensureIndex();
    const includeSubagents = options?.includeSubagents !== false;
    const evicted: string[] = [];
    const failed: Array<{ sessionId: string; error: string }> = [];
    const rootResolved = resolve(this.root);
    for (const rootId of sessionIds) {
      try {
        const rootEntry = this.entriesById.get(rootId);
        if (!rootEntry) {
          failed.push({ sessionId: rootId, error: "Session not found" });
          continue;
        }
        const tree = new Set<PiEntry>([rootEntry]);
        if (includeSubagents) {
          const queue = [rootEntry];
          while (queue.length) {
            const current = queue.shift() as PiEntry;
            for (const candidate of this.entriesById.values()) {
              if (candidate.parentId !== current.id || tree.has(candidate)) continue;
              tree.add(candidate);
              queue.push(candidate);
            }
          }
        }
        const files = Array.from(tree).map((entry) => resolve(entry.sourcePath));
        for (const file of files) {
          if (!file.startsWith(`${rootResolved}${sep}`)) {
            throw new Error("Session file escapes Pi root directory");
          }
        }
        for (const file of files) {
          try {
            unlinkSync(file);
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
          }
        }
        for (const entry of tree) {
          this.entriesById.delete(entry.id);
          this.eventCache.delete(entry.id);
          this.parsedCache.delete(entry.id);
          this.searchCache.delete(entry.id);
        }
        evicted.push(rootId);
      } catch (error) {
        failed.push({
          sessionId: rootId,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
    if (evicted.length) await this.refresh();
    return { evicted, failed };
  }

  async getPartImage(partId: string): Promise<ImagePayload | null> {
    const [sessionId, eventId, indexRaw] = partId.split("::");
    if (!sessionId || !eventId || indexRaw === undefined) return null;
    const entry = await this.getEntry(sessionId);
    if (!entry) return null;
    const events = this.eventsFor(entry);
    const event = events.find((item) => item.id === eventId);
    if (!event?.message) return null;
    const blocks = blocksFrom(event.message.content);
    const block = blocks[Number(indexRaw)];
    if (!block || block.type !== "image") return null;
    const data = typeof block.data === "string" ? block.data : null;
    if (!data) return null;
    const mime = typeof block.mimeType === "string" ? block.mimeType : "image/png";
    return dataUriToImage(`data:${mime};base64,${data}`);
  }

  entriesList(): Session[] {
    this.ensureIndex();
    return Array.from(this.entriesById.values()).map((entry) => entry.session);
  }
}

function looksLikePiDirectory(path: string): boolean {
  if (!existsSync(path)) return false;
  try {
    const stats = statSync(path);
    if (!stats.isDirectory()) return false;
    const entries = readdirSync(path, { withFileTypes: true });
    if (!entries.some((entry) => entry.isDirectory())) return false;
    const stack = [path];
    let inspected = 0;
    while (stack.length && inspected < 200) {
      const dir = stack.pop() as string;
      let list;
      try {
        list = readdirSync(dir, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const entry of list) {
        inspected++;
        if (entry.isFile() && entry.name.endsWith(".jsonl")) {
          const head = readHead(join(dir, entry.name), 4096);
          if (/"type"\s*:\s*"session"/.test(head) && /"version"\s*:/.test(head)) return true;
        } else if (entry.isDirectory() && inspected < 100) {
          if (entry.name === "subagent-artifacts" || entry.name.startsWith("--")) continue;
        }
      }
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const projectDir = join(path, entry.name);
      try {
        const children = readdirSync(projectDir, { withFileTypes: true });
        for (const child of children) {
          if (!child.isFile() || !child.name.endsWith(".jsonl")) continue;
          const head = readHead(join(projectDir, child.name), 4096);
          if (/"type"\s*:\s*"session"/.test(head) && /"version"\s*:/.test(head)) return true;
        }
      } catch {
        /* ignore */
      }
    }
  } catch {
    /* ignore */
  }
  return false;
}

export const piAdapter: AdapterDefinition = {
  vendor: "pi",
  label: "Pi coding agent",
  kind: "jsonl-dir",
  description: "Pi JSONL append-only session tree directory",
  aliases: ["pi-agent", "pi-coding-agent"],
  detect(source) {
    if (source.kind !== "jsonl-dir" && source.kind !== "directory" && source.kind !== "custom")
      return false;
    return looksLikePiDirectory(source.path);
  },
  open(context) {
    return new PiSessionStore(context.source);
  },
};
