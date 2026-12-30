import type { ImportValidationMode } from "../core/ports";
import { StoreError } from "../core/registry";
import type {
  CanonicalEvent,
  CanonicalMessage,
  CanonicalProject,
  CanonicalSession,
  JsonObject,
  ValidationIssue,
} from "../core/types";
import {
  issue,
  normalizeCanonicalMessage,
  parseSessionHeader,
  quarantinePlaceholderMessage,
  type QuarantinedLine,
} from "./validation";

export const DEFAULT_MAX_LINE_BYTES = 64 * 1024 * 1024;

export type JsonlSource =
  | AsyncIterable<Uint8Array>
  | ReadableStream<Uint8Array>
  | Uint8Array;

export type JsonlLine = {
  line: number;
  raw: string;
};

export type JsonlLineOptions = {
  source: string;
  maxLineBytes?: number;
  signal?: AbortSignal;
};

const utf8Loose = new TextDecoder("utf-8", { fatal: false });

function concatBytes(chunks: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const chunk of chunks) total += chunk.byteLength;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

async function* chunkStream(
  source: JsonlSource,
  signal?: AbortSignal,
): AsyncGenerator<Uint8Array> {
  if (source instanceof Uint8Array) {
    if (signal?.aborted) return;
    if (source.byteLength > 0) yield source;
    return;
  }
  if (typeof (source as ReadableStream<Uint8Array>).getReader === "function") {
    const reader = (source as ReadableStream<Uint8Array>).getReader();
    try {
      while (true) {
        if (signal?.aborted) return;
        const { done, value } = await reader.read();
        if (done) break;
        if (value && value.byteLength > 0) yield value;
      }
    } finally {
      reader.releaseLock();
    }
    return;
  }
  for await (const chunk of source as AsyncIterable<Uint8Array>) {
    if (signal?.aborted) return;
    if (!chunk || chunk.byteLength === 0) continue;
    yield chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk);
  }
}

function decodeLine(bytes: Uint8Array): string {
  let end = bytes.byteLength;
  if (end > 0 && bytes[end - 1] === 0x0d) end -= 1;
  return utf8Loose.decode(bytes.subarray(0, end));
}

export async function* iterJsonlLines(
  source: JsonlSource,
  opts: JsonlLineOptions,
): AsyncGenerator<JsonlLine, void, void> {
  const maxLineBytes = opts.maxLineBytes && opts.maxLineBytes > 0 ? opts.maxLineBytes : DEFAULT_MAX_LINE_BYTES;
  let lineNo = 0;
  let pending: Uint8Array[] = [];
  let pendingBytes = 0;

  const flushLine = (tail: Uint8Array): JsonlLine | null => {
    const total = pendingBytes + tail.byteLength;
    if (total > maxLineBytes) {
      throw new StoreError(
        `JSONL line ${lineNo} in ${opts.source} exceeds maxLineBytes (${maxLineBytes})`,
        400,
      );
    }
    const bytes =
      pending.length === 0
        ? tail
        : pendingBytes === 0
          ? tail
          : concatBytes([...pending, tail]);
    pending = [];
    pendingBytes = 0;
    const raw = decodeLine(bytes);
    if (!raw.trim()) return null;
    return { line: lineNo, raw };
  };

  for await (const chunk of chunkStream(source, opts.signal)) {
    let start = 0;
    for (let i = 0; i < chunk.byteLength; i += 1) {
      if (chunk[i] !== 0x0a) continue;
      lineNo += 1;
      const segment = chunk.subarray(start, i);
      const emitted = flushLine(segment);
      if (emitted) yield emitted;
      start = i + 1;
    }
    const rest = chunk.subarray(start);
    if (rest.byteLength > 0) {
      pendingBytes += rest.byteLength;
      if (pendingBytes > maxLineBytes) {
        throw new StoreError(
          `JSONL line ${lineNo + 1} in ${opts.source} exceeds maxLineBytes (${maxLineBytes})`,
          400,
        );
      }
      pending.push(rest.slice());
    }
  }

  if (pendingBytes > 0 || pending.length > 0) {
    lineNo += 1;
    const emitted = flushLine(new Uint8Array(0));
    if (emitted) yield emitted;
  }
}

export type SessionStreamRecord =
  | { kind: "session"; line: number; session: CanonicalSession }
  | { kind: "message"; line: number; message: CanonicalMessage }
  | { kind: "event"; line: number; event: CanonicalEvent };

export type SessionStreamResult = {
  session: CanonicalSession | null;
  issues: ValidationIssue[];
  quarantined: QuarantinedLine[];
  recordCount: number;
  messageCount: number;
  eventCount: number;
};

export type SessionStreamOptions = {
  maxLineBytes?: number;
  signal?: AbortSignal;
};

export async function streamSessionJsonl(
  source: JsonlSource,
  entryPath: string,
  mode: ImportValidationMode,
  onRecord?: (record: SessionStreamRecord) => void | Promise<void>,
  opts?: SessionStreamOptions,
): Promise<SessionStreamResult> {
  const issues: ValidationIssue[] = [];
  const quarantined: QuarantinedLine[] = [];
  let session: CanonicalSession | null = null;
  let recordCount = 0;
  let messageCount = 0;
  let eventCount = 0;

  for await (const { line, raw } of iterJsonlLines(source, {
    source: entryPath,
    maxLineBytes: opts?.maxLineBytes,
    signal: opts?.signal,
  })) {
    let parsed: JsonObject | null = null;
    try {
      const value = JSON.parse(raw);
      if (!value || typeof value !== "object" || Array.isArray(value)) {
        throw new Error("Expected JSON object");
      }
      parsed = value as JsonObject;
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      if (mode === "strict") {
        throw new StoreError(
          `Invalid JSONL in ${entryPath} at line ${line}: ${reason}`,
          400,
        );
      }
      quarantined.push({ line, raw: raw.slice(0, 1000), reason });
      issues.push(
        issue("warning", "malformed_jsonl_line", `Line ${line} could not be parsed: ${reason}`, {
          entry: entryPath,
          line,
        }),
      );
      const placeholder = quarantinePlaceholderMessage(
        entryPath,
        line,
        raw.slice(0, 500),
        reason,
      );
      messageCount += 1;
      await onRecord?.({ kind: "message", line, message: placeholder });
      continue;
    }

    recordCount += 1;
    const rec = parsed;
    if (!session) {
      session = parseSessionHeader(rec, entryPath, mode, issues);
      await onRecord?.({ kind: "session", line, session });
      continue;
    }
    if (rec.type === "message") {
      const message = normalizeCanonicalMessage(rec, entryPath, line, mode, issues);
      messageCount += 1;
      await onRecord?.({ kind: "message", line, message });
      continue;
    }
    if (rec.type === "event") {
      eventCount += 1;
      await onRecord?.({ kind: "event", line, event: rec as CanonicalEvent });
      continue;
    }
    const reason = `Unknown record type "${String(rec.type ?? "")}"`;
    if (mode === "strict") {
      throw new StoreError(`${reason} at line ${line} in ${entryPath}`, 400);
    }
    issues.push(
      issue("warning", "unknown_record_type", `${reason} at line ${line}`, {
        entry: entryPath,
        line,
        sessionId: session.id,
      }),
    );
    const placeholder = quarantinePlaceholderMessage(
      entryPath,
      line,
      raw.slice(0, 500),
      reason,
    );
    messageCount += 1;
    await onRecord?.({ kind: "message", line, message: placeholder });
  }

  if (!session || recordCount === 0) {
    throw new StoreError(`Empty session JSONL file: ${entryPath}`, 400);
  }
  return { session, issues, quarantined, recordCount, messageCount, eventCount };
}

export type ProjectsStreamOptions = {
  maxLineBytes?: number;
  signal?: AbortSignal;
  onProject?: (project: CanonicalProject) => void | Promise<void>;
};

export async function parseProjectsJsonlStream(
  source: JsonlSource,
  mode: ImportValidationMode,
  opts?: ProjectsStreamOptions,
): Promise<{ projects: CanonicalProject[]; issues: ValidationIssue[] }> {
  const projects: CanonicalProject[] = [];
  const issues: ValidationIssue[] = [];

  for await (const { line, raw } of iterJsonlLines(source, {
    source: "projects.jsonl",
    maxLineBytes: opts?.maxLineBytes,
    signal: opts?.signal,
  })) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      if (mode === "strict") {
        throw new StoreError(
          `Invalid JSONL in projects.jsonl at line ${line}: ${reason}`,
          400,
        );
      }
      issues.push(
        issue("warning", "malformed_jsonl_line", `Line ${line} could not be parsed: ${reason}`, {
          entry: "projects.jsonl",
          line,
        }),
      );
      continue;
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      if (mode === "strict") {
        throw new StoreError(`JSONL line ${line} in projects.jsonl is not an object`, 400);
      }
      issues.push(
        issue("warning", "non_object_jsonl_line", `Line ${line} is not a JSON object`, {
          entry: "projects.jsonl",
          line,
        }),
      );
      continue;
    }
    const rec = parsed as JsonObject;
    if (typeof rec.id !== "string" || !rec.id) {
      if (mode === "strict") {
        throw new StoreError(`Invalid project record at line ${line} in projects.jsonl`, 400);
      }
      issues.push(
        issue("warning", "invalid_project_record", `Skipped invalid project at line ${line}`, {
          entry: "projects.jsonl",
          line,
        }),
      );
      continue;
    }
    const project = rec as unknown as CanonicalProject;
    projects.push(project);
    await opts?.onProject?.(project);
  }

  return { projects, issues };
}
