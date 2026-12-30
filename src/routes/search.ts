import {
  chatsSearchSchema,
  settingsSearchSchema,
  validateWithSchema,
  type ChatsSearch,
  type SettingsSearch,
} from '../../shared/validation';

export type { ChatsSearch, SettingsSearch };

export function validateChatsSearch(search: Record<string, unknown>): ChatsSearch {
  const parsed = validateWithSchema(chatsSearchSchema, search);
  if (!parsed.ok || !parsed.value.message) return {};
  return { message: parsed.value.message };
}

export function validateSettingsSearch(search: Record<string, unknown>): SettingsSearch {
  const parsed = validateWithSchema(settingsSearchSchema, search);
  if (!parsed.ok || !parsed.value.tab) return {};
  return { tab: parsed.value.tab };
}
