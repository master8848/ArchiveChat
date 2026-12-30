import type { SettingsTabId } from '../types/vault';

export interface ChatsSearch {
  message?: string;
}

export function validateChatsSearch(search: Record<string, unknown>): ChatsSearch {
  const message =
    typeof search.message === 'string' && search.message ? search.message : undefined;
  return message ? { message } : {};
}

export interface SettingsSearch {
  tab?: SettingsTabId;
}

const SETTINGS_TABS: SettingsTabId[] = ['general', 'storage', 'export'];

export function validateSettingsSearch(search: Record<string, unknown>): SettingsSearch {
  const tab =
    typeof search.tab === 'string' && (SETTINGS_TABS as string[]).includes(search.tab)
      ? (search.tab as SettingsTabId)
      : undefined;
  return tab ? { tab } : {};
}
