import { describe, expect, test } from "bun:test";
import { join } from "node:path";

import type { DecodedPack } from "../src/core/ports";
import type {
  CanonicalMessage,
  CanonicalPart,
  CanonicalProject,
  CanonicalSession,
} from "../src/core/types";
import { sha256Hex } from "../src/core/util";
import { buildManifest } from "../src/export/manifest";
import { createHandler } from "../src/app";
import { DrizzleLibraryStore } from "../src/library/store";
import { OpenCodeV1Store } from "../src/adapters/opencode-v1";
import { createV1Db, makeTempDir } from "./helpers";

const VENDOR = "opencode-v1";

function message(
  id: string,
  ordinal: number,
  role: string,
  text: string,
  extra: { modelId?: string | null; providerId?: string | null } = {},
): CanonicalMessage {
  const parts: CanonicalPart[] = [{ type: "text", id: `${id}-text`, text }];
  return {
    type: "message",
    id,
    parentId: null,
    ordinal,
    role,
    kind: "message",
    modelId: extra.modelId ?? null,
    providerId: extra.providerId ?? null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    parts,
  };
}

function makePack(
  specs: Array<{
    id: string;
    vendor?: string;
    title?: string;
    messages: CanonicalMessage[];
  }>,
): DecodedPack {
  const project: CanonicalProject = {
    id: "p1",
    name: "Proj",
    worktree: "/tmp/proj",
    iconColor: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    logicalId: "proj-1",
  };
  const sessions = new Map<
    string,
    { session: CanonicalSession; events: []; messages: CanonicalMessage[] }
  >();
  for (const spec of specs) {
    const vendor = spec.vendor ?? VENDOR;
    sessions.set(spec.id, {
      session: {
        type: "session",
        id: spec.id,
        projectId: "p1",
        parentId: null,
        title: spec.title ?? spec.id,
        directory: "/tmp/proj",
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-02T00:00:00.000Z",
        vendor,
        logicalId: `${vendor}:${spec.id}`,
      },
      events: [],
      messages: spec.messages,
    });
  }
  const manifest = buildManifest({
    profile: "readable",
    container: "zip",
    scope: "library",
    vendors: Array.from(new Set(Array.from(sessions.values()).map((s) => s.session.vendor))),
    sourceKind: "library",
    projects: [{ id: "p1", name: "Proj", worktree: "/tmp/proj", sessionCount: specs.length }],
    sessions: Array.from(sessions.values()).map(({ session, messages }) => ({
      id: session.id,
      projectId: "p1",
      parentId: null,
      title: session.title,
      vendor: session.vendor,
      path: `sessions/${session.id}.jsonl`,
      messageCount: messages.length,
      eventCount: 0,
      createdAt: session.createdAt,
      updatedAt: session.updatedAt,
    })),
    assets: [],
  });
  return {
    manifest,
    projects: [project],
    sessions,
    assets: new Map(),
    rawHash: sha256Hex(new Uint8Array([7, 2, 3])),
    byteSize: 100,
  };
}

async function setup() {
  const dir = makeTempDir("ocv-archive-list-");
  const dbPath = join(dir, "v1.db");
  const db = createV1Db(dbPath);
  db.close();
  const store = new OpenCodeV1Store({ kind: "sqlite", path: dbPath }, false);
  const library = new DrizzleLibraryStore(join(dir, "library.sqlite"));
  const handler = createHandler({ store, library });
  await library.importDecodedPack(
    makePack([
      {
        id: "s1",
        messages: [
          message("m1", 0, "user", "hello one"),
          message("m2", 1, "assistant", "answer one", {
            modelId: "claude-sonnet-4",
            providerId: "anthropic",
          }),
        ],
      },
      {
        id: "s2",
        title: "Second",
        messages: [
          message("m3", 0, "user", "hello two"),
          message("m4", 1, "assistant", "answer two", {
            modelId: "claude-sonnet-4",
            providerId: "azure",
          }),
        ],
      },
      {
        id: "s3",
        vendor: "claude-code",
        title: "Third",
        messages: [
          message("m5", 0, "user", "hello three"),
          message("m6", 1, "assistant", "answer three", {
            modelId: "claude-sonnet-4",
            providerId: "anthropic",
          }),
        ],
      },
    ]),
    "fixture.mbsksacc",
  );
  return { library, handler };
}

describe("archive hidden list", () => {
  test("archive marks and hidden chats live in the hidden archive list", async () => {
    const { library, handler } = await setup();
    try {
      await library.setArchiveMark("provider", VENDOR, true);
      await library.updateSessionFlags(`${VENDOR}:s2`, { hidden: true });

      const archive = await library.getArchiveList();
      expect(archive.id).toBe("__archive__");
      const kinds = archive.items.map((item) => `${item.kind}:${item.chatId}`).sort();
      expect(kinds).toContain(`provider:${VENDOR}`);
      expect(archive.items.some((item) => item.kind === "chat" && item.label === "Second")).toBe(
        true,
      );
      expect(await library.listSavedLists()).toEqual([]);

      const listResponse = await handler(
        new Request("http://localhost/api/lists/__archive__"),
      );
      expect(listResponse.status).toBe(200);
      const listJson = await listResponse.json();
      expect(listJson.list.id).toBe("__archive__");
      expect(listJson.list.items.length).toBe(archive.items.length);

      const normalLists = await (await handler(new Request("http://localhost/api/lists"))).json();
      expect(normalLists.lists).toEqual([]);
    } finally {
      library.close();
    }
  });

  test("unarchiving archive list items restores marks and chat visibility", async () => {
    const { library, handler } = await setup();
    try {
      await library.setArchiveMark("project", "proj-1", true);
      await library.updateSessionFlags(`${VENDOR}:s2`, { hidden: true });
      const archive = await library.getArchiveList();
      const chatItem = archive.items.find((item) => item.kind === "chat");
      const projectItem = archive.items.find((item) => item.kind === "project");
      expect(chatItem).toBeTruthy();
      expect(projectItem).toBeTruthy();

      const removedChat = await handler(
        new Request(`http://localhost/api/lists/__archive__/items/${chatItem!.id}`, {
          method: "DELETE",
        }),
      );
      expect(removedChat.status).toBe(200);
      expect((await library.getSessionMetadata(`${VENDOR}:s2`))!.hidden).toBe(false);

      const removedProject = await handler(
        new Request(`http://localhost/api/lists/__archive__/items/${projectItem!.id}`, {
          method: "DELETE",
        }),
      );
      expect(removedProject.status).toBe(200);
      expect(await library.listArchiveMarks()).toEqual([]);
      expect((await library.getArchiveList()).items).toEqual([]);
    } finally {
      library.close();
    }
  });

  test("adding items to the archive list syncs hidden state and marks", async () => {
    const { library, handler } = await setup();
    try {
      const addedChat = await handler(
        new Request("http://localhost/api/lists/__archive__/items", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            kind: "chat",
            chatId: `${VENDOR}:s2`,
            label: "Second",
          }),
        }),
      );
      expect(addedChat.status).toBe(201);
      expect((await library.getSessionMetadata(`${VENDOR}:s2`))!.hidden).toBe(true);

      const addedFolder = await handler(
        new Request("http://localhost/api/lists/__archive__/items", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ kind: "folder", chatId: "opencode::proj", label: "proj" }),
        }),
      );
      expect(addedFolder.status).toBe(201);
      const marks = await library.listArchiveMarks();
      expect(marks.map((mark) => `${mark.kind}:${mark.ref}`)).toContain("folder:opencode::proj");
    } finally {
      library.close();
    }
  });
});

describe("analytics vendor and provider grouping", () => {
  test("reports vendors and merges provider labels into one group", async () => {
    const { library } = await setup();
    try {
      const before = await library.getAnalytics();
      expect(before.vendors?.length).toBe(2);
      expect(before.providers.map((provider) => provider.provider)).toEqual(
        expect.arrayContaining(["anthropic", "azure"]),
      );
      const model = before.models.find((entry) => entry.key === "claude-sonnet-4");
      expect(model).toBeTruthy();
      expect(model!.vendors?.length).toBe(2);

      const groups = await library.mergeAnalyticsProviders(["anthropic", "azure"], "anthropic");
      expect(groups).toEqual([{ name: "anthropic", providers: ["anthropic", "azure"] }]);

      const after = await library.getAnalytics();
      const merged = after.providers.find((provider) => provider.provider === "anthropic");
      expect(merged).toBeTruthy();
      expect(merged!.rawProviders).toEqual(["anthropic", "azure"]);
      expect(merged!.tokens).toBeGreaterThan(
        before.providers.find((provider) => provider.provider === "anthropic")!.tokens,
      );
      expect(after.providers.some((provider) => provider.provider === "azure")).toBe(false);
      const mergedModel = after.models.find((entry) => entry.key === "claude-sonnet-4");
      expect(mergedModel!.providers.map((provider) => provider.provider)).toEqual([
        "anthropic",
      ]);
      expect(after.providerGroups).toEqual(groups);

      const ungrouped = await library.unmergeAnalyticsProviders({ name: "anthropic" });
      expect(ungrouped).toEqual([]);
      const restored = await library.getAnalytics();
      expect(restored.providers.map((provider) => provider.provider)).toEqual(
        expect.arrayContaining(["anthropic", "azure"]),
      );
    } finally {
      library.close();
    }
  });
});
