/**
 * store-imports.ts
 *
 * What is in this file:
 * - `LibraryStoreImports` extends LibraryStoreLists with multi-step library
 *   import workflows: import record CRUD, beginImport, appendImportSession
 *   (streaming sessions/messages/parts/assets into a growing pack),
 *   finalizeImport, and deleteImportData (rollback/removal of an import and
 *   its sessions, packs and orphaned assets).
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
import { LibraryStoreLists } from "./store-lists";

export class LibraryStoreImports extends LibraryStoreLists {
  async listImports(): Promise<LibraryImportRecord[]> {
    const rows = this.db.select().from(schema.imports).orderBy(desc(schema.imports.createdAt)).all();
    return rows.map(rowToImport);
  }


  async getImport(id: string): Promise<LibraryImportRecord | null> {
    const row = this.db.select().from(schema.imports).where(eq(schema.imports.id, id)).get();
    return row ? rowToImport(row) : null;
  }


  async getImportPackId(importId: string): Promise<string | null> {
    const row = this.db.select().from(schema.imports).where(eq(schema.imports.id, importId)).get();
    if (row?.packId) return row.packId;
    const pack = this.db
      .select({ id: schema.packs.id })
      .from(schema.packs)
      .where(eq(schema.packs.importId, importId))
      .all()[0];
    return pack?.id ?? null;
  }


  async createImport(input: LibraryImportCreateInput): Promise<LibraryImportRecord> {
    const vendor = input.vendor?.trim();
    if (!vendor) throw new Error("Import vendor is required");
    const now = new Date().toISOString();
    const status = (input.status ?? "running") as ImportStatus;
    const startedAt =
      input.startedAt !== undefined ? input.startedAt : status === "running" ? now : null;
    const completedAt =
      input.completedAt !== undefined
        ? input.completedAt
        : isTerminalImportStatus(status)
          ? now
          : null;
    const row: typeof schema.imports.$inferInsert = {
      id: input.id ?? newId("import"),
      sourceId: input.sourceId ?? null,
      vendor,
      mode: input.mode === "clear" ? "clear" : "copy",
      status,
      createdAt: input.createdAt ?? now,
      startedAt,
      completedAt,
      jobId: input.jobId ?? null,
      packId: input.packId ?? null,
      totalCount: input.totalCount ?? 0,
      importedCount: input.importedCount ?? 0,
      failedCount: input.failedCount ?? 0,
      skippedCount: input.skippedCount ?? 0,
      attemptCount: input.attemptCount ?? 1,
      optionsJson: serializeJson(input.options ?? {}) ?? "{}",
      errorJson: serializeJson(input.errorJson ?? null),
      resultJson: serializeJson(input.resultJson ?? null),
      updatedAt: input.updatedAt ?? now,
    };
    this.db.insert(schema.imports).values(row).run();
    return rowToImport(row as typeof schema.imports.$inferSelect);
  }


  async updateImport(
    id: string,
    patch: LibraryImportPatch,
  ): Promise<LibraryImportRecord | null> {
    const existing = this.db.select().from(schema.imports).where(eq(schema.imports.id, id)).get();
    if (!existing) return null;
    const now = new Date().toISOString();
    const next: Partial<typeof schema.imports.$inferInsert> = {
      updatedAt: patch.updatedAt ?? now,
    };
    if (patch.sourceId !== undefined) next.sourceId = patch.sourceId;
    if (patch.vendor !== undefined) next.vendor = patch.vendor;
    if (patch.mode !== undefined) next.mode = patch.mode === "clear" ? "clear" : "copy";
    if (patch.status !== undefined) next.status = patch.status;
    if (patch.startedAt !== undefined) next.startedAt = patch.startedAt;
    if (patch.completedAt !== undefined) next.completedAt = patch.completedAt;
    if (patch.jobId !== undefined) next.jobId = patch.jobId;
    if (patch.packId !== undefined) next.packId = patch.packId;
    if (patch.totalCount !== undefined) next.totalCount = patch.totalCount;
    if (patch.importedCount !== undefined) next.importedCount = patch.importedCount;
    if (patch.failedCount !== undefined) next.failedCount = patch.failedCount;
    if (patch.skippedCount !== undefined) next.skippedCount = patch.skippedCount;
    if (patch.attemptCount !== undefined) next.attemptCount = patch.attemptCount;
    if (patch.options !== undefined) next.optionsJson = serializeJson(patch.options) ?? "{}";
    const errorPatch = patch.errorJson !== undefined ? patch.errorJson : patch.error;
    if (errorPatch !== undefined) next.errorJson = serializeJson(errorPatch);
    const resultPatch = patch.resultJson !== undefined ? patch.resultJson : patch.result;
    if (resultPatch !== undefined) next.resultJson = serializeJson(resultPatch);
    const nextStatus = (patch.status ?? existing.status) as ImportStatus;
    if (patch.completedAt === undefined && !existing.completedAt && isTerminalImportStatus(nextStatus)) {
      next.completedAt = now;
    }
    if (patch.startedAt === undefined && !existing.startedAt && nextStatus === "running") {
      next.startedAt = now;
    }
    this.db.update(schema.imports).set(next).where(eq(schema.imports.id, id)).run();
    return this.getImport(id);
  }


  async beginImport(input: {
    sourceId?: string;
    vendor: string;
    mode: "copy" | "clear";
    filename?: string;
    options?: JsonObject;
    jobId?: string;
    hash?: string;
    profile?: MbsksaccProfile;
    container?: MbsksaccContainer;
    formatVersion?: number;
    schemaVersion?: number;
    scope?: string;
    byteSize?: number;
    origin?: string;
    vendors?: string[];
    sourceMeta?: JsonObject;
  }): Promise<{ import: LibraryImportRecord; packId: string }> {
    const vendor = input.vendor?.trim();
    if (!vendor) throw new Error("Import vendor is required");
    const now = new Date().toISOString();
    const importId = newId("import");
    const packId = newId("pack");
    const packRow: PackInsert = {
      id: packId,
      hash: input.hash?.trim() || `import:${newId("hash")}`,
      filename: input.filename?.trim() || `import-${importId}.mbsksacc`,
      profile: input.profile ?? "readable",
      container: input.container ?? "zip",
      formatVersion: input.formatVersion ?? 1,
      schemaVersion: input.schemaVersion ?? 1,
      scope: input.scope ?? "library",
      vendorsJson: JSON.stringify(
        input.vendors?.length ? Array.from(new Set(input.vendors)) : [vendor],
      ),
      projectCount: 0,
      sessionCount: 0,
      messageCount: 0,
      eventCount: 0,
      assetCount: 0,
      byteSize: input.byteSize ?? 0,
      importedAt: now,
      sourceMetaJson:
        serializeJson({
          origin: input.origin ?? "import",
          importId,
          ...(input.sourceId ? { sourceId: input.sourceId } : {}),
          ...(input.sourceMeta ?? {}),
          mode: input.mode === "clear" ? "clear" : "copy",
        }) ?? "{}",
      origin: input.origin ?? "import",
      importId,
    };
    const importRow: typeof schema.imports.$inferInsert = {
      id: importId,
      sourceId: input.sourceId ?? null,
      vendor,
      mode: input.mode === "clear" ? "clear" : "copy",
      status: "running",
      createdAt: now,
      startedAt: now,
      completedAt: null,
      jobId: input.jobId ?? null,
      packId,
      totalCount: 0,
      importedCount: 0,
      failedCount: 0,
      skippedCount: 0,
      attemptCount: 1,
      optionsJson: serializeJson(input.options ?? {}) ?? "{}",
      errorJson: null,
      resultJson: null,
      updatedAt: now,
    };
    this.sqlite.transaction(() => {
      this.db.insert(schema.packs).values(packRow).run();
      this.db.insert(schema.imports).values(importRow).run();
    })();
    const inserted = this.db
      .select()
      .from(schema.imports)
      .where(eq(schema.imports.id, importId))
      .get()!;
    return { import: rowToImport(inserted), packId };
  }


  async appendImportSession(
    importId: string,
    input: {
      project?: CanonicalProject;
      session: CanonicalSession;
      events?: CanonicalEvent[];
      messages: CanonicalMessage[];
      assets?: Map<string, { data: Uint8Array; mime: string; ext: string; name: string | null }>;
    },
  ): Promise<{
    sessionId: string;
    logicalId: string;
    messageCount: number;
    partCount: number;
    assetCount: number;
    skipped: boolean;
  }> {
    const importRow = this.db
      .select()
      .from(schema.imports)
      .where(eq(schema.imports.id, importId))
      .get();
    if (!importRow) throw new Error(`Import not found: ${importId}`);
    const packId = importRow.packId ?? (await this.getImportPackId(importId));
    if (!packId) throw new Error(`Import ${importId} has no backing pack`);

    const mappedSessionId = `${packId}:ses:${input.session.id}`;
    const existing = this.db
      .select()
      .from(schema.sessions)
      .where(
        or(
          eq(schema.sessions.id, mappedSessionId),
          and(
            eq(schema.sessions.importId, importId),
            eq(schema.sessions.originVendorSessionId, input.session.id),
          ),
        )!,
      )
      .all()[0];
    if (existing) {
      const counts = this.sqlite
        .query(
          `SELECT
             (SELECT COUNT(*) FROM messages WHERE session_id = ?) AS messages,
             (SELECT COUNT(*) FROM parts WHERE session_id = ?) AS parts,
             (SELECT COUNT(DISTINCT asset_sha256) FROM parts WHERE session_id = ? AND asset_sha256 IS NOT NULL) AS assets`,
        )
        .get(existing.id, existing.id, existing.id) as {
        messages: number;
        parts: number;
        assets: number;
      };
      const existingLogicalId =
        existing.logicalId ?? input.session.logicalId ?? `${input.session.vendor}:${input.session.id}`;
      this.attachSessionTag(existingLogicalId, importTagFor(importId, existing.vendor));
      const existingStats = computeSessionStats(
        {
          vendor: input.session.vendor,
          createdAt: input.session.createdAt,
          updatedAt: input.session.updatedAt,
        },
        statsMessagesFromCanonical(input.messages ?? []),
      );
      this.writeSessionStats(existing.id, existingStats.stats, existingStats.activity);
      return {
        sessionId: existing.id,
        logicalId: existingLogicalId,
        messageCount: Number(counts.messages ?? 0),
        partCount: Number(counts.parts ?? 0),
        assetCount: Number(counts.assets ?? 0),
        skipped: true,
      };
    }

    const logicalId =
      input.session.logicalId ?? `${input.session.vendor}:${input.session.id}`;
    let projectId: string | null = null;
    let newProjectRow: ProjectInsert | null = null;
    if (input.project) {
      const projectLogicalId = input.project.logicalId ?? input.project.id;
      const mappedProjectId = `${packId}:proj:${input.project.id}`;
      let projectRow = this.db
        .select()
        .from(schema.projects)
        .where(
          or(
            eq(schema.projects.logicalId, projectLogicalId),
            eq(schema.projects.id, mappedProjectId),
          )!,
        )
        .all()[0];
      if (!projectRow) {
        projectRow = this.db
          .select()
          .from(schema.projects)
          .where(
            and(
              eq(schema.projects.packId, packId),
              eq(schema.projects.vendorProjectId, input.project.id),
            )!,
          )
          .all()[0];
      }
      if (projectRow) {
        projectId = projectRow.id;
      } else {
        newProjectRow = {
          id: mappedProjectId,
          packId,
          vendorProjectId: input.project.id,
          logicalId: projectLogicalId,
          name: input.project.name,
          worktree: input.project.worktree ?? "",
          iconColor: input.project.iconColor ?? null,
          createdAt: parseTimestamp(input.project.createdAt),
          updatedAt: parseTimestamp(input.project.updatedAt),
          vendorMetaJson: serializeJson(input.project.vendorMeta),
          adapter: input.session.vendor,
          provenanceJson: serializeJson(input.project.provenance),
        };
        projectId = mappedProjectId;
      }
    } else if (input.session.projectId) {
      const key = input.session.projectId;
      const projectRow = this.db
        .select()
        .from(schema.projects)
        .where(
          or(
            eq(schema.projects.id, key),
            eq(schema.projects.logicalId, key),
            eq(schema.projects.vendorProjectId, key),
          )!,
        )
        .all()[0];
      if (projectRow) projectId = projectRow.id;
    }

    let parentId: string | null = null;
    if (input.session.parentId) {
      const parentKey = input.session.parentId;
      const parentRow = this.db
        .select({ id: schema.sessions.id })
        .from(schema.sessions)
        .where(
          or(
            eq(schema.sessions.id, parentKey),
            eq(schema.sessions.logicalId, parentKey),
            and(
              eq(schema.sessions.importId, importId),
              eq(schema.sessions.originVendorSessionId, parentKey),
            ),
          )!,
        )
        .all()[0];
      parentId = parentRow?.id ?? `${packId}:ses:${parentKey}`;
    }

    const sessionRow: SessionInsert = {
      id: mappedSessionId,
      packId,
      projectId,
      parentId,
      parentCallId: input.session.parentCallId ?? null,
      relation: input.session.relation ?? null,
      title: canonicalTitleFor(input.session, input.messages ?? []),
      summary: input.session.summary ?? null,
      directory: input.session.directory ?? null,
      status: input.session.status ?? null,
      vendor: input.session.vendor,
      sourcePath: input.session.sourcePath ?? null,
      createdAt: parseTimestamp(input.session.createdAt),
      updatedAt: parseTimestamp(input.session.updatedAt),
      vendorMetaJson: serializeJson(input.session.vendorMeta),
      logicalId,
      originVendorSessionId: input.session.id,
      originVendorProjectId: input.session.projectId ?? null,
      adapter: input.session.vendor,
      sourceId:
        typeof input.session.provenance?.sourceId === "string"
          ? input.session.provenance.sourceId
          : null,
      provenanceJson: serializeJson(input.session.provenance),
      lifecycle: input.session.lifecycle ?? "imported",
      hiddenAt: input.session.hidden ? Date.now() : null,
      trashedAt: input.session.trashed ? Date.now() : null,
      starred: input.session.starred ? 1 : 0,
      pinned: input.session.pinned ? 1 : 0,
      importedAt: new Date().toISOString(),
      importId,
    };

    const stagedAssets = input.assets ?? new Map<string, { data: Uint8Array; mime: string; ext: string; name: string | null }>();
    const { assetRows, writtenPaths } = this.stageAssetsToDisk(stagedAssets);
    const sessionIdMap = new Map<string, string>([[input.session.id, mappedSessionId]]);
    const eventRows = buildEventRows(
      packId,
      [{ session: input.session, events: input.events ?? [] }],
      sessionIdMap,
    );
    const { messageRows, partRows } = buildMessageAndPartRows(
      packId,
      [{ session: input.session, messages: input.messages }],
      sessionIdMap,
    );
    const capturedStats = computeSessionStats(
      {
        vendor: input.session.vendor,
        createdAt: input.session.createdAt,
        updatedAt: input.session.updatedAt,
      },
      statsMessagesFromCanonical(input.messages ?? []),
    );

    try {
      this.sqlite.transaction(() => {
        if (newProjectRow) {
          this.db.insert(schema.projects).values(newProjectRow).run();
        }
        batchInsert(assetRows, (chunk) => {
          this.db.insert(schema.assets).values(chunk).onConflictDoNothing().run();
        });
        this.db.insert(schema.sessions).values(sessionRow).run();
        batchInsert(eventRows, (chunk) => {
          this.db.insert(schema.events).values(chunk).run();
        });
        batchInsert(messageRows, (chunk) => {
          this.db.insert(schema.messages).values(chunk).run();
        });
        batchInsert(partRows, (chunk) => {
          this.db.insert(schema.parts).values(chunk).run();
        });
        this.seedSessionMetadata([sessionRow]);
        this.writeSessionStats(mappedSessionId, capturedStats.stats, capturedStats.activity);
        this.attachSessionTag(logicalId, importTagFor(importId, sessionRow.vendor));
        this.refreshPackCounts(packId);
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

    const referencedAssets = new Set(
      partRows
        .map((row) => row.assetSha256)
        .filter((sha): sha is string => typeof sha === "string" && sha.length > 0),
    );
    return {
      sessionId: mappedSessionId,
      logicalId,
      messageCount: messageRows.length,
      partCount: partRows.length,
      assetCount: referencedAssets.size || assetRows.length,
      skipped: false,
    };
  }


  protected withPreCleanSummary(
    importId: string,
    resultJson: JsonObject | null | undefined,
  ): JsonObject | null | undefined {
    if (!resultJson || typeof resultJson !== "object") return resultJson;
    const hasStructuredImportResult =
      Object.prototype.hasOwnProperty.call(resultJson, "counts") ||
      Object.prototype.hasOwnProperty.call(resultJson, "sessions");
    if (!hasStructuredImportResult) return resultJson;
    try {
      const row = this.sqlite
        .query(
          `SELECT COUNT(*) AS chats,
                  COALESCE(SUM(prompt_count), 0) AS prompts,
                  COALESCE(SUM(message_count), 0) AS messages,
                  COALESCE(SUM(total_words), 0) AS words,
                  COALESCE(SUM(estimated_tokens), 0) AS estimated_tokens,
                  COALESCE(SUM(thinking_words), 0) AS thinking_words,
                  COALESCE(SUM(thinking_tokens), 0) AS thinking_tokens,
                  COALESCE(SUM(thinking_events), 0) AS thinking_events,
                  COALESCE(SUM(tool_call_count), 0) AS tool_calls,
                  COALESCE(SUM(tool_call_words), 0) AS tool_call_words,
                  COALESCE(SUM(tool_result_words), 0) AS tool_result_words,
                  COALESCE(SUM(loop_count), 0) AS loops
           FROM session_stats st
           INNER JOIN sessions s ON s.id = st.session_id
           WHERE s.import_id = ?`,
        )
        .get(importId) as Record<string, number | null> | null;
      const chats = Number(row?.chats ?? 0);
      if (!chats) return resultJson;
      return {
        ...resultJson,
        preCleanStats: {
          chats,
          prompts: Number(row?.prompts ?? 0),
          messages: Number(row?.messages ?? 0),
          words: Number(row?.words ?? 0),
          estimatedTokens: Number(row?.estimated_tokens ?? 0),
          thinkingWords: Number(row?.thinking_words ?? 0),
          thinkingTokens: Number(row?.thinking_tokens ?? 0),
          thinkingEvents: Number(row?.thinking_events ?? 0),
          toolCallCount: Number(row?.tool_calls ?? 0),
          toolCallWords: Number(row?.tool_call_words ?? 0),
          toolResultWords: Number(row?.tool_result_words ?? 0),
          loopCount: Number(row?.loops ?? 0),
        },
      };
    } catch {
      return resultJson;
    }
  }


  async finalizeImport(
    importId: string,
    patch: {
      status: "completed" | "partial" | "failed" | "canceled";
      importedCount: number;
      failedCount: number;
      skippedCount: number;
      totalCount: number;
      errorJson?: JsonObject | null;
      resultJson?: JsonObject | null;
      completedAt?: string;
    },
  ): Promise<LibraryImportRecord | null> {
    const resultJson = this.withPreCleanSummary(importId, patch.resultJson);
    const updated = await this.updateImport(importId, {
      status: patch.status,
      importedCount: patch.importedCount,
      failedCount: patch.failedCount,
      skippedCount: patch.skippedCount,
      totalCount: patch.totalCount,
      errorJson: patch.errorJson,
      resultJson,
      completedAt: patch.completedAt ?? new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    if (!updated) return null;
    const packId = updated.packId ?? (await this.getImportPackId(importId));
    if (packId) this.refreshPackCounts(packId);
    return updated;
  }


  async deleteImportData(
    id: string,
    hooks?: LibraryTaskHooks,
  ): Promise<LibraryImportDeleteResult> {
    const importRow = this.db.select().from(schema.imports).where(eq(schema.imports.id, id)).get();
    const packIds = new Set<string>();
    if (importRow?.packId) packIds.add(importRow.packId);
    const packsByImport = this.db
      .select({ id: schema.packs.id })
      .from(schema.packs)
      .where(eq(schema.packs.importId, id))
      .all();
    for (const row of packsByImport) packIds.add(row.id);
    const sessionsByImport = this.db
      .select({
        id: schema.sessions.id,
        packId: schema.sessions.packId,
        projectId: schema.sessions.projectId,
      })
      .from(schema.sessions)
      .where(eq(schema.sessions.importId, id))
      .all();
    for (const row of sessionsByImport) packIds.add(row.packId);
    const packIdList = Array.from(packIds);
    const existingPackRows = packIdList.length
      ? this.db
          .select({ id: schema.packs.id })
          .from(schema.packs)
          .where(inArray(schema.packs.id, packIdList))
          .all()
      : [];
    const deletedPacks = existingPackRows.length;

    const sessionRows = packIdList.length
      ? this.db
          .select({
            id: schema.sessions.id,
            packId: schema.sessions.packId,
            projectId: schema.sessions.projectId,
          })
          .from(schema.sessions)
          .where(
            or(
              inArray(schema.sessions.packId, packIdList),
              eq(schema.sessions.importId, id),
            )!,
          )
          .all()
      : sessionsByImport;
    const sessionIds = Array.from(new Set(sessionRows.map((row) => row.id)));
    if (!importRow && !packIdList.length && !sessionIds.length) {
      return {
        deleted: false,
        importId: id,
        packs: 0,
        sessions: 0,
        messages: 0,
        parts: 0,
        events: 0,
        projects: 0,
        assets: 0,
      };
    }

    const countForSessions = async (table: "messages" | "parts" | "events"): Promise<number> => {
      let total = 0;
      for (let i = 0; i < sessionIds.length; i += 400) {
        hooks?.throwIfCanceled?.();
        const chunk = sessionIds.slice(i, i + 400);
        const placeholders = chunk.map(() => "?").join(",");
        const row = this.sqlite
          .query(`SELECT count(*) AS count FROM ${table} WHERE session_id IN (${placeholders})`)
          .get(...chunk) as { count?: number } | null;
        total += Number(row?.count ?? 0);
        await yieldToEventLoop();
      }
      return total;
    };

    const messageCount = sessionIds.length ? await countForSessions("messages") : 0;
    const partCount = sessionIds.length ? await countForSessions("parts") : 0;
    const eventCount = sessionIds.length ? await countForSessions("events") : 0;

    const projectIds = new Set<string>();
    for (const row of sessionRows) {
      if (row.projectId) projectIds.add(row.projectId);
    }
    if (packIdList.length) {
      const projectRows = this.db
        .select({ id: schema.projects.id })
        .from(schema.projects)
        .where(inArray(schema.projects.packId, packIdList))
        .all();
      for (const row of projectRows) projectIds.add(row.id);
    }

    let assets = 0;
    if (sessionIds.length) {
      const removed = await this.deleteSessions(sessionIds, hooks);
      assets = Number((removed as { assets?: number }).assets ?? 0);
    }
    // Delete packs that remained (for example packs with no sessions) and
    // clear their FTS entries before removing the pack row.
    for (const packId of packIdList) {
      hooks?.throwIfCanceled?.();
      const stillThere = this.db
        .select({ id: schema.packs.id })
        .from(schema.packs)
        .where(eq(schema.packs.id, packId))
        .get();
      if (!stillThere) continue;
      deletePackFtsEntries(this.sqlite, packId);
      this.db.delete(schema.packs).where(eq(schema.packs.id, packId)).run();
      await yieldToEventLoop();
    }
    let deletedProjects = 0;
    for (const projectId of projectIds) {
      hooks?.throwIfCanceled?.();
      const remaining = this.db
        .select({ id: schema.sessions.id })
        .from(schema.sessions)
        .where(eq(schema.sessions.projectId, projectId))
        .limit(1)
        .get();
      if (remaining) continue;
      this.db.delete(schema.projects).where(eq(schema.projects.id, projectId)).run();
      deletedProjects += this.lastChanges();
      await yieldToEventLoop();
    }
    if (importRow) {
      this.db.delete(schema.imports).where(eq(schema.imports.id, id)).run();
    }

    return {
      deleted: true,
      importId: id,
      packs: deletedPacks,
      sessions: sessionIds.length,
      messages: messageCount,
      parts: partCount,
      events: eventCount,
      projects: deletedProjects,
      assets,
    };
  }

}
