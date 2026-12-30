import { XzReadableStream } from "xz-decompress";

import type { ArchiveLimits, ContainerCodec } from "../core/ports";
import { StoreError } from "../core/registry";
import type { ArchivePackEntry } from "../core/types";
import { resolveArchiveLimits, validateEntryPath, XZ_MAGIC } from "./manifest";

const BLOCK_SIZE = 512;
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });

function writeOctal(header: Uint8Array, offset: number, length: number, value: number): void {
  const str = value.toString(8).padStart(length - 1, "0");
  if (str.length > length - 1) {
    throw new StoreError(`TAR numeric field overflow at offset ${offset}`, 400);
  }
  const bytes = encoder.encode(str);
  header.set(bytes, offset);
  header[offset + length - 1] = 0;
}

function writeString(header: Uint8Array, offset: number, length: number, value: string): void {
  const bytes = encoder.encode(value);
  if (bytes.length > length) {
    throw new StoreError(`TAR string field overflow at offset ${offset}`, 400);
  }
  header.set(bytes, offset);
}

function splitUstarPath(safePath: string): { name: string; prefix: string } {
  const fullBytes = encoder.encode(safePath);
  if (fullBytes.length <= 100) return { name: safePath, prefix: "" };
  if (fullBytes.length > 255) {
    throw new StoreError(`TAR entry path exceeds 255 bytes: ${safePath}`, 400);
  }
  let splitIdx = safePath.lastIndexOf("/");
  while (splitIdx > 0) {
    const prefix = safePath.slice(0, splitIdx);
    const name = safePath.slice(splitIdx + 1);
    if (encoder.encode(prefix).length <= 155 && encoder.encode(name).length <= 100) {
      return { name, prefix };
    }
    splitIdx = safePath.lastIndexOf("/", splitIdx - 1);
  }
  throw new StoreError(`TAR entry path cannot fit in ustar prefix/name: ${safePath}`, 400);
}

function createTarHeader(safePath: string, size: number): Uint8Array {
  const header = new Uint8Array(BLOCK_SIZE);
  const { name, prefix } = splitUstarPath(safePath);
  writeString(header, 0, 100, name);
  writeOctal(header, 100, 8, 0o644);
  writeOctal(header, 108, 8, 0);
  writeOctal(header, 116, 8, 0);
  writeOctal(header, 124, 12, size);
  writeOctal(header, 136, 12, 0);
  header.fill(0x20, 148, 156);
  header[156] = 0x30; // '0' regular file
  writeString(header, 257, 6, "ustar\0");
  writeString(header, 263, 2, "00");
  if (prefix) writeString(header, 345, 155, prefix);
  let sum = 0;
  for (let i = 0; i < BLOCK_SIZE; i += 1) sum += header[i];
  const chk = sum.toString(8).padStart(6, "0");
  header.set(encoder.encode(chk), 148);
  header[154] = 0;
  header[155] = 0x20;
  return header;
}

export function buildTar(entries: ArchivePackEntry[]): Uint8Array {
  const sorted = [...entries].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const seen = new Set<string>();
  const chunks: Uint8Array[] = [];
  let totalSize = 0;
  for (const entry of sorted) {
    const safePath = validateEntryPath(entry.path);
    if (seen.has(safePath)) {
      throw new StoreError(`Duplicate archive entry path: ${safePath}`, 400);
    }
    seen.add(safePath);
    const header = createTarHeader(safePath, entry.data.byteLength);
    chunks.push(header, entry.data);
    totalSize += BLOCK_SIZE + entry.data.byteLength;
    const rem = entry.data.byteLength % BLOCK_SIZE;
    if (rem !== 0) {
      const pad = new Uint8Array(BLOCK_SIZE - rem);
      chunks.push(pad);
      totalSize += pad.byteLength;
    }
  }
  const trailer = new Uint8Array(BLOCK_SIZE * 2);
  chunks.push(trailer);
  totalSize += trailer.byteLength;

  const out = new Uint8Array(totalSize);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

function readCString(bytes: Uint8Array, offset: number, length: number): string {
  let end = offset;
  const max = offset + length;
  while (end < max && bytes[end] !== 0) end += 1;
  return decoder.decode(bytes.subarray(offset, end));
}

function readOctal(bytes: Uint8Array, offset: number, length: number): number {
  const raw = readCString(bytes, offset, length).trim();
  if (!raw) return 0;
  if (!/^[0-7]+$/.test(raw)) {
    throw new StoreError(`Invalid octal field in TAR header: "${raw}"`, 400);
  }
  return Number.parseInt(raw, 8);
}

function verifyTarChecksum(header: Uint8Array): void {
  const stored = readOctal(header, 148, 8);
  let sum = 0;
  for (let i = 0; i < BLOCK_SIZE; i += 1) {
    sum += i >= 148 && i < 156 ? 0x20 : header[i];
  }
  if (sum !== stored) {
    throw new StoreError("Invalid TAR header checksum", 400);
  }
}

function isZeroBlock(tar: Uint8Array, offset: number): boolean {
  for (let i = 0; i < BLOCK_SIZE; i += 1) {
    if (tar[offset + i] !== 0) return false;
  }
  return true;
}

function assertAllowedTarType(typeFlag: string, path: string): "file" | "dir" {
  if (typeFlag === "0" || typeFlag === "\0") return "file";
  if (typeFlag === "5") return "dir";
  if (typeFlag === "2") {
    throw new StoreError(`TAR archive contains disallowed symlink: ${path}`, 400);
  }
  if (typeFlag === "1") {
    throw new StoreError(`TAR archive contains disallowed hardlink: ${path}`, 400);
  }
  if (typeFlag === "3" || typeFlag === "4" || typeFlag === "6") {
    throw new StoreError(`TAR archive contains disallowed device/fifo entry: ${path}`, 400);
  }
  throw new StoreError(`TAR archive contains unsupported entry type "${typeFlag}": ${path}`, 400);
}

export function parseTar(tar: Uint8Array, limits?: ArchiveLimits): Map<string, Uint8Array> {
  const resolved = resolveArchiveLimits(limits);
  const map = new Map<string, Uint8Array>();
  let offset = 0;
  let entryCount = 0;
  let totalBytes = 0;

  while (offset + BLOCK_SIZE <= tar.byteLength) {
    if (isZeroBlock(tar, offset)) break;
    const header = tar.subarray(offset, offset + BLOCK_SIZE);
    offset += BLOCK_SIZE;
    verifyTarChecksum(header);

    const name = readCString(header, 0, 100);
    const prefix = readCString(header, 345, 155);
    const rawPath = prefix ? `${prefix}/${name}` : name;
    const typeFlag = String.fromCharCode(header[156]);
    const entryKind = assertAllowedTarType(typeFlag, rawPath);
    const size = readOctal(header, 124, 12);

    entryCount += 1;
    if (entryCount > resolved.maxEntries) {
      throw new StoreError(`Archive exceeds maxEntries limit (${resolved.maxEntries})`, 400);
    }
    if (size > resolved.maxEntryBytes) {
      throw new StoreError(
        `Archive entry exceeds maxEntryBytes (${resolved.maxEntryBytes}): ${rawPath}`,
        400,
      );
    }
    totalBytes += size;
    if (totalBytes > resolved.maxTotalBytes) {
      throw new StoreError(`Archive exceeds maxTotalBytes limit (${resolved.maxTotalBytes})`, 400);
    }
    const paddedSize = Math.ceil(size / BLOCK_SIZE) * BLOCK_SIZE;
    if (offset + paddedSize > tar.byteLength) {
      throw new StoreError(`Truncated TAR entry: ${rawPath}`, 400);
    }

    const safePath = validateEntryPath(rawPath);
    if (entryKind === "file") {
      if (map.has(safePath)) {
        throw new StoreError(`Duplicate entry in TAR archive: ${safePath}`, 400);
      }
      map.set(safePath, tar.slice(offset, offset + size));
    }
    offset += paddedSize;
  }

  return map;
}

let cachedXzPath: string | null | undefined;
function findXzBinary(): string | null {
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

  async pack(entries: ArchivePackEntry[]): Promise<Uint8Array> {
    const tar = buildTar(entries);
    return await compressXz(tar);
  }

  async unpack(bytes: Uint8Array, limits?: ArchiveLimits): Promise<Map<string, Uint8Array>> {
    const tar = await decompressXz(bytes, limits);
    return parseTar(tar, limits);
  }
}
