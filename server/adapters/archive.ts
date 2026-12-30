import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { decodeJsonl } from "../codecs/json";
import type { ArchiveLimits, ArchiveStore, ContainerCodec } from "../core/ports";
import { ContainerRegistry, StoreError } from "../core/registry";
import type {
  AdapterDefinition,
  Capabilities,
  CanonicalEvent,
  CanonicalMessage,
  CanonicalProject,
  CanonicalSession,
  JsonObject,
  MbsksaccManifest,
  Message,
  Part,
  Project,
  Session,
  SessionEvent,
  SessionPage,
  SessionQuery,
  SourceDescriptor,
  StoredAsset,
  Transcript,
} from "../core/types";
import { extFromMime, parseTimestamp, pathBasename, sha256Hex } from "../core/util";
import { resolveArchiveLimits, validateEntryPath, validateManifest } from "../export/manifest";
import { parseSessionJsonl } from "../export/validation";
import { TarXzContainerCodec } from "../export/tar-xz-codec";
import { ZipContainerCodec } from "../export/zip-codec";

const utf8Decoder = new TextDecoder("utf-8", { fatal: true });

export const ARCHIVE_CAPABILITIES: Capabilities = {
  read: true,
  write: false,
  delete: false,
  search: true,
  subagents: true,
  toolCalls: true,
  images: true,
  events: true,
  vacuum: false,
  checkpoint: false,
  live: false,
};

function defaultContainers(): ContainerRegistry {
  const registry = new ContainerRegistry();
  registry.register(new ZipContainerCodec());
  registry.register(new TarXzContainerCodec());
  return registry;
}

function fromCanonicalProject(project: CanonicalProject): Project {
  return {
    id: project.id,
    name: project.name,
    worktree: project.worktree,
    iconColor: project.iconColor ?? null,
    createdAt: parseTimestamp(project.createdAt),
    updatedAt: parseTimestamp(project.updatedAt),
    vendorMeta: project.vendorMeta,
  };
}

function fromCanonicalSession(
  session: CanonicalSession,
  projectMap: Map<string, Project>,
): Session {
  const project = session.projectId ? projectMap.get(session.projectId) : undefined;
  return {
    id: session.id,
    projectId: session.projectId ?? null,
    parentId: session.parentId ?? null,
    parentCallId: session.parentCallId ?? null,
    relation: session.relation ?? null,
    status: session.status ?? null,
    vendor: session.vendor,
    title: session.title ?? null,
    summary: session.summary ?? null,
    directory: session.directory ?? null,
    createdAt: parseTimestamp(session.createdAt),
    updatedAt: parseTimestamp(session.updatedAt),
    sourcePath: session.sourcePath,
    vendorMeta: session.vendorMeta,
    projectName: project?.name ?? null,
    projectWorktree: project?.worktree ?? null,
  };
}

function fromCanonicalEvent(event: CanonicalEvent, fallbackSessionId: string): SessionEvent {
  return {
    id: event.id,
    sessionId: event.sessionId ?? fallbackSessionId,
    ordinal: event.ordinal,
    kind: event.kind,
    createdAt: parseTimestamp(event.createdAt),
    data: event.data,
    vendorMeta: event.vendorMeta,
  };
}

function fromCanonicalMessage(msg: CanonicalMessage, fallbackSessionId: string): Message {
  const parts: Part[] = msg.parts.map((part, idx) => ({
    ...part,
    id: typeof part.id === "string" && part.id ? part.id : `${msg.id}_prt_${idx}`,
  })) as Part[];
  return {
    id: msg.id,
    sessionId: msg.sessionId ?? fallbackSessionId,
    parentId: msg.parentId ?? null,
    ordinal: msg.ordinal,
    createdAt: parseTimestamp(msg.createdAt),
    updatedAt: parseTimestamp(msg.updatedAt),
    role: msg.role ?? null,
    kind: msg.kind,
    modelId: msg.modelId ?? null,
    providerId: msg.providerId ?? null,
    agent: msg.agent ?? null,
    usage: msg.usage ?? null,
    parts,
    vendorMeta: msg.vendorMeta,
  };
}

type ParsedSessionFile = {
  session: CanonicalSession;
  events: CanonicalEvent[];
  messages: CanonicalMessage[];
};

function parseSessionJsonlBytes(bytes: Uint8Array, expectedPath: string): ParsedSessionFile {
  const parsed = parseSessionJsonl(bytes, expectedPath, "tolerant");
  if (!parsed.session) {
    throw new StoreError(`First line of ${expectedPath} must be a canonical session record`, 400);
  }
  return { session: parsed.session, events: parsed.events, messages: parsed.messages };
}

function collectDirectoryEntries(
  rootDir: string,
  limits: Required<ArchiveLimits>,
): string[] {
  const entries: string[] = [];
  const stack: string[] = [rootDir];
  while (stack.length > 0) {
    const current = stack.pop()!;
    const names = readdirSync(current).sort();
    for (const name of names) {
      const fullPath = join(current, name);
      const stat = lstatSync(fullPath);
      if (stat.isSymbolicLink()) {
        throw new StoreError(`Directory archive contains disallowed symlink: ${name}`, 400);
      }
      if (stat.isDirectory()) {
        stack.push(fullPath);
        continue;
      }
      if (!stat.isFile()) {
        throw new StoreError(`Directory archive contains non-regular file: ${name}`, 400);
      }
      const rel = fullPath.slice(rootDir.length + 1).replace(/\\/g, "/");
      const safe = validateEntryPath(rel);
      entries.push(safe);
      if (entries.length > limits.maxEntries) {
        throw new StoreError(`Archive exceeds maxEntries limit (${limits.maxEntries})`, 400);
      }
    }
  }
  return entries.sort();
}

function extractMessageText(message: Message, scope: "all" | "user" | "assistant"): string {
  const role = (message.role ?? "").toLowerCase();
  if (scope === "user" && role !== "user") return "";
  if (scope === "assistant" && role !== "assistant") return "";
  const chunks: string[] = [];
  for (const part of message.parts) {
    const rec = part as JsonObject;
    if (typeof rec.text === "string") chunks.push(rec.text);
    else if (typeof rec.name === "string") chunks.push(rec.name);
    if (rec.input !== undefined) chunks.push(JSON.stringify(rec.input));
    if (rec.output !== undefined) chunks.push(JSON.stringify(rec.output));
  }
  return chunks.join(" ");
}

function readHeader(filePath: string): Uint8Array {
  const full = readFileSync(filePath);
  return new Uint8Array(full.buffer, full.byteOffset, Math.min(full.byteLength, 16));
}

export class ArchiveSessionStore implements ArchiveStore {
  readonly id = "archive";
  readonly label: string;
  readonly kind = "archive" as const;
  readonly source: SourceDescriptor;
  readonly capabilities: Capabilities = ARCHIVE_CAPABILITIES;

  private readonly archivePath: string;
  private readonly isDirectory: boolean;
  private readonly limits: Required<ArchiveLimits>;
  private readonly containers: ContainerRegistry;
  private rawBytes: Uint8Array | null = null;
  private codec: ContainerCodec | null = null;
  private unpackedCache: Map<string, Uint8Array> | null = null;
  private manifestCache: MbsksaccManifest | null = null;
  private projectsCache: Project[] | null = null;
  private projectMapCache: Map<string, Project> | null = null;
  private sessionCache = new Map<string, ParsedSessionFile>();

  constructor(
    source: SourceDescriptor,
    options?: { limits?: ArchiveLimits; containers?: ContainerRegistry },
  ) {
    this.source = source;
    this.archivePath = resolve(source.path);
    this.label = `Archive (${pathBasename(this.archivePath)})`;
    this.limits = resolveArchiveLimits(options?.limits);
    this.containers = options?.containers ?? defaultContainers();
    if (!existsSync(this.archivePath)) {
      throw new StoreError(`Archive not found: ${this.archivePath}`, 404);
    }
    const stat = lstatSync(this.archivePath);
    if (stat.isSymbolicLink()) {
      throw new StoreError(`Archive path must not be a symlink: ${this.archivePath}`, 400);
    }
    this.isDirectory = stat.isDirectory();
  }

  private ensureArchiveLoaded(): { bytes: Uint8Array; codec: ContainerCodec } {
    if (this.rawBytes && this.codec) {
      return { bytes: this.rawBytes, codec: this.codec };
    }
    const buf = readFileSync(this.archivePath);
    const bytes = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    const codec = this.containers.detectByMagic(bytes.subarray(0, 16));
    if (!codec) {
      throw new StoreError(`Unsupported archive container format: ${this.archivePath}`, 400);
    }
    this.rawBytes = bytes;
    this.codec = codec;
    return { bytes, codec };
  }

  private async ensureUnpacked(): Promise<Map<string, Uint8Array>> {
    if (this.unpackedCache) return this.unpackedCache;
    const { bytes, codec } = this.ensureArchiveLoaded();
    this.unpackedCache = await codec.unpack(bytes, this.limits);
    return this.unpackedCache;
  }

  async listEntries(): Promise<string[]> {
    if (this.isDirectory) {
      return collectDirectoryEntries(this.archivePath, this.limits);
    }
    const { bytes, codec } = this.ensureArchiveLoaded();
    if (codec.listEntries) {
      return await codec.listEntries(bytes, this.limits);
    }
    const map = await this.ensureUnpacked();
    return Array.from(map.keys()).sort();
  }

  async readEntry(entryPath: string): Promise<Uint8Array | null> {
    const safePath = validateEntryPath(entryPath);
    if (this.isDirectory) {
      const fullPath = resolve(this.archivePath, safePath);
      if (!fullPath.startsWith(this.archivePath + "/")) {
        throw new StoreError(`Path escapes archive directory: ${entryPath}`, 400);
      }
      if (!existsSync(fullPath)) return null;
      const stat = lstatSync(fullPath);
      if (stat.isSymbolicLink() || !stat.isFile()) {
        throw new StoreError(`Invalid directory archive entry: ${safePath}`, 400);
      }
      if (stat.size > this.limits.maxEntryBytes) {
        throw new StoreError(`Archive entry exceeds maxEntryBytes: ${safePath}`, 400);
      }
      const buf = readFileSync(fullPath);
      return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    }
    const { bytes, codec } = this.ensureArchiveLoaded();
    if (codec.readEntry) {
      return await codec.readEntry(bytes, safePath, this.limits);
    }
    const map = await this.ensureUnpacked();
    return map.get(safePath) ?? null;
  }

  async getManifest(): Promise<MbsksaccManifest> {
    if (this.manifestCache) return this.manifestCache;
    const rawBytes = await this.readEntry("manifest.json");
    if (!rawBytes) {
      throw new StoreError("Archive is missing manifest.json", 400);
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(utf8Decoder.decode(rawBytes)) as unknown;
    } catch {
      throw new StoreError("Archive manifest.json is not valid JSON", 400);
    }
    this.manifestCache = validateManifest(parsed);
    return this.manifestCache;
  }

  private async ensureProjectsLoaded(): Promise<{
    projects: Project[];
    projectMap: Map<string, Project>;
  }> {
    if (this.projectsCache && this.projectMapCache) {
      return { projects: this.projectsCache, projectMap: this.projectMapCache };
    }
    const manifest = await this.getManifest();
    const projectMap = new Map<string, Project>();
    const raw = await this.readEntry("projects.jsonl");
    if (raw && raw.byteLength > 0) {
      const items = decodeJsonl<CanonicalProject>(raw, { strict: true });
      for (const item of items) {
        const proj = fromCanonicalProject(item);
        projectMap.set(proj.id, proj);
      }
    } else {
      for (const idx of manifest.index.projects) {
        projectMap.set(idx.id, {
          id: idx.id,
          name: idx.name,
          worktree: idx.worktree,
          iconColor: null,
          createdAt: null,
          updatedAt: null,
        });
      }
    }
    this.projectMapCache = projectMap;
    this.projectsCache = Array.from(projectMap.values()).sort((a, b) =>
      a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
    );
    return { projects: this.projectsCache, projectMap };
  }

  private async loadSessionFile(sessionId: string): Promise<ParsedSessionFile | null> {
    const cached = this.sessionCache.get(sessionId);
    if (cached) return cached;
    const manifest = await this.getManifest();
    const entry = manifest.index.sessions.find((s) => s.id === sessionId);
    if (!entry) return null;
    const raw = await this.readEntry(entry.path);
    if (!raw) return null;
    const parsed = parseSessionJsonlBytes(raw, entry.path);
    this.sessionCache.set(sessionId, parsed);
    return parsed;
  }

  async listProjects(): Promise<Project[]> {
    const { projects } = await this.ensureProjectsLoaded();
    return projects;
  }

  async getProject(id: string): Promise<Project | null> {
    const { projectMap } = await this.ensureProjectsLoaded();
    return projectMap.get(id) ?? null;
  }

  async listSessions(projectId?: string): Promise<Session[]> {
    const manifest = await this.getManifest();
    const { projectMap } = await this.ensureProjectsLoaded();
    const sessions: Session[] = [];
    for (const idx of manifest.index.sessions) {
      if (projectId && idx.projectId !== projectId) continue;
      const project = idx.projectId ? projectMap.get(idx.projectId) : undefined;
      sessions.push({
        id: idx.id,
        projectId: idx.projectId,
        parentId: idx.parentId,
        title: idx.title,
        summary: null,
        directory: project?.worktree ?? null,
        vendor: idx.vendor,
        createdAt: parseTimestamp(idx.createdAt),
        updatedAt: parseTimestamp(idx.updatedAt),
        projectName: project?.name ?? null,
        projectWorktree: project?.worktree ?? null,
      });
    }
    return sessions;
  }

  async listProjectSessions(projectId: string, query: SessionQuery): Promise<SessionPage> {
    const all = await this.listSessions(projectId);
    return await this.filterAndPaginateSessions(all, query);
  }

  async searchSessions(query: SessionQuery): Promise<SessionPage> {
    const all = await this.listSessions();
    return await this.filterAndPaginateSessions(all, query);
  }

  private async filterAndPaginateSessions(
    sessions: Session[],
    query: SessionQuery,
  ): Promise<SessionPage> {
    const needle = (query.q ?? "").trim().toLowerCase();
    const scope = query.scope ?? "all";
    let filtered = sessions;
    if (needle) {
      const matched: Session[] = [];
      for (const session of sessions) {
        const titleHit =
          (session.title ?? "").toLowerCase().includes(needle) ||
          session.id.toLowerCase().includes(needle);
        if (scope === "all" && titleHit) {
          matched.push(session);
          continue;
        }
        const parsed = await this.loadSessionFile(session.id);
        if (!parsed) continue;
        const hit = parsed.messages.some((m) =>
          extractMessageText(fromCanonicalMessage(m, session.id), scope)
            .toLowerCase()
            .includes(needle),
        );
        if (hit) matched.push(session);
      }
      filtered = matched;
    }
    const sorted = [...filtered].sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
    const slice = sorted.slice(query.offset, query.offset + query.limit);
    return { total: sorted.length, sessions: slice };
  }

  async getSession(sessionId: string): Promise<Session | null> {
    const parsed = await this.loadSessionFile(sessionId);
    if (!parsed) return null;
    const { projectMap } = await this.ensureProjectsLoaded();
    return fromCanonicalSession(parsed.session, projectMap);
  }

  async getTranscript(sessionId: string): Promise<Message[]> {
    const parsed = await this.loadSessionFile(sessionId);
    if (!parsed) return [];
    return parsed.messages.map((m) => fromCanonicalMessage(m, sessionId));
  }

  async listEvents(sessionId: string): Promise<SessionEvent[]> {
    const parsed = await this.loadSessionFile(sessionId);
    if (!parsed) return [];
    return parsed.events.map((e) => fromCanonicalEvent(e, sessionId));
  }

  async listSubagents(sessionId: string): Promise<Session[]> {
    const all = await this.listSessions();
    return all.filter((s) => s.parentId === sessionId);
  }

  async getSubagents(sessionId: string): Promise<Session[]> {
    return await this.listSubagents(sessionId);
  }

  async getFullTranscript(sessionId: string): Promise<Transcript | null> {
    const session = await this.getSession(sessionId);
    if (!session) return null;
    const [events, messages, subagents] = await Promise.all([
      this.listEvents(sessionId),
      this.getTranscript(sessionId),
      this.listSubagents(sessionId),
    ]);
    return { session, events, messages, branches: [], subagents };
  }

  async getAsset(sha256: string): Promise<StoredAsset | null> {
    const normalized = sha256.toLowerCase();
    const manifest = await this.getManifest();
    const entry = manifest.index.assets.find((a) => a.sha256.toLowerCase() === normalized);
    if (!entry) return null;
    const data = await this.readEntry(entry.path);
    if (!data) return null;
    const actualHash = sha256Hex(data);
    if (actualHash !== normalized) {
      throw new StoreError(`Asset SHA-256 mismatch for ${entry.path}`, 400);
    }
    return {
      sha256: normalized,
      mime: entry.mime,
      size: data.byteLength,
      ext: extFromMime(entry.mime, entry.name ?? entry.path),
      name: entry.name ?? null,
      storagePath: entry.path,
      data,
    };
  }

  close(): void {
    this.rawBytes = null;
    this.unpackedCache = null;
    this.manifestCache = null;
    this.projectsCache = null;
    this.projectMapCache = null;
    this.sessionCache.clear();
  }
}

function isMbsksaccDirectory(dirPath: string): boolean {
  const manifestPath = join(dirPath, "manifest.json");
  if (!existsSync(manifestPath)) return false;
  try {
    const stat = lstatSync(manifestPath);
    if (stat.isSymbolicLink() || !stat.isFile()) return false;
    const raw = JSON.parse(readFileSync(manifestPath, "utf8")) as JsonObject;
    return raw.format === "mbsksacc";
  } catch {
    return false;
  }
}

export const archiveAdapter: AdapterDefinition = {
  vendor: "archive",
  label: ".mbsksacc Archive",
  kind: "archive",
  description: "Read-only viewer for .mbsksacc archives (ZIP / tar.xz) and unpacked folders",
  aliases: ["mbsksacc"],
  detect(source: SourceDescriptor): boolean {
    if (!source.path || !existsSync(source.path)) return false;
    try {
      const stat = lstatSync(source.path);
      if (stat.isSymbolicLink()) return false;
      if (stat.isDirectory()) return isMbsksaccDirectory(source.path);
      if (!stat.isFile()) return false;
      const header = readHeader(source.path);
      return defaultContainers().detectByMagic(header) !== undefined;
    } catch {
      return false;
    }
  },
  open(context): ArchiveSessionStore {
    return new ArchiveSessionStore(context.source);
  },
};
