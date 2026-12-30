import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import {
  configure,
  Uint8ArrayReader,
  Uint8ArrayWriter,
  ZipWriter,
} from "@zip.js/zip.js";
import { pack } from "tar-stream";

import { StoreError } from "../server/core/registry";
import { sha256Hex } from "../server/core/util";
import type { ArchivePackEntry, JsonObject } from "../server/core/types";
import { buildManifest, validateManifest } from "../server/export/manifest";
import {
  hashFileStreaming,
  openStreamingArchive,
  type StreamingArchive,
} from "../server/export/streaming";
import {
  iterJsonlLines,
  parseProjectsJsonlStream,
  streamSessionJsonl,
  type SessionStreamRecord,
} from "../server/export/streaming-validation";
import {
  compressXz,
  TarXzContainerCodec,
} from "../server/export/tar-xz-codec";
import { parseSessionJsonl } from "../server/export/validation";
import { ZipContainerCodec } from "../server/export/zip-codec";
import { makeTempDir } from "./helpers";

configure({ useWebWorkers: false });

const encoder = new TextEncoder();

function hexBytes(length: number, seed = 7): Uint8Array {
  const out = new Uint8Array(length);
  let state = seed;
  for (let i = 0; i < length; i += 1) {
    state = (state * 1103515245 + 12345) & 0x7fffffff;
    out[i] = state & 0xff;
  }
  return out;
}

function concat(chunks: Uint8Array[]): Uint8Array {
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

async function collect(stream: AsyncIterable<Uint8Array>): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  for await (const chunk of stream) chunks.push(chunk);
  return concat(chunks);
}

function manifestFor(container: "zip" | "tar.xz", assets = 0): Uint8Array {
  const manifest = buildManifest({
    profile: container === "zip" ? "readable" : "compact",
    container,
    scope: "session",
    vendors: ["opencode-v1"],
    sourceKind: "sqlite",
    projects: [{ id: "p1", name: "Proj", worktree: "/tmp/proj", sessionCount: 1 }],
    sessions: [
      {
        id: "s1",
        projectId: "p1",
        parentId: null,
        title: "Session",
        vendor: "opencode-v1",
        path: "sessions/s1.jsonl",
        messageCount: 1,
        eventCount: 1,
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-02T00:00:00.000Z",
      },
    ],
    assets: Array.from({ length: assets }, (_, i) => ({
      sha256: sha256Hex(new Uint8Array([i])),
      path: `assets/a${i}.bin`,
      mime: "application/octet-stream",
      size: 1,
      name: null,
    })),
    exportedAt: "2026-01-03T00:00:00.000Z",
  });
  return encoder.encode(JSON.stringify(manifest));
}

const SESSION_JSONL = [
  JSON.stringify({
    type: "session",
    id: "s1",
    projectId: "p1",
    parentId: null,
    title: "Session",
    directory: "/tmp/proj",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-02T00:00:00.000Z",
    vendor: "opencode-v1",
  }),
  JSON.stringify({
    type: "message",
    id: "m1",
    parentId: null,
    ordinal: 0,
    role: "user",
    kind: "message",
    createdAt: null,
    updatedAt: null,
    parts: [{ type: "text", id: "part1", text: "hello ünïcode 🚀" }],
  }),
  JSON.stringify({ type: "event", id: "e1", ordinal: 0, data: {} }),
].join("\n") + "\n";

const PROJECTS_JSONL = [
  JSON.stringify({ id: "p1", name: "Proj", worktree: "/tmp/proj" }),
].join("\n") + "\n";

function baseEntries(container: "zip" | "tar.xz", extra: ArchivePackEntry[] = []): ArchivePackEntry[] {
  const manifest = manifestFor(container, extra.length);
  const entries: ArchivePackEntry[] = [
    { path: "manifest.json", data: manifest },
    { path: "projects.jsonl", data: encoder.encode(PROJECTS_JSONL) },
    { path: "sessions/s1.jsonl", data: encoder.encode(SESSION_JSONL) },
    ...extra,
  ];
  return entries;
}

async function writeZip(path: string, entries: ArchivePackEntry[]): Promise<void> {
  const bytes = await new ZipContainerCodec().pack(entries);
  writeFileSync(path, bytes);
}

async function writeTarXz(path: string, entries: ArchivePackEntry[]): Promise<void> {
  const bytes = await new TarXzContainerCodec().pack(entries);
  writeFileSync(path, bytes);
}

async function buildTarOrdered(entries: ArchivePackEntry[]): Promise<Uint8Array> {
  const packer = pack();
  const chunks: Uint8Array[] = [];
  packer.on("data", (chunk: unknown) => chunks.push(new Uint8Array(chunk as Uint8Array)));
  const done = new Promise<void>((resolve, reject) => {
    packer.on("end", () => resolve());
    packer.on("error", (error: Error) => reject(error));
  });
  for (const entry of entries) {
    await new Promise<void>((resolve, reject) => {
      packer.entry(
        {
          name: entry.path,
          size: entry.data.byteLength,
          type: "file",
          mode: 0o644,
          uid: 0,
          gid: 0,
          mtime: new Date(0),
        },
        entry.data,
        (error) => (error ? reject(error) : resolve()),
      );
    });
  }
  packer.finalize();
  await done;
  return concat(chunks);
}

async function expectStoreError(
  fn: () => Promise<unknown>,
  pattern: RegExp,
  expectedStatus = 400,
): Promise<StoreError> {
  try {
    await fn();
  } catch (error) {
    expect(error).toBeInstanceOf(StoreError);
    const storeError = error as StoreError;
    expect(storeError.status).toBe(expectedStatus);
    expect(storeError.message).toMatch(pattern);
    return storeError;
  }
  throw new Error("Expected StoreError to be thrown");
}

async function collectArchive(
  archive: StreamingArchive,
): Promise<Map<string, Uint8Array>> {
  const out = new Map<string, Uint8Array>();
  const order: string[] = [];
  for await (const entry of archive.iterate()) {
    order.push(entry.path);
    out.set(entry.path, await collect(entry.stream));
  }
  expect(order[0]).toBe("manifest.json");
  return out;
}

describe("streaming archive reader - zip", () => {
  test("streams entries, manifest first, bytes match original", async () => {
    const dir = makeTempDir("ocv-stream-zip-");
    const path = join(dir, "pack.mbsksacc");
    const extra = { path: "assets/data.bin", data: hexBytes(200_000) };
    const entries = baseEntries("zip", [extra]);
    await writeZip(path, entries);

    const archive = await openStreamingArchive(path);
    expect(archive.container).toBe("zip");
    try {
      const manifest = await archive.readManifest();
      expect(manifest.format).toBe("mbsksacc");
      expect(Array.from(await archive.listEntries())).toEqual(
        entries.map((e) => e.path).sort(),
      );

      const iterated = await collectArchive(archive);
      expect(iterated.size).toBe(entries.length);
      for (const entry of entries) {
        expect(iterated.has(entry.path)).toBe(true);
        expect(sha256Hex(iterated.get(entry.path)!)).toBe(sha256Hex(entry.data));
      }

      const opened = await collect(await archive.openEntry("assets/data.bin"));
      expect(sha256Hex(opened)).toBe(sha256Hex(extra.data));
      await expectStoreError(() => archive.openEntry("missing.txt"), /not found/, 404);
    } finally {
      await archive.close();
    }
  });

  test("rejects zip symlink and encrypted entries", async () => {
    const dir = makeTempDir("ocv-stream-zip-bad-");
    const symlinkPath = join(dir, "symlink.mbsksacc");
    const writer = new ZipWriter(new Uint8ArrayWriter(), { zip64: true });
    await writer.add(
      "manifest.json",
      new Uint8ArrayReader(manifestFor("zip")),
      { zip64: true, unixMode: 0o100644 },
    );
    await writer.add(
      "link",
      new Uint8ArrayReader(encoder.encode("/etc/passwd")),
      { zip64: true, unixMode: 0o120777 },
    );
    writeFileSync(symlinkPath, await writer.close());
    await expectStoreError(() => openStreamingArchive(symlinkPath), /disallowed symlink/);

    const encryptedPath = join(dir, "encrypted.mbsksacc");
    const encWriter = new ZipWriter(new Uint8ArrayWriter(), { zip64: true });
    await encWriter.add(
      "manifest.json",
      new Uint8ArrayReader(manifestFor("zip")),
      { zip64: true, password: "secret", unixMode: 0o100644 },
    );
    writeFileSync(encryptedPath, await encWriter.close());
    await expectStoreError(() => openStreamingArchive(encryptedPath), /Encrypted ZIP entry/);
  });

  test("enforces maxEntries, maxEntryBytes, maxTotalBytes on zip", async () => {
    const dir = makeTempDir("ocv-stream-zip-limits-");
    const path = join(dir, "pack.mbsksacc");
    const big1 = { path: "assets/a.bin", data: hexBytes(6000, 1) };
    const big2 = { path: "assets/b.bin", data: hexBytes(6000, 2) };
    const entries = baseEntries("zip", [big1, big2]);
    await writeZip(path, entries);

    await expectStoreError(
      () => openStreamingArchive(path, { limits: { maxEntries: 1 } }),
      /maxEntries/,
    );
    await expectStoreError(
      () => openStreamingArchive(path, { limits: { maxEntryBytes: 100 } }),
      /maxEntryBytes/,
    );

    const archive = await openStreamingArchive(path, { limits: { maxTotalBytes: 10_000 } });
    try {
      await expectStoreError(() => collectArchive(archive), /maxTotalBytes/);
    } finally {
      await archive.close();
    }
  });

  test("missing manifest produces 400", async () => {
    const dir = makeTempDir("ocv-stream-zip-nomanifest-");
    const path = join(dir, "pack.mbsksacc");
    await writeZip(path, [
      { path: "projects.jsonl", data: encoder.encode(PROJECTS_JSONL) },
    ]);
    const archive = await openStreamingArchive(path);
    try {
      await expectStoreError(() => archive.readManifest(), /missing required manifest\.json/);
      await expectStoreError(() => collectArchive(archive), /missing required manifest\.json/);
    } finally {
      await archive.close();
    }
  });

  test("streams a multi-megabyte entry in chunks", async () => {
    const dir = makeTempDir("ocv-stream-zip-large-");
    const path = join(dir, "pack.mbsksacc");
    const large = { path: "assets/large.bin", data: hexBytes(2_500_000, 99) };
    await writeZip(path, baseEntries("zip", [large]));

    const archive = await openStreamingArchive(path);
    try {
      const stream = await archive.openEntry("assets/large.bin");
      const chunks: Uint8Array[] = [];
      for await (const chunk of stream) chunks.push(chunk);
      expect(chunks.length).toBeGreaterThan(1);
      expect(sha256Hex(concat(chunks))).toBe(sha256Hex(large.data));
    } finally {
      await archive.close();
    }
  });
});

describe("streaming archive reader - tar.xz", () => {
  test("streams entries and reads manifest first", async () => {
    const dir = makeTempDir("ocv-stream-tar-");
    const path = join(dir, "pack.mbsksacc");
    const extra = { path: "assets/data.bin", data: hexBytes(150_000, 5) };
    const entries = baseEntries("tar.xz", [extra]);
    await writeTarXz(path, entries);

    const archive = await openStreamingArchive(path);
    expect(archive.container).toBe("tar.xz");
    try {
      const manifest = await archive.readManifest();
      expect(manifest.container).toBe("tar.xz");
      expect(Array.from(await archive.listEntries())).toEqual(
        entries.map((e) => e.path).sort(),
      );
      const iterated = await collectArchive(archive);
      expect(iterated.size).toBe(entries.length);
      for (const entry of entries) {
        expect(sha256Hex(iterated.get(entry.path)!)).toBe(sha256Hex(entry.data));
      }
      const opened = await collect(await archive.openEntry("assets/data.bin"));
      expect(sha256Hex(opened)).toBe(sha256Hex(extra.data));
    } finally {
      await archive.close();
    }
  });

  test("streams manifest-first tar order", async () => {
    const dir = makeTempDir("ocv-stream-tar-mf-");
    const path = join(dir, "pack.mbsksacc");
    const extra = { path: "assets/first.bin", data: hexBytes(30_000, 11) };
    const entries = baseEntries("tar.xz", [extra]);
    const tar = await buildTarOrdered(entries);
    writeFileSync(path, await compressXz(tar));

    const archives = await openStreamingArchive(path);
    try {
      const manifest = await archives.readManifest();
      expect(manifest.container).toBe("tar.xz");
      const iterated = await collectArchive(archives);
      expect(iterated.size).toBe(entries.length);
      for (const entry of entries) {
        expect(sha256Hex(iterated.get(entry.path)!)).toBe(sha256Hex(entry.data));
      }
    } finally {
      await archives.close();
    }
  });

  test("legacy tar with assets before manifest spools to disk and cleans up", async () => {
    const dir = makeTempDir("ocv-stream-tar-legacy-");
    const path = join(dir, "pack.mbsksacc");
    const spoolDir = join(dir, "spool");
    const extra = { path: "assets/legacy.bin", data: hexBytes(80_000, 17) };
    const entries = baseEntries("tar.xz", [extra]);
    await writeTarXz(path, entries);

    const archive = await openStreamingArchive(path, { spoolDir });
    try {
      const manifest = await archive.readManifest();
      expect(manifest.format).toBe("mbsksacc");
      expect(readdirSync(spoolDir).some((name) => name.startsWith("mbsksacc-spool-"))).toBe(true);

      const iterated = await collectArchive(archive);
      expect(iterated.size).toBe(entries.length);
      for (const entry of entries) {
        expect(sha256Hex(iterated.get(entry.path)!)).toBe(sha256Hex(entry.data));
      }
    } finally {
      await archive.close();
    }
    expect(readdirSync(spoolDir).some((name) => name.startsWith("mbsksacc-spool-"))).toBe(false);
  });

  test("missing manifest throws 400 and cleans up spool", async () => {
    const dir = makeTempDir("ocv-stream-tar-nomanifest-");
    const path = join(dir, "pack.mbsksacc");
    const spoolDir = join(dir, "spool");
    await writeTarXz(path, [{ path: "assets/only.bin", data: hexBytes(1000, 3) }]);

    const archive = await openStreamingArchive(path, { spoolDir });
    try {
      await expectStoreError(() => archive.readManifest(), /missing required manifest\.json/);
    } finally {
      await archive.close();
    }
    if (existsSync(spoolDir)) {
      expect(readdirSync(spoolDir).some((name) => name.startsWith("mbsksacc-spool-"))).toBe(false);
    }
  });

  test("enforces maxEntries, maxEntryBytes, maxTotalBytes on tar.xz", async () => {
    const dir = makeTempDir("ocv-stream-tar-limits-");
    const path = join(dir, "pack.mbsksacc");
    const big1 = { path: "assets/a.bin", data: hexBytes(6000, 21) };
    const big2 = { path: "assets/b.bin", data: hexBytes(6000, 22) };
    const entries = baseEntries("tar.xz", [big1, big2]);
    await writeTarXz(path, entries);

    const tooMany = await openStreamingArchive(path, { limits: { maxEntries: 1 } });
    try {
      await expectStoreError(() => tooMany.readManifest(), /maxEntries/);
      await expectStoreError(() => tooMany.listEntries(), /maxEntries/);
    } finally {
      await tooMany.close();
    }

    const tooLargeEntry = await openStreamingArchive(path, { limits: { maxEntryBytes: 100 } });
    try {
      await expectStoreError(() => tooLargeEntry.readManifest(), /maxEntryBytes/);
    } finally {
      await tooLargeEntry.close();
    }

    const tooLargeTotal = await openStreamingArchive(path, { limits: { maxTotalBytes: 10_000 } });
    try {
      await expectStoreError(() => collectArchive(tooLargeTotal), /maxTotalBytes/);
    } finally {
      await tooLargeTotal.close();
    }
  });
});

describe("streaming hash helper", () => {
  test("hashFileStreaming matches sha256Hex of file bytes", async () => {
    const dir = makeTempDir("ocv-stream-hash-");
    const path = join(dir, "data.bin");
    const bytes = hexBytes(300_000, 42);
    writeFileSync(path, bytes);
    expect(await hashFileStreaming(path)).toBe(sha256Hex(bytes));
  });
});

describe("incremental JSONL parsing", () => {
  test("handles UTF-8 multibyte splits and CRLF across chunk boundaries", async () => {
    const raw = '{"text":"héllo 🚀"}\r\n{"next":2}\n';
    const bytes = encoder.encode(raw);
    async function* oneByteChunks() {
      for (const byte of bytes) yield new Uint8Array([byte]);
    }
    const lines: Array<{ line: number; raw: string }> = [];
    for await (const line of iterJsonlLines(oneByteChunks(), { source: "test.jsonl" })) {
      lines.push(line);
    }
    expect(lines).toEqual([
      { line: 1, raw: '{"text":"héllo 🚀"}' },
      { line: 2, raw: '{"next":2}' },
    ]);

    const crBytes = encoder.encode('{"a":1}\r\n{"b":2}');
    async function* splitCrlf() {
      yield crBytes.subarray(0, 8);
      yield crBytes.subarray(8);
    }
    const splitLines = [];
    for await (const line of iterJsonlLines(splitCrlf(), { source: "crlf.jsonl" })) {
      splitLines.push(line);
    }
    expect(splitLines).toEqual([
      { line: 1, raw: '{"a":1}' },
      { line: 2, raw: '{"b":2}' },
    ]);
  });

  test("caps line length with maxLineBytes", async () => {
    const bytes = encoder.encode(`{"text":"${"x".repeat(100)}"}`);
    await expectStoreError(async () => {
      for await (const _line of iterJsonlLines(bytes, { source: "long.jsonl", maxLineBytes: 50 })) {
        // unreachable
      }
    }, /maxLineBytes/);
  });

  test("streamSessionJsonl matches parseSessionJsonl and quarantines malformed lines", async () => {
    const tolerantText = `${SESSION_JSONL}{broken json\n`;
    const records: SessionStreamRecord[] = [];
    const result = await streamSessionJsonl(
      encoder.encode(tolerantText),
      "sessions/s1.jsonl",
      "tolerant",
      (record) => {
        records.push(record);
      },
    );
    expect(result.issues.some((i) => i.code === "malformed_jsonl_line")).toBe(true);
    expect(result.quarantined.length).toBe(1);
    expect(result.session?.id).toBe("s1");
    const placeholder = records.find(
      (r) => r.kind === "message" && r.message.kind === "parse_error",
    );
    expect(placeholder).toBeDefined();

    const legacy = parseSessionJsonl(encoder.encode(tolerantText), "sessions/s1.jsonl", "tolerant");
    const streamedMessages = records
      .filter((r) => r.kind === "message")
      .map((r) => (r as Extract<SessionStreamRecord, { kind: "message" }>).message);
    expect(streamedMessages.length).toBe(legacy.messages.length);
    const sessionRecord = records.find((r) => r.kind === "session");
    expect(sessionRecord && sessionRecord.kind === "session" && sessionRecord.session.id).toBe("s1");
    expect(result.eventCount).toBe(1);
    expect(result.messageCount).toBe(2);

    await expectStoreError(
      () => streamSessionJsonl(encoder.encode(tolerantText), "sessions/s1.jsonl", "strict"),
      /Invalid JSONL/,
    );
  });

  test("parseProjectsJsonlStream parses and reports issues", async () => {
    const text = `${PROJECTS_JSONL}{bad\n{"name":"missing id"}\n`;
    const tolerant = await parseProjectsJsonlStream(encoder.encode(text), "tolerant");
    expect(tolerant.projects.map((p) => p.id)).toEqual(["p1"]);
    expect(tolerant.issues.some((i) => i.code === "malformed_jsonl_line")).toBe(true);
    expect(tolerant.issues.some((i) => i.code === "invalid_project_record")).toBe(true);

    await expectStoreError(
      () => parseProjectsJsonlStream(encoder.encode(text), "strict"),
      /Invalid JSONL/,
    );

    const valid = await parseProjectsJsonlStream(encoder.encode(PROJECTS_JSONL), "tolerant");
    expect(valid.projects.length).toBe(1);
    expect(valid.issues.length).toBe(0);
    expect((JSON.parse(PROJECTS_JSONL) as JsonObject).id).toBe("p1");
  });
});

test("manifest bytes accepted by validateManifest", () => {
  const manifest = manifestFor("zip");
  const parsed = validateManifest(JSON.parse(new TextDecoder().decode(manifest)));
  expect(parsed.format).toBe("mbsksacc");
});
