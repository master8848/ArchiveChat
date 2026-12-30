import { describe, expect, test } from "bun:test";

import { CodexSessionStore } from "../server/adapters/codex";
import { createDefaultRegistry } from "../server/adapters/index";
import { createHandler } from "../server/app";
import { createCodexFixture, makeTempDir } from "./helpers";

const SESSION_ID = "0199aaaa-0000-7000-8000-000000000001";

function setup() {
  const root = makeTempDir("ocv-codex-");
  createCodexFixture(root);
  const store = new CodexSessionStore({ kind: "directory", path: root });
  return { root, store };
}

describe("Codex rollout JSONL adapter", () => {
  test("indexes projects/sessions, merges assistant turns, tools, images, usage and compaction", async () => {
    const { store } = setup();
    const projects = await store.listProjects();
    expect(projects.length).toBe(1);
    expect(projects[0].worktree).toBe("/Users/demo/code/codex-demo");
    expect(projects[0].name).toBe("codex-demo");

    const sessions = await store.listProjectSessions(projects[0].id, {
      page: 1,
      limit: 50,
      offset: 0,
    });
    expect(sessions.total).toBe(1);
    const session = sessions.sessions[0];
    expect(session.id).toBe(SESSION_ID);
    expect(session.title).toBe("hello codex needle");
    expect((session.vendorMeta as any).modelProvider).toBe("openai");
    expect((session.vendorMeta as any).originator).toBe("codex-tui");
    expect((session.vendorMeta as any).cliVersion).toBe("0.1.0");
    expect((session.vendorMeta as any).git.branch).toBe("main");

    const messages = await store.getTranscript(SESSION_ID);
    expect(messages.map((message) => message.role)).toEqual(["user", "assistant", "system"]);
    expect(messages[2].kind).toBe("compaction");
    expect((messages[2].parts[0] as any).summary).toBe("codex compaction summary");

    const user = messages[0];
    expect(user.parts.map((part) => part.type)).toEqual(["text", "file"]);
    expect((user.parts[0] as any).text).toBe("hello codex needle");
    const imagePart = user.parts[1] as Record<string, any>;
    expect(imagePart.hasImage).toBe(true);
    expect(imagePart.mime).toBe("image/png");
    expect(imagePart.raw.image_url).toBe("[data-image]");

    const assistant = messages[1];
    expect(assistant.modelId).toBe("gpt-5-codex");
    expect(assistant.providerId).toBe("openai");
    expect(assistant.parts.map((part) => part.type)).toEqual([
      "reasoning",
      "text",
      "tool",
      "tool",
      "text",
    ]);
    expect((assistant.parts[0] as any).text).toBe("codex reasoning");
    expect((assistant.parts[0] as any).raw.encrypted_content).toBe("[encrypted]");
    expect((assistant.parts[1] as any).text).toBe("codex answer text");
    const shellTool = assistant.parts[2] as Record<string, any>;
    expect(shellTool.callId).toBe("call_c1");
    expect(shellTool.name).toBe("shell_command");
    expect(shellTool.input).toEqual({ command: ["bash", "-lc", "ls"] });
    expect(shellTool.output).toBe("tool out codex");
    expect(shellTool.status).toBe("completed");
    expect(shellTool.executed).toBe(true);
    const patchTool = assistant.parts[3] as Record<string, any>;
    expect(patchTool.callId).toBe("call_c2");
    expect(patchTool.name).toBe("apply_patch");
    expect(patchTool.input).toEqual({ raw: "*** Begin Patch\n*** End Patch" });
    expect(patchTool.output).toBe("patch ok");
    expect((assistant.parts[4] as any).text).toBe("final codex answer");
    expect((assistant.tokens as any).input).toBe(10);
    expect((assistant.tokens as any).output).toBe(5);
    expect((assistant.tokens as any).reasoning).toBe(1);
    expect((assistant.tokens as any).cache.read).toBe(2);
    expect((assistant.tokens as any).total).toBe(15);

    const image = await store.getPartImage((imagePart as any).id);
    expect(image?.mime).toBe("image/png");
    expect(image?.data.length).toBeGreaterThan(0);

    const events = await store.listEvents(SESSION_ID);
    expect(events.map((event) => event.kind)).toContain("session_meta");
    expect(events.map((event) => event.kind)).toContain("turn_context");
    expect(events.map((event) => event.kind)).toContain("compacted");
    const metaEvent = events.find((event) => event.kind === "session_meta");
    expect(metaEvent).toBeTruthy();
    expect((metaEvent!.data as any).payload.instructions).toBe("[instructions]");
  });

  test("search, HTTP routes, export, and auto-detection work", async () => {
    const { root, store } = setup();
    const userSearch = await store.searchSessions({
      page: 1,
      limit: 20,
      offset: 0,
      q: "codex needle",
      scope: "user",
    });
    expect(userSearch.total).toBe(1);
    expect(userSearch.sessions[0].id).toBe(SESSION_ID);

    const assistantSearch = await store.searchSessions({
      page: 1,
      limit: 20,
      offset: 0,
      q: "codex answer",
      scope: "assistant",
    });
    expect(assistantSearch.total).toBe(1);
    const userOnlyMiss = await store.searchSessions({
      page: 1,
      limit: 20,
      offset: 0,
      q: "codex answer",
      scope: "user",
    });
    expect(userOnlyMiss.total).toBe(0);

    const handler = createHandler({ store, write: false });
    const config = (await (
      await handler(new Request("http://localhost/api/config"))
    ).json()) as Record<string, any>;
    expect(config.vendor).toBe("codex");
    expect(config.capabilities.write).toBe(false);
    expect(config.capabilities.images).toBe(true);

    const detail = (await (
      await handler(new Request(`http://localhost/api/sessions/${SESSION_ID}`))
    ).json()) as Record<string, any>;
    expect(detail.session.title).toBe("hello codex needle");
    expect(
      detail.messages
        .find((message: any) => message.role === "assistant")
        .parts.some(
          (part: any) => part.tool === "shell_command" && part.state.output === "tool out codex",
        ),
    ).toBe(true);

    const exportResponse = await handler(
      new Request(`http://localhost/api/sessions/${SESSION_ID}/export?format=json`),
    );
    const doc = (await exportResponse.json()) as Record<string, any>;
    expect(doc.schemaVersion).toBe(1);
    expect(doc.vendor).toBe("codex");
    expect(doc.messages.length).toBe(3);
    expect(doc.attachments.length).toBeGreaterThanOrEqual(1);

    const mdResponse = await handler(
      new Request(`http://localhost/api/sessions/${SESSION_ID}/export?format=md`),
    );
    const md = await mdResponse.text();
    expect(md).toContain("# hello codex needle");
    expect(md).toContain("Tool: shell_command");

    const detected = await createDefaultRegistry().detect({ kind: "directory", path: root });
    expect(detected?.vendor).toBe("codex");
  });
});
