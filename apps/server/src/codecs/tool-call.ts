import type { JsonObject, PayloadCodec } from "../core/types";
import { extractToolOutput, getString } from "../core/util";

export type NormalizedToolCall = {
  callId: string | null;
  name: string;
  input?: unknown;
  output?: unknown;
  status: string | null;
  content?: unknown;
  error?: unknown;
};

function readState(raw: JsonObject): JsonObject | null {
  const state = raw.state;
  if (state && typeof state === "object" && !Array.isArray(state)) {
    return state as JsonObject;
  }
  return null;
}

export const toolCallNormalizationCodec: PayloadCodec<JsonObject, NormalizedToolCall> = {
  id: "tool-call-normalization",
  version: 1,
  decode(raw: JsonObject): NormalizedToolCall {
    const state = readState(raw);
    const callId =
      getString(raw.callId) ??
      getString(raw.call_id) ??
      getString(raw.toolCallId) ??
      getString(raw.tool_call_id) ??
      getString(state?.callId) ??
      null;
    const name =
      getString(raw.name) ??
      getString(raw.tool) ??
      getString(raw.toolName) ??
      getString(state?.tool) ??
      "unknown";
    const input = raw.input ?? raw.arguments ?? raw.args ?? state?.input;
    const content = raw.content ?? state?.content;
    const output = raw.output ?? raw.result ?? (state ? extractToolOutput(state) : undefined);
    const error = raw.error ?? state?.error;
    const status =
      getString(raw.status) ??
      getString(state?.status) ??
      (error !== undefined && error !== null
        ? "error"
        : output !== undefined && output !== null
          ? "completed"
          : null);

    const normalized: NormalizedToolCall = { callId, name, status };
    if (input !== undefined) normalized.input = input;
    if (output !== undefined) normalized.output = output;
    if (content !== undefined) normalized.content = content;
    if (error !== undefined) normalized.error = error;
    return normalized;
  },
};
