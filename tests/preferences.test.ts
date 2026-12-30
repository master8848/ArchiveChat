import { describe, expect, test } from "bun:test";
import { join } from "node:path";

import { OpenCodeV1Store } from "../server/adapters/opencode-v1";
import { createHandler } from "../server/app";
import { DrizzleLibraryStore } from "../server/library/store";
import { createV1Db, makeTempDir } from "./helpers";

function setup() {
  const dir = makeTempDir("ocv-preferences-");
  const dbPath = join(dir, "v1.db");
  const db = createV1Db(dbPath);
  db.close();
  const store = new OpenCodeV1Store({ kind: "sqlite", path: dbPath }, false);
  const library = new DrizzleLibraryStore(join(dir, "library.sqlite"));
  const handler = createHandler({ store, library });
  return { library, handler };
}

describe("UI preferences", () => {
  test("persists UI preferences in library SQLite settings", async () => {
    const { handler, library } = setup();
    try {
      const initial = await (
        await handler(new Request("http://localhost/api/preferences"))
      ).json();
      expect(initial.preferences).toEqual({});

      const saved = await handler(
        new Request("http://localhost/api/preferences", {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            theme: "light",
            themePreset: "claude",
            accent: "iris",
            themeRadius: "large",
            railSide: "right",
            chatLayout: "aligned",
            ignored: "value",
          }),
        }),
      );
      expect(saved.status).toBe(200);
      const savedBody = await saved.json();
      expect(savedBody.preferences).toEqual({
        theme: "light",
        themePreset: "claude",
        accent: "iris",
        themeRadius: "large",
        railSide: "right",
        chatLayout: "aligned",
      });

      const after = await (
        await handler(new Request("http://localhost/api/preferences"))
      ).json();
      expect(after.preferences).toEqual(savedBody.preferences);
      const raw = await library.getSetting("ui.preferences");
      expect(raw).toContain('"railSide":"right"');
      expect(raw).not.toContain("ignored");
    } finally {
      library.close();
    }
  });

  test("ignores unknown accent values", async () => {
    const { handler, library } = setup();
    try {
      const saved = await handler(
        new Request("http://localhost/api/preferences", {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ accent: "neon" }),
        }),
      );
      expect(saved.status).toBe(200);
      const savedBody = await saved.json();
      expect(savedBody.preferences).toEqual({});
    } finally {
      library.close();
    }
  });

  test("rejects markdown export for library-wide selection", async () => {
    const { handler, library } = setup();
    try {
      const response = await handler(
        new Request("http://localhost/api/export", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ format: "md", sessionIds: ["ses_1", "ses_2"] }),
        }),
      );
      expect(response.status).toBe(400);
      const body = await response.json();
      expect(String(body.error ?? "")).toContain("single chat");
    } finally {
      library.close();
    }
  });
});
