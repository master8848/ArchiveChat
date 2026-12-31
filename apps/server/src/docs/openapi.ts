import { Elysia, t } from "elysia";
import { openapi } from "@elysia/openapi";

type HttpMethod = "get" | "post" | "patch" | "put" | "delete";

type DocRoute = {
  method: HttpMethod;
  path: string;
  summary: string;
  tag: string;
  description?: string;
};

const ROUTES: DocRoute[] = [
  { method: "get", path: "/api/health", summary: "Health check", tag: "System" },
  { method: "get", path: "/api/config", summary: "Configuration, active source, and capabilities", tag: "System" },
  { method: "get", path: "/api/preferences", summary: "Get persisted UI preferences", tag: "Preferences" },
  { method: "post", path: "/api/preferences", summary: "Update persisted UI preferences", tag: "Preferences" },
  { method: "patch", path: "/api/preferences", summary: "Update persisted UI preferences", tag: "Preferences" },
  { method: "put", path: "/api/preferences", summary: "Update persisted UI preferences", tag: "Preferences" },

  { method: "get", path: "/api/sources", summary: "List registered vendor and archive sources", tag: "Sources" },
  { method: "post", path: "/api/sources/reveal", summary: "Reveal a source folder in the OS file manager", tag: "Sources" },

  { method: "get", path: "/api/projects", summary: "List projects", tag: "Projects" },
  { method: "get", path: "/api/projects/:id/sessions", summary: "List/search sessions in a project", tag: "Projects" },

  { method: "get", path: "/api/sessions/search", summary: "Search sessions", tag: "Sessions" },
  { method: "get", path: "/api/sessions/:id", summary: "Get session detail with messages", tag: "Sessions" },
  { method: "get", path: "/api/sessions/:id/subagents", summary: "List subagent sessions", tag: "Sessions" },
  { method: "get", path: "/api/sessions/:id/export", summary: "Export a session (md, json, html, mbsksacc)", tag: "Sessions" },
  { method: "get", path: "/api/parts/:id/image", summary: "Fetch image bytes for a part", tag: "Sessions" },

  { method: "get", path: "/api/sessions/:id/metadata", summary: "Get Library metadata for a session", tag: "Metadata" },
  { method: "post", path: "/api/sessions/:id/metadata", summary: "Update Library metadata flags", tag: "Metadata" },
  { method: "patch", path: "/api/sessions/:id/metadata", summary: "Update Library metadata flags", tag: "Metadata" },
  { method: "put", path: "/api/sessions/:id/metadata", summary: "Update Library metadata flags", tag: "Metadata" },
  { method: "get", path: "/api/sessions/:id/tags", summary: "Get session tags", tag: "Metadata" },
  { method: "post", path: "/api/sessions/:id/tags", summary: "Set session tags", tag: "Metadata" },
  { method: "put", path: "/api/sessions/:id/tags", summary: "Set session tags", tag: "Metadata" },
  { method: "patch", path: "/api/sessions/:id/tags", summary: "Set session tags", tag: "Metadata" },
  { method: "post", path: "/api/sessions/:id/trash", summary: "Move session to Library trash", tag: "Metadata" },
  { method: "post", path: "/api/sessions/:id/restore", summary: "Restore a trashed or hidden session", tag: "Metadata" },
  { method: "post", path: "/api/sessions/:id/purge", summary: "Purge a Library session", tag: "Metadata" },

  { method: "post", path: "/api/archives/preview", summary: "Preview an archive file or path", tag: "Library" },
  { method: "post", path: "/api/archives/import", summary: "Import an archive into the Library", tag: "Library" },
  { method: "get", path: "/api/archives/:id", summary: "Get a Library pack", tag: "Library" },
  { method: "get", path: "/api/assets/:sha256", summary: "Fetch content-addressed asset bytes", tag: "Library" },
  { method: "get", path: "/api/library/stats", summary: "Library counts and storage stats", tag: "Library" },
  { method: "get", path: "/api/library/analytics", summary: "Pre-clean usage analytics with vendor breakdown and provider groups", tag: "Library" },
  { method: "post", path: "/api/library/analytics/providers/merge", summary: "Combine model provider labels into one analytics group", tag: "Library" },
  { method: "post", path: "/api/library/analytics/providers/unmerge", summary: "Split provider labels out of analytics groups", tag: "Library" },
  { method: "get", path: "/api/library/archive", summary: "List archive marks and the hidden archive list", tag: "Library" },
  { method: "post", path: "/api/library/archive", summary: "Archive or restore a provider, folder or project", tag: "Library" },
  { method: "post", path: "/api/library/search", summary: "Search the Library", tag: "Library" },
  { method: "post", path: "/api/library/prune", summary: "Queue a background job to prune parts across Library sessions", tag: "Library" },
  { method: "post", path: "/api/library/sessions/:id/messages/:messageId/prune", summary: "Queue pruning parts in one message", tag: "Library" },
  { method: "delete", path: "/api/library/sessions/:id/messages/:messageId", summary: "Queue deleting one message from the Library", tag: "Library" },
  { method: "patch", path: "/api/library/sessions/:id", summary: "Rename or move a Library session", tag: "Library" },
  { method: "put", path: "/api/library/sessions/:id", summary: "Rename or move a Library session", tag: "Library" },
  { method: "delete", path: "/api/library/sessions/:id", summary: "Queue deleting a Library session (idempotent)", tag: "Library" },
  { method: "post", path: "/api/library/delete", summary: "Queue deleting sessions by provider, list, or ids", tag: "Library" },
  { method: "post", path: "/api/library/providers/:provider", summary: "Queue deleting all Library chats from a provider", tag: "Library" },
  { method: "delete", path: "/api/library/providers/:provider", summary: "Queue deleting all Library chats from a provider", tag: "Library" },
  { method: "post", path: "/api/library/providers/delete", summary: "Queue deleting Library chats for one or more providers", tag: "Library" },
  { method: "post", path: "/api/library/projects", summary: "Create a Library project", tag: "Library" },
  { method: "patch", path: "/api/library/projects/:id", summary: "Rename a Library project", tag: "Library" },
  { method: "put", path: "/api/library/projects/:id", summary: "Rename a Library project", tag: "Library" },
  { method: "delete", path: "/api/library/projects/:id", summary: "Delete or move a Library project", tag: "Library" },

  { method: "post", path: "/api/import/vendor/preview", summary: "Preview a copy-only vendor import", tag: "Imports" },
  { method: "post", path: "/api/import/vendor", summary: "Run a copy-only vendor import", tag: "Imports" },

  { method: "get", path: "/api/jobs", summary: "List background jobs", tag: "Jobs" },
  { method: "post", path: "/api/jobs", summary: "Create a background job", tag: "Jobs" },
  { method: "get", path: "/api/jobs/events", summary: "SSE stream of all job events", tag: "Jobs" },
  { method: "get", path: "/api/jobs/:id/events", summary: "SSE stream of job events", tag: "Jobs" },
  { method: "get", path: "/api/jobs/:id/download", summary: "Download a completed export job artifact", tag: "Jobs" },
  { method: "post", path: "/api/jobs/:id/retry", summary: "Retry a failed or canceled job", tag: "Jobs" },
  { method: "post", path: "/api/jobs/:id/settle", summary: "Settle an unsettled failed or stalled job", tag: "Jobs" },
  { method: "get", path: "/api/jobs/:id", summary: "Get a background job", tag: "Jobs" },
  { method: "delete", path: "/api/jobs/:id", summary: "Cancel a background job", tag: "Jobs" },
  { method: "post", path: "/api/jobs/:id", summary: "Cancel a background job", tag: "Jobs" },

  { method: "post", path: "/api/export", summary: "Export sessions or projects", tag: "Export" },

  { method: "get", path: "/api/tags", summary: "List tags", tag: "Tags" },
  { method: "post", path: "/api/tags", summary: "Create a tag", tag: "Tags" },
  { method: "patch", path: "/api/tags/:id", summary: "Update a tag", tag: "Tags" },
  { method: "put", path: "/api/tags/:id", summary: "Update a tag", tag: "Tags" },
  { method: "delete", path: "/api/tags/:id", summary: "Delete a tag", tag: "Tags" },

  { method: "get", path: "/api/lists", summary: "List saved lists", tag: "Lists" },
  { method: "post", path: "/api/lists", summary: "Create a saved list", tag: "Lists" },
  { method: "get", path: "/api/lists/:id", summary: "Get a saved list, including the hidden archive list", tag: "Lists" },
  { method: "post", path: "/api/lists/:id/items", summary: "Add an item to a saved list", tag: "Lists" },
  { method: "delete", path: "/api/lists/:id/items/:itemId", summary: "Remove an item from a saved list", tag: "Lists" },
  { method: "patch", path: "/api/lists/:id", summary: "Update a saved list", tag: "Lists" },
  { method: "put", path: "/api/lists/:id", summary: "Update a saved list", tag: "Lists" },
  { method: "delete", path: "/api/lists/:id", summary: "Delete a saved list", tag: "Lists" },
  { method: "get", path: "/api/smart-lists", summary: "List smart lists", tag: "Lists" },
  { method: "post", path: "/api/smart-lists", summary: "Create a smart list", tag: "Lists" },
  { method: "post", path: "/api/smart-lists/:id/run", summary: "Run a smart list query", tag: "Lists" },
  { method: "patch", path: "/api/smart-lists/:id", summary: "Update a smart list", tag: "Lists" },
  { method: "put", path: "/api/smart-lists/:id", summary: "Update a smart list", tag: "Lists" },
  { method: "delete", path: "/api/smart-lists/:id", summary: "Delete a smart list", tag: "Lists" },
];

function pathParams(path: string) {
  const names = Array.from(path.matchAll(/:([^/]+)/g)).map((match) => match[1]);
  if (names.length === 0) return undefined;
  return t.Object(Object.fromEntries(names.map((name) => [name, t.String()])));
}

function placeholder() {
  return new Response(JSON.stringify({ ok: true, documentationOnly: true }), {
    headers: { "Content-Type": "application/json" },
  });
}

const docs = new Elysia().use(
  openapi({
    path: "/openapi",
    specPath: "/openapi/json",
    provider: "scalar",
    documentation: {
      info: {
        title: "Archive Chat API",
        version: "1.7.0",
        description:
          "Every HTTP endpoint exposed by the Session Viewer server, including reads, vendor copy imports, archive export/import, Library management, lists, tags, and jobs.",
      },
    },
  }),
);

for (const route of ROUTES) {
  const params = pathParams(route.path);
  const hook = {
    ...(params ? { params } : {}),
    detail: {
      summary: route.summary,
      ...(route.description ? { description: route.description } : {}),
      tags: [route.tag],
    },
  };
  if (route.method === "get") docs.get(route.path, hook, placeholder);
  else if (route.method === "post") docs.post(route.path, hook, placeholder);
  else if (route.method === "patch") docs.patch(route.path, hook, placeholder);
  else if (route.method === "put") docs.put(route.path, hook, placeholder);
  else docs.delete(route.path, hook, placeholder);
}

export const openApiHandler = (request: Request): Promise<Response> => docs.handle(request);
