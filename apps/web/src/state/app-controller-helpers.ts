/**
 * app-controller-helpers.ts
 *
 * What is in this file:
 * - Cleanup/prune mapping helpers that translate a selected part class or
 *   cleanup target into library prune classes and user-facing labels
 *   (`CleanupClass`, cleanupClassForPart, pruneClassesForClass,
 *   pruneClassLabel).
 * - Route-to-screen derivation (`screenForPathname`) and settings tab list.
 * - UI preference storage keys and localStorage readers for theme mode,
 *   theme preset, accent color, theme radius, rail side, chat layout (with a
 *   one-time flip migration flag) and open workspace tabs.
 * - Search-tab state helpers: `SearchTabEntry`, default/clone search state,
 *   empty default state and theme-radius CSS value map.
 *
 * These are pure constants and helpers shared by the app controller, its
 * workspace-tab hook and the UI-preferences hook.
 */

import type {
  AccentColor,
  ChatLayoutMode,
  RailSide,
  ScreenId,
  SearchTabState,
  SettingsTabId,
  ThemeMode,
  ThemePreset,
  ThemeRadius,
} from '../types/vault';
import type { LibraryPruneClass } from '../types/library';
import type { PartClass } from '../types/vault';
import {
  ACCENT_COLOR_VALUES,
  DEFAULT_ACCENT_COLOR,
  DEFAULT_THEME_PRESET,
  THEME_PRESET_VALUES,
} from '@archive-chat/shared/appearance';
import {
  createDefaultSearchState,
  workspaceViewerForPathname,
} from '../routes/workspace';

export { createDefaultSearchState };

export type CleanupClass =
  | 'thinking'
  | 'tool_call'
  | 'tool_output'
  | 'all_tools'
  | 'subagent_detail'
  | 'subagent_clear';

export function cleanupClassForPart(partClass: PartClass): CleanupClass | null {
  if (partClass === 'thinking') return 'thinking';
  if (partClass === 'tool_call') return 'tool_call';
  if (partClass === 'tool_output') return 'tool_output';
  return null;
}

export function pruneClassesForClass(targetClass: CleanupClass): LibraryPruneClass[] {
  if (targetClass === 'thinking') return ['thinking'];
  if (targetClass === 'tool_call') return ['tool_call'];
  if (targetClass === 'tool_output') return ['tool_output'];
  if (targetClass === 'subagent_detail') return ['subagent_detail'];
  if (targetClass === 'subagent_clear') return ['subagent_clear'];
  return ['tool_call', 'tool_output'];
}

export function pruneClassLabel(classes: LibraryPruneClass[]): string {
  if (classes.includes('subagent_clear')) return 'subagent contents';
  if (classes.includes('subagent_detail')) return 'subagent tools & thinking';
  if (classes.length === 1) {
    if (classes[0] === 'thinking') return 'thinking blocks';
    if (classes[0] === 'tool_call') return 'tool calls';
    return 'tool outputs';
  }
  return 'tool blocks';
}

export function screenForPathname(pathname: string): ScreenId {
  if (pathname === '/app' || pathname.startsWith('/app/')) {
    const viewer = workspaceViewerForPathname(pathname);
    if (viewer === 'lists') return 'lists';
    if (viewer === 'import') return 'import';
    return 'chats';
  }
  if (pathname === '/lists' || pathname.startsWith('/lists/')) return 'lists';
  if (pathname === '/import' || pathname.startsWith('/import/')) return 'import';
  if (pathname === '/storage' || pathname.startsWith('/storage/')) return 'storage';
  if (pathname === '/settings' || pathname.startsWith('/settings/')) return 'settings';
  if (pathname === '/control' || pathname.startsWith('/control/')) return 'control';
  if (pathname === '/analytics' || pathname.startsWith('/analytics/')) return 'analytics';
  return 'chats';
}

export const SETTINGS_TABS: SettingsTabId[] = ['general', 'shortcuts', 'storage', 'export'];
export const THEME_MODE_STORAGE_KEY = 'ocv.theme';
export const THEME_PRESET_STORAGE_KEY = 'ocv.themePreset';
export const ACCENT_STORAGE_KEY = 'ocv.accent';
export const THEME_RADIUS_STORAGE_KEY = 'ocv.themeRadius';
export const RAIL_SIDE_STORAGE_KEY = 'ocv.railSide';
export const CHAT_LAYOUT_STORAGE_KEY = 'ocv.chatLayout';
export const CHAT_LAYOUT_FLIPPED_KEY = 'ocv.chatLayout.alignedDefault';
export const OPEN_TABS_STORAGE_KEY = 'cv.workspaceTabs';
export const SEARCH_TAB_ID = 'page:search';
export const LISTS_TAB_ID = 'page:lists';
export const IMPORT_TAB_ID = 'page:import';

export interface SearchTabEntry {
  id: string;
  title: string;
  state: SearchTabState;
}

export function cloneSearchState(state: SearchTabState): SearchTabState {
  return {
    ...state,
    tokens: state.tokens.map((token) => ({ ...token })),
  };
}

export const EMPTY_SEARCH_STATE: SearchTabState = createDefaultSearchState();
export const THEME_RADIUS_VALUES: Record<ThemeRadius, string> = {
  sharp: '0rem',
  small: '0.45rem',
  medium: '0.625rem',
  large: '0.8rem',
};

export function readStoredThemeMode(): ThemeMode {
  try {
    const stored = window.localStorage.getItem(THEME_MODE_STORAGE_KEY);
    return stored === 'light' || stored === 'dark' ? stored : 'dark';
  } catch {
    return 'dark';
  }
}

export function readStoredThemePreset(): ThemePreset {
  try {
    const stored = window.localStorage.getItem(THEME_PRESET_STORAGE_KEY);
    return stored && (THEME_PRESET_VALUES as readonly string[]).includes(stored)
      ? (stored as ThemePreset)
      : DEFAULT_THEME_PRESET;
  } catch {
    return DEFAULT_THEME_PRESET;
  }
}

export function readStoredAccent(): AccentColor {
  try {
    const stored = window.localStorage.getItem(ACCENT_STORAGE_KEY);
    return stored && (ACCENT_COLOR_VALUES as readonly string[]).includes(stored)
      ? (stored as AccentColor)
      : DEFAULT_ACCENT_COLOR;
  } catch {
    return DEFAULT_ACCENT_COLOR;
  }
}

export function readStoredThemeRadius(): ThemeRadius {
  try {
    const stored = window.localStorage.getItem(THEME_RADIUS_STORAGE_KEY);
    return stored && stored in THEME_RADIUS_VALUES
      ? (stored as ThemeRadius)
      : 'small';
  } catch {
    return 'small';
  }
}

export function readStoredRailSide(): RailSide {
  try {
    return window.localStorage.getItem(RAIL_SIDE_STORAGE_KEY) === 'right'
      ? 'right'
      : 'left';
  } catch {
    return 'left';
  }
}

export let flippedChatLayoutOnRead = false;

export function readStoredChatLayout(): ChatLayoutMode {
  try {
    const stored = window.localStorage.getItem(CHAT_LAYOUT_STORAGE_KEY);
    if (window.localStorage.getItem(CHAT_LAYOUT_FLIPPED_KEY) !== '1') {
      // Older builds persisted the previous "stacked" default automatically.
      // Flip existing sessions to the right-aligned default once; after this,
      // explicit choices in Settings are respected.
      flippedChatLayoutOnRead = true;
      window.localStorage.setItem(CHAT_LAYOUT_FLIPPED_KEY, '1');
      window.localStorage.setItem(CHAT_LAYOUT_STORAGE_KEY, 'aligned');
      return 'aligned';
    }
    return stored === 'stacked' ? 'stacked' : 'aligned';
  } catch {
    return 'aligned';
  }
}

export function readStoredOpenTabs(): string[] {
  try {
    const raw = window.localStorage.getItem(OPEN_TABS_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((value): value is string => typeof value === 'string')
      : [];
  } catch {
    return [];
  }
}
