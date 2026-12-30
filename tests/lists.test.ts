import { describe, expect, test } from "bun:test";
import { join } from "node:path";

import { OpenCodeV1Store } from "../server/adapters/opencode-v1";
import { createHandler } from "../server/app";
import { DrizzleLibraryStore } from "../server/library/store";
import { createV1Db, makeTempDir } from "./helpers";

function setup() {
  const dir = makeTempDir("ocv-lists-");
  const dbPath = join(dir, "v1.db");
  const db = createV1Db(dbPath);
  db.close();
  const store = new OpenCodeV1Store({ kind: "sqlite", path: dbPath }, false);
  const library = new DrizzleLibraryStore(join(dir, "library.sqlite"));
  const handler = createHandler({ store, library });
  return { library, handler, dir };
}

describe("saved lists and smart lists", () => {
  test("saved list CRUD with items", async () => {
    const { handler, library } = setup();
    try {
      const empty = await (await handler(new Request("http://localhost/api/lists"))).json();
      expect(empty.lists).toEqual([]);

      const created = await handler(
        new Request("http://localhost/api/lists", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ name: "  Favorites  " }),
        }),
      );
      expect(created.status).toBe(201);
      const { list } = await created.json();
      expect(list.name).toBe("Favorites");
      expect(list.pinned).toBe(false);
      expect(list.items).toEqual([]);

      const added = await handler(
        new Request(`http://localhost/api/lists/${list.id}/items`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            kind: "message",
            chatId: "src::chat-1",
            messageId: "msg-2",
            label: "Interesting reply",
          }),
        }),
      );
      expect(added.status).toBe(201);
      const { item } = await added.json();
      expect(item.kind).toBe("message");
      expect(item.messageId).toBe("msg-2");

      const listed = await (await handler(new Request("http://localhost/api/lists"))).json();
      expect(listed.lists).toHaveLength(1);
      expect(listed.lists[0].items).toHaveLength(1);
      expect(listed.lists[0].items[0].label).toBe("Interesting reply");

      const patched = await handler(
        new Request(`http://localhost/api/lists/${list.id}`, {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ name: "Starred", pinned: true }),
        }),
      );
      expect(patched.status).toBe(200);
      const patchedBody = await patched.json();
      expect(patchedBody.list.name).toBe("Starred");
      expect(patchedBody.list.pinned).toBe(true);

      const removed = await handler(
        new Request(`http://localhost/api/lists/${list.id}/items/${item.id}`, {
          method: "DELETE",
        }),
      );
      expect(removed.status).toBe(200);

      const afterRemove = await (await handler(new Request("http://localhost/api/lists"))).json();
      expect(afterRemove.lists[0].items).toEqual([]);

      const deleted = await handler(
        new Request(`http://localhost/api/lists/${list.id}`, { method: "DELETE" }),
      );
      expect(deleted.status).toBe(200);
      expect((await library.listSavedLists()).length).toBe(0);
    } finally {
      library.close();
    }
  });

  test("smart list CRUD and validation", async () => {
    const { handler, library } = setup();
    try {
      const bad = await handler(
        new Request("http://localhost/api/smart-lists", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ name: "   " }),
        }),
      );
      expect(bad.status).toBe(400);

      const created = await handler(
        new Request("http://localhost/api/smart-lists", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            name: "Design work",
            tokens: [
              { key: "tag", value: "design" },
              { key: "is", value: "pinned" },
            ],
            freeText: "sidebar",
            includeCold: true,
            tagMatchMode: "any",
          }),
        }),
      );
      expect(created.status).toBe(201);
      const { smartList } = await created.json();
      expect(smartList.tokens).toHaveLength(2);
      expect(smartList.includeCold).toBe(true);
      expect(smartList.tagMatchMode).toBe("any");

      const listed = await (
        await handler(new Request("http://localhost/api/smart-lists"))
      ).json();
      expect(listed.smartLists).toHaveLength(1);

      const patched = await handler(
        new Request(`http://localhost/api/smart-lists/${smartList.id}`, {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ pinned: true, freeText: "updated" }),
        }),
      );
      expect(patched.status).toBe(200);
      const patchedBody = await patched.json();
      expect(patchedBody.smartList.pinned).toBe(true);
      expect(patchedBody.smartList.freeText).toBe("updated");

      const missing = await handler(
        new Request("http://localhost/api/smart-lists/missing", { method: "DELETE" }),
      );
      expect(missing.status).toBe(404);

      const deleted = await handler(
        new Request(`http://localhost/api/smart-lists/${smartList.id}`, { method: "DELETE" }),
      );
      expect(deleted.status).toBe(200);
      expect((await library.listSmartLists()).length).toBe(0);
    } finally {
      library.close();
    }
  });

  test("nested saved lists validate parents and reparent children on delete", async () => {
    const { handler, library } = setup();
    try {
      const postList = async (body: Record<string, unknown>) =>
        handler(
          new Request("http://localhost/api/lists", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(body),
          }),
        );
      const parent = (await (await postList({ name: "Parent" })).json()).list;
      const child = (await (await postList({ name: "Child", parentId: parent.id })).json()).list;
      expect(child.parentId).toBe(parent.id);

      const cycle = await handler(
        new Request(`http://localhost/api/lists/${parent.id}`, {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ parentId: child.id }),
        }),
      );
      expect(cycle.status).toBe(400);

      const selfParent = await handler(
        new Request(`http://localhost/api/lists/${parent.id}`, {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ parentId: parent.id }),
        }),
      );
      expect(selfParent.status).toBe(400);

      const missingParent = await postList({ name: "Orphan", parentId: "missing-list" });
      expect(missingParent.status).toBe(400);

      const deleted = await handler(
        new Request(`http://localhost/api/lists/${parent.id}`, { method: "DELETE" }),
      );
      expect(deleted.status).toBe(200);
      const listed = await (await handler(new Request("http://localhost/api/lists"))).json();
      expect(listed.lists).toHaveLength(1);
      expect(listed.lists[0].id).toBe(child.id);
      expect(listed.lists[0].parentId).toBeNull();
    } finally {
      library.close();
    }
  });
});
