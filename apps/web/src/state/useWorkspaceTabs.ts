/**
 * useWorkspaceTabs.ts
 *
 * What is in this file:
 * - `useWorkspaceTabs`: the workspace-tab and search-tab state slice of the
 *   app controller.
 * - Owns open chat tab ids (persisted to localStorage and pruned when chats
 *   disappear), search page tabs with independent filter state, page tab
 *   ordering (lists/import/search), the resolved active search tab and its
 *   filter setters, and the search focus counter.
 * - Builds the derived `openTabs` list and `activeTabId`, keeps lists/import
 *   page tabs present when those screens are active, and synchronizes the
 *   active search tab/filter state with the workspace URL.
 * - Navigation helpers: ensure/open chat tab, open all chats/search, activate
 *   or duplicate tabs, close one/many/other/left/right tabs with sensible
 *   fallback activation, and the global workspace-tab keyboard shortcut
 *   listener.
 *
 * Theme preferences live in useAppPreferences.ts; both hooks are composed by
 * useAppControllerState in app-controller.tsx.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import type {
  Chat,
  ParsedFilterToken,
  ScreenId,
  SearchRole,
  SearchScope,
  SearchTabState,
  SidebarTabId,
  TagMatchMode,
  WorkspaceTab,
  WorkspaceViewer,
} from '../types/vault';
import { workspaceTabId } from '../components/workspace/WorkspaceTabBar';
import {
  EMPTY_SEARCH_STATE,
  IMPORT_TAB_ID,
  LISTS_TAB_ID,
  OPEN_TABS_STORAGE_KEY,
  SEARCH_TAB_ID,
  cloneSearchState,
  createDefaultSearchState,
  readStoredOpenTabs,
  type SearchTabEntry,
} from './app-controller-helpers';
import {
  SEARCH_DEBOUNCE_MS,
} from '../utils/debounce';
import {
  buildWorkspaceSearch,
  parseWorkspaceSearchRouteKey,
  searchTabSequence,
  searchTabTitle,
  workspaceSearchRouteKey,
  workspaceSearchStateKey,
} from '../routes/workspace';
import { useShortcut } from './shortcuts';

export function useWorkspaceTabs({
  activeScreen,
  sidebarTab,
  viewer,
  selectedChatId,
  routeSearchKey,
  chats,
  vaultLoading,
}: {
  activeScreen: ScreenId;
  sidebarTab: SidebarTabId;
  viewer: WorkspaceViewer | null;
  selectedChatId: string | null;
  routeSearchKey: string | null;
  chats: Chat[];
  vaultLoading: boolean;
}) {
  const navigate = useNavigate();

  const parsedRouteSearch = useMemo(
    () => parseWorkspaceSearchRouteKey(routeSearchKey, SEARCH_TAB_ID),
    [routeSearchKey],
  );
  const routeTabId = parsedRouteSearch.tabId;
  const routeSearchState = parsedRouteSearch.state;

  const initialRouteRef = useRef<{ tabId: string; state: SearchTabState } | null>(
    null,
  );
  if (initialRouteRef.current === null) {
    initialRouteRef.current =
      viewer === 'search'
        ? { tabId: routeTabId, state: cloneSearchState(routeSearchState) }
        : { tabId: SEARCH_TAB_ID, state: createDefaultSearchState() };
  }
  const initialRoute = initialRouteRef.current;

  const [openTabIds, setOpenTabIds] = useState<string[]>(readStoredOpenTabs);

  // Workspace page tabs: each Search tab owns an independent filter state.
  const [searchTabs, setSearchTabs] = useState<Record<string, SearchTabEntry>>(() => {
    const base: Record<string, SearchTabEntry> = {
      [SEARCH_TAB_ID]: {
        id: SEARCH_TAB_ID,
        title: 'Search',
        state:
          initialRoute.tabId === SEARCH_TAB_ID
            ? cloneSearchState(initialRoute.state)
            : createDefaultSearchState(),
      },
    };
    if (initialRoute.tabId !== SEARCH_TAB_ID) {
      base[initialRoute.tabId] = {
        id: initialRoute.tabId,
        title: searchTabTitle(initialRoute.tabId, SEARCH_TAB_ID),
        state: cloneSearchState(initialRoute.state),
      };
    }
    return base;
  });
  const [pageTabOrder, setPageTabOrder] = useState<string[]>(() =>
    initialRoute.tabId !== SEARCH_TAB_ID
      ? [SEARCH_TAB_ID, initialRoute.tabId]
      : [SEARCH_TAB_ID],
  );
  const [activeSearchTabId, setActiveSearchTabId] = useState<string>(
    initialRoute.tabId,
  );
  const searchTabSeqRef = useRef(
    Math.max(2, (searchTabSequence(initialRoute.tabId) ?? 1) + 1),
  );
  const searchUrlTimerRef = useRef<number | null>(null);
  const searchTabIdsInOrder = pageTabOrder.filter((id) => Boolean(searchTabs[id]));
  const fallbackActiveSearchTabId = searchTabs[activeSearchTabId]
    ? activeSearchTabId
    : (searchTabIdsInOrder[0] ?? null);
  const resolvedActiveSearchTabId =
    viewer === 'search' ? routeTabId : fallbackActiveSearchTabId;
  const activeSearchEntry = resolvedActiveSearchTabId
    ? searchTabs[resolvedActiveSearchTabId]
    : null;
  const activeSearchState =
    activeSearchEntry?.state ??
    (viewer === 'search' ? routeSearchState : EMPTY_SEARCH_STATE);
  const filterTokens = activeSearchState.tokens;
  const filterFreeText = activeSearchState.freeText;
  const filterTagMatchMode = activeSearchState.tagMatchMode;
  const searchScope = activeSearchState.searchScope;
  const searchRole = activeSearchState.searchRole;

  const cancelPendingSearchUrlSync = () => {
    if (searchUrlTimerRef.current !== null) {
      window.clearTimeout(searchUrlTimerRef.current);
      searchUrlTimerRef.current = null;
    }
  };

  // URL -> tab state. The URL is the source of truth for the active search
  // tab and its committed filter snapshot. Deep links and history navigation
  // restore the matching search tab before any UI reads it.
  useEffect(() => {
    if (viewer !== 'search') return;
    const id = routeTabId;
    setActiveSearchTabId(id);
    const seq = searchTabSequence(id);
    if (seq !== null && seq >= searchTabSeqRef.current) {
      searchTabSeqRef.current = seq + 1;
    }
    setSearchTabs((prev) => {
      const existing = prev[id];
      if (existing) {
        if (
          workspaceSearchStateKey(existing.state) ===
          workspaceSearchStateKey(routeSearchState)
        ) {
          return prev;
        }
        return {
          ...prev,
          [id]: { ...existing, state: cloneSearchState(routeSearchState) },
        };
      }
      return {
        ...prev,
        [id]: {
          id,
          title: searchTabTitle(id, SEARCH_TAB_ID),
          state: cloneSearchState(routeSearchState),
        },
      };
    });
    setPageTabOrder((prev) => (prev.includes(id) ? prev : [...prev, id]));
  }, [viewer, routeTabId, routeSearchKey, routeSearchState]);

  // Tab state -> URL. Debounced so typing in the filter box does not trigger
  // a router transition per keystroke, and cleanup cancels pending writes when
  // the user leaves the search viewer.
  useEffect(() => {
    cancelPendingSearchUrlSync();
    if (viewer !== 'search') return;
    const tabId = resolvedActiveSearchTabId ?? SEARCH_TAB_ID;
    const desiredKey = workspaceSearchRouteKey(
      tabId === SEARCH_TAB_ID ? null : tabId,
      activeSearchState,
    );
    if (routeSearchKey === desiredKey) return;
    const timer = window.setTimeout(() => {
      searchUrlTimerRef.current = null;
      void navigate({
        to: '/app/$sidebarTab/viewer/search',
        params: { sidebarTab },
        search: buildWorkspaceSearch(tabId, activeSearchState, SEARCH_TAB_ID),
        replace: true,
      });
    }, SEARCH_DEBOUNCE_MS);
    searchUrlTimerRef.current = timer;
    return () => {
      if (searchUrlTimerRef.current === timer) {
        window.clearTimeout(timer);
        searchUrlTimerRef.current = null;
      }
    };
  }, [
    viewer,
    sidebarTab,
    resolvedActiveSearchTabId,
    routeSearchKey,
    activeSearchState,
    navigate,
  ]);

  const updateActiveSearchState = (patch: Partial<SearchTabState>) => {
    const targetId = resolvedActiveSearchTabId ?? SEARCH_TAB_ID;
    setSearchTabs((prev) => {
      const existing = prev[targetId];
      if (!existing) {
        return {
          ...prev,
          [targetId]: {
            id: targetId,
            title: searchTabTitle(targetId, SEARCH_TAB_ID),
            state: {
              ...(viewer === 'search'
                ? routeSearchState
                : createDefaultSearchState()),
              ...patch,
            },
          },
        };
      }
      return {
        ...prev,
        [targetId]: {
          ...existing,
          state: { ...existing.state, ...patch },
        },
      };
    });
    if (!searchTabs[targetId]) {
      setPageTabOrder((prev) =>
        prev.includes(targetId) ? prev : [...prev, targetId],
      );
      setActiveSearchTabId(targetId);
    }
  };

  const setFilterTokens = (next: ParsedFilterToken[]) =>
    updateActiveSearchState({ tokens: next });
  const setFilterFreeText = (next: string) =>
    updateActiveSearchState({ freeText: next });
  const setFilterTagMatchMode = (next: TagMatchMode) =>
    updateActiveSearchState({ tagMatchMode: next });
  const setSearchScope = (next: SearchScope) =>
    updateActiveSearchState({ searchScope: next });
  const setSearchRole = (next: SearchRole) =>
    updateActiveSearchState({ searchRole: next });

  const [focusSearchToken, setFocusSearchToken] = useState(0);

  useEffect(() => {
    if (!selectedChatId) return;
    setOpenTabIds((prev) =>
      prev.includes(selectedChatId) ? prev : [...prev, selectedChatId]
    );
  }, [selectedChatId]);

  useEffect(() => {
    if (vaultLoading) return;
    const known = new Set(chats.map((chat) => chat.chat_id));
    setOpenTabIds((prev) => {
      const next = prev.filter((id) => known.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [vaultLoading, chats]);

  useEffect(() => {
    try {
      window.localStorage.setItem(OPEN_TABS_STORAGE_KEY, JSON.stringify(openTabIds));
    } catch {
      /* localStorage unavailable */
    }
  }, [openTabIds]);

  const openTabs = useMemo<WorkspaceTab[]>(() => {
    const tabs: WorkspaceTab[] = [];
    for (const tabId of pageTabOrder) {
      if (tabId === LISTS_TAB_ID) {
        tabs.push({ chatId: tabId, id: tabId, kind: 'lists', title: 'Lists' });
        continue;
      }
      if (tabId === IMPORT_TAB_ID) {
        tabs.push({ chatId: tabId, id: tabId, kind: 'import', title: 'Import' });
        continue;
      }
      const entry = searchTabs[tabId];
      if (entry) {
        tabs.push({
          chatId: tabId,
          id: tabId,
          kind: 'search',
          title: entry.title,
          searchState: entry.state,
        });
      }
    }
    const byId = new Map(chats.map((chat) => [chat.chat_id, chat]));
    for (const chatId of openTabIds) {
      const chat = byId.get(chatId);
      if (!chat || chat.trashed) continue;
      tabs.push({ chatId: chat.chat_id, title: chat.title, source: chat.source });
    }
    return tabs;
  }, [pageTabOrder, searchTabs, openTabIds, chats]);

  const activeTabId = useMemo<string | null>(() => {
    if (viewer === 'lists') return LISTS_TAB_ID;
    if (viewer === 'import') return IMPORT_TAB_ID;
    if (viewer === 'search') return resolvedActiveSearchTabId;
    if (viewer === 'chat') return selectedChatId;
    return null;
  }, [viewer, selectedChatId, resolvedActiveSearchTabId]);

  useEffect(() => {
    if (activeScreen === 'lists') {
      setPageTabOrder((prev) =>
        prev.includes(LISTS_TAB_ID) ? prev : [...prev, LISTS_TAB_ID]
      );
    } else if (activeScreen === 'import') {
      setPageTabOrder((prev) =>
        prev.includes(IMPORT_TAB_ID) ? prev : [...prev, IMPORT_TAB_ID]
      );
    }
  }, [activeScreen]);

  const ensureTabOpen = (chatId: string) => {
    setOpenTabIds((prev) =>
      prev.includes(chatId) ? prev : [...prev, chatId]
    );
  };

  const openChatInReader = (chatId: string, messageId?: string) => {
    cancelPendingSearchUrlSync();
    ensureTabOpen(chatId);
    void navigate({
      to: '/app/$sidebarTab/viewer/chat/$chatId',
      params: { sidebarTab, chatId },
      search: messageId ? { message: messageId } : {},
    });
  };

  const openAllChats = (focusSearch = false) => {
    cancelPendingSearchUrlSync();
    const tabId = resolvedActiveSearchTabId ?? SEARCH_TAB_ID;
    const state = activeSearchEntry?.state ?? activeSearchState;
    if (!searchTabs[tabId]) {
      setSearchTabs((prev) => ({
        ...prev,
        [tabId]: {
          id: tabId,
          title: searchTabTitle(tabId, SEARCH_TAB_ID),
          state: cloneSearchState(state),
        },
      }));
    }
    setPageTabOrder((prev) =>
      prev.includes(tabId) ? prev : [SEARCH_TAB_ID, ...prev.filter((id) => id !== tabId)]
    );
    setActiveSearchTabId(tabId);
    void navigate({
      to: '/app/$sidebarTab/viewer/search',
      params: { sidebarTab },
      search: buildWorkspaceSearch(tabId, state, SEARCH_TAB_ID),
    });
    if (focusSearch) setFocusSearchToken((t) => t + 1);
  };

  const handleActivateTab = (tabId: string) => {
    if (tabId === activeTabId) return;
    cancelPendingSearchUrlSync();
    if (tabId === LISTS_TAB_ID) {
      setPageTabOrder((prev) =>
        prev.includes(LISTS_TAB_ID) ? prev : [...prev, LISTS_TAB_ID]
      );
      void navigate({
        to: '/app/$sidebarTab/viewer/lists',
        params: { sidebarTab },
      });
      return;
    }
    if (tabId === IMPORT_TAB_ID) {
      setPageTabOrder((prev) =>
        prev.includes(IMPORT_TAB_ID) ? prev : [...prev, IMPORT_TAB_ID]
      );
      void navigate({
        to: '/app/$sidebarTab/viewer/import',
        params: { sidebarTab },
      });
      return;
    }
    if (searchTabs[tabId]) {
      setActiveSearchTabId(tabId);
      const state = searchTabs[tabId]?.state ?? createDefaultSearchState();
      void navigate({
        to: '/app/$sidebarTab/viewer/search',
        params: { sidebarTab },
        search: buildWorkspaceSearch(tabId, state, SEARCH_TAB_ID),
      });
      return;
    }
    void navigate({
      to: '/app/$sidebarTab/viewer/chat/$chatId',
      params: { sidebarTab, chatId: tabId },
    });
  };

  const handleDuplicateTab = (tabId: string) => {
    const entry = searchTabs[tabId];
    if (!entry) return;
    cancelPendingSearchUrlSync();
    const seq = searchTabSeqRef.current++;
    const newId = `${SEARCH_TAB_ID}-${seq}`;
    const newState = cloneSearchState(entry.state);
    setSearchTabs((prev) => ({
      ...prev,
      [newId]: {
        id: newId,
        title: searchTabTitle(newId, SEARCH_TAB_ID),
        state: newState,
      },
    }));
    setPageTabOrder((prev) => {
      const sourceIndex = prev.indexOf(tabId);
      if (sourceIndex === -1) return [...prev, newId];
      return [...prev.slice(0, sourceIndex + 1), newId, ...prev.slice(sourceIndex + 1)];
    });
    setActiveSearchTabId(newId);
    void navigate({
      to: '/app/$sidebarTab/viewer/search',
      params: { sidebarTab },
      search: buildWorkspaceSearch(newId, newState, SEARCH_TAB_ID),
    });
  };

  const closeTabs = (tabIds: string[], fallbackTabId?: string | null) => {
    const closeSet = new Set(tabIds);
    if (closeSet.size === 0) return;
    const tabs = openTabs;
    if (!tabs.some((tab) => closeSet.has(workspaceTabId(tab)))) return;

    const isPageTab = (id: string) =>
      id === LISTS_TAB_ID || id === IMPORT_TAB_ID || Boolean(searchTabs[id]);
    const closedPageIds = [...closeSet].filter(isPageTab);
    const closedChatIds = [...closeSet].filter((id) => !isPageTab(id));

    if (closedPageIds.length > 0) {
      setPageTabOrder((prev) => prev.filter((id) => !closeSet.has(id)));
      if (closedPageIds.some((id) => searchTabs[id])) {
        setSearchTabs((prev) => {
          const next = { ...prev };
          let changed = false;
          for (const id of closedPageIds) {
            if (next[id]) {
              delete next[id];
              changed = true;
            }
          }
          return changed ? next : prev;
        });
      }
    }
    if (closedChatIds.length > 0) {
      setOpenTabIds((prev) => prev.filter((id) => !closeSet.has(id)));
    }

    if (!activeTabId || !closeSet.has(activeTabId)) {
      if (activeSearchTabId && closeSet.has(activeSearchTabId)) {
        const remainingSearchId =
          Object.keys(searchTabs).find((id) => !closeSet.has(id)) ?? null;
        setActiveSearchTabId(remainingSearchId ?? SEARCH_TAB_ID);
      }
      return;
    }

    const remaining = tabs.filter((tab) => !closeSet.has(workspaceTabId(tab)));
    const index = tabs.findIndex((tab) => workspaceTabId(tab) === activeTabId);
    const fallbackIndex = index < 0 ? 0 : Math.min(index, remaining.length - 1);
    const fallback =
      remaining.find((tab) => workspaceTabId(tab) === fallbackTabId) ??
      remaining[fallbackIndex] ??
      null;
    if (fallback) {
      handleActivateTab(workspaceTabId(fallback));
      return;
    }

    const remainingSearchId =
      Object.keys(searchTabs).find((id) => !closeSet.has(id)) ?? null;
    if (!remainingSearchId) {
      const defaultState = createDefaultSearchState();
      setSearchTabs((prev) => ({
        ...prev,
        [SEARCH_TAB_ID]: {
          id: SEARCH_TAB_ID,
          title: 'Search',
          state: defaultState,
        },
      }));
      setPageTabOrder((prev) =>
        prev.includes(SEARCH_TAB_ID) ? prev : [SEARCH_TAB_ID, ...prev]
      );
      setActiveSearchTabId(SEARCH_TAB_ID);
      cancelPendingSearchUrlSync();
      void navigate({
        to: '/app/$sidebarTab/viewer/search',
        params: { sidebarTab },
        search: {},
      });
      return;
    }
    handleActivateTab(remainingSearchId);
  };

  const closeTab = (tabId: string) => {
    closeTabs([tabId]);
  };

  const handleCloseTabsToRight = (anchorTabId: string) => {
    const index = openTabs.findIndex((tab) => workspaceTabId(tab) === anchorTabId);
    if (index === -1) return;
    closeTabs(
      openTabs.slice(index + 1).map((tab) => workspaceTabId(tab)),
      anchorTabId
    );
  };

  const handleCloseTabsToLeft = (anchorTabId: string) => {
    const index = openTabs.findIndex((tab) => workspaceTabId(tab) === anchorTabId);
    if (index === -1) return;
    closeTabs(
      openTabs.slice(0, index).map((tab) => workspaceTabId(tab)),
      anchorTabId
    );
  };

  const handleCloseOtherTabs = (keepTabId: string) => {
    closeTabs(
      openTabs
        .filter((tab) => workspaceTabId(tab) !== keepTabId)
        .map((tab) => workspaceTabId(tab)),
      keepTabId
    );
  };

  const activateTabAt = (index: number, event: KeyboardEvent) => {
    const target = openTabs[index];
    if (!target) return;
    event.preventDefault();
    handleActivateTab(workspaceTabId(target));
  };

  const activateRelativeTab = (delta: number, event: KeyboardEvent) => {
    if (openTabs.length < 2) return;
    const currentIndex = openTabs.findIndex(
      (tab) => workspaceTabId(tab) === activeTabId
    );
    const base = currentIndex === -1 ? 0 : currentIndex;
    const next = openTabs[(base + delta + openTabs.length) % openTabs.length];
    if (!next) return;
    event.preventDefault();
    handleActivateTab(workspaceTabId(next));
  };

  useShortcut(
    'workspace.nextTab',
    (event) => activateRelativeTab(1, event),
    { preventDefault: false }
  );
  useShortcut(
    'workspace.previousTab',
    (event) => activateRelativeTab(-1, event),
    { preventDefault: false }
  );
  useShortcut(
    'workspace.tab1',
    (event) => activateTabAt(0, event),
    { preventDefault: false }
  );
  useShortcut(
    'workspace.tab2',
    (event) => activateTabAt(1, event),
    { preventDefault: false }
  );
  useShortcut(
    'workspace.tab3',
    (event) => activateTabAt(2, event),
    { preventDefault: false }
  );
  useShortcut(
    'workspace.tab4',
    (event) => activateTabAt(3, event),
    { preventDefault: false }
  );
  useShortcut(
    'workspace.tab5',
    (event) => activateTabAt(4, event),
    { preventDefault: false }
  );
  useShortcut(
    'workspace.tab6',
    (event) => activateTabAt(5, event),
    { preventDefault: false }
  );
  useShortcut(
    'workspace.tab7',
    (event) => activateTabAt(6, event),
    { preventDefault: false }
  );
  useShortcut(
    'workspace.tab8',
    (event) => activateTabAt(7, event),
    { preventDefault: false }
  );
  useShortcut(
    'workspace.tab9',
    (event) => activateTabAt(8, event),
    { preventDefault: false }
  );
  useShortcut(
    'workspace.lastTab',
    (event) => activateTabAt(openTabs.length - 1, event),
    { preventDefault: false }
  );
  useShortcut(
    'workspace.closeTab',
    (event) => {
      if (!activeTabId) return;
      if (openTabs.length < 2) return;
      if (!openTabs.some((tab) => workspaceTabId(tab) === activeTabId)) return;
      event.preventDefault();
      closeTab(activeTabId);
    },
    { preventDefault: false }
  );

  return {
    openTabIds,
    setOpenTabIds,
    searchTabs,
    setSearchTabs,
    pageTabOrder,
    setPageTabOrder,
    activeSearchTabId,
    setActiveSearchTabId,
    resolvedActiveSearchTabId,
    activeSearchState,
    filterTokens,
    filterFreeText,
    filterTagMatchMode,
    searchScope,
    searchRole,
    updateActiveSearchState,
    setFilterTokens,
    setFilterFreeText,
    setFilterTagMatchMode,
    setSearchScope,
    setSearchRole,
    focusSearchToken,
    setFocusSearchToken,
    openTabs,
    activeTabId,
    ensureTabOpen,
    openChatInReader,
    openAllChats,
    handleActivateTab,
    handleDuplicateTab,
    closeTabs,
    closeTab,
    handleCloseTabsToRight,
    handleCloseTabsToLeft,
    handleCloseOtherTabs,
  };
}
