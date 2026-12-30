import { t } from "elysia";

import type { ArchiveLimits } from "../core/ports";
import { StoreError } from "../core/registry";
import type {
  JsonObject,
  ManifestAssetIndex,
  ManifestProjectIndex,
  ManifestSessionIndex,
  MbsksaccCompression,
  MbsksaccContainer,
  MbsksaccManifest,
  MbsksaccProfile,
  MbsksaccScope,
  CleanupTransformSummary,
} from "../core/types";
import { isSafeRelativePath, toIsoUtc } from "../core/util";

export const MBSKSACC_EXT = ".mbsksacc";
export const MBSKSACC_MIME = "application/vnd.mbsksacc";
export const ZIP_MAGIC = new Uint8Array([0x50, 0x4b, 0x03, 0x04]);
export const XZ_MAGIC = new Uint8Array([0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x00]);

export const DEFAULT_ARCHIVE_LIMITS: Required<ArchiveLimits> = {
  maxEntries: 200_000,
  maxEntryBytes: 2 * 1024 * 1024 * 1024,
  maxTotalBytes: 16 * 1024 * 1024 * 1024,
};

export function resolveArchiveLimits(limits?: ArchiveLimits): Required<ArchiveLimits> {
  return {
    maxEntries:
      limits?.maxEntries && limits.maxEntries > 0
        ? limits.maxEntries
        : DEFAULT_ARCHIVE_LIMITS.maxEntries,
    maxEntryBytes:
      limits?.maxEntryBytes && limits.maxEntryBytes > 0
        ? limits.maxEntryBytes
        : DEFAULT_ARCHIVE_LIMITS.maxEntryBytes,
    maxTotalBytes:
      limits?.maxTotalBytes && limits.maxTotalBytes > 0
        ? limits.maxTotalBytes
        : DEFAULT_ARCHIVE_LIMITS.maxTotalBytes,
  };
}

export function detectContainerByMagic(header: Uint8Array): MbsksaccContainer | null {
  if (header.length >= XZ_MAGIC.length) {
    let matchXz = true;
    for (let i = 0; i < XZ_MAGIC.length; i += 1) {
      if (header[i] !== XZ_MAGIC[i]) {
        matchXz = false;
        break;
      }
    }
    if (matchXz) return "tar.xz";
  }
  if (header.length >= ZIP_MAGIC.length) {
    let matchZip = true;
    for (let i = 0; i < ZIP_MAGIC.length; i += 1) {
      if (header[i] !== ZIP_MAGIC[i]) {
        matchZip = false;
        break;
      }
    }
    if (matchZip) return "zip";
  }
  return null;
}

export const ManifestProjectIndexSchema = t.Object({
  id: t.String(),
  name: t.String(),
  worktree: t.String(),
  sessionCount: t.Number({ minimum: 0 }),
});

export const ManifestSessionIndexSchema = t.Object({
  id: t.String(),
  projectId: t.Union([t.String(), t.Null()]),
  parentId: t.Union([t.String(), t.Null()]),
  title: t.Union([t.String(), t.Null()]),
  vendor: t.String(),
  path: t.String(),
  messageCount: t.Number({ minimum: 0 }),
  eventCount: t.Number({ minimum: 0 }),
  createdAt: t.Union([t.String(), t.Null()]),
  updatedAt: t.Union([t.String(), t.Null()]),
});

export const ManifestAssetIndexSchema = t.Object({
  sha256: t.String(),
  path: t.String(),
  mime: t.String(),
  size: t.Number({ minimum: 0 }),
  name: t.Optional(t.Union([t.String(), t.Null()])),
});

export const ManifestSchema = t.Object({
  format: t.Literal("mbsksacc"),
  formatVersion: t.Literal(1),
  schemaVersion: t.Literal(1),
  profile: t.Union([t.Literal("readable"), t.Literal("compact")]),
  container: t.Union([t.Literal("zip"), t.Literal("tar.xz")]),
  compression: t.Object({
    codec: t.Union([t.Literal("deflate"), t.Literal("xz")]),
    level: t.Optional(t.Number()),
    preset: t.Optional(t.String()),
  }),
  scope: t.Union([t.Literal("session"), t.Literal("library")]),
  exportedAt: t.String(),
  exporter: t.Object({
    name: t.String(),
    version: t.String(),
  }),
  source: t.Object({
    vendors: t.Array(t.String()),
    kind: t.String(),
  }),
  counts: t.Object({
    projects: t.Number({ minimum: 0 }),
    sessions: t.Number({ minimum: 0 }),
    messages: t.Number({ minimum: 0 }),
    events: t.Optional(t.Number({ minimum: 0 })),
    assets: t.Number({ minimum: 0 }),
  }),
  index: t.Object({
    projects: t.Array(ManifestProjectIndexSchema),
    sessions: t.Array(ManifestSessionIndexSchema),
    assets: t.Array(ManifestAssetIndexSchema),
  }),
  cleanup: t.Optional(t.Any()),
  provenance: t.Optional(t.Any()),
});

export function getManifestJsonSchema(): JsonObject {
  return JSON.parse(JSON.stringify(ManifestSchema)) as JsonObject;
}

export function validateEntryPath(entryPath: string): string {
  if (typeof entryPath !== "string" || !entryPath.length) {
    throw new StoreError("Archive entry path must be a non-empty string", 400);
  }
  if (entryPath.includes("\0")) {
    throw new StoreError(`Archive entry path contains null byte`, 400);
  }
  if (entryPath.includes("\\")) {
    throw new StoreError(`Archive entry path contains backslash: ${entryPath}`, 400);
  }
  if (entryPath.startsWith("/") || /^[a-zA-Z]:/.test(entryPath)) {
    throw new StoreError(`Archive entry path must be relative: ${entryPath}`, 400);
  }
  if (!isSafeRelativePath(entryPath)) {
    throw new StoreError(`Unsafe archive entry path: ${entryPath}`, 400);
  }
  const normalized = entryPath.replace(/\/+$/, "");
  if (!normalized || normalized.includes("//")) {
    throw new StoreError(`Invalid archive entry path: ${entryPath}`, 400);
  }
  return normalized;
}

function asObject(value: unknown, label: string): JsonObject {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new StoreError(`Invalid manifest: ${label} must be an object`, 400);
  }
  return value as JsonObject;
}

function asNonNegInt(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
    throw new StoreError(`Invalid manifest: ${label} must be a non-negative integer`, 400);
  }
  return value;
}

function asString(value: unknown, label: string): string {
  if (typeof value !== "string" || !value.length) {
    throw new StoreError(`Invalid manifest: ${label} must be a non-empty string`, 400);
  }
  return value;
}

function asNullableString(value: unknown, label: string): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string") {
    throw new StoreError(`Invalid manifest: ${label} must be a string or null`, 400);
  }
  return value;
}

function validateProjectIndex(raw: unknown): ManifestProjectIndex[] {
  if (!Array.isArray(raw)) {
    throw new StoreError("Invalid manifest: index.projects must be an array", 400);
  }
  return raw.map((item, i) => {
    const obj = asObject(item, `index.projects[${i}]`);
    return {
      id: asString(obj.id, `index.projects[${i}].id`),
      name: typeof obj.name === "string" ? obj.name : "",
      worktree: typeof obj.worktree === "string" ? obj.worktree : "",
      sessionCount: asNonNegInt(obj.sessionCount, `index.projects[${i}].sessionCount`),
    };
  });
}

function validateSessionIndex(raw: unknown): ManifestSessionIndex[] {
  if (!Array.isArray(raw)) {
    throw new StoreError("Invalid manifest: index.sessions must be an array", 400);
  }
  return raw.map((item, i) => {
    const obj = asObject(item, `index.sessions[${i}]`);
    const path = validateEntryPath(asString(obj.path, `index.sessions[${i}].path`));
    return {
      id: asString(obj.id, `index.sessions[${i}].id`),
      projectId: asNullableString(obj.projectId, `index.sessions[${i}].projectId`),
      parentId: asNullableString(obj.parentId, `index.sessions[${i}].parentId`),
      title: asNullableString(obj.title, `index.sessions[${i}].title`),
      vendor: asString(obj.vendor, `index.sessions[${i}].vendor`),
      path,
      messageCount: asNonNegInt(obj.messageCount, `index.sessions[${i}].messageCount`),
      eventCount: asNonNegInt(obj.eventCount ?? 0, `index.sessions[${i}].eventCount`),
      createdAt: asNullableString(obj.createdAt, `index.sessions[${i}].createdAt`),
      updatedAt: asNullableString(obj.updatedAt, `index.sessions[${i}].updatedAt`),
    };
  });
}

function validateAssetIndex(raw: unknown): ManifestAssetIndex[] {
  if (!Array.isArray(raw)) {
    throw new StoreError("Invalid manifest: index.assets must be an array", 400);
  }
  return raw.map((item, i) => {
    const obj = asObject(item, `index.assets[${i}]`);
    const sha256 = asString(obj.sha256, `index.assets[${i}].sha256`);
    if (!/^[a-f0-9]{64}$/i.test(sha256)) {
      throw new StoreError(`Invalid manifest: index.assets[${i}].sha256 is not a SHA-256 hex`, 400);
    }
    const path = validateEntryPath(asString(obj.path, `index.assets[${i}].path`));
    return {
      sha256: sha256.toLowerCase(),
      path,
      mime: asString(obj.mime, `index.assets[${i}].mime`),
      size: asNonNegInt(obj.size, `index.assets[${i}].size`),
      name: asNullableString(obj.name, `index.assets[${i}].name`),
    };
  });
}

function validateHeaderFields(obj: JsonObject): {
  profile: MbsksaccProfile;
  container: MbsksaccContainer;
  scope: MbsksaccScope;
  compression: MbsksaccCompression;
  exporter: { name: string; version: string };
  source: { vendors: string[]; kind: string };
} {
  if (obj.format !== "mbsksacc") {
    throw new StoreError(`Invalid manifest: expected format "mbsksacc"`, 400);
  }
  if (obj.formatVersion !== 1) {
    throw new StoreError(
      `Unsupported .mbsksacc formatVersion: ${String(obj.formatVersion)} (expected 1)`,
      400,
    );
  }
  if (obj.schemaVersion !== 1) {
    throw new StoreError(
      `Unsupported .mbsksacc schemaVersion: ${String(obj.schemaVersion)} (expected 1)`,
      400,
    );
  }
  const profile = obj.profile;
  if (profile !== "readable" && profile !== "compact") {
    throw new StoreError(`Invalid manifest: profile must be "readable" or "compact"`, 400);
  }
  const container = obj.container;
  if (container !== "zip" && container !== "tar.xz") {
    throw new StoreError(`Invalid manifest: container must be "zip" or "tar.xz"`, 400);
  }
  const scope = obj.scope;
  if (scope !== "session" && scope !== "library") {
    throw new StoreError(`Invalid manifest: scope must be "session" or "library"`, 400);
  }
  const compObj = asObject(obj.compression, "compression");
  if (compObj.codec !== "deflate" && compObj.codec !== "xz") {
    throw new StoreError(`Invalid manifest: compression.codec must be "deflate" or "xz"`, 400);
  }
  const compression: MbsksaccCompression = {
    codec: compObj.codec,
    ...(typeof compObj.level === "number" ? { level: compObj.level } : {}),
    ...(typeof compObj.preset === "string" ? { preset: compObj.preset } : {}),
  };
  const expObj = asObject(obj.exporter, "exporter");
  const exporter = {
    name: asString(expObj.name, "exporter.name"),
    version: asString(expObj.version, "exporter.version"),
  };
  const srcObj = asObject(obj.source, "source");
  if (!Array.isArray(srcObj.vendors) || !srcObj.vendors.every((v) => typeof v === "string")) {
    throw new StoreError("Invalid manifest: source.vendors must be an array of strings", 400);
  }
  const source = {
    vendors: srcObj.vendors as string[],
    kind: asString(srcObj.kind, "source.kind"),
  };
  return { profile, container, scope, compression, exporter, source };
}

function validateCleanupSummary(raw: unknown): CleanupTransformSummary | undefined {
  if (raw === undefined || raw === null) return undefined;
  const obj = asObject(raw, "cleanup");
  const countsObj = asObject(obj.counts, "cleanup.counts");
  const num = (key: string) => asNonNegInt(countsObj[key] ?? 0, `cleanup.counts.${key}`);
  if (!Array.isArray(obj.operations) || !obj.operations.every((item) => typeof item === "string")) {
    throw new StoreError("Invalid manifest: cleanup.operations must be an array of strings", 400);
  }
  return {
    presetId: asString(obj.presetId, "cleanup.presetId"),
    ...(typeof obj.presetName === "string" ? { presetName: obj.presetName } : {}),
    presetVersion: asNonNegInt(obj.presetVersion ?? 1, "cleanup.presetVersion"),
    appliedAt: toIsoUtc(asString(obj.appliedAt, "cleanup.appliedAt")) ?? new Date().toISOString(),
    operations: obj.operations as string[],
    counts: {
      toolCalls: num("toolCalls"),
      reasoning: num("reasoning"),
      messages: num("messages"),
      events: num("events"),
      assets: num("assets"),
      subagentMessages: num("subagentMessages"),
    },
    beforeBytes: asNonNegInt(obj.beforeBytes ?? 0, "cleanup.beforeBytes"),
    afterBytes: asNonNegInt(obj.afterBytes ?? 0, "cleanup.afterBytes"),
    removedBytes: asNonNegInt(obj.removedBytes ?? 0, "cleanup.removedBytes"),
    sourceSnapshotHash: asString(obj.sourceSnapshotHash, "cleanup.sourceSnapshotHash"),
  };
}

export function validateManifest(raw: unknown): MbsksaccManifest {
  const obj = asObject(raw, "root");
  const header = validateHeaderFields(obj);
  const exportedAt = toIsoUtc(asString(obj.exportedAt, "exportedAt"));
  if (!exportedAt) {
    throw new StoreError("Invalid manifest: exportedAt must be a valid ISO-8601 timestamp", 400);
  }
  const countsObj = asObject(obj.counts, "counts");
  const counts: MbsksaccManifest["counts"] = {
    projects: asNonNegInt(countsObj.projects, "counts.projects"),
    sessions: asNonNegInt(countsObj.sessions, "counts.sessions"),
    messages: asNonNegInt(countsObj.messages, "counts.messages"),
    assets: asNonNegInt(countsObj.assets, "counts.assets"),
    ...(countsObj.events !== undefined
      ? { events: asNonNegInt(countsObj.events, "counts.events") }
      : {}),
  };
  const indexObj = asObject(obj.index, "index");
  const index = {
    projects: validateProjectIndex(indexObj.projects),
    sessions: validateSessionIndex(indexObj.sessions),
    assets: validateAssetIndex(indexObj.assets),
  };
  const cleanup = validateCleanupSummary(obj.cleanup);
  const provenance =
    obj.provenance && typeof obj.provenance === "object" && !Array.isArray(obj.provenance)
      ? (obj.provenance as JsonObject)
      : undefined;
  return {
    format: "mbsksacc",
    formatVersion: 1,
    schemaVersion: 1,
    profile: header.profile,
    container: header.container,
    compression: header.compression,
    scope: header.scope,
    exportedAt,
    exporter: header.exporter,
    source: header.source,
    counts,
    index,
    ...(cleanup ? { cleanup } : {}),
    ...(provenance ? { provenance } : {}),
  };
}

export type BuildManifestInput = {
  profile: MbsksaccProfile;
  container: MbsksaccContainer;
  scope: MbsksaccScope;
  vendors: string[];
  sourceKind: string;
  projects: ManifestProjectIndex[];
  sessions: ManifestSessionIndex[];
  assets: ManifestAssetIndex[];
  exporterName?: string;
  exporterVersion?: string;
  exportedAt?: string;
  cleanup?: CleanupTransformSummary;
  provenance?: JsonObject;
};

export function buildManifest(input: BuildManifestInput): MbsksaccManifest {
  const compression: MbsksaccCompression =
    input.profile === "compact"
      ? { codec: "xz", preset: "9e" }
      : { codec: "deflate", level: 6 };
  const totalMessages = input.sessions.reduce((sum, s) => sum + s.messageCount, 0);
  const totalEvents = input.sessions.reduce((sum, s) => sum + s.eventCount, 0);
  return {
    format: "mbsksacc",
    formatVersion: 1,
    schemaVersion: 1,
    profile: input.profile,
    container: input.container,
    compression,
    scope: input.scope,
    exportedAt: input.exportedAt ?? new Date().toISOString(),
    exporter: {
      name: input.exporterName ?? "opencode-viewer-extender",
      version: input.exporterVersion ?? "1.7.0",
    },
    source: {
      vendors: Array.from(new Set(input.vendors)).sort(),
      kind: input.sourceKind,
    },
    counts: {
      projects: input.projects.length,
      sessions: input.sessions.length,
      messages: totalMessages,
      events: totalEvents,
      assets: input.assets.length,
    },
    index: {
      projects: input.projects,
      sessions: input.sessions,
      assets: input.assets,
    },
    ...(input.cleanup ? { cleanup: input.cleanup } : {}),
    ...(input.provenance ? { provenance: input.provenance } : {}),
  };
}
