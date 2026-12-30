import { describe, expect, test } from "bun:test";
import { join } from "node:path";

import { OpenCodeV1Store } from "../server/adapters/opencode-v1";
import { OpenCodeV2Store } from "../server/adapters/opencode-v2";
import { createHandler } from "../server/app";
import type { SessionStore } from "../server/core/ports";
import type { Message, Project, Session } from "../server/core/types";
import { DrizzleLibraryStore } from "../server/library/store";
import { createV1Db, makeTempDir } from "./helpers";

function v1Store(write = false) {
  const dir = makeTempDir("ocv-cp-");
  const path = join(dir, "v1.db");
  const db = createV1Db(path);
  db.close();
  return { dir, path, store: new OpenCodeV1Store({ kind: "sqlite", path }, write) };
}

function makeSession(id: string, updatedAt: number, extra: Partial<Session> = {}): Session {
  return {
    id,
    projectId: "p",
    parentId: null,
    title: id,
    summary: null,
    directory: null,
    vendor: "fake-vendor",
    createdAt: 1_000,
    updatedAt,
    ...extra,
  };
}

function fakeMoveStore(sessions: Session[], childrenByParent: Record<string, Session[]> = {}) {
  let evictCalls = 0;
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
      evict: true,
    },
    async listProjects(): Promise<Project[]> {
      return [];
    },
    async listProjectSessions(): Promise<{ total: number; sessions: Session[] }> {
      return { total: sessions.length, sessions };
    },
    async searchSessions(): Promise<{ total: number; sessions: Session[] }> {
      return { total: sessions.length, sessions };
    },
    async listSessions(): Promise<Session[]> {
      return sessions;
    },
    async getSession(id: string): Promise<Session | null> {
      return sessions.find((s) => s.id === id) ?? null;
    },
    async getTranscript(): Promise<Message[]> {
      return [];
    },
    async listSubagents(id: string): Promise<Session[]> {
      return childrenByParent[id] ?? [];
    },
    async listEvents() {
      return [];
    },
    async evictSessions(ids: string[]) {
      evictCalls += 1;
      return { evicted: ids, failed: [] };
    },
  };
  return { store, evictCalls: () => evictCalls };
}

async function parse(res: Response): Promise<Record<string, any>> {
  return (await res.json()) as Record<string, any>;
}

async function jsonPost(handler: (req: Request) => Promise<Response>, path: string, body: unknown) {
  return handler(
    new Request(`http://local${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

describe("collection policies", () => {
  test("CRUD works and missing policy preview/run return 404", async () => {
    const library = new DrizzleLibraryStore(join(makeTempDir("ocv-cp-crud-"), "lib.db"));
    const fake = fakeMoveStore([makeSession("s1", 1_000)]);
    const handler = createHandler({ store: fake.store, library, fullMode: true });

    const createRes = await jsonPost(handler, "/api/collection-policies", {
      id: "pol-crud",
      name: "Crud policy",
      rules: { reasoning: "drop" },
    });
    expect(createRes.status).toBe(201);
    const created = await parse(createRes);
    expect(created.policy.id).toBe("pol-crud");

    const listRes = await handler(new Request("http://local/api/collection-policies"));
    const listed = await parse(listRes);
    expect(listed.policies.some((p: any) => p.id === "pol-crud")).toBe(true);

    const getRes = await handler(new Request("http://local/api/collection-policies/pol-crud"));
    expect(getRes.status).toBe(200);
    expect((await parse(getRes)).policy.name).toBe("Crud policy");

    const patchRes = await handler(
      new Request("http://local/api/collection-policies/pol-crud", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Renamed", rules: { reasoning: "keep" } }),
      }),
    );
    expect(patchRes.status).toBe(200);
    const patched = await parse(patchRes);
    expect(patched.policy.name).toBe("Renamed");
    expect(patched.policy.rules.reasoning).toBe("keep");

    const missingPreview = await jsonPost(
      handler,
      "/api/collection-policies/missing/preview",
      { sourceId: "fake-vendor" },
    );
    expect(missingPreview.status).toBe(404);
    const missingRun = await jsonPost(handler, "/api/collection-policies/missing/run", {
      sourceId: "fake-vendor",
    });
    expect(missingRun.status).toBe(404);
    const missingGet = await handler(new Request("http://local/api/collection-policies/missing"));
    expect(missingGet.status).toBe(404);

    const deleteRes = await handler(
      new Request("http://local/api/collection-policies/pol-crud", { method: "DELETE" }),
    );
    expect(deleteRes.status).toBe(200);
    const deleteAgain = await handler(
      new Request("http://local/api/collection-policies/pol-crud", { method: "DELETE" }),
    );
    expect(deleteAgain.status).toBe(404);
  });

  test("preview applies age cutoff to updatedAt and skips recent/active sessions without mutating", async () => {
    const now = 1_800_000_000_000;
    const day = 86_400_000;
    const old = makeSession("old-root", now - 100 * day);
    const recent = makeSession("recent-root", now - day);
    const active = makeSession("active-root", now - 100 * day, { status: "active" });
    const fake = fakeMoveStore([old, recent, active]);
    const library = new DrizzleLibraryStore(join(makeTempDir("ocv-cp-age-"), "lib.db"));
    const handler = createHandler({ store: fake.store, library, fullMode: true });

    await jsonPost(handler, "/api/collection-policies", {
      id: "pol-age",
      name: "Age policy",
      rules: {
        scope: { olderThanDays: 30 },
        profile: "compact",
        retentionDays: 5,
        includeSubagents: false,
        toolCalls: "drop_output",
      },
    });

    const res = await jsonPost(handler, "/api/collection-policies/pol-age/preview", {
      sourceId: "fake-vendor",
      now,
    });
    expect(res.status).toBe(200);
    const body = await parse(res);
    expect(body.ok).toBe(true);
    expect(body.mode).toBe("copy");
    expect(body.policy.id).toBe("pol-age");
    expect(body.preflight.eligibleRoots).toEqual(["old-root"]);
    const entries = body.preflight.entries as Array<Record<string, any>>;
    expect(entries.find((e) => e.rootId === "old-root")?.eligible).toBe(true);
    expect(entries.find((e) => e.rootId === "recent-root")).toMatchObject({
      eligible: false,
      reason: "too_recent",
    });
    expect(entries.find((e) => e.rootId === "active-root")).toMatchObject({
      eligible: false,
      active: true,
      reason: "active",
    });
    expect(body.resolved).toEqual({
      mode: "copy",
      rules: {
        toolCalls: "drop_output",
        scope: { olderThanDays: 30 },
      },
      presetId: null,
      profile: "compact",
      includeSubagents: false,
      retentionDays: 5,
      skipBackup: false,
      confirmIrreversible: false,
    });
    expect(fake.evictCalls()).toBe(0);
  });

  test("defaults to 7-day age scope and supports ageDays/olderThanDays aliases", async () => {
    const now = 1_800_000_000_000;
    const day = 86_400_000;
    const fake = fakeMoveStore([
      makeSession("ten-days", now - 10 * day),
      makeSession("twenty-days", now - 20 * day),
      makeSession("fresh", now - day),
    ]);
    const library = new DrizzleLibraryStore(join(makeTempDir("ocv-cp-default-"), "lib.db"));
    const handler = createHandler({ store: fake.store, library, fullMode: true });

    await jsonPost(handler, "/api/collection-policies", {
      id: "pol-default",
      name: "Default age",
      rules: { reasoning: "drop" },
    });
    const defaultRes = await jsonPost(handler, "/api/collection-policies/pol-default/preview", {
      sourceId: "fake-vendor",
      now,
    });
    expect(defaultRes.status).toBe(200);
    const defaultBody = await parse(defaultRes);
    expect(defaultBody.resolved.rules.scope.olderThanDays).toBe(7);
    expect(defaultBody.preflight.eligibleRoots).toEqual(["ten-days", "twenty-days"]);
    expect(defaultBody.preflight.skipped.some((s: any) => s.sessionId === "fresh")).toBe(true);

    await jsonPost(handler, "/api/collection-policies", {
      id: "pol-alias",
      name: "Alias age",
      rules: { ageDays: 14, reasoning: "drop" },
    });
    const aliasRes = await jsonPost(handler, "/api/collection-policies/pol-alias/preview", {
      sourceId: "fake-vendor",
      now,
    });
    expect(aliasRes.status).toBe(200);
    const aliasBody = await parse(aliasRes);
    expect(aliasBody.resolved.rules.scope.olderThanDays).toBe(14);
    expect(aliasBody.preflight.eligibleRoots).toEqual(["twenty-days"]);

    await jsonPost(handler, "/api/collection-policies", {
      id: "pol-top-alias",
      name: "Top alias age",
      rules: { olderThanDays: 15, reasoning: "drop" },
    });
    const topAliasRes = await jsonPost(
      handler,
      "/api/collection-policies/pol-top-alias/preview",
      { sourceId: "fake-vendor", now },
    );
    expect(topAliasRes.status).toBe(200);
    expect((await parse(topAliasRes)).resolved.rules.scope.olderThanDays).toBe(15);
  });

  test("sync run executes move/evict with backup, target pack and audit", async () => {
    const { dir, store } = v1Store();
    const library = new DrizzleLibraryStore(join(dir, "lib.db"));
    const handler = createHandler({ store, library, fullMode: true });

    await jsonPost(handler, "/api/collection-policies", {
      id: "pol-run",
      name: "Run policy",
      rules: { mode: "clear", toolCalls: "drop_output", reasoning: "drop", retentionDays: 3 },
    });

    const res = await jsonPost(handler, "/api/collection-policies/pol-run/run", {
      sourceId: "opencode-v1",
      sessionIds: ["ses_1"],
    });
    expect(res.status).toBe(200);
    const body = await parse(res);
    expect(body.ok).toBe(true);
    expect(body.mode).toBe("clear");
    expect(body.policy.id).toBe("pol-run");
    expect(body.result.status).toBe("completed");
    expect(body.result.evicted).toEqual(["ses_1"]);
    expect(body.result.backupPackId).toBeTruthy();
    expect(body.result.targetPackId).toBeTruthy();
    expect(body.result.auditId).toBeTruthy();
    expect(await store.getSession("ses_1")).toBeNull();
    expect(await store.getSession("ses_2")).not.toBeNull();

    const packs = await library.listPacks();
    const backup = packs.find((p) => p.id === body.result.backupPackId)!;
    const target = packs.find((p) => p.id === body.result.targetPackId)!;
    expect(backup.origin).toBe("backup");
    expect(target.origin).toBe("move-evict");
    expect(target.cleanup?.operations).toContain("drop_reasoning");
    const audits = await library.listEvictionAudits!();
    expect(audits.length).toBe(1);
    expect(audits[0].status).toBe("completed");
    expect(audits[0].sourceId).toBe("opencode-v1");
  });

  test("async run creates persistent job and applies preset/profile mapping", async () => {
    const { dir, store } = v1Store();
    const library = new DrizzleLibraryStore(join(dir, "lib.db"));
    const handler = createHandler({ store, library, fullMode: true });

    const presetRes = await jsonPost(handler, "/api/cleanup/presets", {
      name: "No reasoning",
      rules: { reasoning: "drop", toolCalls: "keep_full" },
    });
    expect(presetRes.status).toBe(201);
    const presetId = (await parse(presetRes)).preset.id as string;

    await jsonPost(handler, "/api/collection-policies", {
      id: "pol-async",
      name: "Async policy",
      rules: {
        clearSource: true,
        presetName: "No reasoning",
        profile: "compact",
        retentionDays: 2,
        cleanup: { toolCalls: "drop_output" },
      },
    });

    const res = await jsonPost(handler, "/api/collection-policies/pol-async/run?async=1", {
      sourceId: "opencode-v1",
      sessionIds: ["ses_1"],
    });
    expect(res.status).toBe(202);
    const body = await parse(res);
    expect(body.ok).toBe(true);
    expect(body.mode).toBe("clear");
    expect(body.job.type).toBe("collection-policy");
    expect(body.job.payload.mode).toBe("clear");
    expect(body.job.total).toBe(8);
    expect(body.job.message).toBe("Collect policy: Async policy");
    expect(body.job.payload).toMatchObject({
      policyId: "pol-async",
      name: "Async policy",
      sourceId: "opencode-v1",
    });

    const jobId = body.job.id as string;
    let job: Record<string, any> | null = null;
    for (let i = 0; i < 300; i += 1) {
      const poll = await handler(new Request(`http://local/api/jobs/${jobId}`));
      job = (await parse(poll)).job;
      if (job && ["completed", "failed", "canceled"].includes(job.status)) break;
      await Bun.sleep(10);
    }
    expect(job?.status).toBe("completed");
    expect(job?.result?.status).toBe("completed");
    expect(job?.result?.evicted).toEqual(["ses_1"]);
    expect(await store.getSession("ses_1")).toBeNull();
    const target = await library.getPack(job!.result.targetPackId as string);
    expect(target?.profile).toBe("compact");
    expect(target?.cleanup?.presetId).toBe(presetId);
    expect(target?.cleanup?.operations).toContain("drop_reasoning");
    expect(target?.cleanup?.operations).toContain("drop_tool_output");
    const jobs = await handler(new Request("http://local/api/jobs"));
    expect((await parse(jobs)).jobs.some((item: any) => item.id === jobId)).toBe(true);
    expect((await library.listEvictionAudits!()).length).toBe(1);
  });

  test("preset id/profile/scope mapping merges explicit cleanup rules", async () => {
    const now = 1_800_000_000_000;
    const day = 86_400_000;
    const fake = fakeMoveStore([
      makeSession("old-root", now - 60 * day),
      makeSession("recent-root", now - day),
    ]);
    const library = new DrizzleLibraryStore(join(makeTempDir("ocv-cp-map-"), "lib.db"));
    const preset = await library.saveCleanupPreset!({
      id: "preset-lean",
      name: "Lean",
      description: "",
      version: 2,
      rules: { reasoning: "drop", toolCalls: "keep_full" },
      builtin: false,
    });
    const handler = createHandler({ store: fake.store, library, fullMode: true });

    await jsonPost(handler, "/api/collection-policies", {
      id: "pol-map",
      name: "Mapped policy",
      rules: {
        presetId: preset.id,
        profile: "compact",
        cleanup: { toolCalls: "drop_output", assets: { gcUnreferenced: true } },
        scope: { olderThanDays: 30 },
        retentionDays: 4,
        includeSubagents: false,
        skipBackup: true,
        confirmIrreversible: true,
      },
    });

    const res = await jsonPost(handler, "/api/collection-policies/pol-map/preview", {
      sourceId: "fake-vendor",
      now,
    });
    expect(res.status).toBe(200);
    const body = await parse(res);
    expect(body.mode).toBe("copy");
    expect(body.resolved.mode).toBe("copy");
    expect(body.preflight.eligibleRoots).toEqual(["old-root"]);
    expect(body.resolved.presetId).toBe(preset.id);
    expect(body.resolved.profile).toBe("compact");
    expect(body.resolved.retentionDays).toBe(4);
    expect(body.resolved.includeSubagents).toBe(false);
    expect(body.resolved.skipBackup).toBe(true);
    expect(body.resolved.confirmIrreversible).toBe(true);
    expect(body.resolved.rules).toEqual({
      reasoning: "drop",
      toolCalls: "drop_output",
      assets: { gcUnreferenced: true },
      scope: { olderThanDays: 30 },
    });
    expect(fake.evictCalls()).toBe(0);
  });

  test("default copy mode imports a cleaned pack without touching vendor or auditing", async () => {
    const { dir, store } = v1Store();
    const library = new DrizzleLibraryStore(join(dir, "lib.db"));
    const handler = createHandler({ store, library, fullMode: true });

    await jsonPost(handler, "/api/collection-policies", {
      id: "pol-copy",
      name: "Copy policy",
      rules: { toolCalls: "drop_output", reasoning: "drop" },
    });

    const res = await jsonPost(handler, "/api/collection-policies/pol-copy/run", {
      sourceId: "opencode-v1",
      sessionIds: ["ses_1"],
    });
    expect(res.status).toBe(200);
    const body = await parse(res);
    expect(body.ok).toBe(true);
    expect(body.mode).toBe("copy");
    expect(body.result.mode).toBe("copy");
    expect(body.result.status).toBe("completed");
    expect(body.result.copied).toEqual(["ses_1"]);
    expect(body.result.packId).toBeTruthy();
    expect(body.result.imported.sessionCount).toBeGreaterThanOrEqual(2);
    expect(await store.getSession("ses_1")).not.toBeNull();
    expect(await store.getSession("ses_sub")).not.toBeNull();

    const packs = await library.listPacks();
    expect(packs.length).toBe(1);
    const pack = packs[0];
    expect(pack.id).toBe(body.result.packId);
    expect(pack.origin).toBe("collection-policy");
    expect(pack.sourceMeta.origin).toBe("collection-policy");
    expect(pack.sourceMeta.sourceId).toBe("opencode-v1");
    expect(pack.cleanup?.operations).toContain("drop_reasoning");
    expect(pack.sessionCount).toBeGreaterThanOrEqual(2);
    const transcript = await library.getTranscript(`${pack.id}:ses:ses_1`);
    expect(JSON.stringify(transcript)).not.toContain("reasoning needle");
    expect((await library.listEvictionAudits!()).length).toBe(0);
  });

  test("async copy mode creates a job and completes without evicting", async () => {
    const { dir, store } = v1Store();
    const library = new DrizzleLibraryStore(join(dir, "lib.db"));
    const handler = createHandler({ store, library, fullMode: true });

    await jsonPost(handler, "/api/collection-policies", {
      id: "pol-copy-async",
      name: "Copy async",
      rules: { reasoning: "drop" },
    });

    const res = await jsonPost(handler, "/api/collection-policies/pol-copy-async/run?async=1", {
      sourceId: "opencode-v1",
      sessionIds: ["ses_1"],
    });
    expect(res.status).toBe(202);
    const body = await parse(res);
    expect(body.mode).toBe("copy");
    expect(body.job.payload.mode).toBe("copy");
    expect(body.job.total).toBe(8);
    expect(body.job.message).toBe("Collect policy: Copy async");

    const jobId = body.job.id as string;
    let job: Record<string, any> | null = null;
    for (let i = 0; i < 300; i += 1) {
      const poll = await handler(new Request(`http://local/api/jobs/${jobId}`));
      job = (await parse(poll)).job;
      if (job && ["completed", "failed", "canceled"].includes(job.status)) break;
      await Bun.sleep(10);
    }
    expect(job?.status).toBe("completed");
    expect(job?.result?.mode).toBe("copy");
    expect(job?.result?.status).toBe("completed");
    expect(job?.result?.copied).toEqual(["ses_1"]);
    expect(await store.getSession("ses_1")).not.toBeNull();
    const pack = await library.getPack(job!.result.packId as string);
    expect(pack?.origin).toBe("collection-policy");
    expect(pack?.cleanup?.operations).toContain("drop_reasoning");
    expect((await library.listEvictionAudits!()).length).toBe(0);
  });

  test("copy mode works on non-evicting read-only sources and clear mode returns 403", async () => {
    const dir = makeTempDir("ocv-cp-v2-");
    const path = join(dir, "mixed.db");
    const db = createV1Db(path, true);
    db.close();
    const baseStore = new OpenCodeV2Store({ kind: "sqlite", path });
    const store = Object.assign(
      Object.create(Object.getPrototypeOf(baseStore)),
      baseStore,
      {
        capabilities: { ...baseStore.capabilities, evict: false, evictAlpha: false },
        evictSessions: undefined,
      },
    ) as OpenCodeV2Store;
    const library = new DrizzleLibraryStore(join(dir, "lib.db"));
    const handler = createHandler({ store, library, fullMode: true });

    await jsonPost(handler, "/api/collection-policies", {
      id: "pol-v2",
      name: "V2 copy",
      rules: { reasoning: "drop", profile: "compact" },
    });

    const previewRes = await jsonPost(handler, "/api/collection-policies/pol-v2/preview", {
      sourceId: "opencode-v2",
      sessionIds: ["ses_v2"],
    });
    expect(previewRes.status).toBe(200);
    const preview = await parse(previewRes);
    expect(preview.mode).toBe("copy");
    expect(preview.preflight.supported).toBe(true);
    expect(preview.preflight.eligibleRoots).toEqual(["ses_v2"]);
    const entry = (preview.preflight.entries as Array<Record<string, any>>).find(
      (item) => item.rootId === "ses_v2",
    );
    expect(entry?.treeIds).toContain("ses_v2_sub");

    const runRes = await jsonPost(handler, "/api/collection-policies/pol-v2/run", {
      sourceId: "opencode-v2",
      sessionIds: ["ses_v2"],
    });
    expect(runRes.status).toBe(200);
    const run = await parse(runRes);
    expect(run.mode).toBe("copy");
    expect(run.result.status).toBe("completed");
    expect(run.result.copied).toEqual(["ses_v2"]);
    expect(run.result.imported.sessionCount).toBe(2);
    const pack = await library.getPack(run.result.packId as string);
    expect(pack?.origin).toBe("collection-policy");
    expect(pack?.profile).toBe("compact");
    expect(await store.getSession("ses_v2")).not.toBeNull();
    expect(await store.getSession("ses_v2_sub")).not.toBeNull();

    const clearPreview = await jsonPost(handler, "/api/collection-policies/pol-v2/preview", {
      sourceId: "opencode-v2",
      sessionIds: ["ses_v2"],
      mode: "clear",
    });
    expect(clearPreview.status).toBe(403);
    const clearRun = await jsonPost(handler, "/api/collection-policies/pol-v2/run", {
      sourceId: "opencode-v2",
      sessionIds: ["ses_v2"],
      mode: "clear",
    });
    expect(clearRun.status).toBe(403);
  });

  test("skipBackup without confirmIrreversible returns 400 and does not evict", async () => {
    const now = 1_800_000_000_000;
    const fake = fakeMoveStore([makeSession("s1", now - 100 * 86_400_000)]);
    const library = new DrizzleLibraryStore(join(makeTempDir("ocv-cp-skip-"), "lib.db"));
    const handler = createHandler({ store: fake.store, library, fullMode: true });

    await jsonPost(handler, "/api/collection-policies", {
      id: "pol-skip",
      name: "Unsafe skip",
      rules: {
        mode: "clear",
        skipBackup: true,
        confirmIrreversible: false,
        retentionDays: 5,
      },
    });

    const res = await jsonPost(handler, "/api/collection-policies/pol-skip/run", {
      sourceId: "fake-vendor",
      sessionIds: ["s1"],
    });
    expect(res.status).toBe(400);
    expect((await parse(res)).error).toContain("confirmIrreversible");
    expect(fake.evictCalls()).toBe(0);
    expect(await fake.store.getSession("s1")).not.toBeNull();
  });

  test("validation errors return 400", async () => {
    const fake = fakeMoveStore([makeSession("s1", 1_000)]);
    const library = new DrizzleLibraryStore(join(makeTempDir("ocv-cp-val-"), "lib.db"));
    const handler = createHandler({ store: fake.store, library, fullMode: true });

    await jsonPost(handler, "/api/collection-policies", {
      id: "pol-bad-profile",
      name: "Bad profile",
      rules: { profile: "weird" },
    });
    const badProfile = await jsonPost(
      handler,
      "/api/collection-policies/pol-bad-profile/preview",
      { sourceId: "fake-vendor" },
    );
    expect(badProfile.status).toBe(400);

    await jsonPost(handler, "/api/collection-policies", {
      id: "pol-bad-days",
      name: "Bad retention",
      rules: { retentionDays: -1 },
    });
    const badDays = await jsonPost(handler, "/api/collection-policies/pol-bad-days/run", {
      sourceId: "fake-vendor",
    });
    expect(badDays.status).toBe(400);

    await jsonPost(handler, "/api/collection-policies", {
      id: "pol-bad-preset",
      name: "Bad preset",
      rules: { presetId: "does-not-exist" },
    });
    const badPreset = await jsonPost(
      handler,
      "/api/collection-policies/pol-bad-preset/preview",
      { sourceId: "fake-vendor" },
    );
    expect(badPreset.status).toBe(404);

    await jsonPost(handler, "/api/collection-policies", {
      id: "pol-bad-mode",
      name: "Bad mode",
      rules: { mode: "nonsense" },
    });
    const badMode = await jsonPost(
      handler,
      "/api/collection-policies/pol-bad-mode/preview",
      { sourceId: "fake-vendor" },
    );
    expect(badMode.status).toBe(400);
  });
});
