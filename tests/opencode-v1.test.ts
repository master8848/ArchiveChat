import { describe, expect, test } from "bun:test";
import { join } from "node:path";

import { OpenCodeV1Store } from "../server/adapters/opencode-v1";
import { CanonicalExporter } from "../server/core/export";
import { createHandler } from "../server/app";
import { createV1Db, makeTempDir, TINY_PNG_BASE64 } from "./helpers";

function setup(write = false) {
  const dir = makeTempDir();
  const path = join(dir, "v1.db");
  const db = createV1Db(path);
  db.close();
  const store = new OpenCodeV1Store({ kind: "sqlite", path }, write);
  return { path, store };
}

describe("OpenCode v1 adapter", () => {
  test("lists projects, sessions, search, transcript, subagents", async () => {
    const { store } = setup();
    const projects = await store.listProjects();
    expect(projects.length).toBe(2);
    expect(projects[0].id).toBe("proj_1");
    expect(projects[0].raw?.name).toBe("Alpha");

    const sessions = await store.listProjectSessions("proj_1", { page: 1, limit: 50, offset: 0 });
    expect(sessions.total).toBe(2);
    expect(sessions.sessions.map((s) => s.id)).toEqual(["ses_1", "ses_2"]);

    const searched = await store.listProjectSessions("proj_1", {
      page: 1,
      limit: 50,
      offset: 0,
      q: "needle",
      scope: "all",
    });
    expect(searched.total).toBe(2);

    const assistantSearch = await store.searchSessions({
      page: 1,
      limit: 50,
      offset: 0,
      q: "needle",
      scope: "assistant",
    });
    expect(assistantSearch.total).toBe(1);
    expect(assistantSearch.sessions[0].id).toBe("ses_1");
    expect(assistantSearch.sessions[0].projectName).toBe("Alpha");

    const userSearch = await store.searchSessions({
      page: 1,
      limit: 50,
      offset: 0,
      q: "needle",
      scope: "user",
    });
    expect(userSearch.sessions.map((s) => s.id).sort()).toEqual(["ses_1", "ses_2"]);

    const session = await store.getSession("ses_1");
    expect(session?.title).toBe("Alpha topic");
    expect(session?.projectId).toBe("proj_1");

    const messages = await store.getTranscript("ses_1");
    expect(messages.length).toBe(2);
    expect(messages[0].role).toBe("user");
    expect(messages[0].modelId).toBe("gpt-x");
    expect(messages[1].parts.map((p) => p.type)).toEqual(["reasoning", "tool"]);
    const tool = messages[1].parts[1] as Record<string, unknown>;
    expect(tool.name).toBe("shell");
    expect(tool.output).toBe("hi");
    expect(tool.callId).toBe("call_v1");

    const subagents = await store.listSubagents("ses_1");
    expect(subagents.map((s) => s.id)).toEqual(["ses_sub"]);

    const image = await store.getPartImage("prt_file");
    expect(image?.mime).toBe("image/png");
    expect(image?.data.length).toBeGreaterThan(0);
  });

  test("serializes transcript with legacy aliases and subagent refs", async () => {
    const { store } = setup();
    const handler = createHandler({ store, write: false });
    const config = await handler(new Request("http://localhost/api/config"));
    const configBody = (await config.json()) as Record<string, unknown>;
    expect(configBody.vendor).toBe("opencode-v1");
    expect(configBody.write).toBe(false);
    expect((configBody.capabilities as Record<string, unknown>).events).toBe(true);

    const detailResponse = await handler(new Request("http://localhost/api/sessions/ses_1"));
    const detail = (await detailResponse.json()) as Record<string, any>;
    expect(detail.session.title).toBe("Alpha topic");
    expect(detail.session.time_created).toBeGreaterThan(0);
    const subRef = detail.messages.find((m: any) => m._type === "subagent");
    expect(subRef.id).toBe("ses_sub");
    const userMessage = detail.messages.find((m: any) => m.role === "user");
    expect(userMessage.modelID).toBe("gpt-x");
    const filePart = userMessage.parts.find((p: any) => p.type === "file");
    expect(filePart.url).toBe("[base64-image]");
    expect(filePart.hasImage).toBe(true);
    expect(JSON.stringify(detail)).not.toContain(TINY_PNG_BASE64);

    const imageResponse = await handler(new Request("http://localhost/api/parts/prt_file/image"));
    expect(imageResponse.status).toBe(200);
    expect(imageResponse.headers.get("content-type")).toBe("image/png");

    const eventsResponse = await handler(new Request("http://localhost/api/events"));
    const events = (await eventsResponse.json()) as Record<string, unknown>;
    expect(events.available).toBe(true);
    expect(events.orphanedAggregates).toBe(1);
  });

  test("exports unified canonical document in json, markdown, html", async () => {
    const { store } = setup();
    const exporter = new CanonicalExporter(store);
    const doc = await exporter.buildDocument("ses_1");
    expect(doc?.schemaVersion).toBe(1);
    expect(doc?.vendor).toBe("opencode-v1");
    expect(doc?.project?.id).toBe("proj_1");
    expect(doc?.session.id).toBe("ses_1");
    expect(doc?.messages.length).toBe(2);
    expect(doc?.subagents.length).toBe(1);
    expect(doc?.subagents[0].session.id).toBe("ses_sub");
    expect(doc?.attachments.length).toBe(1);
    expect(doc?.attachments[0].dataUri).toContain("data:image/png;base64,");

    const md = exporter.renderMarkdown(doc!);
    expect(md).toContain("# Alpha topic");
    expect(md).toContain("Tool: shell");
    expect(md).toContain("## Subagents");
    expect(md).toContain("Sub task");
    const html = exporter.renderHtml(doc!);
    expect(html).toContain("<!doctype html>");
    expect(html).toContain("Alpha topic");
    const json = exporter.renderJson(doc!);
    expect(JSON.parse(json).schemaVersion).toBe(1);

    const handler = createHandler({ store, write: false });
    const response = await handler(
      new Request("http://localhost/api/sessions/ses_1/export?format=json"),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("application/json");
    const body = (await response.json()) as Record<string, any>;
    expect(body.schemaVersion).toBe(1);
    expect(body.messages.length).toBe(2);
  });

  test("read-only rejects writes; write mode preserves v1 CRUD and maintenance", async () => {
    const readOnly = setup(false);
    const roHandler = createHandler({ store: readOnly.store, write: false });
    const denied = await roHandler(
      new Request("http://localhost/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ worktree: "/tmp/new" }),
      }),
    );
    expect(denied.status).toBe(403);

    const writable = setup(true);
    const handler = createHandler({ store: writable.store, write: true });
    const config = (await (
      await handler(new Request("http://localhost/api/config"))
    ).json()) as Record<string, any>;
    expect(config.write).toBe(true);
    expect(config.capabilities.delete).toBe(true);

    const createdProject = await handler(
      new Request("http://localhost/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ worktree: "/tmp/new", name: "New Project" }),
      }),
    );
    expect(createdProject.status).toBe(201);
    const createdBody = (await createdProject.json()) as Record<string, any>;
    expect(createdBody.id.startsWith("proj_")).toBe(true);

    const createdSession = await handler(
      new Request("http://localhost/api/sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ project_id: createdBody.id, title: "Created Session" }),
      }),
    );
    expect(createdSession.status).toBe(201);
    const sessionBody = (await createdSession.json()) as Record<string, any>;

    const patched = await handler(
      new Request(`http://localhost/api/sessions/${sessionBody.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: "Renamed" }),
      }),
    );
    const patchedBody = (await patched.json()) as Record<string, any>;
    expect(patchedBody.changed).toBe(1);

    const createdMessage = await handler(
      new Request(`http://localhost/api/sessions/${sessionBody.id}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ data: { role: "user" } }),
      }),
    );
    expect(createdMessage.status).toBe(201);
    const messageBody = (await createdMessage.json()) as Record<string, any>;

    const createdPart = await handler(
      new Request(`http://localhost/api/messages/${messageBody.id}/parts`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ session_id: sessionBody.id, data: { type: "text", text: "part" } }),
      }),
    );
    expect(createdPart.status).toBe(201);

    const deleted = await handler(
      new Request(`http://localhost/api/sessions/${sessionBody.id}`, { method: "DELETE" }),
    );
    const deletedBody = (await deleted.json()) as Record<string, any>;
    expect(deletedBody.deleted).toBeGreaterThan(0);
    expect(deletedBody.purged.events).toBe(1);

    const checkpoint = await handler(
      new Request("http://localhost/api/checkpoint", { method: "POST" }),
    );
    expect(checkpoint.status).toBe(200);
    const purged = await handler(
      new Request("http://localhost/api/purge-events", { method: "POST" }),
    );
    const purgedBody = (await purged.json()) as Record<string, any>;
    expect(purgedBody.ok).toBe(true);
    expect(purgedBody.events).toBe(0);
  });
});
