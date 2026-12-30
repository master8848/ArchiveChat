import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { OpenCodeV1Store } from "../server/adapters/opencode-v1";
import { createImporter } from "../server/export/importer";
import { exportStoreStreaming } from "../server/export/streaming-export";
import { importStreamingArchivePath } from "../server/library/archive-stream-import";
import { DrizzleLibraryStore } from "../server/library/store";
import { createV1Db, makeTempDir } from "./helpers";

function v1Fixture() {
  const dir = makeTempDir("ocv-stream-exp-");
  const path = join(dir, "v1.db");
  const db = createV1Db(path);
  db.close();
  return { dir, path, store: new OpenCodeV1Store({ kind: "sqlite", path }, false) };
}

describe("streaming archive export", () => {
  test("writes readable zip and compact tar.xz archives that decode correctly", async () => {
    const { dir, store } = v1Fixture();
    const importer = createImporter();
    try {
      for (const profile of ["readable", "compact"] as const) {
        const exported = await exportStoreStreaming(store, {
          profile,
          sessionIds: ["ses_1"],
        });
        try {
          expect(exported.filename.endsWith(".mbsksacc")).toBe(true);
          const bytes = new Uint8Array(readFileSync(exported.filePath));
          expect(bytes.byteLength).toBeGreaterThan(0);
          expect(exported.manifest.profile).toBe(profile);
          expect(exported.manifest.counts.sessions).toBe(2);
          const decoded = await importer.decodeBytes(bytes, undefined, {
            validationMode: "strict",
          });
          expect(decoded.sessions.size).toBe(2);
          expect(decoded.manifest.container).toBe(profile === "compact" ? "tar.xz" : "zip");
          const library = new DrizzleLibraryStore(join(dir, `lib-${profile}.db`));
          const imported = await importStreamingArchivePath(
            library,
            exported.filePath,
            exported.filename,
          );
          expect(imported.pack.sessionCount).toBe(2);
        } finally {
          exported.cleanup();
        }
      }
    } finally {
      store.close?.();
    }
  });
});
