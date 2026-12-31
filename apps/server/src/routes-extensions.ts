/**
 * routes-extensions.ts
 *
 * What is in this file:
 * - `handleExtendedRequest`, the dispatcher for all non-core HTTP routes.
 *   It handles the small top-level endpoints directly (OpenAPI docs/JSON,
 *   Swagger redirect, standalone HTML export, health check, async session
 *   export) and then delegates to route groups in order:
 *     handleMetadata -> handleArchiveRoutes -> handleSourceRoutes ->
 *     handleJobRoutes -> handleImportAndExportRoutes -> handleTagRoutes ->
 *     handleLibraryRoutes -> handleListRoutes.
 * - It also converts StoreError exceptions into JSON error responses and
 *   catches unexpected failures as 500 responses.
 *
 * Route groups live in routes-extensions-library.ts and
 * routes-extensions-transfer.ts; shared context, parsing and job helpers
 * live in routes-extensions-shared.ts.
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
import { validateListName } from "@archive-chat/shared/validation";
import {
  ACCENT_COLOR_VALUES,
  THEME_PRESET_VALUES,
} from "@archive-chat/shared/appearance";
import { handleLibraryRoutes, handleListRoutes, handleMetadata, handleTagRoutes } from "./routes-extensions-library";
import { handleIngestRoutes } from "./routes-extensions-ingest";
import { handleArchiveRoutes, handleImportAndExportRoutes, handleJobRoutes, handleSourceRoutes } from "./routes-extensions-transfer";
import { enqueueKnownJob, type ExtensionContext } from "./routes-extensions-shared";

export type { ExtensionContext } from "./routes-extensions-shared";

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
      const encryptRequested = ["1", "true", "yes"].includes(
        (url.searchParams.get("encrypt") ?? "").toLowerCase(),
      );
      const backupPassword = url.searchParams.get("password") ?? undefined;
      const encrypt = encryptRequested || backupPassword !== undefined;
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
          ...(encrypt ? { encrypt: true } : {}),
          ...(backupPassword !== undefined ? { password: backupPassword } : {}),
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
    const jobs = await handleJobRoutes(req, url, pathname, ctx);
    if (jobs) return jobs;
    const imported = await handleImportAndExportRoutes(req, url, pathname, ctx);
    if (imported) return imported;
    const tags = await handleTagRoutes(req, pathname, ctx);
    if (tags) return tags;
    const libraryRoutes = await handleLibraryRoutes(req, url, pathname, ctx);
    if (libraryRoutes) return libraryRoutes;
    const ingestRoutes = await handleIngestRoutes(req, url, pathname, ctx);
    if (ingestRoutes) return ingestRoutes;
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
