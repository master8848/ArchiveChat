import { describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { OpenCodeV1Store } from "../src/adapters/opencode-v1";
import { createHandler } from "../src/app";
import { isEncryptedBackup } from "../src/export/encrypted-backup";
import { DrizzleLibraryStore } from "../src/library/store";
import { createV1Db, makeTempDir } from "./helpers";

const PASSWORD = "route test password";

function setup() {
  const dir = makeTempDir("ocv-enc-routes-");
  const path = join(dir, "v1.db");
  const db = createV1Db(path);
  db.close();
  const store = new OpenCodeV1Store({ kind: "sqlite", path }, false);
  const library = new DrizzleLibraryStore(join(dir, "lib.db"));
  const handler = createHandler({ store, library, fullMode: true });
  return { dir, handler };
}

describe("encrypted backup routes", () => {
  test("POST /api/export encrypts compact archive and preview/import decrypt with password", async () => {
    const { dir, handler } = setup();
    const exportRes = await handler(
      new Request("http://local/api/export", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          format: "mbsksacc",
          profile: "compact",
          encrypt: true,
          password: PASSWORD,
          sourceId: "opencode-v1",
        }),
      }),
    );
    expect(exportRes.status).toBe(200);
    expect(exportRes.headers.get("content-type")).toBe("application/octet-stream");
    expect(exportRes.headers.get("content-disposition")).toContain(".mbsksacc.enc");
    const encrypted = new Uint8Array(await exportRes.arrayBuffer());
    expect(isEncryptedBackup(encrypted)).toBe(true);

    // Preview without password -> 400
    const missingRes = await handler(
      new Request("http://local/api/archives/preview", {
        method: "POST",
        headers: {
          "Content-Type": "application/octet-stream",
          "x-filename": "backup.mbsksacc.enc",
        },
        body: encrypted,
      }),
    );
    expect(missingRes.status).toBe(400);

    // Preview with wrong password -> 400
    const wrongRes = await handler(
      new Request("http://local/api/archives/preview", {
        method: "POST",
        headers: {
          "Content-Type": "application/octet-stream",
          "x-filename": "backup.mbsksacc.enc",
          "x-backup-password": "wrong password here",
        },
        body: encrypted,
      }),
    );
    expect(wrongRes.status).toBe(400);
    const wrongJson = (await wrongRes.json()) as Record<string, any>;
    expect(String(wrongJson.error)).toMatch(/password|decrypt/i);

    // Preview with password header
    const previewRes = await handler(
      new Request("http://local/api/archives/preview", {
        method: "POST",
        headers: {
          "Content-Type": "application/octet-stream",
          "x-filename": "backup.mbsksacc.enc",
          "x-backup-password": PASSWORD,
        },
        body: encrypted,
      }),
    );
    expect(previewRes.status).toBe(200);
    const preview = (await previewRes.json()) as Record<string, any>;
    const expectedSessions = preview.preview.counts.sessions as number;
    expect(expectedSessions).toBeGreaterThanOrEqual(2);

    // Preview with JSON base64 + password field
    const base64 = Buffer.from(encrypted).toString("base64");
    const jsonPreviewRes = await handler(
      new Request("http://local/api/archives/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ base64, filename: "backup.mbsksacc.enc", password: PASSWORD }),
      }),
    );
    expect(jsonPreviewRes.status).toBe(200);

    // Import via multipart with password form field
    const form = new FormData();
    form.set("file", new File([encrypted], "backup.mbsksacc.enc", { type: "application/octet-stream" }));
    form.set("password", PASSWORD);
    const importRes = await handler(
      new Request("http://local/api/archives/import", { method: "POST", body: form }),
    );
    expect(importRes.status).toBe(200);
    const imported = (await importRes.json()) as Record<string, any>;
    expect(imported.pack.sessionCount).toBe(expectedSessions);

    // Import via path + JSON password
    const backupPath = join(dir, "backup.acbk");
    writeFileSync(backupPath, encrypted);
    const pathImportRes = await handler(
      new Request("http://local/api/archives/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: backupPath, password: PASSWORD }),
      }),
    );
    expect(pathImportRes.status).toBe(200);

    // Wrong password on path import leaves no import
    const badPathRes = await handler(
      new Request("http://local/api/archives/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: backupPath, password: "definitely wrong password" }),
      }),
    );
    expect(badPathRes.status).toBe(400);
  });

  test("password bounds and unsupported formats rejected on export", async () => {
    const { handler } = setup();
    const shortRes = await handler(
      new Request("http://local/api/export", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          format: "mbsksacc",
          encrypt: true,
          password: "short",
          sourceId: "opencode-v1",
        }),
      }),
    );
    expect(shortRes.status).toBe(400);
    expect(((await shortRes.json()) as Record<string, any>).error).toMatch(/at least 8/i);

    const missingRes = await handler(
      new Request("http://local/api/export", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ format: "mbsksacc", encrypt: true, sourceId: "opencode-v1" }),
      }),
    );
    expect(missingRes.status).toBe(400);

    const jsonRes = await handler(
      new Request("http://local/api/export", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          format: "json",
          encrypt: true,
          password: PASSWORD,
          sourceId: "opencode-v1",
        }),
      }),
    );
    expect(jsonRes.status).toBe(400);
  });

  test("session export and async export produce encrypted artifacts", async () => {
    const { handler } = setup();
    const sessionRes = await handler(
      new Request(
        `http://local/api/sessions/ses_1/export?format=mbsksacc&source=opencode-v1&encrypt=1&password=${encodeURIComponent(PASSWORD)}`,
      ),
    );
    expect(sessionRes.status).toBe(200);
    expect(sessionRes.headers.get("content-type")).toBe("application/octet-stream");
    expect(sessionRes.headers.get("content-disposition")).toContain(".enc");
    const sessionBytes = new Uint8Array(await sessionRes.arrayBuffer());
    expect(isEncryptedBackup(sessionBytes)).toBe(true);

    const asyncRes = await handler(
      new Request("http://local/api/export", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          format: "mbsksacc",
          encrypt: true,
          password: PASSWORD,
          sourceId: "opencode-v1",
          async: true,
        }),
      }),
    );
    expect(asyncRes.status).toBe(202);
    const queued = (await asyncRes.json()) as Record<string, any>;
    const jobId = String(queued.job.id);
    let job: Record<string, any> | null = null;
    for (let i = 0; i < 100; i += 1) {
      const jobRes = await handler(new Request(`http://local/api/jobs/${jobId}`));
      const body = (await jobRes.json()) as Record<string, any>;
      job = body.job;
      if (job && (job.status === "completed" || job.status === "failed")) break;
      await Bun.sleep(50);
      continue;
    }
    expect(job?.status).toBe("completed");
    expect(String(job?.result?.filename)).toEndWith(".enc");
    expect(job?.result?.contentType).toBe("application/octet-stream");
    const downloadRes = await handler(new Request(`http://local/api/jobs/${jobId}/download`));
    expect(downloadRes.status).toBe(200);
    const artifact = new Uint8Array(await downloadRes.arrayBuffer());
    expect(isEncryptedBackup(artifact)).toBe(true);
  });
});
