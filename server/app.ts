import { randomInt } from "node:crypto";

import type { CanonicalExporter } from "./core/export";
import { createExporter } from "./core/export";
import type { LibraryStore } from "./core/ports";
import { StoreError } from "./core/registry";
import { messageToApi, projectToApi, sessionToApi, withSubagentRefs } from "./core/serialize";
import type { CleanupRules, SessionStore } from "./core/types";
import {
  badRequest,
  corsHeaders,
  forbidden,
  getPagination,
  json,
  listPlugins,
  normalizeScope,
  notFound,
  serveStatic,
  slugify,
} from "./core/util";
import { JobManager } from "./jobs/service";
import { ArchiveManager } from "./library/archive-service";
import { MoveEvictService } from "./library/move-service";
import { SourceHub } from "./library/source-hub";
import { handleExtendedRequest } from "./routes-extensions";

export type AppOptions = {
  store: SessionStore;
  write?: boolean;
  exporter?: CanonicalExporter;
  library?: LibraryStore;
  archive?: ArchiveManager;
  jobs?: JobManager;
  sourceHub?: SourceHub;
  moveService?: MoveEvictService;
  fullMode?: boolean;
  version?: string;
};

function effectiveCapabilities(store: SessionStore) {
  const c = store.capabilities;
  return {
    ...c,
    write: false,
    delete: false,
    vacuum: false,
    checkpoint: false,
    events: c.events,
  };
}

async function readJsonBody(req: Request): Promise<Record<string, unknown> | null> {
  try {
    const parsed = (await req.json()) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return null;
  } catch {
    return null;
  }
}

function textResponse(body: string, contentType: string, filename: string): Response {
  return new Response(body, {
    headers: {
      ...corsHeaders,
      "Content-Type": `${contentType}; charset=utf-8`,
      "Content-Disposition": `attachment; filename="${filename}"`,
    },
  });
}

type EntityKind = "project" | "session" | "message" | "part";

const ENTITY_ROUTES: Array<{ pattern: RegExp; kind: EntityKind }> = [
  { pattern: /^\/api\/projects\/([^/]+)$/, kind: "project" },
  { pattern: /^\/api\/sessions\/([^/]+)$/, kind: "session" },
  { pattern: /^\/api\/messages\/([^/]+)$/, kind: "message" },
  { pattern: /^\/api\/parts\/([^/]+)$/, kind: "part" },
];

function matchEntity(pathname: string): { kind: EntityKind; id: string } | null {
  for (const route of ENTITY_ROUTES) {
    const match = pathname.match(route.pattern);
    if (match) return { kind: route.kind, id: decodeURIComponent(match[1]) };
  }
  return null;
}

export function createHandler(options: AppOptions): (req: Request) => Promise<Response> {
  const { store } = options;
  const exporter = options.exporter ?? createExporter(store);
  const capabilities = effectiveCapabilities(store);
  const library =
    options.library ?? (store.kind === "library" ? (store as unknown as LibraryStore) : undefined);
  const sourceHub =
    options.sourceHub ?? new SourceHub({ primaryStore: store, library });
  const archive =
    options.archive ?? (library ? new ArchiveManager({ store: library }) : undefined);
  const jobs = options.jobs ?? new JobManager(library);
  const moveService =
    options.moveService ??
    (library && archive ? new MoveEvictService({ library, archive }) : undefined);
  const fullMode = Boolean(
    options.fullMode ||
      options.library ||
      options.archive ||
      options.jobs ||
      options.sourceHub ||
      options.moveService ||
      library,
  );
  const exporterCache = new WeakMap<SessionStore, CanonicalExporter>();
  function exporterFor(targetStore: SessionStore): CanonicalExporter {
    if (targetStore === store) return exporter;
    let cached = exporterCache.get(targetStore);
    if (!cached) {
      cached = createExporter(targetStore);
      exporterCache.set(targetStore, cached);
    }
    return cached;
  }
  function readContext(url: URL) {
    const resolved = sourceHub.resolveRequestSource(url);
    const caps = effectiveCapabilities(resolved.store);
    return { ...resolved, capabilities: caps };
  }
  const extensionContext = {
    library,
    archive,
    jobs,
    sourceHub,
    moveService,
    mbsksaccMime: "application/vnd.mbsksacc",
    version: options.version ?? "1.7.0",
  };

  async function handleWrite(_req: Request, _url: URL): Promise<Response> {
    return json(
      {
        error:
          "Live vendor sources are read-only. Use archive Move/Evict to remove selected sessions after verified backup.",
      },
      403,
    );
  }

  return async function handle(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const { pathname } = url;

    if (req.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders });
    }

    try {
      const extended = await handleExtendedRequest(req, url, extensionContext);
      if (extended) return extended;
      if (req.method !== "GET") {
        return await handleWrite(req, url);
      }
      const target = readContext(url);
      const activeStore = target.store;
      const activeCapabilities = target.capabilities;

      const partImageMatch = pathname.match(/^\/api\/parts\/([^/]+)\/image$/);
      if (partImageMatch) {
        const partId = decodeURIComponent(partImageMatch[1]);
        if (!activeCapabilities.images || !activeStore.getPartImage) {
          return notFound("No image in part");
        }
        const image = await activeStore.getPartImage(partId);
        if (!image) return notFound("No image in part");
        return new Response(image.data as unknown as BodyInit, {
          headers: {
            ...corsHeaders,
            "Content-Type": image.mime,
            "Cache-Control": "private, max-age=86400",
            "X-Content-Type-Options": "nosniff",
            "Content-Security-Policy": "default-src 'none'; img-src 'self' data:; sandbox",
            "Cross-Origin-Resource-Policy": "same-origin",
          },
        });
      }

      if (pathname === "/api/projects") {
        const projects = await activeStore.listProjects();
        return json({ projects: projects.map(projectToApi) });
      }

      if (pathname === "/api/config") {
        if (!fullMode) {
          return json({
            write: capabilities.write,
            vendor: store.id,
            label: store.label,
            capabilities,
          });
        }
        const cfgStore = sourceHub.getStore(sourceHub.activeSourceId);
        const cfgCaps = effectiveCapabilities(cfgStore);
        const stats = library ? await library.getStats() : null;
        return json({
          write: cfgCaps.write,
          vendor: cfgStore.id,
          label: cfgStore.label,
          capabilities: cfgCaps,
          version: options.version ?? "1.7.0",
          sourceId: sourceHub.activeSourceId,
          theme: "system",
          sources: sourceHub.list(),
          library: {
            available: Boolean(library),
            dbPath: stats?.dbPath ?? null,
            packs: stats?.packs ?? 0,
            sessions: stats?.sessions ?? 0,
            assets: stats?.assets ?? 0,
          },
        });
      }

      if (pathname === "/api/db") {
        if (!activeStore.getDbInfo)
          return forbidden("Database maintenance is not supported by this vendor.");
        return json(await activeStore.getDbInfo());
      }

      if (pathname === "/api/events") {
        if (!activeCapabilities.events || !activeStore.eventLogInfo) {
          return json({
            available: false,
            events: 0,
            aggregates: 0,
            orphanedAggregates: 0,
            orphanedEvents: 0,
          });
        }
        return json(await activeStore.eventLogInfo());
      }

      if (pathname === "/api/plugins") {
        return json({ plugins: listPlugins() });
      }

      const projectSessionsMatch = pathname.match(/^\/api\/projects\/([^/]+)\/sessions$/);
      if (projectSessionsMatch) {
        const projectId = decodeURIComponent(projectSessionsMatch[1]);
        const { page, limit, offset } = getPagination(url);
        const qRaw = (url.searchParams.get("q") ?? "").trim();
        const scope = normalizeScope(url.searchParams.get("scope"));
        const result = await activeStore.listProjectSessions(projectId, {
          page,
          limit,
          offset,
          q: qRaw,
          scope,
          includeHidden: url.searchParams.get("includeHidden") === "1",
          includeTrashed: url.searchParams.get("includeTrashed") === "1",
          includePurged: url.searchParams.get("includePurged") === "1",
        });
        return json({
          projectId,
          page,
          limit,
          total: result.total,
          sessions: result.sessions.map(sessionToApi),
          q: qRaw,
          scope,
        });
      }

      if (pathname === "/api/sessions/search") {
        const { page, limit, offset } = getPagination(url);
        const qRaw = (url.searchParams.get("q") ?? "").trim();
        const scope = normalizeScope(url.searchParams.get("scope"));
        if (!qRaw) {
          return json({ page, limit, total: 0, sessions: [], q: "", scope });
        }
        if (!activeCapabilities.search) {
          return json({ page, limit, total: 0, sessions: [], q: qRaw, scope });
        }
        const result = await activeStore.searchSessions({
          page,
          limit,
          offset,
          q: qRaw,
          scope,
          includeHidden: url.searchParams.get("includeHidden") === "1",
          includeTrashed: url.searchParams.get("includeTrashed") === "1",
          includePurged: url.searchParams.get("includePurged") === "1",
        });
        return json({
          page,
          limit,
          total: result.total,
          sessions: result.sessions.map(sessionToApi),
          q: qRaw,
          scope,
        });
      }

      const exportMatch = pathname.match(/^\/api\/sessions\/([^/]+)\/export$/);
      if (exportMatch) {
        const sessionId = decodeURIComponent(exportMatch[1]);
        const format = (url.searchParams.get("format") ?? "md").toLowerCase();
        const removeAfterExport = ["1", "true", "yes"].includes(
          (
            url.searchParams.get("deleteFromLibrary") ??
            url.searchParams.get("removeAfterExport") ??
            url.searchParams.get("deleteAfterExport") ??
            ""
          ).toLowerCase(),
        );
        const removableLibrary =
          removeAfterExport && activeStore.kind === "library"
            ? (activeStore as unknown as LibraryStore)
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
        if (format === "mbsksacc" || (presetKey && archive)) {
          if (!archive) return forbidden("Library archive service is not available");
          let rules: CleanupRules | undefined;
          let presetId = presetKey ?? undefined;
          let presetName: string | undefined;
          let presetVersion = 1;
          if (presetKey && library?.listCleanupPresets) {
            const presets = await library.listCleanupPresets();
            const found =
              presets.find((p) => p.id === presetKey) ||
              presets.find((p) => p.name.toLowerCase() === presetKey.toLowerCase());
            if (!found) return notFound("Cleanup preset not found");
            rules = found.rules;
            presetId = found.id;
            presetName = found.name;
            presetVersion = found.version;
          } else if (presetKey) {
            rules = {};
          }
          const profile = url.searchParams.get("profile") === "compact" ? "compact" : "readable";
          const exported = await archive.exportSessions(activeStore, [sessionId], {
            profile,
            rules,
            presetId,
            presetName,
            presetVersion,
            includeSubagents: url.searchParams.get("includeSubagents") !== "false",
          });
          if (format === "mbsksacc") {
            if (removableLibrary) await removableLibrary.deleteSessions!([sessionId]);
            return new Response(exported.bytes as unknown as BodyInit, {
              headers: {
                ...corsHeaders,
                "Content-Type": "application/vnd.mbsksacc",
                "Content-Disposition": `attachment; filename="${exported.filename}"`,
              },
            });
          }
          if (presetKey) return notFound("Cleanup preset export is only available as .mbsksacc");
        }
        const doc = await exporterFor(activeStore).buildDocument(sessionId);
        if (!doc) return notFound("Session not found");
        const slug = slugify(doc.session.title ?? "session");
        const targetExporter = exporterFor(activeStore);
        if (removableLibrary) await removableLibrary.deleteSessions!([sessionId]);
        if (format === "json") {
          return textResponse(targetExporter.renderJson(doc), "application/json", `${slug}.json`);
        }
        if (format === "html") {
          return textResponse(targetExporter.renderHtml(doc), "text/html", `${slug}.html`);
        }
        return textResponse(targetExporter.renderMarkdown(doc), "text/markdown", `${slug}.md`);
      }

      const subagentsMatch = pathname.match(/^\/api\/sessions\/([^/]+)\/subagents$/);
      if (subagentsMatch) {
        const sessionId = decodeURIComponent(subagentsMatch[1]);
        const subagents = activeCapabilities.subagents ? await activeStore.listSubagents(sessionId) : [];
        return json({ sessionId, subagents: subagents.map(sessionToApi) });
      }

      const sessionDetailMatch = pathname.match(/^\/api\/sessions\/([^/]+)$/);
      if (sessionDetailMatch) {
        const sessionId = decodeURIComponent(sessionDetailMatch[1]);
        const session = await activeStore.getSession(sessionId);
        if (!session) return notFound("Session not found");
        const messages = await activeStore.getTranscript(sessionId);
        const subagents = activeCapabilities.subagents ? await activeStore.listSubagents(sessionId) : [];
        const combined = withSubagentRefs(sessionId, messages, subagents);
        const events =
          activeCapabilities.events && activeStore.listEvents
            ? await activeStore.listEvents(sessionId)
            : [];
        return json({
          session: sessionToApi(session),
          messages: combined.map(messageToApi),
          events: events.map((event) => ({
            ...event,
            time_created: event.createdAt,
            createdAt: event.createdAt,
          })),
          subagents: subagents.map(sessionToApi),
        });
      }

      return await serveStatic(pathname);
    } catch (error) {
      if (error instanceof StoreError) {
        return json({ error: error.message }, error.status);
      }
      console.error("Request error:", error);
      return json({ error: "Internal server error" }, 500);
    }
  };
}

export function startServer(options: AppOptions & { port?: number }) {
  const port = options.port ?? (Number(process.env.OCV_PORT) || randomInt(3000, 4500));
  const handler = createHandler(options);
  const server = Bun.serve({
    port,
    fetch(request, bunServer) {
      const pathname = new URL(request.url).pathname;
      if (pathname === "/api/jobs/events" || /^\/api\/jobs\/[^/]+\/events$/.test(pathname)) {
        bunServer.timeout(request, 0);
      }
      return handler(request);
    },
  });
  console.log(
    `OpenCode Viewer (${options.store.label}) running at http://localhost:${server.port}`,
  );
  return { server, port: server.port, url: `http://localhost:${server.port}`, handler };
}
