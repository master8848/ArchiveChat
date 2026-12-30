import {
  configure,
  Uint8ArrayReader,
  Uint8ArrayWriter,
  ZipReader,
  ZipWriter,
  type Entry,
} from "@zip.js/zip.js";

import type { ArchiveLimits, ContainerCodec } from "../core/ports";
import { StoreError } from "../core/registry";
import type { ArchivePackEntry } from "../core/types";
import { resolveArchiveLimits, validateEntryPath, ZIP_MAGIC } from "./manifest";

configure({ useWebWorkers: false });

const FIXED_ZIP_DATE = new Date("2020-01-01T00:00:00.000Z");
const S_IFMT = 0o170000;
const S_IFLNK = 0o120000;

function isSymlinkEntry(entry: Entry): boolean {
  if (entry.symlink) return true;
  if (entry.unixMode !== undefined && (entry.unixMode & S_IFMT) === S_IFLNK) return true;
  const upperMode = (entry.externalFileAttributes >>> 16) & S_IFMT;
  return upperMode === S_IFLNK;
}

function assertSafeZipEntry(entry: Entry, limits: Required<ArchiveLimits>): string | null {
  if (entry.encrypted) {
    throw new StoreError(`Encrypted ZIP entry is not supported: ${entry.filename}`, 400);
  }
  if (isSymlinkEntry(entry)) {
    throw new StoreError(`ZIP archive contains disallowed symlink: ${entry.filename}`, 400);
  }
  if (entry.directory) {
    validateEntryPath(entry.filename);
    return null;
  }
  const safePath = validateEntryPath(entry.filename);
  if (entry.uncompressedSize > limits.maxEntryBytes) {
    throw new StoreError(
      `Archive entry exceeds maxEntryBytes (${limits.maxEntryBytes}): ${safePath}`,
      400,
    );
  }
  return safePath;
}

async function readEntryWithLimit(
  entry: Entry,
  safePath: string,
  maxBytes: number,
  remainingTotal: number,
): Promise<Uint8Array> {
  if (entry.directory || !("getData" in entry)) {
    return new Uint8Array(0);
  }
  const chunks: Uint8Array[] = [];
  let entryTotal = 0;
  const cap = Math.min(maxBytes, remainingTotal);
  const writable = new WritableStream<Uint8Array>({
    write(chunk) {
      entryTotal += chunk.byteLength;
      if (entryTotal > maxBytes) {
        throw new StoreError(
          `Archive entry exceeds maxEntryBytes (${maxBytes}): ${safePath}`,
          400,
        );
      }
      if (entryTotal > cap) {
        throw new StoreError("Archive exceeds maxTotalBytes limit", 400);
      }
      chunks.push(chunk.slice());
    },
  });
  await entry.getData(writable);
  const out = new Uint8Array(entryTotal);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

export class ZipContainerCodec implements ContainerCodec {
  readonly id = "mbsksacc-zip";
  readonly container = "zip" as const;
  readonly profile = "readable" as const;
  readonly magicBytes = ZIP_MAGIC;

  detect(header: Uint8Array): boolean {
    if (header.length < ZIP_MAGIC.length) return false;
    for (let i = 0; i < ZIP_MAGIC.length; i += 1) {
      if (header[i] !== ZIP_MAGIC[i]) return false;
    }
    return true;
  }

  async pack(entries: ArchivePackEntry[]): Promise<Uint8Array> {
    const sorted = [...entries].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    const writer = new Uint8ArrayWriter();
    const zipWriter = new ZipWriter(writer, { zip64: true });
    const seen = new Set<string>();
    for (const entry of sorted) {
      const safePath = validateEntryPath(entry.path);
      if (seen.has(safePath)) {
        throw new StoreError(`Duplicate archive entry path: ${safePath}`, 400);
      }
      seen.add(safePath);
      const level = entry.compress === false ? 0 : 6;
      await zipWriter.add(safePath, new Uint8ArrayReader(entry.data), {
        level,
        zip64: true,
        lastModDate: FIXED_ZIP_DATE,
        useUnicodeFileNames: true,
        unixMode: 0o100644,
      });
    }
    return await zipWriter.close();
  }

  async listEntries(bytes: Uint8Array, limits?: ArchiveLimits): Promise<string[]> {
    const resolved = resolveArchiveLimits(limits);
    const reader = new ZipReader(new Uint8ArrayReader(bytes));
    try {
      const entries = await reader.getEntries();
      if (entries.length > resolved.maxEntries) {
        throw new StoreError(`Archive exceeds maxEntries limit (${resolved.maxEntries})`, 400);
      }
      const paths: string[] = [];
      for (const entry of entries) {
        const safePath = assertSafeZipEntry(entry, resolved);
        if (safePath !== null) paths.push(safePath);
      }
      return paths.sort();
    } finally {
      await reader.close();
    }
  }

  async readEntry(
    bytes: Uint8Array,
    targetPath: string,
    limits?: ArchiveLimits,
  ): Promise<Uint8Array | null> {
    const safeTarget = validateEntryPath(targetPath);
    const resolved = resolveArchiveLimits(limits);
    const reader = new ZipReader(new Uint8ArrayReader(bytes));
    try {
      const entries = await reader.getEntries();
      if (entries.length > resolved.maxEntries) {
        throw new StoreError(`Archive exceeds maxEntries limit (${resolved.maxEntries})`, 400);
      }
      for (const entry of entries) {
        const safePath = assertSafeZipEntry(entry, resolved);
        if (safePath === safeTarget) {
          return await readEntryWithLimit(
            entry,
            safePath,
            resolved.maxEntryBytes,
            resolved.maxTotalBytes,
          );
        }
      }
      return null;
    } finally {
      await reader.close();
    }
  }

  async unpack(bytes: Uint8Array, limits?: ArchiveLimits): Promise<Map<string, Uint8Array>> {
    const resolved = resolveArchiveLimits(limits);
    const reader = new ZipReader(new Uint8ArrayReader(bytes));
    const map = new Map<string, Uint8Array>();
    try {
      const entries = await reader.getEntries();
      if (entries.length > resolved.maxEntries) {
        throw new StoreError(`Archive exceeds maxEntries limit (${resolved.maxEntries})`, 400);
      }
      let totalBytes = 0;
      for (const entry of entries) {
        const safePath = assertSafeZipEntry(entry, resolved);
        if (safePath === null) continue;
        if (map.has(safePath)) {
          throw new StoreError(`Duplicate entry in ZIP archive: ${safePath}`, 400);
        }
        const remaining = resolved.maxTotalBytes - totalBytes;
        const data = await readEntryWithLimit(entry, safePath, resolved.maxEntryBytes, remaining);
        totalBytes += data.byteLength;
        map.set(safePath, data);
      }
      return map;
    } finally {
      await reader.close();
    }
  }
}
