import { describe, expect, test } from "bun:test";
import { join } from "node:path";

import type { LibraryStore, SessionStore } from "../server/core/ports";
import type {
  CanonicalSession,
  EvictionAuditRecord,
  JsonObject,
  LibraryImportPatch,
  LibraryImportRecord,
  Message,
  Project,
  Session,
  SessionEvent,
} from "../server/core/types";
import { collectCanonicalSessionTree } from "../server/export/canonical";
import { DrizzleLibraryStore } from "../server/library/store";
import {
  StreamImportService,
  type StreamImportAppendResult,
  type StreamImportFinalizePatch,
  type StreamImportSessionInput,
} from "../server/library/stream-import";
import { makeTempDir, TINY_PNG_BASE64 } from "./helpers";

const HOUR = 3600000;
const DAY = 86400000;

function makeSession(id: string, updatedAt: number, extra: Partial<Session> = {}): Session {
  return {
    id,
    projectId: "proj-1",
    parentId: null,
    title: `Session ${id}`,
    summary: null,
    directory: "/tmp/proj",
    vendor: "fake-vendor",
    createdAt: updatedAt - HOUR,
    updatedAt,
    ...extra,
  };
}

function makeMessage(
  sessionId: string,
  id: string,
  ordinal: number,
  role: string,
  parts: Message["parts"],
  extra: Partial<Message> = {},
): Message {
  return {
    id,
    sessionId,
    parentId: null,
    ordinal,
    role,
    kind: "message",
    createdAt: 1_000,
    updatedAt: 1_000,
    parts,
    ...extra,
  };
}

type FakeSourceOptions = {
  sessions: Session[];
  children?: Record<string, Session[]>;
  transcripts?: Record<string, Message[]>;
  events?: Record<string, SessionEvent[]>;
  projects?: Project[];
  evict?: boolean;
};

function fakeSource(options: FakeSourceOptions) {
  const sessions = [...options.sessions];
  const children = options.children ?? {};
  const transcripts = options.transcripts ?? {};
  const events = options.events ?? {};
  const projects = options.projects ?? [
    {
      id: "proj-1",
      name: "Project One",
      worktree: "/tmp/proj",
      iconColor: null,
      createdAt: 1_000,
      updatedAt: 2_000,
    },
  ];
  const evictCalls: Array<{ ids: string[]; includeSubagents?: boolean }> = [];
  const store: SessionStore = {
    id: "fake-vendor",
    label: "Fake vendor",
    source: { kind: "sqlite", path: "/tmp/fake.db" },
    capabilities: {
      read: true,
      write: false,
      delete: false,
      search: true,
      subagents: true,
      toolCalls: true,
      images: false,
      events: true,
      vacuum: false,
      checkpoint: false,
      live: false,
      evict: options.evict !== false,
    },
    async listProjects(): Promise<Project[]> {
      return projects;
    },
    async getProject(id: string): Promise<Project | null> {
      return projects.find((p) => p.id === id) ?? null;
    },
    async listProjectSessions(): Promise<{ total: number; sessions: Session[] }> {
      return { total: sessions.length, sessions };
    },
    async searchSessions(): Promise<{ total: number; sessions: Session[] }> {
      return { total: sessions.length, sessions };
    },
    async listSessions(): Promise<Session[]> {
      return [...sessions];
    },
    async getSession(id: string): Promise<Session | null> {
      return sessions.find((s) => s.id === id) ?? null;
    },
    async getTranscript(sessionId: string): Promise<Message[]> {
      return transcripts[sessionId] ?? [];
    },
    async listSubagents(sessionId: string): Promise<Session[]> {
      return children[sessionId] ?? [];
    },
    async listEvents(sessionId: string): Promise<SessionEvent[]> {
      return events[sessionId] ?? [];
    },
    ...(options.evict !== false
      ? {
          async evictSessions(
            ids: string[],
            opts?: { includeSubagents?: boolean },
          ): Promise<{ evicted: string[]; failed: Array<{ sessionId: string; error: string }> }> {
            evictCalls.push({ ids: [...ids], includeSubagents: opts?.includeSubagents });
            const evicted: string[] = [];
            for (const id of ids) {
              const index = sessions.findIndex((s) => s.id === id);
              if (index < 0) {
                continue;
              }
              sessions.splice(index, 1);
              evicted.push(id);
              if (opts?.includeSubagents !== false) {
                const childList = children[id] ?? [];
                for (const child of childList) {
                  const childIndex = sessions.findIndex((s) => s.id === child.id);
                  if (childIndex >= 0) sessions.splice(childIndex, 1);
                }
              }
            }
            return { evicted, failed: [] };
          },
        }
      : {}),
  };
  return {
    store,
    sessions,
    evictCalls,
    hasSession: (id: string) => sessions.some((s) => s.id === id),
  };
}

class FakeStreamLibrary {
  readonly imports = new Map<string, LibraryImportRecord>();
  readonly appended: Array<{ importId: string; input: StreamImportSessionInput }> = [];
  readonly packages = new Map<string, CanonicalSession[]>();
  readonly audits: EvictionAuditRecord[] = [];
  readonly failFor = new Set<string>();
  beginCalls = 0;
  private seq = 0;
  private auditSeq = 0;

  beginImport(input: {
    sourceId?: string;
    vendor: string;
    mode: "copy" | "clear";
    filename?: string;
    options?: JsonObject;
    jobId?: string;
  }): Promise<{ import: LibraryImportRecord; packId: string }> {
    this.beginCalls += 1;
    this.seq += 1;
    const id = `imp-${this.seq}`;
    const packId = `pack-${this.seq}`;
    const now = new Date().toISOString();
    const record: LibraryImportRecord = {
      id,
      sourceId: input.sourceId ?? null,
      vendor: input.vendor,
      mode: input.mode,
      status: "running",
      createdAt: now,
      startedAt: now,
      completedAt: null,
      jobId: input.jobId ?? null,
      packId,
      totalCount: 0,
      importedCount: 0,
      failedCount: 0,
      skippedCount: 0,
      attemptCount: 0,
      options: input.options ?? {},
      optionsJson: JSON.stringify(input.options ?? {}),
      error: null,
      errorJson: null,
      result: null,
      resultJson: null,
      updatedAt: now,
    };
    this.imports.set(id, record);
    this.packages.set(packId, []);
    return Promise.resolve({ import: record, packId });
  }

  appendImportSession(
    importId: string,
    input: StreamImportSessionInput,
  ): Promise<StreamImportAppendResult> {
    if (this.failFor.has(input.session.id)) {
      return Promise.reject(new Error(`append failed for ${input.session.id}`));
    }
    const record = this.imports.get(importId);
    if (!record) return Promise.reject(new Error(`missing import ${importId}`));
    const already = this.appended.some(
      (row) => row.importId === importId && row.input.session.id === input.session.id,
    );
    const partCount = input.messages.reduce((sum, msg) => sum + msg.parts.length, 0);
    if (already) {
      return Promise.resolve({
        sessionId: input.session.id,
        logicalId: input.session.logicalId ?? `${input.session.vendor}:${input.session.id}`,
        messageCount: input.messages.length,
        partCount,
        assetCount: input.assets?.size ?? 0,
        skipped: true,
      });
    }
    this.appended.push({ importId, input });
    this.packages.get(record.packId ?? "")?.push(input.session);
    return Promise.resolve({
      sessionId: input.session.id,
      logicalId: input.session.logicalId ?? `${input.session.vendor}:${input.session.id}`,
      messageCount: input.messages.length,
      partCount,
      assetCount: input.assets?.size ?? 0,
      skipped: false,
    });
  }

  finalizeImport(importId: string, patch: StreamImportFinalizePatch): Promise<LibraryImportRecord> {
    const record = this.imports.get(importId);
    if (!record) return Promise.reject(new Error(`missing import ${importId}`));
    record.status = patch.status;
    record.importedCount = patch.importedCount;
    record.failedCount = patch.failedCount;
    record.skippedCount = patch.skippedCount;
    record.totalCount = patch.totalCount;
    record.errorJson = patch.errorJson ?? null;
    record.resultJson = patch.resultJson ?? null;
    record.result = patch.resultJson ?? null;
    record.completedAt = patch.completedAt ?? new Date().toISOString();
    record.updatedAt = record.completedAt;
    this.imports.set(importId, record);
    return Promise.resolve(record);
  }

  getImport(importId: string): Promise<LibraryImportRecord | null> {
    return Promise.resolve(this.imports.get(importId) ?? null);
  }

  getImportPackId(importId: string): Promise<string | null> {
    return Promise.resolve(this.imports.get(importId)?.packId ?? null);
  }

  updateImport(importId: string, patch: LibraryImportPatch): Promise<LibraryImportRecord | null> {
    const record = this.imports.get(importId);
    if (!record) return Promise.resolve(null);
    Object.assign(record, patch);
    record.updatedAt = new Date().toISOString();
    return Promise.resolve(record);
  }

  createEvictionAudit(
    audit: Omit<EvictionAuditRecord, "id" | "startedAt"> & { startedAt?: string },
  ): Promise<EvictionAuditRecord> {
    this.auditSeq += 1;
    const created: EvictionAuditRecord = {
      ...audit,
      id: `audit-${this.auditSeq}`,
      startedAt: audit.startedAt ?? new Date().toISOString(),
    };
    this.audits.push(created);
    return Promise.resolve(created);
  }

  updateEvictionAudit(
    id: string,
    patch: Partial<EvictionAuditRecord>,
  ): Promise<EvictionAuditRecord | null> {
    const index = this.audits.findIndex((a) => a.id === id);
    if (index < 0) return Promise.resolve(null);
    this.audits[index] = { ...this.audits[index], ...patch };
    return Promise.resolve(this.audits[index]);
  }

  asLibrary(): LibraryStore {
    return this as unknown as LibraryStore;
  }
}

function buildFixture(now: number) {
  const sub = makeSession("s-old-sub", now - 10 * DAY, { parentId: "s-old" });
  const sessions = [
    makeSession("s-recent", now - 2 * HOUR),
    makeSession("s-mid", now - 3 * DAY),
    makeSession("s-old", now - 10 * DAY),
    makeSession("s-active", now - 1 * HOUR, { status: "active" }),
  ];
  const transcripts: Record<string, Message[]> = {
    "s-recent": [
      makeMessage("s-recent", "m-r1", 0, "user", [
        { type: "text", id: "p-r1", text: "recent hello" },
        {
          type: "file",
          id: "p-r2",
          filename: "pixel.png",
          mime: "image/png",
          url: `data:image/png;base64,${TINY_PNG_BASE64}`,
        } as Message["parts"][number],
      ]),
      makeMessage("s-recent", "m-r2", 1, "assistant", [
        { type: "reasoning", id: "p-r3", text: "secret reasoning" },
        { type: "text", id: "p-r4", text: "recent answer" },
      ]),
    ],
    "s-mid": [makeMessage("s-mid", "m-m1", 0, "user", [{ type: "text", id: "p-m1", text: "mid" }])],
    "s-old": [
      makeMessage("s-old", "m-o1", 0, "user", [{ type: "text", id: "p-o1", text: "old root" }]),
    ],
    "s-old-sub": [
      makeMessage("s-old-sub", "m-s1", 0, "user", [
        { type: "text", id: "p-s1", text: "old subagent" },
      ]),
    ],
    "s-active": [
      makeMessage("s-active", "m-a1", 0, "assistant", [
        { type: "tool", id: "p-a1", callId: "c1", name: "bash", status: "running", input: {} },
      ]),
    ],
  };
  return fakeSource({
    sessions: [...sessions, sub],
    children: { "s-old": [sub] },
    transcripts,
    events: {
      "s-old": [{ id: "ev-o1", sessionId: "s-old", ordinal: 1, kind: "created", createdAt: 1_000, data: {} }],
    },
  });
}

function ids(result: { eligibleRoots: string[] }): string[] {
  return [...result.eligibleRoots].sort();
}

describe("collectCanonicalSessionTree", () => {
  test("collects one session tree with subagents, project and assets", async () => {
    const now = Date.now();
    const source = buildFixture(now);
    const tree = await collectCanonicalSessionTree(source.store, "s-old");
    expect(tree.projects.map((p) => p.id)).toEqual(["proj-1"]);
    expect(tree.entries.map((e) => e.session.id)).toEqual(["s-old", "s-old-sub"]);
    expect(tree.entries[0].events).toHaveLength(1);
    expect(tree.entries[0].messages).toHaveLength(1);
    expect(tree.entries[1].session.parentId).toBe("s-old");

    const withAsset = await collectCanonicalSessionTree(source.store, "s-recent");
    expect(withAsset.assets.size).toBe(1);
    const asset = Array.from(withAsset.assets.values())[0];
    expect(asset.mime).toBe("image/png");
    expect(asset.ext).toBe("png");
    expect(asset.data.byteLength).toBeGreaterThan(0);

    const noSub = await collectCanonicalSessionTree(source.store, "s-old", {
      includeSubagents: false,
    });
    expect(noSub.entries.map((e) => e.session.id)).toEqual(["s-old"]);
  });
});

describe("StreamImportService selection", () => {
  const now = Date.UTC(2026, 5, 15, 12, 0, 0);

  test("filters by previous hours and days, and before hours and days", async () => {
    const source = buildFixture(now);
    const service = new StreamImportService();

    const recent = await service.preflight({
      sourceStore: source.store,
      newerThan: { value: 6, unit: "hours" },
      now,
    });
    expect(ids(recent)).toEqual(["s-recent"]);

    const beforeDays = await service.preflight({
      sourceStore: source.store,
      olderThan: { value: 5, unit: "days" },
      now,
    });
    expect(ids(beforeDays)).toEqual(["s-old"]);

    const beforeHours = await service.preflight({
      sourceStore: source.store,
      olderThan: { value: 48, unit: "hours" },
      now,
    });
    expect(ids(beforeHours)).toEqual(["s-mid", "s-old"]);

    const olderThanDaysAlias = await service.preflight({
      sourceStore: source.store,
      olderThanDays: 5,
      now,
    });
    expect(ids(olderThanDaysAlias)).toEqual(["s-old"]);

    const recentHours = await service.preflight({
      sourceStore: source.store,
      newerThan: { value: 48, unit: "hours" },
      now,
    });
    expect(ids(recentHours)).toEqual(["s-recent"]);

    const none = await service.preflight({ sourceStore: source.store, now });
    expect(ids(none)).toEqual(["s-mid", "s-old", "s-recent"]);
    expect(none.skipped).toContainEqual({ sessionId: "s-active", reason: "active" });
  });

  test("explicit chat selection includes tree counts and skips missing", async () => {
    const source = buildFixture(now);
    const service = new StreamImportService();
    const result = await service.preflight({
      sourceStore: source.store,
      sessionIds: ["s-old", "missing-id"],
      now,
    });
    expect(result.eligibleRoots).toEqual(["s-old"]);
    expect(result.skipped).toContainEqual({ sessionId: "missing-id", reason: "not_found" });
    expect(result.counts.sessions).toBe(2);
    expect(result.counts.messages).toBe(2);
    expect(result.counts.events).toBe(1);
  });

  test("timeBasis created filters by creation time instead of last modified", async () => {
    const source = fakeSource({
      sessions: [
        makeSession("updated-recent-created-old", now - 2 * HOUR, { createdAt: now - 10 * DAY }),
        makeSession("updated-old-created-recent", now - 10 * DAY, { createdAt: now - 2 * HOUR }),
      ],
    });
    const service = new StreamImportService();

    const byUpdated = await service.preflight({
      sourceStore: source.store,
      newerThan: { value: 24, unit: "hours" },
      now,
    });
    expect(ids(byUpdated)).toEqual(["updated-recent-created-old"]);

    const byCreated = await service.preflight({
      sourceStore: source.store,
      newerThan: { value: 24, unit: "hours" },
      timeBasis: "created",
      now,
    });
    expect(ids(byCreated)).toEqual(["updated-old-created-recent"]);
  });

  test("filters by absolute after and before timestamps", async () => {
    const source = buildFixture(now);
    const service = new StreamImportService();

    const range = await service.preflight({
      sourceStore: source.store,
      after: now - 4 * DAY,
      before: now - DAY,
      now,
    });
    expect(ids(range)).toEqual(["s-mid"]);

    const afterOnly = await service.preflight({
      sourceStore: source.store,
      after: now - 4 * DAY,
      now,
    });
    expect(ids(afterOnly)).toEqual(["s-mid", "s-recent"]);

    const beforeOnly = await service.preflight({
      sourceStore: source.store,
      before: now - 4 * DAY,
      now,
    });
    expect(ids(beforeOnly)).toEqual(["s-old"]);
  });

  test("absolute date range respects created time basis", async () => {
    const source = fakeSource({
      sessions: [
        makeSession("updated-recent-created-old", now - HOUR, { createdAt: now - 10 * DAY }),
        makeSession("updated-old-created-recent", now - 10 * DAY, { createdAt: now - HOUR }),
      ],
    });
    const service = new StreamImportService();

    const byUpdated = await service.preflight({
      sourceStore: source.store,
      after: now - 2 * HOUR,
      now,
    });
    expect(ids(byUpdated)).toEqual(["updated-recent-created-old"]);

    const byCreated = await service.preflight({
      sourceStore: source.store,
      after: now - 2 * HOUR,
      timeBasis: "created",
      now,
    });
    expect(ids(byCreated)).toEqual(["updated-old-created-recent"]);
  });
});

describe("StreamImportService execute", () => {
  test("preview makes no mutation", async () => {
    const now = Date.now();
    const source = buildFixture(now);
    const library = new FakeStreamLibrary();
    const service = new StreamImportService({ library: library.asLibrary() });

    const preview = await service.preview({ sourceStore: source.store, now });
    expect(preview.eligibleRoots.length).toBe(3);

    const dryRun = await service.execute({
      sourceStore: source.store,
      dryRun: true,
      now,
    });
    expect(dryRun.status).toBe("dry_run");
    expect(dryRun.ok).toBe(true);
    expect(library.beginCalls).toBe(0);
    expect(library.appended).toHaveLength(0);
    expect(source.evictCalls).toHaveLength(0);
    expect(source.sessions.length).toBe(5);
  });

  test("streams sessions and subagents into the library one chat at a time", async () => {
    const now = Date.now();
    const source = buildFixture(now);
    const library = new FakeStreamLibrary();
    const service = new StreamImportService();
    const progress: Array<{ progress?: number; total?: number }> = [];

    const result = await service.execute({
      sourceStore: source.store,
      library: library.asLibrary(),
      now,
      job: {
        jobId: "job-1",
        async update(patch) {
          progress.push(patch);
        },
        isCanceled: () => false,
        throwIfCanceled: () => {},
      },
    });

    expect(result.status).toBe("completed");
    expect(result.ok).toBe(true);
    expect(result.importId).toBeTruthy();
    expect(result.packId).toBeTruthy();
    expect(result.imported.sort()).toEqual(["s-mid", "s-old", "s-recent"]);
    expect(result.failed).toHaveLength(0);
    expect(result.counts.imported).toBe(3);

    const appendedSessions = library.appended.map((row) => row.input.session.id);
    expect(appendedSessions.sort()).toEqual(["s-mid", "s-old", "s-old-sub", "s-recent"]);
    const oldSub = library.appended.find((row) => row.input.session.id === "s-old-sub");
    expect(oldSub?.input.session.parentId).toBe("s-old");
    expect(oldSub?.input.project?.id).toBe("proj-1");

    const recent = library.appended.find((row) => row.input.session.id === "s-recent");
    expect(recent?.input.messages).toHaveLength(2);
    expect(recent?.input.messages[1].parts).toHaveLength(2);
    expect(recent?.input.assets?.size).toBe(1);
    expect(recent?.input.assets && Array.from(recent.input.assets.values())[0].mime).toBe("image/png");

    const record = library.imports.get(result.importId!);
    expect(record?.status).toBe("completed");
    expect(record?.importedCount).toBe(3);
    expect(record?.packId).toBe(result.packId);
    expect(record?.options.mode).toBe("copy");
    expect(progress.length).toBeGreaterThanOrEqual(3);
    expect(library.packages.get(result.packId!)?.length).toBe(4);
  });

  test("applies cleanup rules per chat", async () => {
    const now = Date.now();
    const source = buildFixture(now);
    const library = new FakeStreamLibrary();
    const service = new StreamImportService();

    const result = await service.execute({
      sourceStore: source.store,
      library: library.asLibrary(),
      sessionIds: ["s-recent"],
      rules: { reasoning: "drop", toolCalls: "keep_full" },
      presetId: "preset-test",
      presetName: "Drop reasoning",
      presetVersion: 2,
      now,
    });

    expect(result.status).toBe("completed");
    expect(result.cleanup).toBeDefined();
    const recent = library.appended.find((row) => row.input.session.id === "s-recent");
    const parts = recent?.input.messages.flatMap((m) => m.parts) ?? [];
    expect(parts.some((part) => part.type === "reasoning")).toBe(false);
    expect(result.import?.options.presetId).toBe("preset-test");
  });

  test("skips thinking, tools and subagents when requested", async () => {
    const now = Date.now();
    const source = fakeSource({
      sessions: [makeSession("s-one", now - HOUR)],
      children: {},
      transcripts: {
        "s-one": [
          makeMessage("s-one", "m1", 0, "assistant", [
            { type: "reasoning", id: "r1", text: "private thoughts" },
            {
              type: "tool",
              id: "t1",
              callId: "call-1",
              name: "bash",
              status: "completed",
              input: { command: "ls" },
              output: "secret output",
            },
            { type: "text", id: "x1", text: "final answer" },
          ]),
        ],
      },
    });
    const library = new FakeStreamLibrary();
    const service = new StreamImportService();

    const result = await service.execute({
      sourceStore: source.store,
      library: library.asLibrary(),
      sessionIds: ["s-one"],
      includeSubagents: false,
      rules: { reasoning: "drop", toolCalls: "drop" },
      now,
    });

    expect(result.status).toBe("completed");
    const appended = library.appended.find((row) => row.input.session.id === "s-one");
    const parts = appended?.input.messages.flatMap((message) => message.parts) ?? [];
    expect(parts.some((part) => part.type === "reasoning")).toBe(false);
    expect(parts.some((part) => part.type === "tool")).toBe(false);
    expect(JSON.stringify(parts)).not.toContain("private thoughts");
    expect(JSON.stringify(parts)).not.toContain("secret output");
    expect(result.cleanup?.operations).toContain("drop_reasoning");
    expect(result.cleanup?.operations).toContain("drop_tool_call");
  });

  test("partial import continues after a per-chat failure", async () => {
    const now = Date.now();
    const source = buildFixture(now);
    const library = new FakeStreamLibrary();
    library.failFor.add("s-mid");
    const service = new StreamImportService();

    const result = await service.execute({
      sourceStore: source.store,
      library: library.asLibrary(),
      now,
    });

    expect(result.status).toBe("partial");
    expect(result.imported.sort()).toEqual(["s-old", "s-recent"]);
    expect(result.failed.map((f) => f.sessionId)).toEqual(["s-mid"]);
    expect(result.failed[0].error).toContain("append failed");
    const record = library.imports.get(result.importId!);
    expect(record?.status).toBe("partial");
    expect(record?.importedCount).toBe(2);
    expect(record?.failedCount).toBe(1);
    expect(library.appended.some((row) => row.input.session.id === "s-mid")).toBe(false);
    expect(library.appended.some((row) => row.input.session.id === "s-old-sub")).toBe(true);
  });

  test("all chats failing finalizes as failed", async () => {
    const now = Date.now();
    const source = buildFixture(now);
    const library = new FakeStreamLibrary();
    library.failFor.add("s-mid");
    library.failFor.add("s-old");
    library.failFor.add("s-recent");
    const service = new StreamImportService();

    const result = await service.execute({
      sourceStore: source.store,
      library: library.asLibrary(),
      now,
    });
    expect(result.status).toBe("failed");
    expect(result.ok).toBe(false);
    expect(result.imported).toHaveLength(0);
    expect(result.failed).toHaveLength(3);
    expect(library.imports.get(result.importId!)?.status).toBe("failed");
  });

  test("retry re-runs only previously failed chats on the same import", async () => {
    const now = Date.now();
    const source = buildFixture(now);
    const library = new FakeStreamLibrary();
    library.failFor.add("s-mid");
    const service = new StreamImportService();

    const first = await service.execute({
      sourceStore: source.store,
      library: library.asLibrary(),
      now,
    });
    expect(first.status).toBe("partial");
    expect(first.importId).toBeTruthy();

    library.failFor.delete("s-mid");
    library.appended.length = 0;

    const retry = await service.retry({
      importId: first.importId!,
      sourceStore: source.store,
      library: library.asLibrary(),
      now,
    });

    expect(retry.status).toBe("completed");
    expect(retry.importId).toBe(first.importId);
    expect(retry.packId).toBe(first.packId);
    expect(retry.failed).toHaveLength(0);
    expect(retry.imported.sort()).toEqual(["s-mid", "s-old", "s-recent"]);
    expect(library.appended.map((row) => row.input.session.id)).toEqual(["s-mid"]);
    expect(library.beginCalls).toBe(1);
    const record = library.imports.get(first.importId!);
    expect(record?.status).toBe("completed");
    expect(record?.attemptCount).toBe(2);
    expect(record?.resultJson?.attemptCount).toBe(2);
    expect(record?.resultJson?.failedRoots).toEqual([]);
  });
});

describe("StreamImportService clear mode", () => {
  const now = Date.UTC(2026, 5, 15, 12, 0, 0);

  test("requires confirmIrreversible and evict-capable source", async () => {
    const source = buildFixture(now);
    const library = new FakeStreamLibrary();
    const service = new StreamImportService();

    await expect(
      service.execute({
        sourceStore: source.store,
        library: library.asLibrary(),
        mode: "clear",
        now,
      }),
    ).rejects.toMatchObject({ status: 400 });
    expect(library.beginCalls).toBe(0);

    const noEvict = fakeSource({ sessions: source.sessions, evict: false });
    await expect(
      service.execute({
        sourceStore: noEvict.store,
        library: library.asLibrary(),
        mode: "clear",
        confirmIrreversible: true,
        now,
      }),
    ).rejects.toMatchObject({ status: 403 });
    expect(library.beginCalls).toBe(0);
  });

  test("evicts only successfully imported chats and records an audit", async () => {
    const now = Date.now();
    const source = buildFixture(now);
    const library = new FakeStreamLibrary();
    library.failFor.add("s-mid");
    const service = new StreamImportService();

    const result = await service.execute({
      sourceStore: source.store,
      library: library.asLibrary(),
      mode: "clear",
      confirmIrreversible: true,
      now,
    });

    expect(result.status).toBe("partial");
    expect(result.evicted?.sort()).toEqual(["s-old", "s-recent"]);
    expect(result.evictionFailed ?? []).toHaveLength(0);
    expect(source.evictCalls).toHaveLength(1);
    expect([...source.evictCalls[0].ids].sort()).toEqual(["s-old", "s-recent"]);
    expect(source.hasSession("s-mid")).toBe(true);
    expect(source.hasSession("s-old")).toBe(false);
    expect(source.hasSession("s-old-sub")).toBe(false);
    expect(source.hasSession("s-recent")).toBe(false);
    expect(library.audits).toHaveLength(1);
    expect(library.audits[0].status).toBe("completed");
    expect(library.audits[0].sessionIds.sort()).toEqual(["s-old", "s-recent"]);
    expect(result.auditId).toBe(library.audits[0].id);
    expect(result.auditSummary?.recorded).toBe(true);
  });

  test("retry in clear mode evicts newly imported chats without re-evicting prior ones", async () => {
    const now = Date.now();
    const source = buildFixture(now);
    const library = new FakeStreamLibrary();
    library.failFor.add("s-mid");
    const service = new StreamImportService();

    const first = await service.execute({
      sourceStore: source.store,
      library: library.asLibrary(),
      mode: "clear",
      confirmIrreversible: true,
      now,
    });
    expect(first.status).toBe("partial");
    expect(first.evicted?.sort()).toEqual(["s-old", "s-recent"]);

    library.failFor.delete("s-mid");
    source.evictCalls.length = 0;

    const retry = await service.retry({
      importId: first.importId!,
      sourceStore: source.store,
      library: library.asLibrary(),
      mode: "clear",
      confirmIrreversible: true,
      now,
    });
    expect(retry.status).toBe("completed");
    expect(retry.evicted?.sort()).toEqual(["s-mid", "s-old", "s-recent"]);
    expect(source.evictCalls).toHaveLength(1);
    expect(source.evictCalls[0].ids).toEqual(["s-mid"]);
    expect(source.hasSession("s-mid")).toBe(false);
    expect(library.audits).toHaveLength(1);
    expect(library.audits[0].status).toBe("completed");
  });

  test("includes an audit summary when library has no audit methods", async () => {
    const now = Date.now();
    const source = buildFixture(now);
    const baseLibrary = new FakeStreamLibrary();
    const libraryWithoutAudits = Object.assign(Object.create(Object.getPrototypeOf(baseLibrary)), baseLibrary, {
      createEvictionAudit: undefined,
      updateEvictionAudit: undefined,
    });
    const service = new StreamImportService();

    const result = await service.execute({
      sourceStore: source.store,
      library: libraryWithoutAudits.asLibrary(),
      mode: "clear",
      confirmIrreversible: true,
      sessionIds: ["s-mid"],
      now,
    });
    expect(result.status).toBe("completed");
    expect(result.evicted).toEqual(["s-mid"]);
    expect(result.auditId).toBeNull();
    expect(result.auditSummary).toBeDefined();
    expect(result.auditSummary?.recorded).toBe(false);
    expect(result.auditSummary?.evictedRoots).toEqual(["s-mid"]);
  });
});

describe("StreamImportService manual-only behavior", () => {
  test("exposes no scheduled execution and only writes on explicit execute", async () => {
    const now = Date.now();
    const source = buildFixture(now);
    const library = new FakeStreamLibrary();
    const service = new StreamImportService({ library: library.asLibrary() });

    expect((service as unknown as { schedule?: unknown }).schedule).toBeUndefined();
    expect((service as unknown as { scheduleImport?: unknown }).scheduleImport).toBeUndefined();

    await service.preflight({ sourceStore: source.store, now });
    await service.preview({ sourceStore: source.store, now });
    expect(library.beginCalls).toBe(0);
    expect(library.appended).toHaveLength(0);
    expect(source.evictCalls).toHaveLength(0);

    await service.execute({ sourceStore: source.store, library: library.asLibrary(), sessionIds: ["s-mid"], now });
    expect(library.beginCalls).toBe(1);
  });
});

describe("StreamImportService with DrizzleLibraryStore", () => {
  test("streams chats into a real library file and retries only failures idempotently", async () => {
    const dir = makeTempDir("ocv-stream-import-");
    const library = new DrizzleLibraryStore(join(dir, "library.sqlite"));
    const source = buildFixture(Date.now());
    const service = new StreamImportService({ library });
    const originalAppend = library.appendImportSession!.bind(library);
    let failMid = true;
    library.appendImportSession = async (importId, input) => {
      if (failMid && input.session.id === "s-mid") {
        throw new Error("injected append failure");
      }
      return await originalAppend(importId, input);
    };

    const first = await service.execute({ sourceStore: source.store, library });
    expect(first.status).toBe("partial");
    expect(first.imported.sort()).toEqual(["s-old", "s-recent"]);
    expect(first.failed.map((f) => f.sessionId)).toEqual(["s-mid"]);
    expect(first.importId).toBeTruthy();
    expect(first.packId).toBeTruthy();

    const oldSession = await library.getSession(`${first.packId}:ses:s-old`);
    expect(oldSession).toBeTruthy();
    const subSession = await library.getSession(`${first.packId}:ses:s-old-sub`);
    expect(subSession).toBeTruthy();
    const midSession = await library.getSession(`${first.packId}:ses:s-mid`);
    expect(midSession).toBeNull();
    const oldTranscript = await library.getTranscript(`${first.packId}:ses:s-old`);
    expect(oldTranscript).toHaveLength(1);

    const firstRecord = await library.getImport(first.importId!);
    expect(firstRecord?.status).toBe("partial");
    expect(firstRecord?.importedCount).toBe(2);
    expect(firstRecord?.failedCount).toBe(1);
    expect(firstRecord?.attemptCount).toBe(1);

    failMid = false;
    const retry = await service.retry({
      importId: first.importId!,
      sourceStore: source.store,
      library,
    });
    expect(retry.status).toBe("completed");
    expect(retry.importId).toBe(first.importId);
    expect(retry.packId).toBe(first.packId);
    expect(retry.imported.sort()).toEqual(["s-mid", "s-old", "s-recent"]);

    const midSessionAfter = await library.getSession(`${first.packId}:ses:s-mid`);
    expect(midSessionAfter).toBeTruthy();
    const midTranscript = await library.getTranscript(`${first.packId}:ses:s-mid`);
    expect(midTranscript).toHaveLength(1);
    const oldSessionAgain = await library.getSession(`${first.packId}:ses:s-old`);
    expect(oldSessionAgain?.id).toBe(oldSession?.id);

    const finalRecord = await library.getImport(first.importId!);
    expect(finalRecord?.status).toBe("completed");
    expect(finalRecord?.attemptCount).toBe(2);
    expect(finalRecord?.importedCount).toBe(3);
    expect(finalRecord?.failedCount).toBe(0);
    expect(finalRecord?.resultJson?.failedRoots).toEqual([]);
    const pack = await library.getPack(first.packId!);
    expect(pack?.sessionCount).toBe(4);
    library.close();
  });
});
