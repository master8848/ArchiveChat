import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { ArchiveSessionStore } from "../adapters/archive";
import type {
  ArchiveLimits,
  ArchiveStore,
  DecodeOptions,
  DecodedPack,
  ImportValidationMode,
  Importer,
  LibraryStore,
} from "../core/ports";
import { ContainerRegistry, StoreError } from "../core/registry";
import type {
  CanonicalEvent,
  CanonicalMessage,
  CanonicalProject,
  CanonicalSession,
  JsonObject,
  LibraryPackRecord,
  MbsksaccContainer,
  MbsksaccManifest,
  ValidationIssue,
} from "../core/types";
import { extFromMime, sha256Hex } from "../core/util";
import { MAX_USER_STATE_BYTES, USER_STATE_ENTRY_PATH } from "../library/user-state";
import { resolveArchiveLimits, validateEntryPath, validateManifest } from "./manifest";
import { parseProjectsJsonl, parseSessionJsonl, resolveValidationMode } from "./validation";
import { TarXzContainerCodec } from "./tar-xz-codec";
import { ZipContainerCodec } from "./zip-codec";

const utf8Decoder = new TextDecoder("utf-8", { fatal: true });

function defaultContainers(): ContainerRegistry {
  const registry = new ContainerRegistry();
  registry.register(new ZipContainerCodec());
  registry.register(new TarXzContainerCodec());
  return registry;
}

function parseAssetHashFromPath(entryPath: string): string | null {
  const match = entryPath.match(/^assets\/([a-f0-9]{64})\.[a-z0-9]+$/i);
  return match ? match[1].toLowerCase() : null;
}

function decodeProjects(
  entries: Map<string, Uint8Array>,
  mode: ImportValidationMode,
  issues: ValidationIssue[],
): CanonicalProject[] {
  const raw = entries.get("projects.jsonl");
  if (!raw || raw.byteLength === 0) return [];
  const parsed = parseProjectsJsonl(raw, mode);
  issues.push(...parsed.issues);
  return parsed.projects;
}

function decodeSessions(
  entries: Map<string, Uint8Array>,
  manifest: MbsksaccManifest,
  mode: ImportValidationMode,
  issues: ValidationIssue[],
): {
  sessions: DecodedPack["sessions"];
  totalMessages: number;
  totalEvents: number;
} {
  const sessions: DecodedPack["sessions"] = new Map();
  let totalMessages = 0;
  let totalEvents = 0;
  const sessionPaths = Array.from(entries.keys())
    .filter((p) => p.startsWith("sessions/") && p.endsWith(".jsonl"))
    .sort();
  const indexedPaths = new Set(manifest.index.sessions.map((s) => s.path));

  for (const path of indexedPaths) {
    if (entries.has(path)) continue;
    if (mode === "strict") {
      throw new StoreError(`Manifest references missing session file: ${path}`, 400);
    }
    issues.push({
      severity: "warning",
      code: "missing_session_file",
      message: `Manifest references missing session file: ${path}`,
      entry: path,
    });
  }

  for (const path of sessionPaths) {
    const bytes = entries.get(path)!;
    const parsed = parseSessionJsonl(bytes, path, mode);
    issues.push(...parsed.issues);
    if (sessions.has(parsed.session.id)) {
      throw new StoreError(`Duplicate session ID in archive: ${parsed.session.id}`, 400);
    }
    sessions.set(parsed.session.id, {
      session: parsed.session,
      events: parsed.events,
      messages: parsed.messages,
    });
    totalMessages += parsed.messages.length;
    totalEvents += parsed.events.length;
  }

  return { sessions, totalMessages, totalEvents };
}

function decodeAssets(
  entries: Map<string, Uint8Array>,
  manifest: MbsksaccManifest,
  mode: ImportValidationMode,
  issues: ValidationIssue[],
): DecodedPack["assets"] {
  const assetIndexByPath = new Map(manifest.index.assets.map((a) => [a.path, a]));
  const assets: DecodedPack["assets"] = new Map();
  for (const idx of manifest.index.assets) {
    if (entries.has(idx.path)) continue;
    if (mode === "strict") {
      throw new StoreError(`Manifest references missing asset file: ${idx.path}`, 400);
    }
    issues.push({
      severity: "warning",
      code: "missing_asset",
      message: `Missing asset ${idx.path}; a placeholder will be shown`,
      entry: idx.path,
    });
  }
  for (const [path, data] of entries.entries()) {
    if (!path.startsWith("assets/")) continue;
    const pathHash = parseAssetHashFromPath(path);
    const indexed = assetIndexByPath.get(path);
    const actualHash = sha256Hex(data);
    const mismatch = (pathHash && actualHash !== pathHash) ||
      (indexed && actualHash !== indexed.sha256.toLowerCase());
    if (mismatch) {
      if (mode === "strict") {
        throw new StoreError(
          indexed
            ? `Asset SHA-256 does not match manifest for ${path}`
            : `Asset SHA-256 mismatch for ${path}`,
          400,
        );
      }
      issues.push({
        severity: "warning",
        code: "asset_hash_mismatch",
        message: `Skipped corrupt asset ${path}`,
        entry: path,
      });
      continue;
    }
    const mime = indexed?.mime ?? "application/octet-stream";
    const name = indexed?.name ?? null;
    const ext = extFromMime(mime, name ?? path);
    assets.set(actualHash, { data, mime, ext, name });
  }
  return assets;
}

function checkCountMismatch(
  label: string,
  expected: number | undefined,
  actual: number,
  mode: ImportValidationMode,
  issues: ValidationIssue[],
): void {
  if (expected === undefined || expected === actual) return;
  if (mode === "strict") {
    throw new StoreError(`${label} mismatch: manifest=${expected}, actual=${actual}`, 400);
  }
  issues.push({
    severity: "warning",
    code: "count_mismatch",
    message: `${label} mismatch: manifest=${expected}, actual=${actual}`,
  });
}

function assembleDecodedPack(
  entries: Map<string, Uint8Array>,
  rawHash: string,
  byteSize: number,
  mode: ImportValidationMode,
): DecodedPack {
  const issues: ValidationIssue[] = [];
  for (const path of entries.keys()) validateEntryPath(path);
  const manifestBytes = entries.get("manifest.json");
  if (!manifestBytes) throw new StoreError("Archive is missing required manifest.json", 400);
  let rawManifest: unknown;
  try {
    rawManifest = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(manifestBytes));
  } catch {
    throw new StoreError("Archive manifest.json is not valid JSON", 400);
  }
  const manifest = validateManifest(rawManifest);
  const projects = decodeProjects(entries, mode, issues);
  const { sessions, totalMessages, totalEvents } = decodeSessions(entries, manifest, mode, issues);
  const assets = decodeAssets(entries, manifest, mode, issues);
  checkCountMismatch("Project count", manifest.counts.projects, projects.length, mode, issues);
  checkCountMismatch("Session count", manifest.counts.sessions, sessions.size, mode, issues);
  checkCountMismatch("Message count", manifest.counts.messages, totalMessages, mode, issues);
  if (manifest.counts.events !== undefined) {
    checkCountMismatch("Event count", manifest.counts.events, totalEvents, mode, issues);
  }
  checkCountMismatch("Asset count", manifest.counts.assets, assets.size, mode, issues);
  let userState: JsonObject | null = null;
  const userStateBytes = entries.get(USER_STATE_ENTRY_PATH);
  if (userStateBytes) {
    if (userStateBytes.byteLength > MAX_USER_STATE_BYTES) {
      issues.push({
        severity: "warning",
        code: "user_state_too_large",
        message: `Skipped ${USER_STATE_ENTRY_PATH}: exceeds ${MAX_USER_STATE_BYTES} bytes`,
        entry: USER_STATE_ENTRY_PATH,
      });
    } else {
      try {
        const parsed = JSON.parse(utf8Decoder.decode(userStateBytes)) as unknown;
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          userState = parsed as JsonObject;
        } else {
          issues.push({
            severity: "warning",
            code: "invalid_user_state",
            message: "Skipped user-state.json: not a JSON object",
            entry: USER_STATE_ENTRY_PATH,
          });
        }
      } catch (error) {
        issues.push({
          severity: "warning",
          code: "invalid_user_state",
          message: `Skipped malformed user-state.json: ${error instanceof Error ? error.message : String(error)}`,
          entry: USER_STATE_ENTRY_PATH,
        });
      }
    }
  }
  return {
    manifest,
    projects,
    sessions,
    assets,
    rawHash,
    byteSize,
    warnings: issues,
    ...(userState ? { userState } : {}),
  };
}

function readDirectoryEntries(
  dirPath: string,
  limits: Required<ArchiveLimits>,
): { entries: Map<string, Uint8Array>; totalBytes: number } {
  const root = resolve(dirPath);
  if (!existsSync(root)) {
    throw new StoreError(`Archive directory not found: ${root}`, 404);
  }
  const rootStat = lstatSync(root);
  if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) {
    throw new StoreError(`Path is not a regular directory: ${root}`, 400);
  }

  const entries = new Map<string, Uint8Array>();
  const stack: string[] = [root];
  let totalBytes = 0;

  while (stack.length > 0) {
    const current = stack.pop()!;
    for (const name of readdirSync(current).sort()) {
      const fullPath = join(current, name);
      const stat = lstatSync(fullPath);
      if (stat.isSymbolicLink()) {
        throw new StoreError(`Archive directory contains disallowed symlink: ${name}`, 400);
      }
      if (stat.isDirectory()) {
        stack.push(fullPath);
        continue;
      }
      if (!stat.isFile()) {
        throw new StoreError(`Archive directory contains non-regular file: ${name}`, 400);
      }
      const rel = fullPath.slice(root.length + 1).replace(/\\/g, "/");
      const safePath = validateEntryPath(rel);
      if (entries.size + 1 > limits.maxEntries) {
        throw new StoreError(`Archive exceeds maxEntries limit (${limits.maxEntries})`, 400);
      }
      if (stat.size > limits.maxEntryBytes) {
        throw new StoreError(
          `Archive entry exceeds maxEntryBytes (${limits.maxEntryBytes}): ${safePath}`,
          400,
        );
      }
      totalBytes += stat.size;
      if (totalBytes > limits.maxTotalBytes) {
        throw new StoreError(`Archive exceeds maxTotalBytes limit (${limits.maxTotalBytes})`, 400);
      }
      const buf = readFileSync(fullPath);
      entries.set(safePath, new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength));
    }
  }

  return { entries, totalBytes };
}

export class MbsksaccImporter implements Importer {
  private readonly containers: ContainerRegistry;

  constructor(containers?: ContainerRegistry) {
    this.containers = containers ?? defaultContainers();
  }

  detectContainer(header: Uint8Array): MbsksaccContainer | null {
    return this.containers.detectByMagic(header)?.container ?? null;
  }

  validateManifest(raw: unknown): MbsksaccManifest {
    return validateManifest(raw);
  }

  async decodeBytes(
    bytes: Uint8Array,
    limits?: ArchiveLimits,
    options?: DecodeOptions,
  ): Promise<DecodedPack> {
    const codec = this.containers.detectByMagic(bytes.subarray(0, 16));
    if (!codec) {
      throw new StoreError("Unsupported or unrecognized .mbsksacc container header", 400);
    }
    const entries = await codec.unpack(bytes, limits);
    const rawHash = sha256Hex(bytes);
    return assembleDecodedPack(entries, rawHash, bytes.byteLength, resolveValidationMode(options));
  }

  async decodeDirectory(
    dirPath: string,
    limits?: ArchiveLimits,
    options?: DecodeOptions,
  ): Promise<DecodedPack> {
    const resolved = resolveArchiveLimits(limits);
    const { entries, totalBytes } = readDirectoryEntries(dirPath, resolved);
    const sortedPaths = Array.from(entries.keys()).sort();
    const manifestHashParts: string[] = [];
    for (const path of sortedPaths) {
      manifestHashParts.push(`${path}:${sha256Hex(entries.get(path)!)}`);
    }
    const rawHash = sha256Hex(manifestHashParts.join("\n"));
    return assembleDecodedPack(
      entries,
      rawHash,
      totalBytes,
      resolveValidationMode(options),
    );
  }

  async openArchive(path: string, limits?: ArchiveLimits): Promise<ArchiveStore> {
    const store = new ArchiveSessionStore(
      { kind: "archive", path: resolve(path) },
      { limits, containers: this.containers },
    );
    await store.getManifest();
    return store;
  }

  async importBytes(
    bytes: Uint8Array,
    filename: string,
    library: LibraryStore,
    limits?: ArchiveLimits,
    options?: DecodeOptions,
  ): Promise<{ pack: LibraryPackRecord; deduplicated: boolean }> {
    const decoded = await this.decodeBytes(bytes, limits, options);
    return await library.importDecodedPack(decoded, filename, {
      importedFrom: "bytes",
      container: decoded.manifest.container,
    });
  }

  async importPath(
    filePath: string,
    library: LibraryStore,
    limits?: ArchiveLimits,
    options?: DecodeOptions,
  ): Promise<{ pack: LibraryPackRecord; deduplicated: boolean }> {
    const resolvedPath = resolve(filePath);
    if (!existsSync(resolvedPath)) {
      throw new StoreError(`File not found: ${resolvedPath}`, 404);
    }
    const stat = lstatSync(resolvedPath);
    if (stat.isSymbolicLink()) {
      throw new StoreError(`Refusing to import symlink: ${resolvedPath}`, 400);
    }
    const filename = resolvedPath.split(/[\\/]/).pop() ?? "archive.mbsksacc";
    if (stat.isDirectory()) {
      const decoded = await this.decodeDirectory(resolvedPath, limits, options);
      return await library.importDecodedPack(decoded, filename, {
        importedFrom: "directory",
        sourcePath: resolvedPath,
      });
    }
    const buf = readFileSync(resolvedPath);
    const bytes = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    const decoded = await this.decodeBytes(bytes, limits, options);
    return await library.importDecodedPack(decoded, filename, {
      importedFrom: "file",
      sourcePath: resolvedPath,
    });
  }
}

export function createImporter(containers?: ContainerRegistry): MbsksaccImporter {
  return new MbsksaccImporter(containers);
}
