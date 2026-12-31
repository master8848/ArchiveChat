/**
 * store-maintenance.ts
 *
 * What is in this file:
 * - `LibraryStoreMaintenance` extends LibraryStoreProjects with bulk
 *   maintenance and search:
 *   - session closure expansion and prune-scope resolution;
 *   - subagent prune target discovery and bulk part pruning
 *     (prunePartClasses, clearSubagentSessions, pruneLibraryParts);
 *   - full library search (searchLibrary) with filters, FTS matching,
 *     snippets and pagination;
 *   - close(), releasing the SQLite handle.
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
  LibraryAnalytics,
  LibraryAnalyticsActivityDay,
  LibraryAnalyticsModel,
  LibraryAnalyticsModelProvider,
  LibraryAnalyticsProvider,
  LibraryAnalyticsProviderGroup,
  LibraryAnalyticsTotals,
  LibraryAnalyticsVendorBreakdown,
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
import { computeStreaks, type SessionModelBreakdown, type SessionProviderBreakdown } from "./stats";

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
import { LibraryStoreProjects } from "./store-projects";

type AnalyticsVendorStat = {
  vendor: string;
  messages: number;
  words: number;
  tokens: number;
};

type AnalyticsRawProviderStat = {
  messages: number;
  words: number;
  tokens: number;
  vendors: Map<string, AnalyticsVendorStat>;
};

const ANALYTICS_PROVIDER_GROUPS_KEY = "analytics.providerGroups";

function addVendorStat(
  vendors: Map<string, AnalyticsVendorStat>,
  vendor: string,
  messages: number,
  words: number,
  tokens: number,
): void {
  const existing =
    vendors.get(vendor) ?? { vendor, messages: 0, words: 0, tokens: 0 };
  existing.messages += messages;
  existing.words += words;
  existing.tokens += tokens;
  vendors.set(vendor, existing);
}

function addRawProviderStat(
  map: Map<string, AnalyticsRawProviderStat>,
  provider: string,
  vendor: string,
  messages: number,
  words: number,
  tokens: number,
): void {
  const entry =
    map.get(provider) ??
    { messages: 0, words: 0, tokens: 0, vendors: new Map<string, AnalyticsVendorStat>() };
  entry.messages += messages;
  entry.words += words;
  entry.tokens += tokens;
  addVendorStat(entry.vendors, vendor, messages, words, tokens);
  map.set(provider, entry);
}

function vendorStatsToArray(
  vendors: Map<string, AnalyticsVendorStat>,
): LibraryAnalyticsVendorBreakdown[] {
  return Array.from(vendors.values()).sort(
    (a, b) => b.tokens - a.tokens || a.vendor.localeCompare(b.vendor),
  );
}

function buildProviderAliasMap(groups: LibraryAnalyticsProviderGroup[]): Map<string, string> {
  const aliases = new Map<string, string>();
  for (const group of groups) {
    const name = String(group.name ?? "").trim();
    if (!name) continue;
    aliases.set(name, name);
    for (const raw of group.providers ?? []) {
      const provider = String(raw ?? "").trim();
      if (provider) aliases.set(provider, name);
    }
  }
  return aliases;
}

function groupProviderStats(
  rawStats: Map<string, AnalyticsRawProviderStat>,
  aliasMap: Map<string, string>,
): LibraryAnalyticsModelProvider[] {
  const grouped = new Map<
    string,
    {
      provider: string;
      messages: number;
      words: number;
      tokens: number;
      rawProviders: Set<string>;
      vendors: Map<string, AnalyticsVendorStat>;
    }
  >();
  for (const [rawProvider, stats] of rawStats.entries()) {
    const provider = aliasMap.get(rawProvider) ?? rawProvider;
    const entry =
      grouped.get(provider) ??
      {
        provider,
        messages: 0,
        words: 0,
        tokens: 0,
        rawProviders: new Set<string>(),
        vendors: new Map<string, AnalyticsVendorStat>(),
      };
    entry.messages += stats.messages;
    entry.words += stats.words;
    entry.tokens += stats.tokens;
    entry.rawProviders.add(rawProvider);
    for (const [vendor, vendorStats] of stats.vendors.entries()) {
      addVendorStat(
        entry.vendors,
        vendor,
        vendorStats.messages,
        vendorStats.words,
        vendorStats.tokens,
      );
    }
    grouped.set(provider, entry);
  }
  return Array.from(grouped.values())
    .map((entry) => ({
      provider: entry.provider,
      messages: entry.messages,
      words: entry.words,
      tokens: entry.tokens,
      rawProviders: Array.from(entry.rawProviders).sort(),
      vendors: vendorStatsToArray(entry.vendors),
    }))
    .sort((a, b) => b.tokens - a.tokens || a.provider.localeCompare(b.provider));
}

export class LibraryStoreMaintenance extends LibraryStoreProjects {
  protected expandSessionClosure(
    seedRows: Array<{ id: string; parentId: string | null }>,
  ): Map<string, string | null> {
    const closure = new Map<string, string | null>();
    for (const row of seedRows) {
      if (!row.id) continue;
      closure.set(row.id, row.parentId ?? null);
    }
    let frontier = Array.from(closure.keys());
    while (frontier.length) {
      const next: string[] = [];
      for (let i = 0; i < frontier.length; i += 400) {
        const chunk = frontier.slice(i, i + 400);
        const children = this.db
          .select({ id: schema.sessions.id, parentId: schema.sessions.parentId })
          .from(schema.sessions)
          .where(inArray(schema.sessions.parentId, chunk))
          .all();
        for (const child of children) {
          if (closure.has(child.id)) continue;
          closure.set(child.id, child.parentId ?? null);
          next.push(child.id);
        }
      }
      frontier = next;
    }
    return closure;
  }


  protected resolvePruneClosure(scope: LibraryPruneScope): {
    hasSessionScope: boolean;
    seedIds: Set<string>;
    closure: Map<string, string | null> | null;
  } {
    const sessionKeys = Array.from(
      new Set([
        ...normalizeListInput(scope.sessionIds),
        ...normalizeListInput(scope.logicalSessionIds),
      ]),
    );
    const searchIds = normalizeListInput(scope.searchIds);
    const projectIds = normalizeListInput(scope.projectIds);
    const tagNames = normalizeListInput(scope.tagNames);
    const hasSessionScope =
      sessionKeys.length > 0 ||
      searchIds.length > 0 ||
      projectIds.length > 0 ||
      tagNames.length > 0;
    if (!hasSessionScope) {
      return { hasSessionScope: false, seedIds: new Set(), closure: null };
    }
    const conditions: SQL[] = [];
    if (sessionKeys.length) {
      conditions.push(
        or(
          inArray(schema.sessions.id, sessionKeys),
          inArray(schema.sessions.logicalId, sessionKeys),
          inArray(schema.sessions.originVendorSessionId, sessionKeys),
        )!,
      );
    }
    if (projectIds.length) {
      conditions.push(
        or(
          inArray(schema.sessions.projectId, projectIds),
          sql`${schema.sessions.projectId} IN (SELECT id FROM projects WHERE logical_id IN (${sql.join(projectIds.map((id) => sql`${id}`), sql`, `)}))`,
        )!,
      );
    }
    if (tagNames.length) {
      conditions.push(
        sql`EXISTS (SELECT 1 FROM session_tags st INNER JOIN tags t ON t.id = st.tag_id WHERE st.logical_session_id = COALESCE(${schema.sessions.logicalId}, ${schema.sessions.vendor} || ':' || ${schema.sessions.id}) AND t.name IN (${sql.join(tagNames.map((name) => sql`${name}`), sql`, `)}))`,
      );
    }
    if (searchIds.length) {
      const matched = new Set<string>();
      const sessionMatches = this.db
        .select({ id: schema.sessions.id })
        .from(schema.sessions)
        .where(
          or(
            inArray(schema.sessions.id, searchIds),
            inArray(schema.sessions.logicalId, searchIds),
            inArray(schema.sessions.originVendorSessionId, searchIds),
          )!,
        )
        .all();
      for (const row of sessionMatches) matched.add(row.id);
      const partMatches = this.db
        .selectDistinct({ id: schema.parts.sessionId })
        .from(schema.parts)
        .where(
          or(
            inArray(schema.parts.messageId, searchIds),
            inArray(schema.parts.id, searchIds),
          )!,
        )
        .all();
      for (const row of partMatches) matched.add(row.id);
      conditions.push(
        matched.size ? inArray(schema.sessions.id, Array.from(matched)) : sql`0 = 1`,
      );
    }
    const where =
      conditions.length === 1 ? conditions[0] : and(...conditions)!;
    const seeds = this.db
      .select({ id: schema.sessions.id, parentId: schema.sessions.parentId })
      .from(schema.sessions)
      .where(where)
      .all();
    const closure = this.expandSessionClosure(seeds);
    return {
      hasSessionScope: true,
      seedIds: new Set(seeds.map((row) => row.id)),
      closure,
    };
  }


  protected resolveSubagentPruneTargets(
    scope: LibraryPruneScope,
    closureInfo: {
      hasSessionScope: boolean;
      closure: Map<string, string | null> | null;
    },
  ): string[] {
    if (closureInfo.closure) {
      return Array.from(closureInfo.closure.entries())
        .filter(([, parentId]) => parentId !== null)
        .map(([id]) => id);
    }
    const messageIds = normalizeListInput(scope.messageIds);
    const partIds = normalizeListInput(scope.partIds);
    if (messageIds.length || partIds.length) {
      const filters: SQL[] = [];
      if (messageIds.length) filters.push(inArray(schema.parts.messageId, messageIds));
      if (partIds.length) filters.push(inArray(schema.parts.id, partIds));
      const where = filters.length === 1 ? filters[0] : and(...filters)!;
      const seedIds = this.db
        .selectDistinct({ id: schema.parts.sessionId })
        .from(schema.parts)
        .where(where)
        .all()
        .map((row) => row.id);
      if (!seedIds.length) return [];
      const seeds = this.db
        .select({ id: schema.sessions.id, parentId: schema.sessions.parentId })
        .from(schema.sessions)
        .where(inArray(schema.sessions.id, seedIds))
        .all();
      const closure = this.expandSessionClosure(seeds);
      return Array.from(closure.entries())
        .filter(([, parentId]) => parentId !== null)
        .map(([id]) => id);
    }
    return this.db
      .select({ id: schema.sessions.id })
      .from(schema.sessions)
      .where(sql`${schema.sessions.parentId} IS NOT NULL`)
      .all()
      .map((row) => row.id);
  }


  protected async prunePartClasses(args: {
    classes: Set<LibraryPrunePartClass>;
    sessionIds: string[] | null;
    messageIds: string[];
    partIds: string[];
    preview: boolean;
    checkCanceled: () => void;
    report: (message: string, totalKnown?: boolean) => Promise<void>;
  }): Promise<PruneAccumulator> {
    const totals = emptyPruneAccumulator();
    if (!args.classes.size) return totals;
    if (args.sessionIds !== null && args.sessionIds.length === 0) return totals;

    const toolTypeSql = sql`(${schema.parts.type} = 'tool' OR ${schema.parts.type} LIKE 'tool%')`;
    const outputSql = sql`(${schema.parts.dataJson} LIKE ${'%"output"%'} OR ${schema.parts.dataJson} LIKE ${'%"content"%'} OR ${schema.parts.dataJson} LIKE ${'%"error"%'} OR ${schema.parts.dataJson} LIKE ${'%"result"%'})`;
    const conditions: SQL[] = [];
    if (args.sessionIds !== null) {
      conditions.push(inArray(schema.parts.sessionId, args.sessionIds));
    }
    if (args.messageIds.length) {
      conditions.push(inArray(schema.parts.messageId, args.messageIds));
    }
    if (args.partIds.length) {
      conditions.push(inArray(schema.parts.id, args.partIds));
    }
    if (!conditions.length) conditions.push(sql`1 = 1`);

    const hasToolClass =
      args.classes.has("tool_call") || args.classes.has("tool_output");
    const hasOutputExpr: SQL<number> = hasToolClass
      ? sql<number>`CASE WHEN ${toolTypeSql} AND ${outputSql} THEN 1 ELSE 0 END`
      : sql<number>`0`;
    let matchedParts = 0;
    let prunedParts = 0;
    let lastId: string | null = null;
    const pageSize = 200;
    const updateBatchSize = 50;

    while (true) {
      args.checkCanceled();
      const pageConditions: SQL[] =
        lastId === null
          ? conditions
          : [...conditions, sql`${schema.parts.id} > ${lastId}`];
      const pageWhere: SQL =
        pageConditions.length === 1 ? pageConditions[0] : and(...pageConditions)!;
      const rows = this.db
        .select({
          id: schema.parts.id,
          type: schema.parts.type,
          messageId: schema.parts.messageId,
          sessionId: schema.parts.sessionId,
          hasOutput: hasOutputExpr,
        })
        .from(schema.parts)
        .where(pageWhere)
        .orderBy(asc(schema.parts.id))
        .limit(pageSize)
        .all();
      if (!rows.length) break;
      lastId = rows[rows.length - 1].id;

      const idsByClass: Record<LibraryPrunePartClass, string[]> = {
        thinking: [],
        tool_call: [],
        tool_output: [],
      };
      for (const row of rows) {
        args.checkCanceled();
        let cls: LibraryPrunePartClass | null = null;
        if (isThinkingPartType(row.type)) {
          if (args.classes.has("thinking")) cls = "thinking";
        } else if (isToolPartType(row.type)) {
          const hasOutput = Number(row.hasOutput) === 1;
          if (args.classes.has("tool_call") && args.classes.has("tool_output")) {
            cls = hasOutput ? "tool_output" : "tool_call";
          } else if (args.classes.has("tool_output")) {
            cls = hasOutput ? "tool_output" : null;
          } else if (args.classes.has("tool_call")) {
            cls = "tool_call";
          }
        }
        if (!cls) continue;
        totals.byClass[cls] += 1;
        idsByClass[cls].push(row.id);
        matchedParts += 1;
        totals.messageIds.add(row.messageId);
        totals.sessionIds.add(row.sessionId);
      }

      if (!args.preview) {
        for (const cls of PART_PRUNE_CLASSES) {
          const ids = idsByClass[cls];
          if (!ids.length) continue;
          const stub = PRUNE_STUBS[cls];
          for (let i = 0; i < ids.length; i += updateBatchSize) {
            args.checkCanceled();
            const chunk = ids.slice(i, i + updateBatchSize);
            this.db
              .update(schema.parts)
              .set({ textContent: stub, dataJson: "{}" })
              .where(inArray(schema.parts.id, chunk))
              .run();
            prunedParts += this.lastChanges();
            await yieldToEventLoop();
          }
        }
      }
      await args.report(
        args.preview
          ? `Scanning ${matchedParts} matching parts`
          : `Cleared ${prunedParts} / ${matchedParts} matching parts`,
      );
      await yieldToEventLoop();
    }

    totals.matchedParts += matchedParts;
    totals.prunedParts += args.preview ? 0 : prunedParts;
    if (!args.preview) {
      await args.report(`Cleared ${prunedParts} matching parts`, true);
    }
    return totals;
  }


  protected async clearSubagentSessions(args: {
    sessionIds: string[];
    preview: boolean;
    checkCanceled: () => void;
    report: (message: string, totalKnown?: boolean) => Promise<void>;
  }): Promise<PruneAccumulator> {
    const totals = emptyPruneAccumulator();
    if (!args.sessionIds.length) return totals;
    const sessionChunkSize = 25;
    const deleteBatchSize = 100;
    let removedParts = 0;
    let removedMessages = 0;

    for (let offset = 0; offset < args.sessionIds.length; offset += sessionChunkSize) {
      args.checkCanceled();
      const chunk = args.sessionIds.slice(offset, offset + sessionChunkSize);
      const partRows = this.db
        .select({
          id: schema.parts.id,
          sessionId: schema.parts.sessionId,
          messageId: schema.parts.messageId,
          type: schema.parts.type,
          dataJson: schema.parts.dataJson,
        })
        .from(schema.parts)
        .where(inArray(schema.parts.sessionId, chunk))
        .all();
      const totalByMessage = new Map<string, number>();
      const removedByMessage = new Map<string, number>();
      const removedPartIds: string[] = [];

      for (const row of partRows) {
        args.checkCanceled();
        totalByMessage.set(row.messageId, (totalByMessage.get(row.messageId) ?? 0) + 1);
        let remove = false;
        if (isThinkingPartType(row.type)) {
          totals.byClass.thinking += 1;
          remove = true;
        } else if (isToolPartType(row.type)) {
          const cls = toolPartHasOutput(row.dataJson) ? "tool_output" : "tool_call";
          totals.byClass[cls] += 1;
          remove = true;
        } else if (!SUBAGENT_CLEAR_KEEP_TYPES.has(row.type)) {
          remove = true;
        }
        if (!remove) continue;
        removedPartIds.push(row.id);
        removedByMessage.set(row.messageId, (removedByMessage.get(row.messageId) ?? 0) + 1);
        totals.sessionIds.add(row.sessionId);
        totals.messageIds.add(row.messageId);
      }

      const deleteMessageIds = Array.from(removedByMessage.entries())
        .filter(([messageId, count]) => count === (totalByMessage.get(messageId) ?? 0))
        .map(([messageId]) => messageId);
      const eventRows = this.db
        .selectDistinct({ sessionId: schema.events.sessionId })
        .from(schema.events)
        .where(inArray(schema.events.sessionId, chunk))
        .all();
      for (const row of eventRows) totals.sessionIds.add(row.sessionId);

      totals.matchedParts += removedPartIds.length;
      if (!args.preview) {
        for (let i = 0; i < removedPartIds.length; i += deleteBatchSize) {
          args.checkCanceled();
          const ids = removedPartIds.slice(i, i + deleteBatchSize);
          this.db.delete(schema.parts).where(inArray(schema.parts.id, ids)).run();
          removedParts += this.lastChanges();
        }
        for (let i = 0; i < deleteMessageIds.length; i += deleteBatchSize) {
          args.checkCanceled();
          const ids = deleteMessageIds.slice(i, i + deleteBatchSize);
          this.db.delete(schema.messages).where(inArray(schema.messages.id, ids)).run();
          removedMessages += ids.length;
        }
        if (eventRows.length) {
          this.db.delete(schema.events).where(inArray(schema.events.sessionId, chunk)).run();
        }
      }
      await args.report(
        args.preview
          ? `Scanning ${totals.matchedParts} removable subagent parts`
          : `Cleared ${removedParts} subagent parts`,
      );
      await yieldToEventLoop();
    }

    totals.prunedParts = args.preview ? 0 : removedParts;
    if (!args.preview) {
      await args.report(
        `Cleared ${removedParts} parts and ${removedMessages} messages across ${totals.sessionIds.size} subagent sessions`,
        true,
      );
    }
    return totals;
  }


  async pruneLibraryParts(
    request: LibraryPruneRequest,
    hooks?: LibraryTaskHooks,
  ): Promise<LibraryPruneResult> {
    const requested =
      request.classes && request.classes.length
        ? request.classes
        : PART_PRUNE_CLASSES;
    const selected = new Set<LibraryPruneClass>(
      requested.filter((value): value is LibraryPruneClass => isPruneClass(value)),
    );
    const partClasses = new Set<LibraryPrunePartClass>(
      Array.from(selected).filter(isPartPruneClass),
    );
    const clearSubagents = selected.has("subagent_clear");
    const detailSubagents = selected.has("subagent_detail") && !clearSubagents;
    const emptyResult: LibraryPruneResult = {
      matchedParts: 0,
      affectedMessages: 0,
      affectedSessions: 0,
      prunedParts: 0,
      preview: Boolean(request.preview),
      byClass: { thinking: 0, tool_call: 0, tool_output: 0 },
    };
    if (!selected.size) return emptyResult;

    const preview = Boolean(request.preview);
    const scope = request.scope ?? {};
    const messageIds = normalizeListInput(scope.messageIds);
    const partIds = normalizeListInput(scope.partIds);
    const hasMessageScope = messageIds.length > 0 || partIds.length > 0;
    const closureInfo = this.resolvePruneClosure(scope);
    const totals = emptyPruneAccumulator();
    const aggregate = (next: PruneAccumulator) => {
      totals.matchedParts += next.matchedParts;
      totals.prunedParts += next.prunedParts;
      totals.byClass.thinking += next.byClass.thinking;
      totals.byClass.tool_call += next.byClass.tool_call;
      totals.byClass.tool_output += next.byClass.tool_output;
      for (const id of next.messageIds) totals.messageIds.add(id);
      for (const id of next.sessionIds) totals.sessionIds.add(id);
    };
    const checkCanceled = () => hooks?.throwIfCanceled?.();
    const report = async (message: string, totalKnown = false) => {
      await hooks?.onProgress?.({
        progress: totals.matchedParts,
        ...(totalKnown ? { total: totals.matchedParts } : {}),
        message,
      });
    };

    if (partClasses.size) {
      let sessionIds: string[] | null = null;
      if (closureInfo.hasSessionScope) {
        const ids = hasMessageScope
          ? Array.from(closureInfo.seedIds)
          : Array.from(closureInfo.closure?.keys() ?? []);
        sessionIds = ids;
      }
      aggregate(
        await this.prunePartClasses({
          classes: partClasses,
          sessionIds,
          messageIds,
          partIds,
          preview,
          checkCanceled,
          report,
        }),
      );
    }

    if (detailSubagents || clearSubagents) {
      const targetIds = this.resolveSubagentPruneTargets(scope, closureInfo);
      if (targetIds.length) {
        if (detailSubagents) {
          aggregate(
            await this.prunePartClasses({
              classes: new Set(PART_PRUNE_CLASSES),
              sessionIds: targetIds,
              messageIds: [],
              partIds: [],
              preview,
              checkCanceled,
              report,
            }),
          );
        }
        if (clearSubagents) {
          aggregate(
            await this.clearSubagentSessions({
              sessionIds: targetIds,
              preview,
              checkCanceled,
              report,
            }),
          );
        }
      }
    }

    return {
      matchedParts: totals.matchedParts,
      affectedMessages: totals.messageIds.size,
      affectedSessions: totals.sessionIds.size,
      prunedParts: preview ? 0 : totals.prunedParts,
      preview,
      byClass: totals.byClass,
    };
  }


  async backfillMissingSessionStats(): Promise<number> {
    const missing = this.sqlite
      .query(
        `SELECT s.id AS id
         FROM sessions s
         LEFT JOIN session_stats st ON st.session_id = s.id
         WHERE st.session_id IS NULL`,
      )
      .all() as Array<{ id: string }>;
    let written = 0;
    for (const row of missing) {
      try {
        const computed = this.computeStoredSessionStats(row.id);
        if (!computed) continue;
        this.writeSessionStats(row.id, computed.stats, computed.activity);
        written += 1;
      } catch {
        // best-effort backfill; never block analytics/import flows
      }
    }
    return written;
  }


  async getAnalytics(range?: { from?: string; to?: string }): Promise<LibraryAnalytics> {
    try {
      await this.backfillMissingSessionStats();
    } catch {
      // best effort
    }
    const normalizeDay = (value: string | undefined): string | null => {
      const trimmed = String(value ?? "").trim();
      if (!trimmed) return null;
      if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
      const ts = parseTimestamp(trimmed);
      return ts === null ? null : new Date(ts).toISOString().slice(0, 10);
    };
    const fromDay = normalizeDay(range?.from);
    const toDay = normalizeDay(range?.to);
    const eligibility = `
      COALESCE(sm.trashed, 0) = 0
      AND COALESCE(sm.lifecycle, 'imported') NOT IN ('trashed', 'purged')
      AND COALESCE(s.lifecycle, 'imported') NOT IN ('trashed', 'purged')
      AND s.trashed_at IS NULL
      AND s.purged_at IS NULL
    `;
    const sessionRows = this.sqlite
      .query(
        `SELECT st.session_id AS session_id,
                s.vendor AS vendor,
                st.models_json AS models_json,
                st.providers_json AS providers_json
         FROM session_stats st
         INNER JOIN sessions s ON s.id = st.session_id
         LEFT JOIN session_metadata sm
           ON sm.logical_session_id = COALESCE(s.logical_id, s.vendor || ':' || s.id)
         WHERE ${eligibility}`,
      )
      .all() as Array<{
        session_id: string;
        vendor: string | null;
        models_json: string;
        providers_json: string;
      }>;

    const activityParams: string[] = [];
    let activityWhere = eligibility;
    if (fromDay) {
      activityWhere += " AND a.day >= ?";
      activityParams.push(fromDay);
    }
    if (toDay) {
      activityWhere += " AND a.day <= ?";
      activityParams.push(toDay);
    }
    const activityRows = this.sqlite
      .query(
        `SELECT a.session_id AS session_id,
                a.day AS day,
                a.messages AS messages,
                a.prompts AS prompts,
                a.words AS words,
                a.estimated_tokens AS estimated_tokens,
                a.thinking_words AS thinking_words,
                a.thinking_tokens AS thinking_tokens,
                a.thinking_events AS thinking_events,
                a.tool_call_count AS tool_call_count,
                a.tool_call_words AS tool_call_words,
                a.tool_call_tokens AS tool_call_tokens,
                a.tool_result_words AS tool_result_words,
                a.tool_result_tokens AS tool_result_tokens,
                a.loop_count AS loop_count
         FROM session_activity a
         INNER JOIN sessions s ON s.id = a.session_id
         LEFT JOIN session_metadata sm
           ON sm.logical_session_id = COALESCE(s.logical_id, s.vendor || ':' || s.id)
         WHERE ${activityWhere}
         ORDER BY a.day ASC, a.session_id ASC`,
      )
      .all(...activityParams) as Array<Record<string, string | number | null>>;

    const totals: LibraryAnalyticsTotals = {
      totalChats: 0,
      activeDays: 0,
      currentStreak: 0,
      longestStreak: 0,
      prompts: 0,
      messages: 0,
      words: 0,
      estimatedTokens: 0,
      thinkingWords: 0,
      thinkingTokens: 0,
      thinkingEvents: 0,
      toolCallCount: 0,
      toolCallWords: 0,
      toolCallTokens: 0,
      toolResultWords: 0,
      toolResultTokens: 0,
      toolWords: 0,
      toolTokens: 0,
      loopCount: 0,
    };
    const dayMap = new Map<string, LibraryAnalyticsActivityDay>();
    const activeSessionIds = new Set<string>();
    for (const row of activityRows) {
      const sessionId = String(row.session_id ?? "");
      if (sessionId) activeSessionIds.add(sessionId);
      const day = String(row.day ?? "");
      if (!day) continue;
      const messages = Number(row.messages ?? 0);
      const prompts = Number(row.prompts ?? 0);
      const words = Number(row.words ?? 0);
      const tokens = Number(row.estimated_tokens ?? 0);
      const thinkingWords = Number(row.thinking_words ?? 0);
      const thinkingTokens = Number(row.thinking_tokens ?? 0);
      const thinkingEvents = Number(row.thinking_events ?? 0);
      const toolCallCount = Number(row.tool_call_count ?? 0);
      const toolCallWords = Number(row.tool_call_words ?? 0);
      const toolCallTokens = Number(row.tool_call_tokens ?? 0);
      const toolResultWords = Number(row.tool_result_words ?? 0);
      const toolResultTokens = Number(row.tool_result_tokens ?? 0);
      const loopCount = Number(row.loop_count ?? 0);
      const toolWords = toolCallWords + toolResultWords;
      const toolTokens = toolCallTokens + toolResultTokens;
      const entry =
        dayMap.get(day) ??
        ({
          date: day,
          messages: 0,
          prompts: 0,
          words: 0,
          tokens: 0,
          thinkingWords: 0,
          thinkingTokens: 0,
          thinkingEvents: 0,
          toolCalls: 0,
          toolCallCount: 0,
          toolCallWords: 0,
          toolCallTokens: 0,
          toolResultWords: 0,
          toolResultTokens: 0,
          toolWords: 0,
          toolTokens: 0,
          loopCount: 0,
        } as LibraryAnalyticsActivityDay);
      entry.messages += messages;
      entry.prompts += prompts;
      entry.words += words;
      entry.tokens += tokens;
      entry.thinkingWords += thinkingWords;
      entry.thinkingTokens += thinkingTokens;
      entry.thinkingEvents += thinkingEvents;
      entry.toolCalls += toolCallCount;
      entry.toolCallCount += toolCallCount;
      entry.toolCallWords += toolCallWords;
      entry.toolCallTokens += toolCallTokens;
      entry.toolResultWords += toolResultWords;
      entry.toolResultTokens += toolResultTokens;
      entry.toolWords += toolWords;
      entry.toolTokens += toolTokens;
      entry.loopCount += loopCount;
      dayMap.set(day, entry);

      totals.prompts += prompts;
      totals.messages += messages;
      totals.words += words;
      totals.estimatedTokens += tokens;
      totals.thinkingWords += thinkingWords;
      totals.thinkingTokens += thinkingTokens;
      totals.thinkingEvents += thinkingEvents;
      totals.toolCallCount += toolCallCount;
      totals.toolCallWords += toolCallWords;
      totals.toolCallTokens += toolCallTokens;
      totals.toolResultWords += toolResultWords;
      totals.toolResultTokens += toolResultTokens;
      totals.toolWords += toolWords;
      totals.toolTokens += toolTokens;
      totals.loopCount += loopCount;
    }
    const activity = Array.from(dayMap.values()).sort((a, b) => a.date.localeCompare(b.date));
    const days = activity.map((entry) => entry.date);
    const streaks = computeStreaks(days);
    totals.currentStreak = streaks.currentStreak;
    totals.longestStreak = streaks.longestStreak;
    totals.activeDays = days.length;
    totals.totalChats = fromDay || toDay ? activeSessionIds.size : sessionRows.length;

    const allowedSessionIds =
      fromDay || toDay
        ? activeSessionIds
        : new Set(sessionRows.map((row) => row.session_id));
    const providerGroups = this.readAnalyticsProviderGroups();
    const aliasMap = buildProviderAliasMap(providerGroups);
    const modelMap = new Map<
      string,
      {
        key: string;
        messages: number;
        words: number;
        tokens: number;
        rawModels: Set<string>;
        providers: Map<string, AnalyticsRawProviderStat>;
        vendors: Map<string, AnalyticsVendorStat>;
      }
    >();
    const rawProviderMap = new Map<string, AnalyticsRawProviderStat>();
    const vendorMap = new Map<string, AnalyticsVendorStat>();
    for (const row of sessionRows) {
      if (!allowedSessionIds.has(row.session_id)) continue;
      const vendor = String(row.vendor ?? "").trim() || "unknown";
      try {
        const models = parseJSON(row.models_json) as Record<string, SessionModelBreakdown> | null;
        if (models && typeof models === "object") {
          for (const [key, model] of Object.entries(models)) {
            if (!model || typeof model !== "object") continue;
            const messages = Number(model.messages ?? 0);
            const words = Number(model.words ?? 0);
            const tokens = Number(model.tokens ?? 0);
            const entry =
              modelMap.get(key) ??
              modelMap.set(key, {
                key,
                messages: 0,
                words: 0,
                tokens: 0,
                rawModels: new Set<string>(),
                providers: new Map<string, AnalyticsRawProviderStat>(),
                vendors: new Map<string, AnalyticsVendorStat>(),
              }).get(key)!;
            entry.messages += messages;
            entry.words += words;
            entry.tokens += tokens;
            addVendorStat(entry.vendors, vendor, messages, words, tokens);
            for (const raw of model.rawModels ?? []) {
              if (typeof raw === "string" && raw.trim()) entry.rawModels.add(raw);
            }
            if (model.providers && typeof model.providers === "object") {
              for (const [provider, breakdown] of Object.entries(model.providers)) {
                if (!breakdown || typeof breakdown !== "object") continue;
                addRawProviderStat(
                  entry.providers,
                  provider,
                  vendor,
                  Number(breakdown.messages ?? 0),
                  Number(breakdown.words ?? 0),
                  Number(breakdown.tokens ?? 0),
                );
              }
            }
          }
        }
      } catch {
        // ignore malformed breakdown JSON
      }
      try {
        const providers = parseJSON(row.providers_json) as Record<string, SessionProviderBreakdown> | null;
        if (providers && typeof providers === "object") {
          for (const [provider, stats] of Object.entries(providers)) {
            if (!stats || typeof stats !== "object") continue;
            const messages = Number(stats.messages ?? 0);
            const words = Number(stats.words ?? 0);
            const tokens = Number(stats.tokens ?? 0);
            addRawProviderStat(rawProviderMap, provider, vendor, messages, words, tokens);
            addVendorStat(vendorMap, vendor, messages, words, tokens);
          }
        }
      } catch {
        // ignore malformed provider JSON
      }
    }
    const models: LibraryAnalyticsModel[] = Array.from(modelMap.values())
      .map((entry) => ({
        key: entry.key,
        model: entry.key,
        messages: entry.messages,
        words: entry.words,
        tokens: entry.tokens,
        rawModels: Array.from(entry.rawModels).sort(),
        providers: groupProviderStats(entry.providers, aliasMap),
        vendors: vendorStatsToArray(entry.vendors),
      }))
      .sort((a, b) => b.tokens - a.tokens || a.key.localeCompare(b.key));
    const providers: LibraryAnalyticsProvider[] = groupProviderStats(
      rawProviderMap,
      aliasMap,
    );
    const vendors = vendorStatsToArray(vendorMap);

    return {
      from: fromDay,
      to: toDay,
      totals,
      models,
      providers,
      vendors,
      providerGroups,
      activity,
      generatedAt: new Date().toISOString(),
    };
  }


  protected readAnalyticsProviderGroups(): LibraryAnalyticsProviderGroup[] {
    const raw = this.db
      .select()
      .from(schema.settings)
      .where(eq(schema.settings.key, ANALYTICS_PROVIDER_GROUPS_KEY))
      .get()?.value;
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (!Array.isArray(parsed)) return [];
      const groups: LibraryAnalyticsProviderGroup[] = [];
      for (const entry of parsed) {
        if (!entry || typeof entry !== "object") continue;
        const record = entry as Record<string, unknown>;
        const name = typeof record.name === "string" ? record.name.trim() : "";
        if (!name) continue;
        const providers = Array.isArray(record.providers)
          ? Array.from(
              new Set(
                record.providers
                  .map((value) => String(value ?? "").trim())
                  .filter(Boolean),
              ),
            )
          : [];
        if (providers.length === 0) continue;
        groups.push({ name, providers });
      }
      return groups;
    } catch {
      return [];
    }
  }


  async mergeAnalyticsProviders(
    providers: string[],
    name?: string,
  ): Promise<LibraryAnalyticsProviderGroup[]> {
    const cleaned = Array.from(
      new Set(
        (providers ?? []).map((provider) => String(provider ?? "").trim()).filter(Boolean),
      ),
    );
    if (cleaned.length === 0) throw new Error("At least one provider is required");
    const canonical = String(name ?? "").trim() || cleaned[0];
    const groups = this.readAnalyticsProviderGroups();
    const existingGroup = groups.find((group) => group.name === canonical);
    const members = new Set<string>([canonical, ...cleaned]);
    for (const provider of existingGroup?.providers ?? []) members.add(provider);
    const next: LibraryAnalyticsProviderGroup[] = [];
    for (const group of groups) {
      if (group.name === canonical || members.has(group.name)) continue;
      const remaining = group.providers.filter((provider) => !members.has(provider));
      if (remaining.length === 0) continue;
      if (remaining.length === 1 && remaining[0] === group.name) continue;
      next.push({ name: group.name, providers: remaining });
    }
    next.push({ name: canonical, providers: Array.from(members).sort() });
    await this.setSetting(ANALYTICS_PROVIDER_GROUPS_KEY, JSON.stringify(next));
    return next;
  }


  async unmergeAnalyticsProviders(options?: {
    providers?: string[];
    name?: string;
  }): Promise<LibraryAnalyticsProviderGroup[]> {
    const groups = this.readAnalyticsProviderGroups();
    const targetName = String(options?.name ?? "").trim();
    const targets = new Set(
      (options?.providers ?? [])
        .map((provider) => String(provider ?? "").trim())
        .filter(Boolean),
    );
    const next: LibraryAnalyticsProviderGroup[] = [];
    for (const group of groups) {
      if (targetName && group.name === targetName) continue;
      const remaining = group.providers.filter((provider) => !targets.has(provider));
      if (remaining.length === 0) continue;
      if (remaining.length === 1 && remaining[0] === group.name) continue;
      next.push({ name: group.name, providers: remaining });
    }
    await this.setSetting(ANALYTICS_PROVIDER_GROUPS_KEY, JSON.stringify(next));
    return next;
  }


  async searchLibrary(request: LibrarySearchRequest): Promise<LibrarySearchResult> {
    const req = request ?? {};
    const qRaw = (req.q ?? req.query ?? "").trim();
    const terms = qRaw.split(/\s+/).filter(Boolean);
    const tags = new Set<string>(normalizeListInput(req.tags));
    const excludeTags = new Set<string>(normalizeListInput(req.excludeTags));
    const lists = new Set<string>(normalizeListInput(req.lists ?? req.listIds));
    const providers = new Set<string>(normalizeListInput(req.provider));
    const vendors = new Set<string>(normalizeListInput(req.vendor));
    const scopes = new Set<LibrarySearchScope>();
    for (const item of req.roles ?? []) scopes.add(item);
    for (const item of req.scopes ?? []) scopes.add(item);
    if (req.scope && req.scope !== "all" && req.scope !== "title") scopes.add(req.scope);
    let titleOnly = req.scope === "title";
    let pinned = Boolean(req.pinned);
    let hasAssets = Boolean(req.hasAssets);
    let hasSubagent = Boolean(req.hasSubagent);
    let ascii = Boolean(req.ascii);
    let before = req.before;
    let after = req.after;
    let includeHidden = req.includeHidden !== false;
    let archivedOnly = false;
    let includeTrashed = Boolean(req.includeTrashed);
    let includePurged = Boolean(req.includePurged);
    const requiredHas = new Set<string>();
    const projectTerms: string[] = [];
    const chatTitleTerms: string[] = [];
    const importIds = new Set<string>();

    for (const token of req.tokens ?? []) {
      if (!token || typeof token !== "object") continue;
      const key = String(token.key ?? "").trim().toLowerCase();
      const value = String(token.value ?? "").trim();
      if (!key || !value) continue;
      if (key === "tag") tags.add(value);
      else if (key === "excludetag" || key === "exclude_tag") excludeTags.add(value);
      else if (key === "provider") providers.add(value);
      else if (key === "vendor") vendors.add(value);
      else if (key === "project") projectTerms.push(value);
      else if (key === "chattitle" || key === "chat_title" || key === "title") {
        chatTitleTerms.push(value);
      }
      else if (key === "import" || key === "batch") importIds.add(value);
      else if (key === "list" || key === "lists") lists.add(value);
      else if (key === "before") before = before ?? value;
      else if (key === "after") after = after ?? value;
      else if (key === "is") {
        const lower = value.toLowerCase();
        if (lower === "pinned") pinned = true;
        else if (lower === "ascii") ascii = true;
        else if (lower === "hidden" || lower === "archived") {
          includeHidden = true;
          archivedOnly = true;
        }
      } else if (key === "has") {
        const lower = value.toLowerCase();
        if (lower === "thinking") {
          scopes.add("thinking");
          requiredHas.add("thinking");
        } else if (lower === "tools" || lower === "tool_call" || lower === "tool_output") {
          scopes.add("tools");
          requiredHas.add("tools");
        } else if (lower === "attachment" || lower === "attachments" || lower === "assets") {
          hasAssets = true;
        } else if (lower === "subagent" || lower === "subagents") {
          hasSubagent = true;
        }
      }
    }

    const conditions: SQL[] = [];
    const visibilityParts: SQL[] = [];
    if (!includeHidden) visibilityParts.push(sql`sm.hidden = 1`);
    if (!includeTrashed) visibilityParts.push(sql`sm.trashed = 1`);
    if (!includePurged) visibilityParts.push(sql`sm.lifecycle = 'purged'`);
    if (visibilityParts.length) {
      const logicalExpr = sql`COALESCE(${schema.sessions.logicalId}, ${schema.sessions.vendor} || ':' || ${schema.sessions.id})`;
      conditions.push(
        sql`NOT EXISTS (SELECT 1 FROM session_metadata sm WHERE sm.logical_session_id = ${logicalExpr} AND (${sql.join(visibilityParts, sql` OR `)}))`,
      );
    }
    const projectIds = Array.from(
      new Set(
        [
          ...(req.projectId ? [req.projectId] : []),
          ...(req.projectIds ?? []),
        ]
          .map((id) => id.trim())
          .filter(Boolean),
      ),
    );
    if (projectIds.length) {
      conditions.push(
        or(
          inArray(schema.sessions.projectId, projectIds),
          sql`${schema.sessions.projectId} IN (SELECT id FROM projects WHERE logical_id IN (${sql.join(projectIds.map((id) => sql`${id}`), sql`, `)}))`,
        )!,
      );
    }
    for (const term of projectTerms) {
      const pattern = `%${escapeLikePattern(term.toLowerCase())}%`;
      conditions.push(
        sql`(lower(COALESCE(${schema.projects.name}, '')) LIKE ${pattern} ESCAPE '\\' OR lower(COALESCE(${schema.projects.worktree}, '')) LIKE ${pattern} ESCAPE '\\' OR lower(COALESCE(${schema.projects.logicalId}, '')) LIKE ${pattern} ESCAPE '\\')`,
      );
    }
    for (const term of chatTitleTerms) {
      const pattern = `%${escapeLikePattern(term.toLowerCase())}%`;
      conditions.push(
        sql`lower(COALESCE(${schema.sessions.title}, '')) LIKE ${pattern} ESCAPE '\\'`,
      );
    }
    if (importIds.size) {
      const list = Array.from(importIds);
      conditions.push(
        or(
          ...list.map((value) => {
            const pattern = `%${escapeLikePattern(value.toLowerCase())}%`;
            return sql`lower(COALESCE(${schema.sessions.importId}, '')) LIKE ${pattern} ESCAPE '\\'`;
          }),
        )!,
      );
    }
    if (lists.size) {
      const wanted = Array.from(lists).map((value) => value.trim()).filter(Boolean);
      const listRows = this.db
        .select({ id: schema.savedLists.id, name: schema.savedLists.name })
        .from(schema.savedLists)
        .all();
      const wantedLower = new Set(wanted.map((value) => value.toLowerCase()));
      const targetListIds = Array.from(
        new Set(
          listRows
            .filter((row) => wanted.includes(row.id) || wantedLower.has(row.name.toLowerCase()))
            .map((row) => row.id),
        ),
      );
      if (!targetListIds.length) {
        conditions.push(sql`1 = 0`);
      } else {
        const itemRows = this.db
          .select({ chatId: schema.savedListItems.chatId })
          .from(schema.savedListItems)
          .where(inArray(schema.savedListItems.listId, targetListIds))
          .all();
        const candidates = new Set<string>();
        for (const row of itemRows) {
          const raw = row.chatId?.trim();
          if (!raw) continue;
          candidates.add(raw);
          const sep = raw.indexOf("::");
          if (sep >= 0) {
            const decoded = raw.slice(sep + 2).trim();
            if (decoded) candidates.add(decoded);
          }
        }
        if (!candidates.size) {
          conditions.push(sql`1 = 0`);
        } else {
          const values = Array.from(candidates);
          const valueList = sql.join(values.map((value) => sql`${value}`), sql`, `);
          const logicalExpr = sql`COALESCE(${schema.sessions.logicalId}, ${schema.sessions.vendor} || ':' || ${schema.sessions.id})`;
          conditions.push(
            sql`(${schema.sessions.id} IN (${valueList}) OR ${logicalExpr} IN (${valueList}) OR COALESCE(${schema.sessions.originVendorSessionId}, '') IN (${valueList}))`,
          );
        }
      }
    }
    if (archivedOnly) {
      const logicalExpr = sql`COALESCE(${schema.sessions.logicalId}, ${schema.sessions.vendor} || ':' || ${schema.sessions.id})`;
      conditions.push(
        sql`(EXISTS (SELECT 1 FROM session_metadata sma WHERE sma.logical_session_id = ${logicalExpr} AND sma.hidden = 1) OR ${schema.sessions.hiddenAt} IS NOT NULL)`,
      );
    }
    if (providers.size) {
      const list = Array.from(providers);
      conditions.push(
        or(
          ...list.map((value) => {
            const pattern = `%${escapeLikePattern(value.toLowerCase())}%`;
            return sql`(lower(COALESCE(${schema.messages.providerId}, '')) LIKE ${pattern} ESCAPE '\\' OR lower(COALESCE(${schema.sessions.vendor}, '')) LIKE ${pattern} ESCAPE '\\')`;
          }),
        )!,
      );
    }
    if (vendors.size) {
      const list = Array.from(vendors);
      conditions.push(
        or(
          ...list.map((value) => {
            const pattern = `%${escapeLikePattern(value.toLowerCase())}%`;
            return sql`lower(COALESCE(${schema.sessions.vendor}, '')) LIKE ${pattern} ESCAPE '\\'`;
          }),
        )!,
      );
    }
    if (tags.size) {
      const list = Array.from(tags);
      const tagList = sql.join(list.map((name) => sql`${name}`), sql`, `);
      if (req.tagMatchMode === "all" && list.length > 1) {
        conditions.push(
          sql`COALESCE(${schema.sessions.logicalId}, ${schema.sessions.vendor} || ':' || ${schema.sessions.id}) IN (SELECT st.logical_session_id FROM session_tags st INNER JOIN tags t ON t.id = st.tag_id WHERE t.name IN (${tagList}) GROUP BY st.logical_session_id HAVING COUNT(DISTINCT t.name) = ${list.length})`,
        );
      } else {
        conditions.push(
          sql`COALESCE(${schema.sessions.logicalId}, ${schema.sessions.vendor} || ':' || ${schema.sessions.id}) IN (SELECT st.logical_session_id FROM session_tags st INNER JOIN tags t ON t.id = st.tag_id WHERE t.name IN (${tagList}))`,
        );
      }
    }
    if (excludeTags.size) {
      const list = Array.from(excludeTags);
      conditions.push(
        sql`COALESCE(${schema.sessions.logicalId}, ${schema.sessions.vendor} || ':' || ${schema.sessions.id}) NOT IN (SELECT st.logical_session_id FROM session_tags st INNER JOIN tags t ON t.id = st.tag_id WHERE t.name IN (${sql.join(list.map((name) => sql`${name}`), sql`, `)}))`,
      );
    }
    if (scopes.size) {
      const scopeConditions: SQL[] = [];
      for (const scope of scopes) {
        if (scope === "user") {
          scopeConditions.push(eq(schema.messages.role, "user"));
        } else if (scope === "assistant") {
          scopeConditions.push(
            and(
              eq(schema.messages.role, "assistant"),
              sql`${schema.parts.type} NOT IN ('reasoning','thinking','tool','tool_result','tool-result','tool-output')`,
            )!,
          );
        } else if (scope === "tools") {
          scopeConditions.push(
            or(
              sql`${schema.parts.type} IN ('tool','tool_result','tool-result','tool-output')`,
              inArray(schema.messages.role, ["tool", "toolResult", "tool_result"]),
            )!,
          );
        } else if (scope === "thinking") {
          scopeConditions.push(sql`${schema.parts.type} IN ('reasoning','thinking')`);
        }
      }
      if (scopeConditions.length === 1) conditions.push(scopeConditions[0]);
      else if (scopeConditions.length > 1) conditions.push(or(...scopeConditions)!);
    }
    const fullHaystack = sql`COALESCE(${schema.parts.textContent}, '') || ' ' || COALESCE(${schema.parts.toolName}, '') || ' ' || COALESCE(${schema.sessions.title}, '') || ' ' || COALESCE(${schema.sessions.summary}, '') || ' ' || COALESCE(${schema.messages.agent}, '') || ' ' || COALESCE(${schema.messages.modelId}, '') || ' ' || COALESCE(${schema.messages.providerId}, '') || ' ' || COALESCE(${schema.messages.role}, '') || ' ' || COALESCE(${schema.messages.kind}, '')`;
    const titleHaystack = sql`COALESCE(${schema.sessions.title}, '') || ' ' || COALESCE(${schema.sessions.summary}, '')`;
    const haystack = titleOnly ? titleHaystack : fullHaystack;
    for (const term of terms) {
      const pattern = `%${escapeLikePattern(term.toLowerCase())}%`;
      if (titleOnly) {
        conditions.push(sql`${titleHaystack} LIKE ${pattern} ESCAPE '\\'`);
        continue;
      }
      const ftsQuery = escapeFtsPrefixQuery(term);
      const partRowid = sql.raw("parts.rowid");
      const termClauses: SQL[] = [
        ftsQuery
          ? sql`${partRowid} IN (SELECT rowid FROM messages_fts WHERE messages_fts MATCH ${ftsQuery})`
          : sql`lower(COALESCE(${schema.parts.textContent}, '')) LIKE ${pattern} ESCAPE '\\'`,
        sql`${partRowid} IN (SELECT part_rowid FROM part_tool_names WHERE lower(tool_name) LIKE ${pattern} ESCAPE '\\')`,
        sql`${schema.parts.sessionId} IN (SELECT id FROM sessions WHERE lower(COALESCE(title, '') || ' ' || COALESCE(summary, '')) LIKE ${pattern} ESCAPE '\\')`,
        sql`${schema.parts.messageId} IN (SELECT id FROM messages WHERE lower(COALESCE(agent, '') || ' ' || COALESCE(model_id, '') || ' ' || COALESCE(provider_id, '') || ' ' || COALESCE(role, '') || ' ' || COALESCE(kind, '')) LIKE ${pattern} ESCAPE '\\')`,
      ];
      conditions.push(or(...termClauses)!);
    }
    if (ascii) {
      conditions.push(
        sql`length(CAST(${haystack} AS BLOB)) = length(${haystack})`,
      );
    }
    const beforeTs = parseBoundaryTimestamp(before, "end");
    if (beforeTs !== null) {
      conditions.push(
        sql`COALESCE(${schema.messages.createdAt}, ${schema.sessions.updatedAt}, ${schema.sessions.createdAt}, 0) <= ${beforeTs}`,
      );
    }
    const afterTs = parseBoundaryTimestamp(after, "start");
    if (afterTs !== null) {
      conditions.push(
        sql`COALESCE(${schema.messages.createdAt}, ${schema.sessions.updatedAt}, ${schema.sessions.createdAt}, 0) >= ${afterTs}`,
      );
    }
    if (pinned) conditions.push(eq(schema.sessions.pinned, 1));
    if (hasAssets) {
      conditions.push(
        sql`EXISTS (SELECT 1 FROM parts p2 WHERE p2.session_id = ${schema.sessions.id} AND p2.asset_sha256 IS NOT NULL)`,
      );
    }
    if (hasSubagent) {
      conditions.push(
        sql`${schema.sessions.id} IN (SELECT parent_id FROM sessions WHERE parent_id IS NOT NULL)`,
      );
    }
    for (const kind of requiredHas) {
      if (kind === "thinking") {
        conditions.push(
          sql`EXISTS (SELECT 1 FROM parts p3 WHERE p3.session_id = ${schema.sessions.id} AND p3.type IN ('reasoning','thinking'))`,
        );
      } else if (kind === "tools") {
        conditions.push(
          sql`EXISTS (SELECT 1 FROM parts p4 INNER JOIN messages m4 ON m4.id = p4.message_id WHERE p4.session_id = ${schema.sessions.id} AND (p4.type IN ('tool','tool_result','tool-result','tool-output') OR m4.role IN ('tool','toolResult','tool_result')))`,
        );
      }
    }

    const page = Math.max(1, Math.floor(Number(req.page ?? 1)) || 1);
    const limit = Math.min(200, Math.max(1, Math.floor(Number(req.limit ?? 25)) || 25));
    const offset = (page - 1) * limit;
    const whereCond = conditions.length === 1 ? conditions[0] : and(...conditions)!;

    const totalRow = this.db
      .select({ count: sql<number>`count(*)` })
      .from(schema.parts)
      .innerJoin(schema.messages, eq(schema.parts.messageId, schema.messages.id))
      .innerJoin(schema.sessions, eq(schema.parts.sessionId, schema.sessions.id))
      .leftJoin(schema.projects, eq(schema.sessions.projectId, schema.projects.id))
      .where(whereCond)
      .get();
    const total = Number(totalRow?.count ?? 0);
    if (total === 0) {
      return { hits: [], total: 0, page, limit, hasMore: false };
    }
    const rows = this.db
      .select({
        sessionId: schema.sessions.id,
        logicalId: schema.sessions.logicalId,
        title: schema.sessions.title,
        vendor: schema.sessions.vendor,
        projectId: schema.sessions.projectId,
        projectName: schema.projects.name,
        sessionUpdatedAt: schema.sessions.updatedAt,
        messageId: schema.messages.id,
        role: schema.messages.role,
        providerId: schema.messages.providerId,
        messageCreatedAt: schema.messages.createdAt,
        partId: schema.parts.id,
        partType: schema.parts.type,
        textContent: schema.parts.textContent,
        toolName: schema.parts.toolName,
      })
      .from(schema.parts)
      .innerJoin(schema.messages, eq(schema.parts.messageId, schema.messages.id))
      .innerJoin(schema.sessions, eq(schema.parts.sessionId, schema.sessions.id))
      .leftJoin(schema.projects, eq(schema.sessions.projectId, schema.projects.id))
      .where(whereCond)
      .orderBy(
        sql`COALESCE(${schema.messages.createdAt}, ${schema.sessions.updatedAt}, ${schema.sessions.createdAt}, 0) DESC`,
        asc(schema.messages.ordinal),
        asc(schema.parts.ordinal),
        asc(schema.parts.id),
      )
      .limit(limit)
      .offset(offset)
      .all();

    const messageIds = Array.from(new Set(rows.map((row) => row.messageId)));
    const partTypesByMessage = new Map<string, string[]>();
    if (messageIds.length) {
      const typeRows = this.db
        .selectDistinct({ messageId: schema.parts.messageId, type: schema.parts.type })
        .from(schema.parts)
        .where(inArray(schema.parts.messageId, messageIds))
        .all();
      for (const typeRow of typeRows) {
        const list = partTypesByMessage.get(typeRow.messageId) ?? [];
        list.push(typeRow.type);
        partTypesByMessage.set(typeRow.messageId, list);
      }
    }
    const hits: LibrarySearchHit[] = rows.map((row) => {
      const rawText = (row.textContent ?? "").trim() || row.toolName || row.title || "";
      const snippet = buildSearchSnippet(rawText, terms);
      return {
        sessionId: row.sessionId,
        ...(row.logicalId ? { logicalId: row.logicalId } : {}),
        chatMessageId: row.messageId,
        messageId: row.messageId,
        partId: row.partId,
        role: row.role,
        kind: row.partType,
        snippet: snippet.html,
        matchRanges: snippet.ranges,
        snippetData: snippet,
        timestamp: row.messageCreatedAt ?? row.sessionUpdatedAt ?? null,
        projectId: row.projectId,
        projectName: row.projectName,
        title: row.title,
        provider: row.providerId ?? row.vendor ?? null,
        providerId: row.providerId,
        vendor: row.vendor,
        partTypes: partTypesByMessage.get(row.messageId) ?? [row.partType],
      };
    });
    return { hits, total, page, limit, hasMore: offset + hits.length < total };
  }


  close(): void {
    this.sqlite.close();
  }
}
