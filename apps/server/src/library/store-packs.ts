/**
 * store-packs.ts
 *
 * What is in this file:
 * - `LibraryStorePacks` extends LibraryStoreBase with everything about
 *   imported packs and their binary assets:
 *   - pack listing/lookup (listPacks, getPack, findPackByHash);
 *   - decoded pack import (stageAssetsToDisk, importDecodedPack,
 *     seedSessionMetadata);
 *   - pack deletion/cleanup metadata (deletePack, setPackCleanup);
 *   - session deletion with cascading child/part/FTS cleanup (deleteSessions);
 *   - asset persistence and lookup (putAsset, putAssetFile, getAsset,
 *     getPartImage).
 */
import { Database } from "bun:sqlite";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve, sep } from "node:path";

import { and, asc, desc, eq, inArray, or, sql, type SQL } from "drizzle-orm";
import { type BunSQLiteDatabase, drizzle } from "drizzle-orm/bun-sqlite";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";

import type {
  Capabilities,
  CanonicalEvent,
  CanonicalMessage,
  CanonicalPart,
  CanonicalProject,
  CanonicalSession,
  DecodedPack,
  ImagePayload,
  JsonObject,
  LibraryImportCreateInput,
  LibraryImportDeleteResult,
  LibraryImportPatch,
  LibraryImportRecord,
  LibraryPackRecord,
  LibraryPruneClass,
  LibraryPrunePartClass,
  LibraryPruneRequest,
  LibraryPruneResult,
  LibraryPruneScope,
  LibrarySearchHit,
  LibrarySearchRequest,
  LibrarySearchResult,
  LibrarySearchScope,
  LibraryStore,
  LibraryTaskHooks,
  MbsksaccContainer,
  MbsksaccProfile,
  Message,
  Part,
  Project,
  Session,
  SessionEvent,
  SessionMutationResult,
  SessionPage,
  SessionQuery,
  SourceDescriptor,
  StoredAsset,
  Transcript,
} from "../core/ports";
import type {
  CleanupTransformSummary,
  ImportStatus,
  JobRecord,
  JobStatus,
  LibrarySessionMetadata,
  LibraryTag,
  MbsksaccScope,
  SavedListItemRecord,
  SavedListRecord,
  Scope,
  SessionLifecycle,
  SmartListRecord,
} from "../core/types";
import {
  dataUriToImage,
  extFromMime,
  extractPartImageDataUri,
  importTagFor,
  isPlaceholderTitle,
  newId,
  parseJSON,
  parseTimestamp,
  stringifyValue,
  titleFromText,
  yieldToEventLoop,
} from "../core/util";
import {
  deletePackFtsEntries,
  ensureFtsTables,
  escapeFtsPrefixQuery,
  escapeFtsQuery,
} from "./fts";
import * as schema from "./schema";
import { computeSessionStats, statsMessagesFromCanonical } from "./stats";
import type {
  PackRow,
  ProjectRow,
  SessionRow,
  EventRow,
  MessageRow,
  PartRow,
  AssetRow,
  PackInsert,
  ProjectInsert,
  SessionInsert,
  EventInsert,
  MessageInsert,
  PartInsert,
  NormalizedPackRows,
  PruneAccumulator,
  RawSessionJoinRow,
} from "./store-helpers";
import {
  SHA256_RE,
  EXT_RE,
  INSERT_BATCH_SIZE,
  LIBRARY_CAPABILITIES,
  sanitizeSha256,
  sanitizeExt,
  resolveSafeAssetPath,
  serializeJson,
  parseStringArray,
  rowToPack,
  rowToImport,
  escapeLikePattern,
  escapeHtmlText,
  parseBoundaryTimestamp,
  normalizeListInput,
  buildSearchSnippet,
  escapeRegExp,
  PART_PRUNE_CLASSES,
  SUBAGENT_CLEAR_KEEP_TYPES,
  PRUNE_STUBS,
  isThinkingPartType,
  isToolPartType,
  toolPartHasOutput,
  isPartPruneClass,
  isPruneClass,
  emptyPruneAccumulator,
  isTerminalImportStatus,
  rowToProject,
  rowToSession,
  canonicalTextFromMessage,
  canonicalTitleFor,
  rowToEvent,
  rowToPart,
  rowToMessage,
  rowToAsset,
  extractPartText,
  extractPartAssetSha,
  batchInsert,
  buildProjectRows,
  buildSessionRows,
  buildEventRows,
  buildMessageAndPartRows,
  normalizePackRows,
  buildSearchWhereClause,
  rawJoinRowToSession,
} from "./store-helpers";
import { LibraryStoreBase } from "./store-base";

export class LibraryStorePacks extends LibraryStoreBase {
  async listPacks(): Promise<LibraryPackRecord[]> {
    const rows = this.db.select().from(schema.packs).orderBy(desc(schema.packs.importedAt)).all();
    return rows.map(rowToPack);
  }


  async getPack(packId: string): Promise<LibraryPackRecord | null> {
    const row = this.db.select().from(schema.packs).where(eq(schema.packs.id, packId)).get();
    return row ? rowToPack(row) : null;
  }


  async findPackByHash(hash: string): Promise<LibraryPackRecord | null> {
    const row = this.db.select().from(schema.packs).where(eq(schema.packs.hash, hash)).get();
    return row ? rowToPack(row) : null;
  }


  protected stageAssetsToDisk(assets: DecodedPack["assets"]): {
    assetRows: (typeof schema.assets.$inferInsert)[];
    writtenPaths: string[];
  } {
    const assetRows: (typeof schema.assets.$inferInsert)[] = [];
    const writtenPaths: string[] = [];
    const now = new Date().toISOString();

    for (const [rawSha, asset] of assets.entries()) {
      const sha256 = sanitizeSha256(rawSha);
      const ext = sanitizeExt(asset.ext, asset.mime, asset.name);
      const storagePath = resolveSafeAssetPath(this.assetsDir, sha256, ext);

      if (!existsSync(storagePath)) {
        writeFileSync(storagePath, asset.data);
        writtenPaths.push(storagePath);
      }

      assetRows.push({
        sha256,
        mime: asset.mime || "application/octet-stream",
        size: asset.data.byteLength,
        ext,
        name: asset.name ?? null,
        storagePath,
        createdAt: now,
      });
    }

    return { assetRows, writtenPaths };
  }


  async importDecodedPack(
    pack: DecodedPack,
    filename: string,
    sourceMeta?: JsonObject,
  ): Promise<{ pack: LibraryPackRecord; deduplicated: boolean }> {
    const existing = await this.findPackByHash(pack.rawHash);
    if (existing) {
      return { pack: existing, deduplicated: true };
    }

    const packId = newId("pack");
    const existingProjectIds = new Map<string, string>();
    const existingProjectRows = this.sqlite
      .query(
        "SELECT id, logical_id FROM projects WHERE logical_id IS NOT NULL ORDER BY rowid ASC",
      )
      .all() as Array<{ id: string; logical_id: string }>;
    for (const row of existingProjectRows) {
      if (!existingProjectIds.has(row.logical_id)) {
        existingProjectIds.set(row.logical_id, row.id);
      }
    }
    const normalized = normalizePackRows(packId, pack, filename, sourceMeta, existingProjectIds);
    const { assetRows, writtenPaths } = this.stageAssetsToDisk(pack.assets);
    const capturedStats = Array.from(pack.sessions.values()).map((entry) => {
      const sessionId = `${packId}:ses:${entry.session.id}`;
      const computed = computeSessionStats(
        {
          vendor: entry.session.vendor,
          createdAt: entry.session.createdAt,
          updatedAt: entry.session.updatedAt,
        },
        statsMessagesFromCanonical(entry.messages ?? []),
      );
      return { sessionId, ...computed };
    });

    try {
      this.sqlite.transaction(() => {
        this.db.insert(schema.packs).values(normalized.packRow).run();
        batchInsert(assetRows, (chunk) => {
          this.db.insert(schema.assets).values(chunk).onConflictDoNothing().run();
        });
        batchInsert(normalized.projectRows, (chunk) => {
          this.db.insert(schema.projects).values(chunk).run();
        });
        batchInsert(normalized.sessionRows, (chunk) => {
          this.db.insert(schema.sessions).values(chunk).run();
        });
        batchInsert(normalized.eventRows, (chunk) => {
          this.db.insert(schema.events).values(chunk).run();
        });
        batchInsert(normalized.messageRows, (chunk) => {
          this.db.insert(schema.messages).values(chunk).run();
        });
        batchInsert(normalized.partRows, (chunk) => {
          this.db.insert(schema.parts).values(chunk).run();
        });
        this.seedSessionMetadata(normalized.sessionRows);
        for (const captured of capturedStats) {
          this.writeSessionStats(captured.sessionId, captured.stats, captured.activity);
        }
      })();
    } catch (error) {
      for (const path of writtenPaths) {
        try {
          unlinkSync(path);
        } catch {
          // ignore cleanup failure
        }
      }
      throw error;
    }

    if (pack.userState) {
      const restore = (
        this as unknown as {
          restoreUserState?: (state: unknown) => Promise<unknown>;
        }
      ).restoreUserState;
      if (typeof restore === "function") {
        try {
          await restore.call(this, pack.userState);
        } catch {
          // User-state restoration is best effort on this legacy path.
        }
      }
    }

    const saved = await this.getPack(packId);
    if (!saved) {
      throw new Error(`Failed to reload imported pack ${packId}`);
    }
    return { pack: saved, deduplicated: false };
  }


  protected seedSessionMetadata(rows: SessionInsert[]): void {
    const now = new Date().toISOString();
    const seen = new Set<string>();
    for (const row of rows) {
      const logicalId = row.logicalId;
      if (!logicalId || seen.has(logicalId)) continue;
      seen.add(logicalId);
      this.db
        .insert(schema.sessionMetadata)
        .values({
          logicalSessionId: logicalId,
          starred: row.starred ?? 0,
          pinned: row.pinned ?? 0,
          hidden: row.hiddenAt ? 1 : 0,
          trashed: row.trashedAt ? 1 : 0,
          lifecycle: row.lifecycle ?? "imported",
          note: null,
          provenanceJson: row.provenanceJson ?? "{}",
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoNothing()
        .run();
    }
  }


  async deletePack(
    packId: string,
    hooks?: LibraryTaskHooks,
  ): Promise<{ deleted: boolean; removedSessions: number }> {
    const existing = this.db.select().from(schema.packs).where(eq(schema.packs.id, packId)).get();
    if (!existing) {
      return { deleted: false, removedSessions: 0 };
    }
    const sessionRows = this.db
      .select({ id: schema.sessions.id })
      .from(schema.sessions)
      .where(eq(schema.sessions.packId, packId))
      .all();
    const sessionIds = sessionRows.map((row) => row.id);
    let removedSessions = sessionIds.length;
    if (sessionIds.length) {
      const removed = await this.deleteSessions(sessionIds, hooks);
      removedSessions = removed.removedSessions;
    }
    // The pack may already be removed by deleteSessions when its last session
    // went away. Clean up empty packs explicitly as well.
    const stillThere = this.db
      .select({ id: schema.packs.id })
      .from(schema.packs)
      .where(eq(schema.packs.id, packId))
      .get();
    if (stillThere) {
      const candidateAssets = this.db
        .selectDistinct({ sha256: schema.parts.assetSha256 })
        .from(schema.parts)
        .where(eq(schema.parts.packId, packId))
        .all()
        .map((row) => row.sha256)
        .filter((sha): sha is string => typeof sha === "string" && SHA256_RE.test(sha));
      this.sqlite.transaction(() => {
        deletePackFtsEntries(this.sqlite, packId);
        this.db.delete(schema.packs).where(eq(schema.packs.id, packId)).run();
      })();
      await this.pruneOrphanedAssets(candidateAssets, hooks);
    }
    return { deleted: true, removedSessions };
  }


  async setPackCleanup(
    packId: string,
    cleanup: CleanupTransformSummary,
  ): Promise<boolean> {
    const existing = this.db
      .select({ id: schema.packs.id })
      .from(schema.packs)
      .where(eq(schema.packs.id, packId))
      .get();
    if (!existing) return false;
    this.db
      .update(schema.packs)
      .set({ cleanupJson: serializeJson(cleanup) ?? null })
      .where(eq(schema.packs.id, packId))
      .run();
    return true;
  }


  async deleteSessions(
    sessionIds: string[],
    hooks?: LibraryTaskHooks,
  ): Promise<{ removedSessions: number; assets?: number }> {
    const requested = Array.from(
      new Set(sessionIds.filter((id): id is string => typeof id === "string" && id.length > 0)),
    );
    if (!requested.length) return { removedSessions: 0 };

    const allSessions = this.db
      .select({
        id: schema.sessions.id,
        parentId: schema.sessions.parentId,
        packId: schema.sessions.packId,
        logicalId: schema.sessions.logicalId,
        originVendorSessionId: schema.sessions.originVendorSessionId,
      })
      .from(schema.sessions)
      .all();
    const byId = new Map<string, (typeof allSessions)[number]>();
    const childrenByParent = new Map<string, string[]>();
    for (const row of allSessions) {
      byId.set(row.id, row);
      if (row.parentId) {
        const children = childrenByParent.get(row.parentId) ?? [];
        children.push(row.id);
        childrenByParent.set(row.parentId, children);
      }
    }

    const requestedSet = new Set(requested);
    const toDelete = new Set<string>();
    const queue: string[] = [];
    for (const row of allSessions) {
      const matches =
        requestedSet.has(row.id) ||
        (row.logicalId !== null && requestedSet.has(row.logicalId)) ||
        (row.originVendorSessionId !== null && requestedSet.has(row.originVendorSessionId));
      if (matches && !toDelete.has(row.id)) {
        toDelete.add(row.id);
        queue.push(row.id);
      }
    }
    while (queue.length) {
      const current = queue.shift() as string;
      for (const child of childrenByParent.get(current) ?? []) {
        if (toDelete.has(child)) continue;
        toDelete.add(child);
        queue.push(child);
      }
    }
    if (!toDelete.size) return { removedSessions: 0 };

    const deleteIds = Array.from(toDelete);
    const affectedPacks = new Set<string>();
    for (const id of deleteIds) {
      const row = byId.get(id);
      if (row?.packId) affectedPacks.add(row.packId);
    }

    // Collect candidate asset hashes in bounded chunks so this never
    // materialises a huge IN (...) query in one go.
    const candidateAssets: string[] = [];
    for (let i = 0; i < deleteIds.length; i += 200) {
      hooks?.throwIfCanceled?.();
      const chunk = deleteIds.slice(i, i + 200);
      const rows = this.db
        .selectDistinct({ sha256: schema.parts.assetSha256 })
        .from(schema.parts)
        .where(inArray(schema.parts.sessionId, chunk))
        .all();
      for (const row of rows) {
        if (typeof row.sha256 === "string" && SHA256_RE.test(row.sha256)) {
          candidateAssets.push(row.sha256);
        }
      }
      await yieldToEventLoop();
    }

    const deleteBatchSize = 500;
    let deletedSessions = 0;
    for (const sessionId of deleteIds) {
      hooks?.throwIfCanceled?.();
      // Delete parts first in bounded batches; FTS triggers use rowid lookups.
      while (true) {
        hooks?.throwIfCanceled?.();
        const result = this.sqlite
          .query(
            "DELETE FROM parts WHERE id IN (SELECT id FROM parts WHERE session_id = ? LIMIT ?)",
          )
          .run(sessionId, deleteBatchSize);
        if (Number(result.changes ?? 0) === 0) break;
        await this.reportDeleteProgress(hooks, deletedSessions, deleteIds.length, "Deleting parts");
        await yieldToEventLoop();
      }
      while (true) {
        hooks?.throwIfCanceled?.();
        const result = this.sqlite
          .query(
            "DELETE FROM messages WHERE id IN (SELECT id FROM messages WHERE session_id = ? LIMIT ?)",
          )
          .run(sessionId, deleteBatchSize);
        if (Number(result.changes ?? 0) === 0) break;
        await yieldToEventLoop();
      }
      while (true) {
        hooks?.throwIfCanceled?.();
        const result = this.sqlite
          .query(
            "DELETE FROM events WHERE id IN (SELECT id FROM events WHERE session_id = ? LIMIT ?)",
          )
          .run(sessionId, deleteBatchSize);
        if (Number(result.changes ?? 0) === 0) break;
        await yieldToEventLoop();
      }
      this.sqlite.query("DELETE FROM sessions WHERE id = ?").run(sessionId);
      deletedSessions += 1;
      await this.reportDeleteProgress(
        hooks,
        deletedSessions,
        deleteIds.length,
        "Deleting sessions",
      );
      await yieldToEventLoop();
    }

    for (const packId of affectedPacks) {
      hooks?.throwIfCanceled?.();
      const sessionCount = Number(
        (
          this.sqlite
            .query("SELECT count(*) AS count FROM sessions WHERE pack_id = ?")
            .get(packId) as { count: number }
        ).count,
      );
      if (sessionCount === 0) {
        deletePackFtsEntries(this.sqlite, packId);
        this.db.delete(schema.packs).where(eq(schema.packs.id, packId)).run();
        await yieldToEventLoop();
        continue;
      }
      const messageCount = Number(
        (
          this.sqlite
            .query("SELECT count(*) AS count FROM messages WHERE pack_id = ?")
            .get(packId) as { count: number }
        ).count,
      );
      const eventCount = Number(
        (
          this.sqlite
            .query("SELECT count(*) AS count FROM events WHERE pack_id = ?")
            .get(packId) as { count: number }
        ).count,
      );
      const assetCount = Number(
        (
          this.sqlite
            .query(
              "SELECT count(DISTINCT asset_sha256) AS count FROM parts WHERE pack_id = ? AND asset_sha256 IS NOT NULL",
            )
            .get(packId) as { count: number }
        ).count,
      );
      this.db
        .update(schema.packs)
        .set({ sessionCount, messageCount, eventCount, assetCount })
        .where(eq(schema.packs.id, packId))
        .run();
      await yieldToEventLoop();
    }

    const assets = await this.pruneOrphanedAssets(candidateAssets, hooks);
    return { removedSessions: deleteIds.length, assets };
  }


  async putAsset(asset: {
    sha256: string;
    mime: string;
    ext: string;
    name?: string | null;
    data: Uint8Array;
  }): Promise<StoredAsset> {
    const sha256 = sanitizeSha256(asset.sha256);
    const ext = sanitizeExt(asset.ext, asset.mime, asset.name);
    const storagePath = resolveSafeAssetPath(this.assetsDir, sha256, ext);

    if (!existsSync(storagePath)) {
      writeFileSync(storagePath, asset.data);
    }

    const row: typeof schema.assets.$inferInsert = {
      sha256,
      mime: asset.mime || "application/octet-stream",
      size: asset.data.byteLength,
      ext,
      name: asset.name ?? null,
      storagePath,
      createdAt: new Date().toISOString(),
    };

    this.db.insert(schema.assets).values(row).onConflictDoNothing().run();
    const stored = await this.getAsset(sha256);
    if (!stored) {
      throw new Error(`Failed to persist asset ${sha256}`);
    }
    return stored;
  }


  async putAssetFile(asset: {
    sha256: string;
    mime: string;
    ext: string;
    name?: string | null;
    filePath: string;
    size?: number;
  }): Promise<StoredAsset> {
    const sha256 = sanitizeSha256(asset.sha256);
    const ext = sanitizeExt(asset.ext, asset.mime, asset.name);
    const storagePath = resolveSafeAssetPath(this.assetsDir, sha256, ext);
    mkdirSync(this.assetsDir, { recursive: true });
    if (!existsSync(storagePath)) {
      try {
        renameSync(asset.filePath, storagePath);
      } catch {
        copyFileSync(asset.filePath, storagePath);
        try {
          unlinkSync(asset.filePath);
        } catch {
          /* temp cleanup best effort */
        }
      }
    } else {
      try {
        unlinkSync(asset.filePath);
      } catch {
        /* temp cleanup best effort */
      }
    }
    const size = asset.size ?? (existsSync(storagePath) ? statSync(storagePath).size : 0);
    const row: typeof schema.assets.$inferInsert = {
      sha256,
      mime: asset.mime || "application/octet-stream",
      size,
      ext,
      name: asset.name ?? null,
      storagePath,
      createdAt: new Date().toISOString(),
    };
    this.db.insert(schema.assets).values(row).onConflictDoNothing().run();
    const stored = await this.getAsset(sha256);
    if (!stored) {
      throw new Error(`Failed to persist asset ${sha256}`);
    }
    return stored;
  }


  async getAsset(sha256: string): Promise<StoredAsset | null> {
    const normalized = sha256.trim().toLowerCase();
    if (!SHA256_RE.test(normalized)) return null;
    const row = this.db
      .select()
      .from(schema.assets)
      .where(eq(schema.assets.sha256, normalized))
      .get();
    return row ? rowToAsset(row, true) : null;
  }


  async getPartImage(partId: string): Promise<ImagePayload | null> {
    const partRow = this.db.select().from(schema.parts).where(eq(schema.parts.id, partId)).get();
    if (!partRow) return null;

    if (partRow.assetSha256) {
      const asset = await this.getAsset(partRow.assetSha256);
      if (asset?.data) {
        return { data: asset.data, mime: asset.mime };
      }
    }

    const data = parseJSON(partRow.dataJson);
    if (!data) return null;
    const dataUri = extractPartImageDataUri(data);
    return dataUri ? dataUriToImage(dataUri) : null;
  }

}
