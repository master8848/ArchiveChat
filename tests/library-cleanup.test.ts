import { describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";

import { createHandler } from "../server/app";
import type { DecodedPack } from "../server/core/ports";
import type {
  CanonicalEvent,
  CanonicalMessage,
  CanonicalSession,
  CleanupRules,
} from "../server/core/types";
import { sha256Hex } from "../server/core/util";
import { buildManifest } from "../server/export/manifest";
import { DrizzleLibraryStore } from "../server/library/store";
import { makeTempDir } from "./helpers";

const DAY = 86400000;

type PackSessionInput = {
  session: CanonicalSession;
  messages: CanonicalMessage[];
  events?: CanonicalEvent[];
};

type AssetInput = { data: Uint8Array; mime: string; ext: string; name: string | null };

function newLibrary(): DrizzleLibraryStore {
  const dir = makeTempDir("ocv-cleanup-");
  return new DrizzleLibraryStore(join(dir, "library.sqlite"));
}

function iso(ms: number): string {
  return new Date(ms).toISOString();
}

function makeSession(
  id: string,
  updatedAt: number,
  overrides: Partial<CanonicalSession> = {},
): CanonicalSession {
  return {
    type: "session",
    id,
    projectId: "p1",
    parentId: null,
    title: `Session ${id}`,
    directory: "/tmp/proj",
    createdAt: iso(updatedAt - 1000),
    updatedAt: iso(updatedAt),
    status: null,
    vendor: "opencode-v1",
    ...overrides,
  };
}

function makeMessage(
  id: string,
  ordinal: number,
  role: string,
  parts: CanonicalMessage["parts"],
): CanonicalMessage {
  return {
    type: "message",
    id,
    parentId: null,
    ordinal,
    role,
    kind: "message",
    createdAt: iso(1700000000000),
    updatedAt: iso(1700000000000),
    parts,
  };
}

function makeEvent(id: string, ordinal: number, kind = "note"): CanonicalEvent {
  return {
    type: "event",
    id,
    ordinal,
    kind,
    createdAt: iso(1700000000000),
    data: { label: id },
  };
}

function makePack(
  name: string,
  entries: PackSessionInput[],
  assets: Map<string, AssetInput> = new Map(),
): DecodedPack {
  const manifest = buildManifest({
    profile: "readable",
    container: "zip",
    scope: "library",
    vendors: ["opencode-v1"],
    sourceKind: "sqlite",
    projects: [{ id: "p1", name: "Proj", worktree: "/tmp/proj", sessionCount: entries.length }],
    sessions: entries.map((entry) => ({
      id: entry.session.id,
      projectId: entry.session.projectId,
      parentId: entry.session.parentId,
      title: entry.session.title,
      vendor: entry.session.vendor,
      path: `sessions/${entry.session.id}.jsonl`,
      messageCount: entry.messages.length,
      eventCount: (entry.events ?? []).length,
      createdAt: entry.session.createdAt,
      updatedAt: entry.session.updatedAt,
    })),
    assets: Array.from(assets.entries()).map(([sha, asset]) => ({
      sha256: sha,
      path: `assets/${sha}.${asset.ext}`,
      mime: asset.mime,
      size: asset.data.byteLength,
      name: asset.name,
    })),
  });
  return {
    manifest,
    projects: [
      { id: "p1", name: "Proj", worktree: "/tmp/proj", iconColor: null, createdAt: null, updatedAt: null },
    ],
    sessions: new Map(
      entries.map((entry) => [
        entry.session.id,
        { session: entry.session, messages: entry.messages, events: entry.events ?? [] },
      ]),
    ),
    assets,
    rawHash: sha256Hex(`pack:${name}`),
    byteSize: 100,
  };
}

function queryAll<T>(
  library: DrizzleLibraryStore,
  sql: string,
  ...params: unknown[]
): T[] {
  const db = new Database(library.dbPath, { readonly: true });
  try {
    db.exec("PRAGMA busy_timeout = 5000;");
    return db.query(sql).all(...(params as never[])) as unknown as T[];
  } finally {
    db.close();
  }
}

function assetPath(library: DrizzleLibraryStore, sha: string, ext = "png"): string {
  return resolve(library.assetsDir, `${sha}.${ext}`);
}

function rawPartsForSession(
  library: DrizzleLibraryStore,
  sessionId: string,
): Array<{
  id: string;
  type: string;
  text_content: string | null;
  tool_call_id: string | null;
  tool_name: string | null;
  asset_sha256: string | null;
  data_json: string;
}> {
  return queryAll(
    library,
    `SELECT p.id, p.type, p.text_content, p.tool_call_id, p.tool_name, p.asset_sha256, p.data_json
     FROM parts p WHERE p.session_id = ? ORDER BY p.ordinal ASC`,
    sessionId,
  );
}

async function importPack(library: DrizzleLibraryStore, pack: DecodedPack) {
  return library.importDecodedPack(pack, `${pack.rawHash}.mbsksacc`);
}

describe("library in-place cleanup", () => {
  test("preview is non-mutating; apply drops tool output and reasoning, preserves metadata, and is idempotent", async () => {
    const library = newLibrary();
    const now = 1780000000000;
    const pack = makePack("tool-reasoning", [
      {
        session: makeSession("s1", now),
        messages: [
          makeMessage("m1", 0, "user", [{ type: "text", id: "u1", text: "user question ZZUSER" }]),
          makeMessage("m2", 1, "assistant", [
            {
              type: "reasoning",
              id: "r1",
              text: "ZZREASONINGZZ private chain of thought",
            },
            {
              type: "tool",
              id: "t1",
              callId: "call-1",
              name: "bash",
              input: { command: "ls -la", path: "/tmp", secret: "hidden" },
              output: { stdout: "ZZTOOLOUTPUTZZ very long output" },
              content: "CONTENT_NEEDLE",
              error: "ERROR_NEEDLE",
            },
            { type: "text", id: "tx1", text: "answer ZZANSWER" },
          ]),
        ],
      },
    ]);
    const imported = await importPack(library, pack);
    const sessionId = `${imported.pack.id}:ses:s1`;
    const logicalId = "opencode-v1:s1";

    await library.setSessionTags!(logicalId, ["keep-me"]);
    await library.updateSessionFlags!(logicalId, { starred: true, note: "my note" });

    const statsBefore = await library.getStats();
    const transcriptBefore = await library.getTranscript(sessionId);
    const partsBefore = rawPartsForSession(library, sessionId);
    const ftsBefore = queryAll<{ c: number }>(
      library,
      "SELECT COUNT(*) AS c FROM messages_fts WHERE messages_fts MATCH ?",
      "ZZTOOLOUTPUTZZ",
    );
    expect(ftsBefore[0].c).toBe(1);

    const previewRules: CleanupRules = { toolCalls: "drop_output", reasoning: "drop" };
    const preview = await library.previewLibraryCleanup!({
      packId: imported.pack.id,
      rules: previewRules,
    });
    expect(preview.previewOnly).toBe(true);
    expect(preview.preview.removed.toolCalls).toBe(1);
    expect(preview.preview.removed.reasoning).toBe(1);
    expect(preview.preview.operations).toContain("drop_tool_output");
    expect(preview.preview.operations).toContain("drop_reasoning");
    expect(preview.preview.after.messages).toBe(preview.preview.before.messages);
    expect(preview.preview.after.sessions).toBe(preview.preview.before.sessions);
    expect(preview.preview.after.bytes).toBeLessThan(preview.preview.before.bytes);

    expect(await library.getStats()).toEqual(statsBefore);
    expect(await library.getTranscript(sessionId)).toEqual(transcriptBefore);
    expect(rawPartsForSession(library, sessionId)).toEqual(partsBefore);
    expect(await library.listCleanupTransforms!()).toHaveLength(0);

    const applied = await library.applyLibraryCleanup!({
      packId: imported.pack.id,
      rules: previewRules,
    });
    expect(applied.previewOnly).toBe(false);
    expect(applied.preview).toEqual(preview.preview);
    expect(applied.transformRecordId).toBeTruthy();

    const transcript = await library.getTranscript(sessionId);
    const assistant = transcript.find((msg) => msg.id.endsWith(":m2"))!;
    const reasoningPart = assistant.parts.find((part) => part.id.endsWith(":r1"))!;
    expect(reasoningPart.type).toBe("text");
    expect((reasoningPart as { text?: string }).text).toBe("[reasoning omitted]");
    expect(reasoningPart.vendorMeta).toMatchObject({
      cleanup: "drop_reasoning",
    });
    expect(((reasoningPart.vendorMeta as Record<string, unknown>).originalBytes as number) > 0).toBe(true);

    const toolPart = assistant.parts.find((part) => part.id.endsWith(":t1"))! as Record<string, unknown>;
    expect(toolPart.type).toBe("tool");
    expect(toolPart.name).toBe("bash");
    expect(toolPart.output).toBeUndefined();
    expect(toolPart.content).toBeUndefined();
    expect(toolPart.error).toBe("ERROR_NEEDLE");
    expect(toolPart.input).toEqual({ command: "ls -la", path: "/tmp", secret: "hidden" });
    expect(toolPart.vendorMeta).toMatchObject({ cleanup: "drop_tool_output" });

    const rawParts = rawPartsForSession(library, sessionId);
    const rawTool = rawParts.find((part) => part.id.endsWith(":t1"))!;
    expect(rawTool.type).toBe("tool");
    expect(rawTool.tool_name).toBe("bash");
    expect(rawTool.tool_call_id).toBe("call-1");
    expect(rawTool.text_content ?? "").not.toContain("ZZTOOLOUTPUTZZ");
    expect(rawTool.data_json).not.toContain("ZZTOOLOUTPUTZZ");
    const rawReasoning = rawParts.find((part) => part.id.endsWith(":r1"))!;
    expect(rawReasoning.type).toBe("text");
    expect(rawReasoning.text_content).toBe("[reasoning omitted]");

    const ftsAfter = queryAll<{ c: number }>(
      library,
      "SELECT COUNT(*) AS c FROM messages_fts WHERE messages_fts MATCH ?",
      "ZZTOOLOUTPUTZZ",
    );
    expect(ftsAfter[0].c).toBe(0);
    const reasoningFts = queryAll<{ c: number }>(
      library,
      "SELECT COUNT(*) AS c FROM messages_fts WHERE messages_fts MATCH ?",
      "ZZREASONINGZZ",
    );
    expect(reasoningFts[0].c).toBe(0);
    expect((await library.searchLibrary!({ q: "ZZTOOLOUTPUTZZ" })).total).toBe(0);
    expect((await library.searchLibrary!({ q: "ZZREASONINGZZ" })).total).toBe(0);
    expect((await library.searchLibrary!({ q: "ZZANSWER" })).total).toBe(1);

    const metadata = await library.getSessionMetadata!(logicalId);
    expect(metadata?.note).toBe("my note");
    expect(metadata?.starred).toBe(true);
    expect(metadata?.tags).toContain("keep-me");
    const session = await library.getSession(sessionId);
    expect(session?.logicalId).toBe(logicalId);
    expect(session?.title).toBe("Session s1");
    expect(session?.starred).toBe(true);

    expect(await library.listCleanupTransforms!()).toHaveLength(1);
    const transformsBefore = (await library.listCleanupTransforms!()).length;

    const statsAfter = await library.getStats();
    const transcriptAfter = await library.getTranscript(sessionId);
    const second = await library.applyLibraryCleanup!({
      packId: imported.pack.id,
      rules: previewRules,
    });
    expect(second.preview.operations).toEqual([]);
    expect(second.preview.removed).toEqual({
      toolCalls: 0,
      reasoning: 0,
      messages: 0,
      events: 0,
      assets: 0,
      subagentMessages: 0,
    });
    expect(second.preview.before).toEqual(second.preview.after);
    expect(second.transformRecordId).toBeUndefined();
    expect(await library.getStats()).toEqual(statsAfter);
    expect(await library.getTranscript(sessionId)).toEqual(transcriptAfter);
    expect((await library.listCleanupTransforms!()).length).toBe(transformsBefore);
  });

  test("summary_only keeps whitelisted input metadata and drop replaces tools with a placeholder", async () => {
    const library = newLibrary();
    const now = 1780000000000;
    const pack = makePack("summary-drop", [
      {
        session: makeSession("sum", now),
        messages: [
          makeMessage("sum-m1", 0, "assistant", [
            {
              type: "tool",
              id: "sum-t1",
              callId: "call-sum",
              name: "grep",
              input: {
                command: "grep",
                pattern: "needle",
                cwd: "/tmp",
                secret: "should-not-survive",
              },
              output: "ZZSUMOUTPUTZZ",
              content: "sum content",
              error: "sum error",
            },
          ]),
        ],
      },
      {
        session: makeSession("drop", now),
        messages: [
          makeMessage("drop-m1", 0, "assistant", [
            {
              type: "tool",
              id: "drop-t1",
              callId: "call-drop",
              name: "write",
              input: { path: "/tmp/out.txt" },
              output: "ZZDROPOUTPUTZZ",
            },
          ]),
        ],
      },
    ]);
    const imported = await importPack(library, pack);
    const sumId = `${imported.pack.id}:ses:sum`;
    const dropId = `${imported.pack.id}:ses:drop`;

    const sumApply = await library.applyLibraryCleanup!({
      packId: imported.pack.id,
      rules: {
        toolCalls: "summary_only",
        assets: { gcUnreferenced: false },
        scope: { sessionIds: ["opencode-v1:sum"] },
      },
    });
    expect(sumApply.preview.operations).toContain("summarize_tool_call");
    expect(sumApply.preview.removed.toolCalls).toBe(1);

    const sumTranscript = await library.getTranscript(sumId);
    const sumPart = sumTranscript[0].parts[0] as Record<string, unknown>;
    expect(sumPart.type).toBe("tool");
    expect(sumPart.input).toEqual({ command: "grep", pattern: "needle", cwd: "/tmp" });
    expect(sumPart.output).toBeUndefined();
    expect(sumPart.content).toBeUndefined();
    expect(sumPart.error).toBeUndefined();
    expect(sumPart.vendorMeta).toEqual({
      cleanup: "summary_only",
      safeMetadata: { command: "grep", pattern: "needle", cwd: "/tmp" },
    });
    const sumRaw = rawPartsForSession(library, sumId)[0];
    expect(sumRaw.text_content ?? "").not.toContain("ZZSUMOUTPUTZZ");
    expect(sumRaw.text_content ?? "").not.toContain("should-not-survive");
    expect(sumRaw.data_json).not.toContain("ZZSUMOUTPUTZZ");
    expect(sumRaw.data_json).not.toContain("should-not-survive");
    expect(sumRaw.tool_name).toBe("grep");

    const dropApply = await library.applyLibraryCleanup!({
      packId: imported.pack.id,
      rules: {
        toolCalls: "drop",
        scope: { sessionIds: ["opencode-v1:drop"] },
      },
    });
    expect(dropApply.preview.operations).toContain("drop_tool_call");
    expect(dropApply.preview.removed.toolCalls).toBe(1);

    const dropTranscript = await library.getTranscript(dropId);
    const dropPart = dropTranscript[0].parts[0] as Record<string, unknown>;
    expect(dropPart.type).toBe("text");
    expect(dropPart.text).toBe("[tool call dropped: write]");
    expect(dropPart.vendorMeta).toEqual({
      cleanup: "drop_tool_call",
      originalType: "tool",
      toolName: "write",
    });
    const dropRaw = rawPartsForSession(library, dropId)[0];
    expect(dropRaw.type).toBe("text");
    expect(dropRaw.text_content).toBe("[tool call dropped: write]");
    expect(dropRaw.tool_name).toBeNull();
    expect(dropRaw.tool_call_id).toBeNull();
    expect(dropRaw.asset_sha256).toBeNull();
    expect(dropRaw.data_json).toContain("[tool call dropped: write]");
    expect((await library.searchLibrary!({ q: "ZZDROPOUTPUTZZ" })).total).toBe(0);
  });

  test("age scope cleans only old sessions and leaves newer sessions untouched", async () => {
    const library = newLibrary();
    const now = Date.now();
    const pack = makePack("age-scope", [
      {
        session: makeSession("old", now - 30 * DAY),
        messages: [
          makeMessage("old-m1", 0, "assistant", [
            { type: "reasoning", id: "old-r1", text: "ZZOLDREASONZZ" },
            {
              type: "tool",
              id: "old-t1",
              name: "bash",
              input: { command: "echo old" },
              output: "ZZOLDOUTPUTZZ",
            },
          ]),
        ],
      },
      {
        session: makeSession("new", now - 1 * DAY),
        messages: [
          makeMessage("new-m1", 0, "assistant", [
            { type: "reasoning", id: "new-r1", text: "ZZNEWREASONZZ" },
            {
              type: "tool",
              id: "new-t1",
              name: "bash",
              input: { command: "echo new" },
              output: "ZZNEWOUTPUTZZ",
            },
          ]),
        ],
      },
    ]);
    const imported = await importPack(library, pack);
    const oldId = `${imported.pack.id}:ses:old`;
    const newId = `${imported.pack.id}:ses:new`;
    const newBefore = await library.getTranscript(newId);

    const result = await library.applyLibraryCleanup!({
      packId: imported.pack.id,
      now,
      rules: {
        toolCalls: "drop_output",
        reasoning: "drop",
        scope: { olderThanDays: 7 },
      },
    });
    expect(result.preview.removed.toolCalls).toBe(1);
    expect(result.preview.removed.reasoning).toBe(1);
    expect(result.preview.after.sessions).toBe(result.preview.before.sessions);

    const oldTranscript = await library.getTranscript(oldId);
    const oldParts = oldTranscript[0].parts;
    expect((oldParts.find((p) => p.id.endsWith(":old-r1")) as { text?: string }).text).toBe(
      "[reasoning omitted]",
    );
    expect((oldParts.find((p) => p.id.endsWith(":old-t1")) as Record<string, unknown>).output).toBeUndefined();

    expect(await library.getTranscript(newId)).toEqual(newBefore);
    expect((await library.searchLibrary!({ q: "ZZOLDREASONZZ" })).total).toBe(0);
    expect((await library.searchLibrary!({ q: "ZZNEWREASONZZ" })).total).toBe(1);
    expect((await library.searchLibrary!({ q: "ZZNEWOUTPUTZZ" })).total).toBe(1);
    expect(await library.getSession(oldId)).not.toBeNull();
    expect(await library.getSession(newId)).not.toBeNull();

    const oldSession = await library.getSession(oldId);
    expect(oldSession?.logicalId).toBe("opencode-v1:old");
  });

  test("subagent collapse keeps task input and final result, drops events, and removes nested subagents", async () => {
    const library = newLibrary();
    const now = 1780000000000;
    const pack = makePack("subagent-collapse", [
      {
        session: makeSession("r", now),
        messages: [
          makeMessage("r-m1", 0, "user", [{ type: "text", id: "r-u1", text: "ROOT_TASK_NEEDLE" }]),
          makeMessage("r-m2", 1, "assistant", [
            { type: "text", id: "r-t1", text: "ROOT_ANSWER_NEEDLE" },
          ]),
        ],
        events: [makeEvent("r-e1", 0)],
      },
      {
        session: makeSession("s1", now, { parentId: "r" }),
        messages: [
          makeMessage("s1-m1", 0, "user", [
            { type: "text", id: "s1-u1", text: "SUB_TASK_NEEDLE" },
            { type: "reasoning", id: "s1-u-r", text: "USER_REASONING_SHOULD_DROP" },
          ]),
          makeMessage("s1-m2", 1, "assistant", [
            { type: "reasoning", id: "s1-r1", text: "SUB_REASONING_NEEDLE" },
            { type: "text", id: "s1-t1", text: "INTERMEDIATE_NEEDLE" },
          ]),
          makeMessage("s1-m3", 2, "assistant", [
            { type: "text", id: "s1-t2", text: "FINAL_SUB_NEEDLE" },
            {
              type: "tool",
              id: "s1-tool",
              name: "bash",
              input: { command: "echo sub" },
              output: "SUB_TOOL_OUTPUT",
            },
          ]),
        ],
        events: [makeEvent("s1-e1", 0), makeEvent("s1-e2", 1)],
      },
      {
        session: makeSession("s2", now, { parentId: "s1" }),
        messages: [
          makeMessage("s2-m1", 0, "user", [{ type: "text", id: "s2-u1", text: "NESTED_TASK" }]),
          makeMessage("s2-m2", 1, "assistant", [
            { type: "reasoning", id: "s2-r1", text: "NESTED_REASONING_NEEDLE" },
            {
              type: "tool",
              id: "s2-tool",
              name: "bash",
              input: { command: "echo nested" },
              output: "NESTED_TOOL_OUTPUT",
            },
            { type: "text", id: "s2-t1", text: "NESTED_FINAL_NEEDLE" },
          ]),
        ],
        events: [makeEvent("s2-e1", 0)],
      },
    ]);
    const imported = await importPack(library, pack);
    const rootId = `${imported.pack.id}:ses:r`;
    const subId = `${imported.pack.id}:ses:s1`;
    const nestedId = `${imported.pack.id}:ses:s2`;
    const rootBefore = await library.getTranscript(rootId);

    const result = await library.applyLibraryCleanup!({
      packId: imported.pack.id,
      rules: {
        subagents: { collapseTranscript: true, dropEvents: true, keepNested: false },
      },
    });
    expect(result.preview.operations).toContain("collapse_subagent_transcript");
    expect(result.preview.operations).toContain("drop_nested_subagent");
    expect(result.preview.removed.subagentMessages).toBe(1);
    expect(result.preview.removed.events).toBe(3);
    expect(result.preview.removed.messages).toBe(3);
    expect(result.preview.removed.toolCalls).toBe(2);
    expect(result.preview.removed.reasoning).toBe(3);
    expect(result.preview.after.sessions).toBe(result.preview.before.sessions - 1);

    expect(await library.getTranscript(rootId)).toEqual(rootBefore);
    expect(await library.getSession(nestedId)).toBeNull();
    expect(await library.getTranscript(nestedId)).toEqual([]);

    const subSession = await library.getSession(subId);
    expect(subSession).not.toBeNull();
    expect(subSession?.vendorMeta).toMatchObject({
      cleanupCollapsed: true,
      originalMessageCount: 3,
      status: null,
    });
    expect(subSession?.vendorMeta?.updatedAt).toBe(subSession?.updatedAt);

    const subTranscript = await library.getTranscript(subId);
    expect(subTranscript).toHaveLength(2);
    const taskInput = subTranscript.find((msg) => msg.id.endsWith(":s1-m1"))!;
    expect(taskInput.parts).toHaveLength(1);
    expect(taskInput.parts[0].type).toBe("text");
    expect((taskInput.parts[0] as { text?: string }).text).toBe("SUB_TASK_NEEDLE");
    expect(taskInput.vendorMeta).toMatchObject({
      cleanupCollapsed: true,
      role: "task_input",
    });
    const finalResult = subTranscript.find((msg) => msg.id.endsWith(":s1-m3"))!;
    expect(finalResult.role).toBe("assistant");
    expect(finalResult.parts).toHaveLength(1);
    expect(finalResult.parts[0].type).toBe("text");
    expect((finalResult.parts[0] as { text?: string }).text).toBe("FINAL_SUB_NEEDLE");
    expect(finalResult.vendorMeta).toMatchObject({
      cleanupCollapsed: true,
      role: "final_result",
    });

    const subEvents = queryAll<{ c: number }>(
      library,
      "SELECT COUNT(*) AS c FROM events WHERE session_id = ?",
      subId,
    );
    expect(subEvents[0].c).toBe(0);
    const rootEvents = queryAll<{ c: number }>(
      library,
      "SELECT COUNT(*) AS c FROM events WHERE session_id = ?",
      rootId,
    );
    expect(rootEvents[0].c).toBe(1);
    const nestedCounts = queryAll<{ sessions: number; messages: number; parts: number; events: number }>(
      library,
      `SELECT
         (SELECT COUNT(*) FROM sessions WHERE id = ?) AS sessions,
         (SELECT COUNT(*) FROM messages WHERE session_id = ?) AS messages,
         (SELECT COUNT(*) FROM parts WHERE session_id = ?) AS parts,
         (SELECT COUNT(*) FROM events WHERE session_id = ?) AS events`,
      nestedId,
      nestedId,
      nestedId,
      nestedId,
    );
    expect(nestedCounts[0]).toEqual({ sessions: 0, messages: 0, parts: 0, events: 0 });

    expect((await library.searchLibrary!({ q: "INTERMEDIATE_NEEDLE" })).total).toBe(0);
    expect((await library.searchLibrary!({ q: "NESTED_FINAL_NEEDLE" })).total).toBe(0);
    expect((await library.searchLibrary!({ q: "FINAL_SUB_NEEDLE" })).total).toBe(1);
    expect((await library.searchLibrary!({ q: "SUB_TASK_NEEDLE" })).total).toBe(1);

    const second = await library.applyLibraryCleanup!({
      packId: imported.pack.id,
      rules: {
        subagents: { collapseTranscript: true, dropEvents: true, keepNested: false },
      },
    });
    expect(second.preview.operations).toEqual([]);
    expect(second.preview.removed).toEqual({
      toolCalls: 0,
      reasoning: 0,
      messages: 0,
      events: 0,
      assets: 0,
      subagentMessages: 0,
    });
  });

  test("dropEvents deletes subagent events without collapsing transcripts", async () => {
    const library = newLibrary();
    const now = 1780000000000;
    const pack = makePack("subagent-events", [
      {
        session: makeSession("root", now),
        messages: [makeMessage("root-m1", 0, "user", [{ type: "text", id: "root-u1", text: "root" }])],
      },
      {
        session: makeSession("child", now, { parentId: "root" }),
        messages: [
          makeMessage("child-m1", 0, "user", [{ type: "text", id: "child-u1", text: "child task" }]),
          makeMessage("child-m2", 1, "assistant", [
            { type: "text", id: "child-t1", text: "child answer" },
          ]),
        ],
        events: [makeEvent("child-e1", 0), makeEvent("child-e2", 1)],
      },
    ]);
    const imported = await importPack(library, pack);
    const childId = `${imported.pack.id}:ses:child`;
    const childBefore = await library.getTranscript(childId);

    const result = await library.applyLibraryCleanup!({
      packId: imported.pack.id,
      rules: { subagents: { collapseTranscript: false, dropEvents: true } },
    });
    expect(result.preview.operations).toEqual(["drop_subagent_events"]);
    expect(result.preview.removed.events).toBe(2);
    expect(await library.getTranscript(childId)).toEqual(childBefore);
    const childEvents = queryAll<{ c: number }>(
      library,
      "SELECT COUNT(*) AS c FROM events WHERE session_id = ?",
      childId,
    );
    expect(childEvents[0].c).toBe(0);
  });

  test("asset GC removes only globally unreferenced assets and preview never deletes files", async () => {
    const library = newLibrary();
    const now = 1780000000000;
    const sharedSha = sha256Hex("shared-asset-A");
    const privateSha = sha256Hex("private-asset-B");
    const jsonRefSha = sha256Hex("json-ref-asset-C");
    const png = new Uint8Array([137, 80, 78, 71, 1, 2, 3]);
    const assets1 = new Map<string, AssetInput>([
      [sharedSha, { data: png, mime: "image/png", ext: "png", name: "shared.png" }],
      [privateSha, { data: new Uint8Array([1, 1, 1]), mime: "image/png", ext: "png", name: "private.png" }],
      [jsonRefSha, { data: new Uint8Array([2, 2, 2]), mime: "image/png", ext: "png", name: "json.png" }],
    ]);
    const assets2 = new Map<string, AssetInput>([
      [sharedSha, { data: png, mime: "image/png", ext: "png", name: "shared.png" }],
    ]);
    const pack1 = makePack(
      "assets-pack-1",
      [
        {
          session: makeSession("a1", now),
          messages: [
            makeMessage("a1-m1", 0, "assistant", [
              {
                type: "tool",
                id: "a1-tool-private",
                name: "bash",
                input: { command: "render" },
                output: { stdout: `generated ${privateSha}` },
              },
              {
                type: "tool",
                id: "a1-tool-shared",
                name: "bash",
                input: { command: "share" },
                output: { stdout: `shared ${sharedSha}` },
              },
              {
                type: "tool",
                id: "a1-tool-json",
                name: "bash",
                input: { command: "json" },
                output: { stdout: "json output" },
                vendorMeta: { keepSha: jsonRefSha },
              },
            ]),
          ],
        },
      ],
      assets1,
    );
    const pack2 = makePack(
      "assets-pack-2",
      [
        {
          session: makeSession("a2", now),
          messages: [
            makeMessage("a2-m1", 0, "user", [
              {
                type: "file",
                id: "a2-file",
                assetId: sharedSha,
                sha256: sharedSha,
                name: "shared.png",
                mime: "image/png",
                size: png.byteLength,
              },
            ]),
          ],
        },
      ],
      assets2,
    );
    const imported1 = await importPack(library, pack1);
    await importPack(library, pack2);

    expect(existsSync(assetPath(library, sharedSha))).toBe(true);
    expect(existsSync(assetPath(library, privateSha))).toBe(true);
    expect(existsSync(assetPath(library, jsonRefSha))).toBe(true);

    const noGc = await library.previewLibraryCleanup!({
      packId: imported1.pack.id,
      rules: { toolCalls: "drop_output", assets: { gcUnreferenced: false } },
    });
    expect(noGc.preview.removed.assets).toBe(0);
    expect(noGc.preview.operations).not.toContain("gc_unreferenced_assets");

    const preview = await library.previewLibraryCleanup!({
      packId: imported1.pack.id,
      rules: { toolCalls: "drop_output", assets: { gcUnreferenced: true } },
    });
    expect(preview.preview.removed.assets).toBe(1);
    expect(preview.preview.operations).toContain("gc_unreferenced_assets");
    expect(preview.preview.before.assets).toBe(3);
    expect(preview.preview.after.assets).toBe(2);

    expect(existsSync(assetPath(library, privateSha))).toBe(true);
    expect((await library.getAsset(privateSha))?.sha256).toBe(privateSha);
    const assetCountBefore = preview.preview.before.assets;
    expect(assetCountBefore).toBe(3);

    const applied = await library.applyLibraryCleanup!({
      packId: imported1.pack.id,
      rules: { toolCalls: "drop_output", assets: { gcUnreferenced: true } },
    });
    expect(applied.preview).toEqual(preview.preview);
    expect(applied.preview.removed.assets).toBe(1);

    expect(await library.getAsset(privateSha)).toBeNull();
    expect(existsSync(assetPath(library, privateSha))).toBe(false);
    expect((await library.getAsset(sharedSha))?.sha256).toBe(sharedSha);
    expect(existsSync(assetPath(library, sharedSha))).toBe(true);
    expect((await library.getAsset(jsonRefSha))?.sha256).toBe(jsonRefSha);
    expect(existsSync(assetPath(library, jsonRefSha))).toBe(true);

    const rawAssets = queryAll<{ sha256: string }>(library, "SELECT sha256 FROM assets ORDER BY sha256");
    expect(rawAssets.map((row) => row.sha256).sort()).toEqual([sharedSha, jsonRefSha].sort());
  });

  test("apply rolls back all row updates when a transaction step fails", async () => {
    const library = newLibrary();
    const now = 1780000000000;
    const pack = makePack("rollback", [
      {
        session: makeSession("tx", now),
        messages: [
          makeMessage("tx-m1", 0, "assistant", [
            {
              type: "tool",
              id: "tx-tool",
              name: "bash",
              input: { command: "echo tx" },
              output: "ZZTXOUTPUTZZ",
            },
            { type: "reasoning", id: "tx-reason", text: "ZZTXREASONZZ" },
          ]),
        ],
      },
    ]);
    const imported = await importPack(library, pack);
    const sessionId = `${imported.pack.id}:ses:tx`;
    const before = await library.getTranscript(sessionId);

    const writer = new Database(library.dbPath);
    try {
      writer.exec(
        `CREATE TRIGGER fail_reasoning_update
         BEFORE UPDATE ON parts
         WHEN NEW.text_content = '[reasoning omitted]'
         BEGIN
           SELECT RAISE(ABORT, 'injected failure');
         END;`,
      );
    } finally {
      writer.close();
    }

    await expect(
      library.applyLibraryCleanup!({
        packId: imported.pack.id,
        rules: { toolCalls: "drop_output", reasoning: "drop" },
      }),
    ).rejects.toThrow();

    expect(await library.getTranscript(sessionId)).toEqual(before);
    expect(await library.listCleanupTransforms!()).toHaveLength(0);
    const rawTool = rawPartsForSession(library, sessionId).find((p) => p.id.endsWith(":tx-tool"))!;
    expect(rawTool.data_json).toContain("ZZTXOUTPUTZZ");
  });

  test("cleanup routes reject removed options and apply in place with an injected real library", async () => {
    const library = newLibrary();
    const now = 1780000000000;
    const pack = makePack("routes", [
      {
        session: makeSession("route", now),
        messages: [
          makeMessage("route-m1", 0, "assistant", [
            { type: "reasoning", id: "route-r1", text: "ZZROUTEREASONZZ" },
            { type: "text", id: "route-t1", text: "route answer" },
          ]),
        ],
      },
    ]);
    const imported = await importPack(library, pack);
    const handler = createHandler({ store: library, library, fullMode: true });
    const post = (path: string, body: unknown) =>
      handler(
        new Request(`http://local${path}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }),
      );

    for (const body of [
      { sourceId: "vendor-1", rules: {} },
      { path: "/tmp/x.mbsksacc", rules: {} },
      { download: true, rules: {} },
      { import: true, rules: {} },
      { profile: "readable", rules: {} },
    ]) {
      const response = await post("/api/cleanup/preview", body);
      expect(response.status).toBe(400);
      const payload = (await response.json()) as { error?: string };
      expect(payload.error).toBeTruthy();
    }

    const statsBefore = await library.getStats();
    const previewResponse = await post("/api/cleanup/preview", {
      packId: imported.pack.id,
      rules: { reasoning: "drop" },
    });
    expect(previewResponse.status).toBe(200);
    const previewPayload = (await previewResponse.json()) as Record<string, any>;
    expect(previewPayload.ok).toBe(true);
    expect(previewPayload.preview.removed.reasoning).toBe(1);
    expect(previewPayload.summary.presetId).toBe("custom");
    expect(await library.getStats()).toEqual(statsBefore);

    const applyResponse = await post("/api/cleanup/apply", {
      packId: imported.pack.id,
      rules: { reasoning: "drop" },
    });
    expect(applyResponse.status).toBe(200);
    const applyPayload = (await applyResponse.json()) as Record<string, any>;
    expect(applyPayload.ok).toBe(true);
    expect(applyPayload.preview.removed.reasoning).toBe(1);
    expect(applyPayload.summary.counts.reasoning).toBe(1);
    expect(applyPayload.transform?.id).toBeTruthy();
    const transcript = await library.getTranscript(`${imported.pack.id}:ses:route`);
    const reasoning = transcript[0].parts.find((p) => p.id.endsWith(":route-r1")) as { text?: string };
    expect(reasoning.text).toBe("[reasoning omitted]");

    (library as unknown as Record<string, unknown>).previewLibraryCleanup = undefined;
    (library as unknown as Record<string, unknown>).applyLibraryCleanup = undefined;
    const unsupported = await post("/api/cleanup/preview", { rules: {} });
    expect(unsupported.status).toBe(403);
  });
});
