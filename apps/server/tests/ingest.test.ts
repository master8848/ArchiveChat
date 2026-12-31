import { describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { join } from "node:path";

import { createHandler } from "../src/app";
import { INGEST_LIMITS } from "../src/library/ingest";
import { DrizzleLibraryStore } from "../src/library/store";
import { makeTempDir } from "./helpers";

type Handler = (req: Request) => Promise<Response>;

function setup(): { library: DrizzleLibraryStore; handler: Handler } {
  const dir = makeTempDir("ocv-ingest-");
  const library = new DrizzleLibraryStore(join(dir, "library.sqlite"));
  const handler = createHandler({ store: library, library });
  return { library, handler };
}

function post(
  handler: Handler,
  body: string | ReadableStream<Uint8Array>,
  options: { contentType?: string; batchId?: string; headers?: Record<string, string> } = {},
): Promise<Response> {
  const headers: Record<string, string> = {
    "Content-Type": options.contentType ?? "application/x-ndjson",
    ...(options.batchId ? { "X-Ingest-Batch-Id": options.batchId } : {}),
    ...(options.headers ?? {}),
  };
  return handler(
    new Request("http://localhost:3456/api/library/ingest", {
      method: "POST",
      headers,
      body,
    }),
  );
}

function exportDocument(options: {
  vendor?: string;
  sessionId?: string;
  title?: string;
  text?: string;
  logicalId?: string;
} = {}) {
  const vendor = options.vendor ?? "example-vendor";
  const sessionId = options.sessionId ?? "sess-1";
  const createdAt = 1_700_000_000_000;
  const updatedAt = createdAt + 60_000;
  return {
    schemaVersion: 1,
    vendor,
    source: { kind: "custom", path: "/tmp/example" },
    exportedAt: "2026-01-01T00:00:00.000Z",
    project: {
      id: `proj-${sessionId}`,
      name: "Export Project",
      worktree: "/tmp/example",
      iconColor: null,
      createdAt,
      updatedAt,
    },
    session: {
      id: sessionId,
      projectId: `proj-${sessionId}`,
      parentId: null,
      title: options.title ?? "Exported Chat",
      summary: null,
      directory: "/tmp/example",
      vendor,
      createdAt,
      updatedAt,
      ...(options.logicalId ? { logicalId: options.logicalId } : {}),
    },
    messages: [
      {
        id: "msg-1",
        sessionId,
        parentId: null,
        ordinal: 0,
        createdAt,
        updatedAt: createdAt,
        role: "user",
        kind: "message",
        parts: [
          {
            id: "part-1",
            type: "text",
            text: options.text ?? "Hello ingest document needle",
          },
        ],
      },
    ],
    events: [],
    subagents: [],
    attachments: [],
    vendorMeta: {},
    branches: [],
  };
}

function ndjsonLines(lines: unknown[]): string {
  return lines.map((line) => (typeof line === "string" ? line : JSON.stringify(line))).join("\n");
}

function canonicalSession(id: string, vendor = "nd-vendor") {
  return {
    type: "session",
    id,
    projectId: "proj-1",
    parentId: null,
    title: `Session ${id}`,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:01:00.000Z",
    vendor,
    logicalId: `${vendor}:${id}`,
  };
}

function canonicalMessage(sessionId: string, id: string, ordinal: number, text: string) {
  return {
    type: "message",
    id,
    sessionId,
    parentId: null,
    ordinal,
    role: ordinal === 0 ? "user" : "assistant",
    kind: "message",
    createdAt: "2026-01-01T00:00:01.000Z",
    updatedAt: "2026-01-01T00:00:01.000Z",
    parts: [{ type: "text", id: `${id}-part`, text }],
  };
}

describe("local ingest API", () => {
  test("imports a single ExportDocument as application/json and makes it searchable", async () => {
    const { library, handler } = setup();
    try {
      const response = await post(handler, JSON.stringify(exportDocument()), {
        contentType: "application/json",
      });
      expect(response.status).toBe(200);
      const body = (await response.json()) as Record<string, unknown>;
      expect(body.ok).toBe(true);
      expect(body.imported).toBe(1);
      expect(body.skipped).toBe(0);
      expect(body.failed).toBe(0);
      expect(body.packId).toBeTruthy();
      expect(body.sessionIds).toHaveLength(1);
      expect(body.logicalIds).toEqual(["example-vendor:sess-1"]);
      const sessions = await library.listSessions();
      expect(sessions).toHaveLength(1);
      expect(sessions[0].title).toBe("Exported Chat");
      const transcript = await library.getTranscript(sessions[0].id);
      expect(transcript).toHaveLength(1);
      expect(transcript[0].parts[0]).toMatchObject({
        type: "text",
        text: "Hello ingest document needle",
      });
      const search = await library.searchLibrary({ q: "needle" });
      expect(search.hits.length).toBeGreaterThan(0);
    } finally {
      library.close();
    }
  });

  test("imports multiple sessions from NDJSON with project and message lines", async () => {
    const { library, handler } = setup();
    try {
      const body = ndjsonLines([
        { type: "manifest", schemaVersion: 1, vendor: "nd-vendor" },
        {
          type: "project",
          id: "proj-1",
          name: "ND Project",
          worktree: "/tmp/nd",
          createdAt: "2026-01-01T00:00:00.000Z",
          updatedAt: "2026-01-01T00:00:00.000Z",
          logicalId: "nd-vendor:proj-1",
        },
        canonicalSession("s1"),
        canonicalMessage("s1", "s1-m1", 0, "first session needle"),
        canonicalMessage("s1", "s1-m2", 1, "first session reply"),
        canonicalSession("s2"),
        canonicalMessage("s2", "s2-m1", 0, "second session needle"),
      ]);
      const response = await post(handler, body, { contentType: "application/x-ndjson" });
      expect(response.status).toBe(200);
      const result = (await response.json()) as Record<string, unknown>;
      expect(result.ok).toBe(true);
      expect(result.imported).toBe(2);
      expect(result.failed).toBe(0);
      expect(result.errors).toEqual([]);
      expect(result.sessionIds).toHaveLength(2);
      expect(result.logicalIds).toEqual(["nd-vendor:s1", "nd-vendor:s2"]);
      expect(await library.listSessions()).toHaveLength(2);
      expect(await library.listProjects()).toHaveLength(1);
      const sessions = await library.listSessions();
      const s1 = sessions.find((session) => session.logicalId === "nd-vendor:s1")!;
      expect(await library.getTranscript(s1.id)).toHaveLength(2);
      const hits = await library.searchLibrary({ q: "needle" });
      expect(hits.hits.length).toBe(2);
    } finally {
      library.close();
    }
  });

  test("returns per-line errors with partial success for invalid lines", async () => {
    const { library, handler } = setup();
    try {
      const body = ndjsonLines([
        canonicalSession("ok-session"),
        canonicalMessage("ok-session", "ok-m1", 0, "valid message"),
        '{"type":"session", "id": "broken"',
        { type: "session", id: "missing-vendor", projectId: null, parentId: null },
        canonicalMessage("missing-session", "orphan-m1", 0, "orphan"),
      ]);
      const response = await post(handler, body, { contentType: "text/plain" });
      expect(response.status).toBe(200);
      const result = (await response.json()) as {
        ok: boolean;
        partial: boolean;
        imported: number;
        failed: number;
        errors: Array<{ line: number; message: string; code?: string }>;
      };
      expect(result.ok).toBe(false);
      expect(result.partial).toBe(true);
      expect(result.imported).toBe(1);
      expect(result.failed).toBe(3);
      expect(result.errors.map((error) => error.line)).toEqual([3, 4, 5]);
      expect(result.errors[0].code).toBe("malformed_json_line");
      expect(result.errors[1].message).toContain("vendor");
      expect(result.errors[2].code).toBe("unknown_session");
      expect(await library.listSessions()).toHaveLength(1);
    } finally {
      library.close();
    }
  });

  test("rerunning the same push deduplicates by logical id and content hash", async () => {
    const { library, handler } = setup();
    try {
      const body = ndjsonLines([
        canonicalSession("dup-session"),
        canonicalMessage("dup-session", "dup-m1", 0, "duplicate check"),
      ]);
      const first = (await (
        await post(handler, body, { contentType: "application/x-ndjson" })
      ).json()) as Record<string, unknown>;
      expect(first.imported).toBe(1);
      expect(first.skipped).toBe(0);
      expect(first.packId).toBeTruthy();

      const secondResponse = await post(handler, body, { contentType: "application/x-ndjson" });
      expect(secondResponse.status).toBe(200);
      const second = (await secondResponse.json()) as Record<string, unknown>;
      expect(second.ok).toBe(true);
      expect(second.imported).toBe(0);
      expect(second.skipped).toBe(1);
      expect(await library.listSessions()).toHaveLength(1);
    } finally {
      library.close();
    }
  });

  test("batch id replays cached result atomically and rejects conflicting body", async () => {
    const { library, handler } = setup();
    try {
      const batchId = `test-${randomUUID()}`;
      const body = ndjsonLines([
        canonicalSession("batch-session"),
        canonicalMessage("batch-session", "batch-m1", 0, "batch replay"),
      ]);
      const firstResponse = await post(handler, body, {
        contentType: "application/x-ndjson",
        batchId,
      });
      expect(firstResponse.status).toBe(200);
      const first = (await firstResponse.json()) as Record<string, unknown>;
      expect(first.imported).toBe(1);
      expect(first.batchId).toBe(batchId);

      const replayResponse = await post(handler, body, {
        contentType: "application/x-ndjson",
        batchId,
      });
      expect(replayResponse.status).toBe(200);
      expect(replayResponse.headers.get("x-ingest-batch-replayed")).toBe("true");
      const replay = (await replayResponse.json()) as Record<string, unknown>;
      expect(replay.replayed).toBe(true);
      expect(replay.imported).toBe(first.imported);
      expect(replay.skipped).toBe(first.skipped);
      expect(replay.packId).toBe(first.packId);
      expect(await library.listSessions()).toHaveLength(1);

      const conflictBody = ndjsonLines([canonicalSession("batch-session-other")]);
      const conflictResponse = await post(handler, conflictBody, {
        contentType: "application/x-ndjson",
        batchId,
      });
      expect(conflictResponse.status).toBe(409);
      const conflict = (await conflictResponse.json()) as Record<string, unknown>;
      expect(conflict.code).toBe("batch_conflict");
      expect(await library.listSessions()).toHaveLength(1);
    } finally {
      library.close();
    }
  });

  test("malformed JSON document returns 400 and empty body returns 400", async () => {
    const { library, handler } = setup();
    try {
      const badJson = await post(handler, '{"schemaVersion":1, "session":', {
        contentType: "application/json",
      });
      expect(badJson.status).toBe(400);
      const badBody = (await badJson.json()) as Record<string, unknown>;
      expect(badBody.ok).toBe(false);
      expect(badBody.code).toBe("malformed_json");

      const empty = await post(handler, "", { contentType: "application/x-ndjson" });
      expect(empty.status).toBe(400);

      const noRecord = await post(handler, JSON.stringify({ foo: "bar" }), {
        contentType: "application/json",
      });
      expect(noRecord.status).toBe(400);
      expect(await library.listSessions()).toHaveLength(0);
    } finally {
      library.close();
    }
  });

  test("enforces size limits with 413 errors", async () => {
    const { library, handler } = setup();
    try {
      const declared = await post(handler, "{}", {
        contentType: "application/json",
        headers: { "Content-Length": String(INGEST_LIMITS.maxBytes + 1) },
      });
      expect(declared.status).toBe(413);
      expect(((await declared.json()) as Record<string, unknown>).code).toBe("payload_too_large");

      const oversized = await post(handler, "x".repeat(INGEST_LIMITS.maxBytes + 32), {
        contentType: "text/plain",
      });
      expect(oversized.status).toBe(413);
      expect(((await oversized.json()) as Record<string, unknown>).code).toBe("payload_too_large");

      const longLine = await post(handler, "x".repeat(INGEST_LIMITS.maxLineBytes + 8), {
        contentType: "application/x-ndjson",
      });
      expect(longLine.status).toBe(413);
      expect(((await longLine.json()) as Record<string, unknown>).code).toBe("line_too_large");
      expect(await library.listSessions()).toHaveLength(0);
    } finally {
      library.close();
    }
  });

  test("connection drop mid-body commits nothing and reports incomplete body", async () => {
    const { library, handler } = setup();
    try {
      const encoder = new TextEncoder();
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(
            encoder.encode(`${JSON.stringify(canonicalSession("partial-session"))}\n`),
          );
          controller.error(new Error("simulated connection drop"));
        },
      });
      const response = await post(handler, stream, { contentType: "application/x-ndjson" });
      expect(response.status).toBe(400);
      const body = (await response.json()) as Record<string, unknown>;
      expect(body.code).toBe("incomplete_body");
      expect(await library.listSessions()).toHaveLength(0);
    } finally {
      library.close();
    }
  });

  test("GET /api/library/ingest/schema returns the ingest JSON Schema", async () => {
    const { library, handler } = setup();
    try {
      const response = await handler(
        new Request("http://localhost:3456/api/library/ingest/schema", { method: "GET" }),
      );
      expect(response.status).toBe(200);
      const schema = (await response.json()) as Record<string, unknown>;
      expect(schema.$schema).toBe("https://json-schema.org/draft/2020-12/schema");
      expect(schema.title).toContain("Ingest");
      const defs = schema.$defs as Record<string, unknown>;
      expect(defs.canonicalSession).toBeTruthy();
      expect(defs.canonicalMessage).toBeTruthy();
      expect(defs.exportDocument).toBeTruthy();
      expect(defs.ingestRecord).toBeTruthy();
    } finally {
      library.close();
    }
  });
});
