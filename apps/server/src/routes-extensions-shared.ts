/**
 * routes-extensions-shared.ts
 *
 * What is in this file:
 * - `ExtensionContext` (the services passed to every extended route handler)
 *   and the `JsonBody` helper type.
 * - Background job plumbing shared by routes and the job worker: job hooks,
 *   enqueue helpers, known job type list, active-job lookup, store resolution
 *   and `runKnownJob` (the background implementation for prune, delete,
 *   import-archive and export-library/export-session jobs).
 * - Request parsing/response helpers: JSON body reader, validation mode
 *   parser, binary download responses, MIME/filename sanitizers and archive
 *   upload staging (`readArchiveRequest`).
 * - Import-option parsing and resolution helpers (cleanup rules, import mode,
 *   profile, now, resolved source/session selection, option input builder).
 * - Session metadata id helpers and prune/token list parsers shared between
 *   library and list routes.
 *
 * The route-group modules import these helpers; nothing here registers routes.
 */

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
  JobRecord,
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
import { badRequest, forbidden, json, notFound, slugify } from "./core/util";
import { createExporter } from "./core/export";
import type { JobContext, JobManager } from "./jobs/service";
import type { ArchiveManager } from "./library/archive-service";
import { VendorImportService } from "./library/vendor-import-service";
import type { SourceHub } from "./library/source-hub";
import { openApiHandler } from "./docs/openapi";
import { buildStandaloneHtml } from "./standalone";
import { exportStoreStreaming, streamExportedFile } from "./export/streaming-export";
import {
  encryptedBackupFilename,
  encryptFileToTemp,
  ENCRYPTED_BACKUP_MIME,
  validateBackupPassword,
} from "./export/encrypted-backup";
import { validateListName } from "@archive-chat/shared/validation";
import {
  ACCENT_COLOR_VALUES,
  THEME_PRESET_VALUES,
} from "@archive-chat/shared/appearance";

export type ExtensionContext = {
  library?: LibraryStore;
  archive?: ArchiveManager;
  jobs: JobManager;
  sourceHub: SourceHub;
  mbsksaccMime: string;
  version?: string;
};

export type JsonBody = Record<string, unknown>;

export function jobHooks(job: JobContext): LibraryTaskHooks {
  return {
    onProgress: async (update) => {
      await job.update(update);
    },
    isCanceled: () => job.isCanceled(),
    throwIfCanceled: () => job.throwIfCanceled(),
  };
}

export async function enqueueJob(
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

export function enqueueKnownJob(
  ctx: ExtensionContext,
  type: string,
  payload: JsonObject,
  options?: { total?: number; message?: string },
): Promise<JobRecord> {
  return enqueueJob(ctx, type, payload, options, (jobContext) =>
    runKnownJob(ctx, type, payload, jobContext),
  );
}

export const KNOWN_JOB_TYPES = new Set([
  "prune-parts",
  "delete-session",
  "delete-sessions",
  "delete-message",
  "delete-provider",
  "delete-list",
  "import-archive",
  "export-library",
  "export-session",
]);


export function decodeListChatId(chatId: string): string {
  const index = chatId.indexOf("::");
  return index >= 0 ? chatId.slice(index + 2) : chatId;
}

export async function findActiveJob(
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

export function resolveJobStore(ctx: ExtensionContext, sourceId: string | null | undefined) {
  if (sourceId && sourceId.length) return ctx.sourceHub.getStore(sourceId);
  if (ctx.library) return ctx.library as unknown as import("./core/ports").SessionStore;
  return ctx.sourceHub.getStore();
}

export async function runKnownJob(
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
    case "import-archive": {
      if (!ctx.archive) throw new StoreError("Library archive service is not available", 403);
      const path = String(payload.path ?? "");
      const filename = String(payload.filename ?? "archive.mbsksacc");
      const validationMode = payload.validationMode === "strict" ? "strict" : "tolerant";
      const origin = typeof payload.origin === "string" ? payload.origin : "import";
      const cleanupDir = typeof payload.cleanupDir === "string" ? payload.cleanupDir : null;
      const password = typeof payload.password === "string" ? payload.password : undefined;
      try {
        await job.update({ message: "Importing archive" });
        const result = await ctx.archive.importPath(path, {
          validationMode,
          origin,
          ...(password !== undefined ? { password } : {}),
        });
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
      const encryptRequested = payload.encrypt === true || typeof payload.password === "string";
      const password = encryptRequested ? validateBackupPassword(payload.password) : undefined;
      if (password && format !== "mbsksacc") {
        throw new StoreError("Encryption is only supported for mbsksacc exports", 400);
      }
      await job.update({ message: `Exporting ${format}` });
      let filePath: string;
      let filename: string;
      let contentType = ctx.mbsksaccMime;
      let cleanup: (() => void) | null = null;
      if (format === "mbsksacc") {
        const exported = await exportStoreStreaming(store, {
          profile: password ? "compact" : profile,
          sessionIds,
          projectIds,
          includeSubagents,
          filenameStem,
        });
        if (password) {
          try {
            const encrypted = await encryptFileToTemp(exported.filePath, password);
            exported.cleanup();
            filePath = encrypted.filePath;
            filename = encryptedBackupFilename(exported.filename);
            contentType = ENCRYPTED_BACKUP_MIME;
            cleanup = encrypted.cleanup;
          } catch (error) {
            exported.cleanup();
            throw error;
          }
        } else {
          filePath = exported.filePath;
          filename = exported.filename;
          cleanup = exported.cleanup;
        }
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
      const encryptRequested = payload.encrypt === true || typeof payload.password === "string";
      const password = encryptRequested ? validateBackupPassword(payload.password) : undefined;
      if (password && format !== "mbsksacc") {
        throw new StoreError("Encryption is only supported for mbsksacc exports", 400);
      }
      await job.update({ message: `Exporting chat (${format})` });
      let filePath: string;
      let filename: string;
      let contentType = ctx.mbsksaccMime;
      let cleanup: (() => void) | null = null;
      if (format === "mbsksacc") {
        const exported = await exportStoreStreaming(store, {
          profile: password ? "compact" : profile,
          includeSubagents,
          sessionIds: [sessionId],
        });
        if (password) {
          try {
            const encrypted = await encryptFileToTemp(exported.filePath, password);
            exported.cleanup();
            filePath = encrypted.filePath;
            filename = encryptedBackupFilename(exported.filename);
            contentType = ENCRYPTED_BACKUP_MIME;
            cleanup = encrypted.cleanup;
          } catch (error) {
            exported.cleanup();
            throw error;
          }
        } else {
          filePath = exported.filePath;
          filename = exported.filename;
          cleanup = exported.cleanup;
        }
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

export async function readJson(req: Request): Promise<JsonBody | null> {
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

export function parseValidationMode(raw: unknown): "tolerant" | "strict" {
  return String(raw ?? "").toLowerCase() === "strict" ? "strict" : "tolerant";
}

export function bytesResponse(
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

export function sanitizeAssetMime(mime: string | null | undefined): string {
  const raw = String(mime ?? "application/octet-stream").toLowerCase();
  if (/^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(raw)) return raw;
  return "application/octet-stream";
}

export function sanitizeDownloadName(name: string | null | undefined, fallback: string): string {
  return (name ?? fallback).replace(/[^\w.\-]+/g, "_").slice(0, 160) || fallback;
}

export async function readArchiveRequest(
  req: Request,
  url: URL,
): Promise<{
  bytes?: Uint8Array;
  path?: string;
  cleanupDir?: string;
  filename: string;
  mode: "tolerant" | "strict";
  origin?: string;
  password?: string;
}> {
  const queryPassword = url.searchParams.get("password") ?? undefined;
  const headerPassword = req.headers.get("x-backup-password") ?? undefined;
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
    const formPasswordValue = form.get("password");
    const resolvedPassword =
      typeof formPasswordValue === "string" && formPasswordValue.length
        ? formPasswordValue
        : queryPassword;
    if (fileValue && typeof fileValue !== "string") {
      const file = fileValue as File;
      const staged = await stageTempFile(file.name || "archive.mbsksacc", file);
      return {
        path: staged.path,
        cleanupDir: staged.dir,
        filename: file.name || "archive.mbsksacc",
        mode: resolvedMode,
        origin: typeof form.get("origin") === "string" ? String(form.get("origin")) : "import",
        ...(resolvedPassword !== undefined ? { password: resolvedPassword } : {}),
      };
    }
    if (typeof pathValue === "string" && pathValue.trim()) {
      return {
        path: pathValue.trim(),
        filename: pathValue.split(/[\\/]/).pop() ?? "archive.mbsksacc",
        mode: resolvedMode,
        origin: typeof form.get("origin") === "string" ? String(form.get("origin")) : "import",
        ...(resolvedPassword !== undefined ? { password: resolvedPassword } : {}),
      };
    }
    throw new StoreError("Multipart archive request requires a file or path", 400);
  }
  if (contentType.includes("application/json")) {
    const body = (await readJson(req)) ?? {};
    const bodyPassword =
      typeof body.password === "string" ? body.password : queryPassword;
    if (typeof body.path === "string" && body.path.trim()) {
      return {
        path: body.path.trim(),
        filename: body.path.trim().split(/[\\/]/).pop() ?? "archive.mbsksacc",
        mode: parseValidationMode(body.validationMode ?? mode),
        origin: typeof body.origin === "string" ? body.origin : "import",
        ...(bodyPassword !== undefined ? { password: bodyPassword } : {}),
      };
    }
    if (typeof body.base64 === "string") {
      const bytes = Uint8Array.from(Buffer.from(body.base64, "base64"));
      return {
        bytes,
        filename: typeof body.filename === "string" ? body.filename : "archive.mbsksacc",
        mode: parseValidationMode(body.validationMode ?? mode),
        origin: typeof body.origin === "string" ? body.origin : "import",
        ...(bodyPassword !== undefined ? { password: bodyPassword } : {}),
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
  const rawPassword = headerPassword ?? queryPassword;
  return {
    path: staged.path,
    cleanupDir: staged.dir,
    filename,
    mode,
    origin: url.searchParams.get("origin") ?? "import",
    ...(rawPassword !== undefined ? { password: rawPassword } : {}),
  };
}

export function normalizeCleanupRules(raw: unknown): CleanupRules {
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

export function mergeCleanupRules(base: CleanupRules, override: CleanupRules): CleanupRules {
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

export type ResolvedImportOptions = {
  mode: "copy";
  rules: CleanupRules;
  profile: MbsksaccProfile;
  includeSubagents: boolean;
  sourceId?: string;
  sessionIds?: string[];
  after?: number;
  before?: number;
  timeBasis: "updated" | "created";
  now?: number;
};

export function parseImportMode(raw: JsonBody, body: JsonBody): "copy" {
  const modeValue = body.mode !== undefined ? body.mode : raw.mode;
  if (modeValue !== undefined && modeValue !== null && modeValue !== "") {
    if (typeof modeValue !== "string") throw new StoreError("Invalid import mode", 400);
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
      throw new StoreError("Vendor import supports copy mode only", 400);
    }
    throw new StoreError(`Invalid import mode: ${modeValue}`, 400);
  }
  const clearFlag =
    (body.clearSource !== undefined ? body.clearSource : undefined) ??
    (body.evict !== undefined ? body.evict : undefined) ??
    (body.move !== undefined ? body.move : undefined) ??
    (raw.clearSource !== undefined ? raw.clearSource : undefined) ??
    (raw.evict !== undefined ? raw.evict : undefined) ??
    (raw.move !== undefined ? raw.move : undefined);
  if (clearFlag === true) {
    throw new StoreError("Vendor import supports copy mode only", 400);
  }
  return "copy";
}

export function parseImportNow(raw: unknown): number | undefined {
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

export function parseImportProfile(raw: unknown): MbsksaccProfile {
  if (raw === undefined || raw === null || raw === "") return "readable";
  if (raw === "readable" || raw === "compact") return raw;
  throw new StoreError("Profile must be readable or compact", 400);
}

export function parseImportTimestamp(raw: unknown): number | undefined {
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

export async function resolveImportOptions(
  policyRules: JsonBody,
  body: JsonBody,
  ctx: ExtensionContext,
  url: URL,
): Promise<ResolvedImportOptions> {
  const raw = policyRules;
  const mode = parseImportMode(raw, body);
  const rawSelection =
    raw.selection && typeof raw.selection === "object" && !Array.isArray(raw.selection)
      ? (raw.selection as JsonBody)
      : {};
  const selectionMode =
    rawSelection.mode === "chats" ||
    rawSelection.mode === "last" ||
    rawSelection.mode === "before" ||
    rawSelection.mode === "all"
      ? rawSelection.mode
      : undefined;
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
  if (!explicit.scope?.sessionIds) {
    const candidate = Array.isArray(body.sessionIds)
      ? body.sessionIds
      : Array.isArray(rawSelection.sessionIds)
        ? rawSelection.sessionIds
        : Array.isArray(raw.sessionIds)
          ? raw.sessionIds
          : [];
    const ids = candidate.filter((v): v is string => typeof v === "string");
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
  const selectionSessionIds = Array.isArray(rawSelection.sessionIds)
    ? rawSelection.sessionIds.filter((v): v is string => typeof v === "string")
    : undefined;
  const resolvedSessionIds = sessionIds?.length ? sessionIds : selectionSessionIds?.length ? selectionSessionIds : sessionIds;
  const after = parseImportTimestamp(raw.after) ?? parseImportTimestamp(rawSelection.after);
  const before = parseImportTimestamp(raw.before) ?? parseImportTimestamp(rawSelection.beforeAt);
  const timeBasis =
    raw.timeBasis === "created" || rawSelection.timeBasis === "created" ? "created" : "updated";
  if (selectionMode === "chats" && !resolvedSessionIds?.length) {
    throw new StoreError("Select at least one chat to import", 400);
  }

  let rules: CleanupRules = explicit;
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
    const explicitSelection =
      selectionMode === "all" ||
      selectionMode === "chats" ||
      after !== undefined ||
      before !== undefined;
    if (
      raw.includeAll !== true &&
      scope.olderThanDays === undefined &&
      !explicitSelection &&
      (ageBased || (!hasSelectionScope && !hasBodySelection))
    ) {
      rules = { ...rules, scope: { ...scope, olderThanDays: 7 } };
    }
  }

  const profile = parseImportProfile(raw.profile);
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

  const now = parseImportNow(body.now);

  return {
    mode,
    rules,
    profile,
    includeSubagents,
    ...(sourceId ? { sourceId } : {}),
    ...(resolvedSessionIds?.length ? { sessionIds: resolvedSessionIds } : {}),
    ...(after !== undefined ? { after } : {}),
    ...(before !== undefined ? { before } : {}),
    timeBasis,
    ...(now !== undefined ? { now } : {}),
  };
}

export function buildImportOptionsInput(
  resolved: ResolvedImportOptions,
  ctx: ExtensionContext,
  url: URL,
  options?: { dryRun?: boolean; includeNow?: boolean },
): {
  sourceStore: SessionStore;
  sourceId?: string;
  sessionIds?: string[];
  rules: CleanupRules;
  profile: MbsksaccProfile;
  includeSubagents: boolean;
  dryRun: boolean;
  after?: number;
  before?: number;
  timeBasis: "updated" | "created";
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
    profile: resolved.profile,
    includeSubagents: resolved.includeSubagents,
    dryRun: options?.dryRun === true,
    ...(resolved.after !== undefined ? { after: resolved.after } : {}),
    ...(resolved.before !== undefined ? { before: resolved.before } : {}),
    timeBasis: resolved.timeBasis,
    ...(options?.includeNow && resolved.now !== undefined ? { now: resolved.now } : {}),
  };
}

export function metadataFallback(logicalSessionId: string): LibrarySessionMetadata {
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

export async function resolveLogicalId(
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

export function normalizeTokens(raw: unknown): JsonBody[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (entry): entry is JsonBody =>
      Boolean(entry) && typeof entry === "object" && !Array.isArray(entry),
  );
}

export const PRUNE_CLASSES: LibraryPruneClass[] = [
  "thinking",
  "tool_call",
  "tool_output",
  "subagent_detail",
  "subagent_clear",
];

export function parsePruneClasses(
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

export function stringList(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const values = raw
    .filter((value): value is string => typeof value === "string")
    .map((value) => value.trim())
    .filter(Boolean);
  return values.length ? values : undefined;
}

export function parsePruneScope(raw: unknown): LibraryPruneScope | undefined {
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
