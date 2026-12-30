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
  downloadBlob,
  exportLibraryArchive,
  exportSessionFile,
  jobsEventsUrl,
} from '../api/client';
import {
  deleteLibraryMessage,
  deleteLibraryProvider,
  deleteLibrarySession,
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
  Chat,
  ChatLayoutMode,
  ConfirmDialogConfig,
  ParsedFilterToken,
  Part,
  PartClass,
  RailSide,
  SavedList,
  ScreenId,
  SearchRole,
  SearchScope,
  SettingsTabId,
  SidebarTabId,
  SmartList,
  SnackbarItem,
  SourcePlatform,
  TagMatchMode,
  ThemeMode,
  ThemePreset,
  ThemeRadius,
} from '../types/vault';
import type { LibraryPruneClass, LibraryPruneScope } from '../types/library';
import { formatBytes, isPlaceholderTitle, titleFromMessages } from '../utils/format';

type CleanupClass = 'thinking' | 'tool_call' | 'tool_output' | 'all_tools';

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
  return ['tool_call', 'tool_output'];
}

function pruneClassLabel(classes: LibraryPruneClass[]): string {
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
const THEME_RADIUS_STORAGE_KEY = 'ocv.themeRadius';
const THEME_PRESETS: ThemePreset[] = [
  'luma',
  'github',
  'chatgpt',
  'claude',
  'classic',
];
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
    return stored && (THEME_PRESETS as string[]).includes(stored)
      ? (stored as ThemePreset)
      : 'luma';
  } catch {
    return 'luma';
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
  const [themeRadius, setThemeRadius] = useState<ThemeRadius>(readStoredThemeRadius);
  const [railSide, setRailSide] = useState<RailSide>('left');
  const [chatLayout, setChatLayout] = useState<ChatLayoutMode>('stacked');
  const [drawerExpanded, setDrawerExpanded] = useState(true);
  const [sidebarTab, setSidebarTab] = useState<SidebarTabId>('sources');
  const [openInspectorToken, setOpenInspectorToken] = useState(0);

  // Controlled Search / Filter state (shared across FilterToolbar, Smart Lists & Command Palette)
  const [filterTokens, setFilterTokens] = useState<ParsedFilterToken[]>([]);
  const [filterFreeText, setFilterFreeText] = useState('');
  const [filterTagMatchMode, setFilterTagMatchMode] = useState<TagMatchMode>('all');
  const [searchScope, setSearchScope] = useState<SearchScope>('all');
  const [searchRole, setSearchRole] = useState<SearchRole>('all');
  const [focusSearchToken, setFocusSearchToken] = useState(0);
  const [commandOpen, setCommandOpen] = useState(false);

  const [confirmConfig, setConfirmConfig] = useState<ConfirmDialogConfig | null>(null);
  const [snackbar, setSnackbar] = useState<SnackbarItem | null>(null);
  const snackTimerRef = useRef<number | null>(null);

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
            messages: cached.messages,
            has_ascii: cached.hasAscii || next.has_ascii,
            ascii_ratio: cached.hasAscii ? cached.asciiRatio : next.ascii_ratio,
          };
        }
        return next;
      }),
    [vault.chats, selectedChatId, metadataQuery.data, detailCache]
  );

  const librarySearch = useLibrarySearch({
    sourceId: vault.activeSourceId,
    query: filterFreeText,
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
    const root = document.documentElement;
    root.classList.toggle('dark', theme === 'dark');
    root.dataset.themePreset = themePreset;
    root.style.colorScheme = theme;
    root.style.setProperty('--radius', THEME_RADIUS_VALUES[themeRadius]);
    try {
      window.localStorage.setItem(THEME_MODE_STORAGE_KEY, theme);
      window.localStorage.setItem(THEME_PRESET_STORAGE_KEY, themePreset);
      window.localStorage.setItem(THEME_RADIUS_STORAGE_KEY, themeRadius);
    } catch {
      /* localStorage unavailable */
    }
  }, [theme, themePreset, themeRadius]);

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

  const openChatInReader = (chatId: string, messageId?: string) => {
    void navigate({
      to: '/chats/$chatId',
      params: { chatId },
      search: messageId ? { message: messageId } : {},
    });
  };

  const handleOpenChatWithDetails = (chatId: string) => {
    void navigate({ to: '/chats/$chatId', params: { chatId }, search: {} });
    setOpenInspectorToken((t) => t + 1);
  };

  const openAllChats = (focusSearch = false) => {
    void navigate({ to: '/chats', search: {} });
    if (focusSearch) setFocusSearchToken((t) => t + 1);
  };

  const handleSwitchSource = (sourceId: string) => {
    if (sourceId === vault.activeSourceId) return;
    vault.setActiveSourceId(sourceId);
    setDetailCache({});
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
      showSnackbar(`Saved smart list "${name}"`);
    } catch (error) {
      showSnackbar(`Could not save smart list: ${(error as Error).message}`);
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
      showSnackbar(`Could not update smart list: ${(error as Error).message}`);
    }
  };

  const handleDeleteSmartList = async (smartId: string) => {
    const target = smartLists.find((l) => l.smart_id === smartId);
    try {
      await lists.deleteSmart(smartId);
      if (target) showSnackbar(`Deleted smart list "${target.name}"`);
    } catch (error) {
      showSnackbar(`Could not delete smart list: ${(error as Error).message}`);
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
      void navigate({ to: '/lists' });
      return;
    }
    if (screen === 'import') {
      void navigate({ to: '/import' });
      return;
    }
    void navigate({ to: '/chats', search: {} });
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

  const handleCreateList = async (name: string) => {
    try {
      await lists.createList(name);
      showSnackbar(`Created list "${name}"`);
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
      if (result) {
        showSnackbar(
          `Deleted ${result.prunedParts} ${label}${
            scopeLabel ? ` from ${scopeLabel}` : ''
          }`
        );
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
      if (selectedChatId === chatId) {
        void navigate({ to: '/chats', search: {} });
      }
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
    setConfirmConfig({
      title: `Delete ${label}${scopeLabel ? ` in ${scopeLabel}` : ''}?`,
      description:
        'Permanently deletes the matching blocks from the Library copy. This cannot be undone.',
      detailNote: `${chatIds.length} ${chatIds.length === 1 ? 'chat' : 'chats'} affected.`,
      confirmLabel: `Delete ${label}`,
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
    return chats
      .filter((c) => !c.trashed && !c.hidden)
      .filter((c) => {
        if (scope.source && c.source !== scope.source) return false;
        if (scope.project && c.project_name !== scope.project) return false;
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
    targetClass: 'thinking' | 'all_tools'
  ) => {
    const ids = getFolderChatIds(scope);
    if (ids.length === 0) {
      showSnackbar(`No matching chats in ${scope.label}`);
      return;
    }
    const classes = pruneClassesForClass(targetClass);
    const label = pruneClassLabel(classes);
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
      title: `Delete ${label} in ${scope.label}?`,
      description:
        'Permanently deletes the matching blocks from the Library copy. This cannot be undone.',
      detailNote: `${ids.length} ${ids.length === 1 ? 'chat' : 'chats'} affected.`,
      confirmLabel: `Delete ${label}`,
      destructive: true,
      onConfirm: () => {
        void performPruneParts(classes, pruneScope, scope.label);
      },
    });
  };

  const exportChatIds = useCallback(
    async (chatIds: string[], label: string) => {
      const idSet = new Set(chatIds);
      const targets = chats.filter((c) => idSet.has(c.chat_id));
      if (targets.length === 0) {
        showSnackbar(`No chats to export from "${label}"`);
        return;
      }
      const bySource = new Map<string | null, string[]>();
      for (const chat of targets) {
        const { sourceId, sessionId } = decodeChatId(chat.chat_id);
        const list = bySource.get(sourceId) ?? [];
        list.push(sessionId);
        bySource.set(sourceId, list);
      }
      try {
        let downloads = 0;
        for (const [sourceId, sessionIds] of bySource) {
          const { blob, filename } = await exportLibraryArchive({
            format: 'md',
            sourceId,
            sessionIds,
          });
          downloadBlob(blob, filename);
          downloads += 1;
        }
        showSnackbar(
          `Exported ${targets.length} ${
            targets.length === 1 ? 'chat' : 'chats'
          } from "${label}" (${downloads} file${downloads === 1 ? '' : 's'})`
        );
      } catch (error) {
        showSnackbar(`Export failed: ${(error as Error).message}`);
      }
    },
    [chats, showSnackbar]
  );

  const handleExportFolderMarkdown = (scope: FolderCleanupScope) => {
    void exportChatIds(getFolderChatIds(scope), scope.label);
  };

  const handleExportListMarkdown = (list: SavedList) => {
    const ids = Array.from(new Set(list.items.map((i) => i.chat_id)));
    void exportChatIds(ids, `list "${list.name}"`);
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
    setConfirmConfig({
      title: `Delete ${label} in this chat?`,
      description:
        'Permanently deletes matching blocks from this chat in the Library. This cannot be undone.',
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
    handleExportFolderMarkdown,
    handleExportListMarkdown,
    handleExportChat,
    confirmPrunePart,
    handlePruneChatByClass,
    exportChatIds,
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
