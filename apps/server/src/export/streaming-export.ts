import {
  closeSync,
  createReadStream,
  mkdtempSync,
  openSync,
  rmSync,
  writeSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";

import {
  configure,
  Uint8ArrayReader,
  Writer,
  ZipWriter,
} from "@zip.js/zip.js";

import { encodeJsonl } from "../codecs/json";
import { collectCanonicalSessionTree } from "./canonical";
import { StoreError } from "../core/registry";
import type { SessionStore } from "../core/ports";
import { captureUserState, USER_STATE_ENTRY_PATH } from "../library/user-state";
import type {
  CanonicalProject,
  MbsksaccManifest,
  MbsksaccProfile,
  Session,
} from "../core/types";
import { slugify } from "../core/util";
import { buildManifest, MBSKSACC_EXT } from "./manifest";
import { findXzBinary } from "./tar-xz-codec";
import type { ManifestAssetIndex, ManifestSessionIndex } from "../core/types";

configure({ useWebWorkers: false });

const FIXED_ZIP_DATE = new Date("2020-01-01T00:00:00.000Z");

export type StreamingExportOptions = {
  profile?: MbsksaccProfile;
  includeSubagents?: boolean;
  lossless?: boolean;
  sessionIds?: string[];
  projectIds?: string[];
  filenameStem?: string;
};

export type StreamingExportResult = {
  filePath: string;
  filename: string;
  manifest: MbsksaccManifest;
  cleanup: () => void;
};

interface EntryWriter {
  addEntry(path: string, data: Uint8Array, compress: boolean): Promise<void>;
  close(): Promise<void>;
}

class FsZipWriter extends Writer<null> {
  private readonly fd: number;

  constructor(filePath: string) {
    super();
    this.fd = openSync(filePath, "w");
    this.size = 0;
  }

  writeUint8Array(array: Uint8Array): void {
    if (array.byteLength === 0) return;
    writeSync(this.fd, array);
    this.size += array.byteLength;
  }

  getData(): null {
    return null;
  }

  closeFd(): void {
    closeSync(this.fd);
  }
}

class ZipFileEntryWriter implements EntryWriter {
  private readonly zip: ZipWriter<null>;
  private readonly raw: FsZipWriter;

  constructor(filePath: string) {
    this.raw = new FsZipWriter(filePath);
    this.zip = new ZipWriter(this.raw, { zip64: true });
  }

  async addEntry(path: string, data: Uint8Array, compress: boolean): Promise<void> {
    await this.zip.add(path, new Uint8ArrayReader(data), {
      level: compress ? 6 : 0,
      zip64: true,
      lastModDate: FIXED_ZIP_DATE,
      useUnicodeFileNames: true,
      unixMode: 0o100644,
    });
  }

  async close(): Promise<void> {
    try {
      await this.zip.close();
    } finally {
      this.raw.closeFd();
    }
  }
}

function writeOctal(buffer: Uint8Array, offset: number, length: number, value: number): void {
  const text = value.toString(8).padStart(length - 1, "0").slice(0, length - 1);
  buffer.set(new TextEncoder().encode(text), offset);
  buffer[offset + length - 1] = 0;
}

function buildTarHeader(name: string, size: number): Uint8Array {
  const header = new Uint8Array(512);
  const encoder = new TextEncoder();
  const shortName = name.slice(0, 100);
  header.set(encoder.encode(shortName), 0);
  header.set(encoder.encode("0000644\0"), 100);
  header.set(encoder.encode("0000000\0"), 108);
  header.set(encoder.encode("0000000\0"), 116);
  writeOctal(header, 124, 12, size);
  writeOctal(header, 136, 12, 0);
  for (let i = 148; i < 156; i += 1) header[i] = 0x20;
  header[156] = 0x30;
  header.set(encoder.encode("ustar"), 257);
  header.set(encoder.encode("00"), 263);
  let checksum = 0;
  for (const byte of header) checksum += byte;
  const checksumText = checksum.toString(8).padStart(6, "0").slice(0, 6);
  header.set(encoder.encode(`${checksumText}\0 `), 148);
  return header;
}

class TarXzFileEntryWriter implements EntryWriter {
  private readonly proc!: {
    stdin: {
      write(chunk: Uint8Array): Promise<number> | number;
      flush(): Promise<number>;
      end(): void;
    };
    stdout: ReadableStream<Uint8Array>;
    stderr: ReadableStream<Uint8Array>;
    exited: Promise<number>;
  };
  private readonly stderrPromise: Promise<string>;
  private readonly outputPromise: Promise<void>;
  private readonly fd!: number;
  private closed = false;

  constructor(filePath: string) {
    const xzPath = findXzBinary();
    if (!xzPath) {
      throw new StoreError("xz binary not found for compact preset export", 500);
    }
    this.fd = openSync(filePath, "w");
    this.proc = Bun.spawn([xzPath, "-9e", "-c"], {
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
    }) as unknown as typeof this.proc;
    this.stderrPromise = new Response(this.proc.stderr).text();
    this.outputPromise = (async () => {
      const reader = this.proc.stdout.getReader();
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value && value.byteLength) writeSync(this.fd, value);
        }
      } finally {
        reader.releaseLock();
        closeSync(this.fd);
      }
    })();
  }

  private async write(chunk: Uint8Array): Promise<void> {
    if (!chunk.byteLength) return;
    await this.proc.stdin.write(chunk);
    await this.proc.stdin.flush();
  }

  async addEntry(path: string, data: Uint8Array, _compress: boolean): Promise<void> {
    await this.write(buildTarHeader(path, data.byteLength));
    const chunkSize = 1024 * 1024;
    for (let offset = 0; offset < data.byteLength; offset += chunkSize) {
      await this.write(data.subarray(offset, Math.min(data.byteLength, offset + chunkSize)));
    }
    const remainder = data.byteLength % 512;
    if (remainder !== 0) {
      await this.write(new Uint8Array(512 - remainder));
    }
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    await this.write(new Uint8Array(1024));
    try {
      this.proc.stdin.end();
    } catch {
      /* ignore */
    }
    const [exitCode, stderr] = await Promise.all([
      this.proc.exited,
      this.stderrPromise,
      this.outputPromise,
    ]);
    if (exitCode !== 0) {
      throw new StoreError(`xz compression failed (exit ${exitCode}): ${stderr.trim()}`, 500);
    }
  }
}

function createEntryWriter(profile: MbsksaccProfile, filePath: string): EntryWriter {
  return profile === "compact"
    ? new TarXzFileEntryWriter(filePath)
    : new ZipFileEntryWriter(filePath);
}

async function listRootSessionIds(
  store: SessionStore,
  options: StreamingExportOptions,
): Promise<string[]> {
  if (options.sessionIds?.length) {
    return Array.from(new Set(options.sessionIds));
  }
  if (store.listAllSessions) {
    const all = await store.listAllSessions({
      includeHidden: true,
      includeTrashed: true,
      includePurged: false,
    });
    return all
      .filter((session) => !session.parentId)
      .filter(
        (session) =>
          !options.projectIds?.length ||
          (session.projectId && options.projectIds.includes(session.projectId)),
      )
      .map((session) => session.id);
  }
  let sessions: Session[] = store.listSessions ? await store.listSessions() : [];
  if (!sessions.length && store.listProjects && store.listProjectSessions) {
    for (const project of await store.listProjects()) {
      const page = await store.listProjectSessions(project.id, {
        page: 1,
        limit: 100000,
        offset: 0,
      });
      sessions = sessions.concat(page.sessions);
    }
  }
  if (!sessions.length) {
    const projects = store.listProjects ? await store.listProjects() : [];
    for (const project of projects) {
      const page = store.listProjectSessions
        ? await store.listProjectSessions(project.id, { page: 1, limit: 100000, offset: 0 })
        : { sessions: [] };
      sessions.push(...page.sessions);
    }
  }
  const projectFilter = options.projectIds?.length ? new Set(options.projectIds) : null;
  const roots = sessions
    .filter((session) => !session.parentId)
    .filter((session) => !projectFilter || (session.projectId && projectFilter.has(session.projectId)));
  return roots.map((session) => session.id);
}

export async function exportStoreStreaming(
  store: SessionStore,
  options: StreamingExportOptions = {},
): Promise<StreamingExportResult> {
  const profile = options.profile ?? "readable";
  const includeSubagents = options.includeSubagents !== false;
  const lossless = options.lossless === true;
  const tempDir = mkdtempSync(join(tmpdir(), "ocv-export-"));
  const filePath = join(tempDir, "export.mbsksacc");
  const cleanup = () => {
    try {
      rmSync(tempDir, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  };
  let writer: EntryWriter | null = null;
  try {
    writer = createEntryWriter(profile, filePath);
    const rootIds = await listRootSessionIds(store, options);
    const seenSessions = new Set<string>();
    const usedStems = new Set<string>();
    const assetShas = new Set<string>();
    const assetIndices: ManifestAssetIndex[] = [];
    const sessionIndices: ManifestSessionIndex[] = [];
    const projectMap = new Map<string, CanonicalProject>();
    const projectSessionCounts = new Map<string, number>();
    const vendors = new Set<string>();

    for (const rootId of rootIds) {
      let tree;
      try {
        tree = await collectCanonicalSessionTree(store, rootId, {
          includeSubagents,
          lossless,
        });
      } catch (error) {
        if (error instanceof StoreError && error.status === 404) continue;
        if (error instanceof StoreError && error.message.startsWith("Session not found")) continue;
        throw error;
      }
      for (const project of tree.projects) {
        if (!projectMap.has(project.id)) projectMap.set(project.id, project);
      }
      const entries = [...tree.entries].sort((a, b) =>
        a.session.id < b.session.id ? -1 : a.session.id > b.session.id ? 1 : 0,
      );
      for (const entry of entries) {
        if (seenSessions.has(entry.session.id)) continue;
        seenSessions.add(entry.session.id);
        vendors.add(entry.session.vendor);
        if (entry.session.projectId) {
          projectSessionCounts.set(
            entry.session.projectId,
            (projectSessionCounts.get(entry.session.projectId) ?? 0) + 1,
          );
        }
        const stemBase = entry.session.id.replace(/[^a-zA-Z0-9._-]+/g, "_").slice(0, 80) || "session";
        let stem = stemBase;
        let suffix = 1;
        while (usedStems.has(stem)) {
          suffix += 1;
          stem = `${stemBase}-${suffix}`;
        }
        usedStems.add(stem);
        const entryPath = `sessions/${stem}.jsonl`;
        const data = encodeJsonl([entry.session, ...entry.events, ...entry.messages]);
        await writer.addEntry(entryPath, data, true);
        sessionIndices.push({
          id: entry.session.id,
          projectId: entry.session.projectId,
          parentId: entry.session.parentId,
          title: entry.session.title,
          vendor: entry.session.vendor,
          path: entryPath,
          messageCount: entry.messages.length,
          eventCount: entry.events.length,
          createdAt: entry.session.createdAt,
          updatedAt: entry.session.updatedAt,
        });
      }
      for (const [sha, asset] of [...tree.assets.entries()].sort((a, b) =>
        a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0,
      )) {
        const normalizedSha = sha.toLowerCase();
        if (assetShas.has(normalizedSha)) continue;
        assetShas.add(normalizedSha);
        const path = `assets/${normalizedSha}.${asset.ext || "bin"}`;
        await writer.addEntry(path, asset.data, false);
        assetIndices.push({
          sha256: normalizedSha,
          path,
          mime: asset.mime,
          size: asset.data.byteLength,
          name: asset.name,
        });
      }
    }

    const sortedProjects = [...projectMap.values()].sort((a, b) =>
      a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
    );
    const projectIndices = sortedProjects.map((project) => ({
      id: project.id,
      name: project.name,
      worktree: project.worktree,
      sessionCount: projectSessionCounts.get(project.id) ?? 0,
    }));
    await writer.addEntry(
      "projects.jsonl",
      encodeJsonl(sortedProjects),
      true,
    );
    if (!options.sessionIds?.length) {
      const userState = await captureUserState(store);
      if (userState) {
        await writer.addEntry(
          USER_STATE_ENTRY_PATH,
          new TextEncoder().encode(JSON.stringify(userState, null, 2)),
          true,
        );
      }
    }
    const manifest = buildManifest({
      profile,
      container: profile === "compact" ? "tar.xz" : "zip",
      scope: options.sessionIds?.length ? "session" : "library",
      vendors: Array.from(vendors),
      sourceKind: store.source.kind,
      projects: projectIndices,
      sessions: sessionIndices,
      assets: assetIndices,
    });
    await writer.addEntry(
      "manifest.json",
      new TextEncoder().encode(JSON.stringify(manifest, null, 2)),
      true,
    );
    await writer.close();
    writer = null;
    const stem =
      options.filenameStem ??
      (options.sessionIds?.length === 1
        ? sessionIndices[0]?.title ?? sessionIndices[0]?.id ?? "session"
        : "library-export");
    return {
      filePath,
      filename: `${slugify(stem)}${MBSKSACC_EXT}`,
      manifest,
      cleanup,
    };
  } catch (error) {
    try {
      if (writer) await writer.close().catch(() => undefined);
    } catch {
      /* ignore */
    }
    cleanup();
    throw error;
  }
}

export async function exportSessionStreaming(
  store: SessionStore,
  sessionId: string,
  options: StreamingExportOptions = {},
): Promise<StreamingExportResult> {
  return exportStoreStreaming(store, { ...options, sessionIds: [sessionId] });
}

export function streamExportedFile(
  exported: Pick<StreamingExportResult, "filePath" | "cleanup">,
): ReadableStream<Uint8Array> {
  const nodeStream = createReadStream(exported.filePath);
  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    exported.cleanup();
  };
  nodeStream.on("close", cleanup);
  nodeStream.on("error", cleanup);
  return Readable.toWeb(nodeStream) as unknown as ReadableStream<Uint8Array>;
}
