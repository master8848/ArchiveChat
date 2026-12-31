/**
 * store-base.ts
 *
 * What is in this file:
 * - `LibraryStoreBase`: connection setup, schema migration, FTS table
 *   initialization, and the import-tag backfill run at startup.
 * - Core private/protected infrastructure shared by every other store chunk:
 *   SQL visibility filters, session metadata decoration (tags, sizes, titles),
 *   session tag synchronization helpers, settings accessors, pack count
 *   refresh, and delete-progress/orphaned-asset cleanup utilities.
 *
 * This is the root of the inheritance chain that ends in DrizzleLibraryStore.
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
import {
  ARCHIVE_LIST_ID,
  ARCHIVE_LIST_NAME,
  isArchiveMarkKind,
  normalizeSavedListItemKind,
  type SavedListItemKind,
} from "@archive-chat/shared/archive";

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
import {
  computeSessionStats,
  statsMessagesFromStored,
  type ComputedActivityDay,
  type ComputedSessionStats,
} from "./stats";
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

export class LibraryStoreBase {
  readonly id = "library";
  readonly label = "App Library";
  readonly kind = "library" as const;
  readonly source: SourceDescriptor;
  readonly capabilities: Capabilities = { ...LIBRARY_CAPABILITIES };
  readonly dbPath: string;
  readonly assetsDir: string;

  protected readonly sqlite: Database;
  protected readonly db: BunSQLiteDatabase<typeof schema>;
  constructor(dbPath: string, options?: { assetsDir?: string; migrationsFolder?: string }) {
    this.dbPath = resolve(dbPath);
    const baseDir = dirname(this.dbPath);
    this.assetsDir = resolve(options?.assetsDir ?? join(baseDir, "assets"));
    this.source = { kind: "library", path: this.dbPath };

    mkdirSync(baseDir, { recursive: true });
    mkdirSync(this.assetsDir, { recursive: true });

    this.sqlite = new Database(this.dbPath);
    this.sqlite.exec(
      "PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA recursive_triggers = ON; PRAGMA busy_timeout = 5000;",
    );

    this.db = drizzle(this.sqlite, { schema });
    const migrationsFolder = options?.migrationsFolder ?? join(import.meta.dir, "migrations");
    migrate(this.db, { migrationsFolder });
    ensureFtsTables(this.sqlite);
    this.backfillImportTags();
  }


  protected backfillImportTags(): void {
    const flag = this.db
      .select({ key: schema.settings.key })
      .from(schema.settings)
      .where(eq(schema.settings.key, "import_tags_backfilled_v1"))
      .get();
    if (flag) return;
    const sessionColumns = this.sqlite.query("PRAGMA table_info(sessions)").all() as Array<{
      name: string;
    }>;
    if (!sessionColumns.some((column) => column.name === "import_id")) return;
    const rows = this.sqlite
      .query(
        `SELECT id, logical_id, vendor, import_id FROM sessions WHERE import_id IS NOT NULL AND trim(import_id) <> ''`,
      )
      .all() as Array<{
      id: string;
      logical_id: string | null;
      vendor: string;
      import_id: string;
    }>;
    this.sqlite.transaction(() => {
      for (const row of rows) {
        const logicalId = row.logical_id ?? `${row.vendor}:${row.id}`;
        this.attachSessionTag(logicalId, importTagFor(row.import_id, row.vendor));
      }
      this.db
        .insert(schema.settings)
        .values({
          key: "import_tags_backfilled_v1",
          value: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        })
        .onConflictDoNothing()
        .run();
    })();
  }


  /**
   * Returns the hidden archive list row, creating it on first use. The archive
   * list is a regular saved list with a hardcoded id, so every list API can
   * address it while normal list surfaces filter it out.
   */
  protected ensureArchiveListRow(): typeof schema.savedLists.$inferSelect {
    const existing = this.db
      .select()
      .from(schema.savedLists)
      .where(eq(schema.savedLists.id, ARCHIVE_LIST_ID))
      .get();
    if (existing) return existing;
    const now = new Date().toISOString();
    const row = {
      id: ARCHIVE_LIST_ID,
      name: ARCHIVE_LIST_NAME,
      pinned: 0,
      parentId: null,
      createdAt: now,
      updatedAt: now,
    };
    this.db.insert(schema.savedLists).values(row).run();
    return row;
  }


  protected archiveListItems(): Array<typeof schema.savedListItems.$inferSelect> {
    return this.db
      .select()
      .from(schema.savedListItems)
      .where(eq(schema.savedListItems.listId, ARCHIVE_LIST_ID))
      .all();
  }


  protected addArchiveListEntry(
    kind: SavedListItemKind,
    chatId: string,
    label: string,
    options: { messageId?: string | null; addedAt?: string } = {},
  ): string {
    this.ensureArchiveListRow();
    const normalizedKind = normalizeSavedListItemKind(kind);
    const trimmedChatId = String(chatId ?? "").trim();
    const normalizedMessageId = options.messageId ? String(options.messageId) : null;
    const existing = this.archiveListItems().find(
      (item) =>
        item.kind === normalizedKind &&
        item.chatId === trimmedChatId &&
        (item.messageId ?? null) === normalizedMessageId,
    );
    if (existing) return existing.id;
    const now = options.addedAt ?? new Date().toISOString();
    const id = newId("item");
    this.db
      .insert(schema.savedListItems)
      .values({
        id,
        listId: ARCHIVE_LIST_ID,
        kind: normalizedKind,
        chatId: trimmedChatId,
        messageId: normalizedMessageId,
        label: String(label ?? "").trim() || trimmedChatId,
        addedAt: now,
      })
      .run();
    this.db
      .update(schema.savedLists)
      .set({ updatedAt: new Date().toISOString() })
      .where(eq(schema.savedLists.id, ARCHIVE_LIST_ID))
      .run();
    return id;
  }


  protected deleteArchiveListEntries(
    predicate: (item: typeof schema.savedListItems.$inferSelect) => boolean,
  ): number {
    const victims = this.archiveListItems().filter(predicate);
    for (const item of victims) {
      this.db
        .delete(schema.savedListItems)
        .where(eq(schema.savedListItems.id, item.id))
        .run();
    }
    if (victims.length > 0) {
      this.db
        .update(schema.savedLists)
        .set({ updatedAt: new Date().toISOString() })
        .where(eq(schema.savedLists.id, ARCHIVE_LIST_ID))
        .run();
    }
    return victims.length;
  }


  protected sessionRowsForChatId(chatId: string): Array<typeof schema.sessions.$inferSelect> {
    const raw = String(chatId ?? "").trim();
    if (!raw) return [];
    const candidates = new Set<string>([raw]);
    const doubleColon = raw.indexOf("::");
    if (doubleColon >= 0) {
      const rest = raw.slice(doubleColon + 2).trim();
      if (rest) candidates.add(rest);
    }
    const conditions = Array.from(candidates).flatMap((candidate) => [
      eq(schema.sessions.id, candidate),
      eq(schema.sessions.logicalId, candidate),
      eq(schema.sessions.originVendorSessionId, candidate),
    ]);
    return this.db
      .select()
      .from(schema.sessions)
      .where(or(...conditions))
      .all();
  }


  protected sessionMatchesArchiveChatId(
    itemChatId: string,
    session: typeof schema.sessions.$inferSelect,
    logicalSessionId: string,
  ): boolean {
    const candidates = new Set<string>([
      session.id,
      logicalSessionId,
      session.logicalId ?? `${session.vendor}:${session.id}`,
      session.originVendorSessionId ?? "",
    ]);
    if (candidates.has(itemChatId)) return true;
    for (const candidate of candidates) {
      if (!candidate) continue;
      if (itemChatId.endsWith(`::${candidate}`)) return true;
    }
    return false;
  }


  /** Mirror a chat's hidden/archived state into the hidden archive list. */
  protected syncArchiveChatItem(logicalSessionId: string, archived: boolean): void {
    const session = this.db
      .select()
      .from(schema.sessions)
      .where(eq(schema.sessions.logicalId, logicalSessionId))
      .get();
    const chatId = session?.id ?? logicalSessionId;
    if (archived) {
      this.addArchiveListEntry(
        "chat",
        chatId,
        session?.title ?? logicalSessionId,
      );
      return;
    }
    this.deleteArchiveListEntries(
      (item) =>
        (item.kind === "chat" || item.kind === "message") &&
        this.sessionMatchesArchiveChatId(
          item.chatId,
          session ?? {
            id: logicalSessionId,
            logicalId: logicalSessionId,
            originVendorSessionId: null,
          } as typeof schema.sessions.$inferSelect,
          logicalSessionId,
        ),
    );
  }


  /**
   * Set a chat's hidden flag directly when the archive list is the source of
   * truth (adding/removing chat items through list APIs).
   */
  protected setSessionHiddenFromArchive(chatId: string, archived: boolean): void {
    const rows = this.sessionRowsForChatId(chatId);
    const now = new Date().toISOString();
    for (const session of rows) {
      const logicalSessionId = session.logicalId ?? `${session.vendor}:${session.id}`;
      const existing = this.db
        .select()
        .from(schema.sessionMetadata)
        .where(eq(schema.sessionMetadata.logicalSessionId, logicalSessionId))
        .get();
      if (existing) {
        this.db
          .update(schema.sessionMetadata)
          .set({ hidden: archived ? 1 : 0, updatedAt: now })
          .where(eq(schema.sessionMetadata.logicalSessionId, logicalSessionId))
          .run();
      } else if (archived) {
        this.db
          .insert(schema.sessionMetadata)
          .values({
            logicalSessionId,
            starred: session.starred ? 1 : 0,
            pinned: session.pinned ? 1 : 0,
            hidden: 1,
            trashed: session.trashedAt ? 1 : 0,
            lifecycle: (session.lifecycle as "imported") ?? "imported",
            note: null,
            provenanceJson: "{}",
            createdAt: now,
            updatedAt: now,
          })
          .run();
      }
      this.db
        .update(schema.sessions)
        .set({ hiddenAt: archived ? Date.now() : null })
        .where(eq(schema.sessions.id, session.id))
        .run();
    }
  }


  /** Mirror an archive mark (provider/folder/project) into the archive list. */
  protected syncArchiveMarkItem(
    kind: SavedListItemKind,
    ref: string,
    archived: boolean,
  ): void {
    if (!isArchiveMarkKind(kind)) return;
    if (archived) {
      this.addArchiveListEntry(kind, ref, ref);
      return;
    }
    this.deleteArchiveListEntries(
      (item) => item.kind === kind && item.chatId === ref,
    );
  }


  /**
   * Migrate legacy archive marks and hidden session metadata into the hidden
   * archive list. Runs once per library, and can be forced after a backup
   * restore brings legacy state back in.
   */
  protected syncArchiveListFromLegacy(force = false): void {
    const flagKey = "archive_list_migrated_v1";
    if (!force) {
      const migrated = this.db
        .select({ key: schema.settings.key })
        .from(schema.settings)
        .where(eq(schema.settings.key, flagKey))
        .get();
      if (migrated) return;
    }
    this.ensureArchiveListRow();
    this.sqlite.transaction(() => {
      const marks = this.db.select().from(schema.archiveMarks).all();
      for (const mark of marks) {
        if (!isArchiveMarkKind(mark.kind)) continue;
        this.addArchiveListEntry(mark.kind, mark.ref, mark.ref, {
          addedAt: mark.createdAt,
        });
      }
      const hiddenRows = this.db
        .select()
        .from(schema.sessionMetadata)
        .where(eq(schema.sessionMetadata.hidden, 1))
        .all();
      for (const meta of hiddenRows) {
        const session = this.db
          .select()
          .from(schema.sessions)
          .where(eq(schema.sessions.logicalId, meta.logicalSessionId))
          .get();
        this.addArchiveListEntry(
          "chat",
          session?.id ?? meta.logicalSessionId,
          session?.title ?? meta.logicalSessionId,
          { addedAt: meta.updatedAt },
        );
      }
      this.db
        .insert(schema.settings)
        .values({
          key: flagKey,
          value: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        })
        .onConflictDoUpdate({
          target: schema.settings.key,
          set: { value: new Date().toISOString() },
        })
        .run();
    })();
  }


  protected visibilitySql(alias: string, query?: { includeHidden?: boolean; includeTrashed?: boolean; includePurged?: boolean }): string {
    const clauses: string[] = [];
    if (!query?.includeHidden) clauses.push("sm.hidden = 1");
    if (!query?.includeTrashed) clauses.push("sm.trashed = 1");
    if (!query?.includePurged) clauses.push("sm.lifecycle = 'purged'");
    if (!clauses.length) return "1 = 1";
    const logical = `COALESCE(${alias}.logical_id, ${alias}.vendor || ':' || ${alias}.id)`;
    return `NOT EXISTS (SELECT 1 FROM session_metadata sm WHERE sm.logical_session_id = ${logical} AND (${clauses.join(" OR ")}))`;
  }


  protected metadataWithTags(row: typeof schema.sessionMetadata.$inferSelect | undefined, tags: string[]): LibrarySessionMetadata | null {
    if (!row) return null;
    return {
      logicalSessionId: row.logicalSessionId,
      starred: row.starred === 1,
      pinned: row.pinned === 1,
      hidden: row.hidden === 1,
      archived: row.hidden === 1,
      trashed: row.trashed === 1,
      lifecycle: row.lifecycle as SessionLifecycle,
      note: row.note,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      tags,
      provenance: parseJSON(row.provenanceJson) ?? {},
    };
  }


  protected metadataFor(
    logicalSessionId: string,
    row: typeof schema.sessionMetadata.$inferSelect | undefined,
    tags: string[],
  ): LibrarySessionMetadata | null {
    const meta = this.metadataWithTags(row, tags);
    if (meta) return meta;
    if (!tags.length) return null;
    const now = new Date().toISOString();
    return {
      logicalSessionId,
      starred: false,
      pinned: false,
      hidden: false,
      archived: false,
      trashed: false,
      lifecycle: "imported",
      note: null,
      createdAt: now,
      updatedAt: now,
      tags,
      provenance: {},
    };
  }


  protected tagsByLogicalId(): Map<string, string[]> {
    const rows = this.sqlite
      .query(
        `SELECT st.logical_session_id AS logical_id, t.name AS name
         FROM session_tags st INNER JOIN tags t ON t.id = st.tag_id
         ORDER BY t.name ASC`,
      )
      .all() as Array<{ logical_id: string; name: string }>;
    const map = new Map<string, string[]>();
    for (const row of rows) {
      const list = map.get(row.logical_id) ?? [];
      list.push(row.name);
      map.set(row.logical_id, list);
    }
    return map;
  }


  protected decorateSessions(sessions: Session[]): Session[] {
    if (!sessions.length) return sessions;
    const tagsMap = this.tagsByLogicalId();
    const metadataRows = this.db.select().from(schema.sessionMetadata).all();
    const metadataMap = new Map<string, LibrarySessionMetadata>();
    for (const row of metadataRows) {
      const meta = this.metadataFor(row.logicalSessionId, row, tagsMap.get(row.logicalSessionId) ?? []);
      if (meta) metadataMap.set(row.logicalSessionId, meta);
    }
    for (const [logicalId, tags] of tagsMap.entries()) {
      if (metadataMap.has(logicalId)) continue;
      const meta = this.metadataFor(logicalId, undefined, tags);
      if (meta) metadataMap.set(logicalId, meta);
    }
    const sessionIds = Array.from(new Set(sessions.map((session) => session.id)));
    const sizeMap = new Map<string, number>();
    if (sessionIds.length) {
      const placeholders = sessionIds.map(() => "?").join(",");
      const sizeRows = this.sqlite
        .query(
          `SELECT session_id AS session_id,
                  CAST(COALESCE(SUM(
                    COALESCE(LENGTH(CAST(text_content AS BLOB)), 0) +
                    COALESCE(LENGTH(CAST(data_json AS BLOB)), 0)
                  ), 0) AS INTEGER) AS bytes
           FROM parts
           WHERE session_id IN (${placeholders})
           GROUP BY session_id`,
        )
        .all(...sessionIds) as Array<{ session_id: string; bytes: number }>;
      for (const row of sizeRows) {
        sizeMap.set(row.session_id, Number(row.bytes) || 0);
      }
    }
    return sessions.map((session) => {
      let resolved = session;
      if (isPlaceholderTitle(resolved.title)) {
        const fallback = this.lookupSessionTitle(resolved.id);
        if (fallback) resolved = { ...resolved, title: fallback };
      }
      return {
        ...this.applyMetaToSession(resolved, metadataMap),
        byteSize: sizeMap.get(resolved.id) ?? 0,
      };
    });
  }


  protected lookupSessionTitle(sessionId: string): string | null {
    try {
      const row = this.sqlite
        .query(
          `SELECT p.text_content AS text
           FROM messages m
           INNER JOIN parts p ON p.message_id = m.id
           WHERE m.session_id = ?
             AND lower(coalesce(m.role, '')) = 'user'
             AND p.type = 'text'
             AND p.text_content IS NOT NULL
             AND trim(p.text_content) <> ''
           ORDER BY m.ordinal ASC, p.ordinal ASC
           LIMIT 1`,
        )
        .get(sessionId) as { text: string | null } | null;
      return titleFromText(row?.text);
    } catch {
      return null;
    }
  }


  protected applyMetaToSession(session: Session, metadataMap: Map<string, LibrarySessionMetadata>): Session {
    const logicalId = session.logicalId ?? `${session.vendor}:${session.id}`;
    const meta = metadataMap.get(logicalId);
    if (!meta) return { ...session, logicalId };
    return {
      ...session,
      logicalId,
      lifecycle: meta.lifecycle,
      hidden: meta.hidden,
      trashed: meta.trashed,
      starred: meta.starred,
      pinned: meta.pinned,
      tags: meta.tags,
      provenance: meta.provenance,
    };
  }


  protected ensureTagSync(name: string): string {
    const existing = this.db
      .select({ id: schema.tags.id })
      .from(schema.tags)
      .where(eq(schema.tags.name, name))
      .get();
    if (existing) return existing.id;
    const id = newId("tag");
    this.db
      .insert(schema.tags)
      .values({ id, name, color: null, createdAt: new Date().toISOString() })
      .run();
    return id;
  }


  protected attachSessionTag(logicalId: string, name: string): void {
    const tagId = this.ensureTagSync(name);
    this.db
      .insert(schema.sessionTags)
      .values({ tagId, logicalSessionId: logicalId, createdAt: new Date().toISOString() })
      .onConflictDoNothing()
      .run();
  }


  protected async reportDeleteProgress(
    hooks: LibraryTaskHooks | undefined,
    progress: number,
    total: number,
    message: string,
  ): Promise<void> {
    await hooks?.onProgress?.({ progress, total, message });
  }


  protected writeSessionStats(
    sessionId: string,
    stats: ComputedSessionStats,
    activity: ComputedActivityDay[],
    options: { overwrite?: boolean } = {},
  ): void {
    if (options.overwrite) {
      this.db.delete(schema.sessionActivity).where(eq(schema.sessionActivity.sessionId, sessionId)).run();
      this.db.delete(schema.sessionStats).where(eq(schema.sessionStats.sessionId, sessionId)).run();
    }
    const existing = this.db
      .select({ sessionId: schema.sessionStats.sessionId })
      .from(schema.sessionStats)
      .where(eq(schema.sessionStats.sessionId, sessionId))
      .get();
    if (!existing) {
      this.db
        .insert(schema.sessionStats)
        .values({
          sessionId,
          capturedAt: new Date().toISOString(),
          promptCount: stats.promptCount,
          userMessageCount: stats.userMessageCount,
          assistantMessageCount: stats.assistantMessageCount,
          messageCount: stats.messageCount,
          totalWords: stats.totalWords,
          estimatedTokens: stats.estimatedTokens,
          thinkingWords: stats.thinkingWords,
          thinkingTokens: stats.thinkingTokens,
          thinkingEvents: stats.thinkingEvents,
          toolCallCount: stats.toolCallCount,
          toolCallWords: stats.toolCallWords,
          toolCallTokens: stats.toolCallTokens,
          toolResultWords: stats.toolResultWords,
          toolResultTokens: stats.toolResultTokens,
          loopCount: stats.loopCount,
          modelsJson: serializeJson(stats.models) ?? "{}",
          providersJson: serializeJson(stats.providers) ?? "{}",
        })
        .run();
    }
    const existingDays = new Set(
      this.db
        .select({ day: schema.sessionActivity.day })
        .from(schema.sessionActivity)
        .where(eq(schema.sessionActivity.sessionId, sessionId))
        .all()
        .map((row) => row.day),
    );
    for (const day of activity) {
      if (existingDays.has(day.day)) continue;
      this.db
        .insert(schema.sessionActivity)
        .values({
          sessionId,
          day: day.day,
          messages: day.messages,
          prompts: day.prompts,
          words: day.words,
          estimatedTokens: day.estimatedTokens,
          thinkingWords: day.thinkingWords,
          thinkingTokens: day.thinkingTokens,
          thinkingEvents: day.thinkingEvents,
          toolCallCount: day.toolCallCount,
          toolCallWords: day.toolCallWords,
          toolCallTokens: day.toolCallTokens,
          toolResultWords: day.toolResultWords,
          toolResultTokens: day.toolResultTokens,
          loopCount: day.loopCount,
        })
        .run();
    }
  }


  protected computeStoredSessionStats(sessionId: string): {
    identity: { vendor: string | null; createdAt: number | null; updatedAt: number | null };
    stats: ComputedSessionStats;
    activity: ComputedActivityDay[];
  } | null {
    const sessionRow = this.db
      .select({
        id: schema.sessions.id,
        vendor: schema.sessions.vendor,
        createdAt: schema.sessions.createdAt,
        updatedAt: schema.sessions.updatedAt,
      })
      .from(schema.sessions)
      .where(eq(schema.sessions.id, sessionId))
      .get();
    if (!sessionRow) return null;
    const messageRows = this.db
      .select({
        id: schema.messages.id,
        role: schema.messages.role,
        kind: schema.messages.kind,
        modelId: schema.messages.modelId,
        providerId: schema.messages.providerId,
        createdAt: schema.messages.createdAt,
        ordinal: schema.messages.ordinal,
      })
      .from(schema.messages)
      .where(eq(schema.messages.sessionId, sessionId))
      .orderBy(asc(schema.messages.ordinal), asc(schema.messages.id))
      .all();
    const partRows = this.db
      .select({
        messageId: schema.parts.messageId,
        type: schema.parts.type,
        textContent: schema.parts.textContent,
        dataJson: schema.parts.dataJson,
        ordinal: schema.parts.ordinal,
      })
      .from(schema.parts)
      .where(eq(schema.parts.sessionId, sessionId))
      .orderBy(asc(schema.parts.ordinal), asc(schema.parts.id))
      .all();
    const partsByMessage = new Map<string, typeof partRows>();
    for (const row of partRows) {
      const list = partsByMessage.get(row.messageId) ?? [];
      list.push(row);
      partsByMessage.set(row.messageId, list);
    }
    const messages = statsMessagesFromStored(
      messageRows.map((message) => ({
        role: message.role,
        kind: message.kind,
        modelId: message.modelId,
        providerId: message.providerId,
        createdAt: message.createdAt,
        parts: partsByMessage.get(message.id) ?? [],
      })),
    );
    const identity = {
      vendor: sessionRow.vendor,
      createdAt: sessionRow.createdAt,
      updatedAt: sessionRow.updatedAt,
    };
    const computed = computeSessionStats(identity, messages);
    return { identity, ...computed };
  }


  protected async pruneOrphanedAssets(
    candidateShas: string[],
    hooks?: LibraryTaskHooks,
  ): Promise<number> {
    let removed = 0;
    let processed = 0;
    for (const sha of candidateShas) {
      processed += 1;
      if (processed % 20 === 0) {
        hooks?.throwIfCanceled?.();
        await yieldToEventLoop();
      }
      const stillUsed = this.db
        .select({ id: schema.parts.id })
        .from(schema.parts)
        .where(eq(schema.parts.assetSha256, sha))
        .limit(1)
        .get();
      if (stillUsed) continue;

      const assetRow = this.db
        .select()
        .from(schema.assets)
        .where(eq(schema.assets.sha256, sha))
        .get();
      if (!assetRow) continue;

      this.db.delete(schema.assets).where(eq(schema.assets.sha256, sha)).run();
      removed += 1;
      if (assetRow.storagePath) {
        const base = resolve(this.assetsDir);
        const resolved = resolve(assetRow.storagePath);
        if (resolved.startsWith(`${base}${sep}`) && existsSync(resolved)) {
          try {
            unlinkSync(resolved);
          } catch {
            // ignore missing or locked asset file
          }
        }
      }
    }
    return removed;
  }


  async getSetting(key: string): Promise<string | null> {
    const row = this.db.select().from(schema.settings).where(eq(schema.settings.key, key)).get();
    return row ? row.value : null;
  }


  async setSetting(key: string, value: string): Promise<void> {
    const updatedAt = new Date().toISOString();
    this.db
      .insert(schema.settings)
      .values({ key, value, updatedAt })
      .onConflictDoUpdate({
        target: schema.settings.key,
        set: { value, updatedAt },
      })
      .run();
  }



  protected refreshPackCounts(packId: string): void {
    const counts = this.sqlite
      .query(
        `SELECT
           (SELECT COUNT(*) FROM sessions WHERE pack_id = ?) AS sessions,
           (SELECT COUNT(*) FROM messages WHERE pack_id = ?) AS messages,
           (SELECT COUNT(*) FROM events WHERE pack_id = ?) AS events,
           (SELECT COUNT(DISTINCT asset_sha256) FROM parts WHERE pack_id = ? AND asset_sha256 IS NOT NULL) AS assets,
           (SELECT COALESCE(SUM(LENGTH(COALESCE(text_content, '')) + LENGTH(COALESCE(data_json, ''))), 0) FROM parts WHERE pack_id = ?) AS bytes`,
      )
      .get(packId, packId, packId, packId, packId) as {
      sessions: number;
      messages: number;
      events: number;
      assets: number;
      bytes: number;
    };
    this.db
      .update(schema.packs)
      .set({
        sessionCount: Number(counts.sessions ?? 0),
        messageCount: Number(counts.messages ?? 0),
        eventCount: Number(counts.events ?? 0),
        assetCount: Number(counts.assets ?? 0),
        byteSize: Number(counts.bytes ?? 0),
      })
      .where(eq(schema.packs.id, packId))
      .run();
  }


  protected lastChanges(): number {
    const row = this.sqlite.query("SELECT changes() AS count").get() as {
      count: number;
    } | null;
    return Number(row?.count ?? 0);
  }

}
