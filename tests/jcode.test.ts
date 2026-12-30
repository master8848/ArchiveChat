import { describe, expect, test } from "bun:test";
import { join } from "node:path";

import { JcodeSessionStore } from "../server/adapters/jcode";
import { createHandler } from "../server/app";
import { DrizzleLibraryStore } from "../server/library/store";
import { StreamImportService } from "../server/library/stream-import";
import { createJcodeFixture, makeTempDir } from "./helpers";

const ROOT_ID = "session_jcode_root_1";
const CHILD_ID = "session_jcode_child_1";

function setup() {
  const root = makeTempDir("ocv-jcode-");
  createJcodeFixture(root);
  const store = new JcodeSessionStore({ kind: "directory", path: root });
  return { root, store };
}

describe("Jcode JSON snapshot + journal adapter", () => {
  test("indexes projects/sessions and merges journal tail, tools, images, compaction and subagents", async () => {
    const { store } = setup();
    const projects = await store.listProjects();
    expect(projects.length).toBe(1);
    expect(projects[0].id).toBe("/Users/demo/code/jcode-demo");
    expect(projects[0].name).toBe("jcode-demo");
    expect(projects[0].worktree).toBe("/Users/demo/code/jcode-demo");

    const sessions = await store.listProjectSessions(projects[0].id, {
      page: 1,
      limit: 50,
      offset: 0,
    });
    expect(sessions.total).toBe(1);
    const session = sessions.sessions[0];
    expect(session.id).toBe(ROOT_ID);
    expect(session.title).toBe("Jcode Demo Updated");
    expect(session.parentId).toBeNull();
    expect(session.status).toBe("closed");
    expect(session.summary).toContain("hello jcode needle");
    expect((session.vendorMeta as Record<string, any>).model).toBe("jcode-model");
    expect((session.vendorMeta as Record<string, any>).providerKey).toBe("jcode-prov");

    const messages = await store.getTranscript(ROOT_ID);
    expect(messages.map((message) => message.id)).toEqual([
      `${ROOT_ID}:compaction`,
      "jm_sys",
      "jm_user",
      "jm_assistant",
      "jm_tail",
    ]);
    expect(messages[0].kind).toBe("compaction");
    expect((messages[0].parts[0] as any).summary).toBe("jcode compaction summary");
    expect(messages[1].kind).toBe("system");
    expect(messages[2].role).toBe("user");
    expect(messages[2].parts.map((part) => part.type)).toEqual(["text", "file"]);

    const userParts = messages[2].parts as any[];
    expect(userParts[0].text).toBe("hello jcode needle");
    expect(userParts[1].hasImage).toBe(true);
    expect(userParts[1].mime).toBe("image/png");

    const assistant = messages[3];
    expect(assistant.role).toBe("assistant");
    expect(assistant.modelId).toBe("jcode-model");
    expect(assistant.providerId).toBe("jcode-prov");
    expect((assistant.tokens as any).input).toBe(10);
    expect((assistant.tokens as any).output).toBe(5);
    expect((assistant.tokens as any).cache.read).toBe(2);
    expect(assistant.parts.map((part) => part.type)).toEqual([
      "reasoning",
      "text",
      "tool",
      "tool",
    ]);
    const toolOk = assistant.parts[2] as Record<string, any>;
    expect(toolOk.callId).toBe("call_j1");
    expect(toolOk.name).toBe("bash");
    expect(toolOk.input).toEqual({ command: "ls" });
    expect(toolOk.output).toBe("tool out jcode");
    expect(toolOk.status).toBe("completed");
    expect(toolOk.executed).toBe(true);
    const toolError = assistant.parts[3] as Record<string, any>;
    expect(toolError.callId).toBe("call_j2");
    expect(toolError.output).toBe("error jcode");
    expect(toolError.status).toBe("error");
    expect(toolError.error).toBe("error jcode");

    expect((messages[4].parts[0] as any).text).toBe("journal tail jcode");
    expect(session.updatedAt).toBe(Date.parse("2026-01-01T00:00:10.000Z"));

    const image = await store.getPartImage(userParts[1].id);
    expect(image?.mime).toBe("image/png");
    expect(image?.data.length).toBeGreaterThan(0);

    const subagents = await store.listSubagents(ROOT_ID);
    expect(subagents.length).toBe(1);
    expect(subagents[0].id).toBe(CHILD_ID);
    expect(subagents[0].parentId).toBe(ROOT_ID);
    expect(subagents[0].projectId).toBe(projects[0].id);
    const subMessages = await store.getTranscript(CHILD_ID);
    expect(subMessages.map((message) => message.role)).toEqual(["user", "assistant"]);
    expect((subMessages[1].parts[0] as any).text).toBe("nested jcode answer");

    const detail = await store.getSession(ROOT_ID);
    expect(detail?.id).toBe(ROOT_ID);
    const full = await store.getFullTranscript(ROOT_ID);
    expect(full?.subagents.length).toBe(1);
  });

  test("search, HTTP routes, export and copy import work", async () => {
    const { store } = setup();
    const assistantSearch = await store.searchSessions({
      page: 1,
      limit: 20,
      offset: 0,
      q: "jcode answer",
      scope: "assistant",
    });
    expect(assistantSearch.total).toBe(1);
    expect(assistantSearch.sessions[0].id).toBe(ROOT_ID);
    const userScopeMiss = await store.searchSessions({
      page: 1,
      limit: 20,
      offset: 0,
      q: "jcode answer",
      scope: "user",
    });
    expect(userScopeMiss.total).toBe(0);

    const handler = createHandler({ store, write: false });
    const config = (await (
      await handler(new Request("http://localhost/api/config"))
    ).json()) as Record<string, any>;
    expect(config.vendor).toBe("jcode");
    expect(config.capabilities.write).toBe(false);
    expect(config.capabilities.images).toBe(true);
    expect(config.capabilities.evict).toBe(false);

    const detail = (await (
      await handler(new Request(`http://localhost/api/sessions/${ROOT_ID}`))
    ).json()) as Record<string, any>;
    expect(detail.session.title).toBe("Jcode Demo Updated");
    expect(detail.messages.some((message: any) => message._type === "subagent")).toBe(true);
    expect(
      detail.messages.some((message: any) =>
        message.parts?.some(
          (part: any) => part.type === "tool" && part.state?.output === "tool out jcode",
        ),
      ),
    ).toBe(true);

    const exportResponse = await handler(
      new Request(`http://localhost/api/sessions/${ROOT_ID}/export?format=json`),
    );
    const doc = (await exportResponse.json()) as Record<string, any>;
    expect(doc.vendor).toBe("jcode");
    expect(doc.messages.length).toBe(5);
    expect(doc.subagents[0].session.id).toBe(CHILD_ID);
    expect(doc.attachments.length).toBeGreaterThanOrEqual(1);

    const mdResponse = await handler(
      new Request(`http://localhost/api/sessions/${ROOT_ID}/export?format=md`),
    );
    const md = await mdResponse.text();
    expect(md).toContain("# Jcode Demo Updated");
    expect(md).toContain("Tool: bash");
    expect(md).toContain("## Subagents");

    const library = new DrizzleLibraryStore(
      join(makeTempDir("ocv-jcode-lib-"), "library.sqlite"),
    );
    try {
      const service = new StreamImportService({ library });
      const result = await service.execute({
        sourceStore: store,
        library,
        mode: "copy",
        sessionIds: [ROOT_ID],
        includeSubagents: true,
      });
      expect(result.status).toBe("completed");
      expect(result.imported).toContain(ROOT_ID);

      const imported = await library.listSessions();
      expect(imported.length).toBe(2);
      const importedRoot = imported.find((session) => session.id.endsWith(`:ses:${ROOT_ID}`))!;
      expect(importedRoot).toBeTruthy();
      const transcript = await library.getTranscript(importedRoot.id);
      expect(
        transcript.some((message) =>
          message.parts.some(
            (part: any) => part.type === "tool" && part.output === "tool out jcode",
          ),
        ),
      ).toBe(true);
      const stats = await library.getStats();
      expect(stats.assets).toBeGreaterThan(0);
    } finally {
      library.close?.();
    }
  });
});
