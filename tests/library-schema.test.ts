import { describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { CanonicalMessage, CanonicalProject, CanonicalSession, JsonObject } from "../server/core/types";
import type { DecodedPack } from "../server/core/ports";
import { sha256Hex } from "../server/core/util";
import { buildManifest } from "../server/export/manifest";
import { DrizzleLibraryStore } from "../server/library/store";
import { makeTempDir } from "./helpers";

const ASSET_BYTES = new Uint8Array([1, 2, 3]);

function makePack(
  opts: {
    rawHashSeed?: number;
    projectName?: string;
    projectWorktree?: string;
    projectProvenance?: JsonObject;
  } = {},
): DecodedPack {
  const manifest = buildManifest({
    profile: "readable",
    container: "zip",
    scope: "library",
    vendors: ["opencode-v1"],
    sourceKind: "sqlite",
    projects: [
      {
        id: "p1",
        name: opts.projectName ?? "Proj Name",
        worktree: opts.projectWorktree ?? "/tmp/proj",
        sessionCount: 1,
      },
    ],
    sessions: [
      {
        id: "s-root",
        projectId: "p1",
        parentId: null,
        title: "Root session",
        vendor: "opencode-v1",
        path: "sessions/s-root.jsonl",
        messageCount: 1,
        eventCount: 0,
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-02T00:00:00.000Z",
      },
    ],
    assets: [],
  });
  const assetSha = sha256Hex(ASSET_BYTES);
  const project: CanonicalProject = {
    id: "p1",
    name: opts.projectName ?? "Proj Name",
    worktree: opts.projectWorktree ?? "/tmp/proj",
    iconColor: "#112233",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-02T00:00:00.000Z",
    logicalId: "logical-proj-1",
    provenance: opts.projectProvenance ?? { vendor: "opencode-v1", sourceId: "src-1" },
  };
  const session: CanonicalSession = {
    type: "session",
    id: "s-root",
    projectId: "p1",
    parentId: null,
    title: "Root session",
    directory: "/tmp/proj",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-02T00:00:00.000Z",
    vendor: "opencode-v1",
    logicalId: "opencode-v1:s-root",
  };
  const message: CanonicalMessage = {
    type: "message",
    id: "m1",
    parentId: null,
    ordinal: 0,
    role: "user",
    kind: "message",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    parts: [
      { type: "text", id: "t1", text: "hello" },
      {
        type: "file",
        id: "f1",
        assetId: assetSha,
        sha256: assetSha,
        name: "shot.png",
        mime: "image/png",
        size: ASSET_BYTES.byteLength,
      },
    ],
  };
  return {
    manifest,
    projects: [project],
    sessions: new Map([["s-root", { session, events: [], messages: [message] }]]),
    assets: new Map([
      [
        assetSha,
        { data: ASSET_BYTES, mime: "image/png", ext: "png", name: "shot.png" },
      ],
    ]),
    rawHash: sha256Hex(new Uint8Array([opts.rawHashSeed ?? 1])),
    byteSize: 100,
  };
}

function assertProjectSchema(db: Database): void {
  const columns = db.query("PRAGMA table_info(projects)").all() as Array<{
    name: string;
    notnull: number;
  }>;
  const packId = columns.find((column) => column.name === "pack_id");
  expect(packId).toBeTruthy();
  expect(packId!.notnull).toBe(0);

  const foreignKeys = db.query("PRAGMA foreign_key_list(projects)").all() as Array<{
    table: string;
    from: string;
    to: string;
    on_delete: string;
  }>;
  const fk = foreignKeys.find((entry) => entry.from === "pack_id");
  expect(fk).toBeTruthy();
  expect(fk!.table).toBe("packs");
  expect(fk!.to).toBe("id");
  expect(fk!.on_delete.toUpperCase()).toBe("SET NULL");

  const indexes = db.query("PRAGMA index_list(projects)").all() as Array<{ name: string }>;
  expect(indexes.some((index) => index.name === "projects_pack_id_idx")).toBe(true);
  expect(indexes.some((index) => index.name === "projects_logical_id_idx")).toBe(true);
}

describe("library schema and project identity", () => {
  test("deleting a pack preserves project metadata and session user metadata while cleaning assets", async () => {
    const dir = makeTempDir("ocv-schema-");
    const library = new DrizzleLibraryStore(join(dir, "lib.db"));
    const assetSha = sha256Hex(ASSET_BYTES);
    const assetPath = join(library.assetsDir, `${assetSha}.png`);
    const pack = makePack();
    const imported = await library.importDecodedPack(pack, "one.mbsksacc");
    const projectId = `${imported.pack.id}:proj:p1`;

    let projects = await library.listProjects();
    expect(projects.length).toBe(1);
    expect(projects[0].id).toBe(projectId);
    expect(projects[0].name).toBe("Proj Name");
    expect(projects[0].worktree).toBe("/tmp/proj");
    expect(projects[0].logicalId).toBe("logical-proj-1");
    expect(projects[0].provenance).toEqual({ vendor: "opencode-v1", sourceId: "src-1" });

    await library.setSessionTags("opencode-v1:s-root", ["keep", "important"]);
    await library.updateSessionFlags("opencode-v1:s-root", {
      starred: true,
      note: "remember this",
      provenance: { origin: "manual" },
    });
    expect(existsSync(assetPath)).toBe(true);

    const deleted = await library.deletePack(imported.pack.id);
    expect(deleted).toEqual({ deleted: true, removedSessions: 1 });

    projects = await library.listProjects();
    expect(projects.length).toBe(1);
    expect(projects[0].id).toBe(projectId);
    expect(projects[0].name).toBe("Proj Name");
    expect(projects[0].worktree).toBe("/tmp/proj");
    expect(projects[0].provenance).toEqual({ vendor: "opencode-v1", sourceId: "src-1" });
    expect(await library.listSessions()).toEqual([]);
    expect((await library.listProjectSessions(projectId, { page: 1, limit: 10, offset: 0 })).total).toBe(0);

    const meta = await library.getSessionMetadata!("opencode-v1:s-root");
    expect(meta?.tags).toEqual(["important", "keep"]);
    expect(meta?.note).toBe("remember this");
    expect(meta?.starred).toBe(true);
    expect(meta?.provenance.origin).toBe("manual");

    expect(await library.getAsset(assetSha)).toBeNull();
    expect(existsSync(assetPath)).toBe(false);

    const db = new Database(library.dbPath, { readonly: true });
    const row = db.query("SELECT pack_id FROM projects WHERE id = ?").get(projectId) as {
      pack_id: string | null;
    };
    expect(row.pack_id).toBeNull();
    assertProjectSchema(db);
    db.close();
  });

  test("re-importing a pack reuses an existing project by logicalId without duplicating or overwriting", async () => {
    const dir = makeTempDir("ocv-reimport-");
    const library = new DrizzleLibraryStore(join(dir, "lib.db"));
    const first = await library.importDecodedPack(makePack(), "one.mbsksacc");
    const firstProject = (await library.listProjects())[0];
    await library.deletePack(first.pack.id);

    const second = await library.importDecodedPack(
      makePack({
        rawHashSeed: 2,
        projectName: "Archive Default Name",
        projectWorktree: "/tmp/archive-default",
        projectProvenance: { vendor: "opencode-v1", sourceId: "archive-default" },
      }),
      "two.mbsksacc",
    );
    expect(second.pack.id).not.toBe(first.pack.id);
    expect(second.deduplicated).toBe(false);

    const projects = await library.listProjects();
    expect(projects.length).toBe(1);
    expect(projects[0].id).toBe(firstProject.id);
    expect(projects[0].name).toBe("Proj Name");
    expect(projects[0].worktree).toBe("/tmp/proj");
    expect(projects[0].provenance).toEqual({ vendor: "opencode-v1", sourceId: "src-1" });

    const sessions = await library.listSessions();
    expect(sessions.length).toBe(1);
    expect(sessions[0].projectId).toBe(firstProject.id);
    expect((await library.getProject(firstProject.id))?.name).toBe("Proj Name");

    const db = new Database(library.dbPath, { readonly: true });
    const projectRow = db.query("SELECT pack_id FROM projects WHERE id = ?").get(firstProject.id) as {
      pack_id: string | null;
    };
    expect(projectRow.pack_id).toBeNull();
    db.close();

    await library.deletePack(second.pack.id);
    expect((await library.listProjects()).length).toBe(1);
    expect(await library.listSessions()).toEqual([]);
  });

  test("migration 0002 preserves existing projects, sessions and project FTS data", async () => {
    const dir = makeTempDir("ocv-migrate-");
    const dbPath = join(dir, "lib.db");
    const migrationsDir = join(import.meta.dir, "..", "server", "library", "migrations");
    const legacyMigrations = join(dir, "legacy-migrations");
    mkdirSync(join(legacyMigrations, "meta"), { recursive: true });
    for (const file of ["0000_mysterious_multiple_man.sql", "0001_archive_management.sql"]) {
      copyFileSync(join(migrationsDir, file), join(legacyMigrations, file));
    }
    const realJournal = JSON.parse(
      readFileSync(join(migrationsDir, "meta", "_journal.json"), "utf8"),
    ) as { entries: unknown[] };
    writeFileSync(
      join(legacyMigrations, "meta", "_journal.json"),
      JSON.stringify({ ...realJournal, entries: realJournal.entries.slice(0, 2) }, null, 2),
    );

    new DrizzleLibraryStore(dbPath, { migrationsFolder: legacyMigrations });
    const seedDb = new Database(dbPath);
    seedDb.exec(`
      INSERT INTO packs (id, hash, filename, profile, container, format_version, schema_version, scope, vendors_json, imported_at)
      VALUES ('pack_legacy', 'legacyhash', 'legacy.mbsksacc', 'readable', 'zip', 1, 1, 'library', '["opencode-v1"]', '2026-01-01T00:00:00.000Z');
      INSERT INTO projects (id, pack_id, vendor_project_id, logical_id, name, worktree, provenance_json, metadata_json)
      VALUES ('pack_legacy:proj:p1', 'pack_legacy', 'p1', 'legacy-logical', 'Legacy Proj', '/tmp/legacy', '{"source":"legacy"}', '{"custom":true}');
      INSERT INTO sessions (id, pack_id, project_id, vendor, logical_id)
      VALUES ('pack_legacy:ses:s1', 'pack_legacy', 'pack_legacy:proj:p1', 'opencode-v1', 'legacy-session');
    `);
    seedDb.close();

    const library = new DrizzleLibraryStore(dbPath);
    const db = new Database(dbPath, { readonly: true });
    assertProjectSchema(db);
    const projectRow = db
      .query("SELECT * FROM projects WHERE id = ?")
      .get("pack_legacy:proj:p1") as Record<string, unknown>;
    expect(projectRow.logical_id).toBe("legacy-logical");
    expect(projectRow.provenance_json).toBe('{"source":"legacy"}');
    expect(projectRow.metadata_json).toBe('{"custom":true}');
    const sessionRow = db
      .query("SELECT * FROM sessions WHERE id = ?")
      .get("pack_legacy:ses:s1") as Record<string, unknown>;
    expect(sessionRow.project_id).toBe("pack_legacy:proj:p1");
    const ftsRow = db
      .query("SELECT project_id FROM projects_fts WHERE projects_fts MATCH 'Legacy'")
      .get() as { project_id: string } | null;
    expect(ftsRow?.project_id).toBe("pack_legacy:proj:p1");
    db.close();

    await library.deletePack("pack_legacy");
    const after = new Database(dbPath, { readonly: true });
    const surviving = after
      .query("SELECT id, pack_id FROM projects WHERE id = ?")
      .get("pack_legacy:proj:p1") as { id: string; pack_id: string | null } | null;
    expect(surviving?.id).toBe("pack_legacy:proj:p1");
    expect(surviving?.pack_id).toBeNull();
    expect(after.query("SELECT COUNT(*) AS c FROM sessions").get()).toEqual({ c: 0 });
    after.close();
  });
});
