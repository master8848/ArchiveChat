import type { JsonObject, PayloadCodec } from "../core/types";

export const jsonPayloadCodec: PayloadCodec<string | null, unknown> = {
  id: "json",
  version: 1,
  decode(raw: string | null): unknown {
    if (!raw) return null;
    try {
      return JSON.parse(raw) as unknown;
    } catch {
      return null;
    }
  },
  encode(decoded: unknown): string {
    return JSON.stringify(decoded);
  },
};

export const jsonObjectPayloadCodec: PayloadCodec<string | null, JsonObject | null> = {
  id: "json-object",
  version: 1,
  decode(raw: string | null): JsonObject | null {
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as JsonObject;
      }
      if (Array.isArray(parsed)) return { value: parsed };
      return null;
    } catch {
      return null;
    }
  },
  encode(decoded: JsonObject | null): string {
    return JSON.stringify(decoded ?? {});
  },
};

const utf8Decoder = new TextDecoder("utf-8", { fatal: false });
const utf8Encoder = new TextEncoder();

export const utf8PayloadCodec: PayloadCodec<Uint8Array, string> = {
  id: "utf-8",
  version: 1,
  decode(raw: Uint8Array): string {
    return utf8Decoder.decode(raw);
  },
  encode(decoded: string): Uint8Array {
    return utf8Encoder.encode(decoded);
  },
};

export function encodeJsonl(records: readonly unknown[]): Uint8Array {
  if (records.length === 0) return new Uint8Array(0);
  const text = records.map((item) => JSON.stringify(item)).join("\n") + "\n";
  return utf8Encoder.encode(text);
}

export function decodeJsonl<T = unknown>(
  input: Uint8Array | string,
  options?: { strict?: boolean },
): T[] {
  const text = typeof input === "string" ? input : utf8Decoder.decode(input);
  if (!text) return [];
  const results: T[] = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i].trim();
    if (!line) continue;
    try {
      results.push(JSON.parse(line) as T);
    } catch (error) {
      if (options?.strict) {
        const message = error instanceof Error ? error.message : String(error);
        throw new Error(`Invalid JSONL at line ${i + 1}: ${message}`);
      }
    }
  }
  return results;
}

export const jsonlPayloadCodec: PayloadCodec<string | Uint8Array, unknown[]> = {
  id: "jsonl",
  version: 1,
  decode(raw: string | Uint8Array): unknown[] {
    return decodeJsonl<unknown>(raw, { strict: false });
  },
  encode(decoded: unknown[]): Uint8Array {
    return encodeJsonl(decoded);
  },
};
