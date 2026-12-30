import { describe, expect, test } from "bun:test";

import { ClaudeCodeSessionStore } from "../server/adapters/claude-code";
import { createDefaultRegistry } from "../server/adapters/index";
import { createHandler } from "../server/app";
import { createClaudeFixture, makeTempDir } from "./helpers";

function setup() {
  const root = makeTempDir("ocv-claude-");
  createClaudeFixture(root);
  const store = new ClaudeCodeSessionStore({ kind: "directory", path: root });
  return { root, store };
}

describe("Claude Code JSONL adapter", () => {
  test("indexes projects/sessions, merges assistant chunks, tools, images, sidechains and branches", async () => {
    const { store } = setup();
    const projects = await store.listProjects();
    expect(projects.length).toBe(1);
    expect(projects[0].worktree).toBe("/Users/demo/code/claude-demo");
    expect(projects[0].name).toBe("claude-demo");

    const sessions = await store.listProjectSessions(projects[0].id, {
      page: 1,
      limit: 50,
      offset: 0,
    });
    expect(sessions.total).toBe(1);
    const session = sessions.sessions[0];
    expect(session.id).toBe("sess-claude-1");
    expect(session.title).toBe("Claude Demo Session");
    expect(session.parentId).toBeNull();
    expect((session.vendorMeta as any).version).toBe("1.0.0");
    expect((session.vendorMeta as any).gitBranch).toBe("main");

    const messages = await store.getTranscript("sess-claude-1");
    expect(messages.map((message) => message.role)).toEqual([
      "user",
      "assistant",
      "assistant",
      "system",
    ]);
    expect(messages[3].kind).toBe("compaction");
    expect((messages[3].parts[0] as any).summary).toBe("Conversation compacted");

    const user = messages[0];
    expect(user.parts.map((part) => part.type)).toEqual(["text", "file"]);
    const imagePart = user.parts[1] as Record<string, any>;
    expect(imagePart.hasImage).toBe(true);
    expect(imagePart.mime).toBe("image/png");

    const assistant = messages[1];
    expect(assistant.modelId).toBe("claude-sonnet-4-20250514");
    expect(assistant.providerId).toBe("anthropic");
    expect(assistant.cost).toBe(0.05);
    expect((assistant.tokens as any).input).toBe(10);
    expect((assistant.tokens as any).output).toBe(8);
    expect((assistant.tokens as any).cache.read).toBe(2);
    expect((assistant.tokens as any).cache.write).toBe(3);
    expect(assistant.parts.map((part) => part.type)).toEqual(["reasoning", "text", "tool", "tool"]);
    expect((assistant.parts[0] as any).text).toBe("claude reasoning");
    expect((assistant.parts[0] as any).raw.signature).toBe("[signature]");
    expect((assistant.parts[1] as any).text).toBe("claude answer text");
    const toolOk = assistant.parts[2] as Record<string, any>;
    expect(toolOk.callId).toBe("toolu_1");
    expect(toolOk.name).toBe("Bash");
    expect(toolOk.input).toEqual({ command: "ls" });
    expect(toolOk.output).toBe("tool out claude");
    expect(toolOk.status).toBe("completed");
    expect(toolOk.executed).toBe(true);
    const toolError = assistant.parts[3] as Record<string, any>;
    expect(toolError.callId).toBe("toolu_2");
    expect(toolError.name).toBe("Read");
    expect(toolError.output).toBe("error claude");
    expect(toolError.status).toBe("error");
    expect(toolError.error).toBe("error claude");

    expect((messages[2].parts[0] as any).text).toBe("final claude answer");

    const detail = await store.getSession("sess-claude-1");
    expect(detail?.branches?.length).toBe(1);
    const branch = detail!.branches![0];
    expect(branch.messages.map((message) => message.role)).toEqual(["user", "assistant"]);
    expect((branch.messages[0].parts[0] as any).text).toBe("branch claude question");
    expect((branch.messages[1].parts[0] as any).text).toBe("branch claude answer");

    const image = await store.getPartImage((imagePart as any).id);
    expect(image?.mime).toBe("image/png");
    expect(image?.data.length).toBeGreaterThan(0);

    const events = await store.listEvents("sess-claude-1");
    expect(events.some((event) => event.kind === "summary")).toBe(true);
    expect(events.some((event) => event.kind === "system:compact_boundary")).toBe(true);

    const subagents = await store.listSubagents("sess-claude-1");
    expect(subagents.length).toBe(2);
    const fileSub = subagents.find((item) => item.id === "sess-claude-1:agent:subagent1");
    expect(fileSub).toBeTruthy();
    expect(fileSub?.parentId).toBe("sess-claude-1");
    expect(fileSub?.projectId).toBe(projects[0].id);
    expect(fileSub?.title).toBe("Explore: Do nested claude work");
    expect((fileSub!.vendorMeta as any).agentType).toBe("Explore");
    const subMessages = await store.getTranscript("sess-claude-1:agent:subagent1");
    expect(subMessages.map((message) => message.role)).toEqual(["user", "assistant"]);
    expect((subMessages[1].parts[0] as any).text).toBe("nested claude answer");

    const embedded = subagents.find((item) => item.id === "sess-claude-1:sidechain:embedded1");
    expect(embedded).toBeTruthy();
    expect(embedded?.title).toBe("embedded claude task");
    const embeddedMessages = await store.getTranscript("sess-claude-1:sidechain:embedded1");
    expect(embeddedMessages.map((message) => message.role)).toEqual(["user", "assistant"]);
    expect((embeddedMessages[1].parts[0] as any).text).toBe("embedded claude answer");

    const full = await store.getFullTranscript("sess-claude-1");
    expect(full?.subagents.length).toBe(2);
  });

  test("search, HTTP routes, export, and auto-detection work", async () => {
    const { root, store } = setup();
    const userSearch = await store.searchSessions({
      page: 1,
      limit: 20,
      offset: 0,
      q: "claude needle",
      scope: "user",
    });
    expect(userSearch.total).toBe(1);
    expect(userSearch.sessions[0].id).toBe("sess-claude-1");

    const assistantSearch = await store.searchSessions({
      page: 1,
      limit: 20,
      offset: 0,
      q: "claude answer",
      scope: "assistant",
    });
    expect(assistantSearch.total).toBe(1);
    const userOnlyMiss = await store.searchSessions({
      page: 1,
      limit: 20,
      offset: 0,
      q: "claude answer",
      scope: "user",
    });
    expect(userOnlyMiss.total).toBe(0);

    const handler = createHandler({ store, write: false });
    const config = (await (
      await handler(new Request("http://localhost/api/config"))
    ).json()) as Record<string, any>;
    expect(config.vendor).toBe("claude-code");
    expect(config.capabilities.write).toBe(false);
    expect(config.capabilities.images).toBe(true);

    const detail = (await (
      await handler(new Request("http://localhost/api/sessions/sess-claude-1"))
    ).json()) as Record<string, any>;
    expect(detail.session.title).toBe("Claude Demo Session");
    expect(detail.messages.some((message: any) => message._type === "subagent")).toBe(true);
    expect(
      detail.messages
        .find((message: any) => message.role === "assistant")
        .parts.some((part: any) => part.tool === "Bash" && part.state.output === "tool out claude"),
    ).toBe(true);

    const exportResponse = await handler(
      new Request("http://localhost/api/sessions/sess-claude-1/export?format=json"),
    );
    const doc = (await exportResponse.json()) as Record<string, any>;
    expect(doc.schemaVersion).toBe(1);
    expect(doc.vendor).toBe("claude-code");
    expect(doc.messages.length).toBe(4);
    expect(doc.subagents.length).toBe(2);
    expect(doc.branches.length).toBe(1);
    expect(doc.attachments.length).toBeGreaterThanOrEqual(1);

    const mdResponse = await handler(
      new Request("http://localhost/api/sessions/sess-claude-1/export?format=md"),
    );
    const md = await mdResponse.text();
    expect(md).toContain("# Claude Demo Session");
    expect(md).toContain("Tool: Bash");
    expect(md).toContain("## Subagents");

    const detected = await createDefaultRegistry().detect({ kind: "directory", path: root });
    expect(detected?.vendor).toBe("claude-code");
  });
});
