import { Database } from "bun:sqlite";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export function makeTempDir(prefix = "ocv-test-"): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

export const TINY_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

export function createV1Db(path: string, withV2 = false): Database {
  const db = new Database(path);
  db.exec(`
    CREATE TABLE project (
      id TEXT PRIMARY KEY, worktree TEXT NOT NULL, name TEXT, icon_color TEXT,
      time_created INTEGER NOT NULL, time_updated INTEGER NOT NULL, sandboxes TEXT NOT NULL DEFAULT '[]',
      icon_url TEXT, icon_url_override TEXT, vcs TEXT
    );
    CREATE TABLE session (
      id TEXT PRIMARY KEY, project_id TEXT NOT NULL, parent_id TEXT, slug TEXT NOT NULL,
      directory TEXT NOT NULL, title TEXT NOT NULL, version TEXT NOT NULL, share_url TEXT,
      summary_additions INTEGER, summary_deletions INTEGER, summary_files INTEGER,
      time_created INTEGER NOT NULL, time_updated INTEGER NOT NULL,
      time_archived INTEGER, time_compacting INTEGER, agent TEXT, model TEXT
    );
    CREATE TABLE message (
      id TEXT PRIMARY KEY, session_id TEXT NOT NULL, time_created INTEGER NOT NULL,
      time_updated INTEGER NOT NULL, data TEXT NOT NULL
    );
    CREATE TABLE part (
      id TEXT PRIMARY KEY, message_id TEXT NOT NULL, session_id TEXT NOT NULL,
      time_created INTEGER NOT NULL, time_updated INTEGER NOT NULL, data TEXT NOT NULL
    );
    CREATE TABLE event_sequence (aggregate_id TEXT PRIMARY KEY, seq INTEGER NOT NULL);
    CREATE TABLE event (
      id TEXT PRIMARY KEY, aggregate_id TEXT NOT NULL, seq INTEGER NOT NULL,
      type TEXT NOT NULL, data TEXT NOT NULL, created INTEGER NOT NULL DEFAULT 0
    );
  `);
  const ts = 1700000000000;
  db.query(
    "INSERT INTO project (id, worktree, name, icon_color, time_created, time_updated) VALUES (?,?,?,?,?,?)",
  ).run("proj_1", "/Users/demo/alpha", "Alpha", "#112233", ts, ts + 1000);
  db.query(
    "INSERT INTO project (id, worktree, name, icon_color, time_created, time_updated) VALUES (?,?,?,?,?,?)",
  ).run("proj_2", "/Users/demo/beta", null, null, ts, ts + 500);
  db.query(
    "INSERT INTO session (id, project_id, parent_id, slug, directory, title, version, time_created, time_updated) VALUES (?,?,?,?,?,?,?,?,?)",
  ).run(
    "ses_1",
    "proj_1",
    null,
    "alpha-one",
    "/Users/demo/alpha",
    "Alpha topic",
    "1",
    ts + 100,
    ts + 900,
  );
  db.query(
    "INSERT INTO session (id, project_id, parent_id, slug, directory, title, version, time_created, time_updated) VALUES (?,?,?,?,?,?,?,?,?)",
  ).run(
    "ses_2",
    "proj_1",
    null,
    "alpha-two",
    "/Users/demo/alpha",
    "Second session",
    "1",
    ts + 200,
    ts + 800,
  );
  db.query(
    "INSERT INTO session (id, project_id, parent_id, slug, directory, title, version, time_created, time_updated) VALUES (?,?,?,?,?,?,?,?,?)",
  ).run(
    "ses_sub",
    "proj_1",
    "ses_1",
    "alpha-sub",
    "/Users/demo/alpha",
    "Sub task",
    "1",
    ts + 300,
    ts + 400,
  );
  db.query(
    "INSERT INTO message (id, session_id, time_created, time_updated, data) VALUES (?,?,?,?,?)",
  ).run(
    "msg_1",
    "ses_1",
    ts + 110,
    ts + 110,
    JSON.stringify({
      role: "user",
      modelID: "gpt-x",
      providerID: "prov",
      agent: "build",
      cost: 0.02,
      tokens: { input: 10, output: 5 },
    }),
  );
  db.query(
    "INSERT INTO message (id, session_id, time_created, time_updated, data) VALUES (?,?,?,?,?)",
  ).run(
    "msg_2",
    "ses_1",
    ts + 120,
    ts + 120,
    JSON.stringify({ role: "assistant", modelID: "gpt-x", providerID: "prov" }),
  );
  db.query(
    "INSERT INTO message (id, session_id, time_created, time_updated, data) VALUES (?,?,?,?,?)",
  ).run("msg_3", "ses_2", ts + 210, ts + 210, JSON.stringify({ role: "user" }));
  const insertPart = db.query(
    "INSERT INTO part (id, message_id, session_id, time_created, time_updated, data) VALUES (?,?,?,?,?,?)",
  );
  insertPart.run(
    "prt_text",
    "msg_1",
    "ses_1",
    ts + 111,
    ts + 111,
    JSON.stringify({ type: "text", text: "Hello needle in v1" }),
  );
  insertPart.run(
    "prt_reason",
    "msg_2",
    "ses_1",
    ts + 121,
    ts + 121,
    JSON.stringify({ type: "reasoning", text: "reasoning needle" }),
  );
  insertPart.run(
    "prt_tool",
    "msg_2",
    "ses_1",
    ts + 122,
    ts + 122,
    JSON.stringify({
      type: "tool",
      callID: "call_v1",
      tool: "shell",
      state: {
        status: "completed",
        input: { command: "echo hi" },
        output: "hi",
        title: "Echo",
        time: { start: ts + 122, end: ts + 130 },
      },
    }),
  );
  insertPart.run(
    "prt_file",
    "msg_1",
    "ses_1",
    ts + 112,
    ts + 112,
    JSON.stringify({
      type: "file",
      filename: "pixel.png",
      mime: "image/png",
      url: `data:image/png;base64,${TINY_PNG_BASE64}`,
    }),
  );
  insertPart.run(
    "prt_2",
    "msg_3",
    "ses_2",
    ts + 211,
    ts + 211,
    JSON.stringify({ type: "text", text: "Second session needle" }),
  );
  db.query("INSERT INTO event_sequence (aggregate_id, seq) VALUES (?, ?)").run("ses_1", 1);
  db.query("INSERT INTO event_sequence (aggregate_id, seq) VALUES (?, ?)").run("orphan_1", 2);
  db.query(
    "INSERT INTO event (id, aggregate_id, seq, type, data, created) VALUES (?,?,?,?,?,?)",
  ).run("evt_1", "ses_1", 1, "created", "{}", ts);
  db.query(
    "INSERT INTO event (id, aggregate_id, seq, type, data, created) VALUES (?,?,?,?,?,?)",
  ).run("evt_2", "orphan_1", 2, "created", "{}", ts);
  if (withV2) {
    db.exec(`
      CREATE TABLE session_v2 (
        id TEXT PRIMARY KEY, project_id TEXT NOT NULL, workspace_id TEXT, parent_id TEXT,
        fork_session_id TEXT, fork_boundary TEXT, slug TEXT NOT NULL, directory TEXT NOT NULL,
        path TEXT, title TEXT, version TEXT NOT NULL, share_url TEXT,
        summary_additions INTEGER, summary_deletions INTEGER, summary_files INTEGER,
        summary_diffs TEXT, metadata TEXT, cost REAL DEFAULT 0 NOT NULL,
        tokens_input INTEGER DEFAULT 0 NOT NULL, tokens_output INTEGER DEFAULT 0 NOT NULL,
        tokens_reasoning INTEGER DEFAULT 0 NOT NULL, tokens_cache_read INTEGER DEFAULT 0 NOT NULL,
        tokens_cache_write INTEGER DEFAULT 0 NOT NULL, revert TEXT, permission TEXT, agent TEXT,
        model TEXT, time_created INTEGER NOT NULL, time_updated INTEGER NOT NULL,
        time_compacting INTEGER, time_archived INTEGER
      );
      CREATE TABLE session_message (
        id TEXT PRIMARY KEY, session_id TEXT NOT NULL, type TEXT NOT NULL, seq INTEGER NOT NULL,
        time_created INTEGER NOT NULL, time_updated INTEGER NOT NULL, data TEXT NOT NULL
      );
      CREATE TABLE session_part (
        message_id TEXT NOT NULL, session_id TEXT NOT NULL, ordinal INTEGER NOT NULL,
        type TEXT NOT NULL, call_id TEXT, time_created INTEGER NOT NULL, time_updated INTEGER NOT NULL,
        data TEXT NOT NULL, PRIMARY KEY (message_id, ordinal)
      );
    `);
    db.query(
      "INSERT INTO session_v2 (id, project_id, parent_id, slug, directory, title, version, time_created, time_updated, cost, model) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
    ).run(
      "ses_v2",
      "proj_1",
      null,
      "v2-one",
      "/Users/demo/alpha",
      "V2 Alpha",
      "2",
      ts + 2000,
      ts + 2500,
      0.5,
      JSON.stringify({ id: "model-v2", providerID: "prov-v2" }),
    );
    db.query(
      "INSERT INTO session_v2 (id, project_id, parent_id, slug, directory, title, version, time_created, time_updated) VALUES (?,?,?,?,?,?,?,?,?)",
    ).run(
      "ses_v2_sub",
      "proj_1",
      "ses_v2",
      "v2-sub",
      "/Users/demo/alpha",
      "V2 Subagent",
      "2",
      ts + 2100,
      ts + 2200,
    );
    const insertV2Msg = db.query(
      "INSERT INTO session_message (id, session_id, type, seq, time_created, time_updated, data) VALUES (?,?,?,?,?,?,?)",
    );
    insertV2Msg.run(
      "msg_v2_user",
      "ses_v2",
      "user",
      1,
      ts + 2001,
      ts + 2001,
      JSON.stringify({ time: { created: ts + 2001 }, text: "v2 user needle" }),
    );
    insertV2Msg.run(
      "msg_v2_assistant",
      "ses_v2",
      "assistant",
      2,
      ts + 2002,
      ts + 2003,
      JSON.stringify({
        time: { created: ts + 2002, completed: ts + 2003 },
        agent: "plan",
        model: { id: "model-v2", providerID: "prov-v2" },
        cost: 0.03,
        tokens: { input: 20, output: 10 },
        content: [{ type: "text", text: "inline duplicate" }],
      }),
    );
    insertV2Msg.run(
      "msg_v2_idle",
      "ses_v2",
      "idle",
      3,
      ts + 2004,
      ts + 2004,
      JSON.stringify({ outcome: "succeeded" }),
    );
    insertV2Msg.run(
      "msg_v2_sub_user",
      "ses_v2_sub",
      "user",
      1,
      ts + 2101,
      ts + 2101,
      JSON.stringify({ text: "v2 subagent task" }),
    );
    const insertV2Part = db.query(
      "INSERT INTO session_part (message_id, session_id, ordinal, type, call_id, time_created, time_updated, data) VALUES (?,?,?,?,?,?,?,?)",
    );
    insertV2Part.run(
      "msg_v2_assistant",
      "ses_v2",
      0,
      "reasoning",
      null,
      ts + 2002,
      ts + 2002,
      JSON.stringify({ type: "reasoning", text: "v2 reasoning needle" }),
    );
    insertV2Part.run(
      "msg_v2_assistant",
      "ses_v2",
      1,
      "text",
      null,
      ts + 2003,
      ts + 2003,
      JSON.stringify({ type: "text", text: "v2 assistant text needle" }),
    );
    insertV2Part.run(
      "msg_v2_assistant",
      "ses_v2",
      2,
      "tool",
      "call_v2",
      ts + 2004,
      ts + 2005,
      JSON.stringify({
        type: "tool",
        id: "call_v2",
        name: "shell",
        executed: false,
        state: {
          status: "completed",
          input: { command: "echo v2" },
          content: [{ type: "text", text: "v2 tool output" }],
        },
      }),
    );
  }
  return db;
}

export function protoVarint(value: number): Uint8Array {
  const bytes: number[] = [];
  let v = Math.max(0, Math.floor(value));
  do {
    let byte = v % 128;
    v = Math.floor(v / 128);
    if (v > 0) byte |= 0x80;
    bytes.push(byte);
  } while (v > 0);
  return new Uint8Array(bytes);
}

export function protoConcat(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

export function protoFieldVarint(no: number, value: number): Uint8Array {
  return protoConcat([protoVarint(no * 8), protoVarint(value)]);
}

export function protoFieldBytes(no: number, value: Uint8Array | string): Uint8Array {
  const bytes = typeof value === "string" ? new TextEncoder().encode(value) : value;
  return protoConcat([protoVarint(no * 8 + 2), protoVarint(bytes.length), bytes]);
}

export function protoTimestamp(ms: number): Uint8Array {
  const seconds = Math.floor(ms / 1000);
  const nanos = (ms % 1000) * 1_000_000;
  return protoConcat([protoFieldVarint(1, seconds), protoFieldVarint(2, nanos)]);
}

export function protoMeta(ms: number, extra: Uint8Array[] = []): Uint8Array {
  return protoConcat([protoFieldBytes(1, protoTimestamp(ms)), ...extra]);
}

export function protoToolCall(id: string, name: string, args: unknown): Uint8Array {
  return protoConcat([
    protoFieldBytes(1, id),
    protoFieldBytes(2, name),
    protoFieldBytes(3, JSON.stringify(args)),
  ]);
}

export function userStep(ms: number, text: string): Uint8Array {
  return protoConcat([
    protoFieldVarint(1, 14),
    protoFieldVarint(4, 3),
    protoFieldBytes(5, protoMeta(ms)),
    protoFieldBytes(19, protoConcat([protoFieldBytes(2, text)])),
  ]);
}

export function plannerStep(
  ms: number,
  options: {
    text?: string;
    reasoning?: string;
    toolCalls?: Array<{ id: string; name: string; args: unknown }>;
  },
): Uint8Array {
  const callFields = (options.toolCalls ?? []).map((call) =>
    protoFieldBytes(7, protoToolCall(call.id, call.name, call.args)),
  );
  const payload = protoConcat([
    options.text ? protoFieldBytes(1, options.text) : new Uint8Array(),
    options.reasoning ? protoFieldBytes(3, options.reasoning) : new Uint8Array(),
    ...callFields,
  ]);
  return protoConcat([
    protoFieldVarint(1, 15),
    protoFieldVarint(4, 3),
    protoFieldBytes(5, protoMeta(ms)),
    protoFieldBytes(20, payload),
  ]);
}

export function toolStep(
  ms: number,
  options: {
    stepType: number;
    callId: string;
    name: string;
    args: unknown;
    output?: string;
    outputField?: number;
  },
): Uint8Array {
  const meta = protoMeta(ms, [
    protoFieldBytes(4, protoToolCall(options.callId, options.name, options.args)),
  ]);
  const outputFields =
    options.output !== undefined
      ? [
          protoFieldBytes(
            options.outputField ?? 14,
            protoConcat([
              protoFieldBytes(1, "file:///tmp/out.txt"),
              protoFieldBytes(4, options.output),
            ]),
          ),
        ]
      : [];
  return protoConcat([
    protoFieldVarint(1, options.stepType),
    protoFieldVarint(4, 3),
    protoFieldBytes(5, meta),
    ...outputFields,
  ]);
}

export function createAgyFixture(root: string): { summariesDb: string; conversationsDir: string } {
  const conversationsDir = join(root, "conversations");
  mkdirSync(conversationsDir, { recursive: true });
  const summariesDb = join(root, "conversation_summaries.db");
  const db = new Database(summariesDb);
  db.exec(`
    CREATE TABLE conversation_summaries (
      conversation_id TEXT PRIMARY KEY, title TEXT NOT NULL DEFAULT '', preview TEXT NOT NULL DEFAULT '',
      step_count INTEGER NOT NULL DEFAULT 0, last_modified_time TEXT NOT NULL,
      workspace_uris TEXT NOT NULL, status TEXT NOT NULL DEFAULT '', source TEXT NOT NULL DEFAULT '',
      project_id TEXT NOT NULL DEFAULT '', agent_name TEXT NOT NULL DEFAULT '',
      parent_conversation_id TEXT NOT NULL DEFAULT '', nesting_depth INTEGER NOT NULL DEFAULT 0,
      battle_id TEXT NOT NULL DEFAULT '', winning_conversation_id TEXT NOT NULL DEFAULT '',
      not_fully_idle INTEGER NOT NULL DEFAULT 0, killed INTEGER NOT NULL DEFAULT 0,
      last_user_input_time TEXT NOT NULL, app_data_dir TEXT NOT NULL DEFAULT '',
      spawner_conversation_id TEXT NOT NULL DEFAULT '', pinned INTEGER NOT NULL DEFAULT 0,
      coordinator INTEGER NOT NULL DEFAULT 0
    );
    CREATE VIRTUAL TABLE conversations_fts USING fts5(
      conversation_id UNINDEXED, chunk_index UNINDEXED, chunk_first_step UNINDEXED,
      chunk_last_step UNINDEXED, last_modified_time UNINDEXED, step_count UNINDEXED,
      last_step_created_at UNINDEXED, archived UNINDEXED, user_step_byte_offsets UNINDEXED,
      agent_step_byte_offsets UNINDEXED, title, workspace, project, user_body, agent_body,
      tokenize = 'unicode61 remove_diacritics 2'
    );
  `);
  const workspace = "file:///Users/demo/antigravity-project";
  const insertSummary = db.query(`INSERT INTO conversation_summaries (
    conversation_id, title, preview, step_count, last_modified_time, workspace_uris, status,
    source, project_id, agent_name, parent_conversation_id, nesting_depth, last_user_input_time,
    app_data_dir, spawner_conversation_id, pinned, coordinator
  ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  insertSummary.run(
    "agy-main",
    "Agy Main Session",
    "preview text",
    6,
    "2026-09-08 10:15:29.92584+00:00",
    JSON.stringify([workspace]),
    "CASCADE_RUN_STATUS_IDLE",
    "",
    "default-cli-project",
    "",
    "",
    0,
    "2026-09-08 10:00:00+00:00",
    "antigravity-cli",
    "",
    0,
    0,
  );
  insertSummary.run(
    "agy-child",
    "Agy Child Session",
    "child preview",
    2,
    "2026-09-08 10:20:00+00:00",
    JSON.stringify([workspace]),
    "CASCADE_RUN_STATUS_IDLE",
    "",
    "default-cli-project",
    "",
    "agy-main",
    1,
    "2026-09-08 10:19:00+00:00",
    "antigravity-cli",
    "agy-main",
    0,
    0,
  );
  db.query(
    `INSERT INTO conversations_fts (conversation_id, chunk_index, title, workspace, project, user_body, agent_body)
     VALUES (?,?,?,?,?,?,?)`,
  ).run(
    "agy-main",
    0,
    "Agy Main Session",
    "antigravity-project",
    "CLI Project",
    "user ftsneedle text",
    "agent ftstarget text",
  );

  const mainDb = new Database(join(conversationsDir, "agy-main.db"));
  mainDb.exec(`
    CREATE TABLE steps (
      idx INTEGER PRIMARY KEY, step_type INTEGER NOT NULL DEFAULT 0, status INTEGER NOT NULL DEFAULT 0,
      metadata BLOB, step_payload BLOB
    );
  `);
  const insertStep = mainDb.query(
    "INSERT INTO steps (idx, step_type, status, step_payload) VALUES (?,?,?,?)",
  );
  const ts = 1785404570000;
  insertStep.run(0, 14, 3, userStep(ts, "Analyze the agy needle question"));
  insertStep.run(
    1,
    15,
    3,
    plannerStep(ts + 100, {
      reasoning: "agy reasoning text",
      toolCalls: [{ id: "agy_call_1", name: "view_file", args: { path: "/tmp/x" } }],
    }),
  );
  insertStep.run(
    2,
    8,
    3,
    toolStep(ts + 200, {
      stepType: 8,
      callId: "agy_call_1",
      name: "view_file",
      args: { path: "/tmp/x" },
      output: "agy tool output content",
      outputField: 14,
    }),
  );
  insertStep.run(
    3,
    15,
    3,
    plannerStep(ts + 300, {
      text: "Final agy answer",
    }),
  );
  insertStep.run(4, 15, 3, new Uint8Array([0x08]));
  mainDb.close();

  const childDb = new Database(join(conversationsDir, "agy-child.db"));
  childDb.exec(`
    CREATE TABLE steps (
      idx INTEGER PRIMARY KEY, step_type INTEGER NOT NULL DEFAULT 0, status INTEGER NOT NULL DEFAULT 0,
      metadata BLOB, step_payload BLOB
    );
  `);
  childDb
    .query("INSERT INTO steps (idx, step_type, status, step_payload) VALUES (?,?,?,?)")
    .run(0, 14, 3, userStep(ts + 500, "child agy task"));
  childDb.close();
  db.close();
  return { summariesDb, conversationsDir };
}

export function createPiFixture(root: string): string {
  const slug = "--Users-demo-code-pi-demo--";
  const projectDir = join(root, slug);
  mkdirSync(join(projectDir, "2026-01-01T00-00-00-000Z_sess-pi-1", "run1234", "run-0"), {
    recursive: true,
  });
  mkdirSync(join(projectDir, "subagent-artifacts"), { recursive: true });
  const mainPath = join(projectDir, "2026-01-01T00-00-00-000Z_sess-pi-1.jsonl");
  const baseTs = "2026-01-01T00:00:00.000Z";
  const lines: unknown[] = [
    {
      type: "session",
      version: 3,
      id: "sess-pi-1",
      timestamp: baseTs,
      cwd: "/Users/demo/code/pi-demo",
    },
    {
      type: "model_change",
      id: "e0",
      parentId: null,
      timestamp: baseTs,
      provider: "prov",
      modelId: "pi-model",
    },
    { type: "session_info", id: "e1", parentId: "e0", timestamp: baseTs, name: "Pi Demo Session" },
    {
      type: "message",
      id: "e2",
      parentId: "e1",
      timestamp: "2026-01-01T00:00:01.000Z",
      message: {
        role: "user",
        content: [
          { type: "text", text: "hello pi needle" },
          { type: "image", data: TINY_PNG_BASE64, mimeType: "image/png" },
        ],
      },
    },
    {
      type: "message",
      id: "e3",
      parentId: "e2",
      timestamp: "2026-01-01T00:00:02.000Z",
      message: {
        role: "assistant",
        content: [
          { type: "thinking", thinking: "pi reasoning" },
          { type: "text", text: "pi answer text" },
          { type: "toolCall", id: "call_1", name: "bash", arguments: { command: "ls" } },
        ],
        provider: "prov",
        model: "pi-model",
        usage: { input: 10, output: 5, totalTokens: 15, cost: { total: 0.04 } },
      },
    },
    {
      type: "message",
      id: "e3r",
      parentId: "e3",
      timestamp: "2026-01-01T00:00:03.000Z",
      message: {
        role: "toolResult",
        toolCallId: "call_1",
        toolName: "bash",
        isError: false,
        content: [{ type: "text", text: "tool out one" }],
        details: { exitCode: 0 },
      },
    },
    {
      type: "message",
      id: "b1",
      parentId: "e3",
      timestamp: "2026-01-01T00:00:03.500Z",
      message: { role: "user", content: [{ type: "text", text: "branch question" }] },
    },
    {
      type: "message",
      id: "b2",
      parentId: "b1",
      timestamp: "2026-01-01T00:00:03.600Z",
      message: { role: "assistant", content: [{ type: "text", text: "branch answer" }] },
    },
    {
      type: "message",
      id: "e4",
      parentId: "e3r",
      timestamp: "2026-01-01T00:00:04.000Z",
      message: { role: "assistant", content: [{ type: "text", text: "final pi answer" }] },
    },
    {
      type: "compaction",
      id: "e5",
      parentId: "e4",
      timestamp: "2026-01-01T00:00:05.000Z",
      summary: "pi compaction summary",
    },
  ];
  writeFileSync(mainPath, lines.map((line) => JSON.stringify(line)).join("\n") + "\n");
  writeFileSync(
    join(projectDir, "subagent-artifacts", "run1234_delegate_meta.json"),
    JSON.stringify({ runId: "run1234", agent: "delegate", task: "Do nested work", exitCode: 0 }),
  );
  const nestedPath = join(
    projectDir,
    "2026-01-01T00-00-00-000Z_sess-pi-1",
    "run1234",
    "run-0",
    "2026-01-01T00-00-06-000Z_sess-pi-sub.jsonl",
  );
  const nestedLines = [
    {
      type: "session",
      version: 3,
      id: "sess-pi-sub",
      timestamp: "2026-01-01T00:00:06.000Z",
      cwd: "/Users/demo/code/pi-demo",
    },
    {
      type: "model_change",
      id: "s0",
      parentId: null,
      timestamp: "2026-01-01T00:00:06.000Z",
      provider: "prov",
      modelId: "pi-model",
    },
    {
      type: "message",
      id: "s1",
      parentId: "s0",
      timestamp: "2026-01-01T00:00:07.000Z",
      message: { role: "user", content: [{ type: "text", text: "nested subagent task" }] },
    },
    {
      type: "message",
      id: "s2",
      parentId: "s1",
      timestamp: "2026-01-01T00:00:08.000Z",
      message: { role: "assistant", content: [{ type: "text", text: "nested subagent answer" }] },
    },
  ];
  writeFileSync(nestedPath, nestedLines.map((line) => JSON.stringify(line)).join("\n") + "\n");
  return mainPath;
}

export function createJcodeFixture(root: string): string {
  mkdirSync(root, { recursive: true });
  const rootId = "session_jcode_root_1";
  const childId = "session_jcode_child_1";
  const projectDir = "/Users/demo/code/jcode-demo";
  const baseTs = "2026-01-01T00:00:00.000Z";
  const snapshot = {
    id: rootId,
    parent_id: null,
    title: "Jcode Demo",
    created_at: baseTs,
    updated_at: baseTs,
    messages: [
      {
        id: "jm_sys",
        role: "user",
        display_role: "system",
        content: [{ type: "text", text: "jcode system context" }],
        timestamp: "2026-01-01T00:00:01.000Z",
      },
      {
        id: "jm_user",
        role: "user",
        content: [
          { type: "text", text: "hello jcode needle" },
          { type: "image", media_type: "image/png", data: TINY_PNG_BASE64 },
        ],
        timestamp: "2026-01-01T00:00:02.000Z",
      },
      {
        id: "jm_assistant",
        role: "assistant",
        content: [
          { type: "reasoning", text: "jcode reasoning" },
          { type: "text", text: "jcode answer text" },
          { type: "tool_use", id: "call_j1", name: "bash", input: { command: "ls" } },
          { type: "tool_use", id: "call_j2", name: "bash", input: { command: "false" } },
        ],
        timestamp: "2026-01-01T00:00:03.000Z",
        token_usage: {
          input_tokens: 10,
          output_tokens: 5,
          cache_read_input_tokens: 2,
        },
      },
      {
        id: "jm_tool",
        role: "user",
        content: [
          { type: "tool_result", tool_use_id: "call_j1", content: "tool out jcode" },
          {
            type: "tool_result",
            tool_use_id: "call_j2",
            content: "error jcode",
            is_error: true,
          },
        ],
        timestamp: "2026-01-01T00:00:04.000Z",
      },
    ],
    compaction: {
      summary_text: "jcode compaction summary",
      covers_up_to_turn: 1,
      original_turn_count: 1,
      compacted_count: 2,
    },
    working_dir: projectDir,
    model: "jcode-model",
    provider_key: "jcode-prov",
    status: "Closed",
    short_name: "jcode-demo",
  };
  const rootPath = join(root, `${rootId}.json`);
  writeFileSync(rootPath, JSON.stringify(snapshot));
  const journalPath = join(root, `${rootId}.journal.jsonl`);
  writeFileSync(
    journalPath,
    JSON.stringify({
      meta: {
        title: "Jcode Demo Updated",
        updated_at: "2026-01-01T00:00:10.000Z",
        working_dir: projectDir,
        model: "jcode-model",
        provider_key: "jcode-prov",
        status: "Closed",
        short_name: "jcode-demo",
      },
      append_messages: [
        {
          id: "jm_tail",
          role: "assistant",
          content: [{ type: "text", text: "journal tail jcode" }],
          timestamp: "2026-01-01T00:00:10.000Z",
        },
      ],
    }) + "\n",
  );
  writeFileSync(
    join(root, `${childId}.json`),
    JSON.stringify({
      id: childId,
      parent_id: rootId,
      title: "Jcode Sub",
      created_at: "2026-01-01T00:00:05.000Z",
      updated_at: "2026-01-01T00:00:06.000Z",
      messages: [
        {
          id: "jc_u",
          role: "user",
          content: [{ type: "text", text: "nested jcode task" }],
          timestamp: "2026-01-01T00:00:05.000Z",
        },
        {
          id: "jc_a",
          role: "assistant",
          content: [{ type: "text", text: "nested jcode answer" }],
          timestamp: "2026-01-01T00:00:06.000Z",
        },
      ],
      model: "jcode-model",
      provider_key: "jcode-prov",
      status: "Closed",
    }),
  );
  return rootPath;
}

export function createClaudeFixture(root: string): string {
  const sessionId = "sess-claude-1";
  const cwd = "/Users/demo/code/claude-demo";
  const projectDir = join(root, "-Users-demo-code-claude-demo");
  const subagentsDir = join(projectDir, sessionId, "subagents");
  mkdirSync(subagentsDir, { recursive: true });
  const base = {
    isSidechain: false,
    userType: "external",
    cwd,
    sessionId,
    version: "1.0.0",
    gitBranch: "main",
  };
  const lines: unknown[] = [
    {
      type: "summary",
      summary: "Claude Demo Session",
      leafUuid: "u1",
      sessionId,
    },
    {
      ...base,
      parentUuid: null,
      type: "user",
      message: {
        role: "user",
        content: [
          { type: "text", text: "hello claude needle" },
          {
            type: "image",
            source: { type: "base64", media_type: "image/png", data: TINY_PNG_BASE64 },
          },
        ],
      },
      uuid: "u1",
      timestamp: "2026-01-01T00:00:01.000Z",
    },
    {
      ...base,
      parentUuid: "u1",
      type: "assistant",
      message: {
        id: "msg_claude_1",
        type: "message",
        role: "assistant",
        model: "claude-sonnet-4-20250514",
        content: [
          {
            type: "thinking",
            thinking: "claude reasoning",
            signature: "signature-secret",
          },
          { type: "text", text: "claude answer text" },
          { type: "tool_use", id: "toolu_1", name: "Bash", input: { command: "ls" } },
        ],
        stop_reason: null,
        usage: {
          input_tokens: 10,
          output_tokens: 5,
          cache_creation_input_tokens: 3,
          cache_read_input_tokens: 2,
        },
      },
      requestId: "req_1",
      costUSD: 0.05,
      uuid: "u2",
      timestamp: "2026-01-01T00:00:02.000Z",
    },
    {
      ...base,
      parentUuid: "u2",
      type: "assistant",
      message: {
        id: "msg_claude_1",
        type: "message",
        role: "assistant",
        model: "claude-sonnet-4-20250514",
        content: [
          { type: "tool_use", id: "toolu_2", name: "Read", input: { file_path: "/tmp/a.txt" } },
        ],
        usage: {
          input_tokens: 10,
          output_tokens: 8,
          cache_creation_input_tokens: 3,
          cache_read_input_tokens: 2,
        },
      },
      requestId: "req_1",
      uuid: "u2b",
      timestamp: "2026-01-01T00:00:02.500Z",
    },
    {
      ...base,
      parentUuid: "u2b",
      type: "user",
      message: {
        role: "user",
        content: [
          {
            type: "tool_result",
            tool_use_id: "toolu_1",
            content: "tool out claude",
            is_error: false,
          },
          {
            type: "tool_result",
            tool_use_id: "toolu_2",
            content: "error claude",
            is_error: true,
          },
        ],
      },
      uuid: "u3",
      timestamp: "2026-01-01T00:00:03.000Z",
    },
    {
      ...base,
      parentUuid: "u3",
      type: "user",
      message: { role: "user", content: [{ type: "text", text: "branch claude question" }] },
      uuid: "b1",
      timestamp: "2026-01-01T00:00:03.500Z",
    },
    {
      ...base,
      parentUuid: "b1",
      type: "assistant",
      message: {
        id: "msg_claude_branch",
        role: "assistant",
        model: "claude-sonnet-4-20250514",
        content: [{ type: "text", text: "branch claude answer" }],
      },
      uuid: "b2",
      timestamp: "2026-01-01T00:00:03.600Z",
    },
    {
      ...base,
      parentUuid: "u3",
      type: "assistant",
      message: {
        id: "msg_claude_2",
        role: "assistant",
        model: "claude-sonnet-4-20250514",
        content: [{ type: "text", text: "final claude answer" }],
      },
      uuid: "u4",
      timestamp: "2026-01-01T00:00:04.000Z",
    },
    {
      ...base,
      parentUuid: "u4",
      type: "system",
      subtype: "compact_boundary",
      content: "Conversation compacted",
      compactMetadata: { trigger: "auto", preTokens: 1234 },
      uuid: "u5",
      timestamp: "2026-01-01T00:00:05.000Z",
    },
    {
      ...base,
      isSidechain: true,
      agentId: "embedded1",
      parentUuid: null,
      type: "user",
      message: { role: "user", content: [{ type: "text", text: "embedded claude task" }] },
      uuid: "e1",
      timestamp: "2026-01-01T00:00:06.000Z",
    },
    {
      ...base,
      isSidechain: true,
      agentId: "embedded1",
      parentUuid: "e1",
      type: "assistant",
      message: {
        id: "msg_claude_embedded",
        role: "assistant",
        model: "claude-sonnet-4-20250514",
        content: [{ type: "text", text: "embedded claude answer" }],
      },
      uuid: "e2",
      timestamp: "2026-01-01T00:00:06.100Z",
    },
  ];
  const mainPath = join(projectDir, `${sessionId}.jsonl`);
  writeFileSync(mainPath, lines.map((line) => JSON.stringify(line)).join("\n") + "\n");

  const subagentPath = join(subagentsDir, "agent-subagent1.jsonl");
  const subLines = [
    {
      ...base,
      isSidechain: true,
      agentId: "subagent1",
      parentUuid: null,
      type: "user",
      message: { role: "user", content: [{ type: "text", text: "nested claude task" }] },
      uuid: "s1",
      timestamp: "2026-01-01T00:00:07.000Z",
    },
    {
      ...base,
      isSidechain: true,
      agentId: "subagent1",
      parentUuid: "s1",
      type: "assistant",
      message: {
        id: "msg_claude_sub",
        role: "assistant",
        model: "claude-sonnet-4-20250514",
        content: [{ type: "text", text: "nested claude answer" }],
      },
      uuid: "s2",
      timestamp: "2026-01-01T00:00:08.000Z",
    },
  ];
  writeFileSync(subagentPath, subLines.map((line) => JSON.stringify(line)).join("\n") + "\n");
  writeFileSync(
    join(subagentsDir, "agent-subagent1.meta.json"),
    JSON.stringify({ agentType: "Explore", description: "Do nested claude work" }),
  );
  return mainPath;
}

export function createCodexFixture(root: string): string {
  const sessionId = "0199aaaa-0000-7000-8000-000000000001";
  const cwd = "/Users/demo/code/codex-demo";
  const dir = join(root, "2026", "01", "01");
  mkdirSync(dir, { recursive: true });
  const filePath = join(dir, `rollout-2026-01-01T00-00-00-${sessionId}.jsonl`);
  let second = 0;
  const ts = () => `2026-01-01T00:00:${String(second++).padStart(2, "0")}.000Z`;
  const lines: unknown[] = [
    {
      timestamp: ts(),
      type: "session_meta",
      payload: {
        id: sessionId,
        timestamp: "2026-01-01T00:00:00.000Z",
        cwd,
        originator: "codex-tui",
        cli_version: "0.1.0",
        source: "cli",
        model_provider: "openai",
        git: { branch: "main", commit_hash: "abc123" },
        instructions: "be helpful",
      },
    },
    {
      timestamp: ts(),
      type: "turn_context",
      payload: { cwd, model: "gpt-5-codex", approval_policy: "on-request" },
    },
    {
      timestamp: ts(),
      type: "response_item",
      payload: {
        type: "message",
        role: "user",
        content: [
          { type: "input_text", text: "hello codex needle" },
          {
            type: "input_image",
            image_url: `data:image/png;base64,${TINY_PNG_BASE64}`,
          },
        ],
      },
    },
    {
      timestamp: ts(),
      type: "response_item",
      payload: {
        type: "reasoning",
        summary: [{ type: "summary_text", text: "codex reasoning" }],
        encrypted_content: "encrypted-secret",
      },
    },
    {
      timestamp: ts(),
      type: "response_item",
      payload: {
        type: "message",
        role: "assistant",
        content: [{ type: "output_text", text: "codex answer text" }],
      },
    },
    {
      timestamp: ts(),
      type: "response_item",
      payload: {
        type: "function_call",
        name: "shell_command",
        arguments: JSON.stringify({ command: ["bash", "-lc", "ls"] }),
        call_id: "call_c1",
      },
    },
    {
      timestamp: ts(),
      type: "response_item",
      payload: {
        type: "function_call_output",
        call_id: "call_c1",
        output: "tool out codex",
      },
    },
    {
      timestamp: ts(),
      type: "event_msg",
      payload: {
        type: "token_count",
        info: {
          last_token_usage: {
            input_tokens: 10,
            cached_input_tokens: 2,
            output_tokens: 5,
            reasoning_output_tokens: 1,
            total_tokens: 15,
          },
          model_context_window: 200000,
        },
      },
    },
    {
      timestamp: ts(),
      type: "response_item",
      payload: {
        type: "custom_tool_call",
        name: "apply_patch",
        input: "*** Begin Patch\n*** End Patch",
        call_id: "call_c2",
      },
    },
    {
      timestamp: ts(),
      type: "response_item",
      payload: {
        type: "custom_tool_call_output",
        call_id: "call_c2",
        output: "patch ok",
      },
    },
    {
      timestamp: ts(),
      type: "response_item",
      payload: {
        type: "message",
        role: "assistant",
        content: [{ type: "output_text", text: "final codex answer" }],
      },
    },
    {
      timestamp: ts(),
      type: "event_msg",
      payload: { type: "user_message", message: "hello codex needle" },
    },
    {
      timestamp: ts(),
      type: "event_msg",
      payload: { type: "agent_message", message: "final codex answer" },
    },
    {
      timestamp: ts(),
      type: "compacted",
      payload: { message: "codex compaction summary" },
    },
  ];
  writeFileSync(filePath, lines.map((line) => JSON.stringify(line)).join("\n") + "\n");
  return filePath;
}
