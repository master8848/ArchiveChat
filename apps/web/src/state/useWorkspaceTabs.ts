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
 *   page tabs present when those screens are active, and ensures a search tab
 *   exists when viewing chats.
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
  TagMatchMode,
  WorkspaceTab,
} from '../types/vault';
import {
  resolveWorkspaceTabShortcut,
  workspaceTabId,
} from '../components/workspace/WorkspaceTabBar';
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

export function useWorkspaceTabs({
  activeScreen,
  selectedChatId,
  chats,
  vaultLoading,
}: {
  activeScreen: ScreenId;
  selectedChatId: string | null;
  chats: Chat[];
  vaultLoading: boolean;
}) {
  const navigate = useNavigate();

  const [openTabIds, setOpenTabIds] = useState<string[]>(readStoredOpenTabs);

  // Workspace page tabs: each Search tab owns an independent filter state.
  const [searchTabs, setSearchTabs] = useState<Record<string, SearchTabEntry>>(() => ({
    [SEARCH_TAB_ID]: {
      id: SEARCH_TAB_ID,
      title: 'Search',
      state: createDefaultSearchState(),
    },
  }));
  const [pageTabOrder, setPageTabOrder] = useState<string[]>([SEARCH_TAB_ID]);
  const [activeSearchTabId, setActiveSearchTabId] = useState<string>(SEARCH_TAB_ID);
  const searchTabSeqRef = useRef(2);
  const searchTabIdsInOrder = pageTabOrder.filter((id) => Boolean(searchTabs[id]));
  const resolvedActiveSearchTabId = searchTabs[activeSearchTabId]
    ? activeSearchTabId
    : searchTabIdsInOrder[0] ?? null;
  const activeSearchState = resolvedActiveSearchTabId
    ? searchTabs[resolvedActiveSearchTabId]?.state ?? EMPTY_SEARCH_STATE
    : EMPTY_SEARCH_STATE;
  const filterTokens = activeSearchState.tokens;
  const filterFreeText = activeSearchState.freeText;
  const filterTagMatchMode = activeSearchState.tagMatchMode;
  const searchScope = activeSearchState.searchScope;
  const searchRole = activeSearchState.searchRole;

  const updateActiveSearchState = (patch: Partial<SearchTabState>) => {
    const targetId = resolvedActiveSearchTabId ?? SEARCH_TAB_ID;
    setSearchTabs((prev) => {
      const existing = prev[targetId];
      if (!existing) {
        return {
          ...prev,
          [targetId]: {
            id: targetId,
            title: 'Search',
            state: { ...createDefaultSearchState(), ...patch },
          },
        };
      }
      return {
        ...prev,
        [targetId]: { ...existing, state: { ...existing.state, ...patch } },
      };
    });
    if (!resolvedActiveSearchTabId) {
      setPageTabOrder((prev) => (prev.includes(targetId) ? prev : [...prev, targetId]));
      setActiveSearchTabId(targetId);
    }
  };

  const setFilterTokens = (next: ParsedFilterToken[]) =>
    updateActiveSearchState({ tokens: next });
  const setFilterFreeText = (next: string) => updateActiveSearchState({ freeText: next });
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
    if (activeScreen === 'lists') return LISTS_TAB_ID;
    if (activeScreen === 'import') return IMPORT_TAB_ID;
    if (activeScreen === 'chats') return selectedChatId ?? resolvedActiveSearchTabId;
    return null;
  }, [activeScreen, selectedChatId, resolvedActiveSearchTabId]);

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

  useEffect(() => {
    if (activeScreen !== 'chats' || selectedChatId) return;
    if (resolvedActiveSearchTabId) return;
    setSearchTabs((prev) => ({
      ...prev,
      [SEARCH_TAB_ID]: {
        id: SEARCH_TAB_ID,
        title: 'Search',
        state: createDefaultSearchState(),
      },
    }));
    setPageTabOrder((prev) =>
      prev.includes(SEARCH_TAB_ID) ? prev : [SEARCH_TAB_ID, ...prev]
    );
    setActiveSearchTabId(SEARCH_TAB_ID);
  }, [activeScreen, selectedChatId, resolvedActiveSearchTabId]);

  const ensureTabOpen = (chatId: string) => {
    setOpenTabIds((prev) =>
      prev.includes(chatId) ? prev : [...prev, chatId]
    );
  };

  const openChatInReader = (chatId: string, messageId?: string) => {
    ensureTabOpen(chatId);
    void navigate({
      to: '/chats/$chatId',
      params: { chatId },
      search: messageId ? { message: messageId } : {},
    });
  };


  const openAllChats = (focusSearch = false) => {
    if (resolvedActiveSearchTabId) {
      setActiveSearchTabId(resolvedActiveSearchTabId);
    } else {
      setSearchTabs((prev) => ({
        ...prev,
        [SEARCH_TAB_ID]: {
          id: SEARCH_TAB_ID,
          title: 'Search',
          state: createDefaultSearchState(),
        },
      }));
      setPageTabOrder((prev) =>
        prev.includes(SEARCH_TAB_ID) ? prev : [SEARCH_TAB_ID, ...prev]
      );
      setActiveSearchTabId(SEARCH_TAB_ID);
    }
    void navigate({ to: '/chats', search: {} });
    if (focusSearch) setFocusSearchToken((t) => t + 1);
  };

  const handleActivateTab = (tabId: string) => {
    if (tabId === activeTabId) return;
    if (tabId === LISTS_TAB_ID) {
      setPageTabOrder((prev) =>
        prev.includes(LISTS_TAB_ID) ? prev : [...prev, LISTS_TAB_ID]
      );
      void navigate({ to: '/lists' });
      return;
    }
    if (tabId === IMPORT_TAB_ID) {
      setPageTabOrder((prev) =>
        prev.includes(IMPORT_TAB_ID) ? prev : [...prev, IMPORT_TAB_ID]
      );
      void navigate({ to: '/import' });
      return;
    }
    if (searchTabs[tabId]) {
      setActiveSearchTabId(tabId);
      void navigate({ to: '/chats', search: {} });
      return;
    }
    void navigate({ to: '/chats/$chatId', params: { chatId: tabId }, search: {} });
  };

  const handleDuplicateTab = (tabId: string) => {
    const entry = searchTabs[tabId];
    if (!entry) return;
    const seq = searchTabSeqRef.current++;
    const newId = `${SEARCH_TAB_ID}-${seq}`;
    setSearchTabs((prev) => ({
      ...prev,
      [newId]: {
        id: newId,
        title: `Search ${seq}`,
        state: cloneSearchState(entry.state),
      },
    }));
    setPageTabOrder((prev) => {
      const sourceIndex = prev.indexOf(tabId);
      if (sourceIndex === -1) return [...prev, newId];
      return [...prev.slice(0, sourceIndex + 1), newId, ...prev.slice(sourceIndex + 1)];
    });
    setActiveSearchTabId(newId);
    void navigate({ to: '/chats', search: {} });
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

    if (!activeTabId || !closeSet.has(activeTabId)) return;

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
      setSearchTabs((prev) => ({
        ...prev,
        [SEARCH_TAB_ID]: {
          id: SEARCH_TAB_ID,
          title: 'Search',
          state: createDefaultSearchState(),
        },
      }));
      setPageTabOrder((prev) =>
        prev.includes(SEARCH_TAB_ID) ? prev : [SEARCH_TAB_ID, ...prev]
      );
      setActiveSearchTabId(SEARCH_TAB_ID);
    } else {
      setActiveSearchTabId(remainingSearchId);
    }
    void navigate({ to: '/chats', search: {} });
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

  useEffect(() => {
    const onWorkspaceShortcut = (event: KeyboardEvent) => {
      const shortcut = resolveWorkspaceTabShortcut(event, openTabs, activeTabId);
      if (!shortcut) return;
      if (shortcut.type === 'close') {
        event.preventDefault();
        closeTab(shortcut.tabId);
        return;
      }
      event.preventDefault();
      handleActivateTab(shortcut.tabId);
    };
    window.addEventListener('keydown', onWorkspaceShortcut);
    return () => window.removeEventListener('keydown', onWorkspaceShortcut);
  });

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
