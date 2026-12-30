import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate, useRouterState } from '@tanstack/react-router';
import type { FolderCleanupScope } from '../components/layout/SidebarBrowser';
import {
  resolveWorkspaceTabShortcut,
  workspaceTabId,
} from '../components/workspace/WorkspaceTabBar';
import {
  downloadBlob,
  exportSessionFile,
  getUiPreferences,
  jobsEventsUrl,
  saveUiPreferences,
} from '../api/client';
import {
  createLibraryProject,
  deleteLibraryMessage,
  deleteLibraryProject,
  deleteLibraryProvider,
  deleteLibrarySession,
  deleteLibrarySessions,
  pruneLibraryMessageParts,
  pruneLibraryParts,
  updateLibraryProject,
  updateLibrarySession,
} from '../api/library';
import {
  applyMetadataToChat,
  decodeChatId,
  mapSessionDetailToMessages,
  useLibrarySearch,
  useSessionDetail,
  useSessionMetadataFor,
  useLists,
  useVault,
  useVaultActions,
  vaultKeys,
} from './vault';
import type {
  AccentColor,
  Chat,
  ChatLayoutMode,
  ConfirmOptions,
  ConfirmDialogConfig,
  ParsedFilterToken,
  Part,
  PartClass,
  RailSide,
  SavedList,
  ScreenId,
  SearchRole,
  SearchScope,
  SearchTabState,
  SettingsTabId,
  SidebarTabId,
  SmartList,
  SnackbarItem,
  SourcePlatform,
  TagMatchMode,
  ThemeMode,
  ThemePreset,
  ThemeRadius,
  WorkspaceTab,
} from '../types/vault';
import type { LibraryPruneClass, LibraryPruneScope } from '../types/library';
import {
  formatBytes,
  isFilterDraftText,
  isPlaceholderTitle,
  titleFromMessages,
} from '../utils/format';
import {
  ACCENT_COLOR_VALUES,
  DEFAULT_ACCENT_COLOR,
  DEFAULT_THEME_PRESET,
  THEME_PRESET_VALUES,
} from '../../shared/appearance';

type CleanupClass =
  | 'thinking'
  | 'tool_call'
  | 'tool_output'
  | 'all_tools'
  | 'subagent_detail'
  | 'subagent_clear';

function cleanupClassForPart(partClass: PartClass): CleanupClass | null {
  if (partClass === 'thinking') return 'thinking';
  if (partClass === 'tool_call') return 'tool_call';
  if (partClass === 'tool_output') return 'tool_output';
  return null;
}

function pruneClassesForClass(targetClass: CleanupClass): LibraryPruneClass[] {
  if (targetClass === 'thinking') return ['thinking'];
  if (targetClass === 'tool_call') return ['tool_call'];
  if (targetClass === 'tool_output') return ['tool_output'];
  if (targetClass === 'subagent_detail') return ['subagent_detail'];
  if (targetClass === 'subagent_clear') return ['subagent_clear'];
  return ['tool_call', 'tool_output'];
}

function pruneClassLabel(classes: LibraryPruneClass[]): string {
  if (classes.includes('subagent_clear')) return 'subagent contents';
  if (classes.includes('subagent_detail')) return 'subagent tools & thinking';
  if (classes.length === 1) {
    if (classes[0] === 'thinking') return 'thinking blocks';
    if (classes[0] === 'tool_call') return 'tool calls';
    return 'tool outputs';
  }
  return 'tool blocks';
}

function screenForPathname(pathname: string): ScreenId {
  if (pathname === '/lists' || pathname.startsWith('/lists/')) return 'lists';
  if (pathname === '/import' || pathname.startsWith('/import/')) return 'import';
  if (pathname === '/storage' || pathname.startsWith('/storage/')) return 'storage';
  if (pathname === '/settings' || pathname.startsWith('/settings/')) return 'settings';
  return 'chats';
}

const SETTINGS_TABS: SettingsTabId[] = ['general', 'storage', 'export'];
const THEME_MODE_STORAGE_KEY = 'ocv.theme';
const THEME_PRESET_STORAGE_KEY = 'ocv.themePreset';
const ACCENT_STORAGE_KEY = 'ocv.accent';
const THEME_RADIUS_STORAGE_KEY = 'ocv.themeRadius';
const RAIL_SIDE_STORAGE_KEY = 'ocv.railSide';
const CHAT_LAYOUT_STORAGE_KEY = 'ocv.chatLayout';
const CHAT_LAYOUT_FLIPPED_KEY = 'ocv.chatLayout.alignedDefault';
const OPEN_TABS_STORAGE_KEY = 'cv.workspaceTabs';
const SEARCH_TAB_ID = 'page:search';
const LISTS_TAB_ID = 'page:lists';
const IMPORT_TAB_ID = 'page:import';

interface SearchTabEntry {
  id: string;
  title: string;
  state: SearchTabState;
}

function createDefaultSearchState(): SearchTabState {
  return {
    tokens: [],
    freeText: '',
    tagMatchMode: 'all',
    searchScope: 'all',
    searchRole: 'all',
  };
}

function cloneSearchState(state: SearchTabState): SearchTabState {
  return {
    ...state,
    tokens: state.tokens.map((token) => ({ ...token })),
  };
}

const EMPTY_SEARCH_STATE: SearchTabState = createDefaultSearchState();
const THEME_RADIUS_VALUES: Record<ThemeRadius, string> = {
  sharp: '0rem',
  small: '0.45rem',
  medium: '0.625rem',
  large: '0.8rem',
};

function readStoredThemeMode(): ThemeMode {
  try {
    const stored = window.localStorage.getItem(THEME_MODE_STORAGE_KEY);
    return stored === 'light' || stored === 'dark' ? stored : 'dark';
  } catch {
    return 'dark';
  }
}

function readStoredThemePreset(): ThemePreset {
  try {
    const stored = window.localStorage.getItem(THEME_PRESET_STORAGE_KEY);
    return stored && (THEME_PRESET_VALUES as readonly string[]).includes(stored)
      ? (stored as ThemePreset)
      : DEFAULT_THEME_PRESET;
  } catch {
    return DEFAULT_THEME_PRESET;
  }
}

function readStoredAccent(): AccentColor {
  try {
    const stored = window.localStorage.getItem(ACCENT_STORAGE_KEY);
    return stored && (ACCENT_COLOR_VALUES as readonly string[]).includes(stored)
      ? (stored as AccentColor)
      : DEFAULT_ACCENT_COLOR;
  } catch {
    return DEFAULT_ACCENT_COLOR;
  }
}

function readStoredThemeRadius(): ThemeRadius {
  try {
    const stored = window.localStorage.getItem(THEME_RADIUS_STORAGE_KEY);
    return stored && stored in THEME_RADIUS_VALUES
      ? (stored as ThemeRadius)
      : 'small';
  } catch {
    return 'small';
  }
}

function readStoredRailSide(): RailSide {
  try {
    return window.localStorage.getItem(RAIL_SIDE_STORAGE_KEY) === 'right'
      ? 'right'
      : 'left';
  } catch {
    return 'left';
  }
}

let flippedChatLayoutOnRead = false;

function readStoredChatLayout(): ChatLayoutMode {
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

function readStoredOpenTabs(): string[] {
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

function useAppControllerState() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const location = useRouterState({ select: (s) => s.location });
  const selectedChatId = useRouterState({
    select: (s) => {
      const last = s.matches[s.matches.length - 1];
      const params = last?.params as { chatId?: unknown } | undefined;
      const chatId = params?.chatId;
      return typeof chatId === 'string' && chatId ? chatId : null;
    },
  });
  const highlightMessageId = useRouterState({
    select: (s) => {
      const last = s.matches[s.matches.length - 1];
      const message = (last?.search as { message?: unknown } | undefined)?.message;
      return typeof message === 'string' && message ? message : null;
    },
  });
  const routeSettingsTab = useRouterState({
    select: (s) => {
      const last = s.matches[s.matches.length - 1];
      const tab = (last?.search as { tab?: unknown } | undefined)?.tab;
      return typeof tab === 'string' && (SETTINGS_TABS as string[]).includes(tab)
        ? (tab as SettingsTabId)
        : null;
    },
  });

  const activeScreen = screenForPathname(location.pathname);
  const settingsTab: SettingsTabId = routeSettingsTab ?? 'general';

  const [theme, setTheme] = useState<ThemeMode>(readStoredThemeMode);
  const [themePreset, setThemePreset] = useState<ThemePreset>(readStoredThemePreset);
  const [accent, setAccent] = useState<AccentColor>(readStoredAccent);
  const [themeRadius, setThemeRadius] = useState<ThemeRadius>(readStoredThemeRadius);
  const [railSide, setRailSide] = useState<RailSide>(readStoredRailSide);
  const [chatLayout, setChatLayout] = useState<ChatLayoutMode>(readStoredChatLayout);
  const [prefsHydrated, setPrefsHydrated] = useState(false);
  const [drawerExpanded, setDrawerExpanded] = useState(true);
  const [sidebarTab, setSidebarTab] = useState<SidebarTabId>('sources');
  const [openInspectorToken, setOpenInspectorToken] = useState(0);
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
  const [commandOpen, setCommandOpen] = useState(false);

  const [confirmConfig, setConfirmConfig] = useState<ConfirmDialogConfig | null>(null);
  const confirmResolverRef = useRef<((confirmed: boolean) => void) | null>(null);
  const [snackbar, setSnackbar] = useState<SnackbarItem | null>(null);
  const snackTimerRef = useRef<number | null>(null);

  const cancelConfirm = useCallback(() => {
    const resolve = confirmResolverRef.current;
    confirmResolverRef.current = null;
    setConfirmConfig(null);
    resolve?.(false);
  }, []);

  const confirm = useCallback((options: ConfirmOptions): Promise<boolean> => {
    return new Promise((resolve) => {
      confirmResolverRef.current?.(false);
      confirmResolverRef.current = resolve;
      setConfirmConfig({
        title: options.title,
        description: options.description,
        detailNote: options.detailNote,
        confirmLabel: options.confirmLabel ?? 'Confirm',
        destructive: options.destructive,
        onConfirm: () => {
          const pending = confirmResolverRef.current;
          confirmResolverRef.current = null;
          pending?.(true);
        },
      });
    });
  }, []);

  const showSnackbar = useCallback(
    (message: string, actionLabel?: string, onAction?: () => void) => {
      if (snackTimerRef.current) {
        window.clearTimeout(snackTimerRef.current);
      }
      setSnackbar({
        id: String(Date.now()),
        message,
        actionLabel,
        onAction,
      });
      snackTimerRef.current = window.setTimeout(() => {
        setSnackbar(null);
      }, 4500);
    },
    []
  );

  useEffect(() => {
    return () => {
      if (snackTimerRef.current) {
        window.clearTimeout(snackTimerRef.current);
      }
    };
  }, []);

  const vault = useVault();
  const actions = useVaultActions();
  const lists = useLists();
  const savedLists = lists.savedLists;
  const smartLists = lists.smartLists;

  const detailQuery = useSessionDetail(selectedChatId);
  const metadataQuery = useSessionMetadataFor(selectedChatId);

  const [detailCache, setDetailCache] = useState<
    Record<string, ReturnType<typeof mapSessionDetailToMessages>>
  >({});

  useEffect(() => {
    if (!selectedChatId || !detailQuery.data) return;
    const mapped = mapSessionDetailToMessages(detailQuery.data);
    setDetailCache((prev) => ({
      ...prev,
      [selectedChatId]: mapped,
    }));
  }, [selectedChatId, detailQuery.data]);

  const chats = useMemo(
    () =>
      vault.chats.map((chat) => {
        let next = chat;
        if (selectedChatId === chat.chat_id && metadataQuery.data) {
          next = applyMetadataToChat(next, metadataQuery.data);
        }
        const cached = detailCache[chat.chat_id];
        if (cached) {
          const fallbackTitle = isPlaceholderTitle(next.title)
            ? titleFromMessages(cached.messages)
            : null;
          next = {
            ...next,
            ...(fallbackTitle ? { title: fallbackTitle } : {}),
            ...(next.size_bytes === undefined ? { size_bytes: cached.sizeBytes } : {}),
            messages: cached.messages,
            has_ascii: cached.hasAscii || next.has_ascii,
            ascii_ratio: cached.hasAscii ? cached.asciiRatio : next.ascii_ratio,
          };
        }
        return next;
      }),
    [vault.chats, selectedChatId, metadataQuery.data, detailCache]
  );

  useEffect(() => {
    if (!selectedChatId) return;
    setOpenTabIds((prev) =>
      prev.includes(selectedChatId) ? prev : [...prev, selectedChatId]
    );
  }, [selectedChatId]);

  useEffect(() => {
    if (vault.loading) return;
    const known = new Set(vault.chats.map((chat) => chat.chat_id));
    setOpenTabIds((prev) => {
      const next = prev.filter((id) => known.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [vault.loading, vault.chats]);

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

  const librarySearch = useLibrarySearch({
    sourceId: vault.activeSourceId,
    query: isFilterDraftText(filterFreeText) ? '' : filterFreeText,
    tokens: filterTokens,
    tagMatchMode: filterTagMatchMode,
    searchScope,
    role: searchRole,
    enabled: activeScreen === 'chats' && !selectedChatId,
    projects: vault.projects,
  });

  const invalidateLibraryData = useCallback(
    (detail?: { sourceId: string | null; sessionId: string }) => {
      void queryClient.invalidateQueries({ queryKey: ['vault'] });
      for (const key of ['projects', 'sessions', 'chats', 'library-stats']) {
        void queryClient.invalidateQueries({ queryKey: [key] });
      }
      if (detail) {
        void queryClient.invalidateQueries({
          queryKey: vaultKeys.detail(detail.sourceId, detail.sessionId),
        });
        void queryClient.invalidateQueries({
          queryKey: vaultKeys.metadata(detail.sourceId, detail.sessionId),
        });
      }
    },
    [queryClient]
  );

  const invalidateAfterBackgroundJob = useCallback(() => {
    invalidateLibraryData();
    for (const key of ['jobs', 'imports', 'archives', 'config', 'cleanup-transforms']) {
      void queryClient.invalidateQueries({ queryKey: [key] });
    }
    void queryClient.invalidateQueries({ queryKey: ['vault', 'saved-lists'] });
    void queryClient.invalidateQueries({ queryKey: ['vault', 'smart-lists'] });
  }, [invalidateLibraryData, queryClient]);

  useEffect(() => {
    if (typeof EventSource === 'undefined') return;
    let source: EventSource | null = null;
    try {
      source = new EventSource(jobsEventsUrl());
      const handleJob = (event: Event) => {
        try {
          const data = JSON.parse((event as MessageEvent).data) as { job?: { status?: string } };
          const status = data?.job?.status;
          if (!status) return;
          if (['completed', 'failed', 'canceled', 'stalled'].includes(status)) {
            invalidateAfterBackgroundJob();
          } else {
            void queryClient.invalidateQueries({ queryKey: ['jobs'] });
          }
        } catch {
          /* ignore malformed events */
        }
      };
      source.addEventListener('job', handleJob);
      source.onerror = () => {
        /* polling in Jobs tab remains available */
      };
    } catch {
      source = null;
    }
    return () => {
      source?.close();
    };
  }, [invalidateAfterBackgroundJob, queryClient]);

  const resolveProjectByName = useCallback(
    (name: string) => vault.projects.find((project) => project.name === name) ?? null,
    [vault.projects]
  );

  const sessionIdsForChatIds = useCallback((chatIds: string[]) => {
    const ids = new Set<string>();
    for (const chatId of chatIds) {
      const { sessionId } = decodeChatId(chatId);
      if (sessionId) ids.add(sessionId);
    }
    return Array.from(ids);
  }, []);

  useEffect(() => {
    let cancelled = false;
    void getUiPreferences()
      .then((prefs) => {
        if (cancelled || !prefs) return;
        if (prefs.theme === 'light' || prefs.theme === 'dark') {
          setTheme(prefs.theme);
        }
        if (
          typeof prefs.themePreset === 'string' &&
          (THEME_PRESET_VALUES as readonly string[]).includes(prefs.themePreset)
        ) {
          setThemePreset(prefs.themePreset);
        }
        if (
          typeof prefs.accent === 'string' &&
          (ACCENT_COLOR_VALUES as readonly string[]).includes(prefs.accent)
        ) {
          setAccent(prefs.accent);
        }
        if (
          typeof prefs.themeRadius === 'string' &&
          prefs.themeRadius in THEME_RADIUS_VALUES
        ) {
          setThemeRadius(prefs.themeRadius);
        }
        if (prefs.railSide === 'left' || prefs.railSide === 'right') {
          setRailSide(prefs.railSide);
        }
        if (prefs.chatLayout === 'stacked' || prefs.chatLayout === 'aligned') {
          if (!(flippedChatLayoutOnRead && prefs.chatLayout === 'stacked')) {
            setChatLayout(prefs.chatLayout);
          }
        }
      })
      .catch(() => {
        /* preferences endpoint unavailable; fall back to local storage */
      })
      .finally(() => {
        if (!cancelled) setPrefsHydrated(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('dark', theme === 'dark');
    root.dataset.themePreset = themePreset;
    root.dataset.accent = accent;
    root.style.colorScheme = theme;
    root.style.setProperty('--radius', THEME_RADIUS_VALUES[themeRadius]);
    try {
      window.localStorage.setItem(THEME_MODE_STORAGE_KEY, theme);
      window.localStorage.setItem(THEME_PRESET_STORAGE_KEY, themePreset);
      window.localStorage.setItem(ACCENT_STORAGE_KEY, accent);
      window.localStorage.setItem(THEME_RADIUS_STORAGE_KEY, themeRadius);
      window.localStorage.setItem(RAIL_SIDE_STORAGE_KEY, railSide);
      window.localStorage.setItem(CHAT_LAYOUT_STORAGE_KEY, chatLayout);
    } catch {
      /* localStorage unavailable */
    }
  }, [theme, themePreset, accent, themeRadius, railSide, chatLayout]);

  useEffect(() => {
    if (!prefsHydrated) return;
    void saveUiPreferences({
      theme,
      themePreset,
      accent,
      themeRadius,
      railSide,
      chatLayout,
    }).catch(() => {
      /* keep local storage already updated */
    });
  }, [prefsHydrated, theme, themePreset, accent, themeRadius, railSide, chatLayout]);

  useEffect(() => {
    if (vault.error) {
      showSnackbar(`Failed to load conversations: ${vault.error}`);
    }
  }, [vault.error, showSnackbar]);

  useEffect(() => {
    if (detailQuery.error) {
      const message =
        detailQuery.error instanceof Error
          ? detailQuery.error.message
          : String(detailQuery.error);
      showSnackbar(`Failed to load conversation: ${message}`);
    }
  }, [detailQuery.error, showSnackbar]);

  useEffect(() => {
    const onGlobalKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setCommandOpen(false);
        void navigate({ to: '/chats', search: {} });
        setFocusSearchToken((t) => t + 1);
      } else if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onGlobalKey);
    return () => window.removeEventListener('keydown', onGlobalKey);
  }, [navigate]);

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

  const handleOpenChatWithDetails = (chatId: string) => {
    ensureTabOpen(chatId);
    void navigate({ to: '/chats/$chatId', params: { chatId }, search: {} });
    setOpenInspectorToken((t) => t + 1);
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

  const handleSwitchSource = (sourceId: string) => {
    if (sourceId === vault.activeSourceId) return;
    vault.setActiveSourceId(sourceId);
    setDetailCache({});
    setOpenTabIds([]);
    if (selectedChatId) void navigate({ to: '/chats', search: {} });
    showSnackbar('Switched source');
  };

  const handleFilterByTag = (tag: string) => {
    setFilterTokens([{ key: 'tag', value: tag }]);
    setFilterFreeText('');
    void navigate({ to: '/chats', search: {} });
    setFocusSearchToken((t) => t + 1);
  };

  const handleFilterByImport = (importId: string) => {
    setFilterTokens([{ key: 'import', value: importId }]);
    setFilterFreeText('');
    void navigate({ to: '/chats', search: {} });
    setFocusSearchToken((t) => t + 1);
  };

  const handleToggleHidden = async (chatId: string) => {
    const chat = chats.find((c) => c.chat_id === chatId);
    if (!chat) return;
    const nextHidden = !chat.hidden;
    try {
      await actions.updateMetadata(chatId, { hidden: nextHidden });
      showSnackbar(
        nextHidden
          ? 'Hidden from default list (use is:hidden to view)'
          : 'Conversation is visible again'
      );
    } catch (error) {
      showSnackbar(`Could not update visibility: ${(error as Error).message}`);
    }
  };

  const handleRenameProject = async (
    oldName: string,
    newName: string,
    projectId?: string
  ) => {
    const targetId = projectId ?? resolveProjectByName(oldName)?.id ?? oldName;
    try {
      await updateLibraryProject(targetId, { name: newName });
      invalidateLibraryData();
      showSnackbar(`Renamed folder "${oldName}" to "${newName}"`);
    } catch (error) {
      showSnackbar(`Could not rename folder: ${(error as Error).message}`);
    }
  };

  const handleRenameChat = async (chatId: string, nextTitle: string) => {
    const { sourceId, sessionId } = decodeChatId(chatId);
    try {
      await updateLibrarySession(sessionId, { title: nextTitle });
      invalidateLibraryData({ sourceId, sessionId });
      showSnackbar('Updated chat title');
    } catch (error) {
      showSnackbar(`Could not rename chat: ${(error as Error).message}`);
    }
  };

  const handleUpdateChatTags = async (chatId: string, nextTags: string[]) => {
    try {
      await actions.updateMetadata(chatId, { tags: nextTags });
    } catch (error) {
      showSnackbar(`Could not update tags: ${(error as Error).message}`);
    }
  };

  const handleUpdateChatNote = async (chatId: string, nextNote: string) => {
    try {
      await actions.updateMetadata(chatId, { note: nextNote || null });
      showSnackbar(nextNote ? 'Saved note' : 'Cleared note');
    } catch (error) {
      showSnackbar(`Could not save note: ${(error as Error).message}`);
    }
  };

  const handleCopyText = (text: string, label: string) => {
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text).catch(() => {});
    }
    showSnackbar(label);
  };

  const handleSaveSmartList = async (name: string) => {
    try {
      await lists.createSmart({
        name,
        tokens: filterTokens,
        freeText: filterFreeText,
        includeCold: false,
        tagMatchMode: filterTagMatchMode,
      });
      showSnackbar(`Saved search "${name}"`);
    } catch (error) {
      showSnackbar(`Could not save search: ${(error as Error).message}`);
    }
  };

  const handleApplySmartList = (list: SmartList) => {
    setFilterTokens(list.tokens);
    setFilterFreeText(list.freeText);
    setFilterTagMatchMode(list.tagMatchMode);
    setSearchScope('all');
    setSearchRole('all');
    void navigate({ to: '/chats', search: {} });
    setFocusSearchToken((t) => t + 1);
  };

  const handleTogglePinSmartList = async (smartId: string) => {
    const list = smartLists.find((item) => item.smart_id === smartId);
    if (!list) return;
    const nextPinned = !list.pinned;
    try {
      await lists.updateSmart(smartId, { pinned: nextPinned });
      showSnackbar(
        nextPinned
          ? `Pinned "${list.name}" to sidebar`
          : `Unpinned "${list.name}" from sidebar`
      );
    } catch (error) {
      showSnackbar(`Could not update saved search: ${(error as Error).message}`);
    }
  };

  const handleDeleteSmartList = async (smartId: string) => {
    const target = smartLists.find((l) => l.smart_id === smartId);
    try {
      await lists.deleteSmart(smartId);
      if (target) showSnackbar(`Deleted saved search "${target.name}"`);
    } catch (error) {
      showSnackbar(`Could not delete saved search: ${(error as Error).message}`);
    }
  };

  const setSettingsTab = (tab: SettingsTabId) => {
    void navigate({ to: '/settings', search: { tab } });
  };

  const handleSelectScreen = (screen: ScreenId) => {
    if (screen === 'storage') {
      void navigate({ to: '/settings', search: { tab: 'storage' } });
      return;
    }
    if (screen === 'settings') {
      void navigate({ to: '/settings', search: { tab: settingsTab } });
      return;
    }
    if (screen === 'lists') {
      setPageTabOrder((prev) =>
        prev.includes(LISTS_TAB_ID) ? prev : [...prev, LISTS_TAB_ID]
      );
      void navigate({ to: '/lists' });
      return;
    }
    if (screen === 'import') {
      setPageTabOrder((prev) =>
        prev.includes(IMPORT_TAB_ID) ? prev : [...prev, IMPORT_TAB_ID]
      );
      void navigate({ to: '/import' });
      return;
    }
    openAllChats(false);
  };

  const handleEditPartContent = (
    chatId: string,
    messageId: string,
    partId: string,
    nextContent: string
  ) => {
    const existing = detailCache[chatId];
    if (!existing) {
      showSnackbar('Open the conversation before editing');
      return;
    }
    const encoder = new TextEncoder();
    const newRawBytes = Math.max(1, encoder.encode(nextContent).length);
    setDetailCache((prev) => {
      const entry = prev[chatId];
      if (!entry) return prev;
      return {
        ...prev,
        [chatId]: {
          ...entry,
          messages: entry.messages.map((m) =>
            m.message_id !== messageId
              ? m
              : {
                  ...m,
                  parts: m.parts.map((p) =>
                    p.part_id !== partId
                      ? p
                      : {
                          ...p,
                          content: nextContent,
                          raw_bytes: newRawBytes,
                          compressed_bytes: newRawBytes,
                        }
                  ),
                }
          ),
        },
      };
    });
    showSnackbar('Saved edit for this view (source remains read-only)');
  };

  const handleMoveChatsToProject = async (
    chatIds: string[],
    targetProject: string,
    _targetSource?: SourcePlatform,
    targetProjectId?: string,
    targetWorktree?: string
  ) => {
    const project = targetProjectId
      ? vault.projects.find((item) => item.id === targetProjectId) ?? null
      : resolveProjectByName(targetProject);
    const projectId = targetProjectId ?? project?.id;
    const worktree = targetWorktree ?? project?.worktree;
    try {
      for (const chatId of chatIds) {
        const { sessionId } = decodeChatId(chatId);
        await updateLibrarySession(sessionId, {
          projectName: targetProject,
          ...(projectId ? { projectId } : {}),
          ...(worktree ? { worktree } : {}),
        });
      }
      invalidateLibraryData();
      showSnackbar(
        `Moved ${chatIds.length} ${chatIds.length === 1 ? 'chat' : 'chats'} to ${targetProject}`
      );
    } catch (error) {
      invalidateLibraryData();
      showSnackbar(`Could not move chats: ${(error as Error).message}`);
    }
  };

  const handleMoveChatToTag = async (
    chatId: string,
    fromTag: string,
    toTag: string
  ) => {
    const chat = chats.find((c) => c.chat_id === chatId);
    if (!chat) return;
    const nextTags = chat.import_tags.filter((t) => t !== fromTag);
    if (!nextTags.includes(toTag)) nextTags.push(toTag);
    try {
      await actions.updateMetadata(chatId, { tags: nextTags });
      showSnackbar(`Moved chat tag from ${fromTag} to ${toTag}`);
    } catch (error) {
      showSnackbar(`Could not update tag: ${(error as Error).message}`);
    }
  };

  const handleCreateList = async (name: string, parentId?: string | null) => {
    try {
      await lists.createList(name, parentId ?? null);
      showSnackbar(`Created list "${name}"`);
    } catch (error) {
      showSnackbar(`Could not create list: ${(error as Error).message}`);
    }
  };

  const handleAddChatsToList = async (listId: string, chatIds: string[]) => {
    const listName = savedLists.find((item) => item.list_id === listId)?.name ?? 'list';
    try {
      let added = 0;
      for (const chatId of chatIds) {
        const chat = chats.find((item) => item.chat_id === chatId);
        if (!chat) continue;
        await lists.addItem(listId, {
          kind: 'chat',
          chatId,
          label: chat.title,
        });
        added += 1;
      }
      showSnackbar(`Added ${added} ${added === 1 ? 'chat' : 'chats'} to "${listName}"`);
    } catch (error) {
      showSnackbar(`Could not add chats to list: ${(error as Error).message}`);
    }
  };

  const handleCreateListWithChats = async (name: string, chatIds: string[]) => {
    try {
      const created = await lists.createList(name);
      let added = 0;
      for (const chatId of chatIds) {
        const chat = chats.find((item) => item.chat_id === chatId);
        if (!chat) continue;
        await lists.addItem(created.list_id, {
          kind: 'chat',
          chatId,
          label: chat.title,
        });
        added += 1;
      }
      showSnackbar(`Created list "${name}" with ${added} ${added === 1 ? 'chat' : 'chats'}`);
    } catch (error) {
      showSnackbar(`Could not create list: ${(error as Error).message}`);
    }
  };

  const handleTogglePinList = async (listId: string) => {
    const list = savedLists.find((item) => item.list_id === listId);
    if (!list) return;
    const nextPinned = !list.pinned;
    try {
      await lists.updateList(listId, { pinned: nextPinned });
      showSnackbar(
        nextPinned
          ? `Pinned "${list.name}" to sidebar`
          : `Unpinned "${list.name}" from sidebar`
      );
    } catch (error) {
      showSnackbar(`Could not update list: ${(error as Error).message}`);
    }
  };

  const handleDeleteList = async (listId: string, deleteChats = false) => {
    const target = savedLists.find((l) => l.list_id === listId);
    const ok = await confirm({
      title: deleteChats
        ? `Delete list "${target?.name ?? listId}" and its chats?`
        : `Delete list "${target?.name ?? listId}"?`,
      description: deleteChats
        ? 'This removes the saved list and permanently deletes every chat referenced in it from the Library. This cannot be undone.'
        : 'This removes the saved list folder. The chats themselves are kept in the Library.',
      detailNote: target
        ? `${target.items.length} ${target.items.length === 1 ? 'item' : 'items'} in list`
        : undefined,
      confirmLabel: deleteChats ? 'Delete list and chats' : 'Delete list',
      destructive: true,
    });
    if (!ok) return;
    try {
      const result = await lists.deleteList(listId, deleteChats);
      if (result?.job?.id) {
        showSnackbar(
          deleteChats
            ? `Deleting list "${target?.name ?? ''}" and its chats in background`
            : `Deleting list "${target?.name ?? ''}" in background`,
        );
        void queryClient.invalidateQueries({ queryKey: ['jobs'] });
      } else if (target) {
        showSnackbar(`Deleted list "${target.name}"`);
      }
    } catch (error) {
      showSnackbar(`Could not delete list: ${(error as Error).message}`);
    }
  };

  const handleDeleteProviderChats = async (scope: FolderCleanupScope) => {
    if (!scope.source) return;
    const count = getFolderChatIds(scope).length;
    const label = scope.label;
    const ok = await confirm({
      title: `Delete all ${label} chats from the Library?`,
      description:
        'Permanently deletes every chat imported from this provider from the Library database. Vendor source files are not modified. This cannot be undone.',
      detailNote: `${count} ${count === 1 ? 'chat' : 'chats'} currently visible`,
      confirmLabel: 'Delete provider chats',
      destructive: true,
    });
    if (!ok) return;
    try {
      const result = await deleteLibraryProvider(scope.source);
      if (result?.job?.id) {
        showSnackbar(`Deleting ${label} chats in background`);
        void queryClient.invalidateQueries({ queryKey: ['jobs'] });
      } else {
        showSnackbar(`Deleted ${label} chats`);
        invalidateAfterBackgroundJob();
      }
    } catch (error) {
      showSnackbar(`Could not delete ${label} chats: ${(error as Error).message}`);
    }
  };

  const performDeleteFolderChats = async (scope: FolderCleanupScope, chatIds: string[]) => {
    try {
      const sessionIds = sessionIdsForChatIds(chatIds);
      const result = await deleteLibrarySessions(sessionIds);
      if (result?.job?.id) {
        showSnackbar(`Deleting chats in ${scope.label} in background`);
        void queryClient.invalidateQueries({ queryKey: ['jobs'] });
      } else {
        showSnackbar(`Deleted chats in ${scope.label}`);
        invalidateAfterBackgroundJob();
      }
    } catch (error) {
      showSnackbar(`Could not delete chats in ${scope.label}: ${(error as Error).message}`);
    }
  };

  const handleDeleteFolderChats = (scope: FolderCleanupScope) => {
    const chatIds = getFolderChatIds(scope);
    if (chatIds.length === 0) {
      showSnackbar(`No chats in ${scope.label}`);
      return;
    }
    setConfirmConfig({
      title: `Delete all chats in ${scope.label}?`,
      description:
        'Permanently deletes every chat in this folder from the Library copy. Vendor source files are not modified. This cannot be undone.',
      detailNote: `${chatIds.length} ${chatIds.length === 1 ? 'chat' : 'chats'} will be deleted`,
      confirmLabel: 'Delete all chats',
      destructive: true,
      onConfirm: () => {
        void performDeleteFolderChats(scope, chatIds);
      },
    });
  };

  const handleCreateProject = async (input: {
    name: string;
    parentId?: string | null;
    source?: SourcePlatform;
  }) => {
    const name = input.name.trim();
    if (!name) return;
    try {
      await createLibraryProject({
        name,
        parentId: input.parentId ?? null,
        worktree: name,
        source: input.source ?? null,
      });
      invalidateLibraryData();
      showSnackbar(
        input.parentId ? `Created subproject "${name}"` : `Created project "${name}"`,
      );
    } catch (error) {
      showSnackbar(`Could not create project: ${(error as Error).message}`);
    }
  };

  const performDeleteFolder = async (
    scope: FolderCleanupScope,
    projectId: string,
    mode: 'delete' | 'move',
    moveToProjectId: string | null,
  ) => {
    try {
      const response = await deleteLibraryProject(projectId, {
        mode,
        moveToProjectId,
        source: scope.source ?? null,
      });
      const result = response?.result ?? response ?? {};
      invalidateAfterBackgroundJob();
      if (mode === 'move') {
        const moved = Number(result.movedSessions ?? 0);
        showSnackbar(
          `Deleted folder "${scope.label}"${moved > 0 ? ` and moved ${moved} ${moved === 1 ? 'chat' : 'chats'}` : ''}`,
        );
      } else {
        const deleted = Number(result.deletedSessions ?? 0);
        showSnackbar(
          `Deleted folder "${scope.label}"${deleted > 0 ? ` and ${deleted} ${deleted === 1 ? 'chat' : 'chats'}` : ''}`,
        );
      }
    } catch (error) {
      showSnackbar(`Could not delete folder: ${(error as Error).message}`);
    }
  };

  const handleDeleteFolder = (scope: FolderCleanupScope) => {
    if (!scope.project) return;
    const project = scope.projectId
      ? vault.projects.find((item) => item.id === scope.projectId) ?? null
      : vault.projects.find((item) => item.name === scope.project) ?? null;
    const projectId = project?.id ?? scope.projectId ?? scope.project;
    const parent = project?.parentId
      ? vault.projects.find((item) => item.id === project.parentId) ?? null
      : null;
    const descendantIds = new Set<string>();
    if (project) {
      const pending = [project.id];
      while (pending.length) {
        const current = pending.shift() as string;
        for (const candidate of vault.projects) {
          if (candidate.parentId === current && !descendantIds.has(candidate.id)) {
            descendantIds.add(candidate.id);
            pending.push(candidate.id);
          }
        }
      }
    }
    const chatIds = getFolderChatIds(scope);
    const subfolders = descendantIds.size;
    const moveLabel = parent
      ? 'Move chats to parent folder'
      : 'Move chats to default folder';
    const moveDescription = parent
      ? `Chats inside this folder and its subfolders will be moved to "${parent.name}", then the folder will be deleted.`
      : 'Chats inside this folder and its subfolders will be moved to the default "No project" folder, then the folder will be deleted.';
    setConfirmConfig({
      title: `Delete folder "${scope.label}"?`,
      description:
        'Choose what should happen to the chats inside this folder and its subfolders.',
      detailNote: `${chatIds.length} ${chatIds.length === 1 ? 'chat' : 'chats'}${
        subfolders > 0
          ? ` · ${subfolders} ${subfolders === 1 ? 'subfolder' : 'subfolders'}`
          : ''
      }`,
      confirmLabel: 'Delete folder',
      destructive: true,
      options: [
        {
          id: 'delete-chats',
          label: 'Delete folder and all chats',
          description:
            'Permanently deletes the folder, its subfolders, and every chat inside. This cannot be undone.',
        },
        {
          id: 'move-chats',
          label: moveLabel,
          description: moveDescription,
        },
      ],
      defaultOptionId: 'delete-chats',
      onConfirm: (optionId) => {
        void performDeleteFolder(
          scope,
          projectId,
          optionId === 'move-chats' ? 'move' : 'delete',
          parent?.id ?? null,
        );
      },
    });
  };

  const handleRemoveListItem = async (listId: string, itemId: string) => {
    try {
      await lists.removeItem(listId, itemId);
    } catch (error) {
      showSnackbar(`Could not remove item: ${(error as Error).message}`);
    }
  };

  const handleAddToList = async (
    listId: string,
    item: {
      kind: 'chat' | 'message';
      chat_id: string;
      message_id?: string;
      label: string;
    }
  ) => {
    const listName = savedLists.find((l) => l.list_id === listId)?.name ?? 'list';
    try {
      await lists.addItem(listId, {
        kind: item.kind,
        chatId: item.chat_id,
        messageId: item.message_id,
        label: item.label,
      });
      showSnackbar(
        item.kind === 'message'
          ? `Saved message ref to "${listName}"`
          : `Saved chat to "${listName}"`
      );
    } catch (error) {
      showSnackbar(`Could not add to list: ${(error as Error).message}`);
    }
  };

  const handleCreateListAndAdd = async (
    listName: string,
    item: {
      kind: 'chat' | 'message';
      chat_id: string;
      message_id?: string;
      label: string;
    }
  ) => {
    try {
      const created = await lists.createList(listName);
      await lists.addItem(created.list_id, {
        kind: item.kind,
        chatId: item.chat_id,
        messageId: item.message_id,
        label: item.label,
      });
      showSnackbar(`Created list "${listName}" and added item`);
    } catch (error) {
      showSnackbar(`Could not create list: ${(error as Error).message}`);
    }
  };

  const performPruneParts = async (
    classes: LibraryPruneClass[],
    scope: LibraryPruneScope,
    scopeLabel?: string
  ) => {
    try {
      const response = await pruneLibraryParts({ classes, scope, preview: false });
      const label = pruneClassLabel(classes);
      if (response.job) {
        showSnackbar(
          `Queued clearing ${label}${scopeLabel ? ` in ${scopeLabel}` : ''} in background`
        );
        void queryClient.invalidateQueries({ queryKey: ['jobs'] });
        return null;
      }
      const result = response.result;
      invalidateLibraryData();
      const isSubagentAction = classes.some(
        (cls) => cls === 'subagent_detail' || cls === 'subagent_clear'
      );
      if (result) {
        if (isSubagentAction) {
          const runs = result.affectedSessions;
          showSnackbar(
            `Cleared ${result.prunedParts} blocks across ${runs} subagent${
              runs === 1 ? '' : 's'
            }${scopeLabel ? ` in ${scopeLabel}` : ''}`
          );
        } else {
          showSnackbar(
            `Deleted ${result.prunedParts} ${label}${
              scopeLabel ? ` from ${scopeLabel}` : ''
            }`
          );
        }
      }
      return result ?? null;
    } catch (error) {
      showSnackbar(`Could not delete blocks: ${(error as Error).message}`);
      return null;
    }
  };

  const performPruneMessage = async (
    chatId: string,
    messageId: string,
    classes: LibraryPruneClass[]
  ) => {
    const { sourceId, sessionId } = decodeChatId(chatId);
    try {
      const response = await pruneLibraryMessageParts(sessionId, messageId, {
        classes,
        preview: false,
      });
      const label = pruneClassLabel(classes);
      if (response.job) {
        showSnackbar(`Queued clearing ${label} from this message in background`);
        void queryClient.invalidateQueries({ queryKey: ['jobs'] });
        return;
      }
      const result = response.result;
      invalidateLibraryData({ sourceId, sessionId });
      if (result) showSnackbar(`Deleted ${result.prunedParts} ${label} from this message`);
    } catch (error) {
      showSnackbar(`Could not delete blocks: ${(error as Error).message}`);
    }
  };

  const performDeleteMessage = async (chatId: string, messageIds: string | string[]) => {
    const { sourceId, sessionId } = decodeChatId(chatId);
    const ids = Array.isArray(messageIds) ? messageIds : [messageIds];
    try {
      let queued = false;
      for (const messageId of ids) {
        const response = await deleteLibraryMessage(sessionId, messageId);
        if (response?.job?.id) queued = true;
      }
      setDetailCache((prev) => {
        const entry = prev[chatId];
        if (!entry) return prev;
        return {
          ...prev,
          [chatId]: {
            ...entry,
            messages: entry.messages.filter(
              (m) =>
                !ids.includes(m.message_id) &&
                !m.source_message_ids?.some((id) => ids.includes(id))
            ),
          },
        };
      });
      if (queued) {
        showSnackbar('Queued deleting message in background');
        void queryClient.invalidateQueries({ queryKey: ['jobs'] });
      } else {
        invalidateLibraryData({ sourceId, sessionId });
        showSnackbar('Deleted message permanently');
      }
    } catch (error) {
      showSnackbar(`Could not delete message: ${(error as Error).message}`);
    }
  };

  const handleDeleteMessage = (chatId: string, messageIds: string | string[]) => {
    const ids = Array.isArray(messageIds) ? messageIds : [messageIds];
    setConfirmConfig({
      title: 'Delete message permanently?',
      description:
        'This removes the message and its parts from the Library copy. This cannot be undone.',
      detailNote:
        ids.length === 1 ? `Message: ${ids[0]}` : `Messages: ${ids.join(', ')}`,
      confirmLabel: 'Delete message',
      destructive: true,
      onConfirm: () => {
        void performDeleteMessage(chatId, ids);
      },
    });
  };

  const performDeleteChat = async (chatId: string) => {
    const { sourceId, sessionId } = decodeChatId(chatId);
    try {
      const response = await deleteLibrarySession(sessionId);
      queryClient.removeQueries({
        queryKey: vaultKeys.detail(sourceId, sessionId),
      });
      queryClient.removeQueries({
        queryKey: vaultKeys.metadata(sourceId, sessionId),
      });
      setDetailCache((prev) => {
        if (!(chatId in prev)) return prev;
        const next = { ...prev };
        delete next[chatId];
        return next;
      });
      closeTab(chatId);
      if (response?.job?.id) {
        showSnackbar('Queued deleting chat in background');
        void queryClient.invalidateQueries({ queryKey: ['jobs'] });
      } else if (response?.alreadyDeleted) {
        showSnackbar('Chat was already deleted');
        invalidateLibraryData();
      } else {
        showSnackbar('Deleted chat permanently');
        invalidateLibraryData();
      }
    } catch (error) {
      showSnackbar(`Could not delete chat: ${(error as Error).message}`);
    }
  };

  const handleDeleteChat = (chatId: string) => {
    setConfirmConfig({
      title: 'Delete chat permanently?',
      description:
        'This removes the entire chat, its messages, and its parts from the Library copy. This cannot be undone.',
      confirmLabel: 'Delete chat',
      destructive: true,
      onConfirm: () => {
        void performDeleteChat(chatId);
      },
    });
  };

  const confirmPruneForChatIds = (
    chatIds: string[],
    targetClass: CleanupClass,
    scopeLabel?: string
  ) => {
    if (chatIds.length === 0) {
      showSnackbar(
        `No matching chats${scopeLabel ? ` in ${scopeLabel}` : ''}`
      );
      return;
    }
    const classes = pruneClassesForClass(targetClass);
    const label = pruneClassLabel(classes);
    const isSubagentAction =
      targetClass === 'subagent_detail' || targetClass === 'subagent_clear';
    const isClearAll = targetClass === 'subagent_clear';
    setConfirmConfig({
      title: isSubagentAction
        ? `${
            isClearAll ? 'Clear subagents' : 'Clear subagent tools & thinking'
          }${scopeLabel ? ` in ${scopeLabel}` : ''}?`
        : `Delete ${label}${scopeLabel ? ` in ${scopeLabel}` : ''}?`,
      description: isSubagentAction
        ? isClearAll
          ? 'Removes everything from every subagent run except prompts and responses: tool calls, outputs, thinking, and events are deleted from the Library copy. This cannot be undone.'
          : 'Removes thinking, tool calls, and tool outputs from every subagent run while keeping prompts and responses. This cannot be undone.'
        : 'Permanently deletes matching blocks from the Library copy, including subagent runs in scope. This cannot be undone.',
      detailNote: `${chatIds.length} ${chatIds.length === 1 ? 'chat' : 'chats'} affected.`,
      confirmLabel: isSubagentAction
        ? isClearAll
          ? 'Clear subagents'
          : 'Clear subagent tools'
        : `Delete ${label}`,
      destructive: true,
      onConfirm: () => {
        void performPruneParts(
          classes,
          { sessionIds: sessionIdsForChatIds(chatIds) },
          scopeLabel
        );
      },
    });
  };

  const handlePruneChatsByClass = (
    chatIds: string[],
    targetClass: CleanupClass,
    scopeLabel?: string
  ) => {
    confirmPruneForChatIds(chatIds, targetClass, scopeLabel);
  };

  const getFolderChatIds = (scope: FolderCleanupScope): string[] => {
    let projectNames: Set<string> | null = null;
    if (scope.project) {
      projectNames = new Set([scope.project]);
      if (scope.projectId) {
        const ids = new Set([scope.projectId]);
        let grew = true;
        while (grew) {
          grew = false;
          for (const project of vault.projects) {
            if (
              project.parentId &&
              ids.has(project.parentId) &&
              !ids.has(project.id)
            ) {
              ids.add(project.id);
              grew = true;
            }
          }
        }
        for (const project of vault.projects) {
          if (ids.has(project.id) && project.name) projectNames.add(project.name);
        }
      }
    }
    return chats
      .filter((c) => !c.trashed && !c.hidden)
      .filter((c) => {
        if (scope.source && c.source !== scope.source) return false;
        if (projectNames && !projectNames.has(c.project_name)) return false;
        if (scope.tag) {
          const tags = c.import_tags.length > 0 ? c.import_tags : ['untagged'];
          if (!tags.includes(scope.tag)) return false;
        }
        return true;
      })
      .map((c) => c.chat_id);
  };

  const handlePruneFolderByClass = (
    scope: FolderCleanupScope,
    targetClass: CleanupClass
  ) => {
    const ids = getFolderChatIds(scope);
    if (ids.length === 0) {
      showSnackbar(`No matching chats in ${scope.label}`);
      return;
    }
    const classes = pruneClassesForClass(targetClass);
    const label = pruneClassLabel(classes);
    const isSubagentAction =
      targetClass === 'subagent_detail' || targetClass === 'subagent_clear';
    const isClearAll = targetClass === 'subagent_clear';
    let pruneScope: LibraryPruneScope;
    if (scope.tag) {
      pruneScope = { tagNames: [scope.tag] };
    } else if (scope.project) {
      const projectId = scope.projectId ?? resolveProjectByName(scope.project)?.id;
      pruneScope = projectId
        ? { projectIds: [projectId] }
        : { sessionIds: sessionIdsForChatIds(ids) };
    } else {
      pruneScope = { sessionIds: sessionIdsForChatIds(ids) };
    }
    setConfirmConfig({
      title: isSubagentAction
        ? `${
            isClearAll ? 'Clear subagents' : 'Clear subagent tools & thinking'
          } in ${scope.label}?`
        : `Delete ${label} in ${scope.label}?`,
      description: isSubagentAction
        ? isClearAll
          ? 'Removes everything from every subagent run except prompts and responses: tool calls, outputs, thinking, and events are deleted from the Library copy. This cannot be undone.'
          : 'Removes thinking, tool calls, and tool outputs from every subagent run while keeping prompts and responses. This cannot be undone.'
        : 'Permanently deletes matching blocks from the Library copy, including subagent runs in scope. This cannot be undone.',
      detailNote: `${ids.length} ${ids.length === 1 ? 'chat' : 'chats'} affected.`,
      confirmLabel: isSubagentAction
        ? isClearAll
          ? 'Clear subagents'
          : 'Clear subagent tools'
        : `Delete ${label}`,
      destructive: true,
      onConfirm: () => {
        void performPruneParts(classes, pruneScope, scope.label);
      },
    });
  };

  const handleExportChat = async (
    chat: Chat,
    format: 'bin' | 'markdown_zip'
  ) => {
    const { sourceId, sessionId } = decodeChatId(chat.chat_id);
    const exportFormat = format === 'bin' ? 'mbsksacc' : 'md';
    try {
      const { blob, filename } = await exportSessionFile(sessionId, {
        format: exportFormat,
        sourceId,
      });
      const expectedExt = exportFormat === 'mbsksacc' ? 'mbsksacc' : 'md';
      const safeFilename = filename.toLowerCase().endsWith(`.${expectedExt}`)
        ? filename
        : `${filename.replace(/\.[^./\\]+$/, '') || chat.title || 'session'}.${expectedExt}`;
      downloadBlob(blob, safeFilename);
      showSnackbar(`Exported "${chat.title}" to ${safeFilename}`);
    } catch (error) {
      showSnackbar(`Export failed: ${(error as Error).message}`);
    }
  };

  const confirmPrunePart = (
    chatId: string,
    messageId: string,
    part: Part
  ) => {
    const targetClass = cleanupClassForPart(part.class);
    if (!targetClass) {
      showSnackbar(`Delete does not support ${part.class} blocks`);
      return;
    }
    const classes = pruneClassesForClass(targetClass);
    const label = pruneClassLabel(classes);
    setConfirmConfig({
      title: `Delete ${label} in this message?`,
      description:
        'Permanently deletes matching block content from this message in the Library. This cannot be undone.',
      detailNote: `Part: ${part.part_id} (${formatBytes(part.raw_bytes)})`,
      confirmLabel: `Delete ${label}`,
      destructive: true,
      onConfirm: () => {
        void performPruneMessage(chatId, messageId, classes);
      },
    });
  };

  const handlePruneChatByClass = (
    chatId: string,
    targetClass: CleanupClass
  ) => {
    const { sessionId } = decodeChatId(chatId);
    const classes = pruneClassesForClass(targetClass);
    const label = pruneClassLabel(classes);
    if (targetClass === 'subagent_detail' || targetClass === 'subagent_clear') {
      const isClearAll = targetClass === 'subagent_clear';
      setConfirmConfig({
        title: isClearAll
          ? 'Clear subagents in this chat?'
          : 'Clear subagent tools & thinking in this chat?',
        description: isClearAll
          ? 'Removes everything from every subagent run in this chat except prompts and responses: tool calls, outputs, thinking, and events are deleted. This cannot be undone.'
          : 'Removes thinking, tool calls, and tool outputs from every subagent run in this chat while keeping prompts and responses. This cannot be undone.',
        detailNote: `Chat: ${sessionId}`,
        confirmLabel: isClearAll ? 'Clear subagents' : 'Clear subagent tools',
        destructive: true,
        onConfirm: () => {
          void performPruneParts(classes, { sessionIds: [sessionId] }, 'this chat');
        },
      });
      return;
    }
    setConfirmConfig({
      title: `Delete ${label} in this chat?`,
      description:
        'Permanently deletes matching blocks from this chat and its subagent runs in the Library. This cannot be undone.',
      detailNote: `Chat: ${sessionId}`,
      confirmLabel: `Delete ${label}`,
      destructive: true,
      onConfirm: () => {
        void performPruneParts(classes, { sessionIds: [sessionId] }, 'this chat');
      },
    });
  };

  const showSlimPageTitle = activeScreen !== 'chats' && activeScreen !== 'lists';

  const selectedChat =
    activeScreen === 'chats' && selectedChatId
      ? chats.find((c) => c.chat_id === selectedChatId && !c.trashed) ?? null
      : null;

  const detailError = detailQuery.error
    ? detailQuery.error instanceof Error
      ? detailQuery.error.message
      : String(detailQuery.error)
    : null;

  return {
    // navigation / derived
    activeScreen,
    settingsTab,
    selectedChatId,
    highlightMessageId,
    selectedChat,
    showSlimPageTitle,
    setSettingsTab,
    handleSelectScreen,
    openChatInReader,
    handleOpenChatWithDetails,
    openAllChats,
    handleActivateTab,
    handleCloseTab: closeTab,
    handleCloseTabsToRight,
    handleCloseTabsToLeft,
    handleCloseOtherTabs,
    handleDuplicateTab,
    setCommandOpen,

    // vault / server state
    vault,
    actions,
    savedLists,
    smartLists,
    chats,
    detailQuery,
    detailError,
    librarySearch,

    // ui state
    theme,
    setTheme,
    themePreset,
    setThemePreset,
    accent,
    setAccent,
    themeRadius,
    setThemeRadius,
    railSide,
    setRailSide,
    chatLayout,
    setChatLayout,
    drawerExpanded,
    setDrawerExpanded,
    sidebarTab,
    setSidebarTab,
    openInspectorToken,
    openTabs,
    activeTabId,
    filterTokens,
    setFilterTokens,
    filterFreeText,
    setFilterFreeText,
    filterTagMatchMode,
    setFilterTagMatchMode,
    searchScope,
    setSearchScope,
    searchRole,
    setSearchRole,
    focusSearchToken,
    commandOpen,
    confirmConfig,
    setConfirmConfig,
    confirm,
    cancelConfirm,
    snackbar,
    setSnackbar,
    showSnackbar,

    // handlers
    handleSwitchSource,
    handleFilterByTag,
    handleFilterByImport,
    handleToggleHidden,
    handleRenameProject,
    handleRenameChat,
    handleUpdateChatTags,
    handleUpdateChatNote,
    handleCopyText,
    handleSaveSmartList,
    handleApplySmartList,
    handleTogglePinSmartList,
    handleDeleteSmartList,
    handleEditPartContent,
    handleMoveChatsToProject,
    handleMoveChatToTag,
    handleCreateList,
    handleAddChatsToList,
    handleCreateListWithChats,
    handleTogglePinList,
    handleDeleteList,
    handleRemoveListItem,
    handleAddToList,
    handleCreateListAndAdd,
    handleDeleteMessage,
    handleDeleteChat,
    handlePruneChatsByClass,
    handlePruneFolderByClass,
    handleDeleteProviderChats,
    handleDeleteFolderChats,
    handleCreateProject,
    handleDeleteFolder,
    handleExportChat,
    confirmPrunePart,
    handlePruneChatByClass,
  };
}

type AppController = ReturnType<typeof useAppControllerState>;

const AppControllerContext = createContext<AppController | null>(null);

export function AppControllerProvider({ children }: { children: React.ReactNode }) {
  const controller = useAppControllerState();
  return (
    <AppControllerContext.Provider value={controller}>
      {children}
    </AppControllerContext.Provider>
  );
}

export function useAppController(): AppController {
  const context = useContext(AppControllerContext);
  if (!context) {
    throw new Error('useAppController must be used within AppControllerProvider');
  }
  return context;
}
