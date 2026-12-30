import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";

import { createHandler } from "../server/app";
import { createExporter } from "../server/core/export";
import type { DecodedPack } from "../server/core/ports";
import type {
  CanonicalMessage,
  CanonicalProject,
  CanonicalSession,
} from "../server/core/types";
import { sha256Hex } from "../server/core/util";
import { buildManifest } from "../server/export/manifest";
import { JobManager } from "../server/jobs/service";
import { DrizzleLibraryStore } from "../server/library/store";
import { makeTempDir } from "./helpers";

const OPENCODE = "opencode-v1";

function makePack(): DecodedPack {
  const projects: CanonicalProject[] = [
    {
      id: "p1",
      name: "Alpha",
      worktree: "/tmp/alpha",
      iconColor: null,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-02T00:00:00.000Z",
      logicalId: "logical-p1",
      provenance: { vendor: OPENCODE },
    },
  ];
  const s1: CanonicalSession = {
    type: "session",
    id: "s1",
    projectId: "p1",
    parentId: null,
    title: "OpenCode chat",
    directory: "/tmp/alpha",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-02T00:00:00.000Z",
    vendor: OPENCODE,
    logicalId: `${OPENCODE}:s1`,
  };
  const s2: CanonicalSession = {
    ...s1,
    id: "s2",
    title: "Pi chat",
    vendor: "pi",
    logicalId: "pi:s2",
  };
  const m1: CanonicalMessage = {
    type: "message",
    id: "m1",
    sessionId: "s1",
    parentId: null,
    ordinal: 0,
    role: "assistant",
    kind: "message",
    createdAt: "2026-01-01T00:00:01.000Z",
    updatedAt: "2026-01-01T00:00:01.000Z",
    parts: [
      { type: "reasoning", id: "r1", text: "thinking needle secret" },
      {
        type: "tool",
        id: "t1",
        callId: "call1",
        name: "shell",
        input: { command: "echo hi" },
        output: "tool output needle",
        status: "completed",
      },
      { type: "text", id: "x1", text: "keep me" },
    ],
  };
  const m2: CanonicalMessage = {
    type: "message",
    id: "m2",
    sessionId: "s2",
    parentId: null,
    ordinal: 0,
    role: "user",
    kind: "message",
    createdAt: "2026-01-01T00:00:02.000Z",
    updatedAt: "2026-01-01T00:00:02.000Z",
    parts: [{ type: "text", id: "x2", text: "pi hello" }],
  };
  const manifest = buildManifest({
    profile: "readable",
    container: "zip",
    scope: "library",
    vendors: [OPENCODE, "pi"],
    sourceKind: "sqlite",
    projects: [{ id: "p1", name: "Alpha", worktree: "/tmp/alpha", sessionCount: 2 }],
    sessions: [
      {
        id: "s1",
        projectId: "p1",
        parentId: null,
        title: s1.title,
        vendor: OPENCODE,
        path: "sessions/s1.jsonl",
        messageCount: 1,
        eventCount: 0,
        createdAt: s1.createdAt,
        updatedAt: s1.updatedAt,
      },
      {
        id: "s2",
        projectId: "p1",
        parentId: null,
        title: s2.title,
        vendor: "pi",
        path: "sessions/s2.jsonl",
        messageCount: 1,
        eventCount: 0,
        createdAt: s2.createdAt,
        updatedAt: s2.updatedAt,
      },
    ],
    assets: [],
  });
  return {
    manifest,
    projects,
    sessions: new Map([
      ["s1", { session: s1, events: [], messages: [m1] }],
      ["s2", { session: s2, events: [], messages: [m2] }],
    ]),
    assets: new Map(),
    rawHash: sha256Hex(new Uint8Array([42])),
    byteSize: 128,
  };
}

async function setup() {
  const dir = makeTempDir("ocv-jobs-bg-");
  const library = new DrizzleLibraryStore(join(dir, "library.sqlite"));
  const imported = await library.importDecodedPack(makePack(), "bg.mbsksacc");
  const handler = createHandler({ store: library, library, fullMode: true });
  const sessions = await library.listSessions();
  const s1 = sessions.find((session) => session.logicalId === `${OPENCODE}:s1`)!;
  const s2 = sessions.find((session) => session.logicalId === "pi:s2")!;
  return { dir, library, handler, packId: imported.pack.id, s1, s2 };
}

async function pollJob(handler: (req: Request) => Promise<Response>, id: string) {
  let job: Record<string, any> | null = null;
  for (let i = 0; i < 400; i += 1) {
    const res = await handler(new Request(`http://local/api/jobs/${id}`));
    job = ((await res.json()) as Record<string, any>).job;
    if (job && ["completed", "failed", "canceled", "stalled"].includes(job.status)) break;
    await Bun.sleep(5);
  }
  return job;
}

describe("background job queue", () => {
  test("JobManager runs queued jobs one at a time in FIFO order", async () => {
    const jobs = new JobManager();
    const order: string[] = [];
    const first = await jobs.create("test", {}, { message: "first" });
    const second = await jobs.create("test", {}, { message: "second" });
    expect(first.status).toBe("queued");
    expect(second.status).toBe("queued");
    void jobs.start(first.id, async () => {
      order.push("first-start");
      await Bun.sleep(20);
      order.push("first-end");
      return { ok: true };
    });
    void jobs.start(second.id, async () => {
      order.push("second-start");
      order.push("second-end");
      return { ok: true };
    });
    const doneFirst = await jobs.wait(first.id);
    const doneSecond = await jobs.wait(second.id);
    expect(order).toEqual(["first-start", "first-end", "second-start", "second-end"]);
    expect(doneFirst?.status).toBe("completed");
    expect(doneSecond?.status).toBe("completed");
  });

  test("POST /api/library/prune queues a prune job and clears thinking", async () => {
    const { library, handler, s1 } = await setup();
    try {
      const res = await handler(
        new Request("http://local/api/library/prune", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ classes: ["thinking"], scope: { sessionIds: [s1.id] } }),
        }),
      );
      expect(res.status).toBe(202);
      const body = (await res.json()) as Record<string, any>;
      expect(body.job.type).toBe("prune-parts");
      const job = await pollJob(handler, body.job.id);
      expect(job?.status).toBe("completed");
      expect(job?.result?.prunedParts).toBe(1);
      const transcript = await library.getTranscript(s1.id);
      expect(JSON.stringify(transcript)).not.toContain("thinking needle secret");
      expect(JSON.stringify(transcript)).toContain("[pruned thinking]");

      const toolRes = await handler(
        new Request("http://local/api/library/prune", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            classes: ["tool_call", "tool_output"],
            scope: { sessionIds: [s1.id] },
          }),
        }),
      );
      expect(toolRes.status).toBe(202);
      const toolJob = await pollJob(handler, ((await toolRes.json()) as any).job.id);
      expect(toolJob?.status).toBe("completed");
      expect(toolJob?.result?.prunedParts).toBe(1);
      const afterTools = await library.getTranscript(s1.id);
      expect(JSON.stringify(afterTools)).not.toContain("tool output needle");
    } finally {
      library.close();
    }
  });

  test("single chat delete is queued and idempotent when repeated", async () => {
    const { library, handler, s2 } = await setup();
    try {
      const res = await handler(
        new Request(`http://local/api/library/sessions/${encodeURIComponent(s2.id)}`, {
          method: "DELETE",
        }),
      );
      expect(res.status).toBe(202);
      const body = (await res.json()) as Record<string, any>;
      expect(body.job.type).toBe("delete-session");
      const job = await pollJob(handler, body.job.id);
      expect(job?.status).toBe("completed");
      expect(job?.result?.result?.deleted).toBeGreaterThanOrEqual(1);
      expect(await library.getSession(s2.id)).toBeNull();

      const again = await handler(
        new Request(`http://local/api/library/sessions/${encodeURIComponent(s2.id)}`, {
          method: "DELETE",
        }),
      );
      expect(again.status).toBe(200);
      const againBody = (await again.json()) as Record<string, any>;
      expect(againBody.alreadyDeleted).toBe(true);
    } finally {
      library.close();
    }
  });

  test("delete provider queues and removes only that provider's library chats", async () => {
    const { library, handler, s1, s2 } = await setup();
    try {
      const res = await handler(
        new Request("http://local/api/library/providers/opencode", { method: "POST" }),
      );
      expect(res.status).toBe(202);
      const body = (await res.json()) as Record<string, any>;
      expect(body.job.type).toBe("delete-provider");
      const job = await pollJob(handler, body.job.id);
      expect(job?.status).toBe("completed");
      expect(job?.result?.removedSessions).toBe(1);
      expect(await library.getSession(s1.id)).toBeNull();
      expect(await library.getSession(s2.id)).not.toBeNull();
    } finally {
      library.close();
    }
  });

  test("list delete supports list-only and list-plus-chats modes", async () => {
    const { library, handler, s2 } = await setup();
    try {
      const makeList = async (name: string) => {
        const res = await handler(
          new Request("http://local/api/lists", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ name }),
          }),
        );
        return ((await res.json()) as Record<string, any>).list;
      };
      const keepList = await makeList("Keep chats");
      const deleteList = await makeList("Delete chats");
      for (const list of [keepList, deleteList]) {
        const add = await handler(
          new Request(`http://local/api/lists/${list.id}/items`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              kind: "chat",
              chatId: `library::${s2.id}`,
              label: s2.title,
            }),
          }),
        );
        expect(add.status).toBe(201);
      }

      const keepRes = await handler(
        new Request(`http://local/api/lists/${keepList.id}`, { method: "DELETE" }),
      );
      expect(keepRes.status).toBe(200);
      expect(await library.getSession(s2.id)).not.toBeNull();
      expect((await library.listSavedLists()).some((list) => list.id === keepList.id)).toBe(false);

      const deleteRes = await handler(
        new Request(`http://local/api/lists/${deleteList.id}?deleteChats=1`, {
          method: "DELETE",
        }),
      );
      expect(deleteRes.status).toBe(202);
      const body = (await deleteRes.json()) as Record<string, any>;
      expect(body.job.type).toBe("delete-list");
      const job = await pollJob(handler, body.job.id);
      expect(job?.status).toBe("completed");
      expect(await library.getSession(s2.id)).toBeNull();
      expect((await library.listSavedLists()).some((list) => list.id === deleteList.id)).toBe(false);
    } finally {
      library.close();
    }
  });

  test("async archive import and library export run as queued jobs", async () => {
    const { dir, library } = await setup();
    try {
      const exported = await createExporter(library).exportLibrary([library], {});
      const target = new DrizzleLibraryStore(join(dir, "target.sqlite"));
      try {
        const targetHandler = createHandler({ store: target, library: target, fullMode: true });
        const importRes = await targetHandler(
          new Request("http://local/api/archives/import?async=1", {
            method: "POST",
            headers: {
              "Content-Type": "application/octet-stream",
              "x-filename": encodeURIComponent("exported.mbsksacc"),
            },
            body: exported.bytes as unknown as BodyInit,
          }),
        );
        expect(importRes.status).toBe(202);
        const importBody = (await importRes.json()) as Record<string, any>;
        expect(importBody.job.type).toBe("import-archive");
        const importJob = await pollJob(targetHandler, importBody.job.id);
        expect(importJob?.status).toBe("completed");
        expect(importJob?.result?.pack?.sessionCount).toBe(2);
        expect((await target.listSessions()).length).toBe(2);

        const exportRes = await targetHandler(
          new Request("http://local/api/export", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ sourceId: "library", format: "mbsksacc", async: true }),
          }),
        );
        expect(exportRes.status).toBe(202);
        const exportBody = (await exportRes.json()) as Record<string, any>;
        expect(exportBody.job.type).toBe("export-library");
        const exportJob = await pollJob(targetHandler, exportBody.job.id);
        expect(exportJob?.status).toBe("completed");
        expect(existsSync(String(exportJob?.result?.filePath))).toBe(true);
        const download = await targetHandler(
          new Request(`http://local/api/jobs/${exportJob!.id}/download`),
        );
        expect(download.status).toBe(200);
        expect(download.headers.get("content-type")).toContain("mbsksacc");
        expect(await download.blob()).toBeDefined();
      } finally {
        target.close();
      }
    } finally {
      library.close();
    }
  });
});
