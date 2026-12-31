import type {
  ParsedFilterToken,
  SearchRole,
  SearchScope,
  SearchTabState,
  SidebarTabId,
  TagMatchMode,
  WorkspaceViewer,
} from '../types/vault';
import type { WorkspaceSearch } from '@archive-chat/shared/validation';

export const DEFAULT_SIDEBAR_TAB: SidebarTabId = 'sources';
export const SIDEBAR_TAB_VALUES: readonly SidebarTabId[] = [
  'sources',
  'tags',
  'lists',
];
export const WORKSPACE_VIEWER_VALUES: readonly WorkspaceViewer[] = [
  'chat',
  'search',
  'import',
  'lists',
];

export function isSidebarTabId(value: unknown): value is SidebarTabId {
  return (
    typeof value === 'string' &&
    (SIDEBAR_TAB_VALUES as readonly string[]).includes(value)
  );
}

export function isWorkspaceViewer(value: unknown): value is WorkspaceViewer {
  return (
    typeof value === 'string' &&
    (WORKSPACE_VIEWER_VALUES as readonly string[]).includes(value)
  );
}

export function sidebarTabForPathname(pathname: string): SidebarTabId | null {
  const match = /^\/app\/([^/]+)(?:\/|$)/.exec(pathname);
  return match && isSidebarTabId(match[1]) ? match[1] : null;
}

export function workspaceViewerForPathname(
  pathname: string,
): WorkspaceViewer | null {
  const match = /^\/app\/[^/]+\/viewer\/([^/]+)/.exec(pathname);
  if (!match) return null;
  return isWorkspaceViewer(match[1]) ? match[1] : null;
}

export function searchTabTitle(tabId: string, defaultTabId: string): string {
  if (tabId === defaultTabId) return 'Search';
  const match = /-(\d+)$/.exec(tabId);
  return match ? `Search ${match[1]}` : 'Search';
}

export function searchTabSequence(tabId: string): number | null {
  const match = /-(\d+)$/.exec(tabId);
  if (!match) return null;
  const seq = Number(match[1]);
  return Number.isFinite(seq) && seq > 0 ? seq : null;
}

const FILTER_TOKEN_KEYS: readonly ParsedFilterToken['key'][] = [
  'provider',
  'tag',
  'project',
  'tier',
  'is',
  'has',
  'before',
  'after',
  'excludeTag',
  'import',
  'chatTitle',
  'list',
];

const FILTER_TOKEN_KEY_SET = new Set<string>(FILTER_TOKEN_KEYS);
const FILTER_PREFIX = '~';

export function encodeFilterTokens(tokens: ParsedFilterToken[]): string | undefined {
  if (tokens.length === 0) return undefined;
  return (
    FILTER_PREFIX +
    JSON.stringify(tokens.map((token) => [token.key, token.value]))
  );
}

export function decodeFilterTokens(raw: string | undefined): ParsedFilterToken[] {
  if (!raw || !raw.startsWith(FILTER_PREFIX)) return [];
  try {
    const parsed = JSON.parse(raw.slice(FILTER_PREFIX.length)) as unknown;
    if (!Array.isArray(parsed)) return [];
    const tokens: ParsedFilterToken[] = [];
    for (const entry of parsed) {
      if (!Array.isArray(entry) || entry.length !== 2) continue;
      const [key, value] = entry;
      if (
        typeof key === 'string' &&
        FILTER_TOKEN_KEY_SET.has(key) &&
        typeof value === 'string' &&
        value.length > 0
      ) {
        tokens.push({ key: key as ParsedFilterToken['key'], value });
      }
    }
    return tokens;
  } catch {
    return [];
  }
}

export function createDefaultSearchState(): SearchTabState {
  return {
    tokens: [],
    freeText: '',
    tagMatchMode: 'all',
    searchScope: 'all',
    searchRole: 'all',
  };
}

export function parseWorkspaceSearchState(search: WorkspaceSearch): SearchTabState {
  return {
    tokens: decodeFilterTokens(search.filters),
    freeText: search.q ?? '',
    tagMatchMode: search.match ?? 'all',
    searchScope: search.scope ?? 'all',
    searchRole: search.role ?? 'all',
  };
}

export function serializeWorkspaceSearchState(
  state: SearchTabState,
): WorkspaceSearch {
  const search: WorkspaceSearch = {};
  const filters = encodeFilterTokens(state.tokens);
  if (filters) search.filters = filters;
  if (state.freeText) search.q = state.freeText;
  if (state.tagMatchMode !== 'all') search.match = state.tagMatchMode;
  if (state.searchScope !== 'all') search.scope = state.searchScope;
  if (state.searchRole !== 'all') search.role = state.searchRole;
  return search;
}

export function buildWorkspaceSearch(
  tabId: string,
  state: SearchTabState,
  defaultTabId: string,
): WorkspaceSearch {
  const search = serializeWorkspaceSearchState(state);
  if (tabId !== defaultTabId) search.tab = tabId;
  return search;
}

export function workspaceSearchStateKey(state: SearchTabState): string {
  return JSON.stringify([
    state.freeText,
    state.tokens.map((token) => [token.key, token.value]),
    state.tagMatchMode,
    state.searchScope,
    state.searchRole,
  ]);
}

/**
 * Canonical route key used by route-derived selectors and by tab state. The
 * shape intentionally mirrors the validated WorkspaceSearch fields so a URL
 * change can be converted into the key without allocating on every selector
 * call for unrelated routes.
 */
export function workspaceSearchRouteKey(
  tabId: string | null,
  state: SearchTabState,
): string {
  return JSON.stringify([
    tabId ?? '',
    state.freeText,
    encodeFilterTokens(state.tokens) ?? '',
    state.tagMatchMode === 'all' ? '' : state.tagMatchMode,
    state.searchScope === 'all' ? '' : state.searchScope,
    state.searchRole === 'all' ? '' : state.searchRole,
  ]);
}

export function workspaceSearchKeyFromRoute(search: WorkspaceSearch): string {
  return JSON.stringify([
    search.tab ?? '',
    search.q ?? '',
    search.filters ?? '',
    search.match === 'all' ? '' : (search.match ?? ''),
    search.scope === 'all' ? '' : (search.scope ?? ''),
    search.role === 'all' ? '' : (search.role ?? ''),
  ]);
}

export function parseWorkspaceSearchRouteKey(
  key: string | null,
  defaultTabId: string,
): { tabId: string; state: SearchTabState } {
  if (!key) {
    return { tabId: defaultTabId, state: createDefaultSearchState() };
  }
  try {
    const parsed = JSON.parse(key) as unknown;
    if (!Array.isArray(parsed)) {
      return { tabId: defaultTabId, state: createDefaultSearchState() };
    }
    const [tab, q, filters, match, scope, role] = parsed;
    return {
      tabId: typeof tab === 'string' && tab ? tab : defaultTabId,
      state: {
        tokens: decodeFilterTokens(typeof filters === 'string' ? filters : undefined),
        freeText: typeof q === 'string' ? q : '',
        tagMatchMode: match === 'any' ? ('any' as TagMatchMode) : 'all',
        searchScope: scope === 'title' ? ('title' as SearchScope) : 'all',
        searchRole:
          role === 'user' || role === 'assistant' || role === 'tools'
            ? (role as SearchRole)
            : 'all',
      },
    };
  } catch {
    return { tabId: defaultTabId, state: createDefaultSearchState() };
  }
}
