export {
  PUBLIC_DIR,
  allowedPartTypes,
  badRequest,
  corsHeaders,
  extractPartImageDataUri,
  forbidden,
  getNumber,
  getPagination,
  getString,
  isBase64ImageData,
  json,
  listPlugins,
  mapUnknownPart,
  newId,
  normalizeScope,
  notFound,
  parseJSON,
  parseJsonValue,
  parseTimestamp,
  pathBasename,
  sanitizePartData,
  serveStatic,
  sessionQueryFromUrl,
  slugify,
  stringifyValue,
  toJsonText,
  withCors,
} from "./core/util";

export type {
  AdapterDefinition,
  Capabilities,
  DbInfo,
  EventLogInfo,
  ExportDocument,
  JsonObject,
  Message,
  Part,
  PayloadCodec,
  Project,
  Session,
  SessionStore,
  SourceDescriptor,
} from "./core/types";

import { randomInt } from "node:crypto";

export const PORT = Number(process.env.OCV_PORT) || randomInt(3000, 4500);
export const WRITE_ENABLED = process.env.OCV_WRITE === "1";
