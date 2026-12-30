import {
  closeSync,
  existsSync,
  mkdtempSync,
  openSync,
  rmSync,
  statSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

import type { LibraryStore, SessionStore } from "./core/ports";
import { StoreError } from "./core/registry";
import type {
  CleanupRules,
  CleanupPresetRecord,
  CleanupTransformSummary,
  CollectionPolicyRecord,
  JobRecord,
  LibraryCleanupRequest,
  LibraryPruneClass,
  LibraryPruneRequest,
  LibraryPruneScope,
  LibrarySearchRequest,
  LibrarySearchScope,
  LibrarySessionMetadata,
  LibraryTaskHooks,
  JsonObject,
  MbsksaccProfile,
  SessionLifecycle,
} from "./core/types";
import { badRequest, forbidden, json, newId, notFound, slugify } from "./core/util";
import { createExporter } from "./core/export";
import type { JobContext, JobManager } from "./jobs/service";
import type { ArchiveManager } from "./library/archive-service";
import { CopyCollectionService } from "./library/collection-service";
import type { MoveEvictService } from "./library/move-service";
import type { SourceHub } from "./library/source-hub";
import { openApiHandler } from "./docs/openapi";
import {
  StreamImportService,
  type StreamImportDateFilter,
  type StreamImportInput,
} from "./library/stream-import";
import { buildStandaloneHtml } from "./standalone";
import { exportStoreStreaming, streamExportedFile } from "./export/streaming-export";
import { validateListName, validateRetentionDays } from "../shared/validation";
import {
  ACCENT_COLOR_VALUES,
  THEME_PRESET_VALUES,
} from "../shared/appearance";

export type ExtensionContext = {
  library?: LibraryStore;
  archive?: ArchiveManager;
  jobs: JobManager;
  sourceHub: SourceHub;
  moveService?: MoveEvictService;
  mbsksaccMime: string;
  version?: string;
};

type JsonBody = Record<string, unknown>;

function jobHooks(job: JobContext): LibraryTaskHooks {
  return {
    onProgress: async (update) => {
      await job.update(update);
    },
    isCanceled: () => job.isCanceled(),
    throwIfCanceled: () => job.throwIfCanceled(),
  };
}

async function enqueueJob(
  ctx: ExtensionContext,
  type: string,
  payload: JsonObject,
  options: { total?: number; message?: string } | undefined,
  runner: (job: JobContext) => Promise<JsonObject | null | undefined>,
): Promise<JobRecord> {
  const job = await ctx.jobs.create(type, payload, options);
  void ctx.jobs.start(job.id, runner);
  return job;
}

function enqueueKnownJob(
  ctx: ExtensionContext,
  type: string,
  payload: JsonObject,
  options?: { total?: number; message?: string },
): Promise<JobRecord> {
  return enqueueJob(ctx, type, payload, options, (jobContext) =>
    runKnownJob(ctx, type, payload, jobContext),
  );
}

const KNOWN_JOB_TYPES = new Set([
  "prune-parts",
  "cleanup-apply",
  "delete-session",
  "delete-sessions",
  "delete-message",
  "delete-provider",
  "delete-list",
  "delete-pack",
  "delete-import",
  "import-archive",
  "export-library",
  "export-session",
]);

function decodeListChatId(chatId: string): string {
  const index = chatId.indexOf("::");
  return index >= 0 ? chatId.slice(index + 2) : chatId;
}

async function findActiveJob(
  ctx: ExtensionContext,
  type: string,
  matches: (payload: JsonObject) => boolean,
): Promise<JobRecord | undefined> {
  const jobs = await ctx.jobs.list();
  return jobs.find(
    (job) =>
      (job.status === "queued" || job.status === "running") &&
      job.type === type &&
      matches(job.payload ?? {}),
  );
}

function resolveJobStore(ctx: ExtensionContext, sourceId: string | null | undefined) {
  if (sourceId && sourceId.length) return ctx.sourceHub.getStore(sourceId);
  if (ctx.library) return ctx.library as unknown as import("./core/ports").SessionStore;
  return ctx.sourceHub.getStore();
}

async function runKnownJob(
  ctx: ExtensionContext,
  type: string,
  payload: JsonObject,
  job: JobContext,
): Promise<JsonObject | null | undefined> {
  const hooks = jobHooks(job);
  switch (type) {
    case "prune-parts": {
      if (!ctx.library?.pruneLibraryParts) throw new StoreError("Library pruning is not supported", 403);
      const result = await ctx.library.pruneLibraryParts(payload as unknown as LibraryPruneRequest, hooks);
      return result as unknown as JsonObject;
    }
    case "cleanup-apply": {
      if (!ctx.library?.applyLibraryCleanup) {
        throw new StoreError("Library cleanup is not supported", 403);
      }
      const result = await ctx.library.applyLibraryCleanup(
        payload as unknown as LibraryCleanupRequest,
        hooks,
      );
      return result as unknown as JsonObject;
    }
    case "delete-session": {
      const sessionId = String(payload.sessionId ?? "");
      if (!ctx.library?.deleteLibrarySession) {
        throw new StoreError("Session delete is not supported", 403);
      }
      await job.update({ message: "Deleting chat", total: 1 });
      const result = await ctx.library.deleteLibrarySession(sessionId, hooks);
      await job.update({ progress: 1, total: 1, message: "Deleted chat" });
      return { sessionId, result } as unknown as JsonObject;
    }
    case "delete-sessions": {
      const sessionIds = Array.isArray(payload.sessionIds)
        ? payload.sessionIds.filter((value): value is string => typeof value === "string")
        : [];
      if (!ctx.library?.deleteSessions) throw new StoreError("Session delete is not supported", 403);
      const result = await ctx.library.deleteSessions(sessionIds, hooks);
      return { sessionIds, ...result } as unknown as JsonObject;
    }
    case "delete-message": {
      const sessionId = String(payload.sessionId ?? "");
      const messageId = String(payload.messageId ?? "");
      if (!ctx.library?.deleteLibraryMessage) {
        throw new StoreError("Message delete is not supported", 403);
      }
      const result = await ctx.library.deleteLibraryMessage(sessionId, messageId, hooks);
      return { sessionId, messageId, result } as unknown as JsonObject;
    }
    case "delete-provider": {
      const providers = Array.isArray(payload.providers)
        ? payload.providers.map((value) => String(value ?? "").trim()).filter(Boolean)
        : [String(payload.provider ?? payload.vendor ?? "").trim()].filter(Boolean);
      if (!providers.length) throw new StoreError("provider is required", 400);
      if (!ctx.library?.listSessionIdsByProvider || !ctx.library.deleteSessions) {
        throw new StoreError("Provider delete is not supported", 403);
      }
      await job.update({ message: `Resolving chats for ${providers.join(", ")}` });
      const sessionIdSet = new Set<string>();
      for (const provider of providers) {
        const ids = await ctx.library.listSessionIdsByProvider(provider);
        for (const id of ids) sessionIdSet.add(id);
      }
      const sessionIds = Array.from(sessionIdSet);
      await job.update({ total: sessionIds.length, message: `Deleting ${sessionIds.length} chats` });
      const result = await ctx.library.deleteSessions(sessionIds, hooks);
      return {
        ...(providers.length === 1 ? { provider: providers[0] } : { providers }),
        ...result,
      } as unknown as JsonObject;
    }
    case "delete-list": {
      const listId = String(payload.listId ?? "");
      const deleteChats = payload.deleteChats === true;
      if (!ctx.library?.listSavedLists || !ctx.library.deleteSavedList) {
        throw new StoreError("Saved lists are not supported", 403);
      }
      const lists = await ctx.library.listSavedLists();
      const target = lists.find((list) => list.id === listId);
      if (!target) return { listId, deleted: false, alreadyDeleted: true };
      let removedSessions = 0;
      if (deleteChats) {
        const chatIds = Array.from(
          new Set((target.items ?? []).map((item) => decodeListChatId(item.chatId)).filter(Boolean)),
        );
        if (chatIds.length && ctx.library.deleteSessions) {
          await job.update({ total: chatIds.length, message: "Deleting chats in list" });
          const result = await ctx.library.deleteSessions(chatIds, hooks);
          removedSessions = result.removedSessions;
        }
      }
      await ctx.library.deleteSavedList(listId);
      await job.update({ progress: 1, total: 1, message: "Deleted list" });
      return {
        listId,
        deleted: true,
        deleteChats,
        removedSessions,
        listDeleted: true,
      } as unknown as JsonObject;
    }
    case "delete-pack": {
      const packId = String(payload.packId ?? "");
      if (!ctx.library?.deletePack) throw new StoreError("Pack delete is not supported", 403);
      const result = await ctx.library.deletePack(packId, hooks);
      return { packId, ...result } as unknown as JsonObject;
    }
    case "delete-import": {
      const importId = String(payload.importId ?? "");
      if (!ctx.library?.deleteImportData) {
        throw new StoreError("Import delete is not supported", 403);
      }
      const result = await ctx.library.deleteImportData(importId, hooks);
      return result as unknown as JsonObject;
    }
    case "import-archive": {
      if (!ctx.archive) throw new StoreError("Library archive service is not available", 403);
      const path = String(payload.path ?? "");
      const filename = String(payload.filename ?? "archive.mbsksacc");
      const validationMode = payload.validationMode === "strict" ? "strict" : "tolerant";
      const origin = typeof payload.origin === "string" ? payload.origin : "import";
      const cleanupDir = typeof payload.cleanupDir === "string" ? payload.cleanupDir : null;
      try {
        await job.update({ message: "Importing archive" });
        const result = await ctx.archive.importPath(path, { validationMode, origin });
        const record = result as unknown as {
          pack?: { id?: string; sessionCount?: number };
          deduplicated?: boolean;
        };
        const sessionCount = Number(record.pack?.sessionCount ?? 0);
        try {
          if (ctx.library?.createImport) {
            await ctx.library.createImport({
              vendor: "archive",
              sourceId: filename || path || "archive",
              mode: "copy",
              status: "completed",
              completedAt: new Date().toISOString(),
              totalCount: sessionCount,
              importedCount: record.deduplicated ? 0 : sessionCount,
              skippedCount: record.deduplicated ? sessionCount : 0,
              failedCount: 0,
              packId: record.pack?.id ?? null,
              options: { origin: "file", filename, path },
              resultJson: {
                packId: record.pack?.id ?? null,
                sessionCount,
                deduplicated: record.deduplicated === true,
              },
            });
          }
        } catch {
          /* import history is best effort */
        }
        return { ok: true, ...(result as unknown as JsonObject) };
      } finally {
        if (cleanupDir) {
          rmSync(cleanupDir, { recursive: true, force: true });
        }
      }
    }
    case "export-library": {
      if (!ctx.archive) throw new StoreError("Library archive service is not available", 403);
      const sourceId = typeof payload.sourceId === "string" ? payload.sourceId : null;
      const store = resolveJobStore(ctx, sourceId);
      const format =
        typeof payload.format === "string" ? payload.format.toLowerCase() : "mbsksacc";
      const profile = payload.profile === "compact" ? "compact" : "readable";
      const sessionIds = Array.isArray(payload.sessionIds)
        ? payload.sessionIds.filter((value): value is string => typeof value === "string")
        : undefined;
      const projectIds = Array.isArray(payload.projectIds)
        ? payload.projectIds.filter((value): value is string => typeof value === "string")
        : undefined;
      const includeSubagents = payload.includeSubagents !== false;
      const filenameStem = typeof payload.filename === "string" ? payload.filename : undefined;
      await job.update({ message: `Exporting ${format}` });
      let filePath: string;
      let filename: string;
      let contentType = ctx.mbsksaccMime;
      let cleanup: (() => void) | null = null;
      if (format === "mbsksacc") {
        const exported = await exportStoreStreaming(store, {
          profile,
          sessionIds,
          projectIds,
          includeSubagents,
          filenameStem,
        });
        filePath = exported.filePath;
        filename = exported.filename;
        cleanup = exported.cleanup;
      } else {
        try {
          const exported = await ctx.archive.exportStore(store, {
            profile,
            sessionIds,
            projectIds,
            includeSubagents,
            filename: filenameStem,
          });
          const tempDir = mkdtempSync(join(tmpdir(), "ocv-export-"));
          cleanup = () => {
            try {
              rmSync(tempDir, { recursive: true, force: true });
            } catch {
              /* ignore */
            }
          };
          if (format === "json") {
            const decoded = await ctx.archive.importer.decodeBytes(exported.bytes, undefined, {
              validationMode: "tolerant",
            });
            const payloadJson = {
              schemaVersion: 1,
              exportedAt: new Date().toISOString(),
              manifest: exported.manifest,
              sessions: Array.from(decoded.sessions.values()).map((entry) => ({
                session: entry.session,
                events: entry.events,
                messages: entry.messages,
              })),
            };
            filePath = join(tempDir, exported.filename.replace(/\.mbsksacc$/, ".json"));
            writeFileSync(filePath, JSON.stringify(payloadJson, null, 2));
            filename = exported.filename.replace(/\.mbsksacc$/, ".json");
            contentType = "application/json; charset=utf-8";
          } else {
            filePath = join(tempDir, exported.filename.replace(/\.mbsksacc$/, ".html"));
            const html = `<!doctype html><html><head><meta charset="utf-8"><title>Library Export</title></head><body><h1>Library Export</h1><pre>${JSON.stringify(exported.manifest, null, 2)}</pre></body></html>`;
            writeFileSync(filePath, html);
            filename = exported.filename.replace(/\.mbsksacc$/, ".html");
            contentType = "text/html; charset=utf-8";
          }
        } catch (error) {
          throw error;
        }
      }
      try {
        if (
          payload.deleteFromLibrary === true &&
          store.kind === "library" &&
          sessionIds &&
          sessionIds.length
        ) {
          const library = store as unknown as import("./core/ports").LibraryStore;
          await library.deleteSessions?.(sessionIds, hooks);
        }
        let size = 0;
        try {
          size = statSync(filePath).size;
        } catch {
          size = 0;
        }
        await job.update({ progress: 1, total: 1, message: "Export ready" });
        return { filePath, filename, contentType, size } as unknown as JsonObject;
      } catch (error) {
        cleanup?.();
        throw error;
      }
    }
    case "export-session": {
      const sessionId = String(payload.sessionId ?? "");
      const format = typeof payload.format === "string" ? payload.format.toLowerCase() : "mbsksacc";
      const sourceId = typeof payload.sourceId === "string" ? payload.sourceId : null;
      const store = resolveJobStore(ctx, sourceId);
      const profile = payload.profile === "compact" ? "compact" : "readable";
      const includeSubagents = payload.includeSubagents !== false;
      await job.update({ message: `Exporting chat (${format})` });
      let filePath: string;
      let filename: string;
      let contentType = ctx.mbsksaccMime;
      let cleanup: (() => void) | null = null;
      if (format === "mbsksacc") {
        const exported = await exportStoreStreaming(store, {
          profile,
          includeSubagents,
          sessionIds: [sessionId],
        });
        filePath = exported.filePath;
        filename = exported.filename;
        cleanup = exported.cleanup;
      } else {
        const tempDir = mkdtempSync(join(tmpdir(), "ocv-export-"));
        cleanup = () => {
          try {
            rmSync(tempDir, { recursive: true, force: true });
          } catch {
            /* ignore */
          }
        };
        const exporter = ctx.archive?.exporter ?? createExporter(store);
        const doc = await exporter.buildDocument(sessionId);
        if (!doc) {
          cleanup();
          throw new StoreError("Session not found", 404);
        }
        const stem = slugify(doc.session.title ?? "session");
        if (format === "json") {
          filePath = join(tempDir, `${stem}.json`);
          writeFileSync(filePath, exporter.renderJson(doc));
          filename = `${stem}.json`;
          contentType = "application/json; charset=utf-8";
        } else if (format === "html") {
          filePath = join(tempDir, `${stem}.html`);
          writeFileSync(filePath, exporter.renderHtml(doc));
          filename = `${stem}.html`;
          contentType = "text/html; charset=utf-8";
        } else {
          filePath = join(tempDir, `${stem}.md`);
          writeFileSync(filePath, exporter.renderMarkdown(doc));
          filename = `${stem}.md`;
          contentType = "text/markdown; charset=utf-8";
        }
      }
      try {
        if (
          payload.deleteFromLibrary === true &&
          store.kind === "library"
        ) {
          const library = store as unknown as import("./core/ports").LibraryStore;
          await library.deleteSessions?.([sessionId], hooks);
        }
        let size = 0;
        try {
          size = statSync(filePath).size;
        } catch {
          size = 0;
        }
        await job.update({ progress: 1, total: 1, message: "Export ready" });
        return {
          filePath,
          filename,
          contentType,
          size,
          sessionId,
        } as unknown as JsonObject;
      } catch (error) {
        cleanup?.();
        throw error;
      }
    }
    default:
      throw new StoreError(`Job type "${type}" cannot run in the background`, 400);
  }
}


async function readJson(req: Request): Promise<JsonBody | null> {
  try {
    const parsed = (await req.json()) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as JsonBody;
    }
    return null;
  } catch {
    return null;
  }
}

function parseValidationMode(raw: unknown): "tolerant" | "strict" {
  return String(raw ?? "").toLowerCase() === "strict" ? "strict" : "tolerant";
}

function bytesResponse(
  bytes: Uint8Array,
  contentType: string,
  filename: string,
  extraHeaders?: Record<string, string>,
): Response {
  const safeFilename = filename.replace(/[^\w.\-]+/g, "_").slice(0, 160) || "export.bin";
  return new Response(bytes as unknown as BodyInit, {
    headers: {
      "Content-Type": contentType,
      "Content-Disposition": `attachment; filename="${safeFilename}"`,
      "Cache-Control": "no-store",
      ...(extraHeaders ?? {}),
    },
  });
}

function sanitizeAssetMime(mime: string | null | undefined): string {
  const raw = String(mime ?? "application/octet-stream").toLowerCase();
  if (/^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(raw)) return raw;
  return "application/octet-stream";
}

function sanitizeDownloadName(name: string | null | undefined, fallback: string): string {
  return (name ?? fallback).replace(/[^\w.\-]+/g, "_").slice(0, 160) || fallback;
}

async function readArchiveRequest(
  req: Request,
  url: URL,
): Promise<{
  bytes?: Uint8Array;
  path?: string;
  cleanupDir?: string;
  filename: string;
  mode: "tolerant" | "strict";
  origin?: string;
}> {
  const stageTempFile = async (filename: string, source: Request | Blob): Promise<{ dir: string; path: string }> => {
    const dir = mkdtempSync(join(tmpdir(), "ocv-upload-"));
    const safeName = (filename || "archive.mbsksacc").replace(/[\\/]/g, "_").slice(0, 200);
    const tempPath = join(dir, safeName || "archive.mbsksacc");
    const fd = openSync(tempPath, "w");
    try {
      const body = source instanceof Request ? source.body : source.stream();
      if (body) {
        const reader = body.getReader();
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (value && value.byteLength) writeSync(fd, value);
          }
        } finally {
          reader.releaseLock();
        }
      }
    } finally {
      closeSync(fd);
    }
    return { dir, path: tempPath };
  };
  const contentType = req.headers.get("content-type") ?? "";
  const mode = parseValidationMode(url.searchParams.get("validationMode"));
  if (contentType.includes("multipart/form-data")) {
    const form = await req.formData();
    const fileValue = form.get("file");
    const pathValue = form.get("path");
    const formMode = form.get("validationMode");
    const resolvedMode = parseValidationMode(formMode ?? mode);
    if (fileValue && typeof fileValue !== "string") {
      const file = fileValue as File;
      const staged = await stageTempFile(file.name || "archive.mbsksacc", file);
      return {
        path: staged.path,
        cleanupDir: staged.dir,
        filename: file.name || "archive.mbsksacc",
        mode: resolvedMode,
        origin: typeof form.get("origin") === "string" ? String(form.get("origin")) : "import",
      };
    }
    if (typeof pathValue === "string" && pathValue.trim()) {
      return {
        path: pathValue.trim(),
        filename: pathValue.split(/[\\/]/).pop() ?? "archive.mbsksacc",
        mode: resolvedMode,
        origin: typeof form.get("origin") === "string" ? String(form.get("origin")) : "import",
      };
    }
    throw new StoreError("Multipart archive request requires a file or path", 400);
  }
  if (contentType.includes("application/json")) {
    const body = (await readJson(req)) ?? {};
    if (typeof body.path === "string" && body.path.trim()) {
      return {
        path: body.path.trim(),
        filename: body.path.trim().split(/[\\/]/).pop() ?? "archive.mbsksacc",
        mode: parseValidationMode(body.validationMode ?? mode),
        origin: typeof body.origin === "string" ? body.origin : "import",
      };
    }
    if (typeof body.base64 === "string") {
      const bytes = Uint8Array.from(Buffer.from(body.base64, "base64"));
      return {
        bytes,
        filename: typeof body.filename === "string" ? body.filename : "archive.mbsksacc",
        mode: parseValidationMode(body.validationMode ?? mode),
        origin: typeof body.origin === "string" ? body.origin : "import",
      };
    }
    throw new StoreError("JSON archive request requires path or base64", 400);
  }
  const rawHeaderName = req.headers.get("x-filename") ?? url.searchParams.get("filename");
  let filename = "archive.mbsksacc";
  if (rawHeaderName) {
    try {
      filename = decodeURIComponent(rawHeaderName);
    } catch {
      filename = rawHeaderName;
    }
  }
  if (!req.body) throw new StoreError("Empty archive upload", 400);
  const staged = await stageTempFile(filename, req);
  if (!statSync(staged.path).size) {
    rmSync(staged.dir, { recursive: true, force: true });
    throw new StoreError("Empty archive upload", 400);
  }
  return {
    path: staged.path,
    cleanupDir: staged.dir,
    filename,
    mode,
    origin: url.searchParams.get("origin") ?? "import",
  };
}

function normalizeCleanupRules(raw: unknown): CleanupRules {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const input = raw as JsonBody;
  const rules: CleanupRules = {};
  if (typeof input.toolCalls === "string") rules.toolCalls = input.toolCalls as CleanupRules["toolCalls"];
  if (input.reasoning === "keep" || input.reasoning === "drop") rules.reasoning = input.reasoning;
  if (input.subagents && typeof input.subagents === "object" && !Array.isArray(input.subagents)) {
    const sub = input.subagents as JsonBody;
    rules.subagents = {
      ...(sub.reasoning === "keep" || sub.reasoning === "drop" ? { reasoning: sub.reasoning } : {}),
      ...(typeof sub.toolCalls === "string" ? { toolCalls: sub.toolCalls as CleanupRules["toolCalls"] } : {}),
      ...(typeof sub.collapseTranscript === "boolean" ? { collapseTranscript: sub.collapseTranscript } : {}),
      ...(typeof sub.dropEvents === "boolean" ? { dropEvents: sub.dropEvents } : {}),
      ...(typeof sub.keepNested === "boolean" ? { keepNested: sub.keepNested } : {}),
    };
  }
  if (input.assets && typeof input.assets === "object" && !Array.isArray(input.assets)) {
    const assets = input.assets as JsonBody;
    rules.assets = {
      ...(typeof assets.gcUnreferenced === "boolean" ? { gcUnreferenced: assets.gcUnreferenced } : {}),
    };
  }
  if (input.scope && typeof input.scope === "object" && !Array.isArray(input.scope)) {
    const scope = input.scope as JsonBody;
    rules.scope = {
      ...(Array.isArray(scope.projectIds)
        ? { projectIds: scope.projectIds.filter((v): v is string => typeof v === "string") }
        : {}),
      ...(Array.isArray(scope.vendors)
        ? { vendors: scope.vendors.filter((v): v is string => typeof v === "string") }
        : {}),
      ...(Array.isArray(scope.sessionIds)
        ? { sessionIds: scope.sessionIds.filter((v): v is string => typeof v === "string") }
        : {}),
      ...(Array.isArray(scope.tags)
        ? { tags: scope.tags.filter((v): v is string => typeof v === "string") }
        : {}),
      ...(typeof scope.olderThanDays === "number" ? { olderThanDays: scope.olderThanDays } : {}),
      ...(typeof scope.rootOnly === "boolean" ? { rootOnly: scope.rootOnly } : {}),
      ...(typeof scope.includeSubagents === "boolean"
        ? { includeSubagents: scope.includeSubagents }
        : {}),
    };
  }
  return rules;
}

async function resolveRules(
  body: JsonBody,
  library?: LibraryStore,
): Promise<{
  rules: CleanupRules;
  presetId?: string;
  presetName?: string;
  presetVersion?: number;
}> {
  const presetKey =
    typeof body.presetId === "string"
      ? body.presetId
      : typeof body.presetName === "string"
        ? body.presetName
        : typeof body.preset === "string"
          ? body.preset
          : undefined;
  if (presetKey && library) {
    const presets = library.listCleanupPresets ? await library.listCleanupPresets() : [];
    const found =
      presets.find((p) => p.id === presetKey) ||
      presets.find((p) => p.name.toLowerCase() === presetKey.toLowerCase());
    if (!found) throw new StoreError(`Cleanup preset not found: ${presetKey}`, 404);
    const override =
      body.rules && typeof body.rules === "object" && !Array.isArray(body.rules)
        ? normalizeCleanupRules(body.rules)
        : {};
    return {
      rules: { ...found.rules, ...override },
      presetId: found.id,
      presetName: found.name,
      presetVersion: found.version,
    };
  }
  return {
    rules: normalizeCleanupRules(body.rules ?? body.cleanup),
    ...(presetKey ? { presetId: presetKey, presetName: presetKey, presetVersion: 1 } : {}),
  };
}

function mergeCleanupRules(base: CleanupRules, override: CleanupRules): CleanupRules {
  const merged: CleanupRules = { ...base, ...override };
  if (base.subagents || override.subagents) {
    merged.subagents = { ...(base.subagents ?? {}), ...(override.subagents ?? {}) };
  }
  if (base.assets || override.assets) {
    merged.assets = { ...(base.assets ?? {}), ...(override.assets ?? {}) };
  }
  if (base.scope || override.scope) {
    merged.scope = { ...(base.scope ?? {}), ...(override.scope ?? {}) };
  }
  return merged;
}

type ResolvedCollectionPolicy = {
  mode: "copy" | "clear";
  rules: CleanupRules;
  presetId?: string;
  presetName?: string;
  presetVersion?: number;
  profile: MbsksaccProfile;
  includeSubagents: boolean;
  retentionDays?: number;
  skipBackup: boolean;
  confirmIrreversible: boolean;
  sourceId?: string;
  sessionIds?: string[];
  now?: number;
};

function parsePolicyMode(raw: JsonBody, body: JsonBody): "copy" | "clear" {
  const modeValue = body.mode !== undefined ? body.mode : raw.mode;
  if (modeValue !== undefined && modeValue !== null && modeValue !== "") {
    if (typeof modeValue !== "string") throw new StoreError("Invalid collection mode", 400);
    const normalized = modeValue.trim().toLowerCase();
    if (["copy", "copy-only", "copy_only", "library"].includes(normalized)) return "copy";
    if (
      [
        "clear",
        "evict",
        "move",
        "move-evict",
        "move_evict",
        "import-clear",
        "clear-source",
        "clear_source",
      ].includes(normalized)
    ) {
      return "clear";
    }
    throw new StoreError(`Invalid collection mode: ${modeValue}`, 400);
  }
  const clearFlag =
    (body.clearSource !== undefined ? body.clearSource : undefined) ??
    (body.evict !== undefined ? body.evict : undefined) ??
    (raw.clearSource !== undefined ? raw.clearSource : undefined) ??
    (raw.evict !== undefined ? raw.evict : undefined);
  return clearFlag === true ? "clear" : "copy";
}

function parsePolicyNow(raw: unknown): number | undefined {
  if (raw === undefined || raw === null || raw === "") return undefined;
  if (typeof raw === "number" && Number.isFinite(raw)) return raw;
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (/^-?\d+$/.test(trimmed)) {
      const numeric = Number(trimmed);
      if (Number.isFinite(numeric)) return numeric;
    }
    const parsed = Date.parse(trimmed);
    if (Number.isFinite(parsed)) return parsed;
  }
  throw new StoreError("Invalid now timestamp", 400);
}

function parsePolicyProfile(raw: unknown): MbsksaccProfile {
  if (raw === undefined || raw === null || raw === "") return "readable";
  if (raw === "readable" || raw === "compact") return raw;
  throw new StoreError("Profile must be readable or compact", 400);
}

async function resolveCollectionPolicy(
  policyRules: JsonBody,
  body: JsonBody,
  ctx: ExtensionContext,
  url: URL,
): Promise<ResolvedCollectionPolicy> {
  const raw = policyRules;
  const direct = normalizeCleanupRules({
    toolCalls: raw.toolCalls,
    reasoning: raw.reasoning,
    subagents: raw.subagents,
    assets: raw.assets,
    scope: raw.scope,
  });
  const cleanupRaw =
    raw.cleanup && typeof raw.cleanup === "object" && !Array.isArray(raw.cleanup)
      ? (raw.cleanup as JsonBody)
      : undefined;
  const nested = cleanupRaw ? normalizeCleanupRules(cleanupRaw) : {};
  const explicit = mergeCleanupRules(nested, direct);
  if (!explicit.scope?.sessionIds && Array.isArray(raw.sessionIds)) {
    const ids = raw.sessionIds.filter((v): v is string => typeof v === "string");
    if (ids.length) explicit.scope = { ...(explicit.scope ?? {}), sessionIds: ids };
  }
  const ageAlias =
    raw.olderThanDays ?? raw.ageDays ?? cleanupRaw?.olderThanDays ?? cleanupRaw?.ageDays;
  if (ageAlias !== undefined && explicit.scope?.olderThanDays === undefined) {
    if (typeof ageAlias !== "number" || !Number.isFinite(ageAlias) || ageAlias < 0) {
      throw new StoreError("olderThanDays must be a non-negative number", 400);
    }
    explicit.scope = { ...(explicit.scope ?? {}), olderThanDays: ageAlias };
  }
  if (
    explicit.scope?.olderThanDays !== undefined &&
    (typeof explicit.scope.olderThanDays !== "number" ||
      !Number.isFinite(explicit.scope.olderThanDays) ||
      explicit.scope.olderThanDays < 0)
  ) {
    throw new StoreError("olderThanDays must be a non-negative number", 400);
  }
  const sessionIds = Array.isArray(body.sessionIds)
    ? body.sessionIds.filter((v): v is string => typeof v === "string")
    : undefined;

  const presetKey =
    typeof raw.presetId === "string"
      ? raw.presetId
      : typeof raw.presetName === "string"
        ? raw.presetName
        : typeof raw.preset === "string"
          ? raw.preset
          : undefined;
  let rules: CleanupRules = explicit;
  let presetId: string | undefined;
  let presetName: string | undefined;
  let presetVersion: number | undefined;
  if (presetKey) {
    const library = ctx.library;
    let found: CleanupPresetRecord | null = null;
    if (library?.getCleanupPreset) {
      try {
        found = await library.getCleanupPreset(presetKey);
      } catch {
        found = null;
      }
    }
    if (!found && library?.listCleanupPresets) {
      const presets = await library.listCleanupPresets();
      found =
        presets.find((p) => p.id === presetKey) ||
        presets.find((p) => p.name.toLowerCase() === presetKey.toLowerCase()) ||
        null;
    }
    if (!found) throw new StoreError(`Cleanup preset not found: ${presetKey}`, 404);
    rules = mergeCleanupRules(found.rules, explicit);
    presetId = found.id;
    presetName = found.name;
    presetVersion = found.version;
  }
  {
    const scope = rules.scope ?? {};
    const hasSelectionScope =
      scope.olderThanDays !== undefined ||
      (scope.projectIds?.length ?? 0) > 0 ||
      (scope.vendors?.length ?? 0) > 0 ||
      (scope.sessionIds?.length ?? 0) > 0 ||
      (scope.tags?.length ?? 0) > 0;
    const ageBased =
      raw.ageBased === true ||
      raw.mode === "age" ||
      raw.strategy === "age" ||
      raw.selection === "age";
    const hasBodySelection = Boolean(sessionIds && sessionIds.length);
    if (raw.includeAll !== true && scope.olderThanDays === undefined && (ageBased || (!hasSelectionScope && !hasBodySelection))) {
      rules = { ...rules, scope: { ...scope, olderThanDays: 7 } };
    }
  }

  const profile = parsePolicyProfile(raw.profile);

  let retentionDays: number | undefined;
  if (raw.retentionDays !== undefined && raw.retentionDays !== null) {
    if (typeof raw.retentionDays !== "number" || !Number.isFinite(raw.retentionDays) || raw.retentionDays <= 0) {
      throw new StoreError("retentionDays must be a positive number", 400);
    }
    retentionDays = raw.retentionDays;
  }

  const skipBackup = raw.skipBackup === true;
  const confirmIrreversible = raw.confirmIrreversible === true;
  const includeSubagents =
    typeof raw.includeSubagents === "boolean"
      ? raw.includeSubagents
      : typeof rules.scope?.includeSubagents === "boolean"
        ? rules.scope.includeSubagents
        : true;

  const bodySourceId = typeof body.sourceId === "string" && body.sourceId ? body.sourceId : undefined;
  const querySourceId = url.searchParams.get("source") ?? undefined;
  const ruleSourceId = typeof raw.sourceId === "string" && raw.sourceId ? raw.sourceId : undefined;
  const sourceId = bodySourceId ?? querySourceId ?? ruleSourceId;

  const now = parsePolicyNow(body.now);
  const mode = parsePolicyMode(raw, body);

  return {
    mode,
    rules,
    ...(presetId ? { presetId, presetName, presetVersion } : {}),
    profile,
    includeSubagents,
    ...(retentionDays !== undefined ? { retentionDays } : {}),
    skipBackup,
    confirmIrreversible,
    ...(sourceId ? { sourceId } : {}),
    ...(sessionIds ? { sessionIds } : {}),
    ...(now !== undefined ? { now } : {}),
  };
}

function collectionPolicyMoveInput(
  resolved: ResolvedCollectionPolicy,
  ctx: ExtensionContext,
  url: URL,
  options?: { dryRun?: boolean; includeNow?: boolean },
): {
  sourceStore: SessionStore;
  sourceId?: string;
  sessionIds?: string[];
  rules: CleanupRules;
  presetId?: string;
  presetName?: string;
  presetVersion?: number;
  profile: MbsksaccProfile;
  includeSubagents: boolean;
  retentionDays?: number;
  skipBackup: boolean;
  confirmIrreversible: boolean;
  dryRun: boolean;
  now?: number;
} {
  const sourceStore = resolved.sourceId
    ? ctx.sourceHub.getStore(resolved.sourceId)
    : ctx.sourceHub.resolveRequestSource(url).store;
  return {
    sourceStore,
    ...(resolved.sourceId ? { sourceId: resolved.sourceId } : {}),
    ...(resolved.sessionIds ? { sessionIds: resolved.sessionIds } : {}),
    rules: resolved.rules,
    ...(resolved.presetId
      ? {
          presetId: resolved.presetId,
          presetName: resolved.presetName,
          presetVersion: resolved.presetVersion,
        }
      : {}),
    profile: resolved.profile,
    includeSubagents: resolved.includeSubagents,
    ...(resolved.retentionDays !== undefined ? { retentionDays: resolved.retentionDays } : {}),
    skipBackup: resolved.skipBackup,
    confirmIrreversible: resolved.confirmIrreversible,
    dryRun: options?.dryRun === true,
    ...(options?.includeNow && resolved.now !== undefined ? { now: resolved.now } : {}),
  };
}

async function findCollectionPolicy(
  ctx: ExtensionContext,
  id: string,
): Promise<CollectionPolicyRecord | null> {
  if (!ctx.library?.listCollectionPolicies) return null;
  const policies = await ctx.library.listCollectionPolicies();
  return policies.find((p) => p.id === id) ?? null;
}

function metadataFallback(logicalSessionId: string): LibrarySessionMetadata {
  const now = new Date().toISOString();
  return {
    logicalSessionId,
    starred: false,
    pinned: false,
    hidden: false,
    trashed: false,
    lifecycle: "imported",
    note: null,
    createdAt: now,
    updatedAt: now,
    tags: [],
    provenance: {},
  };
}

async function resolveLogicalId(
  sourceHub: SourceHub,
  url: URL,
  rawId: string,
): Promise<string> {
  const { store } = sourceHub.resolveRequestSource(url);
  try {
    const session = await store.getSession(rawId);
    if (session) {
      return session.logicalId ?? `${session.vendor ?? store.id}:${session.id}`;
    }
  } catch {
    /* fall through to raw id */
  }
  return rawId;
}

async function handleMetadata(
  req: Request,
  url: URL,
  pathname: string,
  ctx: ExtensionContext,
): Promise<Response | null> {
  const match = pathname.match(/^\/api\/sessions\/([^/]+)\/(metadata|tags|trash|restore|purge)$/);
  if (!match) return null;
  const library = ctx.library;
  if (!library) return forbidden("Library is not available");
  const sessionId = decodeURIComponent(match[1]);
  const action = match[2];
  const method = req.method.toUpperCase();
  const logicalId = await resolveLogicalId(ctx.sourceHub, url, sessionId);
  if (action === "metadata") {
    if (method === "GET") {
      const meta = library.getSessionMetadata
        ? await library.getSessionMetadata(logicalId)
        : null;
      return json({ metadata: meta ?? metadataFallback(logicalId), logicalSessionId: logicalId });
    }
    if (method === "PATCH" || method === "PUT" || method === "POST") {
      const body = (await readJson(req)) ?? {};
      if (!library.updateSessionFlags) return forbidden("Library metadata updates not supported");
      const flags: Parameters<NonNullable<LibraryStore["updateSessionFlags"]>>[1] = {};
      if (typeof body.starred === "boolean") flags.starred = body.starred;
      if (typeof body.pinned === "boolean") flags.pinned = body.pinned;
      if (typeof body.hidden === "boolean") flags.hidden = body.hidden;
      if (typeof body.trashed === "boolean") flags.trashed = body.trashed;
      if (typeof body.lifecycle === "string") flags.lifecycle = body.lifecycle as SessionLifecycle;
      if (typeof body.note === "string" || body.note === null) flags.note = body.note as string | null;
      if (body.provenance && typeof body.provenance === "object" && !Array.isArray(body.provenance)) {
        flags.provenance = body.provenance as Record<string, never>;
      }
      let metadata = await library.updateSessionFlags(logicalId, flags);
      if (Array.isArray(body.tags) && library.setSessionTags) {
        await library.setSessionTags(
          logicalId,
          body.tags.filter((tag): tag is string => typeof tag === "string"),
        );
        metadata = (await library.getSessionMetadata?.(logicalId)) ?? metadata;
      }
      return json({ metadata, logicalSessionId: logicalId });
    }
    return null;
  }
  if (action === "tags") {
    if (method === "GET") {
      const meta = library.getSessionMetadata ? await library.getSessionMetadata(logicalId) : null;
      return json({ tags: meta?.tags ?? [], logicalSessionId: logicalId });
    }
    if (method === "POST" || method === "PUT" || method === "PATCH") {
      if (!library.setSessionTags) return forbidden("Library tags not supported");
      const body = (await readJson(req)) ?? {};
      const tagNames = Array.isArray(body.tags)
        ? body.tags.filter((tag): tag is string => typeof tag === "string")
        : typeof body.tag === "string"
          ? [body.tag]
          : [];
      const tags = await library.setSessionTags(logicalId, tagNames);
      return json({ tags, logicalSessionId: logicalId });
    }
    return null;
  }
  if (method !== "POST") return null;
  if (!library.updateSessionFlags) return forbidden("Library metadata updates not supported");
  if (action === "trash") {
    const metadata = await library.updateSessionFlags(logicalId, { trashed: true });
    return json({ metadata, logicalSessionId: logicalId });
  }
  if (action === "restore") {
    const existing = library.getSessionMetadata ? await library.getSessionMetadata(logicalId) : null;
    if (existing?.lifecycle === "purged") {
      return json({ error: "Purged sessions cannot be restored" }, 410);
    }
    const metadata = await library.updateSessionFlags(logicalId, {
      trashed: false,
      hidden: false,
      lifecycle: "imported",
    });
    return json({ metadata, logicalSessionId: logicalId });
  }
  if (action === "purge") {
    const metadata = await library.updateSessionFlags(logicalId, { lifecycle: "purged" });
    return json({ metadata, logicalSessionId: logicalId, purged: true });
  }
  return null;
}

async function handleArchiveRoutes(
  req: Request,
  url: URL,
  pathname: string,
  ctx: ExtensionContext,
): Promise<Response | null> {
  if (pathname === "/api/archives" && req.method === "GET") {
    const library = ctx.library;
    if (!library) return json({ packs: [], stats: { packs: 0, sessions: 0, assets: 0 } });
    const packs = await library.listPacks();
    let diskBytes: number | undefined;
    let dbSizeBytes: number | undefined;
    let assetsBytes: number | undefined;
    if (library.getStats) {
      try {
        const stats = await library.getStats();
        dbSizeBytes = stats.dbSizeBytes;
        assetsBytes = stats.assetsBytes;
        diskBytes = stats.dbSizeBytes + Number(stats.assetsBytes ?? 0);
      } catch {
        /* disk stats are best effort */
      }
    }
    const totals = packs.reduce(
      (acc, pack) => {
        acc.sessions += pack.sessionCount;
        acc.assets += pack.assetCount;
        acc.messages += pack.messageCount;
        acc.events += pack.eventCount;
        acc.projects += pack.projectCount;
        acc.bytes += pack.byteSize;
        return acc;
      },
      { sessions: 0, assets: 0, messages: 0, events: 0, projects: 0, bytes: 0 },
    );
    return json({
      packs,
      stats: {
        packs: packs.length,
        ...totals,
        ...(diskBytes !== undefined ? { diskBytes } : {}),
        ...(dbSizeBytes !== undefined ? { dbSizeBytes } : {}),
        ...(assetsBytes !== undefined ? { assetsBytes } : {}),
      },
    });
  }
  if (pathname === "/api/archives/preview" && req.method === "POST") {
    if (!ctx.archive) return forbidden("Library archive service is not available");
    const input = await readArchiveRequest(req, url);
    try {
      const preview = input.bytes
        ? await ctx.archive.previewBytes(input.bytes, input.filename, input.mode)
        : await ctx.archive.previewPath(input.path!, input.mode);
      return json({ ok: true, preview, ...preview });
    } finally {
      if (input.cleanupDir) {
        rmSync(input.cleanupDir, { recursive: true, force: true });
      }
    }
  }
  if (pathname === "/api/archives/import" && req.method === "POST") {
    if (!ctx.archive) return forbidden("Library archive service is not available");
    const input = await readArchiveRequest(req, url);
    const asyncRequested =
      url.searchParams.get("async") === "1" || url.searchParams.get("async") === "true";
    if (asyncRequested) {
      let stagedPath = input.path;
      let cleanupDir = input.cleanupDir;
      if (!stagedPath && input.bytes) {
        const dir = mkdtempSync(join(tmpdir(), "ocv-archive-upload-"));
        const safeName = (input.filename || "archive.mbsksacc").replace(/[\\/]/g, "_");
        stagedPath = join(dir, safeName);
        writeFileSync(stagedPath, input.bytes);
        cleanupDir = dir;
      }
      if (!stagedPath) return badRequest("Archive import requires a file path or upload");
      const job = await enqueueKnownJob(
        ctx,
        "import-archive",
        {
          path: stagedPath,
          filename: input.filename,
          validationMode: input.mode,
          origin: input.origin ?? "import",
          ...(cleanupDir ? { cleanupDir } : {}),
        },
        { total: 1, message: `Importing ${input.filename}` },
      );
      return json({ ok: true, job }, 202);
    }
    let result;
    try {
      result = input.bytes
        ? await ctx.archive.importBytes(input.bytes, input.filename, {
            validationMode: input.mode,
            origin: input.origin,
          })
        : await ctx.archive.importPath(input.path!, {
            validationMode: input.mode,
            origin: input.origin,
          });
    } finally {
      if (input.cleanupDir) {
        rmSync(input.cleanupDir, { recursive: true, force: true });
      }
    }
    try {
      if (ctx.library?.createImport) {
        const record = result as unknown as {
          pack?: { id?: string; sessionCount?: number };
          deduplicated?: boolean;
        };
        const sessionCount = Number(record.pack?.sessionCount ?? 0);
        await ctx.library.createImport({
          vendor: "archive",
          sourceId: input.filename ?? input.path ?? "archive",
          mode: "copy",
          status: "completed",
          completedAt: new Date().toISOString(),
          totalCount: sessionCount,
          importedCount: record.deduplicated ? 0 : sessionCount,
          skippedCount: record.deduplicated ? sessionCount : 0,
          failedCount: 0,
          packId: record.pack?.id ?? null,
          options: {
            origin: "file",
            filename: input.filename ?? null,
            path: input.path ?? null,
          },
          resultJson: {
            packId: record.pack?.id ?? null,
            sessionCount,
            deduplicated: record.deduplicated === true,
          },
        });
      }
    } catch {
      /* import history is best effort for archive files */
    }
    return json({ ok: true, ...result });
  }
  const archiveMatch = pathname.match(/^\/api\/archives\/([^/]+)$/);
  if (archiveMatch) {
    if (!ctx.library) return forbidden("Library is not available");
    const packId = decodeURIComponent(archiveMatch[1]);
    if (req.method === "GET") {
      const pack = await ctx.library.getPack(packId);
      if (!pack) return notFound("Pack not found");
      return json({ pack });
    }
    if (req.method === "DELETE") {
      const existing = await ctx.library.getPack(packId);
      if (!existing) return notFound("Pack not found");
      if (url.searchParams.get("async") === "1" || url.searchParams.get("async") === "true") {
        const job = await enqueueKnownJob(
          ctx,
          "delete-pack",
          { packId },
          { total: 1, message: `Deleting batch ${existing.filename ?? packId}` },
        );
        return json({ ok: true, packId, job }, 202);
      }
      const result = await ctx.library.deletePack(packId);
      if (!result.deleted) return notFound("Pack not found");
      return json({ ok: true, packId, ...result });
    }
  }
  const assetMatch = pathname.match(/^\/api\/assets\/([a-f0-9]{64})$/i);
  if (assetMatch && req.method === "GET") {
    const sha = assetMatch[1].toLowerCase();
    let asset = ctx.library ? await ctx.library.getAsset(sha) : null;
    if (!asset) {
      const { store } = ctx.sourceHub.resolveRequestSource(url);
      const storeGetAsset = (store as unknown as { getAsset?: (s: string) => Promise<{ data?: Uint8Array; mime?: string } | null> }).getAsset;
      if (typeof storeGetAsset === "function") asset = (await storeGetAsset.call(store, sha)) as typeof asset;
    }
    if (!asset?.data) return notFound("Asset not found");
    const mime = sanitizeAssetMime(asset.mime);
    const filename = sanitizeDownloadName(asset.name, `${sha}.${asset.ext ?? "bin"}`);
    return new Response(asset.data as unknown as BodyInit, {
      headers: {
        "Content-Type": mime,
        "Content-Length": String(asset.data.byteLength),
        "Content-Disposition": `inline; filename="${filename}"`,
        "Cache-Control": "private, max-age=86400",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox",
        "Cross-Origin-Resource-Policy": "same-origin",
      },
    });
  }
  return null;
}

async function handleSourceRoutes(
  req: Request,
  url: URL,
  pathname: string,
  ctx: ExtensionContext,
): Promise<Response | null> {
  if (pathname === "/api/sources" && req.method === "GET") {
    return json({
      sources: ctx.sourceHub.list(),
      activeSourceId: ctx.sourceHub.activeSourceId,
    });
  }
  if (pathname === "/api/sources/open" && req.method === "POST") {
    const body = (await readJson(req)) ?? {};
    const path = typeof body.path === "string" ? body.path : "";
    if (!path.trim()) return badRequest("Source path is required");
    const vendor = typeof body.vendor === "string" ? body.vendor : undefined;
    const source = await ctx.sourceHub.openPath(path, vendor);
    return json({ ok: true, source, activeSourceId: ctx.sourceHub.activeSourceId });
  }
  if (pathname === "/api/sources/reveal" && req.method === "POST") {
    const body = (await readJson(req)) ?? {};
    const sourceId = typeof body.sourceId === "string" ? body.sourceId.trim() : "";
    if (!sourceId) return badRequest("sourceId is required");
    const source = ctx.sourceHub.getRegistration(sourceId);
    if (!source) return notFound("Source not found");
    const target = source.path ? resolve(source.path) : "";
    if (!target || !existsSync(target)) return notFound("Source path not found");
    const stat = statSync(target);
    const isDir = stat.isDirectory();
    const cmd =
      process.platform === "darwin"
        ? isDir
          ? ["open", target]
          : ["open", "-R", target]
        : process.platform === "win32"
          ? isDir
            ? ["explorer.exe", target]
            : ["explorer.exe", `/select,${target}`]
          : ["xdg-open", isDir ? target : dirname(target)];
    try {
      Bun.spawn(cmd, { stdout: "ignore", stderr: "ignore" });
    } catch (error) {
      throw new StoreError(`Unable to open source folder: ${String(error)}`, 500);
    }
    return json({ ok: true, path: target });
  }
  return null;
}

async function handleCleanupRoutes(
  req: Request,
  url: URL,
  pathname: string,
  ctx: ExtensionContext,
): Promise<Response | null> {
  if (pathname === "/api/cleanup/presets") {
    if (!ctx.library) return forbidden("Library is not available");
    if (req.method === "GET") {
      const presets = ctx.library.listCleanupPresets
        ? await ctx.library.listCleanupPresets()
        : [];
      return json({ presets });
    }
    if (req.method === "POST") {
      if (!ctx.library.saveCleanupPreset) return forbidden("Cleanup presets not supported");
      const body = (await readJson(req)) ?? {};
      const name = typeof body.name === "string" ? body.name.trim() : "";
      if (!name) return badRequest("Preset name is required");
      const existing = typeof body.id === "string" && ctx.library.getCleanupPreset
        ? await ctx.library.getCleanupPreset(body.id)
        : null;
      const preset = await ctx.library.saveCleanupPreset({
        id: typeof body.id === "string" && body.id ? body.id : newId("preset"),
        name,
        description: typeof body.description === "string" ? body.description : "",
        version:
          typeof body.version === "number"
            ? body.version
            : existing
              ? existing.version + 1
              : 1,
        rules: normalizeCleanupRules(body.rules ?? body),
        builtin: false,
      });
      return json({ ok: true, preset }, existing ? 200 : 201);
    }
  }
  const presetMatch = pathname.match(/^\/api\/cleanup\/presets\/([^/]+)$/);
  if (presetMatch) {
    if (!ctx.library) return forbidden("Library is not available");
    const id = decodeURIComponent(presetMatch[1]);
    if (req.method === "GET") {
      const preset = ctx.library.getCleanupPreset ? await ctx.library.getCleanupPreset(id) : null;
      if (!preset) return notFound("Preset not found");
      return json({ preset });
    }
    if (req.method === "PATCH" || req.method === "PUT") {
      if (!ctx.library.getCleanupPreset || !ctx.library.saveCleanupPreset || !ctx.library.saveCleanupPreset) {
        return forbidden("Cleanup presets not supported");
      }
      const existing = await ctx.library.getCleanupPreset(id);
      if (!existing) return notFound("Preset not found");
      const body = (await readJson(req)) ?? {};
      const preset = await ctx.library.saveCleanupPreset({
        id: existing.id,
        name: typeof body.name === "string" && body.name.trim() ? body.name.trim() : existing.name,
        description:
          typeof body.description === "string" ? body.description : existing.description,
        version: typeof body.version === "number" ? body.version : existing.version + 1,
        rules: body.rules ? normalizeCleanupRules(body.rules) : existing.rules,
        builtin: existing.builtin,
      });
      return json({ ok: true, preset });
    }
    if (req.method === "DELETE") {
      if (!ctx.library.deleteCleanupPreset) return forbidden("Cleanup presets not supported");
      const deleted = await ctx.library.deleteCleanupPreset(id);
      if (!deleted) return notFound("Preset not found or built-in");
      return json({ ok: true, id });
    }
  }
  if (pathname === "/api/cleanup/transforms" && req.method === "GET") {
    if (!ctx.library?.listCleanupTransforms) return json({ transforms: [] });
    return json({ transforms: await ctx.library.listCleanupTransforms() });
  }
  if ((pathname === "/api/cleanup/preview" || pathname === "/api/cleanup/apply") && req.method === "POST") {
    if (!ctx.library) return forbidden("Library is not available");
    if (!ctx.library.previewLibraryCleanup || !ctx.library.applyLibraryCleanup) {
      return forbidden("Library cleanup is not supported by the active library");
    }
    const body = (await readJson(req)) ?? {};
    const unsupported: Array<[string, string]> = [
      ["sourceId", "Vendor source cleanup is no longer supported; import the source into the Library first."],
      ["path", "Cleanup of archive paths is not supported; import the archive into the Library first."],
      ["download", "Cleanup download mode is not supported; cleanup now runs in place on Library sessions."],
      ["import", "Cleanup import mode is not supported; cleanup now runs in place on Library sessions."],
      ["profile", "Cleanup profile is not supported; cleanup now runs in place on Library sessions."],
    ];
    for (const [field, message] of unsupported) {
      const value = body[field];
      if (value !== undefined && value !== null && value !== "") {
        return badRequest(message);
      }
    }
    const resolved = await resolveRules(body, ctx.library);
    if (typeof body.includeSubagents === "boolean") {
      resolved.rules = {
        ...resolved.rules,
        scope: { ...(resolved.rules.scope ?? {}), includeSubagents: body.includeSubagents },
      };
    }
    const packId = typeof body.packId === "string" && body.packId.trim() ? body.packId.trim() : undefined;
    if (packId) {
      const pack = await ctx.library.getPack(packId);
      if (!pack) return notFound("Pack not found");
    }
    const sessionIds = Array.isArray(body.sessionIds)
      ? body.sessionIds.filter((value): value is string => typeof value === "string" && value.length > 0)
      : undefined;
    const projectIds = Array.isArray(body.projectIds)
      ? body.projectIds.filter((value): value is string => typeof value === "string" && value.length > 0)
      : undefined;
    const now = typeof body.now === "number" && Number.isFinite(body.now) ? body.now : undefined;
    const request: LibraryCleanupRequest = {
      ...(packId ? { packId } : {}),
      ...(sessionIds && sessionIds.length ? { sessionIds } : {}),
      ...(projectIds && projectIds.length ? { projectIds } : {}),
      rules: resolved.rules,
      ...(resolved.presetId ? { presetId: resolved.presetId } : {}),
      ...(resolved.presetName ? { presetName: resolved.presetName } : {}),
      ...(resolved.presetVersion ? { presetVersion: resolved.presetVersion } : {}),
      ...(now !== undefined ? { now } : {}),
    };
    if (pathname === "/api/cleanup/preview") {
      const result = await ctx.library.previewLibraryCleanup({ ...request, preview: true });
      return json({ ok: true, preview: result.preview, summary: result.summary });
    }
    const applyRequest: LibraryCleanupRequest = {
      ...request,
      preview: false,
      recordTransform: body.recordTransform !== false,
    };
    const asyncRequested =
      body.async === true ||
      url.searchParams.get("async") === "1" ||
      url.searchParams.get("async") === "true";
    if (asyncRequested) {
      const active = await findActiveJob(ctx, "cleanup-apply", (payload) => {
        return JSON.stringify(payload) === JSON.stringify(applyRequest);
      });
      if (active) return json({ ok: true, job: active }, 202);
      const job = await enqueueKnownJob(ctx, "cleanup-apply", applyRequest as unknown as JsonObject, {
        total: 1,
        message: "Applying cleanup in background",
      });
      return json({ ok: true, job }, 202);
    }
    const result = await ctx.library.applyLibraryCleanup(applyRequest);
    return json({
      ok: true,
      preview: result.preview,
      summary: result.summary,
      ...(result.transformRecordId
        ? { transform: { id: result.transformRecordId }, transformRecordId: result.transformRecordId }
        : {}),
    });
  }
  return null;
}

async function handleJobAndRetentionRoutes(
  req: Request,
  url: URL,
  pathname: string,
  ctx: ExtensionContext,
): Promise<Response | null> {
  if (pathname === "/api/jobs/events" && req.method === "GET") {
    return new Response(ctx.jobs.sseStream(), {
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
      },
    });
  }
  const jobEventsMatch = pathname.match(/^\/api\/jobs\/([^/]+)\/events$/);
  if (jobEventsMatch && req.method === "GET") {
    const id = decodeURIComponent(jobEventsMatch[1]);
    return new Response(ctx.jobs.sseStream(id), {
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
      },
    });
  }
  const jobDownloadMatch = pathname.match(/^\/api\/jobs\/([^/]+)\/download$/);
  if (jobDownloadMatch && req.method === "GET") {
    const id = decodeURIComponent(jobDownloadMatch[1]);
    const job = await ctx.jobs.get(id);
    if (!job) return notFound("Job not found");
    if (job.status !== "completed") return badRequest("Job is not completed");
    const result = job.result ?? {};
    const filePath = typeof result.filePath === "string" ? result.filePath : "";
    if (!filePath) return notFound("Job has no downloadable file");
    const resolvedPath = resolve(filePath);
    const tempRoot = resolve(tmpdir());
    if (resolvedPath !== tempRoot && !resolvedPath.startsWith(`${tempRoot}/`)) {
      return forbidden("Refusing to serve a file outside the temporary export directory");
    }
    if (!existsSync(resolvedPath)) return notFound("Exported file not found");
    const filename =
      typeof result.filename === "string" && result.filename
        ? result.filename.replace(/[^\w.\-]+/g, "_").slice(0, 160) || "export.bin"
        : "export.bin";
    const contentType =
      typeof result.contentType === "string" && result.contentType
        ? result.contentType
        : ctx.mbsksaccMime;
    const cleanup = () => {
      try {
        rmSync(dirname(resolvedPath), { recursive: true, force: true });
      } catch {
        /* ignore cleanup errors */
      }
    };
    let size: string | null = null;
    try {
      size = String(statSync(resolvedPath).size);
    } catch {
      size = null;
    }
    return new Response(streamExportedFile({ filePath: resolvedPath, cleanup }), {
      headers: {
        "Content-Type": contentType,
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "no-store",
        ...(size !== null ? { "Content-Length": size } : {}),
      },
    });
  }
  if (pathname === "/api/jobs") {
    if (req.method === "GET") return json({ jobs: await ctx.jobs.list() });
    if (req.method === "POST") {
      const body = (await readJson(req)) ?? {};
      const type = typeof body.type === "string" && body.type ? body.type : "custom";
      const payload =
        body.payload && typeof body.payload === "object" && !Array.isArray(body.payload)
          ? (body.payload as JobRecord["payload"])
          : {};
      const job = await ctx.jobs.create(type, payload, {
        ...(typeof body.id === "string" ? { id: body.id } : {}),
        ...(typeof body.total === "number" ? { total: body.total } : {}),
        ...(typeof body.message === "string" ? { message: body.message } : {}),
      });
      return json({ ok: true, job }, 201);
    }
  }
  const jobRetryMatch = pathname.match(/^\/api\/jobs\/([^/]+)\/retry$/);
  if (jobRetryMatch && req.method === "POST") {
    const id = decodeURIComponent(jobRetryMatch[1]);
    const existing = await ctx.jobs.get(id);
    if (!existing) return notFound("Job not found");
    if (existing.status === "queued" || existing.status === "running") {
      return badRequest("Job is still in progress");
    }
    const payload =
      existing.payload && typeof existing.payload === "object" ? existing.payload : {};
    const forward = async (pathnameTarget: string, body: JsonBody): Promise<Response> => {
      const requestUrl = `http://local${pathnameTarget}`;
      const retryRequest = new Request(requestUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const retryUrl = new URL(requestUrl);
      if (existing.type === "move-evict" || existing.type === "import-vendor") {
        const response = await handleMoveAndExportRoutes(
          retryRequest,
          retryUrl,
          retryUrl.pathname,
          ctx,
        );
        if (response) return response;
      } else if (existing.type === "collection-policy") {
        const policyId = typeof payload.policyId === "string" ? payload.policyId : "";
        if (!policyId) return badRequest("Collection policy job is missing policyId");
        const response = await handleJobAndRetentionRoutes(
          retryRequest,
          retryUrl,
          retryUrl.pathname,
          ctx,
        );
        if (response) return response;
      }
      return badRequest(`Job type "${existing.type}" cannot be retried`);
    };
    if (existing.type === "move-evict") {
      return forward("/api/move?async=1", { ...payload, async: true });
    }
    if (existing.type === "import-vendor") {
      return forward("/api/import/vendor?async=1", { ...payload, async: true });
    }
    if (existing.type === "collection-policy") {
      const policyId = typeof payload.policyId === "string" ? payload.policyId : "";
      if (!policyId) return badRequest("Collection policy job is missing policyId");
      const originalRequest =
        payload.request && typeof payload.request === "object" && !Array.isArray(payload.request)
          ? (payload.request as JsonBody)
          : {};
      return forward(`/api/collection-policies/${encodeURIComponent(policyId)}/run?async=1`, {
        ...originalRequest,
        ...(typeof payload.sourceId === "string" ? { sourceId: payload.sourceId } : {}),
        ...(typeof payload.mode === "string" ? { mode: payload.mode } : {}),
        async: true,
      });
    }
    if (KNOWN_JOB_TYPES.has(existing.type)) {
      const job = await enqueueKnownJob(ctx, existing.type, payload, {
        total: existing.total,
        message: `Retrying ${existing.type}`,
      });
      return json({ ok: true, job }, 202);
    }
    return badRequest(`Job type "${existing.type}" cannot be retried`);
  }
  const jobSettleMatch = pathname.match(/^\/api\/jobs\/([^/]+)\/settle$/);
  if (jobSettleMatch && req.method === "POST") {
    const id = decodeURIComponent(jobSettleMatch[1]);
    const job = await ctx.jobs.settle(id);
    if (!job) return notFound("Job not found");
    return json({ ok: true, job });
  }
  const jobMatch = pathname.match(/^\/api\/jobs\/([^/]+)$/);
  if (jobMatch) {
    const id = decodeURIComponent(jobMatch[1]);
    if (req.method === "GET") {
      const job = await ctx.jobs.get(id);
      if (!job) return notFound("Job not found");
      return json({ job });
    }
    if (req.method === "DELETE" || req.method === "POST") {
      const job = await ctx.jobs.cancel(id);
      if (!job) return notFound("Job not found");
      return json({ ok: true, job });
    }
  }
  if (pathname === "/api/collection-policies") {
    if (!ctx.library?.listCollectionPolicies) return json({ policies: [] });
    if (req.method === "GET") return json({ policies: await ctx.library.listCollectionPolicies() });
    if (req.method === "POST") {
      if (!ctx.library.saveCollectionPolicy) return forbidden("Collection policies not supported");
      const body = (await readJson(req)) ?? {};
      const name = typeof body.name === "string" ? body.name.trim() : "";
      if (!name) return badRequest("Policy name is required");
      const rules =
        body.rules && typeof body.rules === "object" && !Array.isArray(body.rules)
          ? (body.rules as Record<string, never>)
          : {};
      const policy = await ctx.library.saveCollectionPolicy({
        id: typeof body.id === "string" && body.id ? body.id : newId("policy"),
        name,
        rules,
      });
      return json({ ok: true, policy }, 201);
    }
  }
  const policyActionMatch = pathname.match(/^\/api\/collection-policies\/([^/]+)\/(preview|run)$/);
  if (policyActionMatch && req.method === "POST") {
    if (!ctx.library || !ctx.library.listCollectionPolicies) {
      return forbidden("Library is not available");
    }
    const library = ctx.library;
    const id = decodeURIComponent(policyActionMatch[1]);
    const action = policyActionMatch[2];
    const policy = await findCollectionPolicy(ctx, id);
    if (!policy) return notFound("Policy not found");
    const body = (await readJson(req)) ?? {};
    const resolved = await resolveCollectionPolicy(
      policy.rules && typeof policy.rules === "object" && !Array.isArray(policy.rules)
        ? (policy.rules as JsonBody)
        : {},
      body,
      ctx,
      url,
    );
    if (action === "preview") {
      const input = collectionPolicyMoveInput(resolved, ctx, url, { includeNow: true });
      let preflight;
      if (resolved.mode === "clear") {
        if (!ctx.moveService) return forbidden("Move/evict service is not available");
        if (
          input.sourceStore.capabilities.evict !== true ||
          typeof input.sourceStore.evictSessions !== "function"
        ) {
          return forbidden("Source does not support safe eviction");
        }
        preflight = await ctx.moveService.preflight(input);
      } else {
        const copyService = new CopyCollectionService({ library, archive: ctx.archive });
        preflight = await copyService.preflight(input);
      }
      return json({
        ok: true,
        mode: resolved.mode,
        policy,
        preflight,
        resolved: {
          mode: resolved.mode,
          rules: resolved.rules,
          presetId: resolved.presetId ?? null,
          profile: resolved.profile,
          includeSubagents: resolved.includeSubagents,
          retentionDays: resolved.retentionDays ?? null,
          skipBackup: resolved.skipBackup,
          confirmIrreversible: resolved.confirmIrreversible,
        },
      });
    }
    const dryRun = body.dryRun === true;
    if (resolved.mode === "clear" && !ctx.moveService) {
      return forbidden("Move/evict service is not available");
    }
    const input = collectionPolicyMoveInput(resolved, ctx, url, { dryRun });
    if (resolved.mode === "clear") {
      if (
        input.sourceStore.capabilities.evict !== true ||
        typeof input.sourceStore.evictSessions !== "function"
      ) {
        return forbidden("Source does not support safe eviction");
      }
      if (resolved.skipBackup && !resolved.confirmIrreversible && !dryRun) {
        return badRequest(
          "Skipping the raw backup requires explicit confirmIrreversible confirmation.",
        );
      }
    }
    const copyService =
      resolved.mode === "copy"
        ? new CopyCollectionService({ library, archive: ctx.archive })
        : undefined;
    const executeResolved = async (jobContext?: JobContext) => {
      if (resolved.mode === "clear") {
        return ctx.moveService!.execute({ ...input, ...(jobContext ? { job: jobContext } : {}) });
      }
      return copyService!.execute({
        ...input,
        ...(jobContext ? { job: jobContext } : {}),
        policyId: policy.id,
        policyName: policy.name,
      });
    };
    const asyncRequested = body.async === true || url.searchParams.get("async") === "1";
    if (asyncRequested) {
      const job = await ctx.jobs.create(
        "collection-policy",
        {
          policyId: policy.id,
          name: policy.name,
          sourceId: resolved.sourceId ?? input.sourceStore.id,
          mode: resolved.mode,
          request: body,
        },
        { total: 8, message: `Collect policy: ${policy.name}` },
      );
      void ctx.jobs.start(job.id, async (jobContext) => {
        const result = await executeResolved(jobContext);
        return result as unknown as Record<string, never>;
      });
      return json({ ok: true, mode: resolved.mode, job }, 202);
    }
    const result = await executeResolved();
    return json({ ok: result.ok, mode: resolved.mode, result, policy });
  }
  const policyMatch = pathname.match(/^\/api\/collection-policies\/([^/]+)$/);
  if (policyMatch) {
    if (!ctx.library) return forbidden("Library not available");
    const id = decodeURIComponent(policyMatch[1]);
    if (req.method === "GET") {
      if (!ctx.library.listCollectionPolicies) {
        return forbidden("Collection policies not supported");
      }
      const policy = await findCollectionPolicy(ctx, id);
      if (!policy) return notFound("Policy not found");
      return json({ policy });
    }
    if (req.method === "DELETE") {
      if (!ctx.library.deleteCollectionPolicy) return forbidden("Collection policies not supported");
      if (ctx.library.listCollectionPolicies) {
        const existing = await findCollectionPolicy(ctx, id);
        if (!existing) return notFound("Policy not found");
      }
      const deleted = await ctx.library.deleteCollectionPolicy(id);
      if (!deleted) return notFound("Policy not found");
      return json({ ok: true, id });
    }
    if (req.method === "PATCH" || req.method === "PUT") {
      if (!ctx.library.listCollectionPolicies || !ctx.library.saveCollectionPolicy) {
        return forbidden("Collection policies not supported");
      }
      const policies = await ctx.library.listCollectionPolicies();
      const existing = policies.find((p) => p.id === id);
      if (!existing) return notFound("Policy not found");
      const body = (await readJson(req)) ?? {};
      const policy = await ctx.library.saveCollectionPolicy({
        id: existing.id,
        name: typeof body.name === "string" && body.name.trim() ? body.name.trim() : existing.name,
        rules:
          body.rules && typeof body.rules === "object" && !Array.isArray(body.rules)
            ? (body.rules as Record<string, never>)
            : existing.rules,
      });
      return json({ ok: true, policy });
    }
  }
  if (pathname === "/api/audits" || pathname === "/api/eviction-audits") {
    if (req.method !== "GET") return null;
    const audits = ctx.library?.listEvictionAudits ? await ctx.library.listEvictionAudits() : [];
    return json({ audits });
  }
  if (pathname === "/api/retention") {
    if (!ctx.library) return forbidden("Library not available");
    if (req.method === "GET") {
      const raw = await ctx.library.getSetting("retention.days");
      const days = Number(raw) > 0 ? Number(raw) : 7;
      const records = ctx.library.listPackRetention ? await ctx.library.listPackRetention() : [];
      const packs = (await ctx.library.listPacks()).filter(
        (p) => p.origin === "backup" || p.retentionUntil,
      );
      return json({ settings: { days, retentionDays: days }, records, packs });
    }
    if (req.method === "POST" || req.method === "PATCH" || req.method === "PUT") {
      const body = (await readJson(req)) ?? {};
      const rawDays = body.days ?? body.retentionDays ?? body.backupDays;
      const parsedDays = validateRetentionDays(rawDays);
      if (!parsedDays.ok) return badRequest("Retention days must be positive");
      const days = parsedDays.value;
      await ctx.library.setSetting("retention.days", String(Math.floor(days)));
      return json({ ok: true, settings: { days: Math.floor(days), retentionDays: Math.floor(days) } });
    }
  }
  if (pathname === "/api/retention/cleanup" && req.method === "POST") {
    if (!ctx.library) return forbidden("Library not available");
    const body = (await readJson(req)) ?? {};
    const now = typeof body.now === "string" ? Date.parse(body.now) : typeof body.now === "number" ? body.now : Date.now();
    const audits = ctx.library.listEvictionAudits ? await ctx.library.listEvictionAudits() : [];
    const targetPackIds = new Set(
      audits.map((audit) => audit.targetPackId).filter((id): id is string => Boolean(id)),
    );
    const packs = await ctx.library.listPacks();
    const removed: string[] = [];
    const kept: string[] = [];
    for (const pack of packs) {
      if (pack.origin !== "backup" || !pack.retentionUntil) {
        if (targetPackIds.has(pack.id)) kept.push(pack.id);
        continue;
      }
      const expiresAt = Date.parse(pack.retentionUntil);
      if (!Number.isFinite(expiresAt) || expiresAt > now || targetPackIds.has(pack.id)) {
        kept.push(pack.id);
        continue;
      }
      const result = await ctx.library.deletePack(pack.id);
      if (result.deleted) removed.push(pack.id);
    }
    return json({ ok: true, removed, kept });
  }
  return null;
}

async function handleMoveAndExportRoutes(
  req: Request,
  url: URL,
  pathname: string,
  ctx: ExtensionContext,
): Promise<Response | null> {
  if (
    (pathname === "/api/import/vendor" || pathname === "/api/import/vendor/preview") &&
    req.method === "POST"
  ) {
    if (!ctx.library) return forbidden("Library is not available");
    const library = ctx.library;
    const body = (await readJson(req)) ?? {};
    const bodyRules =
      body.rules && typeof body.rules === "object" && !Array.isArray(body.rules)
        ? (body.rules as JsonBody)
        : {};
    const cleanupRaw =
      body.cleanup && typeof body.cleanup === "object" && !Array.isArray(body.cleanup)
        ? (body.cleanup as JsonBody)
        : bodyRules.cleanup && typeof bodyRules.cleanup === "object" && !Array.isArray(bodyRules.cleanup)
          ? (bodyRules.cleanup as JsonBody)
          : undefined;
    const rawScope =
      bodyRules.scope && typeof bodyRules.scope === "object" && !Array.isArray(bodyRules.scope)
        ? (bodyRules.scope as JsonBody)
        : body.scope && typeof body.scope === "object" && !Array.isArray(body.scope)
          ? (body.scope as JsonBody)
          : {};
    const scope: JsonBody = { ...rawScope };
    if (Array.isArray(body.projectIds)) {
      scope.projectIds = body.projectIds.filter((id): id is string => typeof id === "string");
    }
    if (Array.isArray(body.vendors)) {
      scope.vendors = body.vendors.filter((id): id is string => typeof id === "string");
    }
    if (Array.isArray(body.tags)) {
      scope.tags = body.tags.filter((tag): tag is string => typeof tag === "string");
    }
    const ageDays = body.olderThanDays ?? body.ageDays;
    if (typeof ageDays === "number" && Number.isFinite(ageDays) && ageDays > 0) {
      scope.olderThanDays = ageDays;
    }
    if (body.includeSubagents !== undefined) {
      scope.includeSubagents = body.includeSubagents !== false;
    }
    if (body.rootOnly !== undefined) {
      scope.rootOnly = body.rootOnly === true;
    }
    const policyRules: JsonBody = {
      ...body,
      ...bodyRules,
      ...(Object.keys(scope).length ? { scope } : {}),
      ...(cleanupRaw ? { cleanup: cleanupRaw } : {}),
    };
    const resolved = await resolveCollectionPolicy(policyRules, body, ctx, url);
    const isPreview = pathname === "/api/import/vendor/preview";
    const input = collectionPolicyMoveInput(resolved, ctx, url, {
      dryRun: body.dryRun === true,
      includeNow: isPreview,
    });
    if (resolved.mode === "clear") {
      if (!ctx.moveService) return forbidden("Move/evict service is not available");
      if (
        input.sourceStore.capabilities.evict !== true ||
        typeof input.sourceStore.evictSessions !== "function"
      ) {
        return forbidden("Source does not support safe eviction");
      }
    }
    if (isPreview) {
      const preflight =
        resolved.mode === "clear"
          ? await ctx.moveService!.preflight(input)
          : await new CopyCollectionService({ library, archive: ctx.archive }).preflight(input);
      return json({
        ok: true,
        mode: resolved.mode,
        preflight,
        resolved: {
          mode: resolved.mode,
          rules: resolved.rules,
          presetId: resolved.presetId ?? null,
          profile: resolved.profile,
          includeSubagents: resolved.includeSubagents,
          retentionDays: resolved.retentionDays ?? null,
          skipBackup: resolved.skipBackup,
          confirmIrreversible: resolved.confirmIrreversible,
        },
      });
    }
    if (
      resolved.mode === "clear" &&
      resolved.skipBackup &&
      !resolved.confirmIrreversible &&
      !body.dryRun
    ) {
      return badRequest(
        "Skipping the raw backup requires explicit confirmIrreversible confirmation.",
      );
    }
    const executeResolved = async (jobContext?: JobContext) => {
      if (resolved.mode === "clear") {
        return ctx.moveService!.execute({ ...input, ...(jobContext ? { job: jobContext } : {}) });
      }
      const copyService = new CopyCollectionService({ library, archive: ctx.archive });
      return copyService.execute({ ...input, ...(jobContext ? { job: jobContext } : {}) });
    };
    if (body.async === true || url.searchParams.get("async") === "1") {
      const job = await ctx.jobs.create(
        "import-vendor",
        {
          ...body,
          mode: resolved.mode,
          sourceId: resolved.sourceId ?? input.sourceStore.id,
        },
        { total: 8, message: `Import from vendor (${resolved.mode})` },
      );
      void ctx.jobs.start(job.id, async (jobContext) => {
        const result = await executeResolved(jobContext);
        return result as unknown as Record<string, never>;
      });
      return json({ ok: true, mode: resolved.mode, job }, 202);
    }
    const result = await executeResolved();
    return json({ ok: result.ok, mode: resolved.mode, result });
  }
  if (pathname === "/api/move/preflight" && req.method === "POST") {
    if (!ctx.moveService) return forbidden("Move/evict service is not available");
    const body = (await readJson(req)) ?? {};
    const sourceId =
      typeof body.sourceId === "string"
        ? body.sourceId
        : url.searchParams.get("source") ?? undefined;
    const sourceStore = sourceId
      ? ctx.sourceHub.getStore(sourceId)
      : ctx.sourceHub.resolveRequestSource(url).store;
    const resolved = await resolveRules(body, ctx.library);
    const preflight = await ctx.moveService.preflight({
      sourceStore,
      sourceId,
      sessionIds: Array.isArray(body.sessionIds)
        ? body.sessionIds.filter((id): id is string => typeof id === "string")
        : undefined,
      rules: resolved.rules,
      profile:
        body.profile === "compact" || body.profile === "readable"
          ? (body.profile as MbsksaccProfile)
          : undefined,
      retentionDays: typeof body.retentionDays === "number" ? body.retentionDays : undefined,
      presetId: resolved.presetId,
      presetName: resolved.presetName,
      presetVersion: resolved.presetVersion,
    });
    return json({ ok: true, preflight });
  }
  if ((pathname === "/api/move" || pathname === "/api/move/execute" || pathname === "/api/evict") && req.method === "POST") {
    if (!ctx.moveService) return forbidden("Move/evict service is not available");
    const body = (await readJson(req)) ?? {};
    const sourceId =
      typeof body.sourceId === "string"
        ? body.sourceId
        : url.searchParams.get("source") ?? undefined;
    const sourceStore = sourceId
      ? ctx.sourceHub.getStore(sourceId)
      : ctx.sourceHub.resolveRequestSource(url).store;
    const resolved = await resolveRules(body, ctx.library);
    const input = {
      sourceStore,
      sourceId,
      sessionIds: Array.isArray(body.sessionIds)
        ? body.sessionIds.filter((id): id is string => typeof id === "string")
        : undefined,
      rules: resolved.rules,
      presetId: resolved.presetId,
      presetName: resolved.presetName,
      presetVersion: resolved.presetVersion,
      profile:
        body.profile === "compact" || body.profile === "readable"
          ? (body.profile as MbsksaccProfile)
          : undefined,
      includeSubagents: body.includeSubagents !== false,
      retentionDays: typeof body.retentionDays === "number" ? body.retentionDays : undefined,
      skipBackup: body.skipBackup === true,
      confirmIrreversible: body.confirmIrreversible === true,
      dryRun: body.dryRun === true,
      validationMode: parseValidationMode(body.validationMode),
    };
    if (body.async === true || url.searchParams.get("async") === "1") {
      const job = await ctx.jobs.create("move-evict", body as Record<string, never>, {
        total: 8,
        message: "Queued move/evict",
      });
      void ctx.jobs.start(job.id, async (jobContext) => {
        const result = await ctx.moveService!.execute({ ...input, job: jobContext });
        return result as unknown as Record<string, never>;
      });
      return json({ ok: true, job }, 202);
    }
    const result = await ctx.moveService.execute(input);
    return json({ ok: result.ok, result });
  }
  if (pathname === "/api/export" && req.method === "POST") {
    if (!ctx.archive) return forbidden("Library archive service is not available");
    const body = (await readJson(req)) ?? {};
    if (
      body.rules !== undefined ||
      body.cleanup !== undefined ||
      body.presetId !== undefined ||
      body.presetName !== undefined ||
      body.preset !== undefined
    ) {
      return badRequest(
        "Cleanup rules are not applied during export. Clean Library sessions in place first, then export.",
      );
    }
    const sourceId =
      typeof body.sourceId === "string"
        ? body.sourceId
        : url.searchParams.get("source") ?? undefined;
    const resolvedSource = sourceId
      ? { sourceId, store: ctx.sourceHub.getStore(sourceId) }
      : ctx.sourceHub.resolveRequestSource(url);
    const { store } = resolvedSource;
    const profile =
      body.profile === "compact" || body.profile === "readable"
        ? (body.profile as MbsksaccProfile)
        : "readable";
    const sessionIds = Array.isArray(body.sessionIds)
      ? body.sessionIds.filter((v): v is string => typeof v === "string")
      : typeof body.sessionId === "string"
        ? [body.sessionId]
        : undefined;
    const projectIds = Array.isArray(body.projectIds)
      ? body.projectIds.filter((v): v is string => typeof v === "string")
      : undefined;
    const removeAfterExport =
      body.deleteFromLibrary === true ||
      body.removeAfterExport === true ||
      body.deleteAfterExport === true ||
      url.searchParams.get("deleteFromLibrary") === "1" ||
      url.searchParams.get("removeAfterExport") === "1";
    const removableLibrary =
      removeAfterExport && store.kind === "library"
        ? (store as unknown as LibraryStore)
        : undefined;
    if (removeAfterExport && (!removableLibrary || !removableLibrary.deleteSessions)) {
      return forbidden(
        "Only Library sessions can be removed after export; live vendor sources are read-only.",
      );
    }
    if (removeAfterExport && (!sessionIds || !sessionIds.length)) {
      return badRequest("deleteFromLibrary requires sessionId or sessionIds");
    }
    const format = typeof body.format === "string" ? body.format.toLowerCase() : "mbsksacc";
    if (format === "md") {
      return badRequest(
        "Markdown export is only available for a single chat. Use /api/sessions/:id/export?format=md.",
      );
    }
    const asyncRequested =
      body.async === true ||
      url.searchParams.get("async") === "1" ||
      url.searchParams.get("async") === "true";
    if (asyncRequested) {
      const job = await enqueueKnownJob(
        ctx,
        "export-library",
        {
          ...(resolvedSource.sourceId ? { sourceId: resolvedSource.sourceId } : {}),
          format,
          profile,
          ...(sessionIds ? { sessionIds } : {}),
          ...(projectIds ? { projectIds } : {}),
          includeSubagents: body.includeSubagents !== false,
          ...(typeof body.filename === "string" ? { filename: body.filename } : {}),
          ...(removeAfterExport && removableLibrary && sessionIds
            ? { deleteFromLibrary: true }
            : {}),
        },
        { total: 1, message: `Queued library export (${format})` },
      );
      return json({ ok: true, job }, 202);
    }
    if (format === "mbsksacc") {
      const streamed = await exportStoreStreaming(store, {
        profile,
        sessionIds,
        projectIds,
        includeSubagents: body.includeSubagents !== false,
        filenameStem: typeof body.filename === "string" ? body.filename : undefined,
      });
      if (removableLibrary && sessionIds) {
        await removableLibrary.deleteSessions!(sessionIds);
      }
      const safeFilename =
        streamed.filename.replace(/[^\w.\-]+/g, "_").slice(0, 160) || "export.mbsksacc";
      return new Response(streamExportedFile(streamed), {
        headers: {
          "Content-Type": ctx.mbsksaccMime,
          "Content-Disposition": `attachment; filename="${safeFilename}"`,
          "Cache-Control": "no-store",
        },
      });
    }
    const exported = await ctx.archive.exportStore(store, {
      profile,
      sessionIds,
      projectIds,
      includeSubagents: body.includeSubagents !== false,
      validationMode: parseValidationMode(body.validationMode),
      filename: typeof body.filename === "string" ? body.filename : undefined,
    });
    const decoded = await ctx.archive.importer.decodeBytes(exported.bytes, undefined, {
      validationMode: "tolerant",
    });
    if (removableLibrary && sessionIds) {
      await removableLibrary.deleteSessions!(sessionIds);
    }
    if (format === "json") {
      const payload = {
        schemaVersion: 1,
        exportedAt: new Date().toISOString(),
        manifest: exported.manifest,
        sessions: Array.from(decoded.sessions.values()).map((entry) => ({
          session: entry.session,
          events: entry.events,
          messages: entry.messages,
        })),
      };
      return bytesResponse(
        new TextEncoder().encode(JSON.stringify(payload, null, 2)),
        "application/json; charset=utf-8",
        exported.filename.replace(/\.mbsksacc$/, ".json"),
      );
    }
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>Library Export</title></head><body><h1>Library Export</h1><pre>${JSON.stringify(exported.manifest, null, 2)}</pre></body></html>`;
    return bytesResponse(
      new TextEncoder().encode(html),
      "text/html; charset=utf-8",
      exported.filename.replace(/\.mbsksacc$/, ".html"),
    );
  }
  return null;
}

async function handleTagRoutes(
  req: Request,
  pathname: string,
  ctx: ExtensionContext,
): Promise<Response | null> {
  if (pathname === "/api/preferences") {
    if (!ctx.library) return forbidden("Library is not available");
    if (req.method === "GET") {
      let preferences: Record<string, string> = {};
      const raw = await ctx.library.getSetting("ui.preferences");
      if (raw) {
        try {
          const parsed = JSON.parse(raw) as unknown;
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            preferences = parsed as Record<string, string>;
          }
        } catch {
          preferences = {};
        }
      }
      return json({ preferences });
    }
    if (req.method === "PUT" || req.method === "POST" || req.method === "PATCH") {
      const body = (await readJson(req)) ?? {};
      const preferences: Record<string, string> = {};
      if (body.theme === "light" || body.theme === "dark") {
        preferences.theme = body.theme;
      }
      if (
        typeof body.themePreset === "string" &&
        (THEME_PRESET_VALUES as readonly string[]).includes(body.themePreset)
      ) {
        preferences.themePreset = body.themePreset;
      }
      if (
        typeof body.accent === "string" &&
        (ACCENT_COLOR_VALUES as readonly string[]).includes(body.accent)
      ) {
        preferences.accent = body.accent;
      }
      if (
        typeof body.themeRadius === "string" &&
        ["sharp", "small", "medium", "large"].includes(body.themeRadius)
      ) {
        preferences.themeRadius = body.themeRadius;
      }
      if (body.railSide === "left" || body.railSide === "right") {
        preferences.railSide = body.railSide;
      }
      if (body.chatLayout === "stacked" || body.chatLayout === "aligned") {
        preferences.chatLayout = body.chatLayout;
      }
      await ctx.library.setSetting("ui.preferences", JSON.stringify(preferences));
      return json({ ok: true, preferences });
    }
  }
  if (pathname === "/api/tags") {
    if (!ctx.library?.listTags) return json({ tags: [] });
    if (req.method === "GET") return json({ tags: await ctx.library.listTags() });
    if (req.method === "POST") {
      if (!ctx.library.createTag) return forbidden("Tags not supported");
      const body = (await readJson(req)) ?? {};
      const name = typeof body.name === "string" ? body.name : "";
      if (!name.trim()) return badRequest("Tag name is required");
      const tag = await ctx.library.createTag(
        name,
        typeof body.color === "string" ? body.color : null,
      );
      return json({ ok: true, tag }, 201);
    }
  }
  const tagMatch = pathname.match(/^\/api\/tags\/([^/]+)$/);
  if (tagMatch && (req.method === "PATCH" || req.method === "PUT")) {
    if (!ctx.library?.updateTag) return forbidden("Tags not supported");
    const idOrName = decodeURIComponent(tagMatch[1]);
    const body = (await readJson(req)) ?? {};
    const patch: { name?: string; color?: string | null } = {};
    if (typeof body.name === "string") patch.name = body.name;
    if (typeof body.color === "string" || body.color === null) patch.color = body.color;
    try {
      const tag = await ctx.library.updateTag(idOrName, patch);
      if (!tag) return notFound("Tag not found");
      return json({ ok: true, tag });
    } catch (error) {
      return badRequest(error instanceof Error ? error.message : "Invalid tag update");
    }
  }
  if (tagMatch && req.method === "DELETE") {
    if (!ctx.library?.deleteTag) return forbidden("Tags not supported");
    const idOrName = decodeURIComponent(tagMatch[1]);
    const deleted = await ctx.library.deleteTag(idOrName);
    if (!deleted) return notFound("Tag not found");
    return json({ ok: true, idOrName });
  }
  return null;
}

function normalizeTokens(raw: unknown): JsonBody[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (entry): entry is JsonBody =>
      Boolean(entry) && typeof entry === "object" && !Array.isArray(entry),
  );
}

const PRUNE_CLASSES: LibraryPruneClass[] = [
  "thinking",
  "tool_call",
  "tool_output",
  "subagent_detail",
  "subagent_clear",
];

function parsePruneClasses(
  raw: unknown,
  fallback: LibraryPruneClass[] = ["thinking"],
): LibraryPruneClass[] {
  if (!Array.isArray(raw)) return fallback;
  const values = raw
    .map((value) => String(value ?? "").trim())
    .filter((value): value is LibraryPruneClass =>
      (PRUNE_CLASSES as string[]).includes(value),
    );
  return values.length ? Array.from(new Set(values)) : fallback;
}

function stringList(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const values = raw
    .filter((value): value is string => typeof value === "string")
    .map((value) => value.trim())
    .filter(Boolean);
  return values.length ? values : undefined;
}

function parsePruneScope(raw: unknown): LibraryPruneScope | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const record = raw as JsonBody;
  const scope: LibraryPruneScope = {
    ...(stringList(record.sessionIds) ? { sessionIds: stringList(record.sessionIds) } : {}),
    ...(stringList(record.logicalSessionIds)
      ? { logicalSessionIds: stringList(record.logicalSessionIds) }
      : {}),
    ...(stringList(record.projectIds) ? { projectIds: stringList(record.projectIds) } : {}),
    ...(stringList(record.tagNames) ? { tagNames: stringList(record.tagNames) } : {}),
    ...(stringList(record.searchIds) ? { searchIds: stringList(record.searchIds) } : {}),
    ...(stringList(record.messageIds) ? { messageIds: stringList(record.messageIds) } : {}),
    ...(stringList(record.partIds) ? { partIds: stringList(record.partIds) } : {}),
  };
  return Object.keys(scope).length ? scope : undefined;
}

function parseImportWindow(raw: unknown): StreamImportDateFilter | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const record = raw as JsonBody;
  const value = Number(record.value);
  const unit = String(record.unit ?? "days").toLowerCase() === "hours" ? "hours" : "days";
  if (!Number.isFinite(value) || value <= 0) return undefined;
  return { value, unit };
}

function parseImportTimestamp(raw: unknown): number | undefined {
  if (typeof raw === "number" && Number.isFinite(raw) && raw >= 0) return raw;
  if (typeof raw === "string" && raw.trim()) {
    const trimmed = raw.trim();
    if (/^\d+$/.test(trimmed)) {
      const numeric = Number(trimmed);
      if (Number.isFinite(numeric) && numeric >= 0) return numeric;
    }
    const parsed = Date.parse(trimmed);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

async function resolveStreamImportRequest(
  url: URL,
  body: JsonBody,
  ctx: ExtensionContext,
): Promise<{
  input: StreamImportInput;
  mode: "copy" | "clear";
  selection: JsonBody;
}> {
  const library = ctx.library;
  if (!library) throw new StoreError("Library is not available", 403);
  const explicitSourceId =
    typeof body.sourceId === "string" && body.sourceId.trim()
      ? body.sourceId.trim()
      : url.searchParams.get("source") ?? undefined;
  const resolved = explicitSourceId
    ? { store: ctx.sourceHub.getStore(explicitSourceId), sourceId: explicitSourceId }
    : ctx.sourceHub.resolveRequestSource(url);
  const sourceStore = resolved.store;
  const sourceId = explicitSourceId ?? resolved.sourceId ?? sourceStore.id;
  const mode: "copy" | "clear" = body.mode === "clear" ? "clear" : "copy";
  const rawSelection =
    body.selection && typeof body.selection === "object" && !Array.isArray(body.selection)
      ? (body.selection as JsonBody)
      : {};
  const selectionMode =
    rawSelection.mode === "chats" ||
    rawSelection.mode === "last" ||
    rawSelection.mode === "before" ||
    rawSelection.mode === "all"
      ? rawSelection.mode
      : undefined;
  const sessionIds = stringList(body.sessionIds) ?? stringList(rawSelection.sessionIds);
  let newerThan = parseImportWindow(body.newerThan) ?? parseImportWindow(rawSelection.last);
  let olderThan = parseImportWindow(body.olderThan) ?? parseImportWindow(rawSelection.before);
  const after = parseImportTimestamp(body.after) ?? parseImportTimestamp(rawSelection.after);
  const before = parseImportTimestamp(body.before) ?? parseImportTimestamp(rawSelection.beforeAt);
  const timeBasis =
    body.timeBasis === "created" || rawSelection.timeBasis === "created" ? "created" : "updated";
  if (selectionMode === "all" || selectionMode === "chats") {
    newerThan = undefined;
    olderThan = undefined;
  }
  if (selectionMode === "chats" && !sessionIds) {
    throw new StoreError("Select at least one chat to import", 400);
  }
  const rulesRequested = Boolean(body.presetId || body.rules || body.cleanup);
  const resolvedRules = rulesRequested
    ? await resolveRules(body, library)
    : { rules: undefined, presetId: undefined, presetName: undefined, presetVersion: undefined };
  const input: StreamImportInput = {
    sourceStore,
    sourceId,
    library,
    mode,
    ...(sessionIds ? { sessionIds } : {}),
    ...(newerThan ? { newerThan } : {}),
    ...(olderThan ? { olderThan } : {}),
    ...(after !== undefined ? { after } : {}),
    ...(before !== undefined ? { before } : {}),
    timeBasis,
    ...(rulesRequested ? { rules: resolvedRules.rules } : {}),
    ...(resolvedRules.presetId ? { presetId: resolvedRules.presetId } : {}),
    ...(resolvedRules.presetName ? { presetName: resolvedRules.presetName } : {}),
    ...(resolvedRules.presetVersion !== undefined
      ? { presetVersion: resolvedRules.presetVersion }
      : {}),
    includeSubagents: body.includeSubagents !== false,
    confirmIrreversible: body.confirmIrreversible === true,
    dryRun: body.dryRun === true,
    ...(typeof body.filename === "string" ? { filename: body.filename } : {}),
    ...(body.profile === "compact" || body.profile === "readable"
      ? { profile: body.profile as MbsksaccProfile }
      : {}),
  };
  return {
    input,
    mode,
    selection: {
      mode: selectionMode ?? (sessionIds ? "chats" : "all"),
      ...(sessionIds ? { sessionIds } : {}),
      ...(newerThan ? { last: newerThan } : {}),
      ...(olderThan ? { before: olderThan } : {}),
      ...(after !== undefined ? { after } : {}),
      ...(before !== undefined ? { beforeAt: before } : {}),
      timeBasis,
    },
  };
}

async function handleLibraryRoutes(
  req: Request,
  url: URL,
  pathname: string,
  ctx: ExtensionContext,
): Promise<Response | null> {
  const isLibrary = pathname.startsWith("/api/library/");
  const isImports = pathname === "/api/imports" || pathname.startsWith("/api/imports/");
  if (!isLibrary && !isImports) return null;
  const library = ctx.library;
  if (!library) return forbidden("Library is not available");
  const method = req.method.toUpperCase();

  if (isLibrary) {
    if (pathname === "/api/library/delete" && method === "POST") {
      const body = (await readJson(req)) ?? {};
      const rawScope =
        body.scope && typeof body.scope === "object" && !Array.isArray(body.scope)
          ? (body.scope as JsonBody)
          : body;
      const providers =
        stringList(rawScope.providers) ??
        stringList(rawScope.vendors) ??
        (typeof rawScope.provider === "string"
          ? [rawScope.provider]
          : typeof rawScope.vendor === "string"
            ? [rawScope.vendor]
            : []);
      const sessionIds =
        stringList(rawScope.sessionIds) ?? stringList(rawScope.logicalSessionIds) ?? [];
      const listId = typeof rawScope.listId === "string" ? rawScope.listId.trim() : "";
      const deleteChats = body.deleteChats !== false;
      if (providers.length) {
        const key = providers.join(",");
        const active = await findActiveJob(
          ctx,
          "delete-provider",
          (payload) =>
            (String(payload.provider ?? "") === providers[0] && providers.length === 1) ||
            (Array.isArray(payload.providers) &&
              (payload.providers as unknown[]).map(String).join(",") === key),
        );
        if (active) return json({ ok: true, job: active }, 202);
        const job = await enqueueKnownJob(
          ctx,
          "delete-provider",
          providers.length === 1 ? { provider: providers[0] } : { providers },
          { message: `Deleting provider data (${providers.join(", ")})` },
        );
        return json({ ok: true, job }, 202);
      }
      if (sessionIds.length) {
        const job = await enqueueKnownJob(
          ctx,
          "delete-sessions",
          { sessionIds },
          { message: `Deleting ${sessionIds.length} sessions` },
        );
        return json({ ok: true, job }, 202);
      }
      if (listId) {
        const job = await enqueueKnownJob(
          ctx,
          "delete-list",
          { listId, deleteChats },
          { message: deleteChats ? "Deleting list and its chats" : "Deleting list" },
        );
        return json({ ok: true, job }, 202);
      }
      return badRequest("Select a provider, listId, or sessionIds to delete");
    }
    if (pathname === "/api/library/providers/delete" && method === "POST") {
      const body = (await readJson(req)) ?? {};
      const providers =
        stringList(body.providers) ??
        stringList(body.vendors) ??
        (typeof body.provider === "string"
          ? [body.provider]
          : typeof body.vendor === "string"
            ? [body.vendor]
            : []);
      if (!providers.length) return badRequest("provider is required");
      const job = await enqueueKnownJob(
        ctx,
        "delete-provider",
        providers.length === 1 ? { provider: providers[0] } : { providers },
        { message: `Deleting provider data (${providers.join(", ")})` },
      );
      return json({ ok: true, job }, 202);
    }
    const providerDeleteMatch = pathname.match(/^\/api\/library\/providers\/([^/]+)(?:\/delete)?$/);
    if (providerDeleteMatch && (method === "POST" || method === "DELETE")) {
      const provider = decodeURIComponent(providerDeleteMatch[1]);
      const active = await findActiveJob(
        ctx,
        "delete-provider",
        (payload) =>
          String(payload.provider ?? "") === provider ||
          (Array.isArray(payload.providers) &&
            (payload.providers as unknown[]).map(String).includes(provider)),
      );
      if (active) return json({ ok: true, job: active }, 202);
      const job = await enqueueKnownJob(
        ctx,
        "delete-provider",
        { provider },
        { message: `Deleting provider data (${provider})` },
      );
      return json({ ok: true, job }, 202);
    }
    if (pathname === "/api/library/stats" && method === "GET") {
      const stats = await library.getStats();
      return json({ ok: true, stats });
    }

    if (pathname === "/api/library/search" && method === "POST") {
      if (!library.searchLibrary) return forbidden("Library search is not supported");
      const body = (await readJson(req)) ?? {};
      const roleRaw = String(body.role ?? "").toLowerCase();
      const scopeRaw = String(body.scope ?? "").toLowerCase();
      const scopes = [
        ...(Array.isArray(body.scopes) ? body.scopes : []),
        ...(Array.isArray(body.roles) ? body.roles : []),
      ]
        .map((value) => String(value ?? "").toLowerCase())
        .filter((value): value is LibrarySearchScope =>
          ["user", "assistant", "tools", "thinking"].includes(value),
        );
      const roleScope =
        roleRaw === "user" ||
        roleRaw === "assistant" ||
        roleRaw === "tools" ||
        roleRaw === "thinking"
          ? (roleRaw as LibrarySearchScope)
          : scopeRaw === "user" ||
              scopeRaw === "assistant" ||
              scopeRaw === "tools" ||
              scopeRaw === "thinking"
            ? (scopeRaw as LibrarySearchScope)
            : undefined;
      const finalScopes = Array.from(new Set([...scopes, ...(roleScope ? [roleScope] : [])]));
      const pageRaw = Number(body.page ?? 1);
      const limitRaw = Number(body.limit ?? 50);
      const page = Number.isFinite(pageRaw) && pageRaw > 0 ? Math.floor(pageRaw) : 1;
      const limit =
        Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(200, Math.floor(limitRaw)) : 50;
      const request: LibrarySearchRequest = {
        q:
          typeof body.q === "string"
            ? body.q
            : typeof body.query === "string"
              ? body.query
              : typeof body.freeText === "string"
                ? body.freeText
                : "",
        ...(finalScopes.length ? { scopes: finalScopes } : {}),
        ...(scopeRaw === "all" || scopeRaw === "title" ? { scope: scopeRaw } : {}),
        ...(typeof body.provider === "string"
          ? { provider: body.provider }
          : Array.isArray(body.provider)
            ? { provider: body.provider.map(String) }
            : {}),
        ...(typeof body.vendor === "string"
          ? { vendor: body.vendor }
          : Array.isArray(body.vendor)
            ? { vendor: body.vendor.map(String) }
            : {}),
        ...(typeof body.projectId === "string" ? { projectId: body.projectId } : {}),
        ...(stringList(body.projectIds) ? { projectIds: stringList(body.projectIds) } : {}),
        ...(stringList(body.tags) ? { tags: stringList(body.tags) } : {}),
        ...(stringList(body.excludeTags) ? { excludeTags: stringList(body.excludeTags) } : {}),
        ...(body.tagMatchMode === "all" || body.tagMatchMode === "any"
          ? { tagMatchMode: body.tagMatchMode }
          : {}),
        ...(body.before !== undefined ? { before: body.before as string | number } : {}),
        ...(body.after !== undefined ? { after: body.after as string | number } : {}),
        ...(typeof body.pinned === "boolean" ? { pinned: body.pinned } : {}),
        ...(typeof body.hasAssets === "boolean" ? { hasAssets: body.hasAssets } : {}),
        ...(typeof body.hasSubagent === "boolean" ? { hasSubagent: body.hasSubagent } : {}),
        ...(typeof body.includeHidden === "boolean" ? { includeHidden: body.includeHidden } : {}),
        ...(Array.isArray(body.tokens)
          ? {
              tokens: body.tokens.filter(
                (token): token is JsonBody =>
                  Boolean(token) && typeof token === "object" && !Array.isArray(token),
              ),
            }
          : {}),
        page,
        limit,
      };
      const result = await library.searchLibrary(request);
      return json({ ok: true, result });
    }

    if (pathname === "/api/library/prune" && method === "POST") {
      if (!library.pruneLibraryParts) return forbidden("Library pruning is not supported");
      const body = (await readJson(req)) ?? {};
      const request: LibraryPruneRequest = {
        classes: parsePruneClasses(body.classes, PRUNE_CLASSES),
        scope: parsePruneScope(body.scope),
        preview: body.preview === true,
      };
      const asyncRequested =
        !request.preview &&
        (body.async !== false || url.searchParams.get("async") === "1");
      if (!asyncRequested) {
        const result = await library.pruneLibraryParts(request);
        return json({ ok: true, result });
      }
      const payload = request as unknown as JsonObject;
      const active = await findActiveJob(
        ctx,
        "prune-parts",
        (existing) => JSON.stringify(existing) === JSON.stringify(payload),
      );
      if (active) return json({ ok: true, job: active }, 202);
      const label = request.classes?.join(", ") ?? "parts";
      const job = await enqueueKnownJob(ctx, "prune-parts", payload, {
        message: `Queued clearing ${label}`,
      });
      return json({ ok: true, job }, 202);
    }

    const messagePruneMatch = pathname.match(
      /^\/api\/library\/sessions\/([^/]+)\/messages\/([^/]+)\/prune$/,
    );
    if (messagePruneMatch && method === "POST") {
      if (!library.pruneLibraryParts) return forbidden("Library pruning is not supported");
      const sessionId = decodeURIComponent(messagePruneMatch[1]);
      const messageId = decodeURIComponent(messagePruneMatch[2]);
      const body = (await readJson(req)) ?? {};
      const request: LibraryPruneRequest = {
        classes: parsePruneClasses(body.classes, ["thinking", "tool_call", "tool_output"]),
        scope: { sessionIds: [sessionId], messageIds: [messageId] } as LibraryPruneScope,
        preview: body.preview === true,
      };
      const asyncRequested =
        !request.preview &&
        (body.async !== false || url.searchParams.get("async") === "1");
      if (!asyncRequested) {
        const result = await library.pruneLibraryParts(request);
        return json({ ok: true, result });
      }
      const payload = request as unknown as JsonObject;
      const active = await findActiveJob(
        ctx,
        "prune-parts",
        (existing) => JSON.stringify(existing) === JSON.stringify(payload),
      );
      if (active) return json({ ok: true, job: active }, 202);
      const job = await enqueueKnownJob(ctx, "prune-parts", payload, {
        message: "Queued clearing message blocks",
      });
      return json({ ok: true, job }, 202);
    }

    const messageDeleteMatch = pathname.match(
      /^\/api\/library\/sessions\/([^/]+)\/messages\/([^/]+)$/,
    );
    if (messageDeleteMatch && method === "DELETE") {
      if (!library.deleteLibraryMessage) return forbidden("Library message delete is not supported");
      const sessionId = decodeURIComponent(messageDeleteMatch[1]);
      const messageId = decodeURIComponent(messageDeleteMatch[2]);
      if (url.searchParams.get("sync") === "1") {
        const result = await library.deleteLibraryMessage(sessionId, messageId);
        return json({ ok: true, sessionId, messageId, result });
      }
      const payload = { sessionId, messageId } as JsonObject;
      const active = await findActiveJob(
        ctx,
        "delete-message",
        (existing) =>
          String(existing.sessionId ?? "") === sessionId &&
          String(existing.messageId ?? "") === messageId,
      );
      if (active) return json({ ok: true, job: active }, 202);
      const job = await enqueueKnownJob(ctx, "delete-message", payload, {
        message: "Queued message delete",
      });
      return json({ ok: true, sessionId, messageId, job }, 202);
    }

    const sessionMatch = pathname.match(/^\/api\/library\/sessions\/([^/]+)$/);
    if (sessionMatch) {
      const sessionId = decodeURIComponent(sessionMatch[1]);
      if (method === "PATCH" || method === "PUT") {
        const body = (await readJson(req)) ?? {};
        let result: Record<string, unknown> = {};
        if (body.title !== undefined) {
          if (typeof body.title !== "string" || !body.title.trim()) {
            return badRequest("Title is required");
          }
          if (!library.renameSessionTitle) return forbidden("Session rename is not supported");
          result = { ...result, ...(await library.renameSessionTitle(sessionId, body.title.trim())) };
        }
        if (
          body.projectId !== undefined ||
          body.projectName !== undefined ||
          body.worktree !== undefined
        ) {
          if (!library.moveSessionProject) return forbidden("Session move is not supported");
          const projectId =
            typeof body.projectId === "string" && body.projectId.trim()
              ? body.projectId.trim()
              : undefined;
          const projectName =
            typeof body.projectName === "string" && body.projectName.trim()
              ? body.projectName.trim()
              : undefined;
          const worktree =
            typeof body.worktree === "string" && body.worktree.trim()
              ? body.worktree.trim()
              : undefined;
          if (!projectId && !projectName) {
            return badRequest("projectId or projectName is required");
          }
          result = {
            ...result,
            ...(await library.moveSessionProject(sessionId, {
              ...(projectId ? { projectId } : {}),
              ...(projectName ? { projectName } : {}),
              ...(worktree ? { worktree } : {}),
            })),
          };
        }
        return json({ ok: true, sessionId, result });
      }
      if (method === "DELETE") {
        if (!library.deleteLibrarySession) return forbidden("Session delete is not supported");
        if (url.searchParams.get("sync") === "1") {
          const result = await library.deleteLibrarySession(sessionId);
          if (!result.deleted) {
            return json({ ok: true, sessionId, alreadyDeleted: true, result });
          }
          return json({ ok: true, sessionId, result });
        }
        const exists = library.hasSessionKey
          ? await library.hasSessionKey(sessionId).catch(() => false)
          : Boolean(await library.getSession(sessionId).catch(() => null));
        if (!exists) {
          const active = await findActiveJob(
            ctx,
            "delete-session",
            (payload) => String(payload.sessionId ?? "") === sessionId,
          );
          if (active) return json({ ok: true, sessionId, job: active }, 202);
          return json({
            ok: true,
            sessionId,
            alreadyDeleted: true,
            result: { deleted: 0, sessionId: null },
          });
        }
        const active = await findActiveJob(
          ctx,
          "delete-session",
          (payload) => String(payload.sessionId ?? "") === sessionId,
        );
        if (active) return json({ ok: true, sessionId, job: active }, 202);
        const job = await enqueueKnownJob(ctx, "delete-session", { sessionId }, {
          total: 1,
          message: "Queued chat delete",
        });
        return json({ ok: true, sessionId, job }, 202);
      }
    }

    if (pathname === "/api/library/projects" && method === "POST") {
      if (!library.createLibraryProject) return forbidden("Project creation is not supported");
      const body = (await readJson(req)) ?? {};
      if (typeof body.name !== "string" || !body.name.trim()) {
        return badRequest("Project name is required");
      }
      const rawParentId =
        body.parentId !== undefined ? body.parentId : body.parent_id !== undefined ? body.parent_id : null;
      const parentId =
        typeof rawParentId === "string" && rawParentId.trim() ? rawParentId.trim() : null;
      const source = typeof body.source === "string" && body.source.trim() ? body.source.trim() : null;
      const worktree = typeof body.worktree === "string" ? body.worktree : undefined;
      try {
        const project = await library.createLibraryProject({
          name: body.name,
          parentId,
          worktree,
          source,
        });
        return json({ ok: true, project }, 201);
      } catch (error) {
        return badRequest((error as Error).message);
      }
    }

    const projectMatch = pathname.match(/^\/api\/library\/projects\/([^/]+)$/);
    if (projectMatch && method === "DELETE") {
      if (!library.deleteLibraryProject) return forbidden("Project delete is not supported");
      const projectId = decodeURIComponent(projectMatch[1]);
      const body = (await readJson(req)) ?? {};
      const rawMode = body.mode ?? url.searchParams.get("mode") ?? "delete";
      const mode = rawMode === "move" ? "move" : "delete";
      const rawMoveTo =
        body.moveToProjectId ?? body.parentId ?? url.searchParams.get("moveToProjectId");
      const moveToProjectId =
        typeof rawMoveTo === "string" && rawMoveTo.trim() ? rawMoveTo.trim() : null;
      const source =
        typeof body.source === "string" && body.source.trim() ? body.source.trim() : null;
      try {
        const result = await library.deleteLibraryProject(projectId, {
          mode,
          moveToProjectId,
          source,
        });
        if (!result) return notFound("Project not found");
        return json({ ok: true, projectId, result });
      } catch (error) {
        return badRequest((error as Error).message);
      }
    }
    if (projectMatch && (method === "PATCH" || method === "PUT")) {
      const projectId = decodeURIComponent(projectMatch[1]);
      const body = (await readJson(req)) ?? {};
      const name = typeof body.name === "string" ? body.name.trim() : undefined;
      const hasParent =
        Object.prototype.hasOwnProperty.call(body, "parentId") ||
        Object.prototype.hasOwnProperty.call(body, "parent_id");
      const rawParentId = hasParent
        ? body.parentId !== undefined
          ? body.parentId
          : body.parent_id
        : undefined;
      const parentId =
        typeof rawParentId === "string" && rawParentId.trim() ? rawParentId.trim() : null;
      if (library.updateLibraryProject) {
        if (name !== undefined && !name) return badRequest("Project name is required");
        if (name === undefined && !hasParent) return badRequest("Project name is required");
        try {
          const project = await library.updateLibraryProject(projectId, {
            ...(name !== undefined ? { name } : {}),
            ...(hasParent ? { parentId } : {}),
          });
          if (!project) return notFound("Project not found");
          return json({ ok: true, projectId, project });
        } catch (error) {
          return badRequest((error as Error).message);
        }
      }
      if (!library.renameProject) return forbidden("Project rename is not supported");
      if (name === undefined || !name) return badRequest("Project name is required");
      const result = await library.renameProject(projectId, name);
      return json({ ok: true, projectId, result });
    }
    return null;
  }

  if (pathname === "/api/imports/preview" && method === "POST") {
    const body = (await readJson(req)) ?? {};
    const resolved = await resolveStreamImportRequest(url, body, ctx);
    const service = new StreamImportService({ library });
    const preflight = await service.preflight(resolved.input);
    return json({
      ok: true,
      mode: resolved.mode,
      sourceId: resolved.input.sourceId ?? null,
      selection: resolved.selection,
      preflight,
    });
  }

  if (pathname === "/api/imports" && method === "GET") {
    const imports = library.listImports ? await library.listImports() : [];
    return json({ ok: true, imports });
  }

  if (pathname === "/api/imports" && method === "POST") {
    const body = (await readJson(req)) ?? {};
    const resolved = await resolveStreamImportRequest(url, body, ctx);
    const service = new StreamImportService({ library });
    const asyncRequested = body.async === true || url.searchParams.get("async") === "1";
    if (asyncRequested) {
      const job = await ctx.jobs.create(
        "import-vendor",
        { ...body, mode: resolved.mode, sourceId: resolved.input.sourceId ?? null },
        { total: 1, message: `Import from vendor (${resolved.mode})` },
      );
      void ctx.jobs.start(job.id, async (jobContext) => {
        const result = await service.execute({ ...resolved.input, job: jobContext });
        return result as unknown as Record<string, never>;
      });
      return json({ ok: true, mode: resolved.mode, job }, 202);
    }
    const result = await service.execute(resolved.input);
    return json({
      ok: result.ok,
      mode: resolved.mode,
      result,
      import: result.import,
      importId: result.importId,
    });
  }

  const retryMatch = pathname.match(/^\/api\/imports\/([^/]+)\/retry$/);
  if (retryMatch && method === "POST") {
    const importId = decodeURIComponent(retryMatch[1]);
    const record = library.getImport ? await library.getImport(importId) : null;
    if (!record) return notFound("Import not found");
    const body = (await readJson(req)) ?? {};
    const sourceId =
      (typeof body.sourceId === "string" && body.sourceId.trim()) || record.sourceId || undefined;
    if (!sourceId) {
      return badRequest("This import has no vendor source to retry");
    }
    const sourceStore = ctx.sourceHub.getStore(sourceId);
    const service = new StreamImportService({ library });
    const input = {
      sourceStore,
      sourceId,
      library,
      importId,
      mode: record.mode,
      confirmIrreversible: body.confirmIrreversible === true,
    };
    const asyncRequested = body.async === true || url.searchParams.get("async") === "1";
    if (asyncRequested) {
      const job = await ctx.jobs.create(
        "import-vendor",
        { importId, retry: true, mode: record.mode, sourceId },
        { total: 1, message: `Retrying import ${importId}` },
      );
      void ctx.jobs.start(job.id, async (jobContext) => {
        const result = await service.retry({ ...input, job: jobContext });
        return result as unknown as Record<string, never>;
      });
      return json({ ok: true, importId, job }, 202);
    }
    const result = await service.retry(input);
    return json({
      ok: result.ok,
      importId,
      result,
      import: result.import,
    });
  }

  const importMatch = pathname.match(/^\/api\/imports\/([^/]+)$/);
  if (importMatch) {
    const importId = decodeURIComponent(importMatch[1]);
    if (method === "GET") {
      const record = library.getImport ? await library.getImport(importId) : null;
      if (!record) return notFound("Import not found");
      return json({ ok: true, import: record });
    }
    if (method === "DELETE") {
      if (!library.deleteImportData) return forbidden("Import delete is not supported");
      const existing = library.getImport ? await library.getImport(importId) : null;
      if (!existing) return notFound("Import not found");
      if (existing.status === "running") {
        return badRequest("Cancel the active import job before deleting its data");
      }
      if (url.searchParams.get("async") === "1" || url.searchParams.get("async") === "true") {
        const job = await enqueueKnownJob(ctx, "delete-import", { importId }, {
          message: `Deleting import ${importId}`,
        });
        return json({ ok: true, importId, job }, 202);
      }
      const result = await library.deleteImportData(importId);
      if (!result.deleted) return notFound("Import not found");
      return json({ ok: true, result });
    }
  }
  return null;
}

async function handleListRoutes(
  req: Request,
  url: URL,
  pathname: string,
  ctx: ExtensionContext,
): Promise<Response | null> {
  const isLists = pathname === "/api/lists" || pathname.startsWith("/api/lists/");
  const isSmart = pathname === "/api/smart-lists" || pathname.startsWith("/api/smart-lists/");
  if (!isLists && !isSmart) return null;
  const library = ctx.library;
  if (!library) return forbidden("Library is not available");
  const method = req.method.toUpperCase();
  try {
    if (pathname === "/api/lists") {
      if (method === "GET") {
        const lists = library.listSavedLists ? await library.listSavedLists() : [];
        return json({ lists });
      }
      if (method === "POST") {
        if (!library.createSavedList) return forbidden("Saved lists are not supported");
        const body = (await readJson(req)) ?? {};
        const parsedName = validateListName(body.name);
        if (!parsedName.ok) return badRequest("List name is required");
        const name = parsedName.value;
        const parentId =
          body.parentId === null
            ? null
            : typeof body.parentId === "string"
              ? body.parentId.trim() || null
              : undefined;
        const list = await library.createSavedList({
          name,
          pinned: body.pinned === true,
          ...(parentId !== undefined ? { parentId } : {}),
        });
        return json({ list }, 201);
      }
      return null;
    }
    const listItemMatch = pathname.match(/^\/api\/lists\/([^/]+)\/items(?:\/([^/]+))?$/);
    if (listItemMatch) {
      const listId = decodeURIComponent(listItemMatch[1]);
      const itemId = listItemMatch[2] ? decodeURIComponent(listItemMatch[2]) : null;
      if (!itemId && method === "POST") {
        if (!library.addSavedListItem) return forbidden("Saved list items are not supported");
        const body = (await readJson(req)) ?? {};
        const chatId = typeof body.chatId === "string" ? body.chatId.trim() : "";
        if (!chatId) return badRequest("chatId is required");
        const kind = body.kind === "message" ? "message" : "chat";
        const item = await library.addSavedListItem(listId, {
          kind,
          chatId,
          messageId: typeof body.messageId === "string" ? body.messageId : null,
          label: typeof body.label === "string" ? body.label : chatId,
        });
        if (!item) return notFound("List not found");
        return json({ item }, 201);
      }
      if (itemId && method === "DELETE") {
        if (!library.removeSavedListItem) return forbidden("Saved list items are not supported");
        const removed = await library.removeSavedListItem(listId, itemId);
        if (!removed) return notFound("List item not found");
        return json({ ok: true });
      }
      return null;
    }
    const listMatch = pathname.match(/^\/api\/lists\/([^/]+)$/);
    if (listMatch) {
      const listId = decodeURIComponent(listMatch[1]);
      if (method === "PATCH" || method === "PUT") {
        if (!library.updateSavedList) return forbidden("Saved lists are not supported");
        const body = (await readJson(req)) ?? {};
        const patch: { name?: string; pinned?: boolean; parentId?: string | null } = {};
        if (typeof body.name === "string") patch.name = body.name;
        if (typeof body.pinned === "boolean") patch.pinned = body.pinned;
        if (body.parentId === null) patch.parentId = null;
        else if (typeof body.parentId === "string") {
          patch.parentId = body.parentId.trim() || null;
        }
        const list = await library.updateSavedList(listId, patch);
        if (!list) return notFound("List not found");
        return json({ list });
      }
      if (method === "DELETE") {
        if (!library.deleteSavedList) return forbidden("Saved lists are not supported");
        const body = (await readJson(req)) ?? {};
        const mode = String(body.mode ?? url.searchParams.get("mode") ?? "").toLowerCase();
        const deleteChats =
          body.deleteChats === true ||
          url.searchParams.get("deleteChats") === "1" ||
          url.searchParams.get("deleteChats") === "true" ||
          mode === "delete-chats" ||
          mode === "deletechats" ||
          mode === "cascade";
        const lists = library.listSavedLists ? await library.listSavedLists() : [];
        const existing = lists.find((list) => list.id === listId);
        if (!existing) return notFound("List not found");
        if (deleteChats) {
          const active = await findActiveJob(
            ctx,
            "delete-list",
            (payload) =>
              String(payload.listId ?? "") === listId && payload.deleteChats === true,
          );
          if (active) return json({ ok: true, listId, job: active }, 202);
          const job = await enqueueKnownJob(
            ctx,
            "delete-list",
            { listId, deleteChats: true },
            { message: `Deleting list "${existing.name}" and its chats` },
          );
          return json({ ok: true, listId, deleteChats: true, job }, 202);
        }
        const deleted = await library.deleteSavedList(listId);
        if (!deleted) return notFound("List not found");
        return json({ ok: true, listId, deleteChats: false });
      }
      return null;
    }
    if (pathname === "/api/smart-lists") {
      if (method === "GET") {
        const smartLists = library.listSmartLists ? await library.listSmartLists() : [];
        return json({ smartLists });
      }
      if (method === "POST") {
        if (!library.createSmartList) return forbidden("Smart lists are not supported");
        const body = (await readJson(req)) ?? {};
        const parsedName = validateListName(body.name);
        if (!parsedName.ok) return badRequest("Smart list name is required");
        const name = parsedName.value;
        const smartList = await library.createSmartList({
          name,
          pinned: body.pinned === true,
          tokens: normalizeTokens(body.tokens),
          freeText: typeof body.freeText === "string" ? body.freeText : "",
          includeCold: body.includeCold === true,
          tagMatchMode: body.tagMatchMode === "any" ? "any" : "all",
        });
        return json({ smartList }, 201);
      }
      return null;
    }
    const smartRunMatch = pathname.match(/^\/api\/smart-lists\/([^/]+)\/run$/);
    if (smartRunMatch && method === "POST") {
      if (!library.searchLibrary) return forbidden("Library search is not supported");
      const id = decodeURIComponent(smartRunMatch[1]);
      const smartLists = library.listSmartLists ? await library.listSmartLists() : [];
      const smartList = smartLists.find((item) => item.id === id);
      if (!smartList) return notFound("Smart list not found");
      const body = (await readJson(req)) ?? {};
      const pageRaw = Number(body.page ?? 1);
      const limitRaw = Number(body.limit ?? 200);
      const result = await library.searchLibrary({
        q: smartList.freeText ?? "",
        tokens: smartList.tokens,
        tagMatchMode: smartList.tagMatchMode,
        scope: "all",
        page: Number.isFinite(pageRaw) && pageRaw > 0 ? Math.floor(pageRaw) : 1,
        limit:
          Number.isFinite(limitRaw) && limitRaw > 0
            ? Math.min(200, Math.floor(limitRaw))
            : 200,
      });
      return json({ ok: true, smartList, result });
    }
    const smartMatch = pathname.match(/^\/api\/smart-lists\/([^/]+)$/);
    if (smartMatch) {
      const id = decodeURIComponent(smartMatch[1]);
      if (method === "PATCH" || method === "PUT") {
        if (!library.updateSmartList) return forbidden("Smart lists are not supported");
        const body = (await readJson(req)) ?? {};
        const patch: {
          name?: string;
          pinned?: boolean;
          tokens?: JsonBody[];
          freeText?: string;
          includeCold?: boolean;
          tagMatchMode?: "all" | "any";
        } = {};
        if (typeof body.name === "string") patch.name = body.name;
        if (typeof body.pinned === "boolean") patch.pinned = body.pinned;
        if (Array.isArray(body.tokens)) patch.tokens = normalizeTokens(body.tokens);
        if (typeof body.freeText === "string") patch.freeText = body.freeText;
        if (typeof body.includeCold === "boolean") patch.includeCold = body.includeCold;
        if (body.tagMatchMode === "any" || body.tagMatchMode === "all") {
          patch.tagMatchMode = body.tagMatchMode;
        }
        const smartList = await library.updateSmartList(id, patch);
        if (!smartList) return notFound("Smart list not found");
        return json({ smartList });
      }
      if (method === "DELETE") {
        if (!library.deleteSmartList) return forbidden("Smart lists are not supported");
        const deleted = await library.deleteSmartList(id);
        if (!deleted) return notFound("Smart list not found");
        return json({ ok: true });
      }
      return null;
    }
    return null;
  } catch (error) {
    if (error instanceof StoreError) throw error;
    return badRequest(error instanceof Error ? error.message : "Invalid list request");
  }
}

export async function handleExtendedRequest(
  req: Request,
  url: URL,
  ctx: ExtensionContext,
): Promise<Response | null> {
  const { pathname } = url;
  try {
    if ((pathname === "/openapi" || pathname.startsWith("/openapi/")) && req.method === "GET") {
      return await openApiHandler(req);
    }
    if (
      req.method === "GET" &&
      (pathname === "/docs" || pathname === "/swagger" || pathname === "/api-docs")
    ) {
      return new Response(null, { status: 302, headers: { Location: "/openapi" } });
    }
    if (req.method === "GET" && pathname === "/openapi.json") {
      return new Response(null, { status: 302, headers: { Location: "/openapi/json" } });
    }
    if (pathname === "/standalone.html" && req.method === "GET") {
      const html = await buildStandaloneHtml();
      return new Response(html, {
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store",
        },
      });
    }
    if (pathname === "/api/health" && req.method === "GET") {
      return json({ ok: true, version: ctx.version ?? "0.0.0" });
    }
    const asyncSessionExportMatch = pathname.match(
      /^\/api\/sessions\/([^/]+)\/export$/,
    );
    if (
      asyncSessionExportMatch &&
      req.method === "GET" &&
      (url.searchParams.get("async") === "1" || url.searchParams.get("async") === "true")
    ) {
      const sessionId = decodeURIComponent(asyncSessionExportMatch[1]);
      const requestedSourceId = url.searchParams.get("source") ?? undefined;
      const resolved = requestedSourceId
        ? { sourceId: requestedSourceId, store: ctx.sourceHub.getStore(requestedSourceId) }
        : ctx.sourceHub.resolveRequestSource(url);
      const format = (url.searchParams.get("format") ?? "mbsksacc").toLowerCase();
      const profile = url.searchParams.get("profile") === "compact" ? "compact" : "readable";
      const includeSubagents = url.searchParams.get("includeSubagents") !== "false";
      const removeAfterExport = ["1", "true", "yes"].includes(
        (
          url.searchParams.get("deleteFromLibrary") ??
          url.searchParams.get("removeAfterExport") ??
          url.searchParams.get("deleteAfterExport") ??
          ""
        ).toLowerCase(),
      );
      const removableLibrary =
        removeAfterExport && resolved.store.kind === "library"
          ? (resolved.store as unknown as LibraryStore)
          : null;
      if (removeAfterExport && (!removableLibrary || !removableLibrary.deleteSessions)) {
        return forbidden(
          "Only Library sessions can be removed after export; live vendor sources are read-only.",
        );
      }
      const presetKey =
        url.searchParams.get("presetId") ??
        url.searchParams.get("preset") ??
        url.searchParams.get("presetName");
      if (presetKey) {
        return badRequest(
          "Cleanup presets are applied in the Library; clean the session in place before exporting.",
        );
      }
      const job = await enqueueKnownJob(
        ctx,
        "export-session",
        {
          sessionId,
          ...(resolved.sourceId ? { sourceId: resolved.sourceId } : {}),
          format,
          profile,
          includeSubagents,
          ...(removeAfterExport && sessionId ? { deleteFromLibrary: true } : {}),
        },
        { total: 1, message: `Queued chat export (${format})` },
      );
      return json({ ok: true, job }, 202);
    }
    const meta = await handleMetadata(req, url, pathname, ctx);
    if (meta) return meta;
    const archives = await handleArchiveRoutes(req, url, pathname, ctx);
    if (archives) return archives;
    const sources = await handleSourceRoutes(req, url, pathname, ctx);
    if (sources) return sources;
    const cleanup = await handleCleanupRoutes(req, url, pathname, ctx);
    if (cleanup) return cleanup;
    const jobs = await handleJobAndRetentionRoutes(req, url, pathname, ctx);
    if (jobs) return jobs;
    const move = await handleMoveAndExportRoutes(req, url, pathname, ctx);
    if (move) return move;
    const tags = await handleTagRoutes(req, pathname, ctx);
    if (tags) return tags;
    const libraryRoutes = await handleLibraryRoutes(req, url, pathname, ctx);
    if (libraryRoutes) return libraryRoutes;
    const lists = await handleListRoutes(req, url, pathname, ctx);
    if (lists) return lists;
    if (pathname === "/api/sources" && req.method === "OPTIONS") {
      return new Response(null, { status: 204 });
    }
    return null;
  } catch (error) {
    if (error instanceof StoreError) {
      return json({ error: error.message }, error.status);
    }
    console.error("Extended route error:", error);
    return json({ error: error instanceof Error ? error.message : "Internal server error" }, 500);
  }
}
