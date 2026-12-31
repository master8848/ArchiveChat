import {
  existsSync,
  lstatSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { applyCleanupToPack, repackDecodedPack } from "../cleanup";
import type { CanonicalExporter } from "../core/export";
import { createExporter } from "../core/export";
import type { ArchiveLimits, DecodeOptions, DecodedPack, LibraryStore, Importer } from "../core/ports";
import { StoreError } from "../core/registry";
import type {
  CleanupRules,
  CleanupTransformSummary,
  LibraryPackRecord,
  MbsksaccProfile,
  SessionStore,
  ValidationIssue,
} from "../core/types";
import { newId } from "../core/util";
import {
  decryptBytes,
  decryptFile,
  isEncryptedBackup,
  isEncryptedBackupFile,
  validateBackupPassword,
} from "../export/encrypted-backup";
import { createImporter } from "../export/importer";
import { MBSKSACC_EXT } from "../export/manifest";
import { hashFileStreaming, openStreamingArchive } from "../export/streaming";
import { importStreamingArchivePath } from "./archive-stream-import";

export type ImportPreview = {
  filename: string;
  rawHash: string;
  byteSize: number;
  manifest: DecodedPack["manifest"];
  counts: {
    projects: number;
    sessions: number;
    messages: number;
    events: number;
    assets: number;
  };
  warnings: ValidationIssue[];
  deduplicated: boolean;
  existingPackId: string | null;
};

export type ImportResult = {
  pack: LibraryPackRecord;
  deduplicated: boolean;
  warnings: ValidationIssue[];
  cleanup?: CleanupTransformSummary;
};

export type CleanupExportOptions = {
  profile?: MbsksaccProfile;
  rules?: CleanupRules;
  presetId?: string;
  presetName?: string;
  presetVersion?: number;
  includeSubagents?: boolean;
  validationMode?: "tolerant" | "strict";
  tagMap?: Map<string, string[]>;
  filename?: string;
};

export type CleanupExportResult = {
  bytes: Uint8Array;
  filename: string;
  manifest: DecodedPack["manifest"];
  summary?: CleanupTransformSummary;
  preview?: {
    before: { sessions: number; messages: number; events: number; assets: number; bytes: number };
    after: { sessions: number; messages: number; events: number; assets: number; bytes: number };
    removed: Record<string, number>;
    operations: string[];
  };
  warnings: ValidationIssue[];
  rawHash: string;
};

function countManifestMessages(pack: DecodedPack): number {
  let total = 0;
  for (const entry of pack.sessions.values()) total += entry.messages.length;
  return total;
}

function packSummary(pack: DecodedPack): { projects: number; sessions: number; messages: number; events: number; assets: number } {
  let events = 0;
  for (const entry of pack.sessions.values()) events += entry.events.length;
  return {
    projects: pack.projects.length,
    sessions: pack.sessions.size,
    messages: countManifestMessages(pack),
    events,
    assets: pack.assets.size,
  };
}

export class ArchiveManager {
  readonly store: LibraryStore;
  readonly importer: Importer;
  readonly exporter: CanonicalExporter;
  private readonly limits?: ArchiveLimits;

  constructor(options: {
    store: LibraryStore;
    importer?: Importer;
    exporter?: CanonicalExporter;
    limits?: ArchiveLimits;
  }) {
    this.store = options.store;
    this.importer = options.importer ?? createImporter();
    this.exporter = options.exporter ?? createExporter();
    this.limits = options.limits;
  }

  async previewBytes(
    bytes: Uint8Array,
    filename = "archive.mbsksacc",
    mode: "tolerant" | "strict" = "tolerant",
    password?: string,
  ): Promise<ImportPreview> {
    if (isEncryptedBackup(bytes)) {
      const validated = validateBackupPassword(password);
      const decrypted = await decryptBytes(bytes, validated);
      return this.previewBytes(decrypted, filename, mode);
    }
    const options: DecodeOptions = { validationMode: mode };
    const decoded = await this.importer.decodeBytes(bytes, this.limits, options);
    const existing = await this.store.findPackByHash(decoded.rawHash);
    return {
      filename,
      rawHash: decoded.rawHash,
      byteSize: decoded.byteSize,
      manifest: decoded.manifest,
      counts: packSummary(decoded),
      warnings: decoded.warnings ?? [],
      deduplicated: Boolean(existing),
      existingPackId: existing?.id ?? null,
    };
  }

  async previewPath(
    path: string,
    mode: "tolerant" | "strict" = "tolerant",
    password?: string,
  ): Promise<ImportPreview> {
    const resolved = resolve(path);
    if (!existsSync(resolved)) throw new StoreError(`Archive path not found: ${resolved}`, 404);
    if (lstatSync(resolved).isSymbolicLink()) {
      throw new StoreError(`Refusing to open symlink archive path: ${resolved}`, 400);
    }
    const stat = statSync(resolved);
    if (stat.isFile() && isEncryptedBackupFile(resolved)) {
      const validated = validateBackupPassword(password);
      const tempDir = mkdtempSync(join(tmpdir(), "ocv-decrypt-preview-"));
      const originalName = resolved.split(/[\\/]/).pop() ?? "archive.mbsksacc";
      const decryptedName =
        originalName.replace(/\.(enc|acbk)$/i, "") || "archive.mbsksacc";
      const tempPath = join(tempDir, decryptedName);
      try {
        await decryptFile(resolved, tempPath, validated);
        const preview = await this.previewPath(tempPath, mode);
        return { ...preview, filename: originalName };
      } finally {
        rmSync(tempDir, { recursive: true, force: true });
      }
    }
    const options: DecodeOptions = { validationMode: mode };
    if (stat.isFile()) {
      const rawHash = await hashFileStreaming(resolved);
      const existing = await this.store.findPackByHash(rawHash);
      const archive = await openStreamingArchive(resolved, { limits: this.limits });
      try {
        const manifest = await archive.readManifest();
        return {
          filename: resolved.split(/[\\/]/).pop() ?? "archive.mbsksacc",
          rawHash,
          byteSize: stat.size,
          manifest,
          counts: {
            projects: manifest.counts.projects ?? 0,
            sessions: manifest.counts.sessions ?? 0,
            messages: manifest.counts.messages ?? 0,
            events: manifest.counts.events ?? 0,
            assets: manifest.counts.assets ?? 0,
          },
          warnings: [],
          deduplicated: Boolean(existing),
          existingPackId: existing?.id ?? null,
        };
      } finally {
        await archive.close().catch(() => undefined);
      }
    }
    const decoded = stat.isDirectory()
      ? await this.importer.decodeDirectory(resolved, this.limits, options)
      : await this.importer.decodeBytes(readFileSync(resolved), this.limits, options);
    const existing = await this.store.findPackByHash(decoded.rawHash);
    return {
      filename: resolved.split(/[\\/]/).pop() ?? "archive.mbsksacc",
      rawHash: decoded.rawHash,
      byteSize: decoded.byteSize,
      manifest: decoded.manifest,
      counts: packSummary(decoded),
      warnings: decoded.warnings ?? [],
      deduplicated: Boolean(existing),
      existingPackId: existing?.id ?? null,
    };
  }

  private async persistDecoded(
    decoded: DecodedPack,
    filename: string,
    sourceMeta: Record<string, unknown>,
    warnings: ValidationIssue[],
  ): Promise<ImportResult> {
    const imported = await this.store.importDecodedPack(
      decoded,
      filename,
      sourceMeta as Record<string, never>,
    );
    let cleanup: CleanupTransformSummary | undefined;
    if (decoded.manifest.cleanup && !imported.deduplicated) {
      cleanup = decoded.manifest.cleanup;
    }
    return { pack: imported.pack, deduplicated: imported.deduplicated, warnings, cleanup };
  }

  async importBytes(
    bytes: Uint8Array,
    filename = "archive.mbsksacc",
    options: {
      validationMode?: "tolerant" | "strict";
      origin?: string;
      profile?: MbsksaccProfile;
      password?: string;
    } = {},
  ): Promise<ImportResult> {
    if (isEncryptedBackup(bytes)) {
      const validated = validateBackupPassword(options.password);
      const decrypted = await decryptBytes(bytes, validated);
      const { password: _password, ...rest } = options;
      return this.importBytes(decrypted, filename, rest);
    }
    const mode = options.validationMode ?? "tolerant";
    if (
      this.store.beginImport &&
      this.store.appendImportSession &&
      this.store.finalizeImport
    ) {
      const tempDir = mkdtempSync(join(tmpdir(), "ocv-archive-upload-"));
      const tempPath = join(tempDir, filename.replace(/[\\/]/g, "_") || "archive.mbsksacc");
      try {
        writeFileSync(tempPath, bytes);
        return await importStreamingArchivePath(this.store, tempPath, filename, {
          validationMode: mode,
          origin: options.origin ?? "import",
        });
      } finally {
        try {
          unlinkSync(tempPath);
        } catch {
          /* ignore */
        }
        try {
          rmSync(tempDir, { recursive: true, force: true });
        } catch {
          /* ignore */
        }
      }
    }
    const decoded = await this.importer.decodeBytes(bytes, this.limits, { validationMode: mode });
    const savedBytes = bytes.byteLength;
    return this.persistDecoded(
      { ...decoded, byteSize: savedBytes },
      filename,
      {
        origin: options.origin ?? "import",
        importedFrom: "upload",
        filename,
        validationMode: mode,
        profile: options.profile ?? decoded.manifest.profile,
      },
      decoded.warnings ?? [],
    );
  }

  async importPath(
    path: string,
    options: {
      validationMode?: "tolerant" | "strict";
      origin?: string;
      password?: string;
    } = {},
  ): Promise<ImportResult> {
    const resolved = resolve(path);
    if (!existsSync(resolved)) throw new StoreError(`Archive path not found: ${resolved}`, 404);
    if (lstatSync(resolved).isSymbolicLink()) {
      throw new StoreError(`Refusing to import symlink archive path: ${resolved}`, 400);
    }
    const mode = options.validationMode ?? "tolerant";
    const stat = statSync(resolved);
    const filename = resolved.split(/[\\/]/).pop() ?? "archive.mbsksacc";
    if (stat.isFile() && isEncryptedBackupFile(resolved)) {
      const validated = validateBackupPassword(options.password);
      const tempDir = mkdtempSync(join(tmpdir(), "ocv-decrypt-import-"));
      const decryptedName =
        filename.replace(/\.(enc|acbk)$/i, "") || "archive.mbsksacc";
      const tempPath = join(tempDir, decryptedName);
      try {
        await decryptFile(resolved, tempPath, validated);
        const { password: _password, ...rest } = options;
        return await this.importPath(tempPath, rest);
      } finally {
        rmSync(tempDir, { recursive: true, force: true });
      }
    }
    if (
      stat.isFile() &&
      this.store.beginImport &&
      this.store.appendImportSession &&
      this.store.finalizeImport
    ) {
      return await importStreamingArchivePath(this.store, resolved, filename, {
        validationMode: mode,
        origin: options.origin ?? "import",
      });
    }
    const decoded = stat.isDirectory()
      ? await this.importer.decodeDirectory(resolved, this.limits, { validationMode: mode })
      : await this.importer.decodeBytes(readFileSync(resolved), this.limits, { validationMode: mode });
    return this.persistDecoded(
      decoded,
      filename,
      {
        origin: options.origin ?? "import",
        importedFrom: "path",
        sourcePath: resolved,
        validationMode: mode,
      },
      decoded.warnings ?? [],
    );
  }

  async deletePack(packId: string): Promise<{ deleted: boolean; removedSessions: number }> {
    return this.store.deletePack(packId);
  }

  async listPacks(): Promise<LibraryPackRecord[]> {
    return this.store.listPacks();
  }

  async collectTagMap(): Promise<Map<string, string[]>> {
    const map = new Map<string, string[]>();
    if (!this.store.listSessionMetadata) return map;
    const metadata = await this.store.listSessionMetadata();
    for (const item of metadata) {
      if (!item.tags.length) continue;
      map.set(item.logicalSessionId, item.tags);
      const colon = item.logicalSessionId.indexOf(":");
      if (colon >= 0) {
        const raw = item.logicalSessionId.slice(colon + 1);
        if (raw && !map.has(raw)) map.set(raw, item.tags);
      }
    }
    if (this.store.listSessions) {
      try {
        const sessions = await this.store.listSessions();
        for (const session of sessions) {
          const tags = session.tags ?? map.get(session.logicalId ?? "") ?? [];
          if (!tags.length) continue;
          if (!map.has(session.id)) map.set(session.id, tags);
          if (session.logicalId && !map.has(session.logicalId)) map.set(session.logicalId, tags);
        }
      } catch {
        /* tags map best effort */
      }
    }
    return map;
  }

  private async decodeExportBytes(
    bytes: Uint8Array,
    mode: "tolerant" | "strict",
  ): Promise<DecodedPack> {
    return this.importer.decodeBytes(bytes, this.limits, { validationMode: mode });
  }

  private async applyCleanupAndRepack(
    decoded: DecodedPack,
    options: CleanupExportOptions,
    tagMap: Map<string, string[]>,
  ): Promise<CleanupExportResult> {
    let resultPack = decoded;
    let summary: CleanupTransformSummary | undefined;
    let preview: CleanupExportResult["preview"];
    if (options.rules) {
      const cleaned = applyCleanupToPack(decoded, options.rules, {
        presetId: options.presetId,
        presetName: options.presetName,
        presetVersion: options.presetVersion,
        tagMap,
      });
      resultPack = cleaned.pack;
      summary = cleaned.summary;
      preview = cleaned.preview;
      resultPack.manifest.cleanup = cleaned.summary;
    }
    const repacked = await repackDecodedPack(resultPack, {
      profile: options.profile ?? decoded.manifest.profile,
      filename: options.filename,
    });
    if (summary) repacked.manifest.cleanup = summary;
    return {
      bytes: repacked.bytes,
      filename: repacked.filename,
      manifest: repacked.manifest,
      ...(summary ? { summary } : {}),
      ...(preview ? { preview } : {}),
      warnings: decoded.warnings ?? [],
      rawHash: decoded.rawHash,
    };
  }

  async exportSessions(
    sourceStore: SessionStore,
    sessionIds: string[],
    options: CleanupExportOptions = {},
  ): Promise<CleanupExportResult> {
    const mode = options.validationMode ?? "tolerant";
    const exported = await this.exporter.exportLibrary([sourceStore], {
      profile: options.profile ?? "readable",
      sessionIds,
      includeSubagents: options.includeSubagents !== false,
    });
    if (!options.rules) {
      return {
        bytes: exported.bytes,
        filename: options.filename ?? exported.filename,
        manifest: exported.manifest,
        warnings: [],
        rawHash: "",
      };
    }
    const decoded = await this.decodeExportBytes(exported.bytes, mode);
    const tagMap = options.tagMap ?? (await this.collectTagMap());
    return this.applyCleanupAndRepack(decoded, options, tagMap);
  }

  async exportStore(
    sourceStore: SessionStore,
    options: CleanupExportOptions & { sessionIds?: string[]; projectIds?: string[] } = {},
  ): Promise<CleanupExportResult> {
    const mode = options.validationMode ?? "tolerant";
    const exported = await this.exporter.exportLibrary([sourceStore], {
      profile: options.profile ?? "readable",
      includeSubagents: options.includeSubagents !== false,
      sessionIds: options.sessionIds,
      projectIds: options.projectIds,
    });
    if (!options.rules) {
      return {
        bytes: exported.bytes,
        filename: options.filename ?? exported.filename,
        manifest: exported.manifest,
        warnings: [],
        rawHash: "",
      };
    }
    const decoded = await this.decodeExportBytes(exported.bytes, mode);
    const tagMap = options.tagMap ?? (await this.collectTagMap());
    return this.applyCleanupAndRepack(decoded, options, tagMap);
  }

  async cleanupPackBytes(
    bytes: Uint8Array,
    rules: CleanupRules,
    options: Omit<CleanupExportOptions, "rules"> & {
      sourceSnapshotHash?: string;
      previewOnly?: boolean;
    } = {},
  ): Promise<CleanupExportResult & { previewOnly?: boolean }> {
    const mode = options.validationMode ?? "tolerant";
    const decoded = await this.decodeExportBytes(bytes, mode);
    const tagMap = options.tagMap ?? (await this.collectTagMap());
    return this.applyCleanupAndRepack(decoded, { ...options, rules }, tagMap);
  }

  async previewCleanupPackBytes(
    bytes: Uint8Array,
    rules: CleanupRules,
    options: Omit<CleanupExportOptions, "rules"> = {},
  ): Promise<{
    preview: CleanupExportResult["preview"];
    summary: CleanupTransformSummary;
    manifest: DecodedPack["manifest"];
  }> {
    const decoded = await this.decodeExportBytes(bytes, options.validationMode ?? "tolerant");
    const tagMap = options.tagMap ?? (await this.collectTagMap());
    const cleaned = applyCleanupToPack(decoded, rules, {
      presetId: options.presetId,
      presetName: options.presetName,
      presetVersion: options.presetVersion,
      tagMap,
    });
    return { preview: cleaned.preview, summary: cleaned.summary, manifest: cleaned.pack.manifest };
  }

  newExportFilename(prefix: string): string {
    return `${prefix.replace(/\.mbsksacc$/i, "")}-${newId("export").slice(-6)}${MBSKSACC_EXT}`;
  }
}
