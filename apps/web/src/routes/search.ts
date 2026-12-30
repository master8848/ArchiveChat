import {
  chatsSearchSchema,
  importSearchSchema,
  settingsSearchSchema,
  validateWithSchema,
  type ChatsSearch,
  type ImportSearch,
  type SettingsSearch,
} from '@archive-chat/shared/validation';

export type { ChatsSearch, ImportSearch, SettingsSearch };

export function validateChatsSearch(search: Record<string, unknown>): ChatsSearch {
  const parsed = validateWithSchema(chatsSearchSchema, search);
  if (!parsed.ok) return {};
  const result: ChatsSearch = {};
  if (parsed.value.message) result.message = parsed.value.message;
  if (parsed.value.tab) result.tab = parsed.value.tab;
  return result;
}

export function validateSettingsSearch(search: Record<string, unknown>): SettingsSearch {
  const parsed = validateWithSchema(settingsSearchSchema, search);
  if (!parsed.ok || !parsed.value.tab) return {};
  return { tab: parsed.value.tab };
}

export function validateImportSearch(search: Record<string, unknown>): ImportSearch {
  const parsed = validateWithSchema(importSearchSchema, search);
  if (!parsed.ok || !parsed.value.tab) return {};
  return { tab: parsed.value.tab };
}
