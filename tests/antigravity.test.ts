import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { AntigravityStore } from "../server/adapters/antigravity";
import { antigravityPayloadCodec } from "../server/adapters/codecs/antigravity";
import { createHandler } from "../server/app";
import { createAgyFixture, makeTempDir, plannerStep, userStep } from "./helpers";

function setup() {
  const root = makeTempDir("ocv-agy-");
  createAgyFixture(root);
  const store = new AntigravityStore({ kind: "directory", path: root });
  return { root, store };
}

describe("Antigravity adapter and protobuf codec", () => {
  test("codec decodes user/planner/tool steps and fails soft on garbage", () => {
    const ts = 1785404570000;
    const user = antigravityPayloadCodec.decode(userStep(ts, "hello codec"));
    expect(user.ok).toBe(true);
    expect(user.kind).toBe("user");
    expect(user.text).toBe("hello codec");
    expect(user.timestamp).toBe(ts);

    const planner = antigravityPayloadCodec.decode(
      plannerStep(ts + 10, {
        text: "answer",
        reasoning: "thought",
        toolCalls: [{ id: "c1", name: "view_file", args: { path: "x" } }],
      }),
    );
    expect(planner.kind).toBe("assistant");
    expect(planner.text).toBe("answer");
    expect(planner.reasoning).toBe("thought");
    expect(planner.toolCalls?.[0].callId).toBe("c1");
    expect((planner.toolCalls?.[0].input as any).path).toBe("x");

    const broken = antigravityPayloadCodec.decode(new Uint8Array([0x08]));
    expect(broken.ok).toBe(false);
    expect(broken.error).toBeTruthy();
  });

  test("lists projects/sessions, searches FTS, decodes transcript and subagents", async () => {
    const { store } = setup();
    const projects = await store.listProjects();
    expect(projects.length).toBe(1);
    expect(projects[0].worktree).toBe("/Users/demo/antigravity-project");

    const sessions = await store.listProjectSessions(projects[0].id, {
      page: 1,
      limit: 50,
      offset: 0,
    });
    expect(sessions.total).toBe(1);
    expect(sessions.sessions[0].id).toBe("agy-main");
    expect(sessions.sessions[0].title).toBe("Agy Main Session");
    expect(sessions.sessions[0].parentId).toBeNull();

    const subagents = await store.listSubagents("agy-main");
    expect(subagents.length).toBe(1);
    expect(subagents[0].id).toBe("agy-child");
    expect(subagents[0].parentId).toBe("agy-main");

    const messages = await store.getTranscript("agy-main");
    expect(messages.length).toBe(4);
    expect(messages[0].role).toBe("user");
    expect((messages[0].parts[0] as any).text).toBe("Analyze the agy needle question");
    const assistant = messages[1];
    expect(assistant.role).toBe("assistant");
    expect(assistant.parts.map((p) => p.type)).toEqual(["reasoning", "tool"]);
    const tool = assistant.parts[1] as Record<string, any>;
    expect(tool.name).toBe("view_file");
    expect(tool.callId).toBe("agy_call_1");
    expect(tool.status).toBe("completed");
    expect(tool.output).toBe("agy tool output content");
    const finalAssistant = messages[2];
    expect((finalAssistant.parts[0] as any).text).toBe("Final agy answer");
    const broken = messages[3];
    expect(broken.kind).toBe("control");
    expect((broken.parts[0] as any).text).toContain("undecodable");

    const search = await store.searchSessions({
      page: 1,
      limit: 20,
      offset: 0,
      q: "ftsneedle",
      scope: "user",
    });
    expect(search.total).toBe(1);
    expect(search.sessions[0].id).toBe("agy-main");
    const assistantSearch = await store.searchSessions({
      page: 1,
      limit: 20,
      offset: 0,
      q: "ftstarget",
      scope: "assistant",
    });
    expect(assistantSearch.total).toBe(1);
    const userMiss = await store.searchSessions({
      page: 1,
      limit: 20,
      offset: 0,
      q: "ftstarget",
      scope: "user",
    });
    expect(userMiss.total).toBe(0);
    const childSearch = await store.searchSessions({
      page: 1,
      limit: 20,
      offset: 0,
      q: "child preview",
      scope: "all",
    });
    expect(childSearch.total).toBe(0);
  });

  test("app route capability gating and canonical export", async () => {
    const { store } = setup();
    const handler = createHandler({ store, write: true });
    const config = (await (
      await handler(new Request("http://localhost/api/config"))
    ).json()) as Record<string, any>;
    expect(config.vendor).toBe("antigravity");
    expect(config.label).toBe("Antigravity CLI");
    expect(config.write).toBe(false);
    expect(config.capabilities.write).toBe(false);
    expect(config.capabilities.search).toBe(true);

    const denied = await handler(
      new Request("http://localhost/api/sessions/agy-main", { method: "DELETE" }),
    );
    expect(denied.status).toBe(403);

    const detail = (await (
      await handler(new Request("http://localhost/api/sessions/agy-main"))
    ).json()) as Record<string, any>;
    expect(detail.messages.some((m: any) => m._type === "subagent" && m.id === "agy-child")).toBe(
      true,
    );
    const assistant = detail.messages.find((m: any) => m.role === "assistant");
    const tool = assistant.parts.find((p: any) => p.type === "tool");
    expect(tool.state.output).toBe("agy tool output content");

    const exportResponse = await handler(
      new Request("http://localhost/api/sessions/agy-main/export?format=json"),
    );
    const doc = (await exportResponse.json()) as Record<string, any>;
    expect(doc.schemaVersion).toBe(1);
    expect(doc.vendor).toBe("antigravity");
    expect(doc.messages.length).toBe(4);
    expect(doc.subagents[0].session.id).toBe("agy-child");

    const md = await (
      await handler(new Request("http://localhost/api/sessions/agy-main/export?format=md"))
    ).text();
    expect(md).toContain("# Agy Main Session");
    expect(md).toContain("Tool: view_file");
    expect(md).toContain("## Subagents");
  });

  test("alpha evict removes the conversation tree, FTS entries, and related artifacts", async () => {
    const { root, store } = setup();
    expect(store.capabilities.evict).toBe(true);
    expect(store.capabilities.evictAlpha).toBe(true);
    const brainDir = join(root, "brain", "agy-main");
    mkdirSync(brainDir, { recursive: true });
    writeFileSync(join(brainDir, "note.txt"), "artifact");
    const annotationsDir = join(root, "annotations");
    mkdirSync(annotationsDir, { recursive: true });
    writeFileSync(join(annotationsDir, "agy-main.pbtxt"), 'title:"Agy Main Session"');

    const result = await store.evictSessions!(["agy-main"], { includeSubagents: true });
    expect(result.evicted).toEqual(["agy-main"]);
    expect(result.failed).toEqual([]);
    expect(await store.getSession("agy-main")).toBeNull();
    expect(await store.getSession("agy-child")).toBeNull();
    expect(existsSync(join(root, "conversations", "agy-main.db"))).toBe(false);
    expect(existsSync(join(root, "conversations", "agy-child.db"))).toBe(false);
    expect(existsSync(brainDir)).toBe(false);
    expect(existsSync(join(annotationsDir, "agy-main.pbtxt"))).toBe(false);
    const search = await store.searchSessions({
      page: 1,
      limit: 20,
      offset: 0,
      q: "ftsneedle",
      scope: "all",
    });
    expect(search.total).toBe(0);
  });
});
