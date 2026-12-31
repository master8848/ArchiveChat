import { describe, expect, test } from 'bun:test';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
  useRouterState,
} from '@tanstack/react-router';
import { useWorkspaceTabs } from '@/state/useWorkspaceTabs';
import { screenForPathname } from '@/state/app-controller-helpers';
import {
  parseWorkspaceSearchState,
  sidebarTabForPathname,
  workspaceSearchKeyFromRoute,
  workspaceViewerForPathname,
} from '@/routes/workspace';
import {
  validateImportSearch,
  validateWorkspaceChatSearch,
  validateWorkspaceSearch,
} from '@/routes/search';
import type { WorkspaceSearch } from '@/routes/search';

function Harness() {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const selectedChatId = useRouterState({
    select: (s) => {
      const params = s.matches.at(-1)?.params as { chatId?: unknown } | undefined;
      return typeof params?.chatId === 'string' ? params.chatId : null;
    },
  });
  const routeSearchKey = useRouterState({
    select: (s) => {
      if (workspaceViewerForPathname(s.location.pathname) !== 'search') return null;
      const last = s.matches.at(-1);
      return workspaceSearchKeyFromRoute((last?.search ?? {}) as WorkspaceSearch);
    },
  });
  const tabs = useWorkspaceTabs({
    activeScreen: screenForPathname(pathname),
    sidebarTab: sidebarTabForPathname(pathname) ?? 'sources',
    viewer: workspaceViewerForPathname(pathname),
    selectedChatId,
    routeSearchKey,
    chats: [],
    vaultLoading: false,
  });
  return (
    <div>
      <div data-testid="active-tab">{tabs.activeTabId ?? ''}</div>
      <div data-testid="open-tabs">
        {tabs.openTabs.map((tab) => tab.id ?? tab.chatId).join(',')}
      </div>
      <div data-testid="free-text">{tabs.filterFreeText}</div>
      <button data-testid="type-world" onClick={() => tabs.setFilterFreeText('world')}>
        type
      </button>
      <button data-testid="duplicate" onClick={() => tabs.handleDuplicateTab('page:search')}>
        duplicate
      </button>
      <button data-testid="open-chat" onClick={() => tabs.openChatInReader('chat-1')}>
        chat
      </button>
      <button data-testid="activate-first" onClick={() => tabs.handleActivateTab('page:search')}>
        first
      </button>
      <button data-testid="activate-second" onClick={() => tabs.handleActivateTab('page:search-2')}>
        second
      </button>
      <button
        data-testid="add-tag"
        onClick={() => tabs.setFilterTokens([{ key: 'tag', value: 'radix' }])}
      >
        tag
      </button>
      <Outlet />
    </div>
  );
}

function Empty() {
  return null;
}

function buildRouter(initialPath: string) {
  const rootRoute = createRootRoute({ component: Harness });
  const workspaceRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/app/$sidebarTab',
    component: Empty,
  });
  const searchRoute = createRoute({
    getParentRoute: () => workspaceRoute,
    path: 'viewer/search',
    validateSearch: validateWorkspaceSearch,
    component: Empty,
  });
  const chatRoute = createRoute({
    getParentRoute: () => workspaceRoute,
    path: 'viewer/chat/$chatId',
    validateSearch: validateWorkspaceChatSearch,
    component: Empty,
  });
  const importRoute = createRoute({
    getParentRoute: () => workspaceRoute,
    path: 'viewer/import',
    validateSearch: validateImportSearch,
    component: Empty,
  });
  const listsRoute = createRoute({
    getParentRoute: () => workspaceRoute,
    path: 'viewer/lists',
    component: Empty,
  });
  const routeTree = rootRoute.addChildren([
    workspaceRoute.addChildren([searchRoute, chatRoute, importRoute, listsRoute]),
  ]);
  return createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: [initialPath] }),
    defaultPreload: false,
  });
}

async function renderRouter(initialPath: string) {
  const router = buildRouter(initialPath);
  await router.load();
  render(<RouterProvider router={router} />);
  return router;
}

describe('useWorkspaceTabs route integration', () => {
  test('restores the active search tab and filter state from the URL', async () => {
    await renderRouter('/app/sources/viewer/search?q=hello');
    expect(screen.getByTestId('active-tab').textContent).toBe('page:search');
    expect(screen.getByTestId('free-text').textContent).toBe('hello');
    expect(screen.getByTestId('open-tabs').textContent).toBe('page:search');
  });

  test('syncs search filter edits to the URL with replace semantics', async () => {
    const router = await renderRouter('/app/tags/viewer/search');
    fireEvent.click(screen.getByTestId('type-world'));
    await waitFor(() => expect(screen.getByTestId('free-text').textContent).toBe('world'));
    await waitFor(
      () => {
        const last = router.state.matches.at(-1);
        expect(last?.search).toEqual({ q: 'world' });
      },
      { timeout: 1500 },
    );
    expect(router.state.location.pathname).toBe('/app/tags/viewer/search');
    expect(screen.getByTestId('active-tab').textContent).toBe('page:search');
  });

  test('duplicates search tabs with distinct URLs and keeps active tab route-driven', async () => {
    const router = await renderRouter('/app/sources/viewer/search?q=hello');
    fireEvent.click(screen.getByTestId('duplicate'));
    await waitFor(() =>
      expect(screen.getByTestId('active-tab').textContent).toBe('page:search-2'),
    );
    await waitFor(() => {
      const last = router.state.matches.at(-1);
      expect(last?.search).toMatchObject({ tab: 'page:search-2', q: 'hello' });
    });
    expect(screen.getByTestId('open-tabs').textContent).toBe('page:search,page:search-2');

    fireEvent.click(screen.getByTestId('activate-first'));
    await waitFor(() =>
      expect(screen.getByTestId('active-tab').textContent).toBe('page:search'),
    );
    await waitFor(() => {
      const last = router.state.matches.at(-1);
      expect(last?.search).toMatchObject({ q: 'hello' });
      expect(last?.search).not.toHaveProperty('tab');
    });
  });

  test('serializes filter tokens into the search URL', async () => {
    const router = await renderRouter('/app/sources/viewer/search');
    fireEvent.click(screen.getByTestId('add-tag'));
    await waitFor(
      () => {
        const last = router.state.matches.at(-1);
        expect(last?.search).toMatchObject({ filters: expect.stringContaining('tag') });
      },
      { timeout: 1500 },
    );
    const last = router.state.matches.at(-1);
    expect(parseWorkspaceSearchState(last?.search as never).tokens).toEqual([
      { key: 'tag', value: 'radix' },
    ]);
  });

  test('keeps independent filter state for duplicate search tabs', async () => {
    await renderRouter('/app/sources/viewer/search?q=hello');
    fireEvent.click(screen.getByTestId('duplicate'));
    await waitFor(() =>
      expect(screen.getByTestId('active-tab').textContent).toBe('page:search-2'),
    );
    fireEvent.click(screen.getByTestId('type-world'));
    await waitFor(() => expect(screen.getByTestId('free-text').textContent).toBe('world'));

    fireEvent.click(screen.getByTestId('activate-first'));
    await waitFor(() =>
      expect(screen.getByTestId('active-tab').textContent).toBe('page:search'),
    );
    expect(screen.getByTestId('free-text').textContent).toBe('hello');

    fireEvent.click(screen.getByTestId('activate-second'));
    await waitFor(() =>
      expect(screen.getByTestId('active-tab').textContent).toBe('page:search-2'),
    );
    expect(screen.getByTestId('free-text').textContent).toBe('world');
  });

  test('switch between search and chat updates active workspace tab', async () => {
    const router = await renderRouter('/app/tags/viewer/search?q=hello');
    fireEvent.click(screen.getByTestId('open-chat'));
    await waitFor(() =>
      expect(router.state.location.pathname).toBe('/app/tags/viewer/chat/chat-1'),
    );
    await waitFor(() =>
      expect(screen.getByTestId('active-tab').textContent).toBe('chat-1'),
    );
    await act(async () => {
      router.history.back();
      await Promise.resolve();
    });
    await waitFor(() =>
      expect(router.state.location.pathname).toBe('/app/tags/viewer/search'),
    );
    await waitFor(() =>
      expect(screen.getByTestId('active-tab').textContent).toBe('page:search'),
    );
    expect(screen.getByTestId('free-text').textContent).toBe('hello');
  });

  test('migrated workspace-tab shortcuts switch and close tabs through the registry', async () => {
    await renderRouter('/app/sources/viewer/search?q=hello');
    fireEvent.click(screen.getByTestId('duplicate'));
    await waitFor(() =>
      expect(screen.getByTestId('active-tab').textContent).toBe('page:search-2'),
    );
    expect(screen.getByTestId('open-tabs').textContent).toBe('page:search,page:search-2');

    // Cmd/Ctrl+1 activates the first tab.
    fireEvent.keyDown(window, { key: '1', metaKey: true });
    await waitFor(() =>
      expect(screen.getByTestId('active-tab').textContent).toBe('page:search'),
    );

    // Cmd/Ctrl+2 activates the second tab.
    fireEvent.keyDown(window, { key: '2', metaKey: true });
    await waitFor(() =>
      expect(screen.getByTestId('active-tab').textContent).toBe('page:search-2'),
    );

    // Cmd/Ctrl+W closes the active tab when more than one is open.
    fireEvent.keyDown(window, { key: 'w', metaKey: true });
    await waitFor(() =>
      expect(screen.getByTestId('open-tabs').textContent).toBe('page:search'),
    );
  });
});
