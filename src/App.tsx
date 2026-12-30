import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Loader2 } from 'lucide-react';
import {
  type FolderCleanupScope,
  SidebarBrowser,
} from './components/layout/SidebarBrowser';
import { ChatsWorkspaceScreen } from './components/screens/ChatsWorkspaceScreen';
import { ImportScreen } from './components/screens/ImportScreen';
import { ListsScreen } from './components/screens/ListsScreen';
import { SettingsScreen } from './components/screens/SettingsScreen';
import { StorageScreen } from './components/screens/StorageScreen';
import { CommandPalette } from './components/ui/CommandPalette';
import {
  ConfirmDialog,
  EmptyState,
  SnackbarHost,
} from './components/ui/Primitives';
import {
  downloadBlob,
  exportLibraryArchive,
  exportSessionFile,
} from './api/client';
import {
  deleteLibraryMessage,
  deleteLibrarySession,
  pruneLibraryMessageParts,
  pruneLibraryParts,
  updateLibraryProject,
  updateLibrarySession,
} from './api/library';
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
} from './state/vault';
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
} from './types/vault';
import type { LibraryPruneClass, LibraryPruneScope } from './types/library';
import { formatBytes } from './utils/format';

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

export default function App() {
  const [theme, setTheme] = useState<ThemeMode>('dark');
  const [railSide, setRailSide] = useState<RailSide>('left');
  const [chatLayout, setChatLayout] = useState<ChatLayoutMode>('stacked');
  const [drawerExpanded, setDrawerExpanded] = useState(true);
  const [sidebarTab, setSidebarTab] = useState<SidebarTabId>('sources');
  const [activeScreen, setActiveScreen] = useState<ScreenId>('chats');
  const [settingsTab, setSettingsTab] = useState<SettingsTabId>('general');
  const [selectedChatId, setSelectedChatId] = useState<string | null>(null);
  const [highlightMessageId, setHighlightMessageId] = useState<string | null>(null);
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
  const queryClient = useQueryClient();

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
          next = {
            ...next,
            messages: cached.messages,
            has_ascii: cached.hasAscii || next.has_ascii,
            ascii_ratio: cached.hasAscii ? cached.asciiRatio : next.ascii_ratio,
          };
        }
        return next;
      }),
    [
      vault.chats,
      selectedChatId,
      metadataQuery.data,
      detailCache,
    ]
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
    [queryClient],
  );

  const resolveProjectByName = useCallback(
    (name: string) => vault.projects.find((project) => project.name === name) ?? null,
    [vault.projects],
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
    document.documentElement.classList.toggle('dark', theme === 'dark');
  }, [theme]);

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
        setSelectedChatId(null);
        setHighlightMessageId(null);
        setActiveScreen('chats');
        setFocusSearchToken((t) => t + 1);
      } else if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onGlobalKey);
    return () => window.removeEventListener('keydown', onGlobalKey);
  }, []);

  const openChatInReader = (chatId: string, messageId?: string) => {
    setSelectedChatId(chatId);
    setHighlightMessageId(messageId ?? null);
    setActiveScreen('chats');
  };

  const handleOpenChatWithDetails = (chatId: string) => {
    setSelectedChatId(chatId);
    setHighlightMessageId(null);
    setOpenInspectorToken((t) => t + 1);
    setActiveScreen('chats');
  };

  const openAllChats = (focusSearch = false) => {
    setSelectedChatId(null);
    setHighlightMessageId(null);
    setActiveScreen('chats');
    if (focusSearch) setFocusSearchToken((t) => t + 1);
  };

  const handleSwitchSource = (sourceId: string) => {
    if (sourceId === vault.activeSourceId) return;
    vault.setActiveSourceId(sourceId);
    setSelectedChatId(null);
    setHighlightMessageId(null);
    setDetailCache({});
    showSnackbar('Switched source');
  };

  const handleFilterByTag = (tag: string) => {
    setFilterTokens([{ key: 'tag', value: tag }]);
    setFilterFreeText('');
    setSelectedChatId(null);
    setHighlightMessageId(null);
    setActiveScreen('chats');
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
    setSelectedChatId(null);
    setHighlightMessageId(null);
    setActiveScreen('chats');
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

  const handleSelectScreen = (screen: ScreenId) => {
    if (screen === 'storage') {
      setSettingsTab('storage');
      setActiveScreen('settings');
      return;
    }
    setActiveScreen(screen);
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

  const handleDeleteList = async (listId: string) => {
    const target = savedLists.find((l) => l.list_id === listId);
    try {
      await lists.deleteList(listId);
      if (target) showSnackbar(`Deleted list "${target.name}"`);
    } catch (error) {
      showSnackbar(`Could not delete list: ${(error as Error).message}`);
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
      const result = await pruneLibraryParts({ classes, scope, preview: false });
      invalidateLibraryData();
      const label = pruneClassLabel(classes);
      showSnackbar(
        `Deleted ${result.prunedParts} ${label}${
          scopeLabel ? ` from ${scopeLabel}` : ''
        }`
      );
      return result;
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
      const result = await pruneLibraryMessageParts(sessionId, messageId, {
        classes,
        preview: false,
      });
      invalidateLibraryData({ sourceId, sessionId });
      const label = pruneClassLabel(classes);
      showSnackbar(`Deleted ${result.prunedParts} ${label} from this message`);
    } catch (error) {
      showSnackbar(`Could not delete blocks: ${(error as Error).message}`);
    }
  };

  const performDeleteMessage = async (chatId: string, messageId: string) => {
    const { sourceId, sessionId } = decodeChatId(chatId);
    try {
      await deleteLibraryMessage(sessionId, messageId);
      setDetailCache((prev) => {
        const entry = prev[chatId];
        if (!entry) return prev;
        return {
          ...prev,
          [chatId]: {
            ...entry,
            messages: entry.messages.filter((m) => m.message_id !== messageId),
          },
        };
      });
      invalidateLibraryData({ sourceId, sessionId });
      showSnackbar('Deleted message permanently');
    } catch (error) {
      showSnackbar(`Could not delete message: ${(error as Error).message}`);
    }
  };

  const handleDeleteMessage = (chatId: string, messageId: string) => {
    setConfirmConfig({
      title: 'Delete message permanently?',
      description:
        'This removes the message and its parts from the Library copy. This cannot be undone.',
      detailNote: `Message: ${messageId}`,
      confirmLabel: 'Delete message',
      destructive: true,
      onConfirm: () => {
        void performDeleteMessage(chatId, messageId);
      },
    });
  };

  const performDeleteChat = async (chatId: string) => {
    const { sourceId, sessionId } = decodeChatId(chatId);
    try {
      await deleteLibrarySession(sessionId);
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
        setSelectedChatId(null);
        setHighlightMessageId(null);
      }
      invalidateLibraryData();
      showSnackbar('Deleted chat permanently');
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
      downloadBlob(blob, filename);
      showSnackbar(`Exported "${chat.title}" to ${filename}`);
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

  const handleBulkDeleteClass = (targetClass: 'thinking' | 'tool_output') => {
    const classes = pruneClassesForClass(targetClass);
    const label = pruneClassLabel(classes);
    setConfirmConfig({
      title: `Delete all ${label} in the Library?`,
      description:
        'Permanently deletes matching blocks across every Library chat. This cannot be undone.',
      detailNote: 'All Library chats affected.',
      confirmLabel: `Delete ${label}`,
      destructive: true,
      onConfirm: () => {
        void performPruneParts(classes, {}, 'the Library');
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

  return (
    <div
      className={`flex h-screen w-screen overflow-hidden bg-[var(--cv-canvas)] text-[var(--cv-ink)] ${
        railSide === 'right' ? 'flex-row-reverse' : 'flex-row'
      }`}
    >
      <SidebarBrowser
        chats={chats}
        savedLists={savedLists}
        smartLists={smartLists}
        activeScreen={activeScreen}
        selectedChatId={selectedChatId}
        sidebarTab={sidebarTab}
        onChangeSidebarTab={setSidebarTab}
        drawerExpanded={drawerExpanded}
        onToggleDrawer={() => setDrawerExpanded((v) => !v)}
        railSide={railSide}
        onSelectScreen={handleSelectScreen}
        onOpenChat={openChatInReader}
        onOpenAllChats={() => openAllChats(true)}
        onOpenCommandPalette={() => setCommandOpen(true)}
        sources={vault.sources}
        projects={vault.projects}
        activeSourceId={vault.activeSourceId}
        switchingSource={vault.loading}
        onSwitchSource={handleSwitchSource}
        onApplySmartList={handleApplySmartList}
        onFilterByTag={handleFilterByTag}
        onRenameProject={handleRenameProject}
        onMoveChatToProject={(id, proj, src, projectId, worktree) =>
          handleMoveChatsToProject([id], proj, src, projectId, worktree)
        }
        onMoveChatToTag={handleMoveChatToTag}
        onPruneFolderByClass={handlePruneFolderByClass}
        onExportFolderMarkdown={handleExportFolderMarkdown}
        onDeleteChat={handleDeleteChat}
      />

      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {showSlimPageTitle && (
          <header className="flex h-12 shrink-0 items-center border-b border-[var(--cv-border)] bg-[var(--cv-surface)] px-6">
            <h1 className="font-display text-sm font-semibold text-[var(--cv-ink)] capitalize">
              {activeScreen}
            </h1>
          </header>
        )}

        <main className="cv-scroll min-h-0 flex-1 overflow-y-auto">
          {activeScreen === 'chats' && vault.loading && chats.length === 0 && (
            <div className="mx-auto max-w-[1220px] p-6">
              <EmptyState
                icon={<Loader2 className="h-5 w-5 animate-spin" />}
                title="Loading conversations…"
                description="Reading sessions and metadata from the selected source."
              />
            </div>
          )}

          {activeScreen === 'chats' &&
            !vault.loading &&
            vault.error &&
            chats.length === 0 && (
              <div className="mx-auto max-w-[1220px] p-6">
                <EmptyState
                  icon={<AlertTriangle className="h-5 w-5" />}
                  title="Could not load conversations"
                  description={vault.error}
                  actionLabel="Retry"
                  onAction={vault.refresh}
                />
              </div>
            )}

          {activeScreen === 'chats' &&
            (chats.length > 0 || (!vault.loading && !vault.error)) && (
              <ChatsWorkspaceScreen
                chats={chats}
                selectedChatId={selectedChatId}
                highlightMessageId={highlightMessageId}
                openInspectorToken={openInspectorToken}
                chatLayout={chatLayout}
                savedLists={savedLists}
                tokens={filterTokens}
                freeText={filterFreeText}
                tagMatchMode={filterTagMatchMode}
                searchScope={searchScope}
                searchRole={searchRole}
                focusSearchToken={focusSearchToken}
                onChangeTokens={setFilterTokens}
                onChangeFreeText={setFilterFreeText}
                onChangeTagMatchMode={setFilterTagMatchMode}
                onChangeSearchScope={setSearchScope}
                onChangeSearchRole={setSearchRole}
                onSaveSmartList={handleSaveSmartList}
                onAddToList={handleAddToList}
                onCreateListAndAdd={handleCreateListAndAdd}
                onSelectChat={(id, msgId) => openChatInReader(id, msgId)}
                onOpenChatWithDetails={handleOpenChatWithDetails}
                onBackToList={() => openAllChats(false)}
                onToggleHidden={(id) => {
                  void handleToggleHidden(id);
                }}
                onMoveChatsToProject={(ids, proj) =>
                  handleMoveChatsToProject(ids, proj)
                }
                onRenameProject={handleRenameProject}
                onPrunePart={confirmPrunePart}
                onPurgePart={confirmPrunePart}
                onPruneChatByClass={handlePruneChatByClass}
                onRenameChat={handleRenameChat}
                onUpdateChatTags={(id, tags) => {
                  void handleUpdateChatTags(id, tags);
                }}
                onUpdateChatNote={(id, note) => {
                  void handleUpdateChatNote(id, note);
                }}
                onEditPartContent={handleEditPartContent}
                onExportChat={(chat, format) => {
                  void handleExportChat(chat, format);
                }}
                onCopyMessage={() => showSnackbar('Message copied')}
                onCopyText={handleCopyText}
                onOpenImport={() => setActiveScreen('import')}
                onDeleteMessage={handleDeleteMessage}
                onDeleteChat={handleDeleteChat}
                onPruneChatsByClass={(ids, targetClass) =>
                  handlePruneChatsByClass(ids, targetClass)
                }
                remoteSearch={{
                  query: librarySearch.query,
                  requestKey: librarySearch.requestKey,
                  active: librarySearch.active,
                  ids: librarySearch.ids,
                  hitByChatId: librarySearch.hitByChatId,
                  loading: librarySearch.loading,
                  error: librarySearch.error,
                  total: librarySearch.total,
                }}
                detailLoading={detailQuery.isLoading}
                detailError={detailError}
              />
            )}

          {activeScreen === 'lists' && (
            <ListsScreen
              chats={chats}
              lists={savedLists}
              smartLists={smartLists}
              onCreateList={handleCreateList}
              onTogglePinList={handleTogglePinList}
              onDeleteList={handleDeleteList}
              onOpenItem={(chatId, msgId) => openChatInReader(chatId, msgId)}
              onRemoveItem={handleRemoveListItem}
              onDeleteThinkingInList={(list) =>
                handlePruneChatsByClass(
                  Array.from(new Set(list.items.map((i) => i.chat_id))),
                  'thinking',
                  list.name
                )
              }
              onDeleteToolsInList={(list) =>
                handlePruneChatsByClass(
                  Array.from(new Set(list.items.map((i) => i.chat_id))),
                  'all_tools',
                  list.name
                )
              }
              onExportListMarkdown={handleExportListMarkdown}
              onApplySmartList={handleApplySmartList}
              onTogglePinSmartList={handleTogglePinSmartList}
              onDeleteSmartList={handleDeleteSmartList}
              onDeleteThinkingInSmartList={(list, ids) =>
                handlePruneChatsByClass(ids, 'thinking', list.name)
              }
              onExportSmartListMarkdown={(list, ids) => {
                void exportChatIds(ids, `smart list "${list.name}"`);
              }}
            />
          )}

          {activeScreen === 'import' && (
            <ImportScreen />
          )}

          {activeScreen === 'storage' && (
            <StorageScreen />
          )}

          {activeScreen === 'settings' && (
            <SettingsScreen
              activeTab={settingsTab}
              onSelectTab={setSettingsTab}
              theme={theme}
              onChangeTheme={setTheme}
              railSide={railSide}
              onChangeRailSide={setRailSide}
              chatLayout={chatLayout}
              onChangeChatLayout={setChatLayout}
              chats={chats}
              onTriggerExport={(summary) => showSnackbar(summary)}
            />
          )}
        </main>
      </div>

      <CommandPalette
        open={commandOpen}
        chats={chats}
        savedLists={savedLists}
        smartLists={smartLists}
        selectedChat={selectedChat}
        onClose={() => setCommandOpen(false)}
        onOpenChat={(id) => openChatInReader(id)}
        onOpenAllChats={() => openAllChats(true)}
        onApplySmartList={handleApplySmartList}
        onOpenImport={() => setActiveScreen('import')}
        onOpenLists={() => setActiveScreen('lists')}
        onOpenStorageSettings={() => {
          setSettingsTab('storage');
          setActiveScreen('settings');
        }}
        onOpenSettingsTab={(tab) => {
          setSettingsTab(tab);
          setActiveScreen('settings');
        }}
        theme={theme}
        onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
        onFilterByTag={handleFilterByTag}
        onCopyResume={(cmd) => handleCopyText(cmd, 'Copied resume command')}
      />

      <ConfirmDialog
        config={confirmConfig}
        onCancel={() => setConfirmConfig(null)}
      />

      <SnackbarHost item={snackbar} onDismiss={() => setSnackbar(null)} />
    </div>
  );
}
