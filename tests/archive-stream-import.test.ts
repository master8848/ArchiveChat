import { describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { OpenCodeV1Store } from "../server/adapters/opencode-v1";
import { createExporter } from "../server/core/export";
import { importStreamingArchivePath } from "../server/library/archive-stream-import";
import { DrizzleLibraryStore } from "../server/library/store";
import { StreamImportService } from "../server/library/stream-import";
import { createV1Db, makeTempDir } from "./helpers";

function v1Fixture() {
  const dir = makeTempDir("ocv-stream-imp-");
  const path = join(dir, "v1.db");
  const db = createV1Db(path);
  db.close();
  return { dir, path, store: new OpenCodeV1Store({ kind: "sqlite", path }, false) };
}

describe("streaming archive import into SQLite", () => {
  test("imports zip and tar.xz packs from path without decoding the whole archive and deduplicates", async () => {
    const { dir, store } = v1Fixture();
    const exporter = createExporter(store);
    const library = new DrizzleLibraryStore(join(dir, "lib.db"));
    try {
      const zipExport = await exporter.exportLibrary([store], {
        sessionIds: ["ses_1"],
        profile: "readable",
      });
      const zipPath = join(dir, "pack.zip.mbsksacc");
      writeFileSync(zipPath, zipExport.bytes);
      const zipResult = await importStreamingArchivePath(library, zipPath, "pack.zip.mbsksacc");
      expect(zipResult.deduplicated).toBe(false);
      expect(zipResult.pack.sessionCount).toBe(2);
      expect(zipResult.pack.container).toBe("zip");

      const dup = await importStreamingArchivePath(library, zipPath, "pack.zip.mbsksacc");
      expect(dup.deduplicated).toBe(true);
      expect(dup.pack.id).toBe(zipResult.pack.id);

      const xzExport = await exporter.exportLibrary([store], {
        sessionIds: ["ses_2"],
        profile: "compact",
      });
      const xzPath = join(dir, "pack.tar.xz.mbsksacc");
      writeFileSync(xzPath, xzExport.bytes);
      const xzResult = await importStreamingArchivePath(library, xzPath, "pack.tar.xz.mbsksacc");
      expect(xzResult.deduplicated).toBe(false);
      expect(xzResult.pack.sessionCount).toBe(1);
      expect(xzResult.pack.container).toBe("tar.xz");

      const allSessions = await library.listSessions();
      expect(allSessions.length).toBe(3);
      const transcript = await library.getTranscript(`${zipResult.pack.id}:ses:ses_1`);
      expect(transcript.some((m) => m.parts.some((p) => p.type === "tool"))).toBe(true);
    } finally {
      store.close?.();
    }
  });

  test("vendor stream import with cleanup rules cleans SQLite rows instead of pre-insert pack", async () => {
    const { dir, store } = v1Fixture();
    const library = new DrizzleLibraryStore(join(dir, "lib.db"));
    try {
      const service = new StreamImportService({ library });
      const result = await service.execute({
        sourceStore: store,
        library,
        mode: "copy",
        sessionIds: ["ses_1"],
        rules: { reasoning: "drop", toolCalls: "drop_output" },
        presetId: "test-preset",
        presetName: "Drop reasoning",
        presetVersion: 1,
      });
      expect(result.ok).toBe(true);
      expect(result.cleanup?.operations).toContain("drop_reasoning");
      const packId = result.packId!;
      const transcript = await library.getTranscript(`${packId}:ses:ses_1`);
      expect(JSON.stringify(transcript)).not.toContain("reasoning needle");
      const toolParts = transcript.flatMap((m) => m.parts).filter((p) => p.type === "tool");
      expect(toolParts.length).toBeGreaterThan(0);
      expect(JSON.stringify(toolParts)).not.toContain('"output"');
    } finally {
      store.close?.();
    }
  });
});
