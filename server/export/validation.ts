import type { ImportValidationMode, DecodeOptions } from "../core/ports";
import { StoreError } from "../core/registry";
import type {
  CanonicalEvent,
  CanonicalMessage,
  CanonicalPart,
  CanonicalProject,
  CanonicalSession,
  JsonObject,
  ValidationIssue,
} from "../core/types";

export type QuarantinedLine = {
  line: number;
  raw: string;
  reason: string;
};

export type ParsedJsonl = {
  records: JsonObject[];
  issues: ValidationIssue[];
  quarantined: QuarantinedLine[];
};

export type ParsedSessionEntry = {
  session: CanonicalSession;
  events: CanonicalEvent[];
  messages: CanonicalMessage[];
  issues: ValidationIssue[];
  quarantined: QuarantinedLine[];
};

export function resolveValidationMode(options?: DecodeOptions): ImportValidationMode {
  return options?.validationMode === "strict" ? "strict" : "tolerant";
}

export function decodeUtf8Loose(bytes: Uint8Array): string {
  return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
}

export function issue(
  severity: ValidationIssue["severity"],
  code: string,
  message: string,
  extra?: Partial<ValidationIssue>,
): ValidationIssue {
  return { severity, code, message, ...(extra ?? {}) };
}

export function parseJsonlText(
  text: string,
  options: { source: string; mode: ImportValidationMode; sessionId?: string },
): ParsedJsonl {
  const records: JsonObject[] = [];
  const issues: ValidationIssue[] = [];
  const quarantined: QuarantinedLine[] = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i];
    if (!raw.trim()) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      if (options.mode === "strict") {
        throw new StoreError(
          `Invalid JSONL in ${options.source} at line ${i + 1}: ${reason}`,
          400,
        );
      }
      quarantined.push({ line: i + 1, raw: raw.slice(0, 1000), reason });
      issues.push(
        issue("warning", "malformed_jsonl_line", `Line ${i + 1} could not be parsed: ${reason}`, {
          entry: options.source,
          line: i + 1,
          sessionId: options.sessionId,
        }),
      );
      continue;
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      if (options.mode === "strict") {
        throw new StoreError(`JSONL line ${i + 1} in ${options.source} is not an object`, 400);
      }
      quarantined.push({ line: i + 1, raw: raw.slice(0, 1000), reason: "Expected JSON object" });
      issues.push(
        issue("warning", "non_object_jsonl_line", `Line ${i + 1} is not a JSON object`, {
          entry: options.source,
          line: i + 1,
          sessionId: options.sessionId,
        }),
      );
      continue;
    }
    records.push(parsed as JsonObject);
  }
  return { records, issues, quarantined };
}

export function quarantinePlaceholderMessage(
  entryPath: string,
  line: number,
  raw: string,
  reason: string,
): CanonicalMessage {
  return {
    type: "message",
    id: `quarantine:${entryPath}:${line}`,
    parentId: null,
    ordinal: -100000 + line,
    role: "system",
    kind: "parse_error",
    createdAt: null,
    updatedAt: null,
    parts: [
      {
        type: "parse_error",
        id: `quarantine-part:${line}`,
        text: "Record could not be parsed",
        vendorMeta: { line, raw: raw.slice(0, 500), reason },
      },
    ],
  };
}

export function normalizeCanonicalPart(
  raw: unknown,
  entryPath: string,
  line: number,
  index: number,
  mode: ImportValidationMode,
  issues: ValidationIssue[],
  sessionId: string,
): CanonicalPart {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    if (mode === "strict") {
      throw new StoreError(`Invalid part at line ${line} in ${entryPath}`, 400);
    }
    issues.push(
      issue("warning", "invalid_part", `Replaced invalid part at line ${line}`, {
        entry: entryPath,
        line,
        sessionId,
      }),
    );
    return {
      type: "parse_error",
      id: `quarantine-part:${entryPath}:${line}:${index}`,
      text: "Record could not be parsed",
    };
  }
  const record = raw as JsonObject;
  const type = typeof record.type === "string" ? record.type : "";
  if (!type) {
    if (mode === "strict") {
      throw new StoreError(`Part missing type at line ${line} in ${entryPath}`, 400);
    }
    issues.push(
      issue("warning", "invalid_part", `Replaced untyped part at line ${line}`, {
        entry: entryPath,
        line,
        sessionId,
      }),
    );
    return {
      type: "parse_error",
      id: `quarantine-part:${entryPath}:${line}:${index}`,
      text: "Record could not be parsed",
    };
  }
  return record as CanonicalPart;
}

export function normalizeCanonicalMessage(
  raw: JsonObject,
  entryPath: string,
  line: number,
  mode: ImportValidationMode,
  issues: ValidationIssue[],
): CanonicalMessage {
  const id = typeof raw.id === "string" && raw.id ? raw.id : `msg-line-${line}`;
  const sessionId = typeof raw.sessionId === "string" ? raw.sessionId : "";
  const partsRaw = Array.isArray(raw.parts) ? raw.parts : [];
  const parts = partsRaw.map((part, index) =>
    normalizeCanonicalPart(part, entryPath, line, index, mode, issues, sessionId),
  );
  const message = {
    ...raw,
    type: "message",
    id,
    parentId: typeof raw.parentId === "string" ? raw.parentId : null,
    ordinal: typeof raw.ordinal === "number" ? raw.ordinal : line - 2,
    role: typeof raw.role === "string" ? raw.role : null,
    kind: typeof raw.kind === "string" ? raw.kind : "message",
    createdAt: typeof raw.createdAt === "string" ? raw.createdAt : null,
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : null,
    parts,
  } as CanonicalMessage;
  return message;
}

export function parseSessionJsonl(
  bytes: Uint8Array,
  entryPath: string,
  modeInput: ImportValidationMode,
): ParsedSessionEntry {
  const mode = modeInput;
  const text = decodeUtf8Loose(bytes);
  const lines = text.split(/\r?\n/);
  const issues: ValidationIssue[] = [];
  const quarantined: QuarantinedLine[] = [];
  const events: CanonicalEvent[] = [];
  const messages: CanonicalMessage[] = [];
  let session: CanonicalSession | null = null;
  let recordCount = 0;

  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i];
    if (!raw.trim()) continue;
    trackLine(raw, i + 1, entryPath, mode, { issues, quarantined, messages });
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      continue;
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) continue;
    const rec = parsed as JsonObject;
    recordCount += 1;
    if (!session) {
      session = parseSessionHeader(rec, entryPath, mode, issues);
      if (!session) return { session: null as unknown as CanonicalSession, events, messages, issues, quarantined };
      continue;
    }
    if (rec.type === "message") {
      messages.push(normalizeCanonicalMessage(rec, entryPath, i + 1, mode, issues));
      continue;
    }
    if (rec.type === "event") {
      events.push(rec as CanonicalEvent);
      continue;
    }
    const reason = `Unknown record type "${String(rec.type ?? "")}"`;
    if (mode === "strict") throw new StoreError(`${reason} at line ${i + 1} in ${entryPath}`, 400);
    issues.push(
      issue("warning", "unknown_record_type", `${reason} at line ${i + 1}`, {
        entry: entryPath,
        line: i + 1,
        sessionId: session.id,
      }),
    );
    messages.push(
      quarantinePlaceholderMessage(entryPath, i + 1, raw.slice(0, 500), reason),
    );
  }
  if (!session || recordCount === 0) {
    throw new StoreError(`Empty session JSONL file: ${entryPath}`, 400);
  }
  events.sort((a, b) => Number(a.ordinal ?? 0) - Number(b.ordinal ?? 0));
  messages.sort((a, b) => Number(a.ordinal ?? 0) - Number(b.ordinal ?? 0));
  return { session, events, messages, issues, quarantined };
}

function trackLine(
  raw: string,
  line: number,
  entryPath: string,
  mode: ImportValidationMode,
  state: {
    issues: ValidationIssue[];
    quarantined: QuarantinedLine[];
    messages: CanonicalMessage[];
  },
): void {
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("Expected JSON object");
    }
    return;
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    if (mode === "strict") {
      throw new StoreError(`Invalid JSONL in ${entryPath} at line ${line}: ${reason}`, 400);
    }
    state.quarantined.push({ line, raw: raw.slice(0, 1000), reason });
    state.issues.push(
      issue("warning", "malformed_jsonl_line", `Line ${line} could not be parsed: ${reason}`, {
        entry: entryPath,
        line,
      }),
    );
    state.messages.push(quarantinePlaceholderMessage(entryPath, line, raw.slice(0, 500), reason));
  }
}

export function parseSessionHeader(
  rec: JsonObject,
  entryPath: string,
  mode: ImportValidationMode,
  issues: ValidationIssue[],
): CanonicalSession {
  if (rec.type !== "session" || typeof rec.id !== "string" || !rec.id) {
    throw new StoreError(`Line 1 of ${entryPath} must be a canonical session record`, 400);
  }
  if (typeof rec.vendor !== "string" || !rec.vendor) {
    if (mode === "strict") {
      throw new StoreError(`Session header missing vendor in ${entryPath}`, 400);
    }
    issues.push(
      issue("warning", "missing_session_vendor", `Session header missing vendor in ${entryPath}`, {
        entry: entryPath,
      }),
    );
    rec.vendor = "unknown";
  }
  return rec as unknown as CanonicalSession;
}

export function parseProjectsJsonl(
  bytes: Uint8Array,
  mode: ImportValidationMode,
): { projects: CanonicalProject[]; issues: ValidationIssue[] } {
  const parsed = parseJsonlText(decodeUtf8Loose(bytes), { source: "projects.jsonl", mode });
  const projects: CanonicalProject[] = [];
  for (let i = 0; i < parsed.records.length; i += 1) {
    const rec = parsed.records[i];
    if (typeof rec.id !== "string" || !rec.id) {
      if (mode === "strict") {
        throw new StoreError(`Invalid project record at line ${i + 1} in projects.jsonl`, 400);
      }
      parsed.issues.push(
        issue("warning", "invalid_project_record", `Skipped invalid project at line ${i + 1}`, {
          entry: "projects.jsonl",
          line: i + 1,
        }),
      );
      continue;
    }
    projects.push(rec as unknown as CanonicalProject);
  }
  return { projects, issues: parsed.issues };
}
