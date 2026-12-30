import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { OpenCodeV1Store } from "../server/adapters/opencode-v1";
import { PiSessionStore } from "../server/adapters/pi";
import { applyCleanupToPack } from "../server/cleanup";
import { createHandler } from "../server/app";
import type { DecodedPack, SessionStore } from "../server/core/ports";
import type {
  CanonicalMessage,
  CanonicalSession,
  CleanupRules,
  JsonObject,
  Message,
  Project,
  Session,
  SessionQuery,
} from "../server/core/types";
import { sha256Hex } from "../server/core/util";
import { createExporter } from "../server/core/export";
import { buildManifest } from "../server/export/manifest";
import { ZipContainerCodec } from "../server/export/zip-codec";
import { ArchiveManager } from "../server/library/archive-service";
import { MoveEvictService } from "../server/library/move-service";
import { DrizzleLibraryStore } from "../server/library/store";
import { createPiFixture, createV1Db, makeTempDir } from "./helpers";

function v1Store(write = false) {
  const dir = makeTempDir("ocv-am-");
  const path = join(dir, "v1.db");
  const db = createV1Db(path);
  db.close();
  return { dir, path, store: new OpenCodeV1Store({ kind: "sqlite", path }, write) };
}

function canvasMessage(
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
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    parts,
  };
}

function makePack(assetSha?: string): DecodedPack {
  const root: CanonicalSession = {
    type: "session",
    id: "s-root",
    projectId: "p1",
    parentId: null,
    title: "Root session",
    directory: "/tmp/proj",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-02T00:00:00.000Z",
    vendor: "opencode-v1",
  };
  const sub: CanonicalSession = {
    ...root,
    id: "s-sub",
    parentId: "s-root",
    title: "Sub session",
  };
  const rootMessages: CanonicalMessage[] = [
    canvasMessage("m1", 0, "user", [{ type: "text", id: "p1", text: "do work" }]),
    canvasMessage("m2", 1, "assistant", [
      { type: "reasoning", id: "r1", text: "secret reasoning ".repeat(50) },
      {
        type: "tool",
        id: "t1",
        callId: "c1",
        name: "bash",
        status: "completed",
        input: { command: "ls -la", path: "/tmp/proj" },
        output: { stdout: "x".repeat(5000) },
      },
      ...(assetSha
        ? [
            {
              type: "file" as const,
              id: "f1",
              assetId: assetSha,
              sha256: assetSha,
              name: "shot.png",
              mime: "image/png",
              size: 3,
            },
          ]
        : []),
    ]),
  ];
  const subMessages: CanonicalMessage[] = [
    canvasMessage("sm1", 0, "user", [{ type: "text", id: "sp1", text: "nested task" }]),
    canvasMessage("sm2", 1, "assistant", [
      { type: "reasoning", id: "sr1", text: "sub reasoning" },
      { type: "text", id: "st1", text: "intermediate" },
    ]),
    canvasMessage("sm3", 2, "assistant", [
      { type: "reasoning", id: "sr2", text: "more reasoning" },
      { type: "text", id: "st2", text: "final nested answer" },
    ]),
  ];
  const assetData = new Uint8Array([1, 2, 3]);
  const assets = new Map<string, { data: Uint8Array; mime: string; ext: string; name: string | null }>();
  if (assetSha) assets.set(assetSha, { data: assetData, mime: "image/png", ext: "png", name: "shot.png" });
  const extraSha = sha256Hex(new Uint8Array([9, 9, 9]));
  assets.set(extraSha, {
    data: new Uint8Array([9, 9, 9]),
    mime: "image/png",
    ext: "png",
    name: "unreferenced.png",
  });
  const manifest = buildManifest({
    profile: "readable",
    container: "zip",
    scope: "library",
    vendors: ["opencode-v1"],
    sourceKind: "sqlite",
    projects: [{ id: "p1", name: "Proj", worktree: "/tmp/proj", sessionCount: 2 }],
    sessions: [
      { id: "s-root", projectId: "p1", parentId: null, title: "Root session", vendor: "opencode-v1", path: "sessions/s-root.jsonl", messageCount: 2, eventCount: 0, createdAt: root.createdAt, updatedAt: root.updatedAt },
      { id: "s-sub", projectId: "p1", parentId: "s-root", title: "Sub session", vendor: "opencode-v1", path: "sessions/s-sub.jsonl", messageCount: 3, eventCount: 0, createdAt: sub.createdAt, updatedAt: sub.updatedAt },
    ],
    assets: Array.from(assets.entries()).map(([sha, asset]) => ({
      sha256: sha,
      path: `assets/${sha}.png`,
      mime: asset.mime,
      size: asset.data.byteLength,
      name: asset.name,
    })),
  });
  return {
    manifest,
    projects: [{ id: "p1", name: "Proj", worktree: "/tmp/proj", iconColor: null, createdAt: null, updatedAt: null }],
    sessions: new Map([
      ["s-root", { session: root, events: [], messages: rootMessages }],
      ["s-sub", { session: sub, events: [], messages: subMessages }],
    ]),
    assets,
    rawHash: sha256Hex(new Uint8Array([1])),
    byteSize: 100,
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

describe("archive management", () => {
  test("cleanup transforms tool output, reasoning, subagent transcript and assets", async () => {
    const assetSha = sha256Hex(new Uint8Array([1, 2, 3]));
    const pack = makePack(assetSha);
    const rules: CleanupRules = {
      toolCalls: "summary_only",
      reasoning: "drop",
      subagents: { collapseTranscript: true, dropEvents: true, reasoning: "drop", toolCalls: "drop" },
      assets: { gcUnreferenced: true },
    };
    const result = applyCleanupToPack(pack, rules, { presetId: "p-test", presetVersion: 2 });
    const rootMessages = result.pack.sessions.get("s-root")!.messages;
    const assistant = rootMessages.find((m) => m.id === "m2")!;
    const reasoning = assistant.parts.find(
      (p) => (p as JsonObject).text === "[reasoning omitted]",
    ) as JsonObject;
    expect(reasoning).toBeTruthy();
    const tool = assistant.parts.find((p) => p.type === "tool") as JsonObject;
    expect(tool.output).toBeUndefined();
    expect((tool.input as JsonObject).command).toBe("ls -la");
    expect(assistant.parts.some((p) => p.type === "file")).toBe(true);
    expect(result.pack.assets.has(assetSha)).toBe(true);
    expect(result.pack.assets.size).toBe(1);
    expect(result.summary.counts.reasoning).toBe(3);
    expect(result.summary.operations).toContain("drop_reasoning");
    expect(result.summary.operations).toContain("summarize_tool_call");
    expect(result.summary.operations).toContain("collapse_subagent_transcript");
    expect(result.summary.operations).toContain("gc_unreferenced_assets");
    expect(result.summary.presetVersion).toBe(2);
    expect(result.summary.sourceSnapshotHash).toBe(pack.rawHash);

    const subMessages = result.pack.sessions.get("s-sub")!.messages;
    expect(subMessages.length).toBe(2);
    expect(subMessages[0].parts.every((p) => p.type === "text")).toBe(true);
    expect(JSON.stringify(subMessages)).toContain("nested task");
    expect(JSON.stringify(subMessages)).toContain("final nested answer");
    expect(JSON.stringify(subMessages.at(-1))).not.toContain("intermediate");

    const archive = new ArchiveManager({
      store: new DrizzleLibraryStore(join(makeTempDir("ocv-clean-"), "lib.db")),
    });
    const repacked = await archive.cleanupPackBytes(
      await (async () => {
        const tmp = new ArchiveManager({ store: new DrizzleLibraryStore(join(makeTempDir("ocv-clean-src-"), "lib.db")) });
        void tmp;
        const { repackDecodedPack } = await import("../server/cleanup");
        const built = await repackDecodedPack(pack, { profile: "readable", filename: "pack" });
        return built.bytes;
      })(),
      rules,
      { profile: "compact", presetId: "p-test", presetVersion: 2 },
    );
    expect(repacked.manifest.cleanup?.presetId).toBe("p-test");
    expect(repacked.manifest.cleanup?.operations).toContain("collapse_subagent_transcript");
    const decoded = await archive.importer.decodeBytes(repacked.bytes, undefined, { validationMode: "strict" });
    expect(decoded.sessions.size).toBe(2);
    expect(decoded.manifest.profile).toBe("compact");
  });

  test("import tolerates malformed JSONL and invalid parts, strict rejects", async () => {
    const { store } = v1Store();
    const exporter = createExporter(store);
    const exported = await exporter.exportLibrary([store], { sessionIds: ["ses_1"], profile: "readable" });
    const zip = new ZipContainerCodec();
    const entries = await zip.unpack(exported.bytes);
    const sessionPath = exported.manifest.index.sessions[0].path;
    const lines = new TextDecoder().decode(entries.get(sessionPath)!).split("\n").filter(Boolean);
    const mutated = lines.map((line) => {
      try {
        const rec = JSON.parse(line);
        if (rec.type === "message" && Array.isArray(rec.parts) && rec.parts.length) {
          rec.parts.push("not-a-part");
          return JSON.stringify(rec);
        }
      } catch {
        /* keep */
      }
      return line;
    });
    mutated.push('{"broken": ');
    entries.set(sessionPath, new TextEncoder().encode(mutated.join("\n") + "\n"));
    const packed = await zip.pack(
      Array.from(entries.entries()).map(([path, data]) => ({ path, data, compress: path !== "manifest.json" })),
    );

    const libDir = makeTempDir("ocv-validate-");
    const library = new DrizzleLibraryStore(join(libDir, "lib.db"));
    const archive = new ArchiveManager({ store: library });
    const preview = await archive.previewBytes(packed, "corrupt.mbsksacc", "tolerant");
    expect(preview.warnings.some((w) => w.code === "malformed_jsonl_line")).toBe(true);
    expect(preview.warnings.some((w) => w.code === "invalid_part")).toBe(true);
    await expect(archive.previewBytes(packed, "corrupt.mbsksacc", "strict")).rejects.toThrow();

    const imported = await archive.importBytes(packed, "corrupt.mbsksacc", { validationMode: "tolerant" });
    expect(imported.pack.sessionCount).toBeGreaterThan(0);
    const sessions = await library.listSessions();
    const detailSession = sessions.find((s) => s.id.endsWith("ses:ses_1"))!;
    const transcript = await library.getTranscript(detailSession.id);
    expect(transcript.some((m) => m.parts.some((p) => String(p.text ?? "").includes("Record could not be parsed")))).toBe(true);
    expect(transcript.some((m) => m.id.endsWith(":msg_1"))).toBe(true);
  });

  test("missing asset is tolerated with warning and strict fails", async () => {
    const { store } = v1Store();
    const exported = await createExporter(store).exportLibrary([store], { sessionIds: ["ses_1"] });
    const zip = new ZipContainerCodec();
    const entries = await zip.unpack(exported.bytes);
    const assetIndex = exported.manifest.index.assets[0];
    if (assetIndex) entries.delete(assetIndex.path);
    const packed = await zip.pack(
      Array.from(entries.entries()).map(([path, data]) => ({ path, data, compress: path !== "manifest.json" })),
    );
    const library = new DrizzleLibraryStore(join(makeTempDir("ocv-missing-asset-"), "lib.db"));
    const archive = new ArchiveManager({ store: library });
    const preview = await archive.previewBytes(packed, "missing.mbsksacc", "tolerant");
    if (assetIndex) {
      expect(preview.warnings.some((w) => w.code === "missing_asset")).toBe(true);
      await expect(archive.previewBytes(packed, "missing.mbsksacc", "strict")).rejects.toThrow();
    }
  });

  test("move/evict imports verified cleaned copy, preserves backup and audits, then deletes source", async () => {
    const { dir, path, store } = v1Store();
    const library = new DrizzleLibraryStore(join(dir, "lib.db"));
    const archive = new ArchiveManager({ store: library });
    const service = new MoveEvictService({ library, archive });
    const result = await service.execute({
      sourceStore: store,
      sourceId: "opencode-v1",
      sessionIds: ["ses_1"],
      rules: {
        toolCalls: "drop_output",
        reasoning: "drop",
        subagents: { collapseTranscript: true, dropEvents: true },
      },
      retentionDays: 7,
    });
    expect(result.status).toBe("completed");
    expect(result.ok).toBe(true);
    expect(result.evicted).toEqual(["ses_1"]);
    expect(result.backupPackId).toBeTruthy();
    expect(result.targetPackId).toBeTruthy();
    expect(result.retentionUntil).toBeTruthy();
    expect(await store.getSession("ses_1")).toBeNull();
    expect(await store.getSession("ses_sub")).toBeNull();
    expect(await store.getSession("ses_2")).not.toBeNull();
    expect(await store.getProject("proj_1")).not.toBeNull();

    const packs = await library.listPacks();
    const backup = packs.find((p) => p.id === result.backupPackId)!;
    const target = packs.find((p) => p.id === result.targetPackId)!;
    expect(backup.origin).toBe("backup");
    expect(backup.retentionUntil).toBe(result.retentionUntil!);
    expect(target.origin).toBe("move-evict");
    expect(target.cleanup?.operations).toContain("drop_tool_output");
    const audit = (await library.listEvictionAudits!())[0];
    expect(audit.status).toBe("completed");
    expect(audit.backupPackId).toBe(result.backupPackId!);
    expect(audit.targetPackId).toBe(result.targetPackId!);
    const meta = await library.getSessionMetadata!("opencode-v1:ses_1");
    expect(meta?.provenance.origin).toBe("move-evict");
    expect((await library.listPackRetention!()).some((r) => r.packId === result.backupPackId)).toBe(true);

    const targetTranscript = await library.getTranscript(`${result.targetPackId}:ses:ses_1`);
    const serialized = JSON.stringify(targetTranscript);
    expect(serialized).not.toContain("reasoning needle");
    const backupTranscript = await library.getTranscript(`${result.backupPackId}:ses:ses_1`);
    expect(JSON.stringify(backupTranscript)).toContain("reasoning needle");
    const db = new (await import("bun:sqlite")).Database(path, { readonly: true });
    expect(db.query("SELECT COUNT(*) AS c FROM session WHERE id = 'ses_1'").get()).toEqual({ c: 0 });
    db.close();
  });

  test("move preflight skips active trees and applies age policy to last activity", async () => {
    const now = 1_800_000_000_000;
    const root: Session = {
      id: "old-root",
      projectId: "p",
      parentId: null,
      title: "Old",
      summary: null,
      directory: null,
      vendor: "fake-vendor",
      createdAt: 1_000,
      updatedAt: 1_000,
    };
    const childActive: Session = {
      id: "active-child",
      projectId: "p",
      parentId: "recent-root",
      title: "Child",
      summary: null,
      directory: null,
      vendor: "fake-vendor",
      status: "active",
      createdAt: 1_000,
      updatedAt: now,
    };
    const recentRoot: Session = {
      id: "recent-root",
      projectId: "p",
      parentId: null,
      title: "Recent activity old creation",
      summary: null,
      directory: null,
      vendor: "fake-vendor",
      createdAt: 1_000,
      updatedAt: now,
    };
    const fake = fakeMoveStore([root, recentRoot], { "recent-root": [childActive] });
    const library = new DrizzleLibraryStore(join(makeTempDir("ocv-move-skip-"), "lib.db"));
    const service = new MoveEvictService({ library });
    const preflight = await service.preflight({
      sourceStore: fake.store,
      rules: { scope: { olderThanDays: 10 } },
      now,
    });
    const oldEntry = preflight.entries.find((e) => e.rootId === "old-root")!;
    const recentEntry = preflight.entries.find((e) => e.rootId === "recent-root")!;
    expect(oldEntry.eligible).toBe(true);
    expect(recentEntry.eligible).toBe(false);
    expect(recentEntry.active).toBe(true);
    expect(preflight.eligibleRoots).toEqual(["old-root"]);
    const result = await service.execute({
      sourceStore: fake.store,
      rules: { scope: { olderThanDays: 10 } },
      now,
      dryRun: true,
    });
    expect(result.status).toBe("dry_run");
    expect(fake.evictCalls()).toBe(0);

    const skipped = await service.execute({
      sourceStore: fake.store,
      sessionIds: ["recent-root"],
      dryRun: false,
    });
    expect(skipped.status).toBe("skipped");
    expect(fake.evictCalls()).toBe(0);
  });

  test("failure before deletion leaves vendor source untouched", async () => {
    const { dir, store } = v1Store();
    const library = new DrizzleLibraryStore(join(dir, "lib.db"));
    const targetImports = new Set<string>();
    const originalBegin = library.beginImport!.bind(library);
    library.beginImport = async (input) => {
      const started = await originalBegin(input);
      if (input.origin === "move-evict") targetImports.add(started.import.id);
      return started;
    };
    const originalAppend = library.appendImportSession!.bind(library);
    library.appendImportSession = async (importId, input) => {
      if (targetImports.has(importId)) throw new Error("simulated target import failure");
      return originalAppend(importId, input);
    };
    const archive = new ArchiveManager({ store: library });
    const service = new MoveEvictService({ library, archive });
    const result = await service.execute({
      sourceStore: store,
      sessionIds: ["ses_1"],
      rules: { toolCalls: "drop_output" },
    });
    expect(result.status).toBe("failed");
    expect(result.evicted).toEqual([]);
    expect(result.failed.length).toBeGreaterThan(0);
    expect(result.backupPackId).toBeTruthy();
    expect(result.targetPackId).toBeNull();
    expect(await store.getSession("ses_1")).not.toBeNull();
    expect(await store.getSession("ses_sub")).not.toBeNull();
    const audit = (await library.listEvictionAudits!())[0];
    expect(audit.status).toBe("failed");
  });

  test("Pi adapter safely evicts root and subagent files", async () => {
    const root = makeTempDir("ocv-pi-evict-");
    createPiFixture(root);
    const store = new PiSessionStore({ kind: "jsonl-dir", path: root });
    const rootEntry = await store.getEntry("sess-pi-1");
    const subEntry = await store.getEntry("sess-pi-sub");
    expect(rootEntry?.sourcePath && existsSync(rootEntry.sourcePath)).toBe(true);
    expect(subEntry?.sourcePath && existsSync(subEntry.sourcePath)).toBe(true);
    const result = await store.evictSessions(["sess-pi-1"]);
    expect(result.evicted).toEqual(["sess-pi-1"]);
    expect(result.failed).toEqual([]);
    expect(existsSync(rootEntry!.sourcePath)).toBe(false);
    expect(existsSync(subEntry!.sourcePath)).toBe(false);
    expect(await store.getSession("sess-pi-1")).toBeNull();
    expect(await store.getSession("sess-pi-sub")).toBeNull();
  });

  test("app routes expose sources, archives, metadata and cleanup presets", async () => {
    const { dir, path, store } = v1Store();
    const library = new DrizzleLibraryStore(join(dir, "lib.db"));
    const handler = createHandler({ store, library, fullMode: true });
    const config = (await (await handler(new Request("http://local/api/config"))).json()) as Record<string, any>;
    expect(config.library.available).toBe(true);
    expect(config.sources.some((s: any) => s.id === "library")).toBe(true);
    const sources = (await (await handler(new Request("http://local/api/sources"))).json()) as Record<string, any>;
    expect(sources.sources.length).toBeGreaterThanOrEqual(2);

    const exportRes = await handler(
      new Request("http://local/api/sessions/ses_1/export?format=mbsksacc&source=opencode-v1"),
    );
    expect(exportRes.status).toBe(200);
    expect(exportRes.headers.get("content-type")).toBe("application/vnd.mbsksacc");
    const bytes = new Uint8Array(await exportRes.arrayBuffer());
    const previewRes = await handler(
      new Request("http://local/api/archives/preview?filename=x.mbsksacc", {
        method: "POST",
        headers: { "Content-Type": "application/octet-stream", "x-filename": "x.mbsksacc" },
        body: bytes,
      }),
    );
    const preview = (await previewRes.json()) as Record<string, any>;
    expect(preview.preview.counts.sessions).toBe(2);
    const importRes = await handler(
      new Request("http://local/api/archives/import", {
        method: "POST",
        headers: { "Content-Type": "application/octet-stream", "x-filename": "x.mbsksacc" },
        body: bytes,
      }),
    );
    const imported = (await importRes.json()) as Record<string, any>;
    expect(imported.pack.sessionCount).toBe(2);
    const archives = (await (await handler(new Request("http://local/api/archives"))).json()) as Record<string, any>;
    expect(archives.packs.length).toBe(1);
    expect(archives.stats.sessions).toBe(2);

    const libSessions = (await (
      await handler(new Request("http://local/api/sessions/search?q=&source=library"))
    ).json()) as Record<string, any>;
    void libSessions;
    const projects = (await (
      await handler(new Request("http://local/api/projects?source=library"))
    ).json()) as Record<string, any>;
    const projectId = projects.projects[0].id;
    const sessions = (await (
      await handler(
        new Request(
          `http://local/api/projects/${encodeURIComponent(projectId)}/sessions?source=library`,
        ),
      )
    ).json()) as Record<string, any>;
    expect(sessions.total).toBe(2);
    const sid = sessions.sessions[0].id;
    const metaRes = await handler(
      new Request(`http://local/api/sessions/${encodeURIComponent(sid)}/metadata?source=library`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ starred: true, tags: ["important"] }),
      }),
    );
    const meta = (await metaRes.json()) as Record<string, any>;
    expect(meta.metadata.starred).toBe(true);
    expect(meta.metadata.tags).toEqual(["important"]);
    await handler(
      new Request(`http://local/api/sessions/${encodeURIComponent(sid)}/trash?source=library`, {
        method: "POST",
      }),
    );
    const afterTrash = (await (
      await handler(
        new Request(
          `http://local/api/projects/${encodeURIComponent(projectId)}/sessions?source=library`,
        ),
      )
    ).json()) as Record<string, any>;
    expect(afterTrash.total).toBe(1);
    await handler(
      new Request(`http://local/api/sessions/${encodeURIComponent(sid)}/restore?source=library`, {
        method: "POST",
      }),
    );
    const afterRestore = (await (
      await handler(
        new Request(
          `http://local/api/projects/${encodeURIComponent(projectId)}/sessions?source=library`,
        ),
      )
    ).json()) as Record<string, any>;
    expect(afterRestore.total).toBe(2);

    const presetRes = await handler(
      new Request("http://local/api/cleanup/presets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "No reasoning",
          rules: { reasoning: "drop", toolCalls: "keep_full" },
        }),
      }),
    );
    expect(presetRes.status).toBe(201);
    const presets = (await (
      await handler(new Request("http://local/api/cleanup/presets"))
    ).json()) as Record<string, any>;
    expect(presets.presets.some((p: any) => p.name === "No reasoning")).toBe(true);
    const deletePack = await handler(
      new Request(`http://local/api/archives/${encodeURIComponent(imported.pack.id)}`, {
        method: "DELETE",
      }),
    );
    expect(deletePack.status).toBe(200);
    expect((await (await handler(new Request("http://local/api/archives"))).json()).packs.length).toBe(0);
    expect(readFileSync(path).length).toBeGreaterThan(0);
    const assetRes = await handler(new Request("http://local/api/assets/" + "0".repeat(64)));
    expect(assetRes.status).toBe(404);
    void unlinkSync;
    void writeFileSync;
  });

  test("tags and lifecycle metadata persist across pack deletion and re-import", async () => {
    const { dir, store } = v1Store();
    const library = new DrizzleLibraryStore(join(dir, "lib.db"));
    const exported = await createExporter(store).exportLibrary([store], { sessionIds: ["ses_1"] });
    const first = await library.importDecodedPack(
      await new ArchiveManager({ store: library }).importer.decodeBytes(exported.bytes),
      "persist.mbsksacc",
    );
    const sessions = await library.listSessions();
    const target = sessions.find((s) => s.id === `${first.pack.id}:ses:ses_1`)!;
    const logicalId = target.logicalId!;
    await library.setSessionTags(logicalId, ["alpha", "beta"]);
    const direct = await library.getSessionMetadata!(logicalId);
    expect(direct?.tags).toEqual(["alpha", "beta"]);
    const decorated = await library.getSession(target.id);
    expect(decorated?.tags).toEqual(["alpha", "beta"]);
    await library.updateSessionFlags!(logicalId, { starred: true, hidden: true });
    const page = await library.listProjectSessions(target.projectId!, {
      page: 1,
      limit: 10,
      offset: 0,
      includeHidden: false,
    });
    expect(page.sessions.some((s) => s.logicalId === logicalId)).toBe(false);
    const hiddenPage = await library.listProjectSessions(target.projectId!, {
      page: 1,
      limit: 10,
      offset: 0,
      includeHidden: true,
    });
    expect(hiddenPage.sessions.some((s) => s.logicalId === logicalId && s.hidden)).toBe(true);
    await library.deletePack(first.pack.id);
    const second = await library.importDecodedPack(
      await new ArchiveManager({ store: library }).importer.decodeBytes(exported.bytes),
      "persist.mbsksacc",
    );
    const after = await library.getSession(`${second.pack.id}:ses:ses_1`);
    expect(after?.tags).toEqual(["alpha", "beta"]);
    expect(after?.starred).toBe(true);
    expect(after?.hidden).toBe(true);
    expect((await library.getSessionMetadata!(logicalId))?.tags).toEqual(["alpha", "beta"]);
  });

  test("asset route serves bytes with safe headers and missing assets 404", async () => {
    const { dir, store } = v1Store();
    const library = new DrizzleLibraryStore(join(dir, "lib.db"));
    const handler = createHandler({ store, library, fullMode: true });
    const exported = await createExporter(store).exportLibrary([store], { sessionIds: ["ses_1"] });
    const decoded = await new ArchiveManager({ store: library }).importer.decodeBytes(exported.bytes);
    await library.importDecodedPack(decoded, "asset.mbsksacc", { origin: "import" });
    const sha = Array.from(decoded.assets.keys())[0];
    expect(sha).toBeTruthy();
    const res = await handler(new Request(`http://local/api/assets/${sha}`));
    expect(res.status).toBe(200);
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("content-security-policy")).toContain("default-src 'none'");
    expect(new Uint8Array(await res.arrayBuffer()).byteLength).toBeGreaterThan(0);
    const missing = await handler(new Request(`http://local/api/assets/${"a".repeat(64)}`));
    expect(missing.status).toBe(404);
  });

  test("retention cleanup removes expired backup packs and keeps target packs", async () => {
    const { dir, store } = v1Store();
    const library = new DrizzleLibraryStore(join(dir, "lib.db"));
    const handler = createHandler({ store, library, fullMode: true });
    const moveRes = await handler(
      new Request("http://local/api/move", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sourceId: "opencode-v1",
          sessionIds: ["ses_2"],
          retentionDays: 1,
          rules: { toolCalls: "drop_output" },
        }),
      }),
    );
    expect(moveRes.status).toBe(200);
    const moveBody = (await moveRes.json()) as Record<string, any>;
    expect(moveBody.result.status).toBe("completed");
    const backupId = moveBody.result.backupPackId;
    const targetId = moveBody.result.targetPackId;
    const future = Date.now() + 3 * 86400000;
    const applyRes = await handler(
      new Request("http://local/api/retention", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ days: 5 }),
      }),
    );
    expect(applyRes.status).toBe(200);
    const cleanupRes = await handler(
      new Request("http://local/api/retention/cleanup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ now: future }),
      }),
    );
    const cleanup = (await cleanupRes.json()) as Record<string, any>;
    expect(cleanup.removed).toContain(backupId);
    expect(cleanup.kept).toContain(targetId);
    expect(await library.getPack(backupId)).toBeNull();
    expect(await library.getPack(targetId)).not.toBeNull();
  });

  test("async move route creates a persistent job and completes", async () => {
    const { dir, store } = v1Store();
    const library = new DrizzleLibraryStore(join(dir, "lib.db"));
    const handler = createHandler({ store, library, fullMode: true });
    const res = await handler(
      new Request("http://local/api/move?async=1", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sourceId: "opencode-v1",
          sessionIds: ["ses_1"],
          rules: { reasoning: "drop" },
        }),
      }),
    );
    expect(res.status).toBe(202);
    const payload = (await res.json()) as Record<string, any>;
    const jobId = payload.job.id;
    let job: Record<string, any> | null = null;
    for (let i = 0; i < 200; i += 1) {
      const poll = await handler(new Request(`http://local/api/jobs/${jobId}`));
      job = ((await poll.json()) as Record<string, any>).job;
      if (job && ["completed", "failed", "canceled"].includes(job.status)) break;
      await Bun.sleep(10);
    }
    expect(job?.status).toBe("completed");
    expect(await store.getSession("ses_1")).toBeNull();
    expect((await library.listEvictionAudits!()).length).toBe(1);
    const listed = (await (await handler(new Request("http://local/api/jobs"))).json()) as Record<string, any>;
    expect(listed.jobs.some((item: any) => item.id === jobId)).toBe(true);
  });

  test("cleanup scope tags works on library packs and preserves logical ids", async () => {
    const { dir, store } = v1Store();
    const library = new DrizzleLibraryStore(join(dir, "lib.db"));
    const handler = createHandler({ store, library, fullMode: true });
    const exported = await createExporter(store).exportLibrary([store], { sessionIds: ["ses_1"] });
    const imported = await library.importDecodedPack(
      await new ArchiveManager({ store: library }).importer.decodeBytes(exported.bytes),
      "tagged.mbsksacc",
    );
    await library.setSessionTags("opencode-v1:ses_1", ["cleanup-me"]);
    const patch = await handler(
      new Request(
        `http://local/api/sessions/${encodeURIComponent(`${imported.pack.id}:ses:ses_1`)}/metadata?source=library`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ hidden: true }),
        },
      ),
    );
    expect(patch.status).toBe(200);
    const apply = await handler(
      new Request("http://local/api/cleanup/apply", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          packId: imported.pack.id,
          rules: {
            toolCalls: "drop_output",
            reasoning: "drop",
            scope: { tags: ["cleanup-me"] },
          },
        }),
      }),
    );
    expect(apply.status).toBe(200);
    const body = (await apply.json()) as Record<string, any>;
    expect(body.ok).toBe(true);
    expect(body.preview.removed.reasoning).toBeGreaterThan(0);
    const updatedPack = await library.getPack(imported.pack.id);
    expect(updatedPack?.sessionCount).toBe(2);
    const sessions = await library.listPackSessions!(imported.pack.id);
    expect(sessions.length).toBe(2);
    expect(sessions.every((s) => s.logicalId === "opencode-v1:ses_1" || s.logicalId === "opencode-v1:ses_sub")).toBe(true);
    const root = sessions.find((s) => s.id.endsWith(":ses_1"))!;
    expect(root.tags).toContain("cleanup-me");
    const transcript = await library.getTranscript(root.id);
    expect(JSON.stringify(transcript)).not.toContain("reasoning needle");
    const preservedHidden = await library.getSession(imported.pack.id + ":ses:ses_1");
    expect(preservedHidden?.hidden).toBe(true);
  });
});
