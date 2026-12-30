import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  applyCleanup,
  downloadBlob,
  exportLibraryArchive,
  exportSessionFile,
} from './api/client';
import {
  applyMetadataToChat,
  decodeChatId,
  mapSessionDetailToMessages,
  useServerSearch,
  useSessionDetail,
  useSessionMetadataFor,
  useLists,
  useVault,
  useVaultActions,
} from './state/vault';
import type {
  BatchSummary,
  Chat,
  ChatLayoutMode,
  ChatTier,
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
import { computeStorageStats, formatBytes } from './utils/format';

type CleanupClass = 'thinking' | 'tool_call' | 'tool_output' | 'all_tools';

function cleanupClassForPart(partClass: PartClass): CleanupClass | null {
  if (partClass === 'thinking') return 'thinking';
  if (partClass === 'tool_call') return 'tool_call';
  if (partClass === 'tool_output') return 'tool_output';
  return null;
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
  const [trashAutoCleanDays, setTrashAutoCleanDays] = useState<number | null>(30);

  const [batches, setBatches] = useState<BatchSummary[]>([]);
  const [extraDedupSaved, setExtraDedupSaved] = useState(0);
  const [compactedOffset] = useState(0);

  // Controlled Search / Filter state (shared across FilterToolbar, Smart Lists & Command Palette)
  const [filterTokens, setFilterTokens] = useState<ParsedFilterToken[]>([]);
  const [filterFreeText, setFilterFreeText] = useState('');
  const [filterIncludeCold, setFilterIncludeCold] = useState(false);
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
  const [titleOverrides, setTitleOverrides] = useState<Record<string, string>>({});
  const [tierOverrides, setTierOverrides] = useState<Record<string, ChatTier>>({});
  const [projectOverrides, setProjectOverrides] = useState<Record<string, string>>({});
  const [projectRenames, setProjectRenames] = useState<Record<string, string>>({});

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
        if (titleOverrides[chat.chat_id]) {
          next = { ...next, title: titleOverrides[chat.chat_id] };
        }
        if (tierOverrides[chat.chat_id]) {
          next = { ...next, tier: tierOverrides[chat.chat_id] };
        }
        if (projectOverrides[chat.chat_id]) {
          next = { ...next, project_name: projectOverrides[chat.chat_id] };
        }
        if (projectRenames[next.project_name]) {
          next = { ...next, project_name: projectRenames[next.project_name] };
        }
        return next;
      }),
    [
      vault.chats,
      selectedChatId,
      metadataQuery.data,
      detailCache,
      titleOverrides,
      tierOverrides,
      projectOverrides,
      projectRenames,
    ]
  );

  const serverSearch = useServerSearch({
    sourceId: vault.activeSourceId,
    query: filterFreeText,
    role: searchRole,
    enabled: activeScreen === 'chats' && !selectedChatId && searchScope === 'all',
    projects: vault.projects,
  });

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

  const storageStats = useMemo(
    () =>
      computeStorageStats(
        chats,
        [],
        extraDedupSaved,
        0,
        compactedOffset
      ),
    [chats, extraDedupSaved, compactedOffset]
  );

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
    setTitleOverrides({});
    setTierOverrides({});
    setProjectOverrides({});
    setProjectRenames({});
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

  const handleToggleTier = (chatId: string) => {
    const chat = chats.find((c) => c.chat_id === chatId);
    if (!chat) return;
    const nextTier: ChatTier = chat.tier === 'cold' ? 'live' : 'cold';
    setTierOverrides((prev) => ({ ...prev, [chatId]: nextTier }));
    showSnackbar(
      nextTier === 'cold'
        ? 'Moved conversation to Cold archive'
        : 'Restored conversation to Active tier'
    );
  };

  const handleBulkSetTier = (chatIds: string[], tier: ChatTier) => {
    setTierOverrides((prev) => {
      const next = { ...prev };
      for (const id of chatIds) next[id] = tier;
      return next;
    });
    showSnackbar(
      `Marked ${chatIds.length} ${chatIds.length === 1 ? 'chat' : 'chats'} as ${
        tier === 'cold' ? 'Cold' : 'Active'
      }`
    );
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

  const handleRenameProject = (oldName: string, newName: string) => {
    setProjectRenames((prev) => ({ ...prev, [oldName]: newName }));
    showSnackbar(`Renamed folder "${oldName}" to "${newName}"`);
  };

  const handleRenameChat = (chatId: string, nextTitle: string) => {
    setTitleOverrides((prev) => ({ ...prev, [chatId]: nextTitle }));
    showSnackbar('Updated chat title');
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
        includeCold: filterIncludeCold,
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
    setFilterIncludeCold(list.includeCold);
    setFilterTagMatchMode(list.tagMatchMode);
    setSelectedChatId(null);
    setHighlightMessageId(null);
    setActiveScreen('chats');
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

  const handleMoveChatsToProject = (
    chatIds: string[],
    targetProject: string,
    _targetSource?: SourcePlatform
  ) => {
    setProjectOverrides((prev) => {
      const next = { ...prev };
      for (const id of chatIds) next[id] = targetProject;
      return next;
    });
    showSnackbar(
      `Moved ${chatIds.length} ${chatIds.length === 1 ? 'chat' : 'chats'} to ${targetProject}`
    );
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

  const runCleanupForChatIds = useCallback(
    async (
      chatIds: string[],
      targetClass: CleanupClass,
      scopeLabel?: string
    ) => {
      const idSet = new Set(chatIds);
      const targets = chats.filter((c) => idSet.has(c.chat_id));
      if (targets.length === 0) {
        showSnackbar(
          `No matching chats${scopeLabel ? ` in ${scopeLabel}` : ''}`
        );
        return;
      }
      const bySource = new Map<string | null, string[]>();
      for (const chat of targets) {
        const { sourceId, sessionId } = decodeChatId(chat.chat_id);
        const list = bySource.get(sourceId) ?? [];
        list.push(sessionId);
        bySource.set(sourceId, list);
      }
      const rules =
        targetClass === 'thinking'
          ? { reasoning: 'drop' }
          : targetClass === 'tool_output'
            ? { toolCalls: 'drop_output' }
            : { toolCalls: 'drop' };
      const targetName =
        targetClass === 'thinking'
          ? 'thinking traces'
          : targetClass === 'tool_output'
            ? 'tool outputs'
            : targetClass === 'tool_call'
              ? 'tool calls'
              : 'tool parts';
      try {
        let downloads = 0;
        for (const [sourceId, sessionIds] of bySource) {
          const result = await applyCleanup(
            { sourceId, sessionIds, rules },
            'download'
          );
          if (result.blob) {
            downloadBlob(
              result.blob,
              result.filename ?? 'cleaned.mbsksacc'
            );
            downloads += 1;
          }
        }
        showSnackbar(
          `Cleaned ${targetName} from ${targets.length} ${
            targets.length === 1 ? 'chat' : 'chats'
          }${scopeLabel ? ` in ${scopeLabel}` : ''} (${downloads} archive${
            downloads === 1 ? '' : 's'
          } downloaded)`
        );
      } catch (error) {
        showSnackbar(`Cleanup failed: ${(error as Error).message}`);
      }
    },
    [chats, showSnackbar]
  );

  const handleDeletePartsByChatIds = (
    chatIds: string[],
    targetClass: CleanupClass,
    scopeLabel?: string
  ) => {
    void runCleanupForChatIds(chatIds, targetClass, scopeLabel);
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
    void runCleanupForChatIds(ids, targetClass, scope.label);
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

  const handleTrashChats = async (chatIds: string[]) => {
    if (chatIds.length === 0) return;
    try {
      await Promise.all(chatIds.map((id) => actions.trashChat(id)));
      if (selectedChatId && chatIds.includes(selectedChatId)) {
        setSelectedChatId(null);
      }
      showSnackbar(
        `Moved ${chatIds.length} ${chatIds.length === 1 ? 'chat' : 'chats'} to Trash`,
        'Undo',
        () => {
          void Promise.all(chatIds.map((id) => actions.restoreChat(id)))
            .then(() =>
              showSnackbar(
                `Restored ${chatIds.length} ${
                  chatIds.length === 1 ? 'chat' : 'chats'
                }`
              )
            )
            .catch((error: Error) =>
              showSnackbar(`Could not restore: ${error.message}`)
            );
        }
      );
    } catch (error) {
      showSnackbar(`Could not move to Trash: ${(error as Error).message}`);
    }
  };

  const handleRestoreChat = async (chatId: string) => {
    try {
      await actions.restoreChat(chatId);
      showSnackbar('Restored conversation from Trash');
    } catch (error) {
      showSnackbar(`Could not restore: ${(error as Error).message}`);
    }
  };

  const handleDropPart = (
    chatId: string,
    _messageId: string,
    part: Part
  ) => {
    const targetClass = cleanupClassForPart(part.class);
    if (!targetClass) {
      showSnackbar(`Cleanup does not support dropping ${part.class} parts`);
      return;
    }
    void runCleanupForChatIds([chatId], targetClass, 'this conversation');
  };

  const handleBulkDeleteClass = (targetClass: 'thinking' | 'tool_output') => {
    const label = targetClass === 'thinking' ? 'thinking traces' : 'tool outputs';
    setConfirmConfig({
      title: `Clean all ${label}?`,
      description: `Builds a cleaned archive with ${label} removed from all active chats and downloads it.`,
      confirmLabel: `Clean ${label}`,
      destructive: true,
      onConfirm: () => {
        const activeIds = chats
          .filter((c) => !c.trashed)
          .map((c) => c.chat_id);
        void runCleanupForChatIds(activeIds, targetClass, 'active chats');
      },
    });
  };

  const handlePurgePartRequest = (
    chatId: string,
    _messageId: string,
    part: Part
  ) => {
    const targetClass = cleanupClassForPart(part.class);
    if (!targetClass) {
      showSnackbar(`Cleanup does not support purging ${part.class} parts`);
      return;
    }
    setConfirmConfig({
      title: `Remove ${part.class} from this conversation?`,
      description:
        'Creates a cleaned archive with matching parts dropped and downloads it. The live source remains read-only.',
      detailNote: `Part: ${part.part_id} (${formatBytes(part.raw_bytes)})`,
      confirmLabel: 'Clean & download',
      destructive: true,
      onConfirm: () => {
        void runCleanupForChatIds([chatId], targetClass, 'this conversation');
      },
    });
  };

  const handlePurgeTrashChatRequest = (chat: Chat) => {
    setConfirmConfig({
      title: 'Permanently delete conversation?',
      description: 'This marks the conversation as purged in the Library.',
      detailNote: `${chat.title} (${chat.chat_id})`,
      confirmLabel: 'Delete permanently',
      destructive: true,
      onConfirm: () => {
        void actions
          .purgeChat(chat.chat_id)
          .then(() => showSnackbar('Conversation permanently deleted'))
          .catch((error: Error) =>
            showSnackbar(`Purge failed: ${error.message}`)
          );
      },
    });
  };

  const handleEmptyTrashRequest = () => {
    const trashed = chats.filter((c) => c.trashed);
    setConfirmConfig({
      title: `Empty Trash (${trashed.length} chats)?`,
      description: 'Every chat currently in Trash will be permanently deleted.',
      confirmLabel: 'Empty Trash',
      destructive: true,
      onConfirm: () => {
        void Promise.all(trashed.map((c) => actions.purgeChat(c.chat_id)))
          .then(() =>
            showSnackbar(`Deleted ${trashed.length} chats from Trash`)
          )
          .catch((error: Error) =>
            showSnackbar(`Empty trash failed: ${error.message}`)
          );
      },
    });
  };

  const handleRunMockImport = (batch: BatchSummary) => {
    setBatches((prev) => [batch, ...prev]);
    setExtraDedupSaved((prev) => prev + batch.dedup_saved_bytes);
    showSnackbar(`Imported ${batch.label} (${batch.new_chats} new chats)`);
  };

  const handleCompactReclaimable = () => {
    setConfirmConfig({
      title: 'Compact reclaimable pack space?',
      description:
        'Rewrites fragmented pack segments atomically to reclaim unreferenced bytes.',
      detailNote: `Estimated space freed: ${formatBytes(storageStats.reclaimableBytes)}`,
      confirmLabel: 'Compact now',
      onConfirm: () => {
        showSnackbar(
          'Pack compaction is handled by Library cleanup and retention; nothing was modified.'
        );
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
        activeSourceId={vault.activeSourceId}
        switchingSource={vault.loading}
        onSwitchSource={handleSwitchSource}
        onApplySmartList={handleApplySmartList}
        onFilterByTag={handleFilterByTag}
        onRenameProject={handleRenameProject}
        onMoveChatToProject={(id, proj, src) =>
          handleMoveChatsToProject([id], proj, src)
        }
        onMoveChatToTag={handleMoveChatToTag}
        onPruneFolderByClass={handlePruneFolderByClass}
        onExportFolderMarkdown={handleExportFolderMarkdown}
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
                includeCold={filterIncludeCold}
                tagMatchMode={filterTagMatchMode}
                searchScope={searchScope}
                searchRole={searchRole}
                focusSearchToken={focusSearchToken}
                onChangeTokens={setFilterTokens}
                onChangeFreeText={setFilterFreeText}
                onChangeIncludeCold={setFilterIncludeCold}
                onChangeTagMatchMode={setFilterTagMatchMode}
                onChangeSearchScope={setSearchScope}
                onChangeSearchRole={setSearchRole}
                onSaveSmartList={handleSaveSmartList}
                onAddToList={handleAddToList}
                onCreateListAndAdd={handleCreateListAndAdd}
                onSelectChat={(id, msgId) => openChatInReader(id, msgId)}
                onOpenChatWithDetails={handleOpenChatWithDetails}
                onBackToList={() => openAllChats(false)}
                onToggleTier={handleToggleTier}
                onToggleHidden={(id) => {
                  void handleToggleHidden(id);
                }}
                onTrashChats={(ids) => {
                  void handleTrashChats(ids);
                }}
                onBulkSetTier={handleBulkSetTier}
                onMoveChatsToProject={(ids, proj) =>
                  handleMoveChatsToProject(ids, proj)
                }
                onRenameProject={handleRenameProject}
                onPrunePart={handleDropPart}
                onPurgePart={handlePurgePartRequest}
                onPruneChatByClass={(chatId, targetClass) =>
                  handleDeletePartsByChatIds([chatId], targetClass)
                }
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
                remoteSearch={{
                  query: serverSearch.query,
                  ids: serverSearch.ids,
                  loading: serverSearch.loading,
                  error: serverSearch.error,
                  total: serverSearch.total,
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
                handleDeletePartsByChatIds(
                  Array.from(new Set(list.items.map((i) => i.chat_id))),
                  'thinking',
                  list.name
                )
              }
              onDeleteToolsInList={(list) =>
                handleDeletePartsByChatIds(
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
                handleDeletePartsByChatIds(ids, 'thinking', list.name)
              }
              onExportSmartListMarkdown={(list, ids) => {
                void exportChatIds(ids, `smart list "${list.name}"`);
              }}
            />
          )}

          {activeScreen === 'import' && (
            <ImportScreen
              batchesCount={batches.length}
              onRunMockImport={handleRunMockImport}
            />
          )}

          {activeScreen === 'storage' && (
            <StorageScreen
              stats={storageStats}
              onOpenChat={(id) => openChatInReader(id)}
              onToggleTier={handleToggleTier}
              onCompactReclaimable={handleCompactReclaimable}
              onPruneAllThinking={() => handleBulkDeleteClass('thinking')}
              onPruneAllToolOutputs={() => handleBulkDeleteClass('tool_output')}
              onOpenTrash={() => {
                setSettingsTab('trash');
                setActiveScreen('settings');
              }}
            />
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
              trashAutoCleanDays={trashAutoCleanDays}
              onChangeTrashAutoCleanDays={(days) => {
                setTrashAutoCleanDays(days);
                showSnackbar(
                  days === null
                    ? 'Trash auto-clean turned off'
                    : `Trash will auto-clean after ${days} days`
                );
              }}
              chats={chats}
              storageStats={storageStats}
              onOpenChat={(id) => openChatInReader(id)}
              onToggleTier={handleToggleTier}
              onCompactReclaimable={handleCompactReclaimable}
              onPruneAllThinking={() => handleBulkDeleteClass('thinking')}
              onPruneAllToolOutputs={() => handleBulkDeleteClass('tool_output')}
              onRestoreChat={(id) => {
                void handleRestoreChat(id);
              }}
              onPurgeChat={handlePurgeTrashChatRequest}
              onEmptyTrash={handleEmptyTrashRequest}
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
