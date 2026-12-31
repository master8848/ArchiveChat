import { describe, expect, test } from 'bun:test';
import { createMemoryHistory, createRouter } from '@tanstack/react-router';
import { routeTree } from '@/router';
import { screenForPathname } from '@/state/app-controller-helpers';
import { resolveActiveRibbonId } from '@/components/layout/SidebarBrowser';
import {
  buildWorkspaceSearch,
  decodeFilterTokens,
  encodeFilterTokens,
  parseWorkspaceSearchRouteKey,
  parseWorkspaceSearchState,
  serializeWorkspaceSearchState,
  sidebarTabForPathname,
  workspaceSearchKeyFromRoute,
  workspaceSearchRouteKey,
  workspaceViewerForPathname,
} from '@/routes/workspace';
import type { SearchTabState } from '@/types/vault';

async function loadRoute(url: string) {
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: [url] }),
    defaultPreload: false,
  });
  await router.load();
  return router;
}

const state: SearchTabState = {
  tokens: [
    { key: 'tag', value: 'radix' },
    { key: 'project', value: 'legacy chats' },
  ],
  freeText: 'render router',
  tagMatchMode: 'any',
  searchScope: 'title',
  searchRole: 'user',
};

describe('workspace route helpers', () => {
  test('round-trips search tab state through route params', () => {
    const search = buildWorkspaceSearch('page:search-2', state, 'page:search');
    expect(search.tab).toBe('page:search-2');
    expect(parseWorkspaceSearchState(search)).toEqual(state);
    expect(workspaceSearchKeyFromRoute(search)).toBe(
      workspaceSearchRouteKey('page:search-2', state),
    );
  });

  test('omits the default search tab id and default filters', () => {
    const defaultState: SearchTabState = {
      tokens: [],
      freeText: '',
      tagMatchMode: 'all',
      searchScope: 'all',
      searchRole: 'all',
    };
    const search = buildWorkspaceSearch('page:search', defaultState, 'page:search');
    expect(search).toEqual({});
    expect(workspaceSearchKeyFromRoute(search)).toBe(
      workspaceSearchRouteKey(null, defaultState),
    );
    expect(parseWorkspaceSearchRouteKey(workspaceSearchKeyFromRoute(search), 'page:search'))
      .toEqual({ tabId: 'page:search', state: defaultState });
  });

  test('ignores malformed filter params and preserves valid tokens', () => {
    expect(decodeFilterTokens('not-a-valid-prefix')).toEqual([]);
    expect(decodeFilterTokens('~[["bad","x"],["tag","ok"]]')).toEqual([
      { key: 'tag', value: 'ok' },
    ]);
    expect(encodeFilterTokens([])).toBeUndefined();
    expect(serializeWorkspaceSearchState(state).filters).toBe(encodeFilterTokens(state.tokens));
  });

  test('derives sidebar tab and viewer from workspace paths', () => {
    expect(sidebarTabForPathname('/app/tags/viewer/search')).toBe('tags');
    expect(sidebarTabForPathname('/settings')).toBeNull();
    expect(workspaceViewerForPathname('/app/lists/viewer/chat/abc')).toBe('chat');
    expect(workspaceViewerForPathname('/app/lists/viewer/nope')).toBeNull();
    expect(workspaceViewerForPathname('/settings')).toBeNull();
  });

  test('resolves the control route and ribbon item', async () => {
    const control = await loadRoute('/control');
    expect(control.state.location.pathname).toBe('/control');
    expect(screenForPathname('/control')).toBe('control');
    expect(resolveActiveRibbonId('control', null, 'sources')).toBe('control');
    expect(resolveActiveRibbonId('lists', 'chat-1', 'lists')).toBe('sources');
    expect(screenForPathname('/settings')).toBe('settings');
  });

  test('resolves the analytics route and ribbon item', async () => {
    const analytics = await loadRoute('/analytics');
    expect(analytics.state.location.pathname).toBe('/analytics');
    expect(screenForPathname('/analytics')).toBe('analytics');
    expect(resolveActiveRibbonId('analytics', null, 'sources')).toBe('analytics');
  });
});

describe('workspace router', () => {
  test('redirects legacy paths into canonical workspace URLs', async () => {
    const root = await loadRoute('/');
    expect(root.state.location.pathname).toBe('/app/sources/viewer/search');

    const chats = await loadRoute('/chats?tab=page:search-2');
    expect(chats.state.location.pathname).toBe('/app/sources/viewer/search');
    expect(chats.state.matches.at(-1)?.search).toEqual({ tab: 'page:search-2' });

    const chat = await loadRoute('/chats/chat-1?message=msg-1');
    expect(chat.state.location.pathname).toBe('/app/sources/viewer/chat/chat-1');
    expect(chat.state.matches.at(-1)?.search).toEqual({ message: 'msg-1' });

    const lists = await loadRoute('/lists');
    expect(lists.state.location.pathname).toBe('/app/lists/viewer/lists');

    const imp = await loadRoute('/import?tab=jobs');
    expect(imp.state.location.pathname).toBe('/app/sources/viewer/import');
    expect(imp.state.matches.at(-1)?.search).toEqual({ tab: 'jobs' });

    const storage = await loadRoute('/storage');
    expect(storage.state.location.pathname).toBe('/settings');
    expect(storage.state.matches.at(-1)?.search).toEqual({ tab: 'storage' });
  });

  test('redirects invalid sidebar tabs and missing viewers', async () => {
    const invalidTab = await loadRoute('/app/nope/viewer/search');
    expect(invalidTab.state.location.pathname).toBe('/app/sources/viewer/search');

    const missingViewer = await loadRoute('/app/tags');
    expect(missingViewer.state.location.pathname).toBe('/app/tags/viewer/search');
  });

  test('preserves search state in workspace search URLs', async () => {
    const search = buildWorkspaceSearch('page:search', state, 'page:search');
    const query = new URLSearchParams();
    if (search.q) query.set('q', search.q);
    if (search.filters) query.set('filters', search.filters);
    if (search.match) query.set('match', search.match);
    if (search.scope) query.set('scope', search.scope);
    if (search.role) query.set('role', search.role);
    const router = await loadRoute(`/app/tags/viewer/search?${query.toString()}`);
    expect(router.state.location.pathname).toBe('/app/tags/viewer/search');
    const last = router.state.matches.at(-1);
    expect(last?.search).toMatchObject({
      q: state.freeText,
      match: state.tagMatchMode,
      scope: state.searchScope,
      role: state.searchRole,
    });
    expect(parseWorkspaceSearchState(last?.search as never)).toEqual(state);
  });
});
