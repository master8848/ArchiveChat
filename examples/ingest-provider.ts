/**
 * examples/ingest-provider.ts
 *
 * Runnable Bun reference script for pushing sessions from an external provider
 * into ArchiveChat through the local ingest API.
 *
 * What it does:
 * 1. Opens an HTTP/2 streaming GET to a provider endpoint using node:http2.
 * 2. Parses streamed newline-delimited provider records and converts sample
 *    provider records into canonical ArchiveChat ingest records (manifest,
 *    project, session, message).
 * 3. Buffers records into size/count bounded batches with stable batch ids.
 * 4. Pushes each batch to POST /api/library/ingest with X-Ingest-Batch-Id,
 *    retries 429/5xx and network failures with exponential backoff, and
 *    reconnects the provider stream on resets.
 * 5. Resumes from the last acknowledged batch stored in a small local state
 *    file, skipping batches that were already acknowledged.
 *
 * Configure with environment variables (defaults show the expected shape):
 *   PROVIDER_URL=https://provider.example/v1/stream
 *   PROVIDER_AUTHORIZATION="Bearer <provider-token>"
 *   ARCHIVECHAT_URL=http://localhost:3456
 *   ARCHIVECHAT_TOKEN=<optional future bearer token>
 *   INGEST_STATE_FILE=.ingest-provider-state.json
 *   BATCH_RECORDS=100
 *   BATCH_BYTES=1572864
 *   MAX_PROVIDER_ATTEMPTS=5
 *   MAX_PUSH_ATTEMPTS=7
 *
 * Run with:
 *   bun examples/ingest-provider.ts
 */
import { connect, type ClientHttp2Session, type IncomingHttpHeaders } from "node:http2";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

export type IngestRecord = Record<string, unknown>;

/** Sample provider stream records. Replace with your provider payload shape. */
export type ProviderStreamRecord =
  | {
      kind: "project";
      id: string;
      name: string;
      worktree: string;
      createdAt?: string | null;
      updatedAt?: string | null;
    }
  | {
      kind: "session";
      id: string;
      projectId?: string | null;
      parentId?: string | null;
      title?: string | null;
      createdAt?: string | null;
      updatedAt?: string | null;
    }
  | {
      kind: "message";
      sessionId: string;
      id: string;
      ordinal: number;
      role: "user" | "assistant" | "system" | "tool";
      text?: string | null;
      createdAt?: string | null;
      updatedAt?: string | null;
    };

export type ProviderConfig = {
  url: string;
  authorization?: string;
  vendor: string;
};

export type PushConfig = {
  baseUrl: string;
  token?: string;
  batchRecords: number;
  batchBytes: number;
  maxPushAttempts: number;
};

type ResumeState = {
  providerUrl: string;
  lastAckedBatch: number;
};

function readResumeState(filePath: string, providerUrl: string): ResumeState {
  if (existsSync(filePath)) {
    try {
      const parsed = JSON.parse(readFileSync(filePath, "utf8")) as Partial<ResumeState>;
      if (parsed.providerUrl === providerUrl && typeof parsed.lastAckedBatch === "number") {
        return { providerUrl, lastAckedBatch: parsed.lastAckedBatch };
      }
    } catch {
      // Ignore malformed state and start from the beginning.
    }
  }
  return { providerUrl, lastAckedBatch: -1 };
}

function writeResumeState(filePath: string, state: ResumeState): void {
  writeFileSync(filePath, `${JSON.stringify(state, null, 2)}\n`);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function backoffDelay(attempt: number): number {
  const base = Math.min(30_000, 500 * 2 ** attempt);
  return base + Math.floor(Math.random() * 250);
}

export function convertProviderRecord(
  record: ProviderStreamRecord,
  vendor: string,
): IngestRecord[] {
  if (record.kind === "project") {
    return [
      {
        type: "project",
        id: record.id,
        name: record.name,
        worktree: record.worktree,
        createdAt: record.createdAt ?? null,
        updatedAt: record.updatedAt ?? null,
        logicalId: `${vendor}:project:${record.id}`,
      },
    ];
  }
  if (record.kind === "session") {
    return [
      {
        type: "session",
        id: record.id,
        projectId: record.projectId ?? null,
        parentId: record.parentId ?? null,
        title: record.title ?? null,
        createdAt: record.createdAt ?? null,
        updatedAt: record.updatedAt ?? null,
        vendor,
        logicalId: `${vendor}:session:${record.id}`,
      },
    ];
  }
  return [
    {
      type: "message",
      id: record.id,
      sessionId: record.sessionId,
      parentId: null,
      ordinal: record.ordinal,
      role: record.role,
      kind: "message",
      createdAt: record.createdAt ?? null,
      updatedAt: record.updatedAt ?? null,
      parts: [
        {
          type: "text",
          id: `${record.id}:text`,
          text: record.text ?? "",
        },
      ],
    },
  ];
}

async function streamProviderRecords(
  config: ProviderConfig,
  onRecord: (record: ProviderStreamRecord, index: number) => Promise<void>,
): Promise<void> {
  const endpoint = new URL(config.url);
  const client: ClientHttp2Session = connect(endpoint.origin);
  const headers: Record<string, string> = {
    ":method": "GET",
    ":path": `${endpoint.pathname}${endpoint.search}`,
    accept: "application/x-ndjson",
  };
  if (config.authorization) headers.authorization = config.authorization;

  let index = 0;
  let buffer = "";
  await new Promise<void>((resolve, reject) => {
    let settled = false;
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      if (error) reject(error);
      else resolve();
    };
    const request = client.request(headers);
    request.setEncoding("utf8");
    request.on("response", (responseHeaders: IncomingHttpHeaders) => {
      const status = Number(responseHeaders[":status"] ?? 0);
      if (status === 429 || status >= 500) {
        request.close();
        finish(new Error(`Provider HTTP ${status}`));
        return;
      }
      if (status < 200 || status >= 300) {
        request.close();
        finish(new Error(`Provider request failed with HTTP ${status}`));
      }
    });
    request.on("data", (chunk: string) => {
      buffer += chunk;
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        let parsed: ProviderStreamRecord;
        try {
          parsed = JSON.parse(trimmed) as ProviderStreamRecord;
        } catch (error) {
          finish(
            new Error(
              `Provider stream returned invalid JSON: ${error instanceof Error ? error.message : String(error)}`,
            ),
          );
          request.close();
          return;
        }
        const currentIndex = index;
        index += 1;
        onRecord(parsed, currentIndex).catch((error) => {
          request.close();
          finish(error instanceof Error ? error : new Error(String(error)));
        });
      }
    });
    request.on("end", () => {
      if (buffer.trim()) {
        try {
          const parsed = JSON.parse(buffer.trim()) as ProviderStreamRecord;
          const currentIndex = index;
          index += 1;
          onRecord(parsed, currentIndex)
            .then(() => finish())
            .catch((error) => finish(error instanceof Error ? error : new Error(String(error))));
        } catch (error) {
          finish(
            new Error(
              `Provider stream ended with invalid JSON: ${error instanceof Error ? error.message : String(error)}`,
            ),
          );
        }
      } else {
        finish();
      }
    });
    request.on("error", (error) => finish(error));
    request.on("aborted", () => finish(new Error("Provider stream aborted")));
    client.on("error", (error) => finish(error));
    request.end();
  }).finally(() => {
    client.close();
  });
}

async function pushBatch(
  config: PushConfig,
  batchId: string,
  lines: string[],
): Promise<Record<string, unknown>> {
  const body = lines.join("\n");
  const url = `${config.baseUrl.replace(/\/+$/, "")}/api/library/ingest`;
  let lastError: Error | null = null;
  for (let attempt = 0; attempt < config.maxPushAttempts; attempt += 1) {
    try {
      const headers: Record<string, string> = {
        "Content-Type": "application/x-ndjson",
        "X-Ingest-Batch-Id": batchId,
      };
      if (config.token) headers.Authorization = `Bearer ${config.token}`;
      const response = await fetch(url, { method: "POST", headers, body });
      if (response.status === 429 || response.status >= 500) {
        lastError = new Error(`Ingest HTTP ${response.status}`);
        await sleep(backoffDelay(attempt));
        continue;
      }
      const payload = (await response.json()) as Record<string, unknown>;
      if (!response.ok) {
        throw new Error(
          `Ingest rejected batch ${batchId} with HTTP ${response.status}: ${String(payload.error ?? "unknown error")}`,
        );
      }
      return payload;
    } catch (error) {
      if (error instanceof Error && error.message.startsWith("Ingest rejected batch")) {
        throw error;
      }
      lastError = error instanceof Error ? error : new Error(String(error));
      await sleep(backoffDelay(attempt));
    }
  }
  throw lastError ?? new Error(`Failed to push batch ${batchId}`);
}

export async function runIngestProvider(options: {
  provider: ProviderConfig;
  push: PushConfig;
  stateFile: string;
  maxProviderAttempts: number;
  log?: (message: string) => void;
}): Promise<{ pushed: number; lastAckedBatch: number }> {
  const log = options.log ?? ((message: string) => console.log(message));
  const state = readResumeState(options.stateFile, options.provider.url);
  log(
    state.lastAckedBatch >= 0
      ? `Resuming from last acknowledged batch ${state.lastAckedBatch}`
      : "Starting a fresh ingest run",
  );

  let batchIndex = 0;
  let currentLines: string[] = [];
  let currentBytes = 0;
  let lastAckedBatch = state.lastAckedBatch;
  let pushed = 0;

  const flush = async (): Promise<void> => {
    if (!currentLines.length) return;
    const thisBatch = batchIndex;
    batchIndex += 1;
    if (thisBatch <= state.lastAckedBatch) {
      currentLines = [];
      currentBytes = 0;
      return;
    }
    const batchId = `${options.provider.vendor}-${thisBatch}`;
    const lines = [
      JSON.stringify({
        type: "manifest",
        schemaVersion: 1,
        vendor: options.provider.vendor,
        batchId,
      }),
      ...currentLines,
    ];
    currentLines = [];
    currentBytes = 0;
    const result = await pushBatch(options.push, batchId, lines);
    lastAckedBatch = thisBatch;
    pushed += 1;
    writeResumeState(options.stateFile, {
      providerUrl: options.provider.url,
      lastAckedBatch,
    });
    log(
      `Batch ${batchId} acknowledged: imported=${String(result.imported ?? 0)} skipped=${String(result.skipped ?? 0)} failed=${String(result.failed ?? 0)}`,
    );
    if (Array.isArray(result.errors) && result.errors.length) {
      log(`Batch ${batchId} reported line errors: ${JSON.stringify(result.errors)}`);
    }
  };

  const addLine = async (line: IngestRecord): Promise<void> => {
    const encoded = JSON.stringify(line);
    const size = Buffer.byteLength(encoded, "utf8");
    if (
      currentLines.length >= options.push.batchRecords ||
      (currentLines.length > 0 && currentBytes + size > options.push.batchBytes)
    ) {
      await flush();
    }
    currentLines.push(encoded);
    currentBytes += size;
  };

  let providerAttempt = 0;
  for (;;) {
    try {
      await streamProviderRecords(options.provider, async (record) => {
        for (const converted of convertProviderRecord(record, options.provider.vendor)) {
          await addLine(converted);
        }
      });
      await flush();
      break;
    } catch (error) {
      providerAttempt += 1;
      if (providerAttempt >= options.maxProviderAttempts) {
        await flush();
        throw error;
      }
      log(
        `Provider stream failed (${error instanceof Error ? error.message : String(error)}). Reconnecting attempt ${providerAttempt}/${options.maxProviderAttempts}`,
      );
      await sleep(backoffDelay(providerAttempt));
    }
  }
  return { pushed, lastAckedBatch };
}

async function main(): Promise<void> {
  const providerUrl = process.env.PROVIDER_URL ?? "https://provider.example/v1/stream";
  const vendor = process.env.PROVIDER_VENDOR ?? "example-provider";
  const baseUrl = process.env.ARCHIVECHAT_URL ?? "http://localhost:3456";
  const stateFile = process.env.INGEST_STATE_FILE ?? ".ingest-provider-state.json";
  const result = await runIngestProvider({
    provider: {
      url: providerUrl,
      vendor,
      ...(process.env.PROVIDER_AUTHORIZATION
        ? { authorization: process.env.PROVIDER_AUTHORIZATION }
        : {}),
    },
    push: {
      baseUrl,
      ...(process.env.ARCHIVECHAT_TOKEN ? { token: process.env.ARCHIVECHAT_TOKEN } : {}),
      batchRecords: Number(process.env.BATCH_RECORDS ?? 100),
      batchBytes: Number(process.env.BATCH_BYTES ?? 1_572_864),
      maxPushAttempts: Number(process.env.MAX_PUSH_ATTEMPTS ?? 7),
    },
    stateFile,
    maxProviderAttempts: Number(process.env.MAX_PROVIDER_ATTEMPTS ?? 5),
  });
  console.log(`Done. Pushed ${result.pushed} batches, last acked batch ${result.lastAckedBatch}.`);
}

if (import.meta.main) {
  await main();
}
