import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { writeFileSync } from "node:fs";

import { createHandler } from "../server/app";
import type { Capabilities, Project, Session, SessionStore } from "../server/core/types";
import { openStore } from "../server/adapters/index";
import { makeTempDir } from "./helpers";

function fakeStore(overrides: Partial<SessionStore> = {}): SessionStore {
  const capabilities: Capabilities = {
    read: true,
    write: false,
    delete: false,
    search: true,
    subagents: false,
    toolCalls: false,
    images: false,
    events: false,
    vacuum: false,
    checkpoint: false,
    live: false,
  };
  const project: Project = {
    id: "fake_proj",
    name: "Fake",
    worktree: "/tmp/fake",
    iconColor: null,
    createdAt: 1,
    updatedAt: 2,
  };
  const session: Session = {
    id: "fake_ses",
    projectId: "fake_proj",
    parentId: null,
    title: "Fake session",
    summary: null,
    directory: "/tmp/fake",
    createdAt: 1,
    updatedAt: 2,
  };
  const base: SessionStore = {
    id: "fake",
    label: "Fake vendor",
    source: { kind: "custom", path: "/tmp/fake" },
    capabilities,
    async listProjects() {
      return [project];
    },
    async getProject(id) {
      return id === project.id ? project : null;
    },
    async listProjectSessions() {
      return { total: 1, sessions: [session] };
    },
    async searchSessions() {
      return { total: 1, sessions: [session] };
    },
    async getSession(id) {
      return id === session.id ? session : null;
    },
    async getTranscript() {
      return [];
    },
    async listSubagents() {
      return [];
    },
  };
  return { ...base, ...overrides };
}

describe("app injection and capability gating", () => {
  test("injects fake store and serves config/projects/detail/export", async () => {
    const handler = createHandler({ store: fakeStore(), write: false });
    const config = (await (
      await handler(new Request("http://localhost/api/config"))
    ).json()) as Record<string, any>;
    expect(config).toEqual({
      write: false,
      vendor: "fake",
      label: "Fake vendor",
      capabilities: {
        read: true,
        write: false,
        delete: false,
        search: true,
        subagents: false,
        toolCalls: false,
        images: false,
        events: false,
        vacuum: false,
        checkpoint: false,
        live: false,
      },
    });

    const projects = (await (
      await handler(new Request("http://localhost/api/projects"))
    ).json()) as Record<string, any>;
    expect(projects.projects[0].id).toBe("fake_proj");
    expect(projects.projects[0].name).toBe("Fake");

    const sessions = (await (
      await handler(new Request("http://localhost/api/projects/fake_proj/sessions?page=1&limit=10"))
    ).json()) as Record<string, any>;
    expect(sessions.total).toBe(1);
    expect(sessions.sessions[0].title).toBe("Fake session");

    const detail = (await (
      await handler(new Request("http://localhost/api/sessions/fake_ses"))
    ).json()) as Record<string, any>;
    expect(detail.session.id).toBe("fake_ses");
    expect(detail.messages).toEqual([]);

    const exportResponse = await handler(
      new Request("http://localhost/api/sessions/fake_ses/export?format=json"),
    );
    const doc = (await exportResponse.json()) as Record<string, any>;
    expect(doc.schemaVersion).toBe(1);
    expect(doc.vendor).toBe("fake");
    expect(doc.session.id).toBe("fake_ses");

    const eventsResponse = await handler(new Request("http://localhost/api/events"));
    expect(((await eventsResponse.json()) as Record<string, any>).available).toBe(false);

    const dbResponse = await handler(new Request("http://localhost/api/db"));
    expect(dbResponse.status).toBe(403);

    const writeResponse = await handler(
      new Request("http://localhost/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ worktree: "/tmp/other" }),
      }),
    );
    expect(writeResponse.status).toBe(403);
  });

  test("gates maintenance routes on capabilities when write mode enabled", async () => {
    const writable = fakeStore({
      capabilities: {
        read: true,
        write: true,
        delete: true,
        search: true,
        subagents: false,
        toolCalls: false,
        images: false,
        events: false,
        vacuum: false,
        checkpoint: false,
        live: false,
      },
      async createProject(fields) {
        return { id: String(fields.id ?? "proj_new") };
      },
    });
    const handler = createHandler({ store: writable, write: true });
    const vacuum = await handler(new Request("http://localhost/api/vacuum", { method: "POST" }));
    expect(vacuum.status).toBe(403);
    const checkpoint = await handler(
      new Request("http://localhost/api/checkpoint", { method: "POST" }),
    );
    expect(checkpoint.status).toBe(403);
    const purge = await handler(
      new Request("http://localhost/api/purge-events", { method: "POST" }),
    );
    expect(purge.status).toBe(403);
    const bulk = await handler(
      new Request("http://localhost/api/bulk-delete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectIds: [], sessionIds: [] }),
      }),
    );
    expect(bulk.status).toBe(403);
  });

  test("loads external adapter from OCV_ADAPTERS_DIR", async () => {
    const dir = makeTempDir("ocv-adapter-");
    const modulePath = join(dir, "custom-adapter.mjs");
    writeFileSync(
      modulePath,
      `export default {
        vendor: "custom-vendor",
        label: "Custom Vendor",
        aliases: ["custom"],
        async open(context) {
          return {
            id: "custom-vendor",
            label: "Custom Vendor",
            source: context.source,
            capabilities: {
              read: true, write: false, delete: false, search: false, subagents: false,
              toolCalls: false, images: false, events: false, vacuum: false, checkpoint: false, live: false
            },
            async listProjects() { return [{ id: "p1", name: "P1", worktree: "/p1", iconColor: null, createdAt: 1, updatedAt: 2 }]; },
            async listProjectSessions() { return { total: 0, sessions: [] }; },
            async searchSessions() { return { total: 0, sessions: [] }; },
            async getSession() { return null; },
            async getTranscript() { return []; },
            async listSubagents() { return []; }
          };
        }
      };`,
    );
    const store = await openStore({
      vendor: "custom",
      source: { kind: "custom", path: "/tmp/custom-source" },
      adaptersDir: dir,
    });
    expect(store.id).toBe("custom-vendor");
    const projects = await store.listProjects();
    expect(projects[0].id).toBe("p1");
    const handler = createHandler({ store, write: false });
    const config = (await (
      await handler(new Request("http://localhost/api/config"))
    ).json()) as Record<string, any>;
    expect(config.vendor).toBe("custom-vendor");
    expect(config.label).toBe("Custom Vendor");
  });
});
