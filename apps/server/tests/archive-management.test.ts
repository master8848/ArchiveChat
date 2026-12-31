import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { OpenCodeV1Store } from "../src/adapters/opencode-v1";
import { applyCleanupToPack } from "../src/cleanup";
import { createHandler } from "../src/app";
import type { DecodedPack } from "../src/core/ports";
import { messageToApi } from "../src/core/serialize";
import type {
  CanonicalMessage,
  CanonicalSession,
  CleanupRules,
  JsonObject,
  Message,
} from "../src/core/types";
import { sha256Hex } from "../src/core/util";
import { createExporter } from "../src/core/export";
import { buildManifest } from "../src/export/manifest";
import { ZipContainerCodec } from "../src/export/zip-codec";
import { ArchiveManager } from "../src/library/archive-service";
import { DrizzleLibraryStore } from "../src/library/store";
import { createV1Db, makeTempDir } from "./helpers";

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
    expect(assistant.parts.some((p) => p.type === "reasoning")).toBe(false);
    expect(JSON.stringify(assistant.parts)).not.toContain("[reasoning omitted]");
    expect(JSON.stringify(assistant.parts)).not.toContain("[tool call dropped");
    expect(assistant.vendorMeta?.cleanupOmitted).toEqual({ reasoning: 1 });
    expect(messageToApi(assistant as unknown as Message).vendorMeta).toEqual({
      cleanupOmitted: { reasoning: 1 },
    });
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
        const { repackDecodedPack } = await import("../src/cleanup");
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
    const decodedMessage = decoded.sessions
      .get("s-root")
      ?.messages.find((message) => message.id === "m2");
    expect(decodedMessage?.vendorMeta?.cleanupOmitted).toEqual({ reasoning: 1 });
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

  test("app routes expose sources, archive import, and library metadata", async () => {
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

    expect(readFileSync(path).length).toBeGreaterThan(0);
    const assetRes = await handler(new Request("http://local/api/assets/" + "0".repeat(64)));
    expect(assetRes.status).toBe(404);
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

});
