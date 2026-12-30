import type { JsonObject, PayloadCodec } from "./types";

export const jsonCodec: PayloadCodec<string | JsonObject | null, JsonObject | null> = {
  id: "json",
  version: 1,
  decode(raw) {
    if (raw === null || raw === undefined) return null;
    if (typeof raw === "object") return raw;
    if (typeof raw !== "string" || !raw) return null;
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as JsonObject;
      }
      return { value: parsed };
    } catch {
      return null;
    }
  },
  encode(decoded) {
    return decoded ? JSON.stringify(decoded) : null;
  },
};

export const utf8Codec: PayloadCodec<Uint8Array | string, string | null> = {
  id: "utf8",
  version: 1,
  decode(raw) {
    try {
      if (typeof raw === "string") return raw;
      return new TextDecoder("utf-8", { fatal: false }).decode(raw);
    } catch {
      return null;
    }
  },
  encode(decoded) {
    return new TextEncoder().encode(decoded ?? "");
  },
};

export function createSqlRowCodec<Row extends JsonObject>(
  id = "sql-row",
  version = 1,
): PayloadCodec<Row, JsonObject> {
  return {
    id,
    version,
    decode(row) {
      return { ...row };
    },
  };
}
