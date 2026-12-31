/**
 * archive.ts
 *
 * Shared constants and helpers for the archive model. Archived chats, message
 * references and archive marks (providers, folders, projects) all live in one
 * hidden, system-owned saved list. The list uses a hardcoded id so every list
 * API (items, backup, restore, search filters) can address it without a
 * separate archive table.
 */

export const ARCHIVE_LIST_ID = "__archive__";
export const ARCHIVE_LIST_NAME = "Archived";

export type SavedListItemKind =
  | "chat"
  | "message"
  | "provider"
  | "folder"
  | "project";

export type ArchiveMarkKind = "provider" | "folder" | "project";

export const SAVED_LIST_ITEM_KINDS: readonly SavedListItemKind[] = [
  "chat",
  "message",
  "provider",
  "folder",
  "project",
];

export const ARCHIVE_MARK_KINDS: readonly ArchiveMarkKind[] = [
  "provider",
  "folder",
  "project",
];

export function isArchiveListId(id: string | null | undefined): boolean {
  return id === ARCHIVE_LIST_ID;
}

export function isArchiveMarkKind(value: unknown): value is ArchiveMarkKind {
  return (
    value === "provider" || value === "folder" || value === "project"
  );
}

export function isSavedListItemKind(value: unknown): value is SavedListItemKind {
  return (
    value === "chat" ||
    value === "message" ||
    value === "provider" ||
    value === "folder" ||
    value === "project"
  );
}

export function normalizeSavedListItemKind(
  value: unknown,
  fallback: SavedListItemKind = "chat",
): SavedListItemKind {
  return isSavedListItemKind(value) ? value : fallback;
}
