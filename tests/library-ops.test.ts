import { describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { existsSync } from "node:fs";
import { join } from "node:path";

import type { DecodedPack } from "../server/core/ports";
import type {
  CanonicalEvent,
  CanonicalMessage,
  CanonicalProject,
  CanonicalSession,
  JsonObject,
} from "../server/core/types";
import { sha256Hex } from "../server/core/util";
import { buildManifest } from "../server/export/manifest";
import { DrizzleLibraryStore } from "../server/library/store";
import { makeTempDir } from "./helpers";

const ASSET_BYTES = new Uint8Array([9, 8, 7]);
const ASSET_SHA = sha256Hex(ASSET_BYTES);
const VENDOR = "opencode-v1";
const S1_LOGICAL = `${VENDOR}:s1`;
const S2_LOGICAL = `${VENDOR}:s2`;
const SUB_LOGICAL = `${VENDOR}:s-sub`;
const SUB2_LOGICAL = `${VENDOR}:s-sub2`;

function makeProject(id: string, name: string, worktree: string, logicalId: string): CanonicalProject {
  return {
    id,
    name,
    worktree,
    iconColor: "#112233",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-02T00:00:00.000Z",
    logicalId,
    provenance: { vendor: VENDOR, sourceId: "src-1" },
  };
}

function makeSession(
  id: string,
  projectId: string | null,
  title: string,
  logicalId: string,
  options: { parentId?: string | null; updatedAt?: string } = {},
): CanonicalSession {
  return {
    type: "session",
    id,
    projectId,
    parentId: options.parentId ?? null,
    title,
    directory: projectId === "p2" ? "/tmp/beta" : "/tmp/alpha",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: options.updatedAt ?? "2026-01-04T00:00:00.000Z",
    vendor: VENDOR,
    logicalId,
  };
}

function makeMessage(
  sessionId: string,
  id: string,
  ordinal: number,
  role: string,
  createdAt: string,
  parts: CanonicalMessage["parts"],
  extras: { providerId?: string; modelId?: string; agent?: string } = {},
): CanonicalMessage {
  return {
    type: "message",
    id,
    sessionId,
    parentId: null,
    ordinal,
    role,
    kind: "message",
    modelId: extras.modelId ?? "model-x",
    providerId: extras.providerId ?? "prov-a",
    agent: extras.agent ?? "build",
    createdAt,
    updatedAt: createdAt,
    parts,
  };
}

function makePack(
  options: {
    rawHashSeed?: number;
    withSubagent?: boolean;
    withAsset?: boolean;
    richSubagent?: boolean;
  } = {},
): DecodedPack {
  const withAsset = options.withAsset !== false;
  const withSubagent = options.withSubagent === true;
  const richSubagent = options.richSubagent === true;
  const projects = [
    makeProject("p1", "Alpha Project", "/tmp/alpha", "logical-proj-1"),
    makeProject("p2", "Beta Project", "/tmp/beta", "logical-proj-2"),
  ];
  const s1 = makeSession("s1", "p1", "Alpha Session", S1_LOGICAL);
  const s2 = makeSession("s2", "p2", "Beta Session", S2_LOGICAL);
  const sSub = makeSession("s-sub", "p1", "Sub Session", SUB_LOGICAL, {
    parentId: "s1",
  });
  const sSub2 = makeSession("s-sub2", "p1", "Nested Sub Session", SUB2_LOGICAL, {
    parentId: "s-sub",
  });
  const m1Parts: CanonicalMessage["parts"] = [
    { type: "text", id: "t1", text: "Hello needle alpha" },
    ...(withAsset
      ? [
          {
            type: "file" as const,
            id: "f1",
            assetId: ASSET_SHA,
            sha256: ASSET_SHA,
            name: "shot.png",
            mime: "image/png",
            size: ASSET_BYTES.byteLength,
          },
        ]
      : []),
  ];
  const m2Parts: CanonicalMessage["parts"] = [
    { type: "reasoning", id: "r1", text: "thinking needle secret" },
    {
      type: "tool",
      id: "tl1",
      callId: "call1",
      name: "shell",
      input: { command: "echo needle" },
      output: "tool output needle",
      status: "completed",
    },
    { type: "text", id: "t2", text: "Assistant needle answer" },
  ];
  const messagesBySession = new Map<string, CanonicalMessage[]>();
  messagesBySession.set("s1", [
    makeMessage("s1", "m1", 0, "user", "2026-01-01T00:00:01.000Z", m1Parts, {
      providerId: "prov-a",
    }),
    makeMessage("s1", "m2", 1, "assistant", "2026-01-02T00:00:01.000Z", m2Parts, {
      providerId: "prov-a",
      modelId: "model-a",
    }),
  ]);
  messagesBySession.set("s2", [
    makeMessage("s2", "m3", 0, "user", "2026-01-03T00:00:01.000Z", [
      { type: "text", id: "t3", text: "Second needle beta" },
    ], { providerId: "prov-b" }),
  ]);
  if (withSubagent) {
    const subMessages: CanonicalMessage[] = [
      makeMessage("s-sub", "m4", 0, "user", "2026-01-01T12:00:00.000Z", [
        { type: "text", id: "t4", text: "Subagent needle work" },
      ]),
    ];
    if (richSubagent) {
      subMessages.push(
        makeMessage("s-sub", "m5", 1, "assistant", "2026-01-01T12:00:01.000Z", [
          { type: "reasoning", id: "sr1", text: "subagent thinking secret" },
          {
            type: "tool",
            id: "stl1",
            callId: "subcall1",
            name: "grep",
            input: { pattern: "needle" },
            output: "subagent tool output secret",
            status: "completed",
          },
          { type: "text", id: "st1", text: "Subagent final answer" },
        ]),
        makeMessage("s-sub", "m6", 2, "assistant", "2026-01-01T12:00:02.000Z", [
          {
            type: "tool",
            id: "stl2",
            callId: "subcall2",
            name: "read",
            input: { path: "a.ts" },
            status: "completed",
          },
        ]),
      );
      messagesBySession.set("s-sub2", [
        makeMessage("s-sub2", "m7", 0, "user", "2026-01-01T12:01:00.000Z", [
          { type: "text", id: "nt1", text: "Nested needle prompt" },
        ]),
        makeMessage("s-sub2", "m8", 1, "assistant", "2026-01-01T12:01:01.000Z", [
          { type: "reasoning", id: "nr1", text: "nested thinking secret" },
          {
            type: "tool",
            id: "ntl1",
            callId: "nestedcall1",
            name: "shell",
            input: { command: "ls" },
            output: "nested tool output secret",
            status: "completed",
          },
          { type: "text", id: "nt2", text: "Nested final answer" },
        ]),
      ]);
    }
    messagesBySession.set("s-sub", subMessages);
  }
  const sessionList: CanonicalSession[] = withSubagent
    ? richSubagent
      ? [s1, s2, sSub, sSub2]
      : [s1, s2, sSub]
    : [s1, s2];
  const events: CanonicalEvent[] = [
    {
      type: "event",
      id: `evt-${s1.id}`,
      sessionId: s1.id,
      ordinal: 0,
      kind: "created",
      createdAt: "2026-01-01T00:00:00.000Z",
      data: {},
    },
  ];
  if (richSubagent) {
    events.push(
      {
        type: "event",
        id: `evt-${sSub.id}`,
        sessionId: sSub.id,
        ordinal: 0,
        kind: "created",
        createdAt: "2026-01-01T12:00:00.000Z",
        data: {},
      },
      {
        type: "event",
        id: `evt-${sSub2.id}`,
        sessionId: sSub2.id,
        ordinal: 0,
        kind: "created",
        createdAt: "2026-01-01T12:01:00.000Z",
        data: {},
      },
    );
  }
  const manifest = buildManifest({
    profile: "readable",
    container: "zip",
    scope: "library",
    vendors: [VENDOR],
    sourceKind: "sqlite",
    projects: projects.map((project) => ({
      id: project.id,
      name: project.name,
      worktree: project.worktree,
      sessionCount: sessionList.filter((session) => session.projectId === project.id).length,
    })),
    sessions: sessionList.map((session) => ({
      id: session.id,
      projectId: session.projectId,
      parentId: session.parentId,
      title: session.title,
      vendor: session.vendor,
      path: `sessions/${session.id}.jsonl`,
      messageCount: messagesBySession.get(session.id)?.length ?? 0,
      eventCount: events.filter((event) => event.sessionId === session.id).length,
      createdAt: session.createdAt,
      updatedAt: session.updatedAt,
    })),
    assets: withAsset
      ? [
          {
            sha256: ASSET_SHA,
            path: `assets/${ASSET_SHA}.png`,
            mime: "image/png",
            size: ASSET_BYTES.byteLength,
            name: "shot.png",
          },
        ]
      : [],
  });
  const sessions = new Map<
    string,
    { session: CanonicalSession; events: CanonicalEvent[]; messages: CanonicalMessage[] }
  >();
  for (const session of sessionList) {
    sessions.set(session.id, {
      session,
      events: events.filter((event) => event.sessionId === session.id),
      messages: messagesBySession.get(session.id) ?? [],
    });
  }
  return {
    manifest,
    projects,
    sessions,
    assets: withAsset
      ? new Map([[ASSET_SHA, { data: ASSET_BYTES, mime: "image/png", ext: "png", name: "shot.png" }]])
      : new Map(),
    rawHash: sha256Hex(new Uint8Array([options.rawHashSeed ?? 41])),
    byteSize: 128,
  };
}

function setup(): { library: DrizzleLibraryStore; dir: string } {
  const dir = makeTempDir("ocv-library-ops-");
  const library = new DrizzleLibraryStore(join(dir, "library.sqlite"));
  return { library, dir };
}

async function importPack(
  library: DrizzleLibraryStore,
  options: {
    rawHashSeed?: number;
    withSubagent?: boolean;
    withAsset?: boolean;
    richSubagent?: boolean;
  } = {},
) {
  return library.importDecodedPack(makePack(options), "ops.mbsksacc");
}

describe("library imports and streaming import", () => {
  test("streaming import begin/append/finalize is idempotent and deleteImportData cleans up", async () => {
    const { library } = setup();
    try {
      const started = await library.beginImport({
        sourceId: "src-1",
        vendor: VENDOR,
        mode: "copy",
        filename: "stream.mbsksacc",
        options: { batch: true },
        jobId: "job-1",
      });
      expect(started.import.status).toBe("running");
      expect(started.import.options).toEqual({ batch: true });
      expect(started.import.packId).toBe(started.packId);
      expect(await library.getImportPackId(started.import.id)).toBe(started.packId);

      const pack = makePack();
      const entry = pack.sessions.get("s1")!;
      const input = {
        project: pack.projects[0],
        session: entry.session,
        events: entry.events,
        messages: entry.messages,
        assets: pack.assets,
      };
      const appended = await library.appendImportSession(started.import.id, input);
      expect(appended.skipped).toBe(false);
      expect(appended.sessionId).toContain(":ses:s1");
      expect(appended.logicalId).toBe(S1_LOGICAL);
      expect(appended.messageCount).toBe(2);
      expect(appended.partCount).toBe(5);
      expect(appended.assetCount).toBe(1);

      const duplicate = await library.appendImportSession(started.import.id, input);
      expect(duplicate.skipped).toBe(true);
      expect(duplicate.messageCount).toBe(2);
      expect((await library.listSessions()).length).toBe(1);

      const finalized = await library.finalizeImport(started.import.id, {
        status: "completed",
        importedCount: 1,
        failedCount: 0,
        skippedCount: 1,
        totalCount: 2,
        resultJson: { ok: true },
      });
      expect(finalized?.status).toBe("completed");
      expect(finalized?.resultJson).toEqual({ ok: true });
      expect(finalized?.completedAt).toBeTruthy();

      const packRecord = await library.getPack(started.packId);
      expect(packRecord?.importId).toBe(started.import.id);
      expect(packRecord?.sessionCount).toBe(1);
      expect(packRecord?.messageCount).toBe(2);
      expect(packRecord?.eventCount).toBe(1);
      expect(packRecord?.assetCount).toBe(1);
      expect((packRecord?.byteSize ?? 0) > 0).toBe(true);

      const sessions = await library.listSessions();
      expect(sessions).toHaveLength(1);
      expect(sessions[0].title).toBe("Alpha Session");
      const transcript = await library.getTranscript(appended.sessionId);
      expect(transcript).toHaveLength(2);
      expect(transcript[0].parts[0]).toMatchObject({ type: "text", text: "Hello needle alpha" });

      const db = new Database(library.dbPath, { readonly: true });
      const importRow = db.query("SELECT * FROM imports WHERE id = ?").get(started.import.id) as Record<string, unknown>;
      expect(importRow.status).toBe("completed");
      expect(importRow.pack_id).toBe(started.packId);
      const sessionRow = db.query("SELECT import_id FROM sessions WHERE id = ?").get(appended.sessionId) as { import_id: string };
      expect(sessionRow.import_id).toBe(started.import.id);
      db.close();

      const deleted = await library.deleteImportData(started.import.id);
      expect(deleted.deleted).toBe(true);
      expect(deleted.packs).toBe(1);
      expect(deleted.sessions).toBe(1);
      expect(deleted.messages).toBe(2);
      expect(deleted.parts).toBe(5);
      expect(deleted.events).toBe(1);
      expect(deleted.projects).toBe(1);
      expect(deleted.assets).toBe(1);
      expect(await library.getImport(started.import.id)).toBeNull();
      expect(await library.getPack(started.packId)).toBeNull();
      expect(await library.listSessions()).toEqual([]);
      expect(await library.listProjects()).toEqual([]);
      expect(await library.getAsset(ASSET_SHA)).toBeNull();
      expect(existsSync(join(library.assetsDir, `${ASSET_SHA}.png`))).toBe(false);
    } finally {
      library.close();
    }
  });

  test("imports CRUD list/get/create/update/delete", async () => {
    const { library } = setup();
    try {
      const created = await library.createImport({
        vendor: "pi",
        mode: "clear",
        status: "running",
        jobId: "job-9",
        options: { olderThanDays: 7 },
      });
      expect(created.vendor).toBe("pi");
      expect(created.mode).toBe("clear");
      expect(created.status).toBe("running");
      expect(created.startedAt).toBeTruthy();
      expect(created.attemptCount).toBe(1);
      expect(created.options).toEqual({ olderThanDays: 7 });
      expect(await library.listImports()).toHaveLength(1);
      expect((await library.getImport(created.id))?.id).toBe(created.id);

      const updated = await library.updateImport(created.id, {
        status: "failed",
        totalCount: 4,
        failedCount: 4,
        errorJson: { message: "boom" },
        resultJson: { partial: false },
      });
      expect(updated?.status).toBe("failed");
      expect(updated?.totalCount).toBe(4);
      expect(updated?.failedCount).toBe(4);
      expect(updated?.errorJson).toEqual({ message: "boom" });
      expect(updated?.resultJson).toEqual({ partial: false });
      expect(updated?.completedAt).toBeTruthy();

      const deleted = await library.deleteImportData(created.id);
      expect(deleted.deleted).toBe(true);
      expect(deleted.packs).toBe(0);
      expect(await library.getImport(created.id)).toBeNull();
      expect(await library.listImports()).toEqual([]);
    } finally {
      library.close();
    }
  });
});

describe("library rename, move, and delete operations", () => {
  test("rename session title and project by id/logicalId/name", async () => {
    const { library } = setup();
    try {
      const imported = await importPack(library);
      const sessions = await library.listSessions();
      const s1 = sessions.find((session) => session.title === "Alpha Session")!;
      const s2 = sessions.find((session) => session.title === "Beta Session")!;
      const projects = await library.listProjects();
      const alpha = projects.find((project) => project.name === "Alpha Project")!;

      const byId = await library.renameSessionTitle(s1.id, "Renamed By Id");
      expect(byId.updated).toBe(1);
      expect(byId.sessionId).toBe(s1.id);
      expect((await library.getSession(s1.id))?.title).toBe("Renamed By Id");

      const byLogical = await library.renameSessionTitle(s2.logicalId!, "Renamed By Logical");
      expect(byLogical.updated).toBe(1);
      expect(byLogical.sessionId).toBe(s2.id);
      expect((await library.getSession(s2.id))?.title).toBe("Renamed By Logical");

      const missing = await library.renameSessionTitle("no-such-session", "Nope");
      expect(missing.updated).toBe(0);

      const projectById = await library.renameProject(alpha.id, "Alpha Renamed");
      expect(projectById.projectId).toBe(alpha.id);
      expect(projectById.updated).toBe(1);
      expect((await library.getProject(alpha.id))?.name).toBe("Alpha Renamed");

      const projectByLogical = await library.renameProject("logical-proj-2", "Beta Renamed");
      expect(projectByLogical.updated).toBe(1);
      expect((await library.getProject(projectByLogical.projectId!))?.name).toBe("Beta Renamed");

      const projectByName = await library.renameProject("Beta Renamed", "Beta Final");
      expect(projectByName.updated).toBe(1);
      expect((await library.getProject(projectByName.projectId!))?.name).toBe("Beta Final");
      expect(imported.pack.id).toBeTruthy();
    } finally {
      library.close();
    }
  });

  test("move session between existing project and newly created projects", async () => {
    const { library } = setup();
    try {
      await importPack(library);
      const sessions = await library.listSessions();
      const s1 = sessions.find((session) => session.logicalId === S1_LOGICAL)!;
      const projects = await library.listProjects();
      const beta = projects.find((project) => project.name === "Beta Project")!;

      const movedExisting = await library.moveSessionProject(s1.id, { projectId: beta.id });
      expect(movedExisting.updated).toBe(1);
      expect(movedExisting.projectId).toBe(beta.id);
      expect((await library.getSession(s1.id))?.projectId).toBe(beta.id);
      expect((await library.getSession(s1.id))?.projectName).toBe("Beta Project");

      const movedToNew = await library.moveSessionProject(s1.logicalId!, {
        projectName: "Gamma Project",
        worktree: "/tmp/gamma",
      });
      expect(movedToNew.updated).toBe(1);
      expect(movedToNew.projectId).toBeTruthy();
      const gamma = await library.getProject(movedToNew.projectId!);
      expect(gamma?.name).toBe("Gamma Project");
      expect(gamma?.worktree).toBe("/tmp/gamma");
      expect((await library.getSession(s1.id))?.projectId).toBe(movedToNew.projectId);

      const movedByString = await library.moveSessionProject(s1.id, "Delta Project");
      expect(movedByString.updated).toBe(1);
      const delta = await library.getProject(movedByString.projectId!);
      expect(delta?.name).toBe("Delta Project");
      expect((await library.getSession(s1.id))?.projectId).toBe(movedByString.projectId);

      const movedAgain = await library.moveSessionProject(s1.id, "Delta Project");
      expect(movedAgain.projectId).toBe(movedByString.projectId);
    } finally {
      library.close();
    }
  });

  test("creates manual nested projects and prevents hierarchy cycles", async () => {
    const { library } = setup();
    try {
      const parent = await library.createLibraryProject({
        name: "Parent Project",
        source: "opencode",
      });
      expect(parent.parentId).toBeNull();
      expect(parent.adapter).toBe("manual");
      expect(parent.provenance).toEqual({
        origin: "manual",
        createdBy: "library",
        source: "opencode",
      });

      const child = await library.createLibraryProject({
        name: "Child Project",
        parentId: parent.id,
        source: "opencode",
      });
      expect(child.parentId).toBe(parent.id);

      const grandchild = await library.createLibraryProject({
        name: "Grandchild Project",
        parentId: child.id,
      });
      expect(grandchild.parentId).toBe(child.id);

      const listed = await library.listProjects();
      expect(listed.find((project) => project.id === child.id)?.parentId).toBe(
        parent.id,
      );

      const renamed = await library.updateLibraryProject(child.id, {
        name: "Child Renamed",
      });
      expect(renamed?.name).toBe("Child Renamed");

      await expect(
        library.updateLibraryProject(parent.id, { parentId: grandchild.id }),
      ).rejects.toThrow(/own subproject/i);
      await expect(
        library.updateLibraryProject(parent.id, { parentId: parent.id }),
      ).rejects.toThrow(/itself/i);
      await expect(
        library.createLibraryProject({ name: "Orphan", parentId: "missing" }),
      ).rejects.toThrow(/Parent project not found/i);

      const unparented = await library.updateLibraryProject(child.id, {
        parentId: null,
      });
      expect(unparented?.parentId).toBeNull();
    } finally {
      library.close();
    }
  });

  test("deleteLibraryProject deletes chats or moves them to parent/default", async () => {
    const { library } = setup();
    try {
      await importPack(library);
      const sessions = await library.listSessions();
      const s1 = sessions.find((session) => session.logicalId === S1_LOGICAL)!;
      const s2 = sessions.find((session) => session.logicalId === S2_LOGICAL)!;
      const parent = await library.createLibraryProject({
        name: "Parent Folder",
        source: "opencode-v1",
      });
      const child = await library.createLibraryProject({
        name: "Child Folder",
        parentId: parent.id,
        source: "opencode-v1",
      });
      await library.moveSessionProject(s1.id, { projectId: child.id });

      const moved = await library.deleteLibraryProject(child.id, { mode: "move" });
      expect(moved?.deletedProjects).toBe(1);
      expect(moved?.movedSessions).toBe(1);
      expect(moved?.targetProjectId).toBe(parent.id);
      expect((await library.getSession(s1.id))?.projectId).toBe(parent.id);
      expect(await library.getProject(child.id)).toBeNull();

      const deleted = await library.deleteLibraryProject(parent.id, { mode: "delete" });
      expect(deleted?.deletedSessions).toBe(1);
      expect(await library.getSession(s1.id)).toBeNull();
      expect(await library.getProject(parent.id)).toBeNull();

      const topLevel = await library.createLibraryProject({
        name: "Top Level",
        source: "opencode-v1",
      });
      await library.moveSessionProject(s2.id, { projectId: topLevel.id });
      const defaultMove = await library.deleteLibraryProject(topLevel.id, {
        mode: "move",
        source: "opencode-v1",
      });
      expect(defaultMove?.movedSessions).toBe(1);
      const defaultProject = await library.getProject(defaultMove!.targetProjectId!);
      expect(defaultProject?.name).toBe("No project");
      expect((await library.getSession(s2.id))?.projectId).toBe(
        defaultMove?.targetProjectId,
      );
    } finally {
      library.close();
    }
  });

  test("deleteLibraryMessage removes message+parts and garbage collects assets", async () => {
    const { library } = setup();
    try {
      await importPack(library);
      const session = (await library.listSessions()).find((item) => item.logicalId === S1_LOGICAL)!;
      const transcript = await library.getTranscript(session.id);
      const userMessage = transcript.find((message) => message.role === "user")!;
      expect(await library.getAsset(ASSET_SHA)).not.toBeNull();
      const assetPath = join(library.assetsDir, `${ASSET_SHA}.png`);
      expect(existsSync(assetPath)).toBe(true);

      const deleted = await library.deleteLibraryMessage(session.id, userMessage.id);
      expect(deleted.deleted).toBe(1);
      expect(deleted.messageId).toBe(userMessage.id);
      expect(deleted.parts).toBe(2);
      expect(deleted.assets).toBe(1);
      const remaining = await library.getTranscript(session.id);
      expect(remaining).toHaveLength(1);
      expect(remaining[0].role).toBe("assistant");
      expect(await library.getAsset(ASSET_SHA)).toBeNull();
      expect(existsSync(assetPath)).toBe(false);

      const missing = await library.deleteLibraryMessage(session.id, "not-a-message");
      expect(missing.deleted).toBe(0);
    } finally {
      library.close();
    }
  });

  test("deleteLibrarySession permanently removes child sessions, metadata and tags", async () => {
    const { library } = setup();
    try {
      await importPack(library, { withSubagent: true, withAsset: false });
      const sessions = await library.listSessions();
      const root = sessions.find((session) => session.logicalId === S1_LOGICAL)!;
      const sub = sessions.find((session) => session.logicalId === SUB_LOGICAL)!;
      expect(sub.parentId).toBe(root.id);
      await library.setSessionTags(S1_LOGICAL, ["keep", "alpha"]);
      await library.setSessionTags(SUB_LOGICAL, ["nested"]);
      await library.updateSessionFlags(S1_LOGICAL, { starred: true, note: "note" });

      const deleted = await library.deleteLibrarySession(S1_LOGICAL);
      expect(deleted.deleted).toBe(2);
      expect(deleted.sessionId).toBe(root.id);
      expect(deleted.messages).toBe(3);
      expect(deleted.events).toBe(1);
      expect(deleted.metadata).toBeGreaterThanOrEqual(1);
      expect(deleted.tags).toBeGreaterThanOrEqual(2);
      const after = await library.listSessions();
      expect(after.map((session) => session.logicalId)).toEqual([S2_LOGICAL]);
      expect(await library.getSessionMetadata(S1_LOGICAL)).toBeNull();
      expect(await library.getSessionMetadata(SUB_LOGICAL)).toBeNull();

      const db = new Database(library.dbPath, { readonly: true });
      const msgCount = db
        .query("SELECT COUNT(*) AS count FROM messages WHERE session_id = ?")
        .get(root.id) as { count: number };
      expect(msgCount.count).toBe(0);
      db.close();
    } finally {
      library.close();
    }
  });
});

describe("library prune", () => {
  test("preview then apply prunes thinking blocks by messageId and partIds and tool output", async () => {
    const { library } = setup();
    try {
      await importPack(library);
      const session = (await library.listSessions()).find((item) => item.logicalId === S1_LOGICAL)!;
      const before = await library.getTranscript(session.id);
      const assistant = before.find((message) => message.role === "assistant")!;
      const reasoning = assistant.parts.find((part) => part.type === "reasoning")!;
      const tool = assistant.parts.find((part) => part.type === "tool")!;

      const preview = await library.pruneLibraryParts({
        classes: ["thinking"],
        scope: { sessionIds: [session.id] },
        preview: true,
      });
      expect(preview.matchedParts).toBe(1);
      expect(preview.prunedParts).toBe(0);
      expect(preview.affectedMessages).toBe(1);
      expect(preview.affectedSessions).toBe(1);
      expect(preview.byClass.thinking).toBe(1);
      const afterPreview = await library.getTranscript(session.id);
      const reasoningAfterPreview = afterPreview
        .find((message) => message.id === assistant.id)!
        .parts.find((part) => part.id === reasoning.id)!;
      expect(reasoningAfterPreview.type === "reasoning" && reasoningAfterPreview.text).toBe(
        "thinking needle secret",
      );

      const messageScoped = await library.pruneLibraryParts({
        classes: ["thinking"],
        scope: { messageIds: [assistant.id], partIds: [reasoning.id] },
        preview: true,
      });
      expect(messageScoped.matchedParts).toBe(1);
      expect(messageScoped.prunedParts).toBe(0);

      const applied = await library.pruneLibraryParts({
        classes: ["thinking"],
        scope: { messageIds: [assistant.id], partIds: [reasoning.id] },
        preview: false,
      });
      expect(applied.matchedParts).toBe(1);
      expect(applied.prunedParts).toBe(1);

      const afterApply = await library.getTranscript(session.id);
      const assistantAfter = afterApply.find((message) => message.id === assistant.id)!;
      const reasoningAfter = assistantAfter.parts.find((part) => part.id === reasoning.id)!;
      expect(reasoningAfter.type).toBe("reasoning");
      expect(reasoningAfter.type === "reasoning" && reasoningAfter.text).toBe("[pruned thinking]");
      expect(JSON.stringify(reasoningAfter)).not.toContain("thinking needle secret");

      const toolAfterReasoning = assistantAfter.parts.find((part) => part.id === tool.id)!;
      expect(toolAfterReasoning.type).toBe("tool");
      expect(toolAfterReasoning.type === "tool" && toolAfterReasoning.output).toBe(
        "tool output needle",
      );

      const toolApplied = await library.pruneLibraryParts({
        classes: ["tool_output"],
        scope: { partIds: [tool.id] },
      });
      expect(toolApplied.matchedParts).toBe(1);
      expect(toolApplied.prunedParts).toBe(1);
      const afterTool = await library.getTranscript(session.id);
      const toolAfter = afterTool
        .find((message) => message.id === assistant.id)!
        .parts.find((part) => part.id === tool.id)!;
      expect(toolAfter.type === "tool" && toolAfter.name).toBe("shell");
      expect(toolAfter.type === "tool" && toolAfter.output).toBeUndefined();
      expect(JSON.stringify(toolAfter)).not.toContain("tool output needle");

      const byTag = await library.setSessionTags(S1_LOGICAL, ["prunable"]);
      expect(byTag.length).toBe(1);
      const tagScopedPreview = await library.pruneLibraryParts({
        classes: ["tool_call"],
        scope: { tagNames: ["prunable"] },
        preview: true,
      });
      expect(tagScopedPreview.matchedParts).toBe(1);
    } finally {
      library.close();
    }
  });

  test("clearing tools on a parent also clears subagent tools recursively", async () => {
    const { library } = setup();
    try {
      await importPack(library, {
        withSubagent: true,
        withAsset: false,
        richSubagent: true,
      });
      const sessions = await library.listSessions();
      const root = sessions.find((session) => session.logicalId === S1_LOGICAL)!;
      const sub = sessions.find((session) => session.logicalId === SUB_LOGICAL)!;
      const nested = sessions.find((session) => session.logicalId === SUB2_LOGICAL)!;

      const applied = await library.pruneLibraryParts({
        classes: ["tool_call", "tool_output"],
        scope: { sessionIds: [root.id] },
      });
      expect(applied.prunedParts).toBe(4);
      expect(applied.affectedSessions).toBe(3);

      for (const sessionId of [root.id, sub.id, nested.id]) {
        const transcript = await library.getTranscript(sessionId);
        const serialized = JSON.stringify(transcript);
        expect(serialized).not.toContain("tool output needle");
        expect(serialized).not.toContain("subagent tool output secret");
        expect(serialized).not.toContain("nested tool output secret");
      }
      // Non-tool content is preserved in subagents.
      const subTranscript = await library.getTranscript(sub.id);
      const subSerialized = JSON.stringify(subTranscript);
      expect(subSerialized).toContain("subagent thinking secret");
      expect(subSerialized).toContain("Subagent final answer");
      expect(subSerialized).toContain("Subagent needle work");

      // Unrelated sessions are untouched.
      const s2 = sessions.find((session) => session.logicalId === S2_LOGICAL)!;
      const s2Transcript = await library.getTranscript(s2.id);
      expect(JSON.stringify(s2Transcript)).toContain("Second needle beta");
    } finally {
      library.close();
    }
  });

  test("subagent_detail clears thinking and tools inside subagents only", async () => {
    const { library } = setup();
    try {
      await importPack(library, {
        withSubagent: true,
        withAsset: false,
        richSubagent: true,
      });
      const sessions = await library.listSessions();
      const root = sessions.find((session) => session.logicalId === S1_LOGICAL)!;
      const sub = sessions.find((session) => session.logicalId === SUB_LOGICAL)!;
      const nested = sessions.find((session) => session.logicalId === SUB2_LOGICAL)!;

      const preview = await library.pruneLibraryParts({
        classes: ["subagent_detail"],
        scope: { sessionIds: [root.id] },
        preview: true,
      });
      expect(preview.preview).toBe(true);
      expect(preview.prunedParts).toBe(0);
      expect(preview.matchedParts).toBe(5);
      expect(preview.affectedSessions).toBe(2);
      expect(preview.byClass).toEqual({ thinking: 2, tool_call: 1, tool_output: 2 });

      const applied = await library.pruneLibraryParts({
        classes: ["subagent_detail"],
        scope: { sessionIds: [root.id] },
      });
      expect(applied.prunedParts).toBe(5);
      expect(applied.affectedSessions).toBe(2);

      const rootTranscript = await library.getTranscript(root.id);
      const rootSerialized = JSON.stringify(rootTranscript);
      expect(rootSerialized).toContain("thinking needle secret");
      expect(rootSerialized).toContain("tool output needle");

      const subSerialized = JSON.stringify(await library.getTranscript(sub.id));
      expect(subSerialized).toContain("Subagent needle work");
      expect(subSerialized).toContain("Subagent final answer");
      expect(subSerialized).toContain("[pruned thinking]");
      expect(subSerialized).not.toContain("subagent thinking secret");
      expect(subSerialized).not.toContain("subagent tool output secret");

      const nestedSerialized = JSON.stringify(await library.getTranscript(nested.id));
      expect(nestedSerialized).toContain("Nested needle prompt");
      expect(nestedSerialized).toContain("Nested final answer");
      expect(nestedSerialized).toContain("[pruned thinking]");
      expect(nestedSerialized).not.toContain("nested thinking secret");
      expect(nestedSerialized).not.toContain("nested tool output secret");
    } finally {
      library.close();
    }
  });

  test("subagent_clear keeps only prompts and responses and removes events", async () => {
    const { library } = setup();
    try {
      await importPack(library, {
        withSubagent: true,
        withAsset: false,
        richSubagent: true,
      });
      const sessions = await library.listSessions();
      const root = sessions.find((session) => session.logicalId === S1_LOGICAL)!;
      const sub = sessions.find((session) => session.logicalId === SUB_LOGICAL)!;
      const nested = sessions.find((session) => session.logicalId === SUB2_LOGICAL)!;

      const preview = await library.pruneLibraryParts({
        classes: ["subagent_clear"],
        scope: { sessionIds: [root.id] },
        preview: true,
      });
      expect(preview.matchedParts).toBe(5);
      expect(preview.prunedParts).toBe(0);
      expect(preview.affectedMessages).toBe(3);
      expect(preview.affectedSessions).toBe(2);
      expect(JSON.stringify(await library.getTranscript(sub.id))).toContain(
        "subagent thinking secret",
      );

      const applied = await library.pruneLibraryParts({
        classes: ["subagent_clear"],
        scope: { sessionIds: [root.id] },
      });
      expect(applied.prunedParts).toBe(5);
      expect(applied.affectedMessages).toBe(3);
      expect(applied.affectedSessions).toBe(2);

      // Parent keeps its own thinking and tools.
      const rootSerialized = JSON.stringify(await library.getTranscript(root.id));
      expect(rootSerialized).toContain("thinking needle secret");
      expect(rootSerialized).toContain("tool output needle");
      expect(await library.listEvents(root.id)).toHaveLength(1);

      const subTranscript = await library.getTranscript(sub.id);
      expect(subTranscript).toHaveLength(2);
      expect(subTranscript[0]?.role).toBe("user");
      expect(subTranscript[0]?.parts.every((part) => part.type === "text")).toBe(true);
      expect(subTranscript[1]?.role).toBe("assistant");
      expect(subTranscript[1]?.parts).toHaveLength(1);
      expect(subTranscript[1]?.parts[0]?.type).toBe("text");
      const subSerialized = JSON.stringify(subTranscript);
      expect(subSerialized).toContain("Subagent needle work");
      expect(subSerialized).toContain("Subagent final answer");
      expect(subSerialized).not.toContain("subagent thinking secret");
      expect(subSerialized).not.toContain("subagent tool output secret");
      expect(await library.listEvents(sub.id)).toHaveLength(0);

      const nestedTranscript = await library.getTranscript(nested.id);
      expect(nestedTranscript).toHaveLength(2);
      const nestedSerialized = JSON.stringify(nestedTranscript);
      expect(nestedSerialized).toContain("Nested needle prompt");
      expect(nestedSerialized).toContain("Nested final answer");
      expect(nestedSerialized).not.toContain("nested thinking secret");
      expect(nestedSerialized).not.toContain("nested tool output secret");
      expect(await library.listEvents(nested.id)).toHaveLength(0);

      const secondRun = await library.pruneLibraryParts({
        classes: ["subagent_clear"],
        scope: { sessionIds: [root.id] },
      });
      expect(secondRun.matchedParts).toBe(0);
      expect(secondRun.prunedParts).toBe(0);
    } finally {
      library.close();
    }
  });
});

describe("library advanced search", () => {
  test("search hits across parts with roles, scopes, snippets, filters, tokens, and pagination", async () => {
    const { library } = setup();
    try {
      await importPack(library);
      const sessions = await library.listSessions();
      const s1 = sessions.find((session) => session.logicalId === S1_LOGICAL)!;
      const projects = await library.listProjects();
      const alpha = projects.find((project) => project.name === "Alpha Project")!;
      const beta = projects.find((project) => project.name === "Beta Project")!;
      expect(s1.byteSize).toBeGreaterThan(0);
      expect(alpha.sessionCount).toBe(1);
      expect(alpha.byteSize).toBeGreaterThan(0);
      await library.setSessionTags(S1_LOGICAL, ["alpha", "tagA"]);
      await library.setSessionTags(S2_LOGICAL, ["beta"]);
      await library.updateSessionFlags(S1_LOGICAL, { pinned: true });

      const all = await library.searchLibrary({ q: "needle" });
      expect(all.total).toBe(5);
      expect(all.hits).toHaveLength(5);
      expect(all.hasMore).toBe(false);
      expect(all.page).toBe(1);
      expect(all.limit).toBe(25);
      const alphaHit = all.hits.find((hit) => hit.sessionId === s1.id && hit.kind === "text")!;
      expect(alphaHit.logicalId).toBe(S1_LOGICAL);
      expect(alphaHit.title).toBe("Alpha Session");
      expect(alphaHit.projectName).toBe("Alpha Project");
      expect(alphaHit.vendor).toBe(VENDOR);
      expect(alphaHit.snippet).toContain("<mark>needle</mark>");
      expect(alphaHit.matchRanges.length).toBeGreaterThan(0);
      expect(alphaHit.partTypes.length).toBeGreaterThan(0);
      expect(alphaHit.messageId).toBeTruthy();

      const prefix = await library.searchLibrary({ q: "need" });
      expect(prefix.total).toBe(5);

      const byToolName = await library.searchLibrary({ q: "shell" });
      expect(byToolName.total).toBe(1);
      expect(byToolName.hits[0].kind).toBe("tool");

      const thinking = await library.searchLibrary({ q: "needle", scopes: ["thinking"] });
      expect(thinking.total).toBe(1);
      expect(thinking.hits[0].kind).toBe("reasoning");
      expect(thinking.hits[0].role).toBe("assistant");
      expect(thinking.hits[0].snippet).toContain("<mark>needle</mark>");

      const tools = await library.searchLibrary({ q: "needle", scopes: ["tools"] });
      expect(tools.total).toBe(1);
      expect(tools.hits[0].kind).toBe("tool");

      const user = await library.searchLibrary({ q: "needle", roles: ["user"] });
      expect(user.total).toBe(2);
      expect(user.hits.every((hit) => hit.role === "user")).toBe(true);

      const assistant = await library.searchLibrary({ q: "needle", scopes: ["assistant"] });
      expect(assistant.total).toBe(1);
      expect(assistant.hits.every((hit) => hit.kind === "text")).toBe(true);

      const byProvider = await library.searchLibrary({ q: "needle", provider: "prov-b" });
      expect(byProvider.total).toBe(1);
      expect(byProvider.hits[0].sessionId).not.toBe(s1.id);

      const byVendor = await library.searchLibrary({ q: "needle", vendor: VENDOR });
      expect(byVendor.total).toBe(5);

      const byProject = await library.searchLibrary({ q: "needle", projectId: alpha.id });
      expect(byProject.total).toBe(4);
      expect(byProject.hits.every((hit) => hit.projectId === alpha.id)).toBe(true);

      const byProjects = await library.searchLibrary({ q: "needle", projectIds: [beta.id] });
      expect(byProjects.total).toBe(1);

      const byTag = await library.searchLibrary({ q: "needle", tags: ["alpha"] });
      expect(byTag.total).toBe(4);
      const excluded = await library.searchLibrary({ q: "needle", excludeTags: ["alpha"] });
      expect(excluded.total).toBe(1);

      const pinned = await library.searchLibrary({ q: "needle", pinned: true });
      expect(pinned.total).toBe(4);
      const withAssets = await library.searchLibrary({ q: "needle", hasAssets: true });
      expect(withAssets.total).toBe(4);

      const byDate = await library.searchLibrary({
        q: "needle",
        after: "2026-01-02T00:00:00Z",
        before: "2026-01-02T23:59:59Z",
      });
      expect(byDate.total).toBe(3);
      expect(byDate.hits.every((hit) => hit.role === "assistant")).toBe(true);

      const paged = await library.searchLibrary({ q: "needle", page: 1, limit: 2 });
      expect(paged.hits).toHaveLength(2);
      expect(paged.total).toBe(5);
      expect(paged.hasMore).toBe(true);
      const lastPage = await library.searchLibrary({ q: "needle", page: 3, limit: 2 });
      expect(lastPage.hits).toHaveLength(1);
      expect(lastPage.hasMore).toBe(false);

      const emptyQuery = await library.searchLibrary({ scopes: ["thinking"], projectId: alpha.id });
      expect(emptyQuery.total).toBe(1);
      expect(emptyQuery.hits[0].kind).toBe("reasoning");

      const titleOnly = await library.searchLibrary({ q: "Alpha Session", scope: "title" });
      expect(titleOnly.total).toBe(5);
      expect(titleOnly.hits.every((hit) => hit.title === "Alpha Session")).toBe(true);

      const tokenTag = await library.searchLibrary({
        q: "needle",
        tokens: [{ key: "tag", value: "beta" } as JsonObject],
      });
      expect(tokenTag.total).toBe(1);

      const tokenTools = await library.searchLibrary({
        q: "needle",
        tokens: [{ key: "has", value: "tools" } as JsonObject],
      });
      expect(tokenTools.total).toBe(1);
      expect(tokenTools.hits[0].kind).toBe("tool");

      const tokenProject = await library.searchLibrary({
        q: "needle",
        tokens: [{ key: "project", value: "Alpha" } as JsonObject],
      });
      expect(tokenProject.total).toBe(4);

      const tokenChatTitle = await library.searchLibrary({
        q: "needle",
        tokens: [{ key: "chatTitle", value: "alpha" } as JsonObject],
      });
      expect(tokenChatTitle.total).toBe(4);

      const noMatch = await library.searchLibrary({ q: "needle", tokens: [{ key: "is", value: "pinned" }, { key: "tag", value: "beta" } as JsonObject] });
      expect(noMatch.total).toBe(0);
    } finally {
      library.close();
    }
  });

  test("getStats reports db path and positive library size including WAL", async () => {
    const { library } = setup();
    try {
      await importPack(library);
      const stats = await library.getStats();
      expect(stats.dbPath).toBe(library.dbPath);
      expect(stats.dbSizeBytes).toBeGreaterThan(0);
      expect(stats.packs).toBe(1);
      expect(stats.sessions).toBe(2);
      expect(stats.projects).toBe(2);
      expect(stats.messages).toBe(3);
      expect(stats.events).toBe(1);
      expect(stats.assets).toBe(1);
    } finally {
      library.close();
    }
  });

  test("search supports has:subagent and repeated has tokens", async () => {
    const { library } = setup();
    try {
      await importPack(library, {
        withSubagent: true,
        withAsset: false,
        richSubagent: true,
      });
      const sessions = await library.listSessions();
      const root = sessions.find((session) => session.logicalId === S1_LOGICAL)!;
      const sub = sessions.find((session) => session.logicalId === SUB_LOGICAL)!;
      const nested = sessions.find((session) => session.logicalId === SUB2_LOGICAL)!;
      const s2 = sessions.find((session) => session.logicalId === S2_LOGICAL)!;

      const viaFlag = await library.searchLibrary({ q: "needle", hasSubagent: true });
      expect(viaFlag.total).toBeGreaterThan(0);
      expect(new Set(viaFlag.hits.map((hit) => hit.sessionId))).toEqual(
        new Set([root.id, sub.id]),
      );
      expect(
        viaFlag.hits.some((hit) => hit.sessionId === nested.id || hit.sessionId === s2.id),
      ).toBe(false);

      const viaToken = await library.searchLibrary({
        q: "needle",
        tokens: [{ key: "has", value: "subagent" } as JsonObject],
      });
      expect(viaToken.total).toBe(viaFlag.total);

      const viaPlural = await library.searchLibrary({
        q: "needle",
        tokens: [{ key: "has", value: "subagents" } as JsonObject],
      });
      expect(viaPlural.total).toBe(viaFlag.total);

      const repeatedHas = await library.searchLibrary({
        tokens: [
          { key: "has", value: "thinking" } as JsonObject,
          { key: "has", value: "tools" } as JsonObject,
        ],
      });
      expect(repeatedHas.total).toBeGreaterThan(0);
      expect(
        repeatedHas.hits.every((hit) => root.id === hit.sessionId || sub.id === hit.sessionId || nested.id === hit.sessionId),
      ).toBe(true);
    } finally {
      library.close();
    }
  });
});
