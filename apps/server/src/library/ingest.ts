/**
 * ingest.ts
 *
 * What is in this file:
 * - Strict parsing and validation for the versioned local ingest API.
 * - Support for NDJSON line records (manifest/project/session/event/message)
 *   and single JSON documents (ExportDocument, record arrays/envelopes).
 * - Conversion of ExportDocument payloads into canonical ingest bundles
 *   (including subagents and decoded attachment assets).
 * - Import of validated bundles through the existing
 *   `LibraryStore.importDecodedPack` method with content-hash dedupe and
 *   logical-id dedupe.
 */
import { createHash } from "node:crypto";

import type { DecodedPack, LibraryStore } from "../core/ports";
import type {
  CanonicalEvent,
  CanonicalMessage,
  CanonicalPart,
  CanonicalProject,
  CanonicalSession,
  JsonObject,
  MbsksaccManifest,
  SessionLifecycle,
} from "../core/types";

export const INGEST_LIMITS = {
  maxBytes: 8 * 1024 * 1024,
  maxRecords: 5000,
  maxLineBytes: 1024 * 1024,
  maxBatchCacheEntries: 256,
} as const;

export type IngestError = {
  line: number;
  message: string;
  code?: string;
};

export type IngestBundle = {
  project?: CanonicalProject;
  session: CanonicalSession;
  events: CanonicalEvent[];
  messages: CanonicalMessage[];
  line: number;
};

export type IngestAsset = {
  data: Uint8Array;
  mime: string;
  ext: string;
  name: string | null;
};

export type ParsedIngest = {
  bundles: IngestBundle[];
  assets: Map<string, IngestAsset>;
  errors: IngestError[];
  recordCount: number;
  batchId?: string;
  manifestVendor?: string;
};

export type IngestSessionResult = {
  line: number;
  vendorSessionId: string;
  logicalId: string;
  id: string | null;
  status: "imported" | "skipped";
  messageCount: number;
  eventCount: number;
};

export type IngestResponse = {
  ok: boolean;
  partial: boolean;
  batchId?: string;
  imported: number;
  skipped: number;
  failed: number;
  errors: IngestError[];
  sessions: IngestSessionResult[];
  sessionIds: string[];
  logicalIds: string[];
  packId: string | null;
};

export class IngestRequestError extends Error {
  status: number;
  code: string;
  constructor(status: number, message: string, code = "ingest_error") {
    super(message);
    this.name = "IngestRequestError";
    this.status = status;
    this.code = code;
  }
}

class RecordValidationError extends Error {
  code?: string;
  constructor(message: string, code?: string) {
    super(message);
    this.name = "RecordValidationError";
    this.code = code;
  }
}

function fail(message: string, code = "invalid_record"): never {
  throw new RecordValidationError(message, code);
}

function isObj(value: unknown): value is JsonObject {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isOptionalStringOrNull(
  value: unknown,
  field: string,
): asserts value is string | null | undefined {
  if (value === undefined || value === null) return;
  if (typeof value !== "string") fail(`${field} must be a string or null`);
}

function isRequiredString(value: unknown, field: string): asserts value is string {
  if (typeof value !== "string" || value.trim().length === 0) {
    fail(`${field} must be a non-empty string`);
  }
}

function requireNullableStringOrNull(value: unknown, field: string): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") fail(`${field} must be a string or null`);
  return value;
}

function requireIsoOrNull(value: unknown, field: string): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") fail(`${field} must be an ISO timestamp string or null`);
  return value;
}

function optionalObject(value: unknown, field: string): JsonObject | undefined {
  if (value === undefined || value === null) return undefined;
  if (!isObj(value)) fail(`${field} must be a JSON object`);
  return value;
}

function optionalStringArray(value: unknown, field: string): string[] | undefined {
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) {
    fail(`${field} must be an array of strings`);
  }
  return [...(value as string[])];
}

function optionalBoolean(value: unknown, field: string): boolean | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "boolean") fail(`${field} must be a boolean`);
  return value;
}

function exportTimestamp(value: unknown, field: string): string | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value === "number" && Number.isFinite(value)) {
    if (value <= 0) return null;
    const ms = value < 1e11 ? Math.round(value * 1000) : value;
    return new Date(ms).toISOString();
  }
  if (typeof value === "string") return value;
  fail(`${field} must be an ISO timestamp string or null`);
}

function parsePart(raw: unknown, field: string): CanonicalPart {
  if (!isObj(raw)) fail(`${field} must be an object`);
  const type = raw.type;
  if (typeof type !== "string" || !type.trim()) fail(`${field}.type must be a non-empty string`);
  if (type === "text" || type === "reasoning") {
    if (typeof raw.text !== "string") fail(`${field}.text must be a string`);
  }
  if (type === "tool") {
    if (typeof raw.name !== "string" || !raw.name.trim()) {
      fail(`${field}.name must be a non-empty string for tool parts`);
    }
    if (raw.callId !== undefined && raw.callId !== null && typeof raw.callId !== "string") {
      fail(`${field}.callId must be a string or null`);
    }
  }
  if (raw.id !== undefined && raw.id !== null && typeof raw.id !== "string") {
    fail(`${field}.id must be a string`);
  }
  if (raw.vendorMeta !== undefined && raw.vendorMeta !== null && !isObj(raw.vendorMeta)) {
    fail(`${field}.vendorMeta must be a JSON object`);
  }
  return { ...raw, type } as CanonicalPart;
}

function coerceMessage(raw: unknown, defaultSessionId: string | null, field: string): CanonicalMessage {
  if (!isObj(raw)) fail(`${field} must be an object`);
  if (raw.type !== undefined && raw.type !== "message") fail(`${field}.type must be "message"`);
  if (typeof raw.id !== "string" || !raw.id.trim()) fail(`${field}.id must be a non-empty string`);
  const sessionId =
    raw.sessionId === undefined || raw.sessionId === null
      ? defaultSessionId
      : raw.sessionId;
  if (typeof sessionId !== "string" || !sessionId.trim()) {
    fail(`${field}.sessionId must be a non-empty string`);
  }
  if (typeof raw.ordinal !== "number" || !Number.isFinite(raw.ordinal)) {
    fail(`${field}.ordinal must be a finite number`);
  }
  if (raw.kind !== undefined && (typeof raw.kind !== "string" || !raw.kind.trim())) {
    fail(`${field}.kind must be a non-empty string`);
  }
  if (raw.role !== undefined) isOptionalStringOrNull(raw.role, `${field}.role`);
  if (raw.parentId !== undefined) isOptionalStringOrNull(raw.parentId, `${field}.parentId`);
  if (!Array.isArray(raw.parts)) fail(`${field}.parts must be an array`);
  const parts = raw.parts.map((part, index) => parsePart(part, `${field}.parts[${index}]`));
  const out: CanonicalMessage = {
    type: "message",
    id: raw.id,
    sessionId,
    parentId: requireNullableStringOrNull(raw.parentId, `${field}.parentId`),
    ordinal: raw.ordinal,
    role: requireNullableStringOrNull(raw.role, `${field}.role`),
    kind: typeof raw.kind === "string" ? raw.kind : "message",
    createdAt: requireIsoOrNull(raw.createdAt, `${field}.createdAt`),
    updatedAt: requireIsoOrNull(raw.updatedAt, `${field}.updatedAt`),
    parts,
  };
  if (raw.modelId !== undefined) {
    isOptionalStringOrNull(raw.modelId, `${field}.modelId`);
    if (typeof raw.modelId === "string" || raw.modelId === null) out.modelId = raw.modelId;
  }
  if (raw.providerId !== undefined) {
    isOptionalStringOrNull(raw.providerId, `${field}.providerId`);
    if (typeof raw.providerId === "string" || raw.providerId === null) out.providerId = raw.providerId;
  }
  if (raw.agent !== undefined) {
    isOptionalStringOrNull(raw.agent, `${field}.agent`);
    if (typeof raw.agent === "string" || raw.agent === null) out.agent = raw.agent;
  }
  if (raw.usage !== undefined && raw.usage !== null && !isObj(raw.usage)) {
    fail(`${field}.usage must be a JSON object or null`);
  }
  if (isObj(raw.usage)) out.usage = raw.usage;
  if (raw.vendorMeta !== undefined) {
    const vendorMeta = optionalObject(raw.vendorMeta, `${field}.vendorMeta`);
    if (vendorMeta) out.vendorMeta = vendorMeta;
  }
  return out;
}

function coerceEvent(raw: unknown, defaultSessionId: string | null, field: string): CanonicalEvent {
  if (!isObj(raw)) fail(`${field} must be an object`);
  if (raw.type !== undefined && raw.type !== "event") fail(`${field}.type must be "event"`);
  if (typeof raw.id !== "string" || !raw.id.trim()) fail(`${field}.id must be a non-empty string`);
  const sessionId =
    raw.sessionId === undefined || raw.sessionId === null ? defaultSessionId : raw.sessionId;
  if (typeof sessionId !== "string" || !sessionId.trim()) {
    fail(`${field}.sessionId must be a non-empty string`);
  }
  if (typeof raw.ordinal !== "number" || !Number.isFinite(raw.ordinal)) {
    fail(`${field}.ordinal must be a finite number`);
  }
  if (typeof raw.kind !== "string" || !raw.kind.trim()) {
    fail(`${field}.kind must be a non-empty string`);
  }
  if (!isObj(raw.data)) fail(`${field}.data must be a JSON object`);
  const out: CanonicalEvent = {
    type: "event",
    id: raw.id,
    sessionId,
    ordinal: raw.ordinal,
    kind: raw.kind,
    createdAt: requireIsoOrNull(raw.createdAt, `${field}.createdAt`),
    data: raw.data,
  };
  if (raw.vendorMeta !== undefined) {
    const vendorMeta = optionalObject(raw.vendorMeta, `${field}.vendorMeta`);
    if (vendorMeta) out.vendorMeta = vendorMeta;
  }
  return out;
}

function coerceProject(raw: JsonObject): CanonicalProject {
  if (typeof raw.id !== "string" || !raw.id.trim()) fail("project.id must be a non-empty string");
  if (typeof raw.name !== "string") fail("project.name must be a string");
  if (typeof raw.worktree !== "string") fail("project.worktree must be a string");
  isOptionalStringOrNull(raw.iconColor, "project.iconColor");
  if (raw.logicalId !== undefined && (typeof raw.logicalId !== "string" || !raw.logicalId.trim())) {
    fail("project.logicalId must be a non-empty string");
  }
  const vendorMeta = optionalObject(raw.vendorMeta, "project.vendorMeta");
  const provenance = optionalObject(raw.provenance, "project.provenance");
  const out: CanonicalProject = {
    id: raw.id,
    name: raw.name,
    worktree: raw.worktree,
    iconColor: raw.iconColor === undefined ? null : (raw.iconColor as string | null),
    createdAt: requireIsoOrNull(raw.createdAt, "project.createdAt"),
    updatedAt: requireIsoOrNull(raw.updatedAt, "project.updatedAt"),
  };
  if (typeof raw.logicalId === "string") out.logicalId = raw.logicalId;
  if (vendorMeta) out.vendorMeta = vendorMeta;
  if (provenance) out.provenance = provenance;
  return out;
}

const LIFECYCLES = new Set<SessionLifecycle>(["imported", "hidden", "trashed", "purged"]);

function coerceSession(raw: JsonObject): {
  session: CanonicalSession;
  inlineMessages: unknown[] | null;
  inlineEvents: unknown[] | null;
} {
  if (raw.type !== "session") fail('session.type must be "session"');
  if (typeof raw.id !== "string" || !raw.id.trim()) fail("session.id must be a non-empty string");
  if (typeof raw.vendor !== "string" || !raw.vendor.trim()) {
    fail("session.vendor must be a non-empty string");
  }
  if (raw.projectId !== undefined) isOptionalStringOrNull(raw.projectId, "session.projectId");
  if (raw.parentId !== undefined) isOptionalStringOrNull(raw.parentId, "session.parentId");
  if (raw.parentCallId !== undefined) isOptionalStringOrNull(raw.parentCallId, "session.parentCallId");
  if (raw.relation !== undefined) isOptionalStringOrNull(raw.relation, "session.relation");
  if (raw.title !== undefined) isOptionalStringOrNull(raw.title, "session.title");
  if (raw.summary !== undefined) isOptionalStringOrNull(raw.summary, "session.summary");
  if (raw.directory !== undefined) isOptionalStringOrNull(raw.directory, "session.directory");
  if (raw.status !== undefined) isOptionalStringOrNull(raw.status, "session.status");
  if (raw.sourcePath !== undefined && raw.sourcePath !== null && typeof raw.sourcePath !== "string") {
    fail("session.sourcePath must be a string");
  }
  if (raw.logicalId !== undefined && (typeof raw.logicalId !== "string" || !raw.logicalId.trim())) {
    fail("session.logicalId must be a non-empty string");
  }
  if (raw.lifecycle !== undefined && raw.lifecycle !== null) {
    if (typeof raw.lifecycle !== "string" || !LIFECYCLES.has(raw.lifecycle as SessionLifecycle)) {
      fail("session.lifecycle must be imported, hidden, trashed, or purged");
    }
  }
  const hidden = optionalBoolean(raw.hidden, "session.hidden");
  const trashed = optionalBoolean(raw.trashed, "session.trashed");
  const starred = optionalBoolean(raw.starred, "session.starred");
  const pinned = optionalBoolean(raw.pinned, "session.pinned");
  const tags = optionalStringArray(raw.tags, "session.tags");
  const vendorMeta = optionalObject(raw.vendorMeta, "session.vendorMeta");
  const provenance = optionalObject(raw.provenance, "session.provenance");
  const inlineMessages = raw.messages === undefined ? null : raw.messages;
  const inlineEvents = raw.events === undefined ? null : raw.events;
  if (inlineMessages !== null && !Array.isArray(inlineMessages)) {
    fail("session.messages must be an array when present");
  }
  if (inlineEvents !== null && !Array.isArray(inlineEvents)) {
    fail("session.events must be an array when present");
  }
  const session: CanonicalSession = {
    type: "session",
    id: raw.id,
    projectId: requireNullableStringOrNull(raw.projectId, "session.projectId"),
    parentId: requireNullableStringOrNull(raw.parentId, "session.parentId"),
    parentCallId: requireNullableStringOrNull(raw.parentCallId, "session.parentCallId"),
    relation: requireNullableStringOrNull(raw.relation, "session.relation"),
    title: requireNullableStringOrNull(raw.title, "session.title"),
    summary: requireNullableStringOrNull(raw.summary, "session.summary"),
    directory: requireNullableStringOrNull(raw.directory, "session.directory"),
    status: requireNullableStringOrNull(raw.status, "session.status"),
    createdAt: requireIsoOrNull(raw.createdAt, "session.createdAt"),
    updatedAt: requireIsoOrNull(raw.updatedAt, "session.updatedAt"),
    vendor: raw.vendor,
  };
  if (typeof raw.sourcePath === "string") session.sourcePath = raw.sourcePath;
  if (typeof raw.logicalId === "string") session.logicalId = raw.logicalId;
  if (typeof raw.lifecycle === "string") session.lifecycle = raw.lifecycle as SessionLifecycle;
  if (hidden !== undefined) session.hidden = hidden;
  if (trashed !== undefined) session.trashed = trashed;
  if (starred !== undefined) session.starred = starred;
  if (pinned !== undefined) session.pinned = pinned;
  if (tags !== undefined) session.tags = tags;
  if (vendorMeta) session.vendorMeta = vendorMeta;
  if (provenance) session.provenance = provenance;
  return { session, inlineMessages, inlineEvents };
}

export type ExportDocumentLike = JsonObject & {
  schemaVersion: 1;
  session: JsonObject;
  messages: unknown[];
};

export function isExportDocument(value: unknown): value is ExportDocumentLike {
  return (
    isObj(value) &&
    value.schemaVersion === 1 &&
    isObj(value.session) &&
    Array.isArray(value.messages)
  );
}

function parseDataUri(value: string): { data: Uint8Array; mime: string } | null {
  const match = value.match(/^data:([^;]+);base64,([\s\S]+)$/);
  if (!match) return null;
  const mime = match[1].trim().toLowerCase();
  try {
    const data = Buffer.from(match[2].replace(/\s+/g, ""), "base64");
    if (!data.length) return null;
    return { data: new Uint8Array(data), mime };
  } catch {
    return null;
  }
}

function assetExt(mime: string, name: string | null): string {
  const candidate = name?.includes(".") ? name.split(".").pop() ?? "" : "";
  if (/^[a-zA-Z0-9]{1,10}$/.test(candidate)) return candidate.toLowerCase();
  const fromMime = mime.split("/")[1]?.split("+")[0]?.split(";")[0] ?? "";
  if (/^[a-zA-Z0-9]{1,10}$/.test(fromMime)) return fromMime.toLowerCase();
  return "bin";
}

type ExportAttachmentInfo = IngestAsset & { sha256: string; mime: string };

function convertExportPart(
  rawPart: unknown,
  messageId: string,
  index: number,
  attachments: Map<string, ExportAttachmentInfo>,
  field: string,
): CanonicalPart {
  if (!isObj(rawPart)) fail(`${field} must be an object`);
  const type = rawPart.type;
  if (typeof type !== "string" || !type.trim()) fail(`${field}.type must be a non-empty string`);
  if (type === "text" || type === "reasoning") {
    if (typeof rawPart.text !== "string") fail(`${field}.text must be a string`);
  }
  if (type === "tool" && typeof rawPart.name !== "string") {
    fail(`${field}.name must be a string for tool parts`);
  }
  const partId = typeof rawPart.id === "string" && rawPart.id ? rawPart.id : undefined;
  const copy: JsonObject = { ...rawPart, type };
  if (!partId) copy.id = `${messageId}:part:${index}`;
  if (type === "file" || type === "attachment") {
    const key = partId ? `${messageId}:${partId}` : "";
    const info = key ? attachments.get(key) : undefined;
    if (info) {
      copy.assetId = info.sha256;
      copy.sha256 = info.sha256;
      copy.mime = info.mime;
      copy.name = info.name;
      copy.size = info.data.byteLength;
      copy.vendorMeta = { ...(isObj(copy.vendorMeta) ? copy.vendorMeta : {}), assetRef: info.sha256 };
    }
    for (const keyName of ["url", "data", "content"]) {
      if (typeof copy[keyName] === "string" && (copy[keyName] as string).startsWith("data:")) {
        delete copy[keyName];
      }
    }
  }
  if (copy.vendorMeta !== undefined && !isObj(copy.vendorMeta)) delete copy.vendorMeta;
  return copy as CanonicalPart;
}

function convertExportMessage(
  raw: unknown,
  sessionId: string,
  index: number,
  attachments: Map<string, ExportAttachmentInfo>,
  field: string,
): CanonicalMessage {
  if (!isObj(raw)) fail(`${field} must be an object`);
  if (typeof raw.id !== "string" || !raw.id.trim()) fail(`${field}.id must be a non-empty string`);
  const ordinal =
    typeof raw.ordinal === "number" && Number.isFinite(raw.ordinal) ? raw.ordinal : index;
  if (raw.parts !== undefined && !Array.isArray(raw.parts)) fail(`${field}.parts must be an array`);
  const rawParts = Array.isArray(raw.parts) ? raw.parts : [];
  const out: CanonicalMessage = {
    type: "message",
    id: raw.id,
    sessionId,
    parentId: raw.parentId === undefined ? null : requireNullableStringOrNull(raw.parentId, `${field}.parentId`),
    ordinal,
    role: raw.role === undefined ? null : requireNullableStringOrNull(raw.role, `${field}.role`),
    kind: typeof raw.kind === "string" && raw.kind.trim() ? raw.kind : "message",
    createdAt: exportTimestamp(raw.createdAt, `${field}.createdAt`),
    updatedAt: exportTimestamp(raw.updatedAt, `${field}.updatedAt`),
    parts: rawParts.map((part, partIndex) =>
      convertExportPart(part, raw.id as string, partIndex, attachments, `${field}.parts[${partIndex}]`),
    ),
  };
  if (raw.modelId !== undefined) {
    isOptionalStringOrNull(raw.modelId, `${field}.modelId`);
    if (typeof raw.modelId === "string" || raw.modelId === null) out.modelId = raw.modelId;
  }
  if (raw.providerId !== undefined) {
    isOptionalStringOrNull(raw.providerId, `${field}.providerId`);
    if (typeof raw.providerId === "string" || raw.providerId === null) out.providerId = raw.providerId;
  }
  if (raw.agent !== undefined) {
    isOptionalStringOrNull(raw.agent, `${field}.agent`);
    if (typeof raw.agent === "string" || raw.agent === null) out.agent = raw.agent;
  }
  if (isObj(raw.usage)) out.usage = raw.usage;
  if (isObj(raw.vendorMeta)) out.vendorMeta = raw.vendorMeta;
  return out;
}

function convertExportEvent(
  raw: unknown,
  sessionId: string,
  index: number,
  field: string,
): CanonicalEvent {
  if (!isObj(raw)) fail(`${field} must be an object`);
  if (typeof raw.id !== "string" || !raw.id.trim()) fail(`${field}.id must be a non-empty string`);
  const ordinal =
    typeof raw.ordinal === "number" && Number.isFinite(raw.ordinal) ? raw.ordinal : index;
  const out: CanonicalEvent = {
    type: "event",
    id: raw.id,
    sessionId,
    ordinal,
    kind: typeof raw.kind === "string" && raw.kind.trim() ? raw.kind : "event",
    createdAt: exportTimestamp(raw.createdAt, `${field}.createdAt`),
    data: isObj(raw.data) ? raw.data : {},
  };
  if (isObj(raw.vendorMeta)) out.vendorMeta = raw.vendorMeta;
  return out;
}

function convertExportProject(raw: unknown, field: string): CanonicalProject {
  if (!isObj(raw)) fail(`${field} must be an object`);
  if (typeof raw.id !== "string" || !raw.id.trim()) fail(`${field}.id must be a non-empty string`);
  if (typeof raw.name !== "string") fail(`${field}.name must be a string`);
  if (typeof raw.worktree !== "string") fail(`${field}.worktree must be a string`);
  const out: CanonicalProject = {
    id: raw.id,
    name: raw.name,
    worktree: raw.worktree,
    iconColor: typeof raw.iconColor === "string" ? raw.iconColor : null,
    createdAt: exportTimestamp(raw.createdAt, `${field}.createdAt`),
    updatedAt: exportTimestamp(raw.updatedAt, `${field}.updatedAt`),
  };
  if (typeof raw.logicalId === "string" && raw.logicalId.trim()) out.logicalId = raw.logicalId;
  if (isObj(raw.vendorMeta)) out.vendorMeta = raw.vendorMeta;
  if (isObj(raw.provenance)) out.provenance = raw.provenance;
  return out;
}

function convertExportSession(
  raw: unknown,
  fallbackVendor: string,
  parentIdOverride: string | null,
  field: string,
): CanonicalSession {
  if (!isObj(raw)) fail(`${field} must be an object`);
  if (typeof raw.id !== "string" || !raw.id.trim()) fail(`${field}.id must be a non-empty string`);
  const vendor =
    typeof raw.vendor === "string" && raw.vendor.trim()
      ? raw.vendor
      : typeof fallbackVendor === "string" && fallbackVendor.trim()
        ? fallbackVendor
        : fail(`${field}.vendor must be a non-empty string`);
  const parentId =
    raw.parentId === undefined || raw.parentId === null
      ? parentIdOverride
      : requireNullableStringOrNull(raw.parentId, `${field}.parentId`);
  const out: CanonicalSession = {
    type: "session",
    id: raw.id,
    projectId: raw.projectId === undefined ? null : requireNullableStringOrNull(raw.projectId, `${field}.projectId`),
    parentId,
    parentCallId: raw.parentCallId === undefined ? null : requireNullableStringOrNull(raw.parentCallId, `${field}.parentCallId`),
    relation: raw.relation === undefined ? null : requireNullableStringOrNull(raw.relation, `${field}.relation`),
    title: raw.title === undefined ? null : requireNullableStringOrNull(raw.title, `${field}.title`),
    summary: raw.summary === undefined ? null : requireNullableStringOrNull(raw.summary, `${field}.summary`),
    directory: raw.directory === undefined ? null : requireNullableStringOrNull(raw.directory, `${field}.directory`),
    status: raw.status === undefined ? null : requireNullableStringOrNull(raw.status, `${field}.status`),
    createdAt: exportTimestamp(raw.createdAt, `${field}.createdAt`),
    updatedAt: exportTimestamp(raw.updatedAt, `${field}.updatedAt`),
    vendor,
  };
  if (typeof raw.sourcePath === "string") out.sourcePath = raw.sourcePath;
  if (typeof raw.logicalId === "string" && raw.logicalId.trim()) out.logicalId = raw.logicalId;
  if (typeof raw.lifecycle === "string" && LIFECYCLES.has(raw.lifecycle as SessionLifecycle)) {
    out.lifecycle = raw.lifecycle as SessionLifecycle;
  }
  for (const flag of ["hidden", "trashed", "starred", "pinned"] as const) {
    if (raw[flag] === true) out[flag] = true;
  }
  if (Array.isArray(raw.tags) && raw.tags.every((tag) => typeof tag === "string")) {
    out.tags = [...(raw.tags as string[])];
  }
  if (isObj(raw.vendorMeta)) out.vendorMeta = raw.vendorMeta;
  if (isObj(raw.provenance)) out.provenance = raw.provenance;
  return out;
}

function convertExportDocument(
  doc: JsonObject,
  line: number,
  assets: Map<string, IngestAsset>,
  bundles: IngestBundle[],
): void {
  const fallbackVendor = typeof doc.vendor === "string" ? doc.vendor : "unknown";
  const project = doc.project === null || doc.project === undefined
    ? undefined
    : convertExportProject(doc.project, "project");
  const attachedAssets = new Map<string, ExportAttachmentInfo>();
  if (doc.attachments !== undefined && !Array.isArray(doc.attachments)) {
    fail("attachments must be an array");
  }
  for (let i = 0; i < (Array.isArray(doc.attachments) ? doc.attachments.length : 0); i += 1) {
    const rawAtt = (doc.attachments as unknown[])[i];
    if (!isObj(rawAtt)) fail(`attachments[${i}] must be an object`);
    const dataUri = typeof rawAtt.dataUri === "string" ? rawAtt.dataUri : null;
    if (!dataUri) continue;
    const parsedUri = parseDataUri(dataUri);
    if (!parsedUri) fail(`attachments[${i}].dataUri is not a base64 data URI`);
    const sha256 = createHash("sha256").update(parsedUri.data).digest("hex");
    const name =
      (typeof rawAtt.filename === "string" && rawAtt.filename) ||
      (typeof rawAtt.name === "string" && rawAtt.name) ||
      null;
    const mime =
      (typeof rawAtt.mime === "string" && rawAtt.mime) || parsedUri.mime || "application/octet-stream";
    const ext = assetExt(mime, name);
    const info: ExportAttachmentInfo = {
      sha256,
      data: parsedUri.data,
      mime,
      ext,
      name,
    };
    assets.set(sha256, { data: info.data, mime: info.mime, ext: info.ext, name: info.name });
    const messageId = typeof rawAtt.messageId === "string" ? rawAtt.messageId : "";
    const partId = typeof rawAtt.partId === "string" ? rawAtt.partId : "";
    if (messageId && partId) attachedAssets.set(`${messageId}:${partId}`, info);
  }

  const collect = (
    rawSession: unknown,
    rawMessages: unknown,
    rawEvents: unknown,
    rawSubagents: unknown,
    parentId: string | null,
    pathPrefix: string,
  ): string => {
    const session = convertExportSession(rawSession, fallbackVendor, parentId, `${pathPrefix}.session`);
    if (rawMessages !== undefined && !Array.isArray(rawMessages)) {
      fail(`${pathPrefix}.messages must be an array`);
    }
    const messages = (Array.isArray(rawMessages) ? rawMessages : []).map((message, index) =>
      convertExportMessage(
        message,
        session.id,
        index,
        attachedAssets,
        `${pathPrefix}.messages[${index}]`,
      ),
    );
    if (rawEvents !== undefined && !Array.isArray(rawEvents)) {
      fail(`${pathPrefix}.events must be an array`);
    }
    const events = (Array.isArray(rawEvents) ? rawEvents : []).map((event, index) =>
      convertExportEvent(event, session.id, index, `${pathPrefix}.events[${index}]`),
    );
    bundles.push({ project, session, messages, events, line });
    if (rawSubagents !== undefined && !Array.isArray(rawSubagents)) {
      fail(`${pathPrefix}.subagents must be an array`);
    }
    const subagents = Array.isArray(rawSubagents) ? rawSubagents : [];
    for (let i = 0; i < subagents.length; i += 1) {
      const sub = subagents[i];
      if (!isObj(sub)) fail(`${pathPrefix}.subagents[${i}] must be an object`);
      collect(
        sub.session,
        sub.messages,
        sub.events,
        sub.subagents,
        session.id,
        `${pathPrefix}.subagents[${i}]`,
      );
    }
    return session.id;
  };
  collect(doc.session, doc.messages, doc.events, doc.subagents, null, "document");
}

type RawRecord = { line: number; value: unknown; parseError?: IngestError };

function checkRecordCount(records: RawRecord[]): void {
  if (records.length > INGEST_LIMITS.maxRecords) {
    throw new IngestRequestError(
      413,
      `Ingest batch contains ${records.length} records, exceeding the limit of ${INGEST_LIMITS.maxRecords} records per request`,
      "too_many_records",
    );
  }
}

function parseRawRecords(records: RawRecord[], initialBatchId?: string): ParsedIngest {
  checkRecordCount(records);
  const bundles: IngestBundle[] = [];
  const assets = new Map<string, IngestAsset>();
  const errors: IngestError[] = [];
  const projectsById = new Map<string, CanonicalProject>();
  const projectsByLogicalId = new Map<string, CanonicalProject>();
  const sessions = new Map<string, { bundle: IngestBundle; line: number }>();
  const sessionOrder: string[] = [];
  const pendingMessages: Array<{ line: number; message: CanonicalMessage }> = [];
  const pendingEvents: Array<{ line: number; event: CanonicalEvent }> = [];
  let recordCount = 0;
  let batchId = initialBatchId;
  let manifestVendor: string | undefined;

  const errorFor = (line: number, error: unknown): IngestError => {
    if (error instanceof RecordValidationError) {
      return { line, message: error.message, ...(error.code ? { code: error.code } : {}) };
    }
    return { line, message: error instanceof Error ? error.message : String(error) };
  };

  for (const raw of records) {
    recordCount += 1;
    const { line, value } = raw;
    if (raw.parseError) {
      errors.push(raw.parseError);
      continue;
    }
    if (!isObj(value)) {
      errors.push({ line, message: "Record must be a JSON object", code: "non_object_record" });
      continue;
    }
    try {
      if (isExportDocument(value)) {
        convertExportDocument(value, line, assets, bundles);
        continue;
      }
      const type = value.type;
      if (typeof type !== "string" || !type.trim()) {
        fail("Record.type must be one of manifest, project, session, event, message", "missing_type");
      }
      if (type === "manifest") {
        if (value.schemaVersion !== undefined && value.schemaVersion !== 1) {
          fail("Unsupported ingest schemaVersion (expected 1)", "unsupported_schema_version");
        }
        if (value.vendor !== undefined && (typeof value.vendor !== "string" || !value.vendor.trim())) {
          fail("manifest.vendor must be a non-empty string");
        }
        if (value.exportedAt !== undefined && typeof value.exportedAt !== "string") {
          fail("manifest.exportedAt must be a string");
        }
        if (value.batchId !== undefined && (typeof value.batchId !== "string" || !value.batchId.trim())) {
          fail("manifest.batchId must be a non-empty string");
        }
        if (typeof value.vendor === "string") manifestVendor = value.vendor;
        if (typeof value.batchId === "string" && !batchId) batchId = value.batchId.trim();
        continue;
      }
      if (type === "project") {
        const project = coerceProject(value);
        if (projectsById.has(project.id)) fail(`Duplicate project id "${project.id}"`);
        projectsById.set(project.id, project);
        if (project.logicalId) projectsByLogicalId.set(project.logicalId, project);
        continue;
      }
      if (type === "session") {
        if (sessions.has(value.id as string)) fail(`Duplicate session id "${String(value.id)}"`);
        const coerced = coerceSession(value);
        const bundle: IngestBundle = {
          session: coerced.session,
          events: [],
          messages: [],
          line,
        };
        if (coerced.inlineMessages) {
          for (let i = 0; i < coerced.inlineMessages.length; i += 1) {
            try {
              const message = coerceMessage(
                coerced.inlineMessages[i],
                coerced.session.id,
                `session.messages[${i}]`,
              );
              pendingMessages.push({ line, message });
            } catch (error) {
              errors.push(errorFor(line, error));
            }
          }
        }
        if (coerced.inlineEvents) {
          for (let i = 0; i < coerced.inlineEvents.length; i += 1) {
            try {
              const event = coerceEvent(
                coerced.inlineEvents[i],
                coerced.session.id,
                `session.events[${i}]`,
              );
              pendingEvents.push({ line, event });
            } catch (error) {
              errors.push(errorFor(line, error));
            }
          }
        }
        sessions.set(coerced.session.id, { bundle, line });
        sessionOrder.push(coerced.session.id);
        continue;
      }
      if (type === "message") {
        const message = coerceMessage(value, null, "message");
        pendingMessages.push({ line, message });
        continue;
      }
      if (type === "event") {
        const event = coerceEvent(value, null, "event");
        pendingEvents.push({ line, event });
        continue;
      }
      fail(`Unknown record type "${type}"`, "unknown_record_type");
    } catch (error) {
      errors.push(errorFor(line, error));
    }
  }

  for (const id of sessionOrder) {
    const entry = sessions.get(id);
    if (!entry) continue;
    const bundle = entry.bundle;
    if (bundle.session.projectId) {
      const project =
        projectsById.get(bundle.session.projectId) ??
        projectsByLogicalId.get(bundle.session.projectId);
      if (project) bundle.project = project;
    }
    bundles.push(bundle);
  }

  for (const pending of pendingMessages) {
    const entry = pending.message.sessionId
      ? sessions.get(pending.message.sessionId)
      : undefined;
    if (!entry) {
      errors.push({
        line: pending.line,
        message: `Message "${pending.message.id}" references unknown sessionId "${String(pending.message.sessionId ?? "")}"`,
        code: "unknown_session",
      });
      continue;
    }
    entry.bundle.messages.push(pending.message);
  }
  for (const pending of pendingEvents) {
    const entry = pending.event.sessionId ? sessions.get(pending.event.sessionId) : undefined;
    if (!entry) {
      errors.push({
        line: pending.line,
        message: `Event "${pending.event.id}" references unknown sessionId "${String(pending.event.sessionId ?? "")}"`,
        code: "unknown_session",
      });
      continue;
    }
    entry.bundle.events.push(pending.event);
  }
  for (const bundle of bundles) {
    bundle.messages.sort((a, b) => Number(a.ordinal ?? 0) - Number(b.ordinal ?? 0));
    bundle.events.sort((a, b) => Number(a.ordinal ?? 0) - Number(b.ordinal ?? 0));
  }

  return {
    bundles,
    assets,
    errors,
    recordCount,
    ...(batchId ? { batchId } : {}),
    ...(manifestVendor ? { manifestVendor } : {}),
  };
}

export function parseNdjsonIngest(text: string, initialBatchId?: string): ParsedIngest {
  const lines = text.split(/\r?\n/);
  const records: RawRecord[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const rawLine = lines[i];
    if (!rawLine.trim()) continue;
    if (Buffer.byteLength(rawLine, "utf8") > INGEST_LIMITS.maxLineBytes) {
      throw new IngestRequestError(
        413,
        `Line ${i + 1} exceeds the maximum line size of ${INGEST_LIMITS.maxLineBytes} bytes`,
        "line_too_large",
      );
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawLine);
    } catch (error) {
      records.push({
        line: i + 1,
        value: null,
        parseError: {
          line: i + 1,
          message: `Invalid JSON: ${error instanceof Error ? error.message : String(error)}`,
          code: "malformed_json_line",
        },
      });
      continue;
    }
    records.push({ line: i + 1, value: parsed });
  }
  return parseRawRecords(records, initialBatchId);
}

function extractBatchIdField(value: unknown): string | undefined {
  if (!isObj(value)) return undefined;
  const raw = value.batchId ?? value.batch_id;
  if (typeof raw === "string" && raw.trim()) return raw.trim();
  return undefined;
}

export function parseJsonIngest(text: string, initialBatchId?: string): ParsedIngest {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    throw new IngestRequestError(
      400,
      `Malformed JSON: ${error instanceof Error ? error.message : String(error)}`,
      "malformed_json",
    );
  }
  const fieldBatchId = extractBatchIdField(value) ?? initialBatchId;
  if (isExportDocument(value)) {
    const parsed = parseRawRecords([{ line: 1, value }], fieldBatchId);
    if (parsed.errors.length) {
      // A malformed single JSON document is a request-level error.
      const first = parsed.errors[0];
      throw new IngestRequestError(400, `Invalid ingest document: ${first.message}`, first.code ?? "invalid_document");
    }
    return parsed;
  }
  if (Array.isArray(value)) {
    const records: RawRecord[] = value.map((item, index) => ({ line: index + 1, value: item }));
    if (!records.length) throw new IngestRequestError(400, "Ingest document has no records", "empty_document");
    return parseRawRecords(records, fieldBatchId);
  }
  if (!isObj(value)) {
    throw new IngestRequestError(
      400,
      "JSON ingest document must be an object or an array of records",
      "invalid_document",
    );
  }
  if (Array.isArray(value.records)) {
    if (!value.records.length) {
      throw new IngestRequestError(400, "Ingest document has no records", "empty_document");
    }
    const records = value.records.map((item, index) => ({ line: index + 1, value: item }));
    return parseRawRecords(records, fieldBatchId);
  }
  if (Array.isArray(value.sessions)) {
    if (!value.sessions.length) {
      throw new IngestRequestError(400, "Ingest document has no sessions", "empty_document");
    }
    const records: RawRecord[] = [];
    for (let i = 0; i < value.sessions.length; i += 1) {
      const entry = value.sessions[i];
      const line = i + 1;
      if (isObj(entry) && isObj(entry.session)) {
        if (entry.project !== undefined) {
          records.push({
            line,
            value: isObj(entry.project) ? { ...entry.project, type: "project" } : entry.project,
          });
        }
        const sessionRecord: JsonObject = {
          ...entry.session,
          type: "session",
        };
        if (entry.messages !== undefined) sessionRecord.messages = entry.messages;
        if (entry.events !== undefined) sessionRecord.events = entry.events;
        records.push({ line, value: sessionRecord });
      } else {
        records.push({ line, value: entry });
      }
    }
    return parseRawRecords(records, fieldBatchId);
  }
  if (isObj(value.session)) {
    const session = value.session;
    if (isObj(session) && session.type === "session") {
      const records: RawRecord[] = [];
      if (value.project !== undefined) {
        records.push({
          line: 1,
          value: isObj(value.project) ? { ...value.project, type: "project" } : value.project,
        });
      }
      const sessionRecord: JsonObject = { ...(session as JsonObject), type: "session" };
      if (value.messages !== undefined) sessionRecord.messages = value.messages;
      if (value.events !== undefined) sessionRecord.events = value.events;
      records.push({ line: 1, value: sessionRecord });
      return parseRawRecords(records, fieldBatchId);
    }
  }
  if (typeof value.type === "string") {
    return parseRawRecords([{ line: 1, value }], fieldBatchId);
  }
  throw new IngestRequestError(
    400,
    "Unrecognized JSON ingest document. Expected an ExportDocument, an array of records, {records:[...]}, or {sessions:[...]}.",
    "invalid_document",
  );
}

export function parseIngestPayload(
  text: string,
  contentType: string,
  initialBatchId?: string,
): ParsedIngest {
  const normalized = contentType.split(";")[0].trim().toLowerCase();
  if (!text.trim()) {
    throw new IngestRequestError(400, "Empty ingest body", "empty_body");
  }
  if (normalized === "application/json") {
    return parseJsonIngest(text, initialBatchId);
  }
  if (
    normalized === "" ||
    normalized === "application/x-ndjson" ||
    normalized === "application/ndjson" ||
    normalized === "application/jsonl" ||
    normalized === "application/x-jsonl" ||
    normalized === "text/plain"
  ) {
    const parsed = parseNdjsonIngest(text, initialBatchId);
    if (parsed.recordCount === 0) {
      throw new IngestRequestError(400, "Empty ingest body", "empty_body");
    }
    return parsed;
  }
  throw new IngestRequestError(
    415,
    `Unsupported Content-Type "${normalized}". Use application/x-ndjson, text/plain, or application/json.`,
    "unsupported_content_type",
  );
}

function packHashForBundles(
  bundles: IngestBundle[],
  assets: Map<string, IngestAsset>,
): string {
  const sortedBundles = [...bundles].sort((a, b) =>
    a.session.id < b.session.id ? -1 : a.session.id > b.session.id ? 1 : 0,
  );
  const payload = JSON.stringify({
    bundles: sortedBundles.map((bundle) => ({
      project: bundle.project ?? null,
      session: bundle.session,
      events: bundle.events,
      messages: bundle.messages,
    })),
    assets: [...assets.keys()].sort(),
  });
  return createHash("sha256").update(payload).digest("hex");
}

export async function importIngestBundles(
  library: LibraryStore,
  parsed: ParsedIngest,
  options: { batchId?: string; filename?: string; source?: string } = {},
): Promise<{
  imported: number;
  skipped: number;
  sessions: IngestSessionResult[];
  packId: string | null;
}> {
  const results: IngestSessionResult[] = [];
  const newBundles: IngestBundle[] = [];
  const seenLogicalIds = new Set<string>();
  let skipped = 0;

  for (const bundle of parsed.bundles) {
    const logicalId = bundle.session.logicalId ?? `${bundle.session.vendor}:${bundle.session.id}`;
    let exists = seenLogicalIds.has(logicalId);
    if (!exists && library.hasSessionKey) {
      exists = await library.hasSessionKey(logicalId);
    }
    if (exists) {
      skipped += 1;
      results.push({
        line: bundle.line,
        vendorSessionId: bundle.session.id,
        logicalId,
        id: null,
        status: "skipped",
        messageCount: bundle.messages.length,
        eventCount: bundle.events.length,
      });
      seenLogicalIds.add(logicalId);
      continue;
    }
    seenLogicalIds.add(logicalId);
    newBundles.push(bundle);
  }

  if (!newBundles.length) {
    return { imported: 0, skipped, sessions: results, packId: null };
  }

  const projects: CanonicalProject[] = [];
  const projectKeys = new Set<string>();
  for (const bundle of newBundles) {
    const project = bundle.project;
    if (!project) continue;
    const key = project.logicalId ?? project.id;
    if (projectKeys.has(key)) continue;
    projectKeys.add(key);
    projects.push(project);
  }

  for (const bundle of newBundles) {
    if (!bundle.session.projectId) continue;
    const match = projects.find(
      (project) =>
        project.id === bundle.session.projectId ||
        project.logicalId === bundle.session.projectId,
    );
    if (match) bundle.project = match;
  }

  const sortedBundles = [...newBundles].sort((a, b) =>
    a.session.id < b.session.id ? -1 : a.session.id > b.session.id ? 1 : 0,
  );
  const vendors = Array.from(new Set(sortedBundles.map((bundle) => bundle.session.vendor)));
  const messageCount = sortedBundles.reduce((sum, bundle) => sum + bundle.messages.length, 0);
  const eventCount = sortedBundles.reduce((sum, bundle) => sum + bundle.events.length, 0);
  const rawHash = packHashForBundles(sortedBundles, parsed.assets);
  const manifest: MbsksaccManifest = {
    format: "mbsksacc",
    formatVersion: 1,
    schemaVersion: 1,
    profile: "readable",
    container: "zip",
    compression: { codec: "deflate", level: 6 },
    scope: "library",
    exportedAt: new Date().toISOString(),
    exporter: { name: "archive-chat-ingest", version: "1.0.0" },
    source: { vendors, kind: "ingest" },
    counts: {
      projects: projects.length,
      sessions: sortedBundles.length,
      messages: messageCount,
      events: eventCount,
      assets: parsed.assets.size,
    },
    index: {
      projects: projects.map((project) => ({
        id: project.id,
        name: project.name,
        worktree: project.worktree,
        sessionCount: sortedBundles.filter((bundle) => {
          if (!bundle.session.projectId) return false;
          return (
            bundle.session.projectId === project.id ||
            (project.logicalId !== undefined && bundle.session.projectId === project.logicalId)
          );
        }).length,
      })),
      sessions: sortedBundles.map((bundle) => ({
        id: bundle.session.id,
        projectId: bundle.session.projectId,
        parentId: bundle.session.parentId,
        title: bundle.session.title,
        vendor: bundle.session.vendor,
        path: `sessions/${bundle.session.id}.jsonl`,
        messageCount: bundle.messages.length,
        eventCount: bundle.events.length,
        createdAt: bundle.session.createdAt,
        updatedAt: bundle.session.updatedAt,
      })),
      assets: [...parsed.assets.entries()].map(([sha256, asset]) => ({
        sha256,
        path: `assets/${sha256}.${asset.ext}`,
        mime: asset.mime,
        size: asset.data.byteLength,
        name: asset.name,
      })),
    },
  };

  const sessionsMap = new Map(
    sortedBundles.map((bundle) => [
      bundle.session.id,
      {
        session: bundle.session,
        events: bundle.events,
        messages: bundle.messages,
      },
    ]),
  );
  const byteSize = Buffer.byteLength(
    JSON.stringify({
      sessions: sortedBundles.map((bundle) => ({
        session: bundle.session,
        messages: bundle.messages,
        events: bundle.events,
      })),
    }),
    "utf8",
  );
  const pack: DecodedPack = {
    manifest,
    projects,
    sessions: sessionsMap,
    assets: parsed.assets,
    rawHash,
    byteSize,
  };

  const imported = await library.importDecodedPack(
    pack,
    options.filename ?? `ingest-${options.batchId ?? "batch"}.ndjson`,
    {
      origin: "ingest",
      ...(options.batchId ? { batchId: options.batchId } : {}),
      ...(options.source ? { source: options.source } : {}),
    },
  );
  const deduplicated = imported.deduplicated === true;
  let packSessions: Awaited<ReturnType<NonNullable<LibraryStore["listPackSessions"]>>> = [];
  if (library.listPackSessions) {
    try {
      packSessions = await library.listPackSessions(imported.pack.id);
    } catch {
      packSessions = [];
    }
  }
  const byLogicalId = new Map(
    packSessions
      .filter((session) => typeof session.logicalId === "string")
      .map((session) => [session.logicalId as string, session.id]),
  );
  for (const bundle of newBundles) {
    const logicalId = bundle.session.logicalId ?? `${bundle.session.vendor}:${bundle.session.id}`;
    results.push({
      line: bundle.line,
      vendorSessionId: bundle.session.id,
      logicalId,
      id: byLogicalId.get(logicalId) ?? `${imported.pack.id}:ses:${bundle.session.id}`,
      status: deduplicated ? "skipped" : "imported",
      messageCount: bundle.messages.length,
      eventCount: bundle.events.length,
    });
  }
  results.sort((a, b) => a.line - b.line || a.vendorSessionId.localeCompare(b.vendorSessionId));
  const importedCount = deduplicated ? 0 : newBundles.length;
  const skippedCount = skipped + (deduplicated ? newBundles.length : 0);
  if (deduplicated) {
    for (const result of results) {
      if (result.status === "imported") result.status = "skipped";
    }
  }
  results.sort((a, b) => a.line - b.line || a.logicalId.localeCompare(b.logicalId));
  return {
    imported: importedCount,
    skipped: skippedCount,
    sessions: results,
    packId: imported.pack.id,
  };
}
