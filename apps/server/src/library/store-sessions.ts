/**
 * store-sessions.ts
 *
 * What is in this file:
 * - `LibraryStoreSessions` extends LibraryStorePacks with the read side of
 *   sessions and projects: project listing/lookup, session queries (project,
 *   pack, search, single session, key existence), transcripts/messages,
 *   events, subagent lookup, library stats and settings-adjacent reads.
 * - Tag and session metadata management: list/create/delete/update tags,
 *   per-session metadata and flags, and tag assignment (setSessionTags).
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
  ArchiveMark,
  ArchiveMarkKind,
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
import { LibraryStorePacks } from "./store-packs";

export class LibraryStoreSessions extends LibraryStorePacks {
  async listProjects(): Promise<Project[]> {
    const rows = this.db
      .select()
      .from(schema.projects)
      .orderBy(desc(schema.projects.updatedAt), asc(schema.projects.name))
      .all();
    const statsRows = this.sqlite
      .query(
        `SELECT s.project_id AS project_id,
                COUNT(DISTINCT s.id) AS session_count,
                CAST(COALESCE(SUM(
                  COALESCE(LENGTH(CAST(p.text_content AS BLOB)), 0) +
                  COALESCE(LENGTH(CAST(p.data_json AS BLOB)), 0)
                ), 0) AS INTEGER) AS bytes
         FROM sessions s
         LEFT JOIN parts p ON p.session_id = s.id
         WHERE s.project_id IS NOT NULL
         GROUP BY s.project_id`,
      )
      .all() as Array<{ project_id: string; session_count: number; bytes: number }>;
    const statsMap = new Map(
      statsRows.map((row) => [
        row.project_id,
        { sessionCount: Number(row.session_count) || 0, byteSize: Number(row.bytes) || 0 },
      ]),
    );
    return rows.map((row) => {
      const stats = statsMap.get(row.id);
      return {
        ...rowToProject(row),
        sessionCount: stats?.sessionCount ?? 0,
        byteSize: stats?.byteSize ?? 0,
      };
    });
  }


  async getProject(id: string): Promise<Project | null> {
    const row = this.db.select().from(schema.projects).where(eq(schema.projects.id, id)).get();
    return row ? rowToProject(row) : null;
  }


  protected querySessionsRaw(
    whereSql: string,
    params: (string | number)[],
    limit: number,
    offset: number,
  ): SessionPage {
    const countRow = this.sqlite
      .query(`SELECT COUNT(*) AS total FROM sessions s WHERE ${whereSql}`)
      .get(...params) as { total: number } | null;
    const total = Number(countRow?.total ?? 0);
    if (total === 0) return { total: 0, sessions: [] };

    const rows = this.sqlite
      .query(
        `SELECT s.*, p.name AS project_name, p.worktree AS project_worktree
         FROM sessions s
         LEFT JOIN projects p ON p.id = s.project_id
         WHERE ${whereSql}
         ORDER BY COALESCE(s.updated_at, s.created_at, 0) DESC, s.id ASC
         LIMIT ? OFFSET ?`,
      )
      .all(...params, limit, offset) as RawSessionJoinRow[];

    return { total, sessions: this.decorateSessions(rows.map(rawJoinRowToSession)) };
  }


  async listProjectSessions(projectId: string, query: SessionQuery): Promise<SessionPage> {
    const trimmed = (query.q ?? "").trim();
    const visible = this.visibilitySql("s", query);
    if (!trimmed) {
      return this.querySessionsRaw(`s.project_id = ? AND ${visible}`, [projectId], query.limit, query.offset);
    }
    const escaped = escapeFtsQuery(trimmed);
    if (!escaped) return { total: 0, sessions: [] };
    const { whereSql, params } = buildSearchWhereClause(escaped, query.scope ?? "all", projectId);
    return this.querySessionsRaw(`${whereSql} AND ${visible}`, params, query.limit, query.offset);
  }


  async listAllSessions(options?: {
    includeHidden?: boolean;
    includeTrashed?: boolean;
    includePurged?: boolean;
  }): Promise<Session[]> {
    const visibility = this.visibilitySql("s", {
      includeHidden: options?.includeHidden ?? true,
      includeTrashed: options?.includeTrashed ?? true,
      includePurged: options?.includePurged ?? false,
    });
    const rows = this.sqlite
      .query(
        `SELECT s.*, p.name AS project_name, p.worktree AS project_worktree
         FROM sessions s
         LEFT JOIN projects p ON p.id = s.project_id
         WHERE ${visibility}
         ORDER BY COALESCE(s.updated_at, s.created_at, 0) DESC, s.id ASC`,
      )
      .all() as RawSessionJoinRow[];
    return this.decorateSessions(rows.map(rawJoinRowToSession));
  }


  async listSessions(projectId?: string): Promise<Session[]> {
    const whereSql = projectId !== undefined ? "s.project_id = ?" : "1 = 1";
    const params = projectId !== undefined ? [projectId] : [];
    const visible = this.visibilitySql("s");
    const rows = this.sqlite
      .query(
        `SELECT s.*, p.name AS project_name, p.worktree AS project_worktree
         FROM sessions s
         LEFT JOIN projects p ON p.id = s.project_id
         WHERE ${whereSql} AND ${visible}
         ORDER BY COALESCE(s.updated_at, s.created_at, 0) DESC, s.id ASC`,
      )
      .all(...params) as RawSessionJoinRow[];
    return this.decorateSessions(rows.map(rawJoinRowToSession));
  }


  async listPackSessions(packId: string): Promise<Session[]> {
    const rows = this.sqlite
      .query(
        `SELECT s.*, p.name AS project_name, p.worktree AS project_worktree
         FROM sessions s
         LEFT JOIN projects p ON p.id = s.project_id
         WHERE s.pack_id = ?
         ORDER BY COALESCE(s.updated_at, s.created_at, 0) DESC, s.id ASC`,
      )
      .all(packId) as RawSessionJoinRow[];
    return this.decorateSessions(rows.map(rawJoinRowToSession));
  }


  async searchSessions(query: SessionQuery): Promise<SessionPage> {
    const trimmed = (query.q ?? "").trim();
    const visible = this.visibilitySql("s", query);
    if (!trimmed) {
      return this.querySessionsRaw(`1 = 1 AND ${visible}`, [], query.limit, query.offset);
    }
    const escaped = escapeFtsQuery(trimmed);
    if (!escaped) return { total: 0, sessions: [] };
    const { whereSql, params } = buildSearchWhereClause(escaped, query.scope ?? "all");
    return this.querySessionsRaw(`${whereSql} AND ${visible}`, params, query.limit, query.offset);
  }


  async getSession(sessionId: string): Promise<Session | null> {
    const row = this.sqlite
      .query(
        `SELECT s.*, p.name AS project_name, p.worktree AS project_worktree
         FROM sessions s
         LEFT JOIN projects p ON p.id = s.project_id
         WHERE s.id = ?
         LIMIT 1`,
      )
      .get(sessionId) as RawSessionJoinRow | null;
    if (!row) return null;
    return this.decorateSessions([rawJoinRowToSession(row)])[0] ?? null;
  }


  async hasSessionKey(sessionKey: string): Promise<boolean> {
    const key = sessionKey.trim();
    if (!key) return false;
    const row = this.db
      .select({ id: schema.sessions.id })
      .from(schema.sessions)
      .where(
        or(
          eq(schema.sessions.id, key),
          eq(schema.sessions.logicalId, key),
          eq(schema.sessions.originVendorSessionId, key),
        )!,
      )
      .limit(1)
      .get();
    return Boolean(row);
  }


  async getTranscript(sessionId: string): Promise<Message[]> {
    const msgRows = this.db
      .select()
      .from(schema.messages)
      .where(eq(schema.messages.sessionId, sessionId))
      .orderBy(asc(schema.messages.ordinal), asc(schema.messages.id))
      .all();
    if (!msgRows.length) return [];

    const msgIds = msgRows.map((row) => row.id);
    const partsByMsg = new Map<string, Part[]>();
    for (let i = 0; i < msgIds.length; i += INSERT_BATCH_SIZE) {
      const chunk = msgIds.slice(i, i + INSERT_BATCH_SIZE);
      const partRows = this.db
        .select()
        .from(schema.parts)
        .where(inArray(schema.parts.messageId, chunk))
        .orderBy(asc(schema.parts.ordinal), asc(schema.parts.id))
        .all();
      for (const partRow of partRows) {
        const list = partsByMsg.get(partRow.messageId) ?? [];
        list.push(rowToPart(partRow));
        partsByMsg.set(partRow.messageId, list);
      }
    }

    return msgRows.map((row) => rowToMessage(row, partsByMsg.get(row.id) ?? []));
  }


  async listEvents(sessionId: string): Promise<SessionEvent[]> {
    const rows = this.db
      .select()
      .from(schema.events)
      .where(eq(schema.events.sessionId, sessionId))
      .orderBy(asc(schema.events.ordinal), asc(schema.events.id))
      .all();
    return rows.map(rowToEvent);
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


  async listSubagents(sessionId: string): Promise<Session[]> {
    const rows = this.db
      .select()
      .from(schema.sessions)
      .where(eq(schema.sessions.parentId, sessionId))
      .orderBy(asc(schema.sessions.createdAt), asc(schema.sessions.id))
      .all();
    return this.decorateSessions(rows.map((row) => rowToSession(row)));
  }


  async getSubagents(sessionId: string): Promise<Session[]> {
    return this.listSubagents(sessionId);
  }


  async getStats(): Promise<{
    packs: number;
    projects: number;
    sessions: number;
    messages: number;
    events: number;
    assets: number;
    dbPath: string;
    dbSizeBytes: number;
    assetsBytes: number;
  }> {
    const countOf = (table: unknown): number => {
      const row = this.db
        .select({ count: sql<number>`count(*)` })
        .from(table as typeof schema.packs)
        .get();
      return Number(row?.count ?? 0);
    };
    const walPath = `${this.dbPath}-wal`;
    const shmPath = `${this.dbPath}-shm`;
    const dbSizeBytes =
      (existsSync(this.dbPath) ? statSync(this.dbPath).size : 0) +
      (existsSync(walPath) ? statSync(walPath).size : 0) +
      (existsSync(shmPath) ? statSync(shmPath).size : 0);
    const assetsRow = this.db
      .select({ total: sql<number>`COALESCE(SUM(${schema.assets.size}), 0)` })
      .from(schema.assets)
      .get();
    const assetsBytes = Number(assetsRow?.total ?? 0);
    return {
      packs: countOf(schema.packs),
      projects: countOf(schema.projects),
      sessions: countOf(schema.sessions),
      messages: countOf(schema.messages),
      events: countOf(schema.events),
      assets: countOf(schema.assets),
      dbPath: this.dbPath,
      dbSizeBytes,
      assetsBytes,
    };
  }


  async listTags(): Promise<LibraryTag[]> {
    const rows = this.db.select().from(schema.tags).orderBy(asc(schema.tags.name)).all();
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      color: row.color,
      createdAt: row.createdAt,
    }));
  }


  async createTag(name: string, color?: string | null): Promise<LibraryTag> {
    const normalized = name.trim();
    if (!normalized) throw new Error("Tag name is required");
    const existing = this.db.select().from(schema.tags).where(eq(schema.tags.name, normalized)).get();
    if (existing) {
      return { id: existing.id, name: existing.name, color: existing.color, createdAt: existing.createdAt };
    }
    const row = {
      id: newId("tag"),
      name: normalized,
      color: color ?? null,
      createdAt: new Date().toISOString(),
    };
    this.db.insert(schema.tags).values(row).run();
    return row;
  }


  async deleteTag(idOrName: string): Promise<boolean> {
    const key = idOrName.trim();
    const existing = this.db
      .select()
      .from(schema.tags)
      .where(eq(schema.tags.id, key))
      .get() ?? this.db.select().from(schema.tags).where(eq(schema.tags.name, key)).get();
    if (!existing) return false;
    this.db.delete(schema.sessionTags).where(eq(schema.sessionTags.tagId, existing.id)).run();
    this.db.delete(schema.tags).where(eq(schema.tags.id, existing.id)).run();
    return true;
  }


  async updateTag(
    idOrName: string,
    patch: { name?: string; color?: string | null },
  ): Promise<LibraryTag | null> {
    const key = idOrName.trim();
    const existing = this.db
      .select()
      .from(schema.tags)
      .where(eq(schema.tags.id, key))
      .get() ?? this.db.select().from(schema.tags).where(eq(schema.tags.name, key)).get();
    if (!existing) return null;
    const name = patch.name === undefined ? existing.name : patch.name.trim();
    if (!name) throw new Error("Tag name is required");
    const color = patch.color === undefined ? existing.color : patch.color;
    this.db.update(schema.tags).set({ name, color }).where(eq(schema.tags.id, existing.id)).run();
    return { id: existing.id, name, color, createdAt: existing.createdAt };
  }


  async getSessionMetadata(logicalSessionId: string): Promise<LibrarySessionMetadata | null> {
    const row = this.db
      .select()
      .from(schema.sessionMetadata)
      .where(eq(schema.sessionMetadata.logicalSessionId, logicalSessionId))
      .get();
    const tags = this.tagsByLogicalId().get(logicalSessionId) ?? [];
    return this.metadataFor(logicalSessionId, row, tags);
  }


  async listSessionMetadata(): Promise<LibrarySessionMetadata[]> {
    const tagsMap = this.tagsByLogicalId();
    const rows = this.db.select().from(schema.sessionMetadata).all();
    const rowsById = new Map(rows.map((row) => [row.logicalSessionId, row]));
    const ids = new Set([...rowsById.keys(), ...tagsMap.keys()]);
    const out: LibrarySessionMetadata[] = [];
    for (const logicalId of ids) {
      const meta = this.metadataFor(
        logicalId,
        rowsById.get(logicalId),
        tagsMap.get(logicalId) ?? [],
      );
      if (meta) out.push(meta);
    }
    return out;
  }


  async listArchiveMarks(): Promise<ArchiveMark[]> {
    const rows = this.db
      .select()
      .from(schema.archiveMarks)
      .orderBy(asc(schema.archiveMarks.kind), asc(schema.archiveMarks.ref))
      .all();
    return rows.map((row) => ({
      kind: row.kind as ArchiveMarkKind,
      ref: row.ref,
      archivedAt: row.createdAt,
    }));
  }


  async setArchiveMark(
    kind: ArchiveMarkKind,
    ref: string,
    archived: boolean,
  ): Promise<ArchiveMark[]> {
    const normalizedKind = String(kind ?? "").trim().toLowerCase() as ArchiveMarkKind;
    if (normalizedKind !== "provider" && normalizedKind !== "folder" && normalizedKind !== "project") {
      throw new Error(`Invalid archive mark kind: ${kind}`);
    }
    const normalizedRef = String(ref ?? "").trim();
    if (!normalizedRef) throw new Error("Archive mark ref is required");
    if (archived) {
      const now = new Date().toISOString();
      this.db
        .insert(schema.archiveMarks)
        .values({ kind: normalizedKind, ref: normalizedRef, createdAt: now })
        .onConflictDoUpdate({
          target: [schema.archiveMarks.kind, schema.archiveMarks.ref],
          set: { createdAt: now },
        })
        .run();
    } else {
      this.db
        .delete(schema.archiveMarks)
        .where(
          and(
            eq(schema.archiveMarks.kind, normalizedKind),
            eq(schema.archiveMarks.ref, normalizedRef),
          ),
        )
        .run();
    }
    this.syncArchiveMarkItem(normalizedKind, normalizedRef, archived);
    return this.listArchiveMarks();
  }


  async updateSessionFlags(
    logicalSessionId: string,
    flags: Partial<{
      starred: boolean;
      pinned: boolean;
      hidden: boolean;
      archived: boolean;
      trashed: boolean;
      lifecycle: SessionLifecycle;
      note: string | null;
      provenance: JsonObject;
    }>,
  ): Promise<LibrarySessionMetadata> {
    const now = new Date().toISOString();
    const existing = this.db
      .select()
      .from(schema.sessionMetadata)
      .where(eq(schema.sessionMetadata.logicalSessionId, logicalSessionId))
      .get();
    const base = existing ?? {
      logicalSessionId,
      starred: 0,
      pinned: 0,
      hidden: 0,
      trashed: 0,
      lifecycle: "imported",
      note: null,
      provenanceJson: "{}",
      createdAt: now,
      updatedAt: now,
    };
    const nextStarred = flags.starred === undefined ? base.starred : flags.starred ? 1 : 0;
    const nextPinned = flags.pinned === undefined ? base.pinned : flags.pinned ? 1 : 0;
    const hiddenInput = flags.hidden !== undefined ? flags.hidden : flags.archived;
    const nextHidden = hiddenInput === undefined ? base.hidden : hiddenInput ? 1 : 0;
    const nextTrashed = flags.trashed === undefined ? base.trashed : flags.trashed ? 1 : 0;
    let lifecycle = flags.lifecycle ?? (base.lifecycle as SessionLifecycle);
    if (flags.lifecycle === undefined) {
      if (nextTrashed === 1) lifecycle = "trashed";
      else if (base.trashed === 1 && flags.trashed === false) lifecycle = "imported";
    } else if (flags.lifecycle === "imported" && flags.trashed === undefined) {
      lifecycle = "imported";
    }
    const effectiveTrashed = lifecycle === "trashed" ? 1 : lifecycle === "imported" && flags.lifecycle !== undefined ? 0 : nextTrashed;
    const provenance = flags.provenance
      ? { ...(parseJSON(base.provenanceJson) ?? {}), ...flags.provenance }
      : (parseJSON(base.provenanceJson) ?? {});
    const row = {
      logicalSessionId,
      starred: nextStarred,
      pinned: nextPinned,
      hidden: nextHidden,
      trashed: effectiveTrashed,
      lifecycle,
      note: flags.note === undefined ? base.note : flags.note,
      provenanceJson: serializeJson(provenance) ?? "{}",
      createdAt: base.createdAt,
      updatedAt: now,
    };
    this.db
      .insert(schema.sessionMetadata)
      .values(row)
      .onConflictDoUpdate({
        target: schema.sessionMetadata.logicalSessionId,
        set: {
          starred: row.starred,
          pinned: row.pinned,
          hidden: row.hidden,
          trashed: row.trashed,
          lifecycle: row.lifecycle,
          note: row.note,
          provenanceJson: row.provenanceJson,
          updatedAt: now,
        },
      })
      .run();
    const nowMs = Date.now();
    const sessionUpdate: Partial<typeof schema.sessions.$inferInsert> = {
      lifecycle,
      hiddenAt: nextHidden ? nowMs : null,
      trashedAt: effectiveTrashed ? nowMs : null,
      purgedAt: lifecycle === "purged" ? nowMs : null,
      starred: nextStarred,
      pinned: nextPinned,
      provenanceJson: row.provenanceJson,
    };
    this.db
      .update(schema.sessions)
      .set(sessionUpdate)
      .where(eq(schema.sessions.logicalId, logicalSessionId))
      .run();
    if (hiddenInput !== undefined) {
      this.syncArchiveChatItem(logicalSessionId, nextHidden === 1);
    }
    const tags = this.tagsByLogicalId().get(logicalSessionId) ?? [];
    return this.metadataWithTags(row, tags)!;
  }


  async setSessionTags(logicalSessionId: string, tagNames: string[]): Promise<LibraryTag[]> {
    const normalized = Array.from(new Set(tagNames.map((name) => name.trim()).filter(Boolean)));
    const tags: LibraryTag[] = [];
    for (const name of normalized) tags.push(await this.createTag(name));
    this.sqlite.transaction(() => {
      this.db
        .delete(schema.sessionTags)
        .where(eq(schema.sessionTags.logicalSessionId, logicalSessionId))
        .run();
      const now = new Date().toISOString();
      for (const tag of tags) {
        this.db
          .insert(schema.sessionTags)
          .values({ tagId: tag.id, logicalSessionId, createdAt: now })
          .onConflictDoNothing()
          .run();
      }
    })();
    return tags;
  }

}
