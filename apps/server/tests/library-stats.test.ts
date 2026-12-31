import { describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { join } from "node:path";

import type { DecodedPack } from "../src/core/ports";
import type {
  CanonicalMessage,
  CanonicalPart,
  CanonicalProject,
  CanonicalSession,
  JsonObject,
} from "../src/core/types";
import { sha256Hex } from "../src/core/util";
import { buildManifest } from "../src/export/manifest";
import { createHandler } from "../src/app";
import { DrizzleLibraryStore } from "../src/library/store";
import { normalizeModelKey } from "../src/library/stats";
import { makeTempDir } from "./helpers";

const VENDOR = "opencode-v1";

type SessionSpec = {
  id: string;
  logicalId?: string;
  title?: string;
  messages: CanonicalMessage[];
  createdAt?: string;
  updatedAt?: string;
};

function message(
  id: string,
  ordinal: number,
  role: string,
  createdAt: string,
  parts: CanonicalPart[],
  extra: { modelId?: string | null; providerId?: string | null } = {},
): CanonicalMessage {
  return {
    type: "message",
    id,
    parentId: null,
    ordinal,
    role,
    kind: "message",
    modelId: extra.modelId ?? null,
    providerId: extra.providerId ?? null,
    createdAt,
    updatedAt: createdAt,
    parts,
  };
}

function makePack(
  sessions: SessionSpec[],
  seed = 1,
): DecodedPack {
  const manifest = buildManifest({
    profile: "readable",
    container: "zip",
    scope: "library",
    vendors: [VENDOR],
    sourceKind: "sqlite",
    projects: [
      {
        id: "p1",
        name: "Proj",
        worktree: "/tmp/proj",
        sessionCount: sessions.length,
      },
    ],
    sessions: sessions.map((spec) => ({
      id: spec.id,
      projectId: "p1",
      parentId: null,
      title: spec.title ?? spec.id,
      vendor: VENDOR,
      path: `sessions/${spec.id}.jsonl`,
      messageCount: spec.messages.length,
      eventCount: 0,
      createdAt: spec.createdAt ?? "2026-01-01T00:00:00.000Z",
      updatedAt: spec.updatedAt ?? "2026-01-01T00:00:00.000Z",
    })),
    assets: [],
  });
  const project: CanonicalProject = {
    id: "p1",
    name: "Proj",
    worktree: "/tmp/proj",
    iconColor: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    logicalId: "proj-1",
  };
  const map = new Map<
    string,
    {
      session: CanonicalSession;
      events: [];
      messages: CanonicalMessage[];
    }
  >();
  for (const spec of sessions) {
    const session: CanonicalSession = {
      type: "session",
      id: spec.id,
      projectId: "p1",
      parentId: null,
      title: spec.title ?? spec.id,
      directory: "/tmp/proj",
      createdAt: spec.createdAt ?? "2026-01-01T00:00:00.000Z",
      updatedAt: spec.updatedAt ?? "2026-01-01T00:00:00.000Z",
      vendor: VENDOR,
      logicalId: spec.logicalId ?? `${VENDOR}:${spec.id}`,
    };
    map.set(spec.id, { session, events: [], messages: spec.messages });
  }
  return {
    manifest,
    projects: [project],
    sessions: map,
    assets: new Map(),
    rawHash: sha256Hex(new Uint8Array([seed])),
    byteSize: 100,
  };
}

function setup() {
  const dir = makeTempDir("ocv-stats-");
  const library = new DrizzleLibraryStore(join(dir, "library.sqlite"));
  return { library, dir };
}

function dayOffset(days: number): string {
  const now = new Date();
  const dayStart = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return new Date(dayStart - days * 86_400_000).toISOString().slice(0, 10);
}

function timestampOnDay(day: string, hour = 12): string {
  return `${day}T${String(hour).padStart(2, "0")}:00:00.000Z`;
}

function richPack(seed = 1): DecodedPack {
  const partsWithThinkingAndTool: CanonicalPart[] = [
    { type: "text", id: "t1", text: "hello world needle" },
    { type: "reasoning", id: "r1", text: "deep thinking about this" },
    {
      type: "tool",
      id: "tc1",
      callId: "c1",
      name: "shell",
      input: { cmd: "echo hi" },
      output: { stdout: "hi there" },
    },
  ];
  return makePack(
    [
      {
        id: "s1",
        logicalId: "opencode-v1:s1",
        title: "Alpha",
        messages: [
          message("m1", 0, "user", "2026-01-02T10:00:00.000Z", [
            { type: "text", id: "u1", text: "needle alpha hello world" },
          ]),
          message(
            "m2",
            1,
            "assistant",
            "2026-01-02T10:05:00.000Z",
            partsWithThinkingAndTool,
            { modelId: "openai/gpt-4o-2024-08-06", providerId: "openai" },
          ),
          message(
            "m3",
            2,
            "assistant",
            "2026-01-03T11:00:00.000Z",
            [
              { type: "text", id: "a2", text: "final answer needle" },
              { type: "reasoning", id: "r2", text: "second thought" },
            ],
            { modelId: "gpt-4o", providerId: "azure" },
          ),
        ],
      },
    ],
    seed,
  );
}

describe("model normalization", () => {
  test("normalizes across providers, snapshots, aliases and dates", () => {
    expect(normalizeModelKey("openai/gpt-4o-2024-08-06")).toBe("gpt-4o");
    expect(normalizeModelKey("GPT-4o")).toBe("gpt-4o");
    expect(normalizeModelKey("azure/gpt-4o-2024-11-20")).toBe("gpt-4o");
    expect(normalizeModelKey("openrouter/anthropic/claude-3-5-sonnet-20241022")).toBe(
      "claude-3.5-sonnet",
    );
    expect(normalizeModelKey("claude-3.5-sonnet")).toBe("claude-3.5-sonnet");
    expect(normalizeModelKey("anthropic/claude-sonnet-4-0")).toBe("claude-sonnet-4");
    expect(normalizeModelKey("models/gemini-1.5-pro-latest")).toBe("gemini-1.5-pro");
    expect(normalizeModelKey("gpt-4o:latest")).toBe("gpt-4o");
  });
});

describe("pre-clean session stats and analytics", () => {
  test("captures pre-clean stats at import, survives pruning, and is removed on delete", async () => {
    const { library } = setup();
    try {
      const imported = await library.importDecodedPack(richPack(), "rich.mbsksacc");
      const sessionId = `${imported.pack.id}:ses:s1`;
      const before = await library.getAnalytics();
      expect(before.totals.totalChats).toBe(1);
      expect(before.totals.prompts).toBe(1);
      expect(before.totals.messages).toBe(3);
      expect(before.totals.words).toBeGreaterThan(0);
      expect(before.totals.estimatedTokens).toBeGreaterThan(0);
      expect(before.totals.thinkingWords).toBeGreaterThan(0);
      expect(before.totals.thinkingTokens).toBeGreaterThan(0);
      expect(before.totals.thinkingEvents).toBe(2);
      expect(before.totals.toolCallCount).toBe(1);
      expect(before.totals.toolWords).toBeGreaterThan(0);
      expect(before.totals.toolTokens).toBeGreaterThan(0);
      expect(before.totals.loopCount).toBe(1);
      expect(before.models).toHaveLength(1);
      expect(before.models[0].key).toBe("gpt-4o");
      expect(before.models[0].messages).toBe(2);
      expect(before.models[0].providers.map((p) => p.provider).sort()).toEqual([
        "azure",
        "openai",
      ]);
      expect(before.providers.map((p) => p.provider).sort()).toEqual(["azure", "openai"]);

      const pruned = await library.pruneLibraryParts({
        classes: ["thinking", "tool_call", "tool_output"],
        scope: { sessionIds: [sessionId] },
      });
      expect(pruned.prunedParts).toBeGreaterThan(0);

      const after = await library.getAnalytics();
      expect(after.totals.thinkingWords).toBe(before.totals.thinkingWords);
      expect(after.totals.thinkingTokens).toBe(before.totals.thinkingTokens);
      expect(after.totals.thinkingEvents).toBe(before.totals.thinkingEvents);
      expect(after.totals.toolCallCount).toBe(before.totals.toolCallCount);
      expect(after.totals.toolWords).toBe(before.totals.toolWords);
      expect(after.totals.words).toBe(before.totals.words);

      const deleted = await library.deleteLibrarySession(sessionId);
      expect(deleted.deleted).toBe(1);
      const none = await library.getAnalytics();
      expect(none.totals.totalChats).toBe(0);
      expect(none.totals.messages).toBe(0);
      expect(none.activity).toEqual([]);
      expect(none.models).toEqual([]);
      const db = new Database(library.dbPath, { readonly: true });
      const statsRow = db.query("SELECT COUNT(*) AS count FROM session_stats").get() as {
        count: number;
      };
      const activityRow = db.query("SELECT COUNT(*) AS count FROM session_activity").get() as {
        count: number;
      };
      db.close();
      expect(statsRow.count).toBe(0);
      expect(activityRow.count).toBe(0);
    } finally {
      library.close();
    }
  });

  test("backfills missing stats lazily on analytics request", async () => {
    const { library } = setup();
    try {
      const imported = await library.importDecodedPack(richPack(2), "backfill.mbsksacc");
      const sessionId = `${imported.pack.id}:ses:s1`;
      const db = new Database(library.dbPath);
      db.query("DELETE FROM session_stats WHERE session_id = ?").run(sessionId);
      db.query("DELETE FROM session_activity WHERE session_id = ?").run(sessionId);
      db.close();
      const analytics = await library.getAnalytics();
      expect(analytics.totals.totalChats).toBe(1);
      expect(analytics.totals.thinkingEvents).toBe(2);
      expect(analytics.totals.toolCallCount).toBe(1);
    } finally {
      library.close();
    }
  });

  test("aggregates activity days, range filters, and streaks", async () => {
    const { library } = setup();
    try {
      const days = [
        dayOffset(10),
        dayOffset(9),
        dayOffset(8),
        dayOffset(1),
        dayOffset(0),
      ];
      const messages = days.map((day, index) =>
        message(
          `m${index}`,
          index,
          "user",
          timestampOnDay(day),
          [{ type: "text", id: `t${index}`, text: "one two three" }],
        ),
      );
      await library.importDecodedPack(
        makePack(
          [
            {
              id: "s-activity",
              logicalId: "opencode-v1:s-activity",
              createdAt: timestampOnDay(days[0]),
              updatedAt: timestampOnDay(days[days.length - 1]),
              messages,
            },
          ],
          3,
        ),
        "activity.mbsksacc",
      );
      const analytics = await library.getAnalytics();
      expect(analytics.totals.activeDays).toBe(5);
      expect(analytics.totals.longestStreak).toBe(3);
      expect(analytics.totals.currentStreak).toBe(2);
      expect(analytics.totals.prompts).toBe(5);
      expect(analytics.totals.messages).toBe(5);
      expect(analytics.activity.map((entry) => entry.date)).toEqual(days);
      for (const entry of analytics.activity) {
        expect(entry.messages).toBe(1);
        expect(entry.prompts).toBe(1);
        expect(entry.words).toBe(3);
        expect(entry.tokens).toBeGreaterThan(0);
      }
      const ranged = await library.getAnalytics({
        from: days[days.length - 2],
        to: days[days.length - 1],
      });
      expect(ranged.totals.activeDays).toBe(2);
      expect(ranged.totals.messages).toBe(2);
      expect(ranged.totals.prompts).toBe(2);
      expect(ranged.activity).toHaveLength(2);
    } finally {
      library.close();
    }
  });
});

describe("archive and list search behavior", () => {
  test("archive marks store and HTTP endpoints", async () => {
    const { library } = setup();
    try {
      const handler = createHandler({ store: library, library, fullMode: true });
      const empty = await (await handler(new Request("http://localhost/api/library/archive"))).json();
      expect(empty.marks).toEqual([]);

      const posted = await handler(
        new Request("http://localhost/api/library/archive", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ kind: "provider", ref: "openai", archived: true }),
        }),
      );
      expect(posted.status).toBe(200);
      const postedBody = await posted.json();
      expect(postedBody.marks).toHaveLength(1);
      expect(postedBody.marks[0].kind).toBe("provider");
      expect(postedBody.marks[0].ref).toBe("openai");
      expect(postedBody.marks[0].archivedAt).toBeTruthy();

      const addedProject = await library.setArchiveMark("project", "proj-1", true);
      expect(addedProject).toHaveLength(2);
      const folder = await library.setArchiveMark("folder", "/tmp/proj", true);
      expect(folder).toHaveLength(3);

      const removed = await handler(
        new Request("http://localhost/api/library/archive", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ kind: "provider", ref: "openai", archived: false }),
        }),
      );
      const removedBody = await removed.json();
      expect(removedBody.marks.map((m: { kind: string }) => m.kind)).toEqual([
        "folder",
        "project",
      ]);

      const bad = await handler(
        new Request("http://localhost/api/library/archive", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ kind: "chat", ref: "x", archived: true }),
        }),
      );
      expect(bad.status).toBe(400);
    } finally {
      library.close();
    }
  });

  test("archived chats remain searchable by default, exclude on includeHidden:false, and filter via is:archived", async () => {
    const { library } = setup();
    try {
      await library.importDecodedPack(
        makePack(
          [
            {
              id: "s1",
              logicalId: "opencode-v1:s1",
              title: "Archived chat",
              messages: [
                message("m1", 0, "user", "2026-01-02T10:00:00.000Z", [
                  { type: "text", id: "t1", text: "hidden needle content" },
                ]),
              ],
            },
            {
              id: "s2",
              logicalId: "opencode-v1:s2",
              title: "Visible chat",
              messages: [
                message("m2", 0, "user", "2026-01-02T11:00:00.000Z", [
                  { type: "text", id: "t2", text: "visible needle content" },
                ]),
              ],
            },
          ],
          4,
        ),
        "archive-search.mbsksacc",
      );
      const sessions = await library.listSessions();
      const s1 = sessions.find((session) => session.logicalId === "opencode-v1:s1")!;
      const s2 = sessions.find((session) => session.logicalId === "opencode-v1:s2")!;

      const flags = await library.updateSessionFlags!("opencode-v1:s1", {
        archived: true,
      } as never);
      expect(flags.hidden).toBe(true);
      expect(flags.archived).toBe(true);
      const meta = await library.getSessionMetadata!("opencode-v1:s1");
      expect(meta?.archived).toBe(true);
      expect(meta?.hidden).toBe(true);

      const all = await library.searchLibrary({ q: "needle" });
      expect(all.hits.map((hit) => hit.sessionId).sort()).toEqual([s1.id, s2.id].sort());

      const visibleOnly = await library.searchLibrary({ q: "needle", includeHidden: false });
      expect(visibleOnly.total).toBe(1);
      expect(visibleOnly.hits[0].sessionId).toBe(s2.id);

      const archivedOnly = await library.searchLibrary({
        q: "needle",
        tokens: [{ key: "is", value: "archived" } as JsonObject],
      });
      expect(archivedOnly.total).toBe(1);
      expect(archivedOnly.hits[0].sessionId).toBe(s1.id);

      const hiddenAlias = await library.searchLibrary({
        q: "needle",
        tokens: [{ key: "is", value: "hidden" } as JsonObject],
      });
      expect(hiddenAlias.total).toBe(1);
      expect(hiddenAlias.hits[0].sessionId).toBe(s1.id);
    } finally {
      library.close();
    }
  });

  test("list filter matches encoded chat ids and logical session ids", async () => {
    const { library } = setup();
    try {
      await library.importDecodedPack(
        makePack(
          [
            {
              id: "s1",
              logicalId: "opencode-v1:s1",
              messages: [
                message("m1", 0, "user", "2026-01-02T10:00:00.000Z", [
                  { type: "text", id: "t1", text: "list needle one" },
                ]),
              ],
            },
            {
              id: "s2",
              logicalId: "opencode-v1:s2",
              messages: [
                message("m2", 0, "user", "2026-01-02T11:00:00.000Z", [
                  { type: "text", id: "t2", text: "list needle two" },
                ]),
              ],
            },
          ],
          5,
        ),
        "list-search.mbsksacc",
      );
      const sessions = await library.listSessions();
      const s1 = sessions.find((session) => session.logicalId === "opencode-v1:s1")!;
      const s2 = sessions.find((session) => session.logicalId === "opencode-v1:s2")!;
      const listA = await library.createSavedList!({ name: "Encoded List" });
      const listB = await library.createSavedList!({ name: "Logical List" });
      await library.addSavedListItem!(listA.id, {
        kind: "chat",
        chatId: `source-a::${s1.logicalId}`,
        label: "s1",
      });
      await library.addSavedListItem!(listB.id, {
        kind: "chat",
        chatId: s2.logicalId!,
        label: "s2",
      });

      const byListId = await library.searchLibrary({ q: "needle", lists: [listA.id] });
      expect(new Set(byListId.hits.map((hit) => hit.sessionId))).toEqual(new Set([s1.id]));

      const byListName = await library.searchLibrary({
        q: "needle",
        tokens: [{ key: "list", value: "Encoded List" } as JsonObject],
      });
      expect(new Set(byListName.hits.map((hit) => hit.sessionId))).toEqual(new Set([s1.id]));

      const byLogical = await library.searchLibrary({ q: "needle", listIds: [listB.id] });
      expect(new Set(byLogical.hits.map((hit) => hit.sessionId))).toEqual(new Set([s2.id]));

      const missing = await library.searchLibrary({ q: "needle", lists: ["no-such-list"] });
      expect(missing.total).toBe(0);
    } finally {
      library.close();
    }
  });

  test("GET /api/library/analytics returns totals, models, activity and excludes trashed chats", async () => {
    const { library } = setup();
    try {
      const imported = await library.importDecodedPack(richPack(6), "analytics.mbsksacc");
      const sessionId = `${imported.pack.id}:ses:s1`;
      const handler = createHandler({ store: library, library, fullMode: true });
      const response = await handler(
        new Request("http://localhost/api/library/analytics?from=2026-01-01&to=2026-12-31"),
      );
      expect(response.status).toBe(200);
      const body = await response.json();
      expect(body.ok).toBe(true);
      expect(body.totals.totalChats).toBe(1);
      expect(body.totals.toolCallCount).toBe(1);
      expect(body.models[0].key).toBe("gpt-4o");
      expect(body.activity.length).toBeGreaterThan(0);
      expect(body.generatedAt).toBeTruthy();

      await library.updateSessionFlags!(`opencode-v1:s1`, { trashed: true });
      const trashed = await library.getAnalytics();
      expect(trashed.totals.totalChats).toBe(0);
      expect(trashed.activity).toEqual([]);
      // Trashing keeps stats rows; deletion cascades.
      await library.updateSessionFlags!(`opencode-v1:s1`, { trashed: false });
      const restored = await library.getAnalytics();
      expect(restored.totals.totalChats).toBe(1);
      expect(sessionId).toBeTruthy();
    } finally {
      library.close();
    }
  });
});
