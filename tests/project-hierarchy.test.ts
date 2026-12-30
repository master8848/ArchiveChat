import { describe, expect, test } from "bun:test";
import { join } from "node:path";

import { createHandler } from "../server/app";
import { DrizzleLibraryStore } from "../server/library/store";
import { makeTempDir } from "./helpers";

function setup() {
  const dir = makeTempDir("ocv-projects-");
  const library = new DrizzleLibraryStore(join(dir, "library.sqlite"));
  const handler = createHandler({ store: library, library, fullMode: true });
  return { library, handler };
}

describe("library project hierarchy routes", () => {
  test("creates nested projects and lists parent ids", async () => {
    const { library, handler } = setup();
    try {
      const post = (path: string, body: unknown) =>
        handler(
          new Request(`http://local${path}`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
          }),
        );

      const parentResponse = await post("/api/library/projects", {
        name: "Parent",
        source: "opencode",
      });
      expect(parentResponse.status).toBe(201);
      const parentBody = (await parentResponse.json()) as {
        project: { id: string; parentId: string | null };
      };
      expect(parentBody.project.parentId).toBeNull();

      const childResponse = await post("/api/library/projects", {
        name: "Child",
        parentId: parentBody.project.id,
        source: "opencode",
      });
      expect(childResponse.status).toBe(201);
      const childBody = (await childResponse.json()) as {
        project: { id: string; parentId: string | null };
      };
      expect(childBody.project.parentId).toBe(parentBody.project.id);

      const listed = (await (
        await handler(new Request("http://local/api/projects"))
      ).json()) as { projects: Array<{ id: string; parentId: string | null }> };
      expect(listed.projects.find((project) => project.id === childBody.project.id)?.parentId).toBe(
        parentBody.project.id,
      );

      const patch = (path: string, body: unknown) =>
        handler(
          new Request(`http://local${path}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
          }),
        );

      const moved = await patch(`/api/library/projects/${childBody.project.id}`, {
        parentId: null,
      });
      expect(moved.status).toBe(200);
      const movedBody = (await moved.json()) as { project: { parentId: string | null } };
      expect(movedBody.project.parentId).toBeNull();

      const badParent = await post("/api/library/projects", {
        name: "Orphan",
        parentId: "missing",
      });
      expect(badParent.status).toBe(400);
    } finally {
      library.close();
    }
  });
});
