/**
 * Central keyboard shortcut catalog.
 *
 * Declarations are registered with TanStack Hotkeys' `defineAppHotkeys` so the
 * library validates every default binding and can resolve platform-aware
 * chords/sequences. Metadata (name, description, group) is reused by the
 * Settings > Keyboard shortcuts screen.
 */

import { defineAppHotkeys, type AppHotkey, type Hotkey } from '@tanstack/react-hotkeys';

export type ShortcutScope = 'global' | 'chat' | 'search';

export type ShortcutId = keyof typeof shortcutCatalog;

export const shortcutCatalog = defineAppHotkeys({
  'global.commandPalette': {
    hotkey: 'Mod+K',
    scope: 'global',
    meta: {
      name: 'Toggle command palette',
      description: 'Open or close the command palette from anywhere.',
      group: 'Global',
    },
  },
  'global.search': {
    hotkey: 'Mod+Shift+F',
    scope: 'global',
    meta: {
      name: 'Focus search',
      description: 'Jump to the search workspace and focus the query box.',
      group: 'Global',
    },
  },
  'sidebar.toggle': {
    hotkey: 'Mod+B',
    scope: 'global',
    meta: {
      name: 'Toggle sidebar',
      description: 'Collapse or expand the sidebar rail.',
      group: 'Global',
    },
  },
  'workspace.closeTab': {
    hotkey: 'Mod+W',
    scope: 'global',
    meta: {
      name: 'Close current tab',
      description: 'Close the active workspace tab.',
      group: 'Workspace tabs',
    },
  },
  'workspace.nextTab': {
    hotkey: 'Mod+Shift+ArrowRight',
    scope: 'global',
    meta: {
      name: 'Next tab',
      description: 'Activate the next workspace tab.',
      group: 'Workspace tabs',
    },
  },
  'workspace.previousTab': {
    hotkey: 'Mod+Shift+ArrowLeft',
    scope: 'global',
    meta: {
      name: 'Previous tab',
      description: 'Activate the previous workspace tab.',
      group: 'Workspace tabs',
    },
  },
  'workspace.tab1': {
    hotkey: 'Mod+1',
    scope: 'global',
    meta: { name: 'Activate tab 1', group: 'Workspace tabs' },
  },
  'workspace.tab2': {
    hotkey: 'Mod+2',
    scope: 'global',
    meta: { name: 'Activate tab 2', group: 'Workspace tabs' },
  },
  'workspace.tab3': {
    hotkey: 'Mod+3',
    scope: 'global',
    meta: { name: 'Activate tab 3', group: 'Workspace tabs' },
  },
  'workspace.tab4': {
    hotkey: 'Mod+4',
    scope: 'global',
    meta: { name: 'Activate tab 4', group: 'Workspace tabs' },
  },
  'workspace.tab5': {
    hotkey: 'Mod+5',
    scope: 'global',
    meta: { name: 'Activate tab 5', group: 'Workspace tabs' },
  },
  'workspace.tab6': {
    hotkey: 'Mod+6',
    scope: 'global',
    meta: { name: 'Activate tab 6', group: 'Workspace tabs' },
  },
  'workspace.tab7': {
    hotkey: 'Mod+7',
    scope: 'global',
    meta: { name: 'Activate tab 7', group: 'Workspace tabs' },
  },
  'workspace.tab8': {
    hotkey: 'Mod+8',
    scope: 'global',
    meta: { name: 'Activate tab 8', group: 'Workspace tabs' },
  },
  'workspace.tab9': {
    hotkey: 'Mod+9',
    scope: 'global',
    meta: { name: 'Activate tab 9', group: 'Workspace tabs' },
  },
  'workspace.lastTab': {
    hotkey: 'Mod+0',
    scope: 'global',
    meta: { name: 'Activate last tab', group: 'Workspace tabs' },
  },
  'chat.toggleFind': {
    hotkey: 'Mod+F',
    scope: 'chat',
    meta: {
      name: 'Toggle find in chat',
      description: 'Show or hide the in-chat find bar.',
      group: 'Chat reader',
    },
  },
  'chat.find': {
    hotkey: '/',
    scope: 'chat',
    meta: {
      name: 'Open find in chat',
      description: 'Open the in-chat find bar.',
      group: 'Chat reader',
    },
  },
  'chat.toggleThinking': {
    hotkey: 'H',
    scope: 'chat',
    meta: {
      name: 'Toggle thinking blocks',
      description: 'Show or hide thinking parts in the current chat.',
      group: 'Chat reader',
    },
  },
  'chat.toggleTools': {
    hotkey: 'T',
    scope: 'chat',
    meta: {
      name: 'Toggle tool blocks',
      description: 'Show or hide tool calls and outputs in the current chat.',
      group: 'Chat reader',
    },
  },
  'chat.toggleInspector': {
    hotkey: 'I',
    scope: 'chat',
    meta: {
      name: 'Toggle inspector',
      description: 'Show or hide the chat inspector panel.',
      group: 'Chat reader',
    },
  },
  'chat.pruneThinking': {
    hotkey: 'Shift+H',
    scope: 'chat',
    meta: {
      name: 'Delete thinking in chat',
      description: 'Prune thinking parts for the current chat.',
      group: 'Chat reader',
    },
  },
  'chat.pruneTools': {
    hotkey: 'Shift+T',
    scope: 'chat',
    meta: {
      name: 'Delete tools in chat',
      description: 'Prune tool calls and outputs for the current chat.',
      group: 'Chat reader',
    },
  },
  'chat.addTag': {
    hotkey: 'A',
    scope: 'chat',
    meta: {
      name: 'Add tag to chat',
      description: 'Open the inline tag input for the current chat.',
      group: 'Chat reader',
    },
  },
  'chat.addToList': {
    hotkey: 'L',
    scope: 'chat',
    meta: {
      name: 'Add chat to list',
      description: 'Open the list picker for the current chat.',
      group: 'Chat reader',
    },
  },
  'search.clearFilters': {
    hotkey: 'Alt+Shift+C',
    scope: 'search',
    meta: {
      name: 'Clear search filters',
      description: 'Clear all filter tokens and free text in search.',
      group: 'Search',
    },
  },
} as const);

export interface ShortcutDefinition {
  id: ShortcutId;
  label: string;
  description?: string;
  group: string;
  scope: ShortcutScope;
  defaultHotkey: Hotkey | null;
  appHotkey: AppHotkey;
}

export const shortcutDefinitions: readonly ShortcutDefinition[] = (
  Object.values(shortcutCatalog) as AppHotkey[]
).map((appHotkey) => ({
  id: appHotkey.id as ShortcutId,
  label: appHotkey.meta?.name ?? appHotkey.id,
  description: appHotkey.meta?.description,
  group: appHotkey.meta?.group ?? 'General',
  scope: (appHotkey.scope as ShortcutScope | undefined) ?? 'global',
  defaultHotkey: (appHotkey.defaultHotkey as Hotkey | null) ?? null,
  appHotkey,
}));

export const shortcutDefinitionById: Record<ShortcutId, ShortcutDefinition> =
  Object.fromEntries(
    shortcutDefinitions.map((definition) => [definition.id, definition])
  ) as Record<ShortcutId, ShortcutDefinition>;

export function getShortcutDefinition(id: ShortcutId): ShortcutDefinition {
  return shortcutDefinitionById[id];
}

export const shortcutGroups: readonly string[] = Array.from(
  new Set(shortcutDefinitions.map((definition) => definition.group))
);
