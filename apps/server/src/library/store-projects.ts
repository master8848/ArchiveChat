/**
 * store-projects.ts
 *
 * What is in this file:
 * - `LibraryStoreProjects` extends LibraryStoreImports with session/project
 *   mutation operations:
 *   - rename session titles and projects;
 *   - project lookup/creation (manual and library projects), update, delete;
 *   - move sessions between projects;
 *   - delete individual messages or whole library sessions (with asset and
 *     FTS cleanup);
 *   - list session IDs by provider.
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
import { LibraryStoreImports } from "./store-imports";

export class LibraryStoreProjects extends LibraryStoreImports {
  async renameSessionTitle(sessionId: string, title: string): Promise<SessionMutationResult> {
    const key = sessionId.trim();
    if (!key) return { updated: 0, sessionId: null };
    const matches = this.db
      .select({ id: schema.sessions.id })
      .from(schema.sessions)
      .where(or(eq(schema.sessions.id, key), eq(schema.sessions.logicalId, key))!)
      .all();
    if (!matches.length) return { updated: 0, sessionId: null };
    const nextTitle = title.trim();
    this.db
      .update(schema.sessions)
      .set({ title: nextTitle })
      .where(or(eq(schema.sessions.id, key), eq(schema.sessions.logicalId, key))!)
      .run();
    return { updated: matches.length, sessionId: matches[0].id };
  }


  async renameProject(projectIdOrName: string, name: string): Promise<SessionMutationResult> {
    const key = projectIdOrName.trim();
    if (!key) return { updated: 0, projectId: null };
    let matches = this.db
      .select({ id: schema.projects.id, logicalId: schema.projects.logicalId })
      .from(schema.projects)
      .where(
        or(
          eq(schema.projects.id, key),
          eq(schema.projects.logicalId, key),
          eq(schema.projects.name, key),
        )!,
      )
      .all();
    if (!matches.length) {
      const lowered = key.toLowerCase();
      matches = this.db
        .select({ id: schema.projects.id, logicalId: schema.projects.logicalId })
        .from(schema.projects)
        .where(sql`lower(${schema.projects.name}) = ${lowered}`)
        .all();
    }
    if (!matches.length) return { updated: 0, projectId: null };
    const ids = Array.from(new Set(matches.map((row) => row.id)));
    const logicalIds = Array.from(
      new Set(matches.map((row) => row.logicalId).filter((value): value is string => Boolean(value))),
    );
    const nameConditions: SQL[] = [inArray(schema.projects.id, ids)];
    if (logicalIds.length) nameConditions.push(inArray(schema.projects.logicalId, logicalIds));
    const targetCond = nameConditions.length === 1 ? nameConditions[0] : or(...nameConditions)!;
    const nextName = name.trim();
    this.db
      .update(schema.projects)
      .set({ name: nextName, updatedAt: Date.now() })
      .where(targetCond)
      .run();
    const updated = this.lastChanges();
    return { updated, projectId: matches[0].id };
  }


  protected resolveProjectRow(key: string): ProjectRow | null {
    const trimmed = key.trim();
    if (!trimmed) return null;
    const direct = this.db
      .select()
      .from(schema.projects)
      .where(
        or(
          eq(schema.projects.id, trimmed),
          eq(schema.projects.logicalId, trimmed),
          eq(schema.projects.name, trimmed),
          eq(schema.projects.worktree, trimmed),
        )!,
      )
      .all()[0];
    if (direct) return direct;
    const lowered = trimmed.toLowerCase();
    return (
      this.db
        .select()
        .from(schema.projects)
        .where(
          sql`lower(${schema.projects.name}) = ${lowered} OR lower(${schema.projects.worktree}) = ${lowered} OR lower(${schema.projects.logicalId}) = ${lowered}`,
        )
        .all()[0] ?? null
    );
  }


  protected createManualProject(
    name: string,
    worktree: string,
    parentId: string | null = null,
    source?: string | null,
  ): ProjectRow {
    const id = newId("proj");
    const now = Date.now();
    const effectiveWorktree = worktree.trim() || name.trim();
    const row: ProjectInsert = {
      id,
      packId: null,
      vendorProjectId: `manual:${id}`,
      logicalId: `manual:${effectiveWorktree.toLowerCase() || id}`,
      name: name.trim() || effectiveWorktree,
      worktree: effectiveWorktree,
      parentId,
      iconColor: null,
      createdAt: now,
      updatedAt: now,
      vendorMetaJson: null,
      adapter: "manual",
      sourceId: null,
      provenanceJson: serializeJson({
        origin: "manual",
        createdBy: "library",
        ...(source ? { source } : {}),
      }),
      metadataJson: null,
    };
    this.db.insert(schema.projects).values(row).run();
    return this.db.select().from(schema.projects).where(eq(schema.projects.id, id)).get()!;
  }


  async createLibraryProject(input: {
    name: string;
    parentId?: string | null;
    worktree?: string;
    source?: string | null;
  }): Promise<Project> {
    const name = input.name.trim();
    if (!name) throw new Error("Project name is required");
    const parentId = input.parentId?.trim() || null;
    if (parentId) {
      const parent = this.db
        .select({ id: schema.projects.id })
        .from(schema.projects)
        .where(eq(schema.projects.id, parentId))
        .get();
      if (!parent) throw new Error("Parent project not found");
    }
    const row = this.createManualProject(
      name,
      input.worktree?.trim() || name,
      parentId,
      input.source ?? null,
    );
    return rowToProject(row);
  }


  async updateLibraryProject(
    projectId: string,
    patch: { name?: string; parentId?: string | null },
  ): Promise<Project | null> {
    const id = projectId.trim();
    if (!id) return null;
    const existing = this.db
      .select()
      .from(schema.projects)
      .where(eq(schema.projects.id, id))
      .get();
    if (!existing) return null;
    const name = patch.name === undefined ? existing.name : patch.name.trim();
    if (!name) throw new Error("Project name is required");
    let parentId = existing.parentId ?? null;
    if (patch.parentId !== undefined) {
      const nextParentId = patch.parentId?.trim() || null;
      if (nextParentId) {
        if (nextParentId === id) {
          throw new Error("A project cannot be nested inside itself");
        }
        let cursor: string | null = nextParentId;
        const seen = new Set<string>();
        while (cursor) {
          if (cursor === id) {
            throw new Error("A project cannot be nested inside its own subproject");
          }
          if (seen.has(cursor)) break;
          seen.add(cursor);
          const parentRow = this.db
            .select({ parentId: schema.projects.parentId })
            .from(schema.projects)
            .where(eq(schema.projects.id, cursor))
            .get();
          if (!parentRow) throw new Error("Parent project not found");
          cursor = parentRow.parentId ?? null;
        }
      }
      parentId = nextParentId;
    }
    this.db
      .update(schema.projects)
      .set({ name, parentId, updatedAt: Date.now() })
      .where(eq(schema.projects.id, id))
      .run();
    return this.getProject(id);
  }


  async deleteLibraryProject(
    projectId: string,
    options: {
      mode?: "delete" | "move";
      moveToProjectId?: string | null;
      source?: string | null;
    } = {},
  ): Promise<{
    deletedProjects: number;
    deletedSessions: number;
    movedSessions: number;
    targetProjectId: string | null;
  } | null> {
    const key = projectId.trim();
    if (!key) return null;
    let root = this.db
      .select()
      .from(schema.projects)
      .where(eq(schema.projects.id, key))
      .get();
    if (!root) {
      root = this.db
        .select()
        .from(schema.projects)
        .where(or(eq(schema.projects.logicalId, key), eq(schema.projects.name, key))!)
        .get();
    }
    if (!root) return null;
    const allRows = this.db
      .select({ id: schema.projects.id, parentId: schema.projects.parentId })
      .from(schema.projects)
      .all();
    const childrenByParent = new Map<string, string[]>();
    for (const row of allRows) {
      if (!row.parentId) continue;
      const list = childrenByParent.get(row.parentId) ?? [];
      list.push(row.id);
      childrenByParent.set(row.parentId, list);
    }
    const subtree = new Set<string>([root.id]);
    const queue = [root.id];
    while (queue.length) {
      const current = queue.shift() as string;
      for (const child of childrenByParent.get(current) ?? []) {
        if (!subtree.has(child)) {
          subtree.add(child);
          queue.push(child);
        }
      }
    }
    const projectIds = Array.from(subtree);
    const sessionRows = this.db
      .select({ id: schema.sessions.id })
      .from(schema.sessions)
      .where(inArray(schema.sessions.projectId, projectIds))
      .all();
    const sessionIds = sessionRows.map((row) => row.id);
    const mode = options.mode === "move" ? "move" : "delete";
    let deletedSessions = 0;
    let movedSessions = 0;
    let targetProjectId: string | null = null;
    if (mode === "delete") {
      if (sessionIds.length) {
        const removed = await this.deleteSessions(sessionIds);
        deletedSessions = removed.removedSessions;
      }
    } else {
      const parentTarget =
        root.parentId && root.parentId.trim() && !subtree.has(root.parentId)
          ? root.parentId
          : null;
      const requestedTarget = options.moveToProjectId?.trim() || parentTarget;
      if (requestedTarget) {
        const target = this.db
          .select({ id: schema.projects.id })
          .from(schema.projects)
          .where(eq(schema.projects.id, requestedTarget))
          .get();
        if (target && !subtree.has(target.id)) targetProjectId = target.id;
      }
      if (!targetProjectId) {
        const existingDefault = this.db
          .select()
          .from(schema.projects)
          .where(eq(schema.projects.name, "No project"))
          .all()
          .find((row) => !subtree.has(row.id));
        if (existingDefault) {
          targetProjectId = existingDefault.id;
        } else {
          const row = this.createManualProject(
            "No project",
            "No project",
            null,
            options.source ?? null,
          );
          targetProjectId = row.id;
        }
      }
      if (sessionIds.length && targetProjectId) {
        this.db
          .update(schema.sessions)
          .set({ projectId: targetProjectId })
          .where(inArray(schema.sessions.projectId, projectIds))
          .run();
        movedSessions = this.lastChanges();
      }
    }
    this.db
      .delete(schema.projects)
      .where(inArray(schema.projects.id, projectIds))
      .run();
    return {
      deletedProjects: projectIds.length,
      deletedSessions,
      movedSessions,
      targetProjectId,
    };
  }


  async moveSessionProject(
    sessionId: string,
    target: string | { projectId?: string; projectName?: string; worktree?: string; name?: string },
  ): Promise<SessionMutationResult> {
    const key = sessionId.trim();
    if (!key) return { updated: 0, sessionId: null, projectId: null };
    const sessionMatches = this.db
      .select({ id: schema.sessions.id })
      .from(schema.sessions)
      .where(or(eq(schema.sessions.id, key), eq(schema.sessions.logicalId, key))!)
      .all();
    if (!sessionMatches.length) return { updated: 0, sessionId: null, projectId: null };

    let projectRow: ProjectRow | null = null;
    let createName = "";
    let createWorktree = "";
    if (typeof target === "string") {
      const lookup = target.trim();
      if (!lookup) return { updated: 0, sessionId: sessionMatches[0].id, projectId: null };
      projectRow = this.resolveProjectRow(lookup);
      createName = lookup.includes("/")
        ? lookup.split(/[\\/]/).filter(Boolean).pop() || lookup
        : lookup;
      createWorktree = lookup;
    } else {
      const candidates = [target.projectId, target.projectName, target.name, target.worktree]
        .filter((value): value is string => typeof value === "string" && value.trim().length > 0)
        .map((value) => value.trim());
      for (const candidate of candidates) {
        projectRow = this.resolveProjectRow(candidate);
        if (projectRow) break;
      }
      if (!projectRow) {
        createName = (target.projectName ?? target.name ?? target.projectId ?? target.worktree ?? "").trim();
        createWorktree = (target.worktree ?? (target.projectId?.includes("/") ? target.projectId : "") ?? createName).trim() || createName;
        if (!createName) {
          return { updated: 0, sessionId: sessionMatches[0].id, projectId: null };
        }
      }
    }
    if (!projectRow) {
      projectRow = this.createManualProject(createName, createWorktree);
    }
    this.db
      .update(schema.sessions)
      .set({ projectId: projectRow.id })
      .where(or(eq(schema.sessions.id, key), eq(schema.sessions.logicalId, key))!)
      .run();
    const updated = this.lastChanges();
    return { updated, sessionId: sessionMatches[0].id, projectId: projectRow.id };
  }


  async deleteLibraryMessage(
    sessionId: string,
    messageId: string,
    hooks?: LibraryTaskHooks,
  ): Promise<SessionMutationResult> {
    const sessionKey = sessionId.trim();
    const messageKey = messageId.trim();
    if (!sessionKey || !messageKey) {
      return { deleted: 0, sessionId: sessionKey || null, messageId: messageKey || null };
    }
    const sessionRow = this.db
      .select({ id: schema.sessions.id })
      .from(schema.sessions)
      .where(or(eq(schema.sessions.id, sessionKey), eq(schema.sessions.logicalId, sessionKey))!)
      .all()[0];
    const resolvedSessionId = sessionRow?.id ?? sessionKey;
    const messageRow = this.db
      .select({ id: schema.messages.id })
      .from(schema.messages)
      .where(
        and(
          eq(schema.messages.id, messageKey),
          eq(schema.messages.sessionId, resolvedSessionId),
        )!,
      )
      .get();
    if (!messageRow) {
      return { deleted: 0, sessionId: resolvedSessionId, messageId: messageKey, parts: 0 };
    }
    const partRows = this.db
      .select({ id: schema.parts.id, assetSha256: schema.parts.assetSha256 })
      .from(schema.parts)
      .where(eq(schema.parts.messageId, messageKey))
      .all();
    const candidateAssets = partRows
      .map((row) => row.assetSha256)
      .filter((sha): sha is string => typeof sha === "string" && SHA256_RE.test(sha));
    this.db
      .update(schema.messages)
      .set({ parentId: null })
      .where(eq(schema.messages.parentId, messageKey))
      .run();
    const batchSize = 200;
    let deletedParts = 0;
    while (true) {
      hooks?.throwIfCanceled?.();
      const result = this.sqlite
        .query(
          "DELETE FROM parts WHERE id IN (SELECT id FROM parts WHERE message_id = ? LIMIT ?)",
        )
        .run(messageKey, batchSize);
      const changes = Number(result.changes ?? 0);
      if (changes === 0) break;
      deletedParts += changes;
      await hooks?.onProgress?.({
        progress: deletedParts,
        message: `Deleting message parts (${deletedParts})`,
      });
      await yieldToEventLoop();
    }
    this.db.delete(schema.messages).where(eq(schema.messages.id, messageKey)).run();
    const assets = await this.pruneOrphanedAssets(candidateAssets, hooks);
    return {
      deleted: 1,
      sessionId: resolvedSessionId,
      messageId: messageKey,
      parts: partRows.length,
      assets,
    };
  }


  async deleteLibrarySession(
    sessionId: string,
    hooks?: LibraryTaskHooks,
  ): Promise<SessionMutationResult> {
    const key = sessionId.trim();
    if (!key) return { deleted: 0, sessionId: null };
    const allSessions = this.db
      .select({
        id: schema.sessions.id,
        parentId: schema.sessions.parentId,
        logicalId: schema.sessions.logicalId,
        vendor: schema.sessions.vendor,
        originVendorSessionId: schema.sessions.originVendorSessionId,
      })
      .from(schema.sessions)
      .all();
    const roots = allSessions.filter(
      (row) => row.id === key || row.logicalId === key || row.originVendorSessionId === key,
    );
    if (!roots.length) return { deleted: 0, sessionId: null };
    const childrenByParent = new Map<string, string[]>();
    for (const row of allSessions) {
      if (!row.parentId) continue;
      const children = childrenByParent.get(row.parentId) ?? [];
      children.push(row.id);
      childrenByParent.set(row.parentId, children);
    }
    const toDelete = new Set<string>();
    const queue: string[] = [];
    for (const row of roots) {
      if (toDelete.has(row.id)) continue;
      toDelete.add(row.id);
      queue.push(row.id);
    }
    while (queue.length) {
      const current = queue.shift() as string;
      for (const child of childrenByParent.get(current) ?? []) {
        if (toDelete.has(child)) continue;
        toDelete.add(child);
        queue.push(child);
      }
    }
    const deleteIds = Array.from(toDelete);
    const deleteRows = allSessions.filter((row) => toDelete.has(row.id));
    const logicalIds = new Set<string>();
    for (const row of deleteRows) {
      if (row.logicalId) logicalIds.add(row.logicalId);
      logicalIds.add(`${row.vendor}:${row.id}`);
    }
    const messageCount = Number(
      this.db
        .select({ count: sql<number>`count(*)` })
        .from(schema.messages)
        .where(inArray(schema.messages.sessionId, deleteIds))
        .get()?.count ?? 0,
    );
    const partRows = this.db
      .select({ count: sql<number>`count(*)` })
      .from(schema.parts)
      .where(inArray(schema.parts.sessionId, deleteIds))
      .get();
    const partCount = Number(partRows?.count ?? 0);
    const eventRow = this.db
      .select({ count: sql<number>`count(*)` })
      .from(schema.events)
      .where(inArray(schema.events.sessionId, deleteIds))
      .get();
    const eventCount = Number(eventRow?.count ?? 0);
    const logicalList = Array.from(logicalIds);
    let metadataDeleted = 0;
    let tagsDeleted = 0;
    if (logicalList.length) {
      this.db
        .delete(schema.sessionMetadata)
        .where(inArray(schema.sessionMetadata.logicalSessionId, logicalList))
        .run();
      metadataDeleted = this.lastChanges();
      this.db
        .delete(schema.sessionTags)
        .where(inArray(schema.sessionTags.logicalSessionId, logicalList))
        .run();
      tagsDeleted = this.lastChanges();
    }
    const removed = await this.deleteSessions(deleteIds, hooks);
    return {
      deleted: removed.removedSessions,
      sessionId: roots[0].id,
      sessions: removed.removedSessions,
      messages: messageCount,
      parts: partCount,
      events: eventCount,
      metadata: metadataDeleted,
      tags: tagsDeleted,
    };
  }


  async listSessionIdsByProvider(provider: string): Promise<string[]> {
    const target = String(provider ?? "").trim().toLowerCase();
    if (!target) return [];
    const rows = this.db
      .select({
        id: schema.sessions.id,
        vendor: schema.sessions.vendor,
        logicalId: schema.sessions.logicalId,
      })
      .from(schema.sessions)
      .all();
    const matches = (vendor: string, logicalId: string | null): boolean => {
      const values = [vendor.toLowerCase()];
      if (logicalId) values.push(logicalId.toLowerCase().split(":")[0] ?? "");
      const matchesOne = (raw: string): boolean => {
        const value = raw.toLowerCase();
        if (!value) return false;
        if (value === target) return true;
        if (target.includes("opencode")) return value.includes("opencode");
        if (target === "pi" || target.includes("pi-coding")) {
          return /^pi($|[-_: ])/.test(value) || value.includes("pi-coding");
        }
        if (target.includes("jcode") || target.includes("j-code")) {
          return value.includes("jcode") || value.includes("j-code");
        }
        if (target.includes("antigravity") || target === "agy") {
          return value.includes("antigravity") || value === "agy";
        }
        if (
          target.includes("claude-code") ||
          target.includes("claude_code") ||
          target.includes("claudecode")
        ) {
          return (
            value.includes("claude-code") ||
            value.includes("claude_code") ||
            value.includes("claudecode")
          );
        }
        if (target === "claude") {
          return value.includes("claude") && !value.includes("claude-code");
        }
        if (target.includes("codex")) return value.includes("codex");
        if (target.includes("chatgpt") || target.includes("openai")) {
          return value.includes("chatgpt") || value.includes("openai");
        }
        if (target.includes("gemini")) return value.includes("gemini");
        return value.includes(target);
      };
      return values.some(matchesOne);
    };
    return rows.filter((row) => matches(row.vendor, row.logicalId)).map((row) => row.id);
  }

}
