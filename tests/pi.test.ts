import { describe, expect, test } from "bun:test";

import { PiSessionStore } from "../server/adapters/pi";
import { createHandler } from "../server/app";
import { createPiFixture, makeTempDir } from "./helpers";

function setup() {
  const root = makeTempDir("ocv-pi-");
  createPiFixture(root);
  const store = new PiSessionStore({ kind: "jsonl-dir", path: root });
  return { root, store };
}

describe("Pi JSONL adapter", () => {
  test("indexes projects/sessions, parses tree, merges tool results, subagents and branches", async () => {
    const { store } = setup();
    const projects = await store.listProjects();
    expect(projects.length).toBe(1);
    expect(projects[0].worktree).toBe("/Users/demo/code/pi-demo");
    expect(projects[0].name).toBe("pi-demo");

    const sessions = await store.listProjectSessions(projects[0].id, {
      page: 1,
      limit: 50,
      offset: 0,
    });
    expect(sessions.total).toBe(1);
    const session = sessions.sessions[0];
    expect(session.id).toBe("sess-pi-1");
    expect(session.title).toBe("Pi Demo Session");
    expect(session.parentId).toBeNull();

    const messages = await store.getTranscript("sess-pi-1");
    expect(messages.length).toBe(4);
    expect(messages[0].role).toBe("user");
    expect(messages[0].parts.map((p) => p.type)).toEqual(["text", "file"]);
    const imagePart = messages[0].parts[1];
    expect((imagePart as any).hasImage).toBe(true);
    expect((imagePart as any).filename).toBe("image-1");

    const assistant = messages[1];
    expect(assistant.role).toBe("assistant");
    expect(assistant.modelId).toBe("pi-model");
    expect(assistant.providerId).toBe("prov");
    expect(assistant.cost).toBe(0.04);
    expect(assistant.parts.map((p) => p.type)).toEqual(["reasoning", "text", "tool"]);
    const tool = assistant.parts[2] as Record<string, any>;
    expect(tool.name).toBe("bash");
    expect(tool.callId).toBe("call_1");
    expect(tool.output).toBe("tool out one");
    expect(tool.status).toBe("completed");
    expect(tool.executed).toBe(true);

    const last = messages[messages.length - 1];
    expect(last.kind).toBe("compaction");
    expect((last.parts[0] as any).summary).toBe("pi compaction summary");

    const detail = await store.getSession("sess-pi-1");
    expect(detail?.branches?.length).toBe(1);
    expect(detail?.branches?.[0].messages.map((m) => m.role)).toEqual(["user", "assistant"]);
    expect((detail?.branches?.[0].messages[1].parts[0] as any).text).toBe("branch answer");

    const subagents = await store.listSubagents("sess-pi-1");
    expect(subagents.length).toBe(1);
    expect(subagents[0].id).toBe("sess-pi-sub");
    expect(subagents[0].parentId).toBe("sess-pi-1");
    expect((subagents[0].vendorMeta as any)?.agent).toBe("delegate");
    expect((subagents[0].vendorMeta as any)?.task).toBe("Do nested work");
    expect(subagents[0].title).toContain("delegate:");

    const subMessages = await store.getTranscript("sess-pi-sub");
    expect(subMessages.map((m) => m.role)).toEqual(["user", "assistant"]);
    expect((subMessages[1].parts[0] as any).text).toBe("nested subagent answer");

    const image = await store.getPartImage((imagePart as any).id);
    expect(image?.mime).toBe("image/png");
    expect(image?.data.length).toBeGreaterThan(0);
  });

  test("search respects scope and app routes export unified doc", async () => {
    const { store } = setup();
    const userSearch = await store.searchSessions({
      page: 1,
      limit: 20,
      offset: 0,
      q: "needle",
      scope: "user",
    });
    expect(userSearch.total).toBe(1);
    expect(userSearch.sessions[0].id).toBe("sess-pi-1");

    const assistantSearch = await store.searchSessions({
      page: 1,
      limit: 20,
      offset: 0,
      q: "pi answer",
      scope: "assistant",
    });
    expect(assistantSearch.total).toBe(1);
    const userOnlyMiss = await store.searchSessions({
      page: 1,
      limit: 20,
      offset: 0,
      q: "pi answer",
      scope: "user",
    });
    expect(userOnlyMiss.total).toBe(0);

    const handler = createHandler({ store, write: false });
    const config = (await (
      await handler(new Request("http://localhost/api/config"))
    ).json()) as Record<string, any>;
    expect(config.vendor).toBe("pi");
    expect(config.capabilities.write).toBe(false);
    expect(config.capabilities.images).toBe(true);

    const detail = (await (
      await handler(new Request("http://localhost/api/sessions/sess-pi-1"))
    ).json()) as Record<string, any>;
    expect(detail.session.title).toBe("Pi Demo Session");
    const subRef = detail.messages.find((m: any) => m._type === "subagent");
    expect(subRef.id).toBe("sess-pi-sub");
    expect(
      detail.messages
        .find((m: any) => m.role === "assistant")
        .parts.some((p: any) => p.tool === "bash" && p.state.output === "tool out one"),
    ).toBe(true);

    const exportResponse = await handler(
      new Request("http://localhost/api/sessions/sess-pi-1/export?format=json"),
    );
    const doc = (await exportResponse.json()) as Record<string, any>;
    expect(doc.schemaVersion).toBe(1);
    expect(doc.vendor).toBe("pi");
    expect(doc.messages.length).toBe(4);
    expect(doc.subagents[0].session.id).toBe("sess-pi-sub");
    expect(doc.branches.length).toBe(1);
    expect(doc.attachments.length).toBeGreaterThanOrEqual(1);

    const mdResponse = await handler(
      new Request("http://localhost/api/sessions/sess-pi-1/export?format=md"),
    );
    const md = await mdResponse.text();
    expect(md).toContain("# Pi Demo Session");
    expect(md).toContain("Tool: bash");
    expect(md).toContain("## Subagents");
  });
});
