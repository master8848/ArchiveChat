import { randomInt } from "node:crypto";

import type { CanonicalExporter } from "./core/export";
import { createExporter } from "./core/export";
import { StoreError } from "./core/registry";
import { messageToApi, projectToApi, sessionToApi, withSubagentRefs } from "./core/serialize";
import type { SessionStore } from "./core/types";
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

export type AppOptions = {
  store: SessionStore;
  write?: boolean;
  exporter?: CanonicalExporter;
};

function effectiveCapabilities(store: SessionStore, write: boolean) {
  const c = store.capabilities;
  const edit = write && c.write;
  return {
    ...c,
    write: edit,
    delete: edit && c.delete,
    vacuum: edit && c.vacuum,
    checkpoint: edit && c.checkpoint,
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
  const writeFlag = options.write === true;
  const exporter = options.exporter ?? createExporter(store);
  const capabilities = effectiveCapabilities(store, writeFlag);

  async function handleWrite(req: Request, url: URL): Promise<Response> {
    const { pathname } = url;
    const method = req.method.toUpperCase();

    if (!writeFlag) {
      return json({ error: "Edit mode disabled. Start with --write (or OCV_WRITE=1)." }, 403);
    }
    if (!store.capabilities.write) {
      return forbidden(`Vendor "${store.id}" is read-only.`);
    }

    if (method === "POST") {
      if (pathname === "/api/vacuum") {
        if (!capabilities.vacuum || !store.vacuum) {
          return forbidden("VACUUM is not supported by this vendor.");
        }
        let body: Record<string, unknown> | null = null;
        try {
          body = (await req.json()) as Record<string, unknown>;
        } catch {
          body = null;
        }
        const mode = typeof body?.mode === "string" ? body.mode : "full";
        const mb = typeof body?.mb === "number" && body.mb > 0 ? body.mb : 200;
        return json(await store.vacuum(mode, mb));
      }

      if (pathname === "/api/checkpoint") {
        if (!capabilities.checkpoint || !store.checkpoint) {
          return forbidden("WAL checkpoint is not supported by this vendor.");
        }
        return json(await store.checkpoint());
      }

      if (pathname === "/api/purge-events") {
        if (!capabilities.events || !store.purgeEvents || !store.getDbInfo) {
          return forbidden("Event log maintenance is not supported by this vendor.");
        }
        const sizeBefore = (await store.getDbInfo()).size;
        const purged = await store.purgeEvents();
        return json({
          ok: true,
          ...purged,
          sizeBefore,
          sizeAfter: (await store.getDbInfo()).size,
          info: await store.getDbInfo(),
        });
      }

      const body = await readJsonBody(req);
      if (!body) return badRequest("Invalid JSON body");

      if (pathname === "/api/bulk-delete") {
        if (!capabilities.delete || !store.bulkDelete) {
          return forbidden("Delete is not supported by this vendor.");
        }
        const projectIds = Array.isArray(body.projectIds)
          ? body.projectIds.filter((value): value is string => typeof value === "string")
          : [];
        const sessionIds = Array.isArray(body.sessionIds)
          ? body.sessionIds.filter((value): value is string => typeof value === "string")
          : [];
        const result = await store.bulkDelete(projectIds, sessionIds);
        return json({ ok: true, ...result });
      }

      if (pathname === "/api/projects") {
        if (!capabilities.write || !store.createProject) {
          return forbidden("Project creation is not supported by this vendor.");
        }
        const result = await store.createProject(body);
        return json({ ok: true, id: result.id }, 201);
      }

      if (pathname === "/api/sessions") {
        if (!capabilities.write || !store.createSession) {
          return forbidden("Session creation is not supported by this vendor.");
        }
        const result = await store.createSession(body);
        return json({ ok: true, id: result.id }, 201);
      }

      const messagesMatch = pathname.match(/^\/api\/sessions\/([^/]+)\/messages$/);
      if (messagesMatch) {
        if (!capabilities.write || !store.createMessage) {
          return forbidden("Message creation is not supported by this vendor.");
        }
        const sessionId = decodeURIComponent(messagesMatch[1]);
        const result = await store.createMessage(sessionId, body);
        return json({ ok: true, id: result.id }, 201);
      }

      const partsMatch = pathname.match(/^\/api\/messages\/([^/]+)\/parts$/);
      if (partsMatch) {
        if (!capabilities.write || !store.createPart) {
          return forbidden("Part creation is not supported by this vendor.");
        }
        const messageId = decodeURIComponent(partsMatch[1]);
        const result = await store.createPart(messageId, body);
        return json({ ok: true, id: result.id }, 201);
      }

      return notFound();
    }

    if (method === "PATCH" || method === "PUT") {
      const body = await readJsonBody(req);
      if (!body) return badRequest("Invalid JSON body");
      const target = matchEntity(pathname);
      if (!target) return notFound();
      let changed = 0;
      if (target.kind === "project") {
        if (!capabilities.write || !store.updateProject)
          return forbidden("Update is not supported.");
        changed = await store.updateProject(target.id, body);
      } else if (target.kind === "session") {
        if (!capabilities.write || !store.updateSession)
          return forbidden("Update is not supported.");
        changed = await store.updateSession(target.id, body);
      } else if (target.kind === "message") {
        if (!capabilities.write || !store.updateMessage)
          return forbidden("Update is not supported.");
        changed = await store.updateMessage(target.id, body);
      } else {
        if (!capabilities.write || !store.updatePart) return forbidden("Update is not supported.");
        changed = await store.updatePart(target.id, body);
      }
      return json({ ok: true, id: target.id, changed });
    }

    if (method === "DELETE") {
      const target = matchEntity(pathname);
      if (!target) return notFound();
      if (!capabilities.delete) return forbidden("Delete is not supported by this vendor.");
      let result: { deleted: number; purged: { aggregates: number; events: number } };
      if (target.kind === "project") {
        if (!store.deleteProject) return forbidden("Delete is not supported.");
        result = await store.deleteProject(target.id);
      } else if (target.kind === "session") {
        if (!store.deleteSession) return forbidden("Delete is not supported.");
        result = await store.deleteSession(target.id);
      } else if (target.kind === "message") {
        if (!store.deleteMessage) return forbidden("Delete is not supported.");
        result = await store.deleteMessage(target.id);
      } else {
        if (!store.deletePart) return forbidden("Delete is not supported.");
        result = await store.deletePart(target.id);
      }
      return json({ ok: true, id: target.id, deleted: result.deleted, purged: result.purged });
    }

    return json({ error: "Method not allowed" }, 405);
  }

  return async function handle(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const { pathname } = url;

    if (req.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders });
    }

    try {
      if (req.method !== "GET") {
        return await handleWrite(req, url);
      }

      const partImageMatch = pathname.match(/^\/api\/parts\/([^/]+)\/image$/);
      if (partImageMatch) {
        const partId = decodeURIComponent(partImageMatch[1]);
        if (!capabilities.images || !store.getPartImage) {
          return notFound("No image in part");
        }
        const image = await store.getPartImage(partId);
        if (!image) return notFound("No image in part");
        return new Response(image.data as unknown as BodyInit, {
          headers: {
            ...corsHeaders,
            "Content-Type": image.mime,
            "Cache-Control": "public, max-age=86400",
          },
        });
      }

      if (pathname === "/api/projects") {
        const projects = await store.listProjects();
        return json({ projects: projects.map(projectToApi) });
      }

      if (pathname === "/api/config") {
        return json({
          write: capabilities.write,
          vendor: store.id,
          label: store.label,
          capabilities,
        });
      }

      if (pathname === "/api/db") {
        if (!store.getDbInfo)
          return forbidden("Database maintenance is not supported by this vendor.");
        return json(await store.getDbInfo());
      }

      if (pathname === "/api/events") {
        if (!capabilities.events || !store.eventLogInfo) {
          return json({
            available: false,
            events: 0,
            aggregates: 0,
            orphanedAggregates: 0,
            orphanedEvents: 0,
          });
        }
        return json(await store.eventLogInfo());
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
        const result = await store.listProjectSessions(projectId, {
          page,
          limit,
          offset,
          q: qRaw,
          scope,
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
        if (!capabilities.search) {
          return json({ page, limit, total: 0, sessions: [], q: qRaw, scope });
        }
        const result = await store.searchSessions({ page, limit, offset, q: qRaw, scope });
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
        const doc = await exporter.buildDocument(sessionId);
        if (!doc) return notFound("Session not found");
        const format = (url.searchParams.get("format") ?? "md").toLowerCase();
        const slug = slugify(doc.session.title ?? "session");
        if (format === "json") {
          return textResponse(exporter.renderJson(doc), "application/json", `${slug}.json`);
        }
        if (format === "html") {
          return textResponse(exporter.renderHtml(doc), "text/html", `${slug}.html`);
        }
        return textResponse(exporter.renderMarkdown(doc), "text/markdown", `${slug}.md`);
      }

      const subagentsMatch = pathname.match(/^\/api\/sessions\/([^/]+)\/subagents$/);
      if (subagentsMatch) {
        const sessionId = decodeURIComponent(subagentsMatch[1]);
        const subagents = capabilities.subagents ? await store.listSubagents(sessionId) : [];
        return json({ sessionId, subagents: subagents.map(sessionToApi) });
      }

      const sessionDetailMatch = pathname.match(/^\/api\/sessions\/([^/]+)$/);
      if (sessionDetailMatch) {
        const sessionId = decodeURIComponent(sessionDetailMatch[1]);
        const session = await store.getSession(sessionId);
        if (!session) return notFound("Session not found");
        const messages = await store.getTranscript(sessionId);
        const subagents = capabilities.subagents ? await store.listSubagents(sessionId) : [];
        const combined = withSubagentRefs(sessionId, messages, subagents);
        return json({
          session: sessionToApi(session),
          messages: combined.map(messageToApi),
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
    fetch: handler,
  });
  if (options.write && options.store.capabilities.write) {
    console.warn(
      `Write mode ENABLED for ${options.store.label}: create/update/delete operations are available.`,
    );
  }
  console.log(
    `OpenCode Viewer (${options.store.label}) running at http://localhost:${server.port}`,
  );
  return { server, port: server.port, url: `http://localhost:${server.port}`, handler };
}
