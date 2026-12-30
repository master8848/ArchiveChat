import { Reader } from "protobufjs";

import type { JsonObject, PayloadCodec } from "../core/types";

export type AgyToolCall = {
  callId: string | null;
  name: string;
  input: unknown;
};

export type AgyDecodedStep = {
  ok: boolean;
  error?: string;
  codecVersion: number;
  stepType: number | null;
  status: number | null;
  statusLabel: string;
  timestamp: number | null;
  kind: "user" | "assistant" | "tool" | "control" | "unknown";
  text?: string;
  reasoning?: string;
  toolCalls?: AgyToolCall[];
  output?: unknown;
  summary?: string | null;
  action?: string | null;
  raw?: JsonObject;
};

export type DecodedStep = AgyDecodedStep;

type ProtoField = {
  no: number;
  wire: number;
  value: number | Uint8Array;
};

const MAX_PROTO_DEPTH = 8;
const CONTROL_STEP_TYPES = new Set([17, 23, 90, 98, 101]);

function readVarintNumber(reader: Reader): number | null {
  try {
    const val = reader.uint64();
    if (typeof val === "number") return val;
    const high = val.high >>> 0;
    const low = val.low >>> 0;
    return high * 2 ** 32 + low;
  } catch {
    return null;
  }
}

export function parseProtoFields(bytes: Uint8Array, depth = 0): ProtoField[] {
  if (depth > MAX_PROTO_DEPTH || !bytes.length) return [];
  const fields: ProtoField[] = [];
  const reader = Reader.create(bytes);
  while (reader.pos < reader.len) {
    let tag: number;
    try {
      tag = reader.uint32();
    } catch {
      break;
    }
    const no = tag >>> 3;
    const wire = tag & 7;
    if (no <= 0) break;
    if (wire === 0) {
      const value = readVarintNumber(reader);
      if (value === null) break;
      fields.push({ no, wire, value });
    } else if (wire === 1) {
      if (reader.pos + 8 > reader.len) break;
      fields.push({ no, wire, value: reader.buf.slice(reader.pos, reader.pos + 8) });
      reader.pos += 8;
    } else if (wire === 2) {
      let length: number;
      try {
        length = reader.uint32();
      } catch {
        break;
      }
      if (length < 0 || reader.pos + length > reader.len) break;
      fields.push({ no, wire, value: reader.buf.slice(reader.pos, reader.pos + length) });
      reader.pos += length;
    } else if (wire === 5) {
      if (reader.pos + 4 > reader.len) break;
      fields.push({ no, wire, value: reader.buf.slice(reader.pos, reader.pos + 4) });
      reader.pos += 4;
    } else {
      break;
    }
  }
  return fields;
}

function tryDecodeUtf8(bytes: Uint8Array): string | null {
  if (!bytes.length) return null;
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
  if (!text.length) return null;
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    if (code === 9 || code === 10 || code === 13) continue;
    if (code < 32 || code === 0x7f || code === 0xfffd) return null;
  }
  return text;
}

function fieldBytes(fields: ProtoField[], no: number): Uint8Array[] {
  return fields
    .filter((field) => field.no === no && field.wire === 2 && field.value instanceof Uint8Array)
    .map((field) => field.value as Uint8Array);
}

function fieldString(fields: ProtoField[], no: number): string | null {
  for (const bytes of fieldBytes(fields, no)) {
    const text = tryDecodeUtf8(bytes);
    if (text !== null) return text;
  }
  return null;
}

function fieldVarint(fields: ProtoField[], no: number): number | null {
  const field = fields.find((item) => item.no === no && item.wire === 0);
  return field ? Number(field.value) : null;
}

function decodeTimestamp(bytes: Uint8Array): number | null {
  const fields = parseProtoFields(bytes);
  const seconds = fieldVarint(fields, 1);
  if (seconds === null) return null;
  const nanos = fieldVarint(fields, 2) ?? 0;
  if (seconds > 1e11) return seconds + Math.round(nanos / 1e6);
  return seconds * 1000 + Math.round(nanos / 1_000_000);
}

function tryParseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

function decodeToolCallMessage(bytes: Uint8Array): AgyToolCall {
  const fields = parseProtoFields(bytes);
  const callId = fieldString(fields, 1);
  const name = fieldString(fields, 2) ?? fieldString(fields, 9) ?? "unknown";
  const argsText = fieldString(fields, 3);
  let input: unknown = argsText;
  if (argsText) {
    input = tryParseJson(argsText);
  } else {
    const structured = fieldBytes(fields, 4);
    if (structured.length) {
      const raw = tryDecodeUtf8(structured[0]);
      if (raw) input = tryParseJson(raw);
    }
  }
  return { callId, name, input };
}

function collectPrintableStrings(bytes: Uint8Array, depth = 0, results: string[] = []): string[] {
  if (depth > 6 || results.length > 200) return results;
  const asText = tryDecodeUtf8(bytes);
  if (asText !== null && asText.trim().length > 0) {
    if (asText.length >= 2) results.push(asText);
    return results;
  }
  const fields = parseProtoFields(bytes, depth);
  if (!fields.length) return results;
  for (const field of fields) {
    if (field.value instanceof Uint8Array) {
      collectPrintableStrings(field.value, depth + 1, results);
    }
  }
  return results;
}

function extractGenericOutput(payloadFields: ProtoField[], toolCalls: AgyToolCall[]): unknown {
  const candidates: string[] = [];
  const ignored = new Set<string>();
  for (const call of toolCalls) {
    if (call.name) ignored.add(call.name);
    if (call.callId) ignored.add(call.callId);
    if (typeof call.input === "string") ignored.add(call.input);
    else if (call.input !== undefined) {
      try {
        ignored.add(JSON.stringify(call.input));
      } catch {
        // ignore non-serializable input
      }
    }
  }
  for (const field of payloadFields) {
    if (!(field.value instanceof Uint8Array)) continue;
    for (const text of collectPrintableStrings(field.value)) {
      const trimmed = text.trim();
      if (trimmed.length > 1 && !ignored.has(trimmed)) candidates.push(trimmed);
    }
  }
  const unique = Array.from(new Set(candidates));
  if (!unique.length) return undefined;
  if (unique.length === 1) return unique[0];
  unique.sort((a, b) => b.length - a.length);
  return unique[0].length >= 20 ? unique[0] : unique.join("\n");
}

function statusLabel(status: number | null): string {
  switch (status) {
    case 0:
    case 1:
      return "pending";
    case 2:
      return "running";
    case 3:
      return "completed";
    case 4:
    case 6:
    case 7:
      return "error";
    case 5:
      return "waiting";
    case 8:
      return "canceled";
    case 9:
      return "halted";
    case 10:
      return "invalid";
    case 11:
      return "cleared";
    default:
      return status === null ? "pending" : `status_${status}`;
  }
}

function parseStepMetadata(top: ProtoField[]): {
  timestamp: number | null;
  summary: string | null;
  action: string | null;
  toolCalls: AgyToolCall[];
} {
  let timestamp: number | null = null;
  let summary: string | null = null;
  let action: string | null = null;
  const toolCalls: AgyToolCall[] = [];
  const metadataMessage = fieldBytes(top, 5)[0];
  if (metadataMessage) {
    const metaFields = parseProtoFields(metadataMessage);
    const timestampMessage = fieldBytes(metaFields, 1)[0];
    if (timestampMessage) timestamp = decodeTimestamp(timestampMessage);
    for (const callBytes of fieldBytes(metaFields, 4)) {
      toolCalls.push(decodeToolCallMessage(callBytes));
    }
    summary = fieldString(metaFields, 30);
    action = fieldString(metaFields, 31);
  }
  return { timestamp, summary, action, toolCalls };
}

function decodeUserStep(top: ProtoField[], result: AgyDecodedStep): AgyDecodedStep {
  const userPayload = fieldBytes(top, 19)[0];
  if (!userPayload) return { ...result, kind: "user", text: "" };
  const fields = parseProtoFields(userPayload);
  let text = fieldString(fields, 2) ?? "";
  if (!text) {
    const nested = fieldBytes(fields, 3)[0];
    if (nested) text = fieldString(parseProtoFields(nested), 1) ?? "";
  }
  if (!text) {
    const strings = collectPrintableStrings(userPayload);
    if (strings.length) text = strings.sort((a, b) => b.length - a.length)[0];
  }
  return { ...result, kind: "user", text, raw: { ...result.raw, payloadField: 19 } };
}

function decodePlannerStep(top: ProtoField[], result: AgyDecodedStep): AgyDecodedStep {
  const plannerPayload = fieldBytes(top, 20)[0];
  if (!plannerPayload) {
    return { ...result, kind: "assistant", text: "", reasoning: undefined };
  }
  const fields = parseProtoFields(plannerPayload);
  const text = fieldString(fields, 1) ?? fieldString(fields, 8) ?? "";
  const reasoning = fieldString(fields, 3) ?? "";
  const plannerCalls = fieldBytes(fields, 7).map((b) => decodeToolCallMessage(b));
  return {
    ...result,
    kind: "assistant",
    text: text || undefined,
    reasoning: reasoning || undefined,
    toolCalls: plannerCalls.length ? plannerCalls : undefined,
    raw: { ...result.raw, payloadField: 20 },
  };
}

function decodeGenericStep(
  top: ProtoField[],
  stepType: number | null,
  toolCalls: AgyToolCall[],
  result: AgyDecodedStep,
): AgyDecodedStep {
  const payloadFields = top.filter((field) => ![1, 4, 5].includes(field.no));
  if (
    (!payloadFields.length && !toolCalls.length) ||
    (CONTROL_STEP_TYPES.has(stepType ?? -1) && !toolCalls.length)
  ) {
    return { ...result, kind: "control" };
  }
  const output = extractGenericOutput(payloadFields, toolCalls);
  if (toolCalls.length || output !== undefined) {
    return {
      ...result,
      kind: "tool",
      toolCalls: toolCalls.length ? toolCalls : undefined,
      output,
      raw: {
        ...result.raw,
        payloadFields: payloadFields.map((field) => field.no),
      },
    };
  }
  return { ...result, kind: "control" };
}

export class AntigravityPayloadCodec implements PayloadCodec<Uint8Array | null, AgyDecodedStep> {
  readonly id = "antigravity-step-payload";
  readonly version = 1;

  decode(raw: Uint8Array | null): AgyDecodedStep {
    const base: AgyDecodedStep = {
      ok: true,
      codecVersion: this.version,
      stepType: null,
      status: null,
      statusLabel: "pending",
      timestamp: null,
      kind: "unknown",
    };
    if (!raw || !raw.length) {
      return { ...base, kind: "control", raw: { empty: true } };
    }
    try {
      const bytes = raw instanceof Uint8Array ? raw : new Uint8Array(raw);
      const top = parseProtoFields(bytes);
      if (!top.length) {
        return {
          ...base,
          ok: false,
          error: "no protobuf fields decoded",
          raw: { bytes: bytes.length },
        };
      }
      const stepType = fieldVarint(top, 1);
      const status = fieldVarint(top, 4);
      const { timestamp, summary, action, toolCalls } = parseStepMetadata(top);
      const result: AgyDecodedStep = {
        ...base,
        stepType,
        status,
        statusLabel: statusLabel(status),
        timestamp,
        summary,
        action,
        raw: { stepType, status, topLevelFields: top.map((field) => field.no) },
      };
      if (stepType === 14) return decodeUserStep(top, result);
      if (stepType === 15) return decodePlannerStep(top, result);
      return decodeGenericStep(top, stepType, toolCalls, result);
    } catch (error) {
      return {
        ...base,
        ok: false,
        error: error instanceof Error ? error.message : String(error),
        kind: "unknown",
      };
    }
  }
}

export const antigravityPayloadCodec = new AntigravityPayloadCodec();
export const antigravityStepCodec = antigravityPayloadCodec;

export function decodeStepBlob(raw: Uint8Array | null): AgyDecodedStep {
  return antigravityPayloadCodec.decode(raw);
}
