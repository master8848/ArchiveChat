import { CodecRegistry } from "../core/registry";
import {
  decodeJsonl,
  encodeJsonl,
  jsonlPayloadCodec,
  jsonObjectPayloadCodec,
  jsonPayloadCodec,
  utf8PayloadCodec,
} from "./json";
import {
  antigravityPayloadCodec,
  AntigravityPayloadCodec,
  antigravityStepCodec,
  decodeStepBlob,
  parseProtoFields,
  type AgyDecodedStep,
  type AgyToolCall,
  type DecodedStep,
} from "./protobuf";
import { createSqlRowCodec, type SqlRowCodecOptions } from "./sql-row";
import { toolCallNormalizationCodec, type NormalizedToolCall } from "./tool-call";

export function createDefaultCodecRegistry(): CodecRegistry {
  const registry = new CodecRegistry();
  registry.register(jsonPayloadCodec);
  registry.register(jsonObjectPayloadCodec);
  registry.register(jsonlPayloadCodec);
  registry.register(utf8PayloadCodec);
  registry.register(antigravityPayloadCodec);
  registry.register(toolCallNormalizationCodec);
  return registry;
}

export {
  antigravityPayloadCodec,
  AntigravityPayloadCodec,
  antigravityStepCodec,
  createSqlRowCodec,
  decodeJsonl,
  decodeStepBlob,
  encodeJsonl,
  jsonlPayloadCodec,
  jsonObjectPayloadCodec,
  jsonPayloadCodec,
  parseProtoFields,
  toolCallNormalizationCodec,
  utf8PayloadCodec,
  type AgyDecodedStep,
  type AgyToolCall,
  type DecodedStep,
  type NormalizedToolCall,
  type SqlRowCodecOptions,
};
