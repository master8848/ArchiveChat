import { describe, expect, test } from "bun:test";
import { join } from "node:path";

import { OpenCodeV1Store } from "../src/adapters/opencode-v1";
import { createHandler } from "../src/app";
import type { DecodedPack } from "../src/core/ports";
import type {
  CanonicalMessage,
  CanonicalProject,
  CanonicalSession,
} from "../src/core/types";
import { sha256Hex } from "../src/core/util";
import { buildManifest } from "../src/export/manifest";
import { DrizzleLibraryStore } from "../src/library/store";
import { createV1Db, makeTempDir } from "./helpers";

const ASSET_BYTES = new Uint8Array([7, 8, 9]);
const ASSET_SHA = sha256Hex(ASSET_BYTES);

function message(id: string, ordinal: number, withAsset: boolean): CanonicalMessage {
  return {
    type: "message",
    id,
    parentId: null,
    ordinal,
    role: ordinal === 0 ? "user" : "assistant",
    kind: "message",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    parts: [
      { type: "text", id: `${id}-text`, text: `hello ${id}` },
      ...(withAsset
        ? [
            {
              type: "file" as const,
              id: `${id}-file`,
              assetId: ASSET_SHA,
              sha256: ASSET_SHA,
              name: "shot.png",
              mime: "image/png",
              size: ASSET_BYTES.byteLength,
            },
          ]
        : []),
    ],
  };
}

function makeTwoSessionPack(): DecodedPack {
  const project: CanonicalProject = {
    id: "p1",
    name: "Remove Proj",
    worktree: "/tmp/remove-proj",
    iconColor: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-02T00:00:00.000Z",
    logicalId: "logical-remove-proj",
    provenance: { vendor: "opencode-v1" },
  };
  const root: CanonicalSession = {
    type: "session",
    id: "s1",
    projectId: "p1",
    parentId: null,
    title: "Remove me",
    directory: "/tmp/remove-proj",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-02T00:00:00.000Z",
    vendor: "opencode-v1",
    logicalId: "opencode-v1:s1",
  };
  const sub: CanonicalSession = {
    ...root,
    id: "s1-sub",
    parentId: "s1",
    title: "Sub of remove me",
    logicalId: "opencode-v1:s1-sub",
  };
  const keep: CanonicalSession = {
    ...root,
    id: "s2",
    title: "Keep me",
    logicalId: "opencode-v1:s2",
  };
  const manifest = buildManifest({
    profile: "readable",
    container: "zip",
    scope: "library",
    vendors: ["opencode-v1"],
    sourceKind: "sqlite",
    projects: [
      { id: "p1", name: "Remove Proj", worktree: "/tmp/remove-proj", sessionCount: 3 },
    ],
    sessions: [
      { id: "s1", projectId: "p1", parentId: null, title: "Remove me", vendor: "opencode-v1", path: "sessions/s1.jsonl", messageCount: 2, eventCount: 0, createdAt: root.createdAt, updatedAt: root.updatedAt },
      { id: "s1-sub", projectId: "p1", parentId: "s1", title: "Sub of remove me", vendor: "opencode-v1", path: "sessions/s1-sub.jsonl", messageCount: 1, eventCount: 0, createdAt: root.createdAt, updatedAt: root.updatedAt },
      { id: "s2", projectId: "p1", parentId: null, title: "Keep me", vendor: "opencode-v1", path: "sessions/s2.jsonl", messageCount: 1, eventCount: 0, createdAt: root.createdAt, updatedAt: root.updatedAt },
    ],
    assets: [
      { sha256: ASSET_SHA, path: `assets/${ASSET_SHA}.png`, mime: "image/png", size: ASSET_BYTES.byteLength, name: "shot.png" },
    ],
  });
  return {
    manifest,
    projects: [project],
    sessions: new Map([
      ["s1", { session: root, events: [], messages: [message("m1", 0, true), message("m2", 1, false)] }],
      ["s1-sub", { session: sub, events: [], messages: [message("sm1", 0, true)] }],
      ["s2", { session: keep, events: [], messages: [message("km1", 0, false)] }],
    ]),
    assets: new Map([
      [ASSET_SHA, { data: ASSET_BYTES, mime: "image/png", ext: "png", name: "shot.png" }],
    ]),
    rawHash: sha256Hex(new Uint8Array([11, 12])),
    byteSize: 200,
  };
}

describe("export and remove", () => {
  test("library deleteSessions removes a session tree and keeps metadata, projects and other sessions", async () => {
    const library = new DrizzleLibraryStore(join(makeTempDir("ocv-remove-"), "lib.db"));
    const imported = await library.importDecodedPack(makeTwoSessionPack(), "two.mbsksacc");
    const packId = imported.pack.id;
    const projectId = (await library.listProjects())[0].id;

    await library.setSessionTags("opencode-v1:s1", ["removed-but-remembered"]);
    await library.updateSessionFlags("opencode-v1:s1", { starred: true, note: "keep note" });
    await library.setSessionTags("opencode-v1:s2", ["kept"]);

    const result = await library.deleteSessions([`${packId}:ses:s1`]);
    expect(result.removedSessions).toBe(2);

    const sessions = await library.listSessions();
    expect(sessions.map((session) => session.id)).toEqual([`${packId}:ses:s2`]);
    expect(await library.getProject(projectId)).not.toBeNull();
    expect((await library.listPacks())[0].sessionCount).toBe(1);
    expect((await library.listPacks())[0].messageCount).toBe(1);
    expect(await library.getAsset(ASSET_SHA)).toBeNull();

    const removedMeta = await library.getSessionMetadata!("opencode-v1:s1");
    expect(removedMeta?.tags).toEqual(["removed-but-remembered"]);
    expect(removedMeta?.note).toBe("keep note");
    const keptMeta = await library.getSessionMetadata!("opencode-v1:s2");
    expect(keptMeta?.tags).toEqual(["kept"]);
  });

  test("single-session mbsksacc export removes the exported library session only when requested", async () => {
    const library = new DrizzleLibraryStore(join(makeTempDir("ocv-remove-route-"), "lib.db"));
    const imported = await library.importDecodedPack(makeTwoSessionPack(), "two.mbsksacc");
    const packId = imported.pack.id;
    const handler = createHandler({ store: library, library, fullMode: true });

    const sessionId = `${packId}:ses:s2`;
    const response = await handler(
      new Request(
        `http://local/api/sessions/${encodeURIComponent(sessionId)}/export?format=mbsksacc&deleteFromLibrary=1&source=library`,
      ),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("mbsksacc");
    const bytes = new Uint8Array(await response.arrayBuffer());
    expect(bytes.byteLength).toBeGreaterThan(0);
    expect((await library.listSessions()).some((session) => session.id === sessionId)).toBe(false);
    expect((await library.listProjects()).length).toBe(1);
  });

  test("vendor session export rejects deleteFromLibrary with 403", async () => {
    const dir = makeTempDir("ocv-remove-vendor-");
    const path = join(dir, "v1.db");
    const db = createV1Db(path);
    db.close();
    const store = new OpenCodeV1Store({ kind: "sqlite", path }, false);
    const handler = createHandler({ store, fullMode: false });
    try {
      const response = await handler(
        new Request("http://local/api/sessions/ses_1/export?format=mbsksacc&deleteFromLibrary=1"),
      );
      expect(response.status).toBe(403);
      expect(await store.getSession("ses_1")).not.toBeNull();
    } finally {
      store.close?.();
    }
  });
});

describe("library export route removal and vendor import", () => {
  test("POST /api/export removes selected library session only after successful export", async () => {
    const library = new DrizzleLibraryStore(join(makeTempDir("ocv-export-remove-"), "lib.db"));
    const imported = await library.importDecodedPack(makeTwoSessionPack(), "two.mbsksacc");
    const packId = imported.pack.id;
    const handler = createHandler({ store: library, library, fullMode: true });
    const sessionId = `${packId}:ses:s2`;

    const res = await handler(
      new Request("http://local/api/export", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sourceId: "library",
          sessionId,
          format: "mbsksacc",
          deleteFromLibrary: true,
        }),
      }),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("mbsksacc");
    expect((await res.arrayBuffer()).byteLength).toBeGreaterThan(0);
    expect((await library.listSessions()).some((session) => session.id === sessionId)).toBe(false);
    expect((await library.listProjects()).length).toBe(1);
  });

  test("POST /api/export rejects remove for vendor sources and missing selection", async () => {
    const dir = makeTempDir("ocv-export-vendor-");
    const path = join(dir, "v1.db");
    const db = createV1Db(path);
    db.close();
    const store = new OpenCodeV1Store({ kind: "sqlite", path }, false);
    const library = new DrizzleLibraryStore(join(dir, "lib.db"));
    const handler = createHandler({ store, library, fullMode: true });
    try {
      const res = await handler(
        new Request("http://local/api/export", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            sourceId: "opencode-v1",
            sessionId: "ses_1",
            format: "mbsksacc",
            deleteFromLibrary: true,
          }),
        }),
      );
      expect(res.status).toBe(403);
      expect(await store.getSession("ses_1")).not.toBeNull();
    } finally {
      store.close?.();
    }
  });

  test("POST /api/import/vendor copies sessions older than 7 days without touching vendor", async () => {
    const dir = makeTempDir("ocv-import-vendor-");
    const path = join(dir, "v1.db");
    const db = createV1Db(path);
    db.close();
    const store = new OpenCodeV1Store({ kind: "sqlite", path }, false);
    const library = new DrizzleLibraryStore(join(dir, "lib.db"));
    const handler = createHandler({ store, library, fullMode: true });
    try {
      const previewRes = await handler(
        new Request("http://local/api/import/vendor/preview", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sourceId: "opencode-v1" }),
        }),
      );
      expect(previewRes.status).toBe(200);
      const preview = (await previewRes.json()) as Record<string, any>;
      expect(preview.mode).toBe("copy");
      expect(preview.resolved.rules.scope.olderThanDays).toBe(7);
      expect(preview.preflight.eligibleRoots.sort()).toEqual(["ses_1", "ses_2"]);

      const res = await handler(
        new Request("http://local/api/import/vendor", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sourceId: "opencode-v1" }),
        }),
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as Record<string, any>;
      expect(body.ok).toBe(true);
      expect(body.mode).toBe("copy");
      expect(body.result.copied.sort()).toEqual(["ses_1", "ses_2"]);
      expect(await store.getSession("ses_1")).not.toBeNull();
      expect(await store.getSession("ses_2")).not.toBeNull();
      const packs = await library.listPacks();
      expect(packs.length).toBe(1);
      expect(packs[0].sessionCount).toBe(3);
    } finally {
      store.close?.();
    }
  });

  test("POST /api/import/vendor async job honors date selection and completes", async () => {
    const dir = makeTempDir("ocv-import-vendor-async-");
    const path = join(dir, "v1.db");
    const db = createV1Db(path);
    db.close();
    const store = new OpenCodeV1Store({ kind: "sqlite", path }, false);
    const library = new DrizzleLibraryStore(join(dir, "lib.db"));
    const handler = createHandler({ store, library, fullMode: true });
    try {
      const after = 1700000000000 + 150;
      const previewRes = await handler(
        new Request("http://local/api/import/vendor/preview", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            sourceId: "opencode-v1",
            mode: "copy",
            includeSubagents: true,
            timeBasis: "created",
            after,
            selection: { mode: "all", timeBasis: "created", after },
          }),
        }),
      );
      expect(previewRes.status).toBe(200);
      const preview = (await previewRes.json()) as Record<string, any>;
      expect(preview.resolved.rules.scope?.olderThanDays).toBeUndefined();
      expect(preview.preflight.entries.every((entry: any) => typeof entry.createdAt === "number")).toBe(true);
      expect(preview.preflight.eligibleRoots.sort()).toEqual(["ses_2"]);

      const res = await handler(
        new Request("http://local/api/import/vendor", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            sourceId: "opencode-v1",
            mode: "copy",
            includeSubagents: true,
            async: true,
            timeBasis: "created",
            after,
            selection: { mode: "all", timeBasis: "created", after },
          }),
        }),
      );
      expect(res.status).toBe(202);
      const queued = (await res.json()) as Record<string, any>;
      const jobId = queued.job?.id as string;
      expect(jobId).toBeTruthy();
      let job: Record<string, any> | null = null;
      for (let attempt = 0; attempt < 100; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 10));
        const jobRes = await handler(new Request(`http://local/api/jobs/${jobId}`));
        job = ((await jobRes.json()) as Record<string, any>).job;
        if (job && job.status !== "queued" && job.status !== "running") break;
      }
      expect(job?.status).toBe("completed");
      expect(job?.result?.ok).toBe(true);
      expect(job?.result?.copied).toEqual(["ses_2"]);
    } finally {
      store.close?.();
    }
  });

});

describe("job retry", () => {
  test("marks orphaned running jobs as stalled after restart", async () => {
    const dir = makeTempDir("ocv-stalled-");
    const path = join(dir, "v1.db");
    const db = createV1Db(path);
    db.close();
    const store = new OpenCodeV1Store({ kind: "sqlite", path }, false);
    const library = new DrizzleLibraryStore(join(dir, "lib.db"));
    try {
      const staleJob = await library.createJob!(
        "import-vendor",
        { sourceId: "opencode-v1" },
        { total: 2, message: "Importing" },
      );
      await library.updateJob!(staleJob.id, {
        status: "running",
        startedAt: new Date().toISOString(),
        progress: 1,
      });
      const handler = createHandler({ store, library, fullMode: true });
      const jobsRes = await handler(new Request("http://local/api/jobs"));
      const jobsBody = (await jobsRes.json()) as Record<string, any>;
      const job = jobsBody.jobs.find((item: any) => item.id === staleJob.id);
      expect(job?.status).toBe("stalled");
      expect(job?.completedAt).toBeTruthy();
    } finally {
      store.close?.();
    }
  });

  test("POST /api/jobs/:id/retry recreates and completes a failed import-vendor job", async () => {
    const dir = makeTempDir("ocv-retry-");
    const path = join(dir, "v1.db");
    const db = createV1Db(path);
    db.close();
    const store = new OpenCodeV1Store({ kind: "sqlite", path }, false);
    const library = new DrizzleLibraryStore(join(dir, "lib.db"));
    const handler = createHandler({ store, library, fullMode: true });
    try {
      const failed = await library.createJob!(
        "import-vendor",
        { sourceId: "opencode-v1", sessionIds: ["ses_1"] },
        { total: 8, message: "Queued vendor import" },
      );
      await library.updateJob!(failed.id, {
        status: "failed",
        error: "simulated failure",
        completedAt: new Date().toISOString(),
      });
      const res = await handler(
        new Request(`http://local/api/jobs/${failed.id}/retry`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: "{}",
        }),
      );
      expect(res.status).toBe(202);
      const body = (await res.json()) as Record<string, any>;
      expect(body.ok).toBe(true);
      expect(body.job.id).not.toBe(failed.id);
      const jobId = body.job.id as string;
      let job: Record<string, any> | null = null;
      for (let i = 0; i < 300; i += 1) {
        const poll = await handler(new Request(`http://local/api/jobs/${jobId}`));
        job = (await poll.json()).job;
        if (job && ["completed", "failed", "canceled"].includes(job.status)) break;
        await Bun.sleep(10);
      }
      expect(job?.status).toBe("completed");
      expect(job?.result?.copied).toEqual(["ses_1"]);
      expect(await store.getSession("ses_1")).not.toBeNull();
    } finally {
      store.close?.();
    }
  });
});
