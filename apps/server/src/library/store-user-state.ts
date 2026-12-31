/**
 * store-user-state.ts
 *
 * Adds `restoreUserState` to the library store chain: idempotent,
 * non-destructive merge of user organization state carried by library
 * archives (`user-state.json`): tags, per-session flags/tags/notes,
 * archive marks, saved lists with items, smart lists and UI preferences.
 */
import { and, eq } from "drizzle-orm";
import { normalizeSavedListItemKind } from "@archive-chat/shared/archive";

import type {
  JsonObject,
  UserStateRestoreOptions,
  UserStateRestoreResult,
} from "../core/types";
import type { ArchiveMarkKind, SessionLifecycle } from "../core/types";
import { newId, parseJSON } from "../core/util";
import * as schema from "./schema";
import { LibraryStoreMaintenance } from "./store-maintenance";

function asObject(value: unknown): JsonObject | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as JsonObject;
}

function asString(value: unknown): string | null {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed ? trimmed : null;
  }
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return null;
}

function asTimestamp(value: unknown, fallback: string): string {
  if (typeof value === "string" && value.trim()) return value;
  if (typeof value === "number" && Number.isFinite(value)) {
    const date = new Date(value);
    if (!Number.isNaN(date.getTime())) return date.toISOString();
  }
  return fallback;
}

function bool(value: unknown): boolean {
  return value === true || value === 1 || value === "1" || value === "true";
}

export class LibraryStoreUserState extends LibraryStoreMaintenance {
  private resolveStateSessionLogicalId(input: string): string | null {
    const key = input.trim();
    if (!key) return null;
    const byLogical = this.db
      .select()
      .from(schema.sessions)
      .where(eq(schema.sessions.logicalId, key))
      .limit(1)
      .get();
    if (byLogical) return byLogical.logicalId ?? `${byLogical.vendor}:${byLogical.id}`;

    const byId = this.db
      .select()
      .from(schema.sessions)
      .where(eq(schema.sessions.id, key))
      .limit(1)
      .get();
    if (byId) return byId.logicalId ?? `${byId.vendor}:${byId.id}`;

    const colon = key.indexOf(":");
    if (colon > 0) {
      const vendor = key.slice(0, colon);
      const raw = key.slice(colon + 1);
      if (raw) {
        const byVendor = this.db
          .select()
          .from(schema.sessions)
          .where(
            and(
              eq(schema.sessions.originVendorSessionId, raw),
              eq(schema.sessions.vendor, vendor),
            ),
          )
          .limit(1)
          .get();
        if (byVendor) return byVendor.logicalId ?? `${byVendor.vendor}:${byVendor.id}`;
        const byOrigin = this.db
          .select()
          .from(schema.sessions)
          .where(eq(schema.sessions.originVendorSessionId, raw))
          .limit(1)
          .get();
        if (byOrigin) return byOrigin.logicalId ?? `${byOrigin.vendor}:${byOrigin.id}`;
      }
    } else {
      const byOrigin = this.db
        .select()
        .from(schema.sessions)
        .where(eq(schema.sessions.originVendorSessionId, key))
        .limit(1)
        .get();
      if (byOrigin) return byOrigin.logicalId ?? `${byOrigin.vendor}:${byOrigin.id}`;
    }
    return null;
  }

  async restoreUserState(
    state: unknown,
    _options: UserStateRestoreOptions = {},
  ): Promise<UserStateRestoreResult> {
    const result: UserStateRestoreResult = {
      tags: 0,
      sessionTags: 0,
      sessions: 0,
      archiveMarks: 0,
      savedLists: 0,
      savedListItems: 0,
      smartLists: 0,
      preferences: false,
      skippedSessions: [],
      warnings: [],
    };
    const doc = asObject(state);
    if (!doc) {
      result.warnings.push("user-state.json is not a JSON object");
      return result;
    }
    const now = new Date().toISOString();

    this.sqlite.transaction(() => {
      // ------------------------------------------------------------------
      // Tags
      // ------------------------------------------------------------------
      const tagRows = this.db.select().from(schema.tags).all();
      const tagById = new Map(tagRows.map((row) => [row.id, row]));
      const tagByName = new Map(tagRows.map((row) => [row.name, row]));

      const ensureTag = (name: string, color?: string | null): string => {
        const existing = tagByName.get(name);
        if (existing) {
          if (color && !existing.color) {
            this.db
              .update(schema.tags)
              .set({ color })
              .where(eq(schema.tags.id, existing.id))
              .run();
            existing.color = color;
            result.tags += 1;
          }
          return existing.id;
        }
        const id = newId("tag");
        const row = {
          id,
          name,
          color: color ?? null,
          createdAt: now,
        };
        this.db.insert(schema.tags).values(row).run();
        tagById.set(id, row as typeof tagRows[number]);
        tagByName.set(name, row as typeof tagRows[number]);
        result.tags += 1;
        return id;
      };

      const rawTags = Array.isArray(doc.tags) ? doc.tags : [];
      for (const raw of rawTags) {
        const tag = asObject(raw);
        if (!tag) continue;
        const name = asString(tag.name);
        if (!name) continue;
        const color = typeof tag.color === "string" ? tag.color : null;
        const createdAt = asTimestamp(tag.createdAt, now);
        const existingByName = tagByName.get(name);
        if (existingByName) {
          if (color && !existingByName.color) {
            this.db
              .update(schema.tags)
              .set({ color })
              .where(eq(schema.tags.id, existingByName.id))
              .run();
            existingByName.color = color;
            result.tags += 1;
          }
          continue;
        }
        const importedId = asString(tag.id);
        const id = importedId && !tagById.has(importedId) ? importedId : newId("tag");
        const row = { id, name, color, createdAt };
        this.db.insert(schema.tags).values(row).run();
        tagById.set(id, row as typeof tagRows[number]);
        tagByName.set(name, row as typeof tagRows[number]);
        result.tags += 1;
      }

      // ------------------------------------------------------------------
      // Sessions: tags + metadata
      // ------------------------------------------------------------------
      const rawSessions = Array.isArray(doc.sessions) ? doc.sessions : [];
      for (const raw of rawSessions) {
        const entry = asObject(raw);
        if (!entry) continue;
        const logicalInput =
          asString(entry.logicalSessionId) ?? asString(entry.logicalId) ?? asString(entry.id);
        if (!logicalInput) continue;
        const logicalSessionId = this.resolveStateSessionLogicalId(logicalInput);
        if (!logicalSessionId) {
          result.skippedSessions.push(logicalInput);
          continue;
        }

        const importedTags = Array.isArray(entry.tags)
          ? entry.tags
              .map((tag) => asString(tag))
              .filter((tag): tag is string => Boolean(tag))
          : [];
        for (const name of Array.from(new Set(importedTags))) {
          const tagId = ensureTag(name);
          const before = this.sqlite
            .query(
              "SELECT 1 AS present FROM session_tags WHERE tag_id = ? AND logical_session_id = ?",
            )
            .get(tagId, logicalSessionId) as { present: number } | null;
          if (!before) {
            this.db
              .insert(schema.sessionTags)
              .values({ tagId, logicalSessionId, createdAt: now })
              .onConflictDoNothing()
              .run();
            result.sessionTags += 1;
          }
        }

        const existingRow = this.db
          .select()
          .from(schema.sessionMetadata)
          .where(eq(schema.sessionMetadata.logicalSessionId, logicalSessionId))
          .get();
        if (existingRow?.lifecycle === "purged") {
          // Never undo or override a local purge with imported state.
          continue;
        }
        const localStorage = {
          starred: existingRow?.starred === 1,
          pinned: existingRow?.pinned === 1,
          hidden: existingRow?.hidden === 1,
          trashed: existingRow?.trashed === 1,
          lifecycle: (existingRow?.lifecycle ?? "imported") as SessionLifecycle,
          note: existingRow?.note ?? null,
          provenance: (parseJSON(existingRow?.provenanceJson ?? null) ?? {}) as JsonObject,
        };
        if (entry.lifecycle === "purged") {
          result.warnings.push(
            `Skipped purged lifecycle for session ${logicalInput}; local state preserved`,
          );
        }
        const importedHidden = bool(entry.hidden) || bool(entry.archived);
        const nextStarred = localStorage.starred || bool(entry.starred);
        const nextPinned = localStorage.pinned || bool(entry.pinned);
        const nextHidden = localStorage.hidden || importedHidden;
        const nextTrashed = localStorage.trashed || bool(entry.trashed);
        const importedNote = typeof entry.note === "string" ? entry.note : null;
        const nextNote =
          localStorage.note && localStorage.note.trim() ? localStorage.note : importedNote;
        const importedProvenance = asObject(entry.provenance) ?? {};
        const nextProvenance =
          Object.keys(importedProvenance).length > 0
            ? { ...localStorage.provenance, ...importedProvenance }
            : localStorage.provenance;
        let nextLifecycle: SessionLifecycle = localStorage.lifecycle;
        if (nextTrashed) nextLifecycle = "trashed";
        else if (localStorage.lifecycle === "trashed" && !nextTrashed) {
          // Local was trashed and import does not untrash.
          nextLifecycle = "trashed";
        } else if (localStorage.lifecycle !== "purged") {
          nextLifecycle = entry.lifecycle === "trashed" ? "trashed" : "imported";
        }
        const effectiveTrashed = nextLifecycle === "trashed" ? 1 : nextTrashed ? 1 : 0;
        const nextProvenanceJson = JSON.stringify(nextProvenance);
        const changed =
          !existingRow ||
          existingRow.starred !== (nextStarred ? 1 : 0) ||
          existingRow.pinned !== (nextPinned ? 1 : 0) ||
          existingRow.hidden !== (nextHidden ? 1 : 0) ||
          existingRow.trashed !== effectiveTrashed ||
          existingRow.lifecycle !== nextLifecycle ||
          (existingRow.note ?? null) !== nextNote ||
          existingRow.provenanceJson !== nextProvenanceJson;
        if (!changed) continue;

        const row: typeof schema.sessionMetadata.$inferInsert = {
          logicalSessionId,
          starred: nextStarred ? 1 : 0,
          pinned: nextPinned ? 1 : 0,
          hidden: nextHidden ? 1 : 0,
          trashed: effectiveTrashed,
          lifecycle: nextLifecycle,
          note: nextNote,
          provenanceJson: nextProvenanceJson,
          createdAt: existingRow?.createdAt ?? asTimestamp(entry.createdAt, now),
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
        this.db
          .update(schema.sessions)
          .set({
            lifecycle: nextLifecycle,
            hiddenAt: nextHidden ? nowMs : null,
            trashedAt: effectiveTrashed ? nowMs : null,
            starred: nextStarred ? 1 : 0,
            pinned: nextPinned ? 1 : 0,
            provenanceJson: nextProvenanceJson,
          })
          .where(eq(schema.sessions.logicalId, logicalSessionId))
          .run();
        result.sessions += 1;
      }

      // ------------------------------------------------------------------
      // Archive marks
      // ------------------------------------------------------------------
      const rawMarks = Array.isArray(doc.archiveMarks) ? doc.archiveMarks : [];
      for (const raw of rawMarks) {
        const mark = asObject(raw);
        if (!mark) continue;
        const kind = asString(mark.kind)?.toLowerCase() as ArchiveMarkKind | undefined;
        if (kind !== "provider" && kind !== "folder" && kind !== "project") continue;
        const ref = asString(mark.ref);
        if (!ref) continue;
        const archivedAt = asTimestamp(mark.archivedAt, now);
        this.db
          .insert(schema.archiveMarks)
          .values({ kind, ref, createdAt: archivedAt })
          .onConflictDoUpdate({
            target: [schema.archiveMarks.kind, schema.archiveMarks.ref],
            set: { createdAt: archivedAt },
          })
          .run();
        result.archiveMarks += 1;
      }

      // ------------------------------------------------------------------
      // Saved lists (+ items) and smart lists
      // ------------------------------------------------------------------
      const existingLists = this.db.select().from(schema.savedLists).all();
      const listById = new Map(existingLists.map((row) => [row.id, row]));
      const listByName = new Map(existingLists.map((row) => [row.name, row]));
      const listIdMap = new Map<string, string>();
      const pendingParents: Array<{ targetId: string; parentRaw: string }> = [];
      const rawLists = Array.isArray(doc.savedLists) ? doc.savedLists : [];
      for (const raw of rawLists) {
        const entry = asObject(raw);
        if (!entry) continue;
        const name = asString(entry.name);
        if (!name) continue;
        const importedId = asString(entry.id) ?? newId("list");
        let targetId: string;
        const existingById = listById.get(importedId);
        if (existingById) {
          if (existingById.name === name) {
            targetId = existingById.id;
          } else {
            targetId = listByName.get(name)?.id ?? newId("list");
          }
        } else {
          targetId = listByName.get(name)?.id ?? importedId;
        }
        const pinned = bool(entry.pinned);
        const existing = listById.get(targetId);
        if (existing) {
          const nextPinned = existing.pinned === 1 || pinned ? 1 : 0;
          if (existing.pinned !== nextPinned || existing.name !== name) {
            this.db
              .update(schema.savedLists)
              .set({ name, pinned: nextPinned, updatedAt: now })
              .where(eq(schema.savedLists.id, targetId))
              .run();
            existing.name = name;
            existing.pinned = nextPinned;
          }
        } else {
          const row = {
            id: targetId,
            name,
            pinned: pinned ? 1 : 0,
            parentId: null,
            createdAt: asTimestamp(entry.createdAt, now),
            updatedAt: asTimestamp(entry.updatedAt, now),
          };
          this.db.insert(schema.savedLists).values(row).run();
          listById.set(targetId, row as typeof existingLists[number]);
          listByName.set(name, row as typeof existingLists[number]);
        }
        listIdMap.set(importedId, targetId);
        const parentRaw = asString(entry.parentId);
        if (parentRaw) pendingParents.push({ targetId, parentRaw });
        result.savedLists += 1;

        const existingItems = this.db
          .select()
          .from(schema.savedListItems)
          .where(eq(schema.savedListItems.listId, targetId))
          .all();
        const itemKeys = new Set(
          existingItems.map(
            (item) =>
              `${item.kind}|${item.chatId}|${item.messageId ?? ""}`,
          ),
        );
        const existingItemIds = new Set(
          this.db.select({ id: schema.savedListItems.id }).from(schema.savedListItems).all().map((row) => row.id),
        );
        const rawItems = Array.isArray(entry.items) ? entry.items : [];
        for (const rawItem of rawItems) {
          const item = asObject(rawItem);
          if (!item) continue;
          const chatId = asString(item.chatId);
          if (!chatId) continue;
          const kind = normalizeSavedListItemKind(item.kind);
          const messageId = asString(item.messageId);
          const key = `${kind}|${chatId}|${messageId ?? ""}`;
          if (itemKeys.has(key)) continue;
          const importedItemId = asString(item.id);
          const id =
            importedItemId && !existingItemIds.has(importedItemId)
              ? importedItemId
              : newId("item");
          const row = {
            id,
            listId: targetId,
            kind,
            chatId,
            messageId,
            label: asString(item.label) ?? chatId,
            addedAt: asTimestamp(item.addedAt, now),
          };
          this.db.insert(schema.savedListItems).values(row).run();
          itemKeys.add(key);
          existingItemIds.add(id);
          result.savedListItems += 1;
        }
      }
      for (const pending of pendingParents) {
        const mapped = listIdMap.get(pending.parentRaw) ?? pending.parentRaw;
        if (mapped === pending.targetId) continue;
        if (!listById.has(mapped)) continue;
        // Reject cycles before applying.
        let cursor: string | null = mapped;
        let cycle = false;
        const seen = new Set<string>();
        while (cursor) {
          if (cursor === pending.targetId) {
            cycle = true;
            break;
          }
          if (seen.has(cursor)) break;
          seen.add(cursor);
          cursor = listById.get(cursor)?.parentId ?? null;
        }
        if (cycle) continue;
        this.db
          .update(schema.savedLists)
          .set({ parentId: mapped })
          .where(eq(schema.savedLists.id, pending.targetId))
          .run();
      }

      const existingSmart = this.db.select().from(schema.smartLists).all();
      const smartById = new Map(existingSmart.map((row) => [row.id, row]));
      const smartByName = new Map(existingSmart.map((row) => [row.name, row]));
      const rawSmart = Array.isArray(doc.smartLists) ? doc.smartLists : [];
      for (const raw of rawSmart) {
        const entry = asObject(raw);
        if (!entry) continue;
        const name = asString(entry.name);
        if (!name) continue;
        let tokens: JsonObject[] = [];
        if (Array.isArray(entry.tokens)) {
          tokens = entry.tokens.filter(
            (token): token is JsonObject =>
              Boolean(token) && typeof token === "object" && !Array.isArray(token),
          );
        } else if (typeof entry.tokensJson === "string") {
          try {
            const parsed = JSON.parse(entry.tokensJson) as unknown;
            if (Array.isArray(parsed)) {
              tokens = parsed.filter(
                (token): token is JsonObject =>
                  Boolean(token) && typeof token === "object" && !Array.isArray(token),
              );
            }
          } catch {
            tokens = [];
          }
        }
        const importedId = asString(entry.id) ?? newId("smart");
        let targetId: string;
        const byId = smartById.get(importedId);
        if (byId) {
          if (byId.name === name) targetId = byId.id;
          else targetId = smartByName.get(name)?.id ?? newId("smart");
        } else {
          targetId = smartByName.get(name)?.id ?? importedId;
        }
        const values = {
          name,
          pinned: bool(entry.pinned) ? 1 : 0,
          tokensJson: JSON.stringify(tokens),
          freeText: typeof entry.freeText === "string" ? entry.freeText : "",
          includeCold: bool(entry.includeCold) ? 1 : 0,
          tagMatchMode: entry.tagMatchMode === "any" ? "any" : "all",
        };
        const existing = smartById.get(targetId);
        if (existing) {
          this.db
            .update(schema.smartLists)
            .set({ ...values, updatedAt: now })
            .where(eq(schema.smartLists.id, targetId))
            .run();
        } else {
          const row = {
            id: targetId,
            ...values,
            createdAt: asTimestamp(entry.createdAt, now),
            updatedAt: asTimestamp(entry.updatedAt, now),
          };
          this.db.insert(schema.smartLists).values(row).run();
          smartById.set(targetId, row as typeof existingSmart[number]);
          smartByName.set(name, row as typeof existingSmart[number]);
        }
        result.smartLists += 1;
      }

      // ------------------------------------------------------------------
      // UI preferences
      // ------------------------------------------------------------------
      let importedPrefs: JsonObject | null = null;
      if (typeof doc.preferences === "string") {
        try {
          const parsed = JSON.parse(doc.preferences) as unknown;
          importedPrefs = asObject(parsed);
        } catch {
          importedPrefs = null;
        }
      } else {
        importedPrefs = asObject(doc.preferences);
      }
      if (importedPrefs && Object.keys(importedPrefs).length > 0) {
        const existingRow = this.db
          .select()
          .from(schema.settings)
          .where(eq(schema.settings.key, "ui.preferences"))
          .get();
        let existingPrefs: JsonObject = {};
        if (existingRow) {
          try {
            const parsed = JSON.parse(existingRow.value) as unknown;
            existingPrefs = asObject(parsed) ?? {};
          } catch {
            existingPrefs = {};
          }
        }
        const merged = { ...existingPrefs, ...importedPrefs };
        this.db
          .insert(schema.settings)
          .values({
            key: "ui.preferences",
            value: JSON.stringify(merged),
            updatedAt: now,
          })
          .onConflictDoUpdate({
            target: schema.settings.key,
            set: { value: JSON.stringify(merged), updatedAt: now },
          })
          .run();
        result.preferences = true;
      }
    })();

    this.syncArchiveListFromLegacy(true);
    return result;
  }
}
