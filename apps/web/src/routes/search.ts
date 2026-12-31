import {
  chatsSearchSchema,
  importSearchSchema,
  settingsSearchSchema,
  validateWithSchema,
  workspaceChatSearchSchema,
  workspaceSearchSchema,
  type ChatsSearch,
  type ImportSearch,
  type SettingsSearch,
  type WorkspaceChatSearch,
  type WorkspaceSearch,
} from '@archive-chat/shared/validation';

export type {
  ChatsSearch,
  ImportSearch,
  SettingsSearch,
  WorkspaceChatSearch,
  WorkspaceSearch,
};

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
  if (!parsed.ok) return {};
  const result: SettingsSearch = {};
  if (parsed.value.tab) result.tab = parsed.value.tab;
  if (parsed.value.sidebarTab) result.sidebarTab = parsed.value.sidebarTab;
  return result;
}

export function validateImportSearch(search: Record<string, unknown>): ImportSearch {
  const parsed = validateWithSchema(importSearchSchema, search);
  if (!parsed.ok || !parsed.value.tab) return {};
  return { tab: parsed.value.tab };
}

export function validateWorkspaceSearch(
  search: Record<string, unknown>,
): WorkspaceSearch {
  const parsed = validateWithSchema(workspaceSearchSchema, search);
  if (!parsed.ok) return {};
  const result: WorkspaceSearch = {};
  if (parsed.value.tab) result.tab = parsed.value.tab;
  if (parsed.value.q) result.q = parsed.value.q;
  if (parsed.value.filters) result.filters = parsed.value.filters;
  if (parsed.value.match && parsed.value.match !== 'all') {
    result.match = parsed.value.match;
  }
  if (parsed.value.scope && parsed.value.scope !== 'all') {
    result.scope = parsed.value.scope;
  }
  if (parsed.value.role && parsed.value.role !== 'all') {
    result.role = parsed.value.role;
  }
  return result;
}

export function validateWorkspaceChatSearch(
  search: Record<string, unknown>,
): WorkspaceChatSearch {
  const parsed = validateWithSchema(workspaceChatSearchSchema, search);
  if (!parsed.ok || !parsed.value.message) return {};
  return { message: parsed.value.message };
}
