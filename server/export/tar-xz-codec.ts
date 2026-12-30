import { XzReadableStream } from "xz-decompress";
import { extract, pack, type Header } from "tar-stream";

import type { ArchiveLimits, ContainerCodec } from "../core/ports";
import { StoreError } from "../core/registry";
import type { ArchivePackEntry } from "../core/types";
import { resolveArchiveLimits, validateEntryPath, XZ_MAGIC } from "./manifest";

const BLOCK_SIZE = 512;
type TarStreamInternals = {
  _readableState?: { update?: () => void };
  _writableState?: { update?: () => void };
  _write?: (data: Uint8Array, cb: (err?: Error | null) => void) => void;
  _final?: (cb: (err?: Error | null) => void) => void;
  _stream?: unknown;
  _pending?: unknown[];
  read?: () => unknown;
};

function toStoreError(error: unknown): never {
  if (error instanceof StoreError) throw error;
  const message = error instanceof Error ? error.message : String(error);
  throw new StoreError(`Invalid TAR archive: ${message}`, 400);
}

function toBytes(chunk: unknown): Uint8Array {
  if (chunk instanceof Uint8Array) return new Uint8Array(chunk);
  if (typeof chunk === "string") return new TextEncoder().encode(chunk);
  return new Uint8Array(chunk as ArrayBuffer);
}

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

function drainReadable(stream: TarStreamInternals, chunks: Uint8Array[]): void {
  stream._readableState?.update?.();
  while (true) {
    const chunk = stream.read?.();
    if (chunk === null || chunk === undefined) break;
    chunks.push(toBytes(chunk));
  }
}

export function buildTar(
  entries: ArchivePackEntry[],
  options?: { manifestFirst?: boolean },
): Uint8Array {
  const sorted = [...entries].sort((a, b) => {
    if (options?.manifestFirst) {
      const aManifest = a.path === "manifest.json";
      const bManifest = b.path === "manifest.json";
      if (aManifest !== bManifest) return aManifest ? -1 : 1;
    }
    return a.path < b.path ? -1 : a.path > b.path ? 1 : 0;
  });
  const seen = new Set<string>();
  const chunks: Uint8Array[] = [];
  const packer = pack();
  const packerInternals = packer as unknown as TarStreamInternals;

  try {
    for (const entry of sorted) {
      const safePath = validateEntryPath(entry.path);
      if (seen.has(safePath)) {
        throw new StoreError(`Duplicate archive entry path: ${safePath}`, 400);
      }
      seen.add(safePath);
      const sink = packer.entry(
        {
          name: safePath,
          size: entry.data.byteLength,
          type: "file",
          mode: 0o644,
          uid: 0,
          gid: 0,
          mtime: new Date(0),
        },
        entry.data,
      ) as unknown as TarStreamInternals;
      for (let round = 0; round < 8; round += 1) {
        sink._writableState?.update?.();
        drainReadable(packerInternals, chunks);
      }
    }
    packer.finalize();
    drainReadable(packerInternals, chunks);
  } catch (error) {
    toStoreError(error);
  }

  return concatChunks(chunks);
}

export function assertAllowedTarType(type: Header["type"] | null, path: string): "file" | "dir" {
  if (type === "file") return "file";
  if (type === "directory") return "dir";
  if (type === "symlink") {
    throw new StoreError(`TAR archive contains disallowed symlink: ${path}`, 400);
  }
  if (type === "link") {
    throw new StoreError(`TAR archive contains disallowed hardlink: ${path}`, 400);
  }
  if (type === "character-device" || type === "block-device" || type === "fifo") {
    throw new StoreError(`TAR archive contains disallowed device/fifo entry: ${path}`, 400);
  }
  throw new StoreError(`TAR archive contains unsupported entry type "${type ?? "unknown"}": ${path}`, 400);
}

export function parseTar(tar: Uint8Array, limits?: ArchiveLimits): Map<string, Uint8Array> {
  const resolved = resolveArchiveLimits(limits);
  const map = new Map<string, Uint8Array>();
  const filePaths = new Set<string>();
  const pending: Array<{ safePath: string; stream: TarStreamInternals }> = [];
  let entryCount = 0;
  let totalBytes = 0;

  const extractor = extract();
  const extractorInternals = extractor as unknown as TarStreamInternals;

  extractor.on("entry", (header, stream, next) => {
    entryCount += 1;
    if (entryCount > resolved.maxEntries) {
      throw new StoreError(`Archive exceeds maxEntries limit (${resolved.maxEntries})`, 400);
    }
    const entryKind = assertAllowedTarType(header.type as Header["type"] | null, header.name);
    if (header.size > resolved.maxEntryBytes) {
      throw new StoreError(
        `Archive entry exceeds maxEntryBytes (${resolved.maxEntryBytes}): ${header.name}`,
        400,
      );
    }
    totalBytes += header.size;
    if (totalBytes > resolved.maxTotalBytes) {
      throw new StoreError(`Archive exceeds maxTotalBytes limit (${resolved.maxTotalBytes})`, 400);
    }
    const safePath = validateEntryPath(header.name);
    if (entryKind === "file") {
      if (filePaths.has(safePath)) {
        throw new StoreError(`Duplicate entry in TAR archive: ${safePath}`, 400);
      }
      filePaths.add(safePath);
      pending.push({ safePath, stream: stream as unknown as TarStreamInternals });
    }
    next();
  });

  try {
    let writeError: Error | null | undefined;
    extractorInternals._write?.(tar, (err) => {
      writeError = err;
    });
    if (writeError) throw writeError;
    let finalError: Error | null | undefined;
    extractorInternals._final?.((err) => {
      finalError = err;
    });
    if (finalError) throw finalError;

    for (const { safePath, stream } of pending) {
      const chunks: Uint8Array[] = [];
      drainReadable(stream, chunks);
      map.set(safePath, concatChunks(chunks));
    }
  } catch (error) {
    toStoreError(error);
  }

  return map;
}

let cachedXzPath: string | null | undefined;
export function findXzBinary(): string | null {
  if (cachedXzPath !== undefined) return cachedXzPath;
  cachedXzPath = Bun.which("xz");
  return cachedXzPath;
}

async function readStreamWithCap(
  stream: ReadableStream<Uint8Array>,
  maxBytes: number,
  onLimit?: () => void,
): Promise<Uint8Array> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        onLimit?.();
        await reader.cancel("maxTotalBytes exceeded").catch(() => undefined);
        throw new StoreError(`Decompressed archive exceeds maxTotalBytes limit (${maxBytes})`, 400);
      }
      chunks.push(value.slice());
    }
  } finally {
    reader.releaseLock();
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

export async function compressXz(data: Uint8Array): Promise<Uint8Array> {
  const xzPath = findXzBinary();
  if (!xzPath) {
    throw new StoreError("xz binary not found for compact preset 9e export", 500);
  }
  const proc = Bun.spawn([xzPath, "-9e", "-c"], {
    stdin: data,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).arrayBuffer(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  if (exitCode !== 0) {
    throw new StoreError(`xz compression failed (exit ${exitCode}): ${stderr.trim()}`, 500);
  }
  return new Uint8Array(stdout);
}

async function decompressXzWithBinary(
  xzPath: string,
  data: Uint8Array,
  maxBytes: number,
): Promise<Uint8Array> {
  const proc = Bun.spawn([xzPath, "-d", "-c"], {
    stdin: data,
    stdout: "pipe",
    stderr: "pipe",
  });
  const stderrPromise = new Response(proc.stderr).text();
  try {
    const out = await readStreamWithCap(proc.stdout, maxBytes, () => {
      proc.kill();
    });
    const [stderr, exitCode] = await Promise.all([stderrPromise, proc.exited]);
    if (exitCode !== 0) {
      throw new StoreError(`Invalid XZ archive (exit ${exitCode}): ${stderr.trim()}`, 400);
    }
    return out;
  } catch (error) {
    proc.kill();
    await proc.exited.catch(() => undefined);
    throw error;
  }
}

export async function decompressXzWasm(data: Uint8Array, maxBytes: number): Promise<Uint8Array> {
  const source = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(data);
      controller.close();
    },
  });
  const xzStream = new XzReadableStream(source);
  try {
    return await readStreamWithCap(xzStream, maxBytes);
  } catch (error) {
    if (error instanceof StoreError) throw error;
    const message = error instanceof Error ? error.message : String(error);
    throw new StoreError(`Invalid XZ archive: ${message}`, 400);
  }
}

export async function decompressXz(
  data: Uint8Array,
  limits?: ArchiveLimits,
): Promise<Uint8Array> {
  const resolved = resolveArchiveLimits(limits);
  const maxTarBytes = Math.min(
    Number.MAX_SAFE_INTEGER,
    resolved.maxTotalBytes + resolved.maxEntries * BLOCK_SIZE + BLOCK_SIZE * 2,
  );
  const xzPath = findXzBinary();
  if (xzPath) {
    return await decompressXzWithBinary(xzPath, data, maxTarBytes);
  }
  return await decompressXzWasm(data, maxTarBytes);
}

export class TarXzContainerCodec implements ContainerCodec {
  readonly id = "mbsksacc-tar-xz";
  readonly container = "tar.xz" as const;
  readonly profile = "compact" as const;
  readonly magicBytes = XZ_MAGIC;

  detect(header: Uint8Array): boolean {
    if (header.length < XZ_MAGIC.length) return false;
    for (let i = 0; i < XZ_MAGIC.length; i += 1) {
      if (header[i] !== XZ_MAGIC[i]) return false;
    }
    return true;
  }

  async pack(
    entries: ArchivePackEntry[],
    options?: { manifestFirst?: boolean },
  ): Promise<Uint8Array> {
    const tar = buildTar(entries, options);
    return await compressXz(tar);
  }

  async unpack(bytes: Uint8Array, limits?: ArchiveLimits): Promise<Map<string, Uint8Array>> {
    const tar = await decompressXz(bytes, limits);
    return parseTar(tar, limits);
  }
}
