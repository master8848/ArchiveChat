/**
 * routes-extensions-transfer.ts
 *
 * What is in this file:
 * - Archive route handler (`handleArchiveRoutes`): archive import/export and
 *   archive management endpoints.
 * - Source route handler (`handleSourceRoutes`): list/select sources and
 *   reveal a source folder in the OS file manager.
 * - Job route handler (`handleJobRoutes`): list jobs, SSE job events,
 *   start/cancel background jobs and download job output files.
 * - Import/export route handler (`handleImportAndExportRoutes`): cleanup
 *   preview, session/archive import and synchronous export endpoints.
 *
 * Each handler returns a Response for matching requests or null to let the
 * next route group try. Shared parsing/job helpers live in
 * routes-extensions-shared.ts.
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
import type {
  ExtensionContext,
  JsonBody,
} from "./routes-extensions-shared";
import {
  KNOWN_JOB_TYPES,
  buildImportOptionsInput,
  bytesResponse,
  enqueueKnownJob,
  parseValidationMode,
  readArchiveRequest,
  readJson,
  resolveImportOptions,
  sanitizeAssetMime,
  sanitizeDownloadName,
} from "./routes-extensions-shared";

export async function handleArchiveRoutes(
  req: Request,
  url: URL,
  pathname: string,
  ctx: ExtensionContext,
): Promise<Response | null> {
  if (pathname === "/api/archives/preview" && req.method === "POST") {
    if (!ctx.archive) return forbidden("Library archive service is not available");
    const input = await readArchiveRequest(req, url);
    try {
      const preview = input.bytes
        ? await ctx.archive.previewBytes(input.bytes, input.filename, input.mode, input.password)
        : await ctx.archive.previewPath(input.path!, input.mode, input.password);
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
          ...(input.password !== undefined ? { password: input.password } : {}),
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
            ...(input.password !== undefined ? { password: input.password } : {}),
          })
        : await ctx.archive.importPath(input.path!, {
            validationMode: input.mode,
            origin: input.origin,
            ...(input.password !== undefined ? { password: input.password } : {}),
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

export async function handleSourceRoutes(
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

export async function handleJobRoutes(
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
    if (existing.type === "import-vendor") {
      const requestUrl = "http://local/api/import/vendor?async=1";
      const retryRequest = new Request(requestUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...payload, async: true }),
      });
      const retryUrl = new URL(requestUrl);
      const response = await handleImportAndExportRoutes(
        retryRequest,
        retryUrl,
        retryUrl.pathname,
        ctx,
      );
      if (response) return response;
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
  return null;
}

export async function handleImportAndExportRoutes(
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
    const optionsRules: JsonBody = {
      ...body,
      ...bodyRules,
      ...(Object.keys(scope).length ? { scope } : {}),
      ...(cleanupRaw ? { cleanup: cleanupRaw } : {}),
    };
    const resolved = await resolveImportOptions(optionsRules, body, ctx, url);
    const isPreview = pathname === "/api/import/vendor/preview";
    const input = buildImportOptionsInput(resolved, ctx, url, {
      dryRun: body.dryRun === true,
      includeNow: isPreview,
    });
    const service = new VendorImportService({ library, archive: ctx.archive });
    if (isPreview) {
      const preflight = await service.preflight(input);
      return json({
        ok: true,
        mode: resolved.mode,
        preflight,
        resolved: {
          mode: resolved.mode,
          rules: resolved.rules,
          profile: resolved.profile,
          includeSubagents: resolved.includeSubagents,
        },
      });
    }
    const executeResolved = async (jobContext?: JobContext) =>
      service.execute({ ...input, ...(jobContext ? { job: jobContext } : {}) });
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
    const rawPassword =
      body.password !== undefined ? body.password : url.searchParams.get("password") ?? undefined;
    const encryptRequested = body.encrypt === true || typeof rawPassword === "string";
    let exportPassword: string | undefined;
    if (encryptRequested) {
      exportPassword = validateBackupPassword(rawPassword);
      if (format !== "mbsksacc") {
        return badRequest("Encryption is only supported for mbsksacc exports");
      }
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
          profile: exportPassword ? "compact" : profile,
          ...(exportPassword ? { encrypt: true, password: exportPassword } : {}),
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
        profile: exportPassword ? "compact" : profile,
        sessionIds,
        projectIds,
        includeSubagents: body.includeSubagents !== false,
        filenameStem: typeof body.filename === "string" ? body.filename : undefined,
      });
      if (exportPassword) {
        let encrypted: { filePath: string; cleanup: () => void };
        try {
          encrypted = await encryptFileToTemp(streamed.filePath, exportPassword);
        } catch (error) {
          streamed.cleanup();
          throw error;
        }
        streamed.cleanup();
        if (removableLibrary && sessionIds) {
          await removableLibrary.deleteSessions!(sessionIds);
        }
        const encryptedName = encryptedBackupFilename(streamed.filename);
        const safeFilename =
          encryptedName.replace(/[^\w.\-]+/g, "_").slice(0, 160) || "export.mbsksacc.enc";
        return new Response(
          streamExportedFile({ filePath: encrypted.filePath, cleanup: encrypted.cleanup }),
          {
            headers: {
              "Content-Type": ENCRYPTED_BACKUP_MIME,
              "Content-Disposition": `attachment; filename="${safeFilename}"`,
              "Cache-Control": "no-store",
            },
          },
        );
      }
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
