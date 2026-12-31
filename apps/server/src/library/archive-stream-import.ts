import { createHash } from "node:crypto";
import {
  closeSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  rmSync,
  statSync,
  unlinkSync,
  writeSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import type {
  CanonicalEvent,
  CanonicalMessage,
  CanonicalProject,
  CanonicalSession,
  JsonObject,
  LibraryPackRecord,
  MbsksaccContainer,
  ValidationIssue,
} from "../core/types";
import { StoreError } from "../core/registry";
import { resolveArchiveLimits, validateEntryPath } from "../export/manifest";
import { hashFileStreaming, openStreamingArchive } from "../export/streaming";
import {
  parseProjectsJsonlStream,
  streamSessionJsonl,
} from "../export/streaming-validation";
import { resolveValidationMode } from "../export/validation";
import type { LibraryStore } from "../core/ports";
import { MAX_USER_STATE_BYTES, USER_STATE_ENTRY_PATH } from "./user-state";

export type ArchiveStreamImportOptions = {
  validationMode?: "tolerant" | "strict";
  origin?: string;
  signal?: AbortSignal;
  maxLineBytes?: number;
};

export type ArchiveStreamImportResult = {
  pack: LibraryPackRecord;
  deduplicated: boolean;
  warnings: ValidationIssue[];
};

type AssetIndexEntry = {
  sha256: string;
  path: string;
  mime: string;
  size?: number;
  name?: string | null;
};

function parseAssetHashFromPath(entryPath: string): string | null {
  const match = entryPath.match(/^assets\/([a-f0-9]{64})\.[a-z0-9]+$/i);
  return match ? match[1].toLowerCase() : null;
}

function extensionFromPath(entryPath: string): string {
  const base = entryPath.split("/").pop() ?? "";
  const dot = base.lastIndexOf(".");
  if (dot < 0 || dot === base.length - 1) return "bin";
  const ext = base.slice(dot + 1).toLowerCase();
  return /^[a-z0-9]{1,16}$/.test(ext) ? ext : "bin";
}

function issue(
  severity: ValidationIssue["severity"],
  code: string,
  message: string,
  extra?: Partial<ValidationIssue>,
): ValidationIssue {
  return { severity, code, message, ...(extra ?? {}) };
}

async function streamEntryToTempFileWithHash(
  chunks: AsyncIterable<Uint8Array>,
  tempPath: string,
): Promise<{ sha256: string; size: number }> {
  const hash = createHash("sha256");
  const fd = openSync(tempPath, "w");
  let size = 0;
  try {
    for await (const chunk of chunks) {
      hash.update(chunk);
      writeSync(fd, chunk);
      size += chunk.byteLength;
    }
  } finally {
    closeSync(fd);
  }
  return { sha256: hash.digest("hex"), size };
}

async function readEntryCapped(
  chunks: AsyncIterable<Uint8Array>,
  maxBytes: number,
): Promise<{ data: Uint8Array | null; truncated: boolean }> {
  const parts: Uint8Array[] = [];
  let total = 0;
  let truncated = false;
  for await (const chunk of chunks) {
    if (!chunk.byteLength) continue;
    if (total + chunk.byteLength > maxBytes) {
      truncated = true;
      // Keep draining so the archive iterator can advance safely.
      continue;
    }
    if (truncated) continue;
    parts.push(chunk);
    total += chunk.byteLength;
  }
  if (truncated) return { data: null, truncated: true };
  const data = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    data.set(part, offset);
    offset += part.byteLength;
  }
  return { data, truncated: false };
}

export async function importStreamingArchivePath(
  library: LibraryStore,
  filePath: string,
  filename: string,
  options: ArchiveStreamImportOptions = {},
): Promise<ArchiveStreamImportResult> {
  if (!library.beginImport || !library.appendImportSession || !library.finalizeImport) {
    throw new StoreError("Library does not support streaming archive import", 403);
  }
  const resolvedPath = resolve(filePath);
  let stat;
  try {
    stat = lstatSync(resolvedPath);
  } catch {
    throw new StoreError(`Archive path not found: ${resolvedPath}`, 404);
  }
  if (stat.isSymbolicLink()) {
    throw new StoreError(`Refusing to import symlink archive path: ${resolvedPath}`, 400);
  }
  if (!stat.isFile()) {
    throw new StoreError(`Archive path is not a regular file: ${resolvedPath}`, 400);
  }

  const mode = resolveValidationMode({ validationMode: options.validationMode });
  const rawHash = await hashFileStreaming(resolvedPath);
  const existing = await library.findPackByHash(rawHash);
  if (existing) {
    return { pack: existing, deduplicated: true, warnings: [] };
  }

  const tempRoot = mkdtempSync(join(tmpdir(), "ocv-stream-import-"));
  const assetTempDir = join(tempRoot, "assets");
  const spoolDir = join(tempRoot, "spool");
  mkdirSync(assetTempDir, { recursive: true });
  const archive = await openStreamingArchive(resolvedPath, {
    limits: resolveArchiveLimits(undefined),
    spoolDir,
    signal: options.signal,
  });
  let importId: string | null = null;
  let packId: string | null = null;
  let finalized = false;
  try {
    const manifest = await archive.readManifest();
    const warnings: ValidationIssue[] = [];
    const vendors = manifest.source?.vendors?.length
      ? manifest.source.vendors
      : [manifest.source?.kind || "archive"];
    const vendor = vendors[0] || "archive";
    const started = await library.beginImport!({
      vendor,
      mode: "copy",
      filename,
      hash: rawHash,
      profile: manifest.profile,
      container: manifest.container as MbsksaccContainer,
      formatVersion: manifest.formatVersion,
      schemaVersion: manifest.schemaVersion,
      scope: String(manifest.scope ?? "library"),
      byteSize: stat.size,
      origin: options.origin ?? "import",
      vendors,
      sourceMeta: {
        importedFrom: "stream",
        container: manifest.container,
        archiveFilename: filename,
      },
      options: {
        archiveFilename: filename,
        validationMode: mode,
      },
    });
    importId = started.import.id;
    packId = started.packId;

    const assetIndexByPath = new Map<string, AssetIndexEntry>();
    for (const asset of manifest.index.assets ?? []) {
      assetIndexByPath.set(asset.path, {
        sha256: String(asset.sha256).toLowerCase(),
        path: asset.path,
        mime: asset.mime || "application/octet-stream",
        size: asset.size,
        name: asset.name ?? null,
      });
    }
    const sessionPaths = new Set((manifest.index.sessions ?? []).map((s) => s.path));
    const seenSessionPaths = new Set<string>();
    const seenAssetPaths = new Set<string>();
    const projectsById = new Map<string, CanonicalProject>();
    const manifestProjectById = new Map<
      string,
      { id: string; name: string; worktree: string }
    >();
    for (const item of manifest.index.projects ?? []) {
      manifestProjectById.set(item.id, {
        id: item.id,
        name: item.name,
        worktree: item.worktree,
      });
    }

    let importedSessions = 0;
    let importedMessages = 0;
    let importedEvents = 0;
    let importedAssets = 0;
    let userStateDoc: JsonObject | null = null;
    const failed: Array<{ sessionId: string; error: string }> = [];
    const assetTempCounter = { value: 0 };

    for await (const entry of archive.iterate()) {
      const entryPath = validateEntryPath(entry.path);
      if (entryPath === "manifest.json") continue;
      if (entryPath === "projects.jsonl") {
        const parsed = await parseProjectsJsonlStream(entry.stream, mode, {
          maxLineBytes: options.maxLineBytes,
          signal: options.signal,
        });
        warnings.push(...parsed.issues);
        for (const project of parsed.projects) {
          projectsById.set(project.id, project);
        }
        continue;
      }
      if (entryPath.startsWith("assets/")) {
        seenAssetPaths.add(entryPath);
        const indexed = assetIndexByPath.get(entryPath);
        const pathHash = parseAssetHashFromPath(entryPath);
        const tempFile = join(
          assetTempDir,
          `${assetTempCounter.value++}-${Date.now()}-${Math.random().toString(16).slice(2)}.bin`,
        );
        const hashed = await streamEntryToTempFileWithHash(entry.stream, tempFile);
        const expected = indexed?.sha256 ?? pathHash ?? null;
        const mismatched = expected !== null && hashed.sha256 !== expected;
        if (mismatched) {
          try {
            unlinkSync(tempFile);
          } catch {
            /* ignore */
          }
          if (mode === "strict") {
            throw new StoreError(
              `Asset SHA-256 does not match manifest for ${entryPath}`,
              400,
            );
          }
          warnings.push(
            issue("warning", "asset_hash_mismatch", `Skipped corrupt asset ${entryPath}`, {
              entry: entryPath,
            }),
          );
          continue;
        }
        const sha = hashed.sha256;
        const mime = indexed?.mime ?? "application/octet-stream";
        const name = indexed?.name ?? null;
        if (library.putAssetFile) {
          await library.putAssetFile({
            sha256: sha,
            mime,
            ext: extensionFromPath(entryPath),
            name,
            filePath: tempFile,
            size: hashed.size,
          });
        } else {
          const data = new Uint8Array(readFileSync(tempFile));
          await library.putAsset({
            sha256: sha,
            mime,
            ext: extensionFromPath(entryPath),
            name,
            data,
          });
          try {
            unlinkSync(tempFile);
          } catch {
            /* ignore */
          }
        }
        importedAssets += 1;
        continue;
      }
      if (entryPath.startsWith("sessions/") && entryPath.endsWith(".jsonl")) {
        seenSessionPaths.add(entryPath);
        const messages: CanonicalMessage[] = [];
        const events: CanonicalEvent[] = [];
        let session: CanonicalSession | null = null;
        try {
          const result = await streamSessionJsonl(
            entry.stream,
            entryPath,
            mode,
            (record) => {
              if (record.kind === "session") session = record.session;
              else if (record.kind === "message") messages.push(record.message);
              else if (record.kind === "event") events.push(record.event);
            },
            { maxLineBytes: options.maxLineBytes, signal: options.signal },
          );
          warnings.push(...result.issues);
          session = session ?? result.session;
          if (!session) {
            throw new StoreError(`Empty session JSONL file: ${entryPath}`, 400);
          }
          messages.sort((a, b) => Number(a.ordinal ?? 0) - Number(b.ordinal ?? 0));
          events.sort((a, b) => Number(a.ordinal ?? 0) - Number(b.ordinal ?? 0));
          let project = session.projectId ? projectsById.get(session.projectId) : undefined;
          if (!project && session.projectId) {
            const indexProject = manifestProjectById.get(session.projectId);
            if (indexProject) {
              project = {
                id: indexProject.id,
                name: indexProject.name,
                worktree: indexProject.worktree,
                iconColor: null,
                createdAt: null,
                updatedAt: null,
              };
              projectsById.set(indexProject.id, project);
            }
          }
          const appended = await library.appendImportSession!(importId!, {
            ...(project ? { project } : {}),
            session,
            events,
            messages,
          });
          importedSessions += 1;
          importedMessages += appended.messageCount ?? messages.length;
          importedEvents += events.length;
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          if (mode === "strict") throw error;
          failed.push({ sessionId: session?.id ?? entryPath, error: message });
        }
        continue;
      }
      if (entryPath === USER_STATE_ENTRY_PATH) {
        const read = await readEntryCapped(entry.stream, MAX_USER_STATE_BYTES);
        if (read.truncated || !read.data) {
          warnings.push(
            issue(
              "warning",
              "user_state_too_large",
              `Skipped ${USER_STATE_ENTRY_PATH}: exceeds ${MAX_USER_STATE_BYTES} bytes`,
              { entry: entryPath },
            ),
          );
          continue;
        }
        try {
          const parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(read.data)) as unknown;
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            userStateDoc = parsed as JsonObject;
          } else {
            warnings.push(
              issue("warning", "invalid_user_state", "Skipped user-state.json: not a JSON object", {
                entry: entryPath,
              }),
            );
          }
        } catch (error) {
          warnings.push(
            issue(
              "warning",
              "invalid_user_state",
              `Skipped malformed user-state.json: ${error instanceof Error ? error.message : String(error)}`,
              { entry: entryPath },
            ),
          );
        }
        continue;
      }
      // Unknown entries are ignored, matching tolerant archive import behavior.
      for await (const _chunk of entry.stream) {
        // drain
      }
    }

    for (const sessionPath of sessionPaths) {
      if (seenSessionPaths.has(sessionPath)) continue;
      if (mode === "strict") {
        throw new StoreError(`Manifest references missing session file: ${sessionPath}`, 400);
      }
      warnings.push(
        issue(
          "warning",
          "missing_session_file",
          `Manifest references missing session file: ${sessionPath}`,
          { entry: sessionPath },
        ),
      );
    }
    for (const asset of manifest.index.assets ?? []) {
      if (seenAssetPaths.has(asset.path)) continue;
      if (mode === "strict") {
        throw new StoreError(`Manifest references missing asset file: ${asset.path}`, 400);
      }
      warnings.push(
        issue("warning", "missing_asset", `Missing asset ${asset.path}; a placeholder will be shown`, {
          entry: asset.path,
        }),
      );
    }

    const checkCount = (label: string, expected: number | undefined, actual: number) => {
      if (expected === undefined || expected === actual) return;
      if (mode === "strict") {
        throw new StoreError(`${label} mismatch: manifest=${expected}, actual=${actual}`, 400);
      }
      warnings.push(
        issue("warning", "count_mismatch", `${label} mismatch: manifest=${expected}, actual=${actual}`),
      );
    };
    checkCount("Project count", manifest.counts.projects, projectsById.size);
    checkCount("Session count", manifest.counts.sessions, importedSessions);
    checkCount("Message count", manifest.counts.messages, importedMessages);
    checkCount("Event count", manifest.counts.events, importedEvents);
    checkCount("Asset count", manifest.counts.assets, importedAssets);

    let userStateSummary: JsonObject | null = null;
    if (userStateDoc && library.restoreUserState) {
      try {
        const restored = await library.restoreUserState(userStateDoc);
        for (const skipped of restored.skippedSessions) {
          warnings.push(
            issue(
              "warning",
              "user_state_missing_session",
              `Skipped user state for missing session: ${skipped}`,
              { sessionId: skipped },
            ),
          );
        }
        for (const warning of restored.warnings) {
          warnings.push(issue("warning", "user_state_warning", warning));
        }
        userStateSummary = {
          tags: restored.tags,
          sessionTags: restored.sessionTags,
          sessions: restored.sessions,
          archiveMarks: restored.archiveMarks,
          savedLists: restored.savedLists,
          savedListItems: restored.savedListItems,
          smartLists: restored.smartLists,
          preferences: restored.preferences,
          ...(restored.skippedSessions.length
            ? { skippedSessions: restored.skippedSessions }
            : {}),
        };
      } catch (error) {
        warnings.push(
          issue(
            "warning",
            "user_state_restore_failed",
            `Failed to restore user-state.json: ${error instanceof Error ? error.message : String(error)}`,
            { entry: USER_STATE_ENTRY_PATH },
          ),
        );
      }
    }

    await library.finalizeImport!(importId, {
      status: failed.length === 0 ? "completed" : importedSessions > 0 ? "partial" : "failed",
      importedCount: importedSessions,
      failedCount: failed.length,
      skippedCount: 0,
      totalCount: manifest.counts.sessions ?? importedSessions,
      resultJson: {
        packId,
        sessions: importedSessions,
        messages: importedMessages,
        events: importedEvents,
        assets: importedAssets,
        ...(userStateSummary ? { userState: userStateSummary } : {}),
        ...(failed.length ? { failed } : {}),
        ...(warnings.length ? { warnings: warnings.map((w) => w.message) } : {}),
      },
    });
    finalized = true;
    const resolvedPack = packId ? await library.getPack(packId) : null;
    if (!resolvedPack) throw new StoreError("Imported pack not found after finalize", 500);
    return { pack: resolvedPack, deduplicated: false, warnings };
  } catch (error) {
    if (!finalized && importId) {
      try {
        if (library.deleteImportData) await library.deleteImportData(importId);
        else if (packId) await library.deletePack(packId);
      } catch {
        /* rollback best effort */
      }
    }
    throw error;
  } finally {
    await archive.close().catch(() => undefined);
    try {
      rmSync(tempRoot, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }
}
