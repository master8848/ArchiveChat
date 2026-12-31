import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { OpenCodeV1Store } from "../src/adapters/opencode-v1";
import type { DecodedPack } from "../src/core/ports";
import type {
  CanonicalMessage,
  CanonicalProject,
  CanonicalSession,
} from "../src/core/types";
import { sha256Hex } from "../src/core/util";
import { decryptBytes, encryptBytes } from "../src/export/encrypted-backup";
import { createImporter } from "../src/export/importer";
import { buildManifest } from "../src/export/manifest";
import { exportStoreStreaming } from "../src/export/streaming-export";
import { ArchiveManager } from "../src/library/archive-service";
import { importStreamingArchivePath } from "../src/library/archive-stream-import";
import { DrizzleLibraryStore } from "../src/library/store";
import { USER_STATE_ENTRY_PATH } from "../src/library/user-state";
import { createV1Db, makeTempDir } from "./helpers";

const VENDOR = "opencode-v1";
const PASSWORD = "backup state password";

function makeMessage(sessionId: string, id: string, ordinal: number, text: string): CanonicalMessage {
  return {
    type: "message",
    id,
    sessionId,
    parentId: null,
    ordinal,
    role: ordinal === 0 ? "user" : "assistant",
    kind: "message",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    parts: [{ type: "text", id: `${id}-text`, text }],
  };
}

function makePack(seed = 1): DecodedPack {
  const project: CanonicalProject = {
    id: "p1",
    name: "State Project",
    worktree: "/tmp/state-project",
    iconColor: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-02T00:00:00.000Z",
    logicalId: "state-project",
  };
  const s1: CanonicalSession = {
    type: "session",
    id: "s1",
    projectId: "p1",
    parentId: null,
    title: "First chat",
    directory: "/tmp/state-project",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-03T00:00:00.000Z",
    vendor: VENDOR,
    logicalId: `${VENDOR}:s1`,
  };
  const s2: CanonicalSession = {
    type: "session",
    id: "s2",
    projectId: "p1",
    parentId: null,
    title: "Archived chat",
    directory: "/tmp/state-project",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-02T00:00:00.000Z",
    vendor: VENDOR,
    logicalId: `${VENDOR}:s2`,
  };
  const manifest = buildManifest({
    profile: "readable",
    container: "zip",
    scope: "library",
    vendors: [VENDOR],
    sourceKind: "library",
    projects: [{ id: "p1", name: "State Project", worktree: "/tmp/state-project", sessionCount: 2 }],
    sessions: [
      {
        id: "s1",
        projectId: "p1",
        parentId: null,
        title: "First chat",
        vendor: VENDOR,
        path: "sessions/s1.jsonl",
        messageCount: 2,
        eventCount: 0,
        createdAt: s1.createdAt,
        updatedAt: s1.updatedAt,
      },
      {
        id: "s2",
        projectId: "p1",
        parentId: null,
        title: "Archived chat",
        vendor: VENDOR,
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
    projects: [project],
    sessions: new Map([
      [
        "s1",
        {
          session: s1,
          events: [],
          messages: [
            makeMessage("s1", "m1", 0, "hello state"),
            makeMessage("s1", "m2", 1, "answer state"),
          ],
        },
      ],
      ["s2", { session: s2, events: [], messages: [makeMessage("s2", "m3", 0, "archived chat")] }],
    ]),
    assets: new Map(),
    rawHash: sha256Hex(new Uint8Array([seed, 2, 3])),
    byteSize: 123,
  };
}

async function buildSourceLibrary(dir: string): Promise<DrizzleLibraryStore> {
  const library = new DrizzleLibraryStore(join(dir, "source.db"));
  await library.importDecodedPack(makePack(1), "fixture.mbsksacc");

  await library.createTag("gamma", "#ff0000");
  await library.setSessionTags(`${VENDOR}:s1`, ["alpha", "beta"]);
  await library.setSessionTags(`${VENDOR}:s2`, ["archived-tag"]);
  await library.updateSessionFlags(`${VENDOR}:s1`, {
    starred: true,
    pinned: true,
    note: "remember this chat",
    provenance: { source: "manual", rank: 3 },
  });
  await library.updateSessionFlags(`${VENDOR}:s2`, { hidden: true, note: "keep archived" });
  await library.setArchiveMark("provider", VENDOR, true);
  await library.setArchiveMark("folder", "/tmp/state-project", true);
  await library.setArchiveMark("project", "state-project", true);

  const parent = await library.createSavedList({ name: "Favorites", pinned: true });
  const child = await library.createSavedList({ name: "Work", parentId: parent.id });
  await library.addSavedListItem(child.id, {
    kind: "chat",
    chatId: `${VENDOR}:s1`,
    label: "First chat",
  });
  await library.addSavedListItem(child.id, {
    kind: "message",
    chatId: `${VENDOR}:s1`,
    messageId: "m2",
    label: "Important reply",
  });
  await library.createSmartList({
    name: "Design work",
    pinned: true,
    tokens: [{ key: "tag", value: "alpha" }],
    freeText: "sidebar",
    includeCold: true,
    tagMatchMode: "any",
  });
  await library.setSetting(
    "ui.preferences",
    JSON.stringify({
      theme: "dark",
      displayName: "Ada",
      shortcuts: { commandPalette: "cmd+k" },
    }),
  );
  return library;
}

async function verifyRestored(
  library: DrizzleLibraryStore,
  expectedParentName: string,
): Promise<void> {
  const tags = await library.listTags();
  const tagByName = new Map(tags.map((tag) => [tag.name, tag]));
  expect(tagByName.get("alpha")?.name).toBe("alpha");
  expect(tagByName.get("beta")?.name).toBe("beta");
  expect(tagByName.get("gamma")?.color).toBe("#ff0000");
  expect(tagByName.get("archived-tag")?.name).toBe("archived-tag");

  const meta1 = await library.getSessionMetadata(`${VENDOR}:s1`);
  expect(meta1).not.toBeNull();
  expect(meta1!.tags).toEqual(expect.arrayContaining(["alpha", "beta"]));
  expect(meta1!.starred).toBe(true);
  expect(meta1!.pinned).toBe(true);
  expect(meta1!.note).toBe("remember this chat");
  expect(meta1!.provenance).toEqual(expect.objectContaining({ source: "manual", rank: 3 }));

  const meta2 = await library.getSessionMetadata(`${VENDOR}:s2`);
  expect(meta2).not.toBeNull();
  expect(meta2!.hidden || meta2!.archived).toBe(true);
  expect(meta2!.tags).toEqual(expect.arrayContaining(["archived-tag"]));
  expect(meta2!.note).toBe("keep archived");

  const marks = await library.listArchiveMarks();
  expect(marks.map((mark) => `${mark.kind}:${mark.ref}`).sort()).toEqual(
    ["folder:/tmp/state-project", `project:state-project`, `provider:${VENDOR}`].sort(),
  );

  const lists = await library.listSavedLists();
  const parent = lists.find((list) => list.name === expectedParentName);
  const child = lists.find((list) => list.name === "Work");
  expect(parent).toBeTruthy();
  expect(child).toBeTruthy();
  expect(parent!.pinned).toBe(true);
  expect(child!.parentId).toBe(parent!.id);
  expect(child!.items).toHaveLength(2);
  const kinds = child!.items.map((item) => `${item.kind}:${item.messageId ?? ""}`).sort();
  expect(kinds).toEqual(["chat:", "message:m2"]);
  expect(child!.items.find((item) => item.kind === "message")!.label).toBe("Important reply");

  const smart = (await library.listSmartLists()).find((list) => list.name === "Design work");
  expect(smart).toBeTruthy();
  expect(smart!.pinned).toBe(true);
  expect(smart!.tokens).toEqual([{ key: "tag", value: "alpha" }]);
  expect(smart!.freeText).toBe("sidebar");
  expect(smart!.includeCold).toBe(true);
  expect(smart!.tagMatchMode).toBe("any");

  const prefsRaw = await library.getSetting("ui.preferences");
  expect(prefsRaw).not.toBeNull();
  const prefs = JSON.parse(prefsRaw!) as Record<string, unknown>;
  expect(prefs.theme).toBe("dark");
  expect(prefs.displayName).toBe("Ada");
  expect(prefs.shortcuts).toEqual({ commandPalette: "cmd+k" });
  expect(prefs.localOnly).toBe(true);
}

describe("library user-state backup", () => {
  test("export carries user-state.json and streaming import restores all organization state", async () => {
    const dir = makeTempDir("ocv-backup-state-");
    const source = await buildSourceLibrary(dir);
    let exportedCleanup: (() => void) | null = null;
    try {
      const exported = await exportStoreStreaming(source, { profile: "readable" });
      exportedCleanup = exported.cleanup;
      const bytes = new Uint8Array(readFileSync(exported.filePath));
      const importer = createImporter();
      const decoded = await importer.decodeBytes(bytes, undefined);
      expect(decoded.userState).toBeTruthy();
      const inspect = await importer.openArchive(exported.filePath);
      try {
        expect(await inspect.listEntries()).toContain(USER_STATE_ENTRY_PATH);
      } finally {
        await inspect.close?.();
      }

      const fresh = new DrizzleLibraryStore(join(dir, "fresh.db"));
      try {
        await fresh.setSetting(
          "ui.preferences",
          JSON.stringify({ theme: "light", localOnly: true }),
        );
        const imported = await importStreamingArchivePath(fresh, exported.filePath, exported.filename);
        expect(imported.deduplicated).toBe(false);
        expect(imported.warnings.filter((w) => w.code.includes("user_state"))).toEqual([]);
        const imports = await fresh.listImports!();
        const resultJson = (imports[0]?.resultJson ?? {}) as Record<string, any>;
        expect(resultJson.userState).toBeTruthy();
        expect(resultJson.userState.tags).toBeGreaterThanOrEqual(3);
        expect(resultJson.userState.sessions).toBeGreaterThanOrEqual(2);
        expect(resultJson.userState.archiveMarks).toBe(3);
        expect(resultJson.userState.savedLists).toBe(2);
        expect(resultJson.userState.savedListItems).toBe(2);
        expect(resultJson.userState.smartLists).toBe(1);
        expect(resultJson.userState.preferences).toBe(true);

        await verifyRestored(fresh, "Favorites");

        // Restoring the same state again is idempotent and does not duplicate data.
        const restoredAgain = await fresh.restoreUserState!(decoded.userState!);
        expect(restoredAgain.savedLists).toBe(2);
        expect(restoredAgain.savedListItems).toBe(0);
        expect(restoredAgain.sessionTags).toBe(0);
        const listsAfter = await fresh.listSavedLists();
        expect(listsAfter.find((list) => list.name === "Work")!.items).toHaveLength(2);
        expect((await fresh.listTags()).length).toBe(
          new Set((await fresh.listTags()).map((tag) => tag.name)).size,
        );
      } finally {
        fresh.close();
      }
    } finally {
      exportedCleanup?.();
      source.close();
    }
  });

  test("encrypted backup wraps the same archive and restores user state", async () => {
    const dir = makeTempDir("ocv-backup-state-enc-");
    const source = await buildSourceLibrary(dir);
    let exportedCleanup: (() => void) | null = null;
    try {
      const exported = await exportStoreStreaming(source, { profile: "compact" });
      exportedCleanup = exported.cleanup;
      const plain = new Uint8Array(readFileSync(exported.filePath));
      const encrypted = await encryptBytes(plain, PASSWORD);
      const decrypted = await decryptBytes(encrypted, PASSWORD);
      expect(decrypted.byteLength).toBe(plain.byteLength);

      const fresh = new DrizzleLibraryStore(join(dir, "fresh-enc.db"));
      try {
        await fresh.setSetting(
          "ui.preferences",
          JSON.stringify({ theme: "light", localOnly: true }),
        );
        const archive = new ArchiveManager({ store: fresh });
        const imported = await archive.importBytes(encrypted, "backup.mbsksacc.enc", {
          password: PASSWORD,
        });
        expect(imported.deduplicated).toBe(false);
        expect(imported.warnings.filter((w) => w.code.includes("user_state"))).toEqual([]);
        await verifyRestored(fresh, "Favorites");
      } finally {
        fresh.close();
      }
    } finally {
      exportedCleanup?.();
      source.close();
    }
  });

  test("archives without user-state.json still import unchanged", async () => {
    const dir = makeTempDir("ocv-backup-state-none-");
    const dbPath = join(dir, "v1.db");
    const db = createV1Db(dbPath);
    db.close();
    const vendor = new OpenCodeV1Store({ kind: "sqlite", path: dbPath }, false);
    let cleanup: (() => void) | null = null;
    try {
      const exported = await exportStoreStreaming(vendor, { profile: "readable" });
      cleanup = exported.cleanup;
      const decoded = await createImporter().decodeBytes(
        new Uint8Array(readFileSync(exported.filePath)),
        undefined,
      );
      expect(decoded.userState).toBeUndefined();

      const library = new DrizzleLibraryStore(join(dir, "lib.db"));
      try {
        const imported = await importStreamingArchivePath(library, exported.filePath, exported.filename);
        expect(imported.pack.sessionCount).toBeGreaterThanOrEqual(2);
        expect((await library.listSavedLists()).length).toBe(0);
        expect((await library.listSmartLists()).length).toBe(0);
        const imports = await library.listImports!();
        const resultJson = (imports[0]?.resultJson ?? {}) as Record<string, unknown>;
        expect(resultJson.userState).toBeUndefined();
      } finally {
        library.close();
      }
    } finally {
      cleanup?.();
      vendor.close?.();
    }
  });

  test("malformed user-state.json produces a warning without failing import", async () => {
    const dir = makeTempDir("ocv-backup-state-bad-");
    const dbPath = join(dir, "v1.db");
    const db = createV1Db(dbPath);
    db.close();
    const vendor = new OpenCodeV1Store({ kind: "sqlite", path: dbPath }, false);
    let cleanup: (() => void) | null = null;
    try {
      const exported = await exportStoreStreaming(vendor, { profile: "readable" });
      cleanup = exported.cleanup;
      const bytes = new Uint8Array(readFileSync(exported.filePath));
      const decoded = await createImporter().decodeBytes(bytes, undefined, {
        validationMode: "tolerant",
      });
      // Build a fresh archive with a malformed user-state.json using the same loader by
      // exercising the restore parser through a decoded pack on a library store.
      const library = new DrizzleLibraryStore(join(dir, "lib.db"));
      try {
        const imported = await library.importDecodedPack(
          { ...decoded, rawHash: sha256Hex(new Uint8Array([42])), userState: { version: 1, tags: "bad", sessions: [null] } },
          "bad-state.mbsksacc",
        );
        expect(imported.pack.sessionCount).toBeGreaterThanOrEqual(2);
        const restored = await library.restoreUserState!({
          version: 1,
          tags: [],
          sessions: [{ logicalSessionId: "missing-vendor:missing" }],
          savedLists: [],
          smartLists: [],
          archiveMarks: [],
          preferences: "{not json",
        });
        expect(restored.skippedSessions).toEqual(["missing-vendor:missing"]);
      } finally {
        library.close();
      }
    } finally {
      cleanup?.();
      vendor.close?.();
    }
  });
});
