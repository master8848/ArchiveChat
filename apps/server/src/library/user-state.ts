import type { LibraryStore } from "../core/ports";
import type {
  JsonObject,
  UserStateArchiveMark,
  UserStateDocument,
  UserStateSavedList,
  UserStateSession,
  UserStateSmartList,
} from "../core/types";

export const USER_STATE_ENTRY_PATH = "user-state.json";
export const MAX_USER_STATE_BYTES = 10 * 1024 * 1024;
export const USER_STATE_VERSION = 1;

function parsePrefs(raw: string | null): JsonObject | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as JsonObject;
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Capture user-organization state from a library store. Returns null when the
 * store does not expose the required library getters (e.g. a vendor store).
 */
export async function captureUserState(store: unknown): Promise<UserStateDocument | null> {
  if (!store || typeof store !== "object") return null;
  const library = store as Partial<LibraryStore>;
  if (
    typeof library.listTags !== "function" ||
    typeof library.listSessionMetadata !== "function" ||
    typeof library.listSavedLists !== "function" ||
    typeof library.listSmartLists !== "function" ||
    typeof library.listArchiveMarks !== "function" ||
    typeof library.getSetting !== "function"
  ) {
    return null;
  }

  const [tags, metadata, savedLists, smartLists, archiveMarks, prefsRaw] = await Promise.all([
    library.listTags(),
    library.listSessionMetadata(),
    library.listSavedLists(),
    library.listSmartLists(),
    library.listArchiveMarks(),
    library.getSetting("ui.preferences"),
  ]);

  const sessions: UserStateSession[] = metadata
    .slice()
    .sort((a, b) => a.logicalSessionId.localeCompare(b.logicalSessionId))
    .map((meta) => ({
      logicalSessionId: meta.logicalSessionId,
      tags: [...meta.tags].sort(),
      starred: meta.starred,
      pinned: meta.pinned,
      hidden: meta.hidden || Boolean(meta.archived),
      archived: meta.hidden || Boolean(meta.archived),
      trashed: meta.trashed,
      lifecycle: meta.lifecycle,
      note: meta.note,
      provenance: meta.provenance ?? {},
      createdAt: meta.createdAt,
      updatedAt: meta.updatedAt,
    }));

  const saved: UserStateSavedList[] = savedLists.map((list) => ({
    id: list.id,
    name: list.name,
    pinned: list.pinned,
    parentId: list.parentId ?? null,
    createdAt: list.createdAt,
    updatedAt: list.updatedAt,
    items: list.items.map((item) => ({
      id: item.id,
      kind: item.kind,
      chatId: item.chatId,
      messageId: item.messageId,
      label: item.label,
      addedAt: item.addedAt,
    })),
  }));

  const smart: UserStateSmartList[] = smartLists.map((list) => ({
    id: list.id,
    name: list.name,
    pinned: list.pinned,
    tokens: list.tokens,
    tokensJson: JSON.stringify(list.tokens ?? []),
    freeText: list.freeText,
    includeCold: list.includeCold,
    tagMatchMode: list.tagMatchMode,
    createdAt: list.createdAt,
    updatedAt: list.updatedAt,
  }));

  const marks: UserStateArchiveMark[] = archiveMarks.map((mark) => ({
    kind: mark.kind,
    ref: mark.ref,
    archivedAt: mark.archivedAt,
  }));

  return {
    version: USER_STATE_VERSION,
    exportedAt: new Date().toISOString(),
    tags: tags.map((tag) => ({
      id: tag.id,
      name: tag.name,
      color: tag.color,
      createdAt: tag.createdAt,
    })),
    sessions,
    savedLists: saved,
    smartLists: smart,
    archiveMarks: marks,
    preferences: parsePrefs(prefsRaw),
  };
}
