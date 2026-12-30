import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  createReadStream,
  mkdirSync,
  mkdtempSync,
} from "node:fs";
import { open, rm, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";

import { ZipReader, type Entry } from "@zip.js/zip.js";
import { extract, type Header } from "tar-stream";
import { XzReadableStream } from "xz-decompress";

import type { ArchiveLimits } from "../core/ports";
import { StoreError } from "../core/registry";
import type {
  ArchivePackEntry,
  MbsksaccContainer,
  MbsksaccManifest,
} from "../core/types";
import {
  detectContainerByMagic,
  resolveArchiveLimits,
  validateEntryPath,
  validateManifest,
} from "./manifest";
import { assertAllowedTarType, findXzBinary } from "./tar-xz-codec";
import {
  assertSafeZipEntry,
  FileZipReader,
} from "./zip-codec";

export const MANIFEST_ENTRY_PATH = "manifest.json";
export const MAX_MANIFEST_BYTES = 4 * 1024 * 1024;

const utf8Strict = new TextDecoder("utf-8", { fatal: true });

export type StreamingArchiveContainer = Extract<MbsksaccContainer, "zip" | "tar.xz">;

export type StreamingArchiveOptions = {
  limits?: ArchiveLimits;
  spoolDir?: string;
  signal?: AbortSignal;
};

export type StreamingArchiveEntry = {
  path: string;
  size?: number;
  stream: AsyncIterable<Uint8Array>;
};

export interface StreamingArchive {
  readonly path: string;
  readonly container: StreamingArchiveContainer;
  listEntries(): Promise<string[]>;
  readManifest(): Promise<MbsksaccManifest>;
  openEntry(path: string): Promise<AsyncIterable<Uint8Array>>;
  iterate(): AsyncIterable<StreamingArchiveEntry>;
  close(): Promise<void>;
}

type ByteTracker = { totalBytes: number };

function concatChunks(chunks: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const chunk of chunks) total += chunk.byteLength;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

function asBytes(chunk: unknown): Uint8Array {
  if (chunk instanceof Uint8Array) return chunk;
  if (typeof chunk === "string") return new TextEncoder().encode(chunk);
  return new Uint8Array(chunk as ArrayBuffer);
}

async function* singleChunk(bytes: Uint8Array): AsyncGenerator<Uint8Array> {
  if (bytes.byteLength > 0) yield bytes;
}

async function* fileChunks(filePath: string): AsyncGenerator<Uint8Array> {
  const stream = createReadStream(filePath, { highWaterMark: 64 * 1024 });
  try {
    for await (const chunk of stream) {
      const bytes = asBytes(chunk);
      if (bytes.byteLength > 0) yield bytes;
    }
  } finally {
    stream.destroy();
  }
}

class ChunkQueue implements AsyncIterable<Uint8Array> {
  private chunks: Uint8Array[] = [];
  private closed = false;
  private failure: unknown = null;
  private nextWaiters: Array<{
    resolve: (result: IteratorResult<Uint8Array>) => void;
    reject: (error: unknown) => void;
  }> = [];
  private drainWaiters: Array<() => void> = [];

  constructor(private readonly capacity = 1) {}

  async push(chunk: Uint8Array): Promise<void> {
    if (this.failure) throw this.failure;
    if (this.closed) throw new StoreError("Archive entry stream is closed", 400);
    const waiter = this.nextWaiters.shift();
    if (waiter) {
      waiter.resolve({ value: chunk, done: false });
      return;
    }
    this.chunks.push(chunk);
    if (this.chunks.length >= this.capacity) {
      await new Promise<void>((resolve) => this.drainWaiters.push(resolve));
      if (this.failure) throw this.failure;
      if (this.closed) throw new StoreError("Archive entry stream is closed", 400);
    }
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.flushWaiters();
  }

  fail(error: unknown): void {
    if (this.failure || this.closed) return;
    this.failure = error;
    this.flushWaiters();
  }

  private flushWaiters(): void {
    while (this.drainWaiters.length > 0) {
      const drain = this.drainWaiters.shift()!;
      drain();
    }
    while (this.nextWaiters.length > 0) {
      const waiter = this.nextWaiters.shift()!;
      if (this.failure) {
        waiter.reject(this.failure);
        continue;
      }
      if (this.chunks.length > 0) {
        waiter.resolve({ value: this.chunks.shift()!, done: false });
        continue;
      }
      waiter.resolve({ value: undefined, done: true });
    }
  }

  async next(): Promise<IteratorResult<Uint8Array>> {
    if (this.chunks.length > 0) {
      const value = this.chunks.shift()!;
      const drain = this.drainWaiters.shift();
      if (drain) drain();
      return { value, done: false };
    }
    if (this.failure) throw this.failure;
    if (this.closed) return { value: undefined, done: true };
    return new Promise((resolve, reject) => {
      this.nextWaiters.push({ resolve, reject });
    });
  }

  [Symbol.asyncIterator](): AsyncIterator<Uint8Array> {
    return this;
  }
}

function parseManifestBytes(bytes: Uint8Array): MbsksaccManifest {
  let raw: unknown;
  try {
    raw = JSON.parse(utf8Strict.decode(bytes));
  } catch {
    throw new StoreError("Archive manifest.json is not valid JSON", 400);
  }
  return validateManifest(raw);
}

async function collectEntryBytes(
  chunks: AsyncIterable<Uint8Array>,
  maxBytes: number,
  safePath: string,
): Promise<Uint8Array> {
  const collected: Uint8Array[] = [];
  let total = 0;
  for await (const chunk of chunks) {
    total += chunk.byteLength;
    if (total > maxBytes) {
      throw new StoreError(
        `Archive entry exceeds limit (${maxBytes}) while reading ${safePath}`,
        400,
      );
    }
    collected.push(chunk.slice());
  }
  return concatChunks(collected);
}

async function writeChunksToFile(
  chunks: AsyncIterable<Uint8Array>,
  filePath: string,
): Promise<number> {
  const handle = await open(filePath, "w");
  let total = 0;
  try {
    for await (const chunk of chunks) {
      total += chunk.byteLength;
      let offset = 0;
      while (offset < chunk.byteLength) {
        const { bytesWritten } = await handle.write(
          chunk,
          offset,
          chunk.byteLength - offset,
          null,
        );
        if (bytesWritten <= 0) {
          throw new StoreError("Failed to spool archive entry to disk", 500);
        }
        offset += bytesWritten;
      }
    }
  } finally {
    await handle.close().catch(() => undefined);
  }
  return total;
}

async function readZipEntryBytes(
  entry: Entry,
  safePath: string,
  limits: Required<ArchiveLimits>,
): Promise<Uint8Array> {
  if (entry.directory || !("getData" in entry)) return new Uint8Array(0);
  const maxBytes = Math.min(MAX_MANIFEST_BYTES, limits.maxEntryBytes);
  const collected: Uint8Array[] = [];
  let total = 0;
  const writable = new WritableStream<Uint8Array>({
    write(chunk) {
      total += chunk.byteLength;
      if (total > maxBytes) {
        throw new StoreError(
          `Archive entry exceeds maxEntryBytes (${maxBytes}): ${safePath}`,
          400,
        );
      }
      collected.push(chunk.slice());
    },
  });
  await entry.getData(writable);
  return concatChunks(collected);
}

async function* zipEntryChunks(
  entry: Entry,
  safePath: string,
  limits: Required<ArchiveLimits>,
  tracker: ByteTracker,
): AsyncGenerator<Uint8Array> {
  if (entry.directory || !("getData" in entry)) return;
  const queue = new ChunkQueue(1);
  let failure: unknown = null;
  let cancelled = false;
  let written = 0;

  const writable = new WritableStream<Uint8Array>({
    async write(chunk) {
      const copy = chunk.slice();
      written += copy.byteLength;
      if (written > limits.maxEntryBytes) {
        failure = new StoreError(
          `Archive entry exceeds maxEntryBytes (${limits.maxEntryBytes}): ${safePath}`,
          400,
        );
        throw failure;
      }
      tracker.totalBytes += copy.byteLength;
      if (tracker.totalBytes > limits.maxTotalBytes) {
        failure = new StoreError(
          `Archive exceeds maxTotalBytes limit (${limits.maxTotalBytes})`,
          400,
        );
        throw failure;
      }
      await queue.push(copy);
    },
    close() {
      queue.close();
    },
    abort(reason) {
      queue.fail(
        reason instanceof Error
          ? reason
          : new StoreError(String(reason ?? "Archive entry aborted"), 400),
      );
    },
  });

  const getPromise = entry.getData(writable).then(
    () => {
      queue.close();
    },
    (error) => {
      if (cancelled) {
        queue.fail(new StoreError("Archive entry stream cancelled", 400));
        return;
      }
      queue.fail(failure ?? error);
    },
  );

  let completed = false;
  try {
    while (true) {
      const next = await queue.next();
      if (next.done) break;
      yield next.value;
    }
    completed = true;
    await getPromise;
    if (failure) throw failure;
  } finally {
    if (!completed) {
      cancelled = true;
      queue.fail(new StoreError("Archive entry stream cancelled", 400));
      await getPromise.catch(() => undefined);
    }
  }
}

class ZipStreamingArchive implements StreamingArchive {
  readonly container = "zip" as const;
  readonly path: string;
  private readonly limits: Required<ArchiveLimits>;
  private readonly fileReader: FileZipReader;
  private readonly zipReader: ZipReader<unknown>;
  private readonly entries: Map<string, Entry>;
  private readonly order: string[];
  private manifest: MbsksaccManifest | null = null;
  private manifestBytes: Uint8Array | null = null;
  private closed = false;

  private constructor(
    path: string,
    limits: Required<ArchiveLimits>,
    fileReader: FileZipReader,
    zipReader: ZipReader<unknown>,
    entries: Map<string, Entry>,
    order: string[],
  ) {
    this.path = path;
    this.limits = limits;
    this.fileReader = fileReader;
    this.zipReader = zipReader;
    this.entries = entries;
    this.order = order;
  }

  static async open(path: string, limits: Required<ArchiveLimits>): Promise<ZipStreamingArchive> {
    const fileReader = new FileZipReader(path);
    await fileReader.init();
    const zipReader = new ZipReader(fileReader, { useWebWorkers: false });
    try {
      const rawEntries = await zipReader.getEntries();
      if (rawEntries.length > limits.maxEntries) {
        throw new StoreError(`Archive exceeds maxEntries limit (${limits.maxEntries})`, 400);
      }
      const entries = new Map<string, Entry>();
      const order: string[] = [];
      for (const entry of rawEntries) {
        const safePath = assertSafeZipEntry(entry, limits);
        if (safePath === null) continue;
        if (entries.has(safePath)) {
          throw new StoreError(`Duplicate entry in ZIP archive: ${safePath}`, 400);
        }
        entries.set(safePath, entry);
        order.push(safePath);
      }
      return new ZipStreamingArchive(path, limits, fileReader, zipReader, entries, order);
    } catch (error) {
      await zipReader.close().catch(() => undefined);
      await fileReader.close().catch(() => undefined);
      throw error;
    }
  }

  private assertOpen(): void {
    if (this.closed) throw new StoreError("Archive is closed", 400);
  }

  async listEntries(): Promise<string[]> {
    this.assertOpen();
    return Array.from(this.entries.keys()).sort();
  }

  async readManifest(): Promise<MbsksaccManifest> {
    this.assertOpen();
    if (this.manifest) return this.manifest;
    const entry = this.entries.get(MANIFEST_ENTRY_PATH);
    if (!entry) {
      throw new StoreError("Archive is missing required manifest.json", 400);
    }
    const bytes = await readZipEntryBytes(entry, MANIFEST_ENTRY_PATH, this.limits);
    const manifest = parseManifestBytes(bytes);
    this.manifestBytes = bytes;
    this.manifest = manifest;
    return manifest;
  }

  async openEntry(targetPath: string): Promise<AsyncIterable<Uint8Array>> {
    this.assertOpen();
    const safeTarget = validateEntryPath(targetPath);
    const entry = this.entries.get(safeTarget);
    if (!entry) {
      throw new StoreError(`Archive entry not found: ${safeTarget}`, 404);
    }
    const tracker: ByteTracker = { totalBytes: 0 };
    return zipEntryChunks(entry, safeTarget, this.limits, tracker);
  }

  async *iterate(): AsyncGenerator<StreamingArchiveEntry> {
    this.assertOpen();
    const manifest = await this.readManifest();
    const manifestBytes = this.manifestBytes!;
    const tracker: ByteTracker = { totalBytes: manifestBytes.byteLength };
    if (tracker.totalBytes > this.limits.maxTotalBytes) {
      throw new StoreError(
        `Archive exceeds maxTotalBytes limit (${this.limits.maxTotalBytes})`,
        400,
      );
    }
    const manifestStream = singleChunk(manifestBytes);
    yield { path: MANIFEST_ENTRY_PATH, size: manifestBytes.byteLength, stream: manifestStream };

    for (const path of this.order) {
      if (path === MANIFEST_ENTRY_PATH) continue;
      const entry = this.entries.get(path)!;
      const chunks = zipEntryChunks(entry, path, this.limits, tracker);
      try {
        yield {
          path,
          size: entry.uncompressedSize,
          stream: chunks,
        };
      } finally {
        if (!this.closed) {
          while (!(await chunks.next()).done) {
            // drain to enforce limits and close the entry stream
          }
        } else {
          await chunks.return(undefined).catch(() => undefined);
        }
      }
    }
    void manifest;
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    await this.zipReader.close().catch(() => undefined);
    await this.fileReader.close().catch(() => undefined);
  }
}

type TarSource = {
  chunks: AsyncIterable<Uint8Array>;
  close: () => Promise<void>;
};

function openBinaryXzSource(
  path: string,
  xzPath: string,
  signal?: AbortSignal,
): TarSource {
  const file = createReadStream(path);
  const child = spawn(xzPath, ["-d", "-c"], {
    stdio: ["pipe", "pipe", "pipe"],
  });
  let stderr = "";
  child.stderr.on("data", (data) => {
    if (stderr.length < 8192) stderr += String(data);
  });
  child.on("error", () => undefined);
  child.stdin.on("error", () => undefined);
  file.on("error", () => undefined);
  file.pipe(child.stdin);

  let exitCode: number | null = null;
  let resolveExit: (code: number) => void = () => undefined;
  const exitPromise = new Promise<number>((resolve) => {
    resolveExit = resolve;
  });
  child.on("close", (code) => {
    exitCode = code ?? -1;
    resolveExit(exitCode);
  });

  let closed = false;
  const close = async (): Promise<void> => {
    if (closed) return;
    closed = true;
    try {
      file.destroy();
    } catch {
      // ignore
    }
    try {
      child.stdin.destroy();
    } catch {
      // ignore
    }
    if (exitCode === null) {
      try {
        child.kill();
      } catch {
        // ignore
      }
    }
    try {
      child.stdout.destroy();
    } catch {
      // ignore
    }
    await Promise.race([
      exitPromise,
      new Promise<void>((resolve) => setTimeout(resolve, 1000)),
    ]);
  };

  const onAbort = () => {
    void close();
  };
  if (signal) {
    if (signal.aborted) void close();
    else signal.addEventListener("abort", onAbort, { once: true });
  }

  const chunks = (async function* (): AsyncGenerator<Uint8Array> {
    try {
      for await (const chunk of child.stdout) {
        if (signal?.aborted) return;
        const bytes = asBytes(chunk);
        if (bytes.byteLength > 0) yield bytes;
      }
      const code = await exitPromise;
      if (signal?.aborted) return;
      if (code !== 0) {
        throw new StoreError(
          `Invalid XZ archive (exit ${code}): ${stderr.trim()}`,
          400,
        );
      }
    } finally {
      signal?.removeEventListener("abort", onAbort);
      await close();
    }
  })();

  return { chunks, close };
}

function openWasmXzSource(path: string, signal?: AbortSignal): TarSource {
  const file = createReadStream(path);
  let webSource: ReadableStream<Uint8Array>;
  try {
    webSource = Readable.toWeb(file) as unknown as ReadableStream<Uint8Array>;
  } catch {
    webSource = new ReadableStream<Uint8Array>({
      start(controller) {
        file.on("data", (chunk) => {
          controller.enqueue(asBytes(chunk).slice());
        });
        file.on("end", () => controller.close());
        file.on("error", (error) => controller.error(error));
      },
      cancel() {
        file.destroy();
      },
    });
  }
  const xzStream = new XzReadableStream(webSource);
  let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  let closed = false;

  const close = async (): Promise<void> => {
    if (closed) return;
    closed = true;
    try {
      file.destroy();
    } catch {
      // ignore
    }
    try {
      await reader?.cancel();
    } catch {
      // ignore
    }
  };

  const onAbort = () => {
    void close();
  };
  if (signal) {
    if (signal.aborted) void close();
    else signal.addEventListener("abort", onAbort, { once: true });
  }

  const chunks = (async function* (): AsyncGenerator<Uint8Array> {
    const streamReader = xzStream.getReader();
    reader = streamReader;
    try {
      while (true) {
        if (signal?.aborted) return;
        const { done, value } = await streamReader.read();
        if (done) break;
        if (value && value.byteLength > 0) yield value;
      }
    } catch (error) {
      if (error instanceof StoreError) throw error;
      const message = error instanceof Error ? error.message : String(error);
      throw new StoreError(`Invalid XZ archive: ${message}`, 400);
    } finally {
      signal?.removeEventListener("abort", onAbort);
      await close();
    }
  })();

  return { chunks, close };
}

async function openDecompressedXzSource(
  path: string,
  signal?: AbortSignal,
): Promise<TarSource> {
  const xzPath = findXzBinary();
  if (xzPath) return openBinaryXzSource(path, xzPath, signal);
  return openWasmXzSource(path, signal);
}

type TarScanState = {
  entryCount: number;
  totalBytes: number;
  seenFiles: Set<string>;
  stopped: boolean;
};

function createTarScanState(): TarScanState {
  return {
    entryCount: 0,
    totalBytes: 0,
    seenFiles: new Set(),
    stopped: false,
  };
}

function toTarStoreError(error: unknown): StoreError {
  if (error instanceof StoreError) return error;
  const message = error instanceof Error ? error.message : String(error);
  return new StoreError(`Invalid TAR archive: ${message}`, 400);
}

async function* countedTarChunks(
  source: AsyncIterable<Uint8Array>,
  safePath: string,
  limits: Required<ArchiveLimits>,
  state: TarScanState,
): AsyncGenerator<Uint8Array> {
  let entryBytes = 0;
  for await (const raw of source) {
    if (state.stopped) return;
    const chunk = asBytes(raw);
    if (chunk.byteLength === 0) continue;
    entryBytes += chunk.byteLength;
    if (entryBytes > limits.maxEntryBytes) {
      throw new StoreError(
        `Archive entry exceeds maxEntryBytes (${limits.maxEntryBytes}): ${safePath}`,
        400,
      );
    }
    state.totalBytes += chunk.byteLength;
    if (state.totalBytes > limits.maxTotalBytes) {
      throw new StoreError(
        `Archive exceeds maxTotalBytes limit (${limits.maxTotalBytes})`,
        400,
      );
    }
    yield chunk;
  }
}

type RawTarItem = {
  header: Header;
  safePath: string;
  kind: "file";
  chunks: AsyncGenerator<Uint8Array>;
};

type TarExtractor = ReturnType<typeof extract>;

function writeTarChunk(extractor: TarExtractor, chunk: Uint8Array): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    let settled = false;
    let ok: boolean;
    try {
      ok = extractor.write(chunk);
    } catch (error) {
      reject(error);
      return;
    }
    if (ok) {
      resolve();
      return;
    }
    if (extractor.destroyed) {
      resolve();
      return;
    }
    const cleanup = () => {
      extractor.off("drain", onDrain);
      extractor.off("error", onError);
      extractor.off("close", onClose);
    };
    const onDrain = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve();
    };
    const onError = (error: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error);
    };
    const onClose = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve();
    };
    extractor.once("drain", onDrain);
    extractor.once("error", onError);
    extractor.once("close", onClose);
  });
}

function endTarStream(extractor: TarExtractor): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (extractor.destroyed) {
      resolve();
      return;
    }
    let settled = false;
    const cleanup = () => {
      extractor.off("finish", onFinish);
      extractor.off("error", onError);
      extractor.off("close", onClose);
    };
    const onFinish = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve();
    };
    const onError = (error: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error);
    };
    const onClose = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve();
    };
    extractor.once("finish", onFinish);
    extractor.once("error", onError);
    extractor.once("close", onClose);
    try {
      extractor.end(undefined);
    } catch (error) {
      cleanup();
      reject(error);
    }
  });
}

async function* rawTarEntries(
  source: TarSource,
  limits: Required<ArchiveLimits>,
  state: TarScanState,
): AsyncGenerator<RawTarItem, void, void> {
  type PendingEntry = {
    header: Header;
    stream: AsyncIterable<Uint8Array>;
    next: (error?: Error | null) => void;
  };
  const extractor = extract();
  const pending: PendingEntry[] = [];
  let wake: (() => void) | null = null;
  let fatal: unknown = null;
  let pumpDone = false;

  const notify = () => {
    if (!wake) return;
    const resolve = wake;
    wake = null;
    resolve();
  };

  extractor.on("entry", (header, stream, next) => {
    pending.push({
      header,
      stream: stream as unknown as AsyncIterable<Uint8Array>,
      next: next as unknown as (error?: Error | null) => void,
    });
    notify();
  });
  extractor.on("error", (error) => {
    fatal = toTarStoreError(error);
    notify();
  });

  const pump = (async () => {
    try {
      for await (const chunk of source.chunks) {
        if (state.stopped) return;
        await writeTarChunk(extractor, chunk);
      }
      if (state.stopped) return;
      await endTarStream(extractor);
    } catch (error) {
      fatal = toTarStoreError(error);
    } finally {
      pumpDone = true;
      notify();
    }
  })();

  try {
    while (true) {
      if (fatal) throw fatal;
      if (pending.length === 0) {
        if (pumpDone) break;
        await new Promise<void>((resolve) => {
          wake = resolve;
        });
        continue;
      }
      const item = pending.shift()!;
      state.entryCount += 1;
      if (state.entryCount > limits.maxEntries) {
        throw new StoreError(
          `Archive exceeds maxEntries limit (${limits.maxEntries})`,
          400,
        );
      }
      const kind = assertAllowedTarType(item.header.type as Header["type"] | null, item.header.name);
      const safePath = validateEntryPath(item.header.name);
      if (kind === "dir") {
        for await (const _chunk of item.stream) {
          // directory entries carry no file content
        }
        item.next();
        continue;
      }
      if (!(item.header.size >= 0)) {
        throw new StoreError(`Invalid TAR header size for ${safePath}`, 400);
      }
      if (item.header.size > limits.maxEntryBytes) {
        throw new StoreError(
          `Archive entry exceeds maxEntryBytes (${limits.maxEntryBytes}): ${safePath}`,
          400,
        );
      }
      if (state.seenFiles.has(safePath)) {
        throw new StoreError(`Duplicate entry in TAR archive: ${safePath}`, 400);
      }
      state.seenFiles.add(safePath);

      const chunks = countedTarChunks(item.stream, safePath, limits, state);
      yield { header: item.header, safePath, kind: "file", chunks };
      while (!(await chunks.next()).done) {
        // drain any bytes the consumer did not read
      }
      item.next();
    }
    await pump;
  } catch (error) {
    throw toTarStoreError(error);
  } finally {
    state.stopped = true;
    try {
      extractor.destroy();
    } catch {
      // ignore
    }
    try {
      await source.close();
    } catch {
      // ignore
    }
    await pump.catch(() => undefined);
  }
}

type SpooledEntry = {
  path: string;
  size: number;
  file: string;
};

class TarXzStreamingArchive implements StreamingArchive {
  readonly container = "tar.xz" as const;
  readonly path: string;
  private readonly limits: Required<ArchiveLimits>;
  private readonly spoolBaseDir: string;
  private readonly signal?: AbortSignal;
  private spoolRoot: string | null = null;
  private spoolSeq = 0;
  private spoolEntries: SpooledEntry[] = [];
  private rawIterator: AsyncGenerator<RawTarItem, void, void> | null = null;
  private source: TarSource | null = null;
  private tarState: TarScanState | null = null;
  private manifest: MbsksaccManifest | null = null;
  private manifestBytes: Uint8Array | null = null;
  private manifestYielded = false;
  private closed = false;

  private constructor(
    path: string,
    limits: Required<ArchiveLimits>,
    spoolBaseDir: string,
    signal?: AbortSignal,
  ) {
    this.path = path;
    this.limits = limits;
    this.spoolBaseDir = spoolBaseDir;
    this.signal = signal;
  }

  static async open(
    path: string,
    limits: Required<ArchiveLimits>,
    spoolDir?: string,
    signal?: AbortSignal,
  ): Promise<TarXzStreamingArchive> {
    return new TarXzStreamingArchive(path, limits, spoolDir ?? tmpdir(), signal);
  }

  private assertOpen(): void {
    if (this.closed) throw new StoreError("Archive is closed", 400);
  }

  private ensureSpoolDir(): string {
    if (this.spoolRoot) return this.spoolRoot;
    mkdirSync(this.spoolBaseDir, { recursive: true });
    this.spoolRoot = mkdtempSync(join(this.spoolBaseDir, "mbsksacc-spool-"));
    return this.spoolRoot;
  }

  private async cleanupSpool(): Promise<void> {
    if (!this.spoolRoot) return;
    const dir = this.spoolRoot;
    this.spoolRoot = null;
    this.spoolEntries = [];
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }

  private async stopMain(): Promise<void> {
    const iterator = this.rawIterator;
    this.rawIterator = null;
    const source = this.source;
    this.source = null;
    this.tarState = null;
    if (iterator) {
      await iterator.return(undefined).catch(() => undefined);
    }
    if (source) {
      await source.close().catch(() => undefined);
    }
  }

  private ensureMainStarted(): AsyncGenerator<RawTarItem, void, void> {
    if (this.rawIterator) return this.rawIterator;
    const state = createTarScanState();
    this.tarState = state;
    const source = openDecompressedXzSourceSync(this.path, this.signal);
    this.source = source;
    this.rawIterator = rawTarEntries(source, this.limits, state);
    return this.rawIterator;
  }

  async readManifest(): Promise<MbsksaccManifest> {
    this.assertOpen();
    if (this.manifest) return this.manifest;
    const iterator = this.ensureMainStarted();
    try {
      while (true) {
        const next = await iterator.next();
        if (next.done) {
          throw new StoreError("Archive is missing required manifest.json", 400);
        }
        const item = next.value;
        if (item.safePath === MANIFEST_ENTRY_PATH) {
          const bytes = await collectEntryBytes(
            item.chunks,
            Math.min(MAX_MANIFEST_BYTES, this.limits.maxEntryBytes),
            MANIFEST_ENTRY_PATH,
          );
          const manifest = parseManifestBytes(bytes);
          this.manifestBytes = bytes;
          this.manifest = manifest;
          return manifest;
        }
        const spoolDir = this.ensureSpoolDir();
        const spoolFile = join(spoolDir, `spool-${this.spoolSeq}.bin`);
        this.spoolSeq += 1;
        const size = await writeChunksToFile(item.chunks, spoolFile);
        this.spoolEntries.push({ path: item.safePath, size, file: spoolFile });
      }
    } catch (error) {
      await this.stopMain();
      await this.cleanupSpool();
      throw toTarStoreError(error);
    }
  }

  async *iterate(): AsyncGenerator<StreamingArchiveEntry> {
    this.assertOpen();
    try {
      if (!this.manifest) await this.readManifest();
      if (!this.manifestYielded) {
        this.manifestYielded = true;
        const manifestBytes = this.manifestBytes!;
        yield {
          path: MANIFEST_ENTRY_PATH,
          size: manifestBytes.byteLength,
          stream: singleChunk(manifestBytes),
        };
      }
      while (this.spoolEntries.length > 0) {
        const spooled = this.spoolEntries.shift()!;
        const chunks = fileChunks(spooled.file);
        try {
          yield {
            path: spooled.path,
            size: spooled.size,
            stream: chunks,
          };
        } finally {
          while (!(await chunks.next()).done) {
            // drain remaining spooled bytes before deleting the temp file
          }
          await unlink(spooled.file).catch(() => undefined);
        }
      }
      const iterator = this.rawIterator;
      if (!iterator) return;
      while (true) {
        const next = await iterator.next();
        if (next.done) break;
        const item = next.value;
        yield {
          path: item.safePath,
          size: item.header.size,
          stream: item.chunks,
        };
        while (!(await item.chunks.next()).done) {
          // drain any bytes the consumer did not read
        }
      }
      this.rawIterator = null;
      this.source = null;
      this.tarState = null;
    } catch (error) {
      await this.stopMain();
      await this.cleanupSpool();
      throw toTarStoreError(error);
    }
  }

  async listEntries(): Promise<string[]> {
    this.assertOpen();
    const source = await openDecompressedXzSource(this.path, this.signal);
    const state = createTarScanState();
    const iterator = rawTarEntries(source, this.limits, state);
    const paths: string[] = [];
    try {
      while (true) {
        const next = await iterator.next();
        if (next.done) break;
        const item = next.value;
        paths.push(item.safePath);
        for await (const _chunk of item.chunks) {
          // drain to enforce byte limits
        }
      }
    } finally {
      await iterator.return(undefined).catch(() => undefined);
      await source.close().catch(() => undefined);
    }
    return paths.sort();
  }

  async openEntry(targetPath: string): Promise<AsyncIterable<Uint8Array>> {
    this.assertOpen();
    const safeTarget = validateEntryPath(targetPath);
    if (safeTarget === MANIFEST_ENTRY_PATH) {
      if (!this.manifest) await this.readManifest();
      return singleChunk(this.manifestBytes!);
    }
    if (this.spoolRoot) {
      const spooled = this.spoolEntries.find((entry) => entry.path === safeTarget);
      if (spooled) return fileChunks(spooled.file);
    }
    const source = await openDecompressedXzSource(this.path, this.signal);
    const state = createTarScanState();
    const iterator = rawTarEntries(source, this.limits, state);
    let found = false;
    try {
      while (true) {
        const next = await iterator.next();
        if (next.done) break;
        const item = next.value;
        if (item.safePath !== safeTarget) continue;
        found = true;
        const chunks = item.chunks;
        return (async function* (): AsyncGenerator<Uint8Array> {
          try {
            for await (const chunk of chunks) yield chunk;
          } finally {
            await iterator.return(undefined).catch(() => undefined);
            await source.close().catch(() => undefined);
          }
        })();
      }
    } finally {
      if (!found) {
        await iterator.return(undefined).catch(() => undefined);
        await source.close().catch(() => undefined);
      }
    }
    throw new StoreError(`Archive entry not found: ${safeTarget}`, 404);
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    await this.stopMain();
    await this.cleanupSpool();
  }
}

function openDecompressedXzSourceSync(path: string, signal?: AbortSignal): TarSource {
  const xzPath = findXzBinary();
  if (xzPath) return openBinaryXzSource(path, xzPath, signal);
  return openWasmXzSource(path, signal);
}

export async function hashFileStreaming(filePath: string): Promise<string> {
  const hash = createHash("sha256");
  const stream = createReadStream(filePath, { highWaterMark: 64 * 1024 });
  try {
    for await (const chunk of stream) {
      hash.update(chunk as Uint8Array);
    }
  } finally {
    stream.destroy();
  }
  return hash.digest("hex");
}

async function detectArchiveContainer(filePath: string): Promise<StreamingArchiveContainer> {
  let handle;
  try {
    handle = await open(filePath, "r");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      throw new StoreError(`Archive not found: ${filePath}`, 404);
    }
    throw error;
  }
  try {
    const header = new Uint8Array(8);
    const { bytesRead } = await handle.read(header, 0, header.byteLength, 0);
    const container = detectContainerByMagic(header.subarray(0, bytesRead));
    if (!container) {
      throw new StoreError("Unsupported or unrecognized archive container", 400);
    }
    return container;
  } finally {
    await handle.close().catch(() => undefined);
  }
}

export async function openStreamingArchive(
  filePath: string,
  options: StreamingArchiveOptions = {},
): Promise<StreamingArchive> {
  const limits = resolveArchiveLimits(options.limits);
  const container = await detectArchiveContainer(filePath);
  if (container === "zip") {
    return ZipStreamingArchive.open(filePath, limits);
  }
  return TarXzStreamingArchive.open(filePath, limits, options.spoolDir, options.signal);
}

export function manifestFirstEntries<T extends Pick<ArchivePackEntry, "path">>(
  entries: T[],
): T[] {
  const manifest = entries.filter((entry) => entry.path === MANIFEST_ENTRY_PATH);
  const rest = entries.filter((entry) => entry.path !== MANIFEST_ENTRY_PATH);
  return [...manifest, ...rest];
}
