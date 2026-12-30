import type { JsonObject, PayloadCodec } from "../core/types";

export type SqlRowCodecOptions<Decoded> = {
  id: string;
  version?: number;
  decode: (row: JsonObject, context?: JsonObject) => Decoded;
  encode?: (decoded: Decoded) => JsonObject;
};

export function createSqlRowCodec<Decoded>(
  options: SqlRowCodecOptions<Decoded>,
): PayloadCodec<JsonObject, Decoded> {
  return {
    id: options.id,
    version: options.version ?? 1,
    decode: options.decode,
    encode: options.encode,
  };
}
