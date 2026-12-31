/**
 * routes-extensions-ingest.ts
 *
 * What is in this file:
 * - `handleIngestRoutes`, the versioned local ingest route group:
 *   - POST /api/library/ingest accepts NDJSON (application/x-ndjson or
 *     text/plain) or a single JSON document (application/json), validates
 *     records strictly, imports valid sessions through the existing library
 *     import path, deduplicates by logical id and content hash, and returns
 *     per-line errors with partial success.
 *   - GET /api/library/ingest/schema returns docs/ingest.schema.json.
 * - Request size/record limits, batch id replay cache, and atomic body
 *   reading (nothing is committed if the connection drops mid-body).
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

import { StoreError } from "./core/registry";
import { json } from "./core/util";
import type { ExtensionContext } from "./routes-extensions-shared";
import {
  INGEST_LIMITS,
  IngestRequestError,
  importIngestBundles,
  parseIngestPayload,
  type IngestError,
  type IngestResponse,
  type ParsedIngest,
} from "./library/ingest";

type CachedBatch = {
  bodyHash: string;
  response: IngestResponse;
};

const batchCache = new Map<string, CachedBatch>();
let schemaCache: string | null = null;

function rememberBatch(batchId: string, bodyHash: string, response: IngestResponse): void {
  if (!batchId) return;
  batchCache.set(batchId, { bodyHash, response });
  while (batchCache.size > INGEST_LIMITS.maxBatchCacheEntries) {
    const oldest = batchCache.keys().next().value as string | undefined;
    if (!oldest) break;
    batchCache.delete(oldest);
  }
}

function validateBatchId(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) throw new IngestRequestError(400, "Batch id cannot be empty", "invalid_batch_id");
  if (trimmed.length > 200 || !/^[A-Za-z0-9._:-]+$/.test(trimmed)) {
    throw new IngestRequestError(
      400,
      "Batch id must be 1 to 200 characters using letters, digits, dot, underscore, colon, or hyphen",
      "invalid_batch_id",
    );
  }
  return trimmed;
}

async function readLimitedBody(req: Request): Promise<Uint8Array> {
  const declared = req.headers.get("content-length");
  if (declared) {
    const size = Number(declared);
    if (Number.isFinite(size) && size > INGEST_LIMITS.maxBytes) {
      throw new IngestRequestError(
        413,
        `Ingest request exceeds the maximum size of ${INGEST_LIMITS.maxBytes} bytes`,
        "payload_too_large",
      );
    }
  }
  if (!req.body) return new Uint8Array(0);
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > INGEST_LIMITS.maxBytes) {
        void reader.cancel().catch(() => {});
        throw new IngestRequestError(
          413,
          `Ingest request exceeds the maximum size of ${INGEST_LIMITS.maxBytes} bytes`,
          "payload_too_large",
        );
      }
      chunks.push(value);
    }
  } catch (error) {
    if (error instanceof IngestRequestError) throw error;
    throw new IngestRequestError(
      400,
      "Ingest request body was not fully received; nothing was imported. Retry this batch.",
      "incomplete_body",
    );
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

function loadSchema(): string {
  if (schemaCache) return schemaCache;
  const schemaUrl = new URL("../../../docs/ingest.schema.json", import.meta.url);
  schemaCache = readFileSync(schemaUrl, "utf8");
  return schemaCache;
}

function errorResponse(error: IngestRequestError): Response {
  return json({ ok: false, error: error.message, code: error.code }, error.status);
}

export async function handleIngestRoutes(
  req: Request,
  url: URL,
  pathname: string,
  ctx: ExtensionContext,
): Promise<Response | null> {
  if (pathname === "/api/library/ingest/schema" && req.method === "GET") {
    try {
      return json(JSON.parse(loadSchema()) as unknown);
    } catch (error) {
      return json(
        {
          ok: false,
          error: `Ingest schema is unavailable: ${error instanceof Error ? error.message : String(error)}`,
        },
        500,
      );
    }
  }
  if (pathname !== "/api/library/ingest") return null;
  if (req.method !== "POST") {
    return json(
      { ok: false, error: "Use POST /api/library/ingest to push records", code: "method_not_allowed" },
      405,
    );
  }
  const library = ctx.library;
  if (!library || !library.importDecodedPack) {
    return json(
      { ok: false, error: "Library is not available for ingest", code: "library_unavailable" },
      403,
    );
  }
  try {
    const lengthHeader = req.headers.get("content-length");
    if (lengthHeader) {
      const size = Number(lengthHeader);
      if (Number.isFinite(size) && size > INGEST_LIMITS.maxBytes) {
        throw new IngestRequestError(
          413,
          `Ingest request exceeds the maximum size of ${INGEST_LIMITS.maxBytes} bytes`,
          "payload_too_large",
        );
      }
    }
    const headerBatchId = req.headers.get("x-ingest-batch-id");
    const queryBatchId = url.searchParams.get("batchId");
    const initialBatchId = headerBatchId
      ? validateBatchId(headerBatchId)
      : queryBatchId
        ? validateBatchId(queryBatchId)
        : undefined;

    const bytes = await readLimitedBody(req);
    if (!bytes.byteLength) {
      throw new IngestRequestError(400, "Empty ingest body", "empty_body");
    }
    const bodyHash = createHash("sha256").update(bytes).digest("hex");
    let text: string;
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      throw new IngestRequestError(400, "Ingest body is not valid UTF-8", "invalid_utf8");
    }
    const contentType = req.headers.get("content-type") ?? "";
    let parsed: ParsedIngest;
    try {
      parsed = parseIngestPayload(text, contentType, initialBatchId);
    } catch (error) {
      if (error instanceof IngestRequestError) throw error;
      if (error instanceof StoreError) throw error;
      throw new IngestRequestError(
        400,
        `Invalid ingest payload: ${error instanceof Error ? error.message : String(error)}`,
        "invalid_payload",
      );
    }

    const batchId = initialBatchId ?? (parsed.batchId ? validateBatchId(parsed.batchId) : undefined);
    if (batchId) {
      const cached = batchCache.get(batchId);
      if (cached) {
        if (cached.bodyHash === bodyHash) {
          return new Response(JSON.stringify({ ...cached.response, batchId, replayed: true }), {
            status: 200,
            headers: {
              "Content-Type": "application/json; charset=utf-8",
              "Cache-Control": "no-store",
              "X-Ingest-Batch-Id": batchId,
              "X-Ingest-Batch-Replayed": "true",
            },
          });
        }
        return json(
          {
            ok: false,
            error: "Batch id was already used with a different payload",
            code: "batch_conflict",
            batchId,
          },
          409,
        );
      }
    }

    const imported = await importIngestBundles(library, parsed, {
      ...(batchId ? { batchId } : {}),
      ...(parsed.manifestVendor ? { source: parsed.manifestVendor } : {}),
      filename: `ingest-${batchId ?? new Date().toISOString().replace(/[^0-9A-Za-z._-]+/g, "")}.ndjson`,
    });

    const errors: IngestError[] = [...parsed.errors];
    const failed = errors.length;
    const response: IngestResponse = {
      ok: failed === 0,
      partial: failed > 0 && (imported.imported > 0 || imported.skipped > 0),
      ...(batchId ? { batchId } : {}),
      imported: imported.imported,
      skipped: imported.skipped,
      failed,
      errors,
      sessions: imported.sessions,
      sessionIds: imported.sessions
        .filter((session) => session.status === "imported" && session.id)
        .map((session) => session.id as string),
      logicalIds: imported.sessions.map((session) => session.logicalId),
      packId: imported.packId,
    };
    if (batchId) rememberBatch(batchId, bodyHash, response);
    const headers: Record<string, string> = {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    };
    if (batchId) headers["X-Ingest-Batch-Id"] = batchId;
    return new Response(JSON.stringify(response), { status: 200, headers });
  } catch (error) {
    if (error instanceof IngestRequestError) return errorResponse(error);
    if (error instanceof StoreError) {
      return json({ ok: false, error: error.message, code: "store_error" }, error.status);
    }
    console.error("Ingest route error:", error);
    return json(
      {
        ok: false,
        error: error instanceof Error ? error.message : "Internal ingest error",
        code: "internal_error",
      },
      500,
    );
  }
}
