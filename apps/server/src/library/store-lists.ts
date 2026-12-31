/**
 * store-lists.ts
 *
 * What is in this file:
 * - `LibraryStoreLists` extends LibraryStoreSessions with user-organization
 *   data:
 *   - saved lists (CRUD, hierarchy/parent resolution, list items);
 *   - smart lists (saved search definitions CRUD);
 *   - background job records (create/list/get/update job rows).
 */
import { Database } from "bun:sqlite";
import {
  ARCHIVE_LIST_ID,
  isArchiveListId,
  isArchiveMarkKind,
  normalizeSavedListItemKind,
  type SavedListItemKind,
} from "@archive-chat/shared/archive";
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
import { LibraryStoreSessions } from "./store-sessions";

export class LibraryStoreLists extends LibraryStoreSessions {
  protected savedListToRecord(
    row: typeof schema.savedLists.$inferSelect,
    items: SavedListItemRecord[],
  ): SavedListRecord {
    return {
      id: row.id,
      name: row.name,
      pinned: row.pinned === 1,
      parentId: row.parentId ?? null,
      items,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }


  protected listItemsForLists(): Map<string, SavedListItemRecord[]> {
    const rows = this.db.select().from(schema.savedListItems).all();
    const map = new Map<string, SavedListItemRecord[]>();
    for (const row of rows) {
      const list = map.get(row.listId) ?? [];
      list.push({
        id: row.id,
        listId: row.listId,
        kind: normalizeSavedListItemKind(row.kind),
        chatId: row.chatId,
        messageId: row.messageId,
        label: row.label,
        addedAt: row.addedAt,
      });
      map.set(row.listId, list);
    }
    return map;
  }


  protected savedListById(id: string): SavedListRecord | null {
    const row = this.db
      .select()
      .from(schema.savedLists)
      .where(eq(schema.savedLists.id, id))
      .get();
    if (!row) return null;
    const items = (this.listItemsForLists().get(id) ?? []).sort((a, b) =>
      b.addedAt.localeCompare(a.addedAt),
    );
    return this.savedListToRecord(row, items);
  }


  async listSavedLists(): Promise<SavedListRecord[]> {
    const rows = this.db
      .select()
      .from(schema.savedLists)
      .orderBy(desc(schema.savedLists.pinned), desc(schema.savedLists.updatedAt))
      .all();
    const itemsMap = this.listItemsForLists();
    return rows
      .filter((row) => !isArchiveListId(row.id))
      .map((row) =>
        this.savedListToRecord(
          row,
          (itemsMap.get(row.id) ?? []).sort((a, b) => b.addedAt.localeCompare(a.addedAt)),
        ),
      );
  }


  async getSavedList(id: string): Promise<SavedListRecord | null> {
    if (isArchiveListId(id)) return this.getArchiveList();
    return this.savedListById(id);
  }


  async getArchiveList(): Promise<SavedListRecord> {
    this.ensureArchiveListRow();
    this.syncArchiveListFromLegacy();
    const list = this.savedListById(ARCHIVE_LIST_ID);
    if (list) return list;
    this.ensureArchiveListRow();
    return this.savedListById(ARCHIVE_LIST_ID)!;
  }


  async createSavedList(input: {
    name: string;
    pinned?: boolean;
    parentId?: string | null;
  }): Promise<SavedListRecord> {
    const name = input.name.trim();
    if (!name) throw new Error("List name is required");
    const parentId = this.resolveSavedListParent(input.parentId ?? null, null);
    const now = new Date().toISOString();
    const row = {
      id: newId("list"),
      name,
      pinned: input.pinned ? 1 : 0,
      parentId,
      createdAt: now,
      updatedAt: now,
    };
    this.db.insert(schema.savedLists).values(row).run();
    return this.savedListToRecord(row, []);
  }


  async updateSavedList(
    id: string,
    patch: { name?: string; pinned?: boolean; parentId?: string | null },
  ): Promise<SavedListRecord | null> {
    if (isArchiveListId(id)) {
      throw new Error("Archive list is managed automatically");
    }
    const existing = this.db
      .select()
      .from(schema.savedLists)
      .where(eq(schema.savedLists.id, id))
      .get();
    if (!existing) return null;
    const name = patch.name === undefined ? existing.name : patch.name.trim();
    if (!name) throw new Error("List name is required");
    const parentId =
      patch.parentId === undefined
        ? (existing.parentId ?? null)
        : this.resolveSavedListParent(patch.parentId, id);
    this.db
      .update(schema.savedLists)
      .set({
        name,
        pinned: patch.pinned === undefined ? existing.pinned : patch.pinned ? 1 : 0,
        parentId,
        updatedAt: new Date().toISOString(),
      })
      .where(eq(schema.savedLists.id, id))
      .run();
    return this.savedListById(id);
  }


  protected resolveSavedListParent(
    rawParentId: string | null | undefined,
    listId: string | null,
  ): string | null {
    const parentId =
      typeof rawParentId === "string" && rawParentId.trim()
        ? rawParentId.trim()
        : null;
    if (!parentId) return null;
    if (listId && parentId === listId) {
      throw new Error("A list cannot be its own parent");
    }
    const parent = this.db
      .select()
      .from(schema.savedLists)
      .where(eq(schema.savedLists.id, parentId))
      .get();
    if (!parent) throw new Error("Parent list not found");
    if (listId) {
      let cursor: string | null = parent.parentId ?? null;
      const seen = new Set<string>([parentId]);
      while (cursor) {
        if (cursor === listId) {
          throw new Error("List hierarchy cannot contain a cycle");
        }
        if (seen.has(cursor)) {
          throw new Error("List hierarchy cannot contain a cycle");
        }
        seen.add(cursor);
        const ancestor = this.db
          .select({ parentId: schema.savedLists.parentId })
          .from(schema.savedLists)
          .where(eq(schema.savedLists.id, cursor))
          .get();
        cursor = ancestor?.parentId ?? null;
      }
    }
    return parentId;
  }


  async deleteSavedList(id: string): Promise<boolean> {
    if (isArchiveListId(id)) return false;
    const existing = this.db
      .select()
      .from(schema.savedLists)
      .where(eq(schema.savedLists.id, id))
      .get();
    if (!existing) return false;
    this.db
      .update(schema.savedLists)
      .set({ parentId: existing.parentId ?? null })
      .where(eq(schema.savedLists.parentId, id))
      .run();
    this.db.delete(schema.savedListItems).where(eq(schema.savedListItems.listId, id)).run();
    this.db.delete(schema.savedLists).where(eq(schema.savedLists.id, id)).run();
    return true;
  }


  async addSavedListItem(
    listId: string,
    input: {
      kind: SavedListItemKind;
      chatId: string;
      messageId?: string | null;
      label: string;
    },
  ): Promise<SavedListItemRecord | null> {
    if (isArchiveListId(listId)) this.ensureArchiveListRow();
    const list = this.db
      .select()
      .from(schema.savedLists)
      .where(eq(schema.savedLists.id, listId))
      .get();
    if (!list) return null;
    const chatId = input.chatId.trim();
    if (!chatId) throw new Error("chatId is required");
    const normalizedKind = normalizeSavedListItemKind(input.kind);
    if (isArchiveListId(listId)) {
      const messageId = input.messageId ? String(input.messageId) : null;
      const label = (input.label || "").trim() || chatId;
      const id = this.addArchiveListEntry(normalizedKind, chatId, label, { messageId });
      if (isArchiveMarkKind(normalizedKind)) {
        this.db
          .insert(schema.archiveMarks)
          .values({
            kind: normalizedKind,
            ref: chatId,
            createdAt: new Date().toISOString(),
          })
          .onConflictDoNothing()
          .run();
      } else if (normalizedKind === "chat") {
        this.setSessionHiddenFromArchive(chatId, true);
      }
      const row = this.db
        .select()
        .from(schema.savedListItems)
        .where(eq(schema.savedListItems.id, id))
        .get();
      if (!row) return null;
      return {
        id: row.id,
        listId: row.listId,
        kind: normalizeSavedListItemKind(row.kind),
        chatId: row.chatId,
        messageId: row.messageId,
        label: row.label,
        addedAt: row.addedAt,
      };
    }
    if (isArchiveMarkKind(normalizedKind)) {
      throw new Error("Archive marks can only be added to the archive list");
    }
    const now = new Date().toISOString();
    const row = {
      id: newId("item"),
      listId,
      kind: normalizedKind === "message" ? "message" : "chat",
      chatId,
      messageId: input.messageId ? String(input.messageId) : null,
      label: (input.label || "").trim() || chatId,
      addedAt: now,
    };
    this.db.insert(schema.savedListItems).values(row).run();
    this.db
      .update(schema.savedLists)
      .set({ updatedAt: now })
      .where(eq(schema.savedLists.id, listId))
      .run();
    return {
      id: row.id,
      listId: row.listId,
      kind: normalizeSavedListItemKind(row.kind),
      chatId: row.chatId,
      messageId: row.messageId,
      label: row.label,
      addedAt: row.addedAt,
    };
  }


  async removeSavedListItem(listId: string, itemId: string): Promise<boolean> {
    const existing = this.db
      .select()
      .from(schema.savedListItems)
      .where(
        sql`${schema.savedListItems.listId} = ${listId} AND ${schema.savedListItems.id} = ${itemId}`,
      )
      .get();
    if (!existing) return false;
    this.db
      .delete(schema.savedListItems)
      .where(
        sql`${schema.savedListItems.listId} = ${listId} AND ${schema.savedListItems.id} = ${itemId}`,
      )
      .run();
    this.db
      .update(schema.savedLists)
      .set({ updatedAt: new Date().toISOString() })
      .where(eq(schema.savedLists.id, listId))
      .run();
    if (isArchiveListId(listId)) {
      const kind = normalizeSavedListItemKind(existing.kind);
      if (isArchiveMarkKind(kind)) {
        this.db
          .delete(schema.archiveMarks)
          .where(
            and(
              eq(schema.archiveMarks.kind, kind),
              eq(schema.archiveMarks.ref, existing.chatId),
            ),
          )
          .run();
      } else if (kind === "chat") {
        const stillArchived = this.archiveListItems().some(
          (item) =>
            (item.kind === "chat" || item.kind === "message") &&
            item.chatId === existing.chatId,
        );
        if (!stillArchived) {
          this.setSessionHiddenFromArchive(existing.chatId, false);
        }
      }
    }
    return true;
  }


  protected smartListToRecord(row: typeof schema.smartLists.$inferSelect): SmartListRecord {
    let tokens: JsonObject[] = [];
    try {
      const parsed = JSON.parse(row.tokensJson) as unknown;
      if (Array.isArray(parsed)) {
        tokens = parsed.filter(
          (entry): entry is JsonObject =>
            Boolean(entry) && typeof entry === "object" && !Array.isArray(entry),
        );
      }
    } catch {
      tokens = [];
    }
    return {
      id: row.id,
      name: row.name,
      pinned: row.pinned === 1,
      tokens,
      freeText: row.freeText,
      includeCold: row.includeCold === 1,
      tagMatchMode: row.tagMatchMode === "any" ? "any" : "all",
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }


  async listSmartLists(): Promise<SmartListRecord[]> {
    const rows = this.db
      .select()
      .from(schema.smartLists)
      .orderBy(desc(schema.smartLists.pinned), desc(schema.smartLists.updatedAt))
      .all();
    return rows.map((row) => this.smartListToRecord(row));
  }


  async createSmartList(input: {
    name: string;
    pinned?: boolean;
    tokens?: JsonObject[];
    freeText?: string;
    includeCold?: boolean;
    tagMatchMode?: "all" | "any";
  }): Promise<SmartListRecord> {
    const name = input.name.trim();
    if (!name) throw new Error("Smart list name is required");
    const now = new Date().toISOString();
    const row = {
      id: newId("smart"),
      name,
      pinned: input.pinned ? 1 : 0,
      tokensJson: serializeJson(input.tokens ?? []) ?? "[]",
      freeText: input.freeText ?? "",
      includeCold: input.includeCold ? 1 : 0,
      tagMatchMode: input.tagMatchMode === "any" ? "any" : "all",
      createdAt: now,
      updatedAt: now,
    };
    this.db.insert(schema.smartLists).values(row).run();
    return this.smartListToRecord(row);
  }


  async updateSmartList(
    id: string,
    patch: {
      name?: string;
      pinned?: boolean;
      tokens?: JsonObject[];
      freeText?: string;
      includeCold?: boolean;
      tagMatchMode?: "all" | "any";
    },
  ): Promise<SmartListRecord | null> {
    const existing = this.db
      .select()
      .from(schema.smartLists)
      .where(eq(schema.smartLists.id, id))
      .get();
    if (!existing) return null;
    const name = patch.name === undefined ? existing.name : patch.name.trim();
    if (!name) throw new Error("Smart list name is required");
    const updated = {
      name,
      pinned: patch.pinned === undefined ? existing.pinned : patch.pinned ? 1 : 0,
      tokensJson:
        patch.tokens === undefined
          ? existing.tokensJson
          : (serializeJson(patch.tokens) ?? "[]"),
      freeText: patch.freeText === undefined ? existing.freeText : patch.freeText,
      includeCold:
        patch.includeCold === undefined ? existing.includeCold : patch.includeCold ? 1 : 0,
      tagMatchMode:
        patch.tagMatchMode === undefined
          ? existing.tagMatchMode
          : patch.tagMatchMode === "any"
            ? "any"
            : "all",
      updatedAt: new Date().toISOString(),
    };
    this.db.update(schema.smartLists).set(updated).where(eq(schema.smartLists.id, id)).run();
    return this.smartListToRecord({ ...existing, ...updated });
  }


  async deleteSmartList(id: string): Promise<boolean> {
    const existing = this.db
      .select()
      .from(schema.smartLists)
      .where(eq(schema.smartLists.id, id))
      .get();
    if (!existing) return false;
    this.db.delete(schema.smartLists).where(eq(schema.smartLists.id, id)).run();
    return true;
  }


  protected rowToJob(row: typeof schema.jobs.$inferSelect): JobRecord {
    return {
      id: row.id,
      type: row.type,
      status: row.status as JobStatus,
      progress: row.progress,
      total: row.total,
      message: row.message,
      error: row.error,
      payload: (parseJSON(row.payloadJson) ?? {}) as JsonObject,
      result: parseJSON(row.resultJson) as JsonObject | null,
      createdAt: row.createdAt,
      startedAt: row.startedAt,
      updatedAt: row.updatedAt,
      completedAt: row.completedAt,
      canceledAt: row.canceledAt,
      settledAt: row.settledAt ?? null,
    };
  }


  async listJobs(): Promise<JobRecord[]> {
    const rows = this.db.select().from(schema.jobs).orderBy(desc(schema.jobs.createdAt)).all();
    return rows.map((row) => this.rowToJob(row));
  }


  async getJob(id: string): Promise<JobRecord | null> {
    const row = this.db.select().from(schema.jobs).where(eq(schema.jobs.id, id)).get();
    return row ? this.rowToJob(row) : null;
  }


  async createJob(
    type: string,
    payload: JsonObject,
    options?: { id?: string; total?: number; message?: string },
  ): Promise<JobRecord> {
    const now = new Date().toISOString();
    const row = {
      id: options?.id ?? newId("job"),
      type,
      status: "queued",
      progress: 0,
      total: options?.total ?? 0,
      message: options?.message ?? "",
      error: null,
      payloadJson: serializeJson(payload) ?? "{}",
      resultJson: null,
      createdAt: now,
      startedAt: null,
      updatedAt: now,
      completedAt: null,
      canceledAt: null,
      settledAt: null,
    };
    this.db.insert(schema.jobs).values(row).run();
    return this.rowToJob(row);
  }


  async updateJob(
    id: string,
    patch: Partial<{
      status: JobStatus;
      progress: number;
      total: number;
      message: string;
      error: string | null;
      result: JsonObject | null;
      startedAt: string | null;
      completedAt: string | null;
      canceledAt: string | null;
      settledAt: string | null;
    }>,
  ): Promise<JobRecord | null> {
    const existing = this.db.select().from(schema.jobs).where(eq(schema.jobs.id, id)).get();
    if (!existing) return null;
    const now = new Date().toISOString();
    const row = {
      ...existing,
      status: patch.status ?? existing.status,
      progress: patch.progress ?? existing.progress,
      total: patch.total ?? existing.total,
      message: patch.message ?? existing.message,
      error: patch.error === undefined ? existing.error : patch.error,
      resultJson: patch.result === undefined ? existing.resultJson : serializeJson(patch.result),
      startedAt: patch.startedAt === undefined ? existing.startedAt : patch.startedAt,
      completedAt: patch.completedAt === undefined ? existing.completedAt : patch.completedAt,
      canceledAt: patch.canceledAt === undefined ? existing.canceledAt : patch.canceledAt,
      settledAt: patch.settledAt === undefined ? existing.settledAt : patch.settledAt,
      updatedAt: now,
    };
    this.db.update(schema.jobs).set(row).where(eq(schema.jobs.id, id)).run();
    return this.rowToJob(row);
  }

}
