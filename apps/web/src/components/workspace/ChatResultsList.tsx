/**
 * ChatResultsList.tsx
 *
 * What is in this file:
 * - `ChatResultsList`, the stateful chat-browser container rendered by the
 *   chats workspace screen.
 * - View-state persistence keys and `ChatResultsListProps`.
 * - Folder navigation state (provider/project path), sort/view/folder-first/
 *   subagent/this-folder-only preferences, context menu state, folder-creation
 *   dialog state, and selection state with range/shift selection helpers.
 * - Derived models: scoped results, folder model, current folders/rows,
 *   mixed folder/chat ordering, table grouping, tree entries and selection
 *   targets.
 * - Context-menu builders for folders and chats, grid/list/table/tree view
 *   rendering (delegating rows/tree to ChatResultsListRows.tsx), the folder
 *   creation dialog, status bar, empty states and browser chrome.
 */

import {
  Fragment,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import { ShortcutScope, useShortcut } from '../../state/shortcuts';
import {
  Archive,
  BookmarkPlus,
  Check,
  ChevronDown,
  ChevronRight,
  Download,
  Eye,
  EyeOff,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  Info,
  MoreHorizontal,
  MoveRight,
  Plus,
  Scissors,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type {
  Chat,
  ParsedFilterToken,
  SavedList,
  SearchRole,
  SmartList,
  SearchScope,
  SortRule,
  SourcePlatform,
  TagMatchMode,
} from '../../types/vault';
import { TooltipHint } from '../ui/tooltip';
import type { Project } from '../../types';
import { EmptyState } from '../ui/Primitives';
import { Button } from '../ui/button';
import { Checkbox } from '../ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../ui/dialog';
import { FilterToolbar } from '../ui/FilterToolbar';
import { Input } from '../ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '../ui/popover';
import { SourceIcon } from '../ui/source-icon';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '../ui/table';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '../ui/tooltip';
import {
  formatBytes,
  formatShortDate,
  SOURCE_LABELS,
} from '../../utils/format';
import { ChatResultRow } from './ChatResultRow';
import {
  compareChatsByRules,
  getChatSizeValue,
  getSearchScopeLabel,
} from './helpers';
import {
  buildFolderModel,
  compareFolderWithChat,
  compareFoldersByRules,
  type FolderNode,
} from './folder-model';
import {
  BrowserContextMenu,
  BrowserHeader,
  BrowserStatusBar,
  DEFAULT_SORT_RULES,
  FolderCard,
  usePersistentState,
  type BrowserMenuItem,
  type BrowserViewMode,
  type ContextMenuState,
} from '../browser/BrowserChrome';
import { projectFolderPrefKey } from '../layout/folder-icons';
import type { RemoteSearch, WorkspaceResultRow } from './types';
import type { ChatResultsListProps } from './ChatResultsListRows';
import {
  BrowserTable,
  BrowserTree,
  ChatListRow,
  FolderListRow,
  SelectionActionBar,
  flattenTreeEntries,
  type TreeEntry,
} from './ChatResultsListRows';

const VIEW_STORAGE_KEY = 'cv-browser-view-mode';
const FOLDERS_FIRST_STORAGE_KEY = 'cv-browser-folders-first';
const GROUP_BY_FOLDER_STORAGE_KEY = 'cv-browser-group-by-folder';
const SHOW_SUBAGENTS_STORAGE_KEY = 'cv-browser-show-subagents';
const THIS_FOLDER_ONLY_STORAGE_KEY = 'cv-browser-this-folder-only';


type PathState = {
  provider?: SourcePlatform;
  projectPath?: Array<{ key: string; name: string }>;
};

const EMPTY_PROJECT_PATH: Array<{ key: string; name: string }> = [];

export function ChatResultsList({
  chats,
  results,
  tokens,
  freeText,
  tagMatchMode,
  searchScope,
  searchRole,
  sortRules,
  focusSearchToken,
  onChangeTokens,
  onChangeFreeText,
  onChangeTagMatchMode,
  onChangeSearchScope,
  onChangeSearchRole,
  onChangeSortRules,
  onSaveSmartList,
  selectedIds,
  onChangeSelectedIds,
  openRowMenuId,
  onChangeOpenRowMenuId,
  openExportRowId,
  onChangeOpenExportRowId,
  rowMenuRef,
  exportMenuRef,
  remoteSearch,
  savedLists = [],
  smartLists = [],
  onApplySmartList,
  onTogglePinSmartList,
  onDeleteSmartList,
  onAddChatsToList,
  onCreateListWithChats,
  onAddTagToChats,
  onSelectChat,
  onOpenChatWithDetails,
  onToggleHidden,
  onMoveChatsToProject,
  projects = [],
  onCreateProject,
  onDeleteFolder,
  onPruneChatsByClass,
  onExportChat,
  onOpenImport,
  onDeleteChat,
}: ChatResultsListProps) {
  const [viewMode, setViewMode] = usePersistentState<BrowserViewMode>(
    VIEW_STORAGE_KEY,
    'grid',
    (value): value is BrowserViewMode =>
      value === 'grid' || value === 'list' || value === 'table' || value === 'tree',
  );
  const [foldersFirst, setFoldersFirst] = usePersistentState<boolean>(
    FOLDERS_FIRST_STORAGE_KEY,
    true,
    (value): value is boolean => typeof value === 'boolean',
  );
  const [groupByFolder, setGroupByFolder] = usePersistentState<boolean>(
    GROUP_BY_FOLDER_STORAGE_KEY,
    true,
    (value): value is boolean => typeof value === 'boolean',
  );
  const [showSubagents, setShowSubagents] = usePersistentState<boolean>(
    SHOW_SUBAGENTS_STORAGE_KEY,
    false,
    (value): value is boolean => typeof value === 'boolean',
  );
  const [thisFolderOnly, setThisFolderOnly] = usePersistentState<boolean>(
    THIS_FOLDER_ONLY_STORAGE_KEY,
    false,
    (value): value is boolean => typeof value === 'boolean',
  );
  const [path, setPath] = useState<PathState>({});
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [collapsedTreeKeys, setCollapsedTreeKeys] = useState<Record<string, boolean>>({});
  const [folderCreator, setFolderCreator] = useState<{
    source: SourcePlatform;
    parentId: string | null;
    label: string;
  } | null>(null);
  const [newFolderName, setNewFolderName] = useState('');
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const rangeAnchorRef = useRef<string | null>(null);

  useEffect(() => {
    const onOutside = (event: MouseEvent) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(event.target as Node)) {
        onChangeOpenExportRowId(null);
      }
      if (rowMenuRef.current && !rowMenuRef.current.contains(event.target as Node)) {
        onChangeOpenRowMenuId(null);
      }
    };
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, [exportMenuRef, rowMenuRef, onChangeOpenExportRowId, onChangeOpenRowMenuId]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0 });
  }, [path.provider, path.projectPath, viewMode, sortRules]);

  useEffect(() => {
    rangeAnchorRef.current = null;
  }, [path.provider, path.projectPath, viewMode]);

  useEffect(() => {
    setCollapsedTreeKeys({});
  }, [path.provider, path.projectPath, viewMode]);

  useEffect(() => {
    if (selectedIds.length === 0) rangeAnchorRef.current = null;
  }, [selectedIds.length]);

  const activeSortRules = sortRules.length > 0 ? sortRules : DEFAULT_SORT_RULES;
  const projectPath = path.projectPath ?? EMPTY_PROJECT_PATH;
  const deepestPathName = projectPath.length
    ? projectPath[projectPath.length - 1].name
    : undefined;

  const scopedResults = useMemo(() => {
    if (!thisFolderOnly || !path.provider) return results;
    return results.filter((row) => {
      if (row.chat.source !== path.provider) return false;
      if (deepestPathName && (row.chat.project_name.trim() || 'No project') !== deepestPathName) {
        return false;
      }
      return true;
    });
  }, [results, thisFolderOnly, path.provider, deepestPathName]);

  const remoteSearchActive = Boolean(remoteSearch?.active);
  const filtersActive =
    tokens.length > 0 || freeText.trim().length > 0 || remoteSearchActive;
  const includeEmptyProjects =
    !remoteSearchActive && tokens.length === 0 && freeText.trim() === '';

  const model = useMemo(
    () =>
      buildFolderModel({
        results: scopedResults,
        allChats: chats,
        showSubagents,
        projects,
        includeEmptyProjects,
      }),
    [scopedResults, chats, showSubagents, projects, includeEmptyProjects],
  );

  const providerNode = path.provider
    ? model.providers.find((folder) => folder.source === path.provider)
    : undefined;
  const projectNode = useMemo(() => {
    if (!providerNode || projectPath.length === 0) return undefined;
    let current: FolderNode | undefined;
    let list = providerNode.children;
    for (const segment of projectPath) {
      current = list.find((folder) => folder.key === segment.key);
      if (!current) return undefined;
      list = current.children;
    }
    return current;
  }, [providerNode, projectPath]);

  const childFolders = useMemo(() => {
    if (!path.provider) return model.providers;
    if (projectPath.length === 0) return providerNode?.children ?? [];
    return projectNode?.children ?? [];
  }, [path.provider, projectPath.length, model.providers, providerNode, projectNode]);

  const currentRows = useMemo(() => {
    if (!path.provider) return [];
    return projectNode?.rows ?? [];
  }, [path.provider, projectNode]);

  const sortedFolders = useMemo(
    () => [...childFolders].sort((a, b) => compareFoldersByRules(a, b, activeSortRules)),
    [childFolders, activeSortRules],
  );
  const sortedRows = useMemo(
    () =>
      [...currentRows].sort((a, b) => compareChatsByRules(a.chat, b.chat, activeSortRules)),
    [currentRows, activeSortRules],
  );
  const ungroupedRows = useMemo(() => {
    let rows: WorkspaceResultRow[];
    if (!path.provider) {
      rows = Array.from(model.byChatId.values());
    } else {
      const ids =
        projectPath.length > 0 ? projectNode?.chatIds ?? [] : providerNode?.chatIds ?? [];
      rows = ids
        .map((id) => model.byChatId.get(id))
        .filter((row): row is WorkspaceResultRow => Boolean(row));
    }
    return [...rows].sort((a, b) =>
      compareChatsByRules(a.chat, b.chat, activeSortRules),
    );
  }, [
    path.provider,
    projectPath.length,
    model.byChatId,
    projectNode,
    providerNode,
    activeSortRules,
  ]);

  const mixedEntries = useMemo(() => {
    type Entry =
      | { kind: 'folder'; folder: FolderNode }
      | { kind: 'row'; row: WorkspaceResultRow };
    if (foldersFirst) {
      return [
        ...sortedFolders.map((folder) => ({ kind: 'folder' as const, folder })),
        ...sortedRows.map((row) => ({ kind: 'row' as const, row })),
      ] as Entry[];
    }
    const entries: Entry[] = [
      ...sortedFolders.map((folder) => ({ kind: 'folder' as const, folder })),
      ...sortedRows.map((row) => ({ kind: 'row' as const, row })),
    ];
    entries.sort((a, b) => {
      if (a.kind === 'folder' && b.kind === 'folder') {
        return compareFoldersByRules(a.folder, b.folder, activeSortRules);
      }
      if (a.kind === 'row' && b.kind === 'row') {
        return compareChatsByRules(a.row.chat, b.row.chat, activeSortRules);
      }
      if (a.kind === 'folder' && b.kind === 'row') {
        return compareFolderWithChat(a.folder, b.row.chat, activeSortRules);
      }
      return -compareFolderWithChat((b as { kind: 'folder'; folder: FolderNode }).folder, (a as { kind: 'row'; row: WorkspaceResultRow }).row.chat, activeSortRules);
    });
    return entries;
  }, [foldersFirst, sortedFolders, sortedRows, activeSortRules]);

  const foldersForView = mixedEntries
    .filter((entry): entry is { kind: 'folder'; folder: FolderNode } => entry.kind === 'folder')
    .map((entry) => entry.folder);
  const rowsForView = mixedEntries
    .filter((entry): entry is { kind: 'row'; row: WorkspaceResultRow } => entry.kind === 'row')
    .map((entry) => entry.row);
  const tableGrouped = viewMode === 'table' && groupByFolder && !filtersActive;
  const tableFolders = tableGrouped ? foldersForView : [];
  const tableRows = viewMode === 'table' && !tableGrouped ? ungroupedRows : rowsForView;

  // Reorder folders/rows when foldersFirst false for list/table too
  const orderedItems = mixedEntries;
  const displayItemCount =
    viewMode === 'table' ? tableFolders.length + tableRows.length : orderedItems.length;

  const treeEntries = useMemo(() => {
    if (viewMode !== 'tree') return [] as TreeEntry[];
    return flattenTreeEntries(
      sortedFolders,
      sortedRows,
      0,
      collapsedTreeKeys,
      activeSortRules,
    );
  }, [viewMode, sortedFolders, sortedRows, collapsedTreeKeys, activeSortRules]);

  const toggleTreeFolder = (folder: FolderNode) => {
    setCollapsedTreeKeys((prev) => ({ ...prev, [folder.key]: !prev[folder.key] }));
  };
  const toggleTreeChat = (chatId: string) => {
    const key = `chat:${chatId}`;
    setCollapsedTreeKeys((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const selectionActive = selectedIds.length > 0;

  const selectionTargets = useMemo(() => {
    const entries: (
      | { kind: 'folder'; folder: FolderNode }
      | { kind: 'row'; row: WorkspaceResultRow }
    )[] =
      viewMode === 'tree'
        ? treeEntries.flatMap(
            (
              entry,
            ): (
              | { kind: 'folder'; folder: FolderNode }
              | { kind: 'row'; row: WorkspaceResultRow }
            )[] => {
              if (entry.kind === 'folder' && entry.folder) {
                return [{ kind: 'folder', folder: entry.folder }];
              }
              if (entry.row) return [{ kind: 'row', row: entry.row }];
              return [];
            },
          )
        : viewMode === 'table'
        ? tableGrouped
          ? [
              ...tableFolders.map((folder) => ({ kind: 'folder' as const, folder })),
              ...tableRows.map((row) => ({ kind: 'row' as const, row })),
            ]
          : tableRows.map((row) => ({ kind: 'row' as const, row }))
        : orderedItems;
    return entries.map((entry) =>
      entry.kind === 'folder'
        ? {
            key: `folder:${entry.folder.key}`,
            chatIds: entry.folder.chatIds,
          }
        : {
            key: `chat:${entry.row.chat.chat_id}`,
            chatIds: [entry.row.chat.chat_id],
          },
    );
  }, [
    viewMode,
    tableGrouped,
    tableFolders,
    tableRows,
    orderedItems,
    treeEntries,
  ]);

  const normalizeSelection = (next: (current: Set<string>) => Set<string>) => {
    const current = new Set(selectedIds);
    const result = next(current);
    onChangeSelectedIds(Array.from(result));
  };

  const toggleChatSelection = (chatId: string) => {
    normalizeSelection((current) => {
      if (current.has(chatId)) current.delete(chatId);
      else current.add(chatId);
      return current;
    });
  };

  const applyRangeSelection = (targetKey: string): boolean => {
    const to = selectionTargets.findIndex((target) => target.key === targetKey);
    if (to === -1) return false;
    const anchorKey = rangeAnchorRef.current;
    const from = anchorKey
      ? selectionTargets.findIndex((target) => target.key === anchorKey)
      : -1;
    if (from === -1) {
      rangeAnchorRef.current = targetKey;
      return false;
    }
    const start = Math.min(from, to);
    const end = Math.max(from, to);
    const ids = new Set<string>();
    for (let index = start; index <= end; index += 1) {
      for (const chatId of selectionTargets[index].chatIds) ids.add(chatId);
    }
    onChangeSelectedIds(Array.from(ids));
    return true;
  };

  const selectChatWithShift = (chatId: string, shiftKey = false) => {
    const targetKey = `chat:${chatId}`;
    if (shiftKey && applyRangeSelection(targetKey)) return;
    rangeAnchorRef.current = targetKey;
    toggleChatSelection(chatId);
  };

  const setFolderSelection = (folder: FolderNode, mode: 'toggle' | 'select' | 'invert' | 'clear') => {
    normalizeSelection((current) => {
      const ids = folder.chatIds;
      if (mode === 'clear') {
        for (const id of ids) current.delete(id);
        return current;
      }
      if (mode === 'invert') {
        for (const id of ids) {
          if (current.has(id)) current.delete(id);
          else current.add(id);
        }
        return current;
      }
      const allSelected = ids.length > 0 && ids.every((id) => current.has(id));
      if (mode === 'select' || (mode === 'toggle' && !allSelected)) {
        for (const id of ids) current.add(id);
      } else {
        for (const id of ids) current.delete(id);
      }
      return current;
    });
  };

  const selectFolderWithShift = (folder: FolderNode, shiftKey = false) => {
    const targetKey = `folder:${folder.key}`;
    if (shiftKey && applyRangeSelection(targetKey)) return;
    rangeAnchorRef.current = targetKey;
    setFolderSelection(folder, 'toggle');
  };

  const folderSelectionState = (folder: FolderNode) => {
    const ids = folder.chatIds;
    const selectedCount = ids.reduce((count, id) => count + (selectedSet.has(id) ? 1 : 0), 0);
    const all = ids.length > 0 && selectedCount === ids.length;
    const some = selectedCount > 0;
    return { all, some, indeterminate: some && !all };
  };

  const currentSelectableIds = useMemo(() => {
    if (projectPath.length > 0) return projectNode?.chatIds ?? [];
    if (path.provider) return providerNode?.chatIds ?? [];
    return Array.from(model.byChatId.keys());
  }, [path.provider, projectPath.length, projectNode, providerNode, model.byChatId]);

  const currentSelectionState = useMemo(() => {
    const selectedCount = currentSelectableIds.reduce(
      (count, id) => count + (selectedSet.has(id) ? 1 : 0),
      0,
    );
    const all = currentSelectableIds.length > 0 && selectedCount === currentSelectableIds.length;
    const some = selectedCount > 0;
    return { all, some, indeterminate: some && !all };
  }, [currentSelectableIds, selectedSet]);

  const toggleSelectAllCurrent = () => {
    normalizeSelection((current) => {
      if (currentSelectionState.all) {
        for (const id of currentSelectableIds) current.delete(id);
      } else {
        for (const id of currentSelectableIds) current.add(id);
      }
      return current;
    });
  };

  const invertCurrentSelection = () => {
    normalizeSelection((current) => {
      for (const id of currentSelectableIds) {
        if (current.has(id)) current.delete(id);
        else current.add(id);
      }
      return current;
    });
  };

  const openProvider = (source: SourcePlatform) => setPath({ provider: source });
  const openFolder = (folder: FolderNode) => {
    if (folder.level === 'provider') openProvider(folder.source);
    else setPath({ provider: folder.source, projectPath: folder.path });
  };

  const currentChatContextRows = (chatId: string): FolderNode | null => {
    if (projectNode) return projectNode;
    if (providerNode) {
      return (
        providerNode.children.find((child) => child.chatIds.includes(chatId)) ?? providerNode
      );
    }
    return model.providers.find((provider) => provider.chatIds.includes(chatId)) ?? null;
  };

  const currentFolderMenu = (category: 'all' | 'invert' | 'clear'): BrowserMenuItem[] => [
    {
      label: 'Select all in this folder',
      icon: <Check className="h-3.5 w-3.5 text-[var(--cv-ink-muted)]" />,
      disabled: currentSelectableIds.length === 0,
      onClick: () =>
        normalizeSelection((current) => {
          for (const id of currentSelectableIds) current.add(id);
          return current;
        }),
      ...(category === 'all' ? {} : {}),
    },
    {
      label: 'Invert selection in this folder',
      icon: <MoveRight className="h-3.5 w-3.5 text-[var(--cv-ink-muted)]" />,
      disabled: currentSelectableIds.length === 0,
      onClick: invertCurrentSelection,
    },
    {
      label: 'Deselect all in this folder',
      icon: <X className="h-3.5 w-3.5 text-[var(--cv-ink-muted)]" />,
      disabled: !currentSelectionState.some,
      onClick: () =>
        normalizeSelection((current) => {
          for (const id of currentSelectableIds) current.delete(id);
          return current;
        }),
    },
  ];

  const startCreateFolder = (
    source: SourcePlatform,
    parentId: string | null,
    label: string,
  ) => {
    if (!onCreateProject) return;
    setFolderCreator({ source, parentId, label });
    setNewFolderName('');
  };

  const cancelCreateFolder = () => {
    setFolderCreator(null);
    setNewFolderName('');
  };

  const submitCreateFolder = () => {
    if (!folderCreator || !onCreateProject) {
      cancelCreateFolder();
      return;
    }
    const name = newFolderName.trim();
    if (!name) {
      cancelCreateFolder();
      return;
    }
    void onCreateProject({
      name,
      parentId: folderCreator.parentId,
      source: folderCreator.source,
    });
    cancelCreateFolder();
  };

  const openFolderContextMenu = (event: React.MouseEvent, folder: FolderNode) => {
    event.preventDefault();
    event.stopPropagation();
    setContextMenu({
      x: event.clientX,
      y: event.clientY,
      items: [
        {
          label: 'Open',
          icon: <FolderOpen className="h-3.5 w-3.5 text-[var(--cv-ink-muted)]" />,
          onClick: () => openFolder(folder),
        },
        ...(onCreateProject
          ? [
              {
                label: folder.level === 'provider' ? 'New project' : 'New subfolder',
                icon: <FolderPlus className="h-3.5 w-3.5 text-[var(--cv-ink-muted)]" />,
                disabled: folder.level === 'project' && !folder.projectId,
                onClick: () =>
                  startCreateFolder(
                    folder.source,
                    folder.level === 'provider' ? null : folder.projectId ?? null,
                    folder.name,
                  ),
              },
            ]
          : []),
        {
          label: 'Select all in folder',
          icon: <Check className="h-3.5 w-3.5 text-[var(--cv-ink-muted)]" />,
          separatorBefore: true,
          onClick: () => setFolderSelection(folder, 'select'),
        },
        {
          label: 'Invert selection in folder',
          icon: <MoveRight className="h-3.5 w-3.5 text-[var(--cv-ink-muted)]" />,
          onClick: () => setFolderSelection(folder, 'invert'),
        },
        {
          label: 'Deselect all in folder',
          icon: <X className="h-3.5 w-3.5 text-[var(--cv-ink-muted)]" />,
          onClick: () => setFolderSelection(folder, 'clear'),
        },
        ...(onDeleteFolder && folder.level === 'project'
          ? [
              {
                label: 'Delete folder',
                icon: <Trash2 className="h-3.5 w-3.5" />,
                danger: true,
                separatorBefore: true,
                onClick: () =>
                  onDeleteFolder({
                    source: folder.source,
                    project: folder.name,
                    projectId: folder.projectId,
                    label: folder.name,
                  }),
              },
            ]
          : []),
      ],
    });
  };

  const openChatContextMenu = (event: React.MouseEvent, row: WorkspaceResultRow) => {
    event.preventDefault();
    event.stopPropagation();
    const { chat, matchedMessageId } = row;
    const parentFolder = currentChatContextRows(chat.chat_id);
    const selected = selectedSet.has(chat.chat_id);
    setContextMenu({
      x: event.clientX,
      y: event.clientY,
      items: [
        {
          label: 'Open chat',
          icon: <FolderOpen className="h-3.5 w-3.5 text-[var(--cv-ink-muted)]" />,
          onClick: () => onSelectChat(chat.chat_id, matchedMessageId),
        },
        {
          label: selected ? 'Deselect chat' : 'Select chat',
          icon: selected ? <X className="h-3.5 w-3.5 text-[var(--cv-ink-muted)]" /> : <Check className="h-3.5 w-3.5 text-[var(--cv-ink-muted)]" />,
          onClick: () => toggleChatSelection(chat.chat_id),
        },
        ...(parentFolder
          ? [
              {
                label: 'Select all in folder',
                separatorBefore: true,
                onClick: () => setFolderSelection(parentFolder, 'select'),
              },
              {
                label: 'Invert selection in folder',
                onClick: () => setFolderSelection(parentFolder, 'invert'),
              },
            ]
          : []),
        {
          label: 'Export .mbsksacc',
          icon: <Download className="h-3.5 w-3.5 text-[var(--cv-ink-muted)]" />,
          separatorBefore: true,
          onClick: () => onExportChat(chat, 'bin'),
        },
        {
          label: 'Export Markdown (.md)',
          icon: <Download className="h-3.5 w-3.5 text-[var(--cv-ink-muted)]" />,
          onClick: () => onExportChat(chat, 'markdown_zip'),
        },
        {
          label: 'Details & edit',
          icon: <Info className="h-3.5 w-3.5 text-[var(--cv-ink-muted)]" />,
          onClick: () => onOpenChatWithDetails(chat.chat_id),
        },
        {
          label: chat.hidden ? 'Unarchive chat' : 'Archive chat',
          icon: chat.hidden ? <Eye className="h-3.5 w-3.5 text-[var(--cv-ink-muted)]" /> : <EyeOff className="h-3.5 w-3.5 text-[var(--cv-ink-muted)]" />,
          onClick: () => onToggleHidden(chat.chat_id),
        },
        ...(onDeleteChat
          ? [
              {
                label: 'Delete permanently…',
                icon: <Trash2 className="h-3.5 w-3.5" />,
                danger: true,
                separatorBefore: true,
                onClick: () => onDeleteChat(chat.chat_id),
              },
            ]
          : []),
      ],
    });
  };

  const availableProjects = useMemo(
    () => Array.from(new Set(chats.map((chat) => chat.project_name))).sort(),
    [chats],
  );

  const handleAddToken = (tok: ParsedFilterToken) => {
    if (tokens.some((token) => token.key === tok.key && token.value === tok.value)) return;
    onChangeTokens([...tokens, tok]);
  };
  const handleRemoveTokenByMatch = (key: ParsedFilterToken['key'], value: string) => {
    onChangeTokens(tokens.filter((token) => !(token.key === key && token.value === value)));
  };
  const handleSetDateTokens = (after?: string, before?: string) => {
    const base = tokens.filter((token) => token.key !== 'after' && token.key !== 'before');
    if (after) base.push({ key: 'after', value: after });
    if (before) base.push({ key: 'before', value: before });
    onChangeTokens(base);
  };

  const totalChats = model.byChatId.size;
  const folderCount = childFolders.length;
  const selectedSize = selectedIds.reduce((sum, id) => {
    const row = model.byChatId.get(id);
    return sum + (row ? getChatSizeValue(row.chat) : 0);
  }, 0);

  const renderFolderGridCard = (folder: FolderNode) => {
    const state = folderSelectionState(folder);
    const prefKey =
      folder.level === 'project'
        ? projectFolderPrefKey({
            projectId: folder.projectId,
            source: folder.source,
            path: folder.workspacePath,
            name: folder.name,
          })
        : undefined;
    const previewItems =
      folder.children.length > 0
        ? folder.children.slice(0, 6).map((child) => child.name)
        : folder.rows.slice(0, 6).map((row) => row.chat.title);
    return (
      <FolderCard
        key={folder.key}
        testId={`folder-card-${folder.key}`}
        name={folder.name}
        itemCount={folder.itemCount}
        sizeLabel={folder.sizeBytes > 0 ? formatBytes(folder.sizeBytes) : undefined}
        prefKey={prefKey}
        previewItems={previewItems}
        subtitle={
          folder.level === 'project'
            ? SOURCE_LABELS[folder.source]
            : `${folder.children.length} ${folder.children.length === 1 ? 'folder' : 'folders'}`
        }
        selected={state.all}
        indeterminate={state.indeterminate}
        selectionActive={selectionActive}
        onSelect={(shiftKey) => selectFolderWithShift(folder, shiftKey)}
        onOpen={() => openFolder(folder)}
        onContextMenu={(event) => openFolderContextMenu(event, folder)}
        icon={
          folder.level === 'provider' ? (
            <SourceIcon source={folder.source} className="h-6 w-6" />
          ) : (
            <FolderOpen className="h-6 w-6" />
          )
        }
      />
    );
  };

  const renderChatGridCard = (row: WorkspaceResultRow) => {
    const { chat } = row;
    const rowMenuOpen = openRowMenuId === chat.chat_id;
    return (
      <ChatResultRow
        key={chat.chat_id}
        chat={chat}
        snippet={row.snippet}
        snippetLabel={row.snippetLabel}
        matchedMessageId={row.matchedMessageId}
        selected={selectedSet.has(chat.chat_id)}
        selectionActive={selectionActive}
        exportMenuOpen={openExportRowId === chat.chat_id}
        rowMenuOpen={rowMenuOpen}
        exportMenuRef={exportMenuRef}
        rowMenuRef={rowMenuRef}
        onToggleSelect={(shiftKey) => selectChatWithShift(chat.chat_id, shiftKey)}
        onSelectChat={onSelectChat}
        onAddToken={handleAddToken}
        onToggleExportMenu={() =>
          onChangeOpenExportRowId(openExportRowId === chat.chat_id ? null : chat.chat_id)
        }
        onExport={(format) => {
          onChangeOpenExportRowId(null);
          onExportChat(chat, format);
        }}
        onToggleRowMenu={() =>
          onChangeOpenRowMenuId(rowMenuOpen ? null : chat.chat_id)
        }
        onOpenChatWithDetails={(chatId) => {
          onChangeOpenRowMenuId(null);
          onOpenChatWithDetails(chatId);
        }}
        onToggleHidden={(chatId) => {
          onChangeOpenRowMenuId(null);
          onToggleHidden(chatId);
        }}
        onDeleteChat={
          onDeleteChat
            ? (chatId) => {
                onChangeOpenRowMenuId(null);
                onDeleteChat(chatId);
              }
            : undefined
        }
        onContextMenu={(event) => openChatContextMenu(event, row)}
      />
    );
  };

  const crumbs = useMemo(() => {
    const items: { label: string; icon?: ReactNode; onClick?: () => void; title?: string }[] = [
      {
        label: path.provider ? 'All chats' : 'All chats',
        icon: <FolderOpen className="h-3.5 w-3.5" />,
        onClick: path.provider ? () => setPath({}) : undefined,
      },
    ];
    if (path.provider) {
      items.push({
        label: SOURCE_LABELS[path.provider] ?? path.provider,
        icon: <SourceIcon source={path.provider} className="h-3.5 w-3.5" />,
        onClick:
          projectPath.length > 0
            ? () => setPath({ provider: path.provider })
            : undefined,
      });
    }
    if (path.provider && projectPath.length > 0) {
      projectPath.forEach((segment, index) => {
        const isLast = index === projectPath.length - 1;
        items.push({
          label: segment.name,
          icon: <Folder className="h-3.5 w-3.5" />,
          onClick: isLast
            ? undefined
            : () =>
                setPath({
                  provider: path.provider,
                  projectPath: projectPath.slice(0, index + 1),
                }),
        });
      });
    }
    return items;
  }, [path.provider, projectPath]);

  const currentProjectParentId =
    projectPath.length > 0 ? projectNode?.projectId ?? null : null;
  const currentCreateLabel =
    projectPath.length > 0
      ? projectNode?.name ?? deepestPathName ?? 'folder'
      : SOURCE_LABELS[path.provider ?? 'opencode'] ?? path.provider ?? 'provider';
  const canCreateHere =
    Boolean(onCreateProject) &&
    Boolean(path.provider) &&
    (projectPath.length === 0 || Boolean(projectNode?.projectId));

  useShortcut('search.clearFilters', () => {
    onChangeTokens([]);
    onChangeFreeText('');
  });

  return (
    <ShortcutScope scope="search">
    <div className="mx-auto flex h-full min-h-0 w-full max-w-[1220px] flex-col gap-3 p-3 sm:p-6">
      <div className="shrink-0">
        <FilterToolbar
          chats={chats}
          tokens={tokens}
          freeText={freeText}
          tagMatchMode={tagMatchMode}
          searchScope={searchScope}
          searchRole={searchRole}
          resultCount={results.length}
          focusSearchToken={focusSearchToken}
          onAddToken={handleAddToken}
          onRemoveToken={(idx) => onChangeTokens(tokens.filter((_, i) => i !== idx))}
          onRemoveTokenByMatch={handleRemoveTokenByMatch}
          onSetDateTokens={handleSetDateTokens}
          onChangeFreeText={onChangeFreeText}
          onClearAll={() => {
            onChangeTokens([]);
            onChangeFreeText('');
          }}
          onChangeTagMatchMode={onChangeTagMatchMode}
          onChangeSearchScope={onChangeSearchScope}
          onChangeSearchRole={onChangeSearchRole}
          onSaveSmartList={onSaveSmartList}
          smartLists={smartLists}
          savedLists={savedLists}
          onApplySmartList={onApplySmartList}
          onTogglePinSmartList={onTogglePinSmartList}
          onDeleteSmartList={onDeleteSmartList}
        />
      </div>

      {selectedIds.length > 0 && (
        <SelectionActionBar
          selectedIds={selectedIds}
          chats={chats}
          savedLists={savedLists}
          projects={projects}
          onMoveChatsToProject={onMoveChatsToProject}
          onAddChatsToList={onAddChatsToList}
          onCreateListWithChats={onCreateListWithChats}
          onAddTagToChats={onAddTagToChats}
          onPruneChatsByClass={onPruneChatsByClass}
          onClear={() => onChangeSelectedIds([])}
        />
      )}

      {results.length === 0 ? (
        <EmptyState
          icon={<Archive className="h-5 w-5" />}
          title={
            remoteSearchActive && remoteSearch?.loading
              ? 'Searching conversations…'
              : 'No conversations match'
          }
          description={
            remoteSearchActive && remoteSearch?.loading
              ? 'Looking up matching messages on the server.'
              : remoteSearchActive && remoteSearch?.error
                ? `Server search failed: ${remoteSearch.error}`
                : 'Try removing a filter token or widening your search scope.'
          }
          actionLabel={tokens.length > 0 || freeText ? 'Clear Filters' : 'Import Chats'}
          onAction={() => {
            if (tokens.length > 0 || freeText) {
              onChangeTokens([]);
              onChangeFreeText('');
            } else onOpenImport();
          }}
        />
      ) : (
        <div
          className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[var(--cv-surface)]"
          data-testid="conversation-list"
        >
          <BrowserHeader
            crumbs={crumbs}
            viewMode={viewMode}
            onChangeViewMode={setViewMode}
            sortRules={activeSortRules}
            onChangeSortRules={onChangeSortRules}
            foldersFirst={foldersFirst}
            onChangeFoldersFirst={setFoldersFirst}
            groupByFolder={groupByFolder && !filtersActive}
            onChangeGroupByFolder={setGroupByFolder}
            groupByFolderDisabled={filtersActive}
            showSubagents={showSubagents}
            onChangeShowSubagents={setShowSubagents}
            thisFolderOnly={thisFolderOnly}
            onChangeThisFolderOnly={setThisFolderOnly}
            extraActions={
              onCreateProject && path.provider ? (
                <TooltipProvider delay={200}>
                  <Tooltip>
                    <TooltipTrigger
                      render={
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          disabled={!canCreateHere}
                          onClick={() =>
                            startCreateFolder(
                              path.provider!,
                              currentProjectParentId,
                              currentCreateLabel,
                            )
                          }
                          aria-label="New folder"
                          data-testid="search-new-folder"
                          className="rounded-lg border border-[var(--cv-border)] bg-[var(--cv-surface)] text-[var(--cv-accent)] shadow-none hover:bg-[var(--cv-surface-tonal)] hover:text-[var(--cv-accent)]"
                        />
                      }
                    >
                      <FolderPlus className="h-3.5 w-3.5" />
                    </TooltipTrigger>
                    <TooltipContent side="bottom" sideOffset={6}>
                      New folder
                    </TooltipContent>
                  </Tooltip>
                </TooltipProvider>
              ) : undefined
            }
          />

          <div
            ref={scrollRef}
            className="cv-scroll min-h-0 flex-1 overflow-y-auto px-4 py-4"
            data-testid="conversation-list-scroll"
            onContextMenu={(event) => {
              if (event.defaultPrevented) return;
              event.preventDefault();
              setContextMenu({
                x: event.clientX,
                y: event.clientY,
                items: currentFolderMenu('all'),
              });
            }}
          >
            {displayItemCount === 0 ? (
              <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-[var(--cv-border)] px-6 py-14 text-center">
                <FolderOpen className="mb-2 h-6 w-6 text-[var(--cv-ink-subtle)]" />
                <div className="text-sm font-medium text-[var(--cv-ink)]">
                  {path.provider
                    ? thisFolderOnly || tokens.length > 0 || freeText
                      ? 'No matches in this folder'
                      : 'This folder is empty'
                    : 'No conversations match'}
                </div>
                {path.provider && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    onClick={() => setPath({})}
                    className="mt-2 text-xs text-[var(--cv-accent)] hover:bg-transparent hover:underline"
                  >
                    Back to all folders
                  </Button>
                )}
              </div>
            ) : viewMode === 'table' ? (
              <BrowserTable
                folders={tableFolders}
                rows={tableRows}
                selectedIds={selectedSet}
                selectionActive={selectionActive}
                folderSelection={folderSelectionState}
                onToggleFolder={(folder, shiftKey) => selectFolderWithShift(folder, shiftKey)}
                onToggleRow={(chatId, shiftKey) => selectChatWithShift(chatId, shiftKey)}
                onOpenFolder={openFolder}
                onOpenChat={(row) => onSelectChat(row.chat.chat_id, row.matchedMessageId)}
                onFolderContextMenu={openFolderContextMenu}
                onChatContextMenu={openChatContextMenu}
              />
            ) : viewMode === 'list' ? (
              <div role="list" className="space-y-1">
                {orderedItems.map((entry, index) => (
                  <Fragment
                    key={
                      entry.kind === 'folder'
                        ? `folder:${entry.folder.key}`
                        : `chat:${entry.row.chat.chat_id}`
                    }
                  >
                    {index > 0 && (
                      <div
                        role="separator"
                        aria-orientation="horizontal"
                        className="h-px bg-[var(--cv-border)]"
                      />
                    )}
                    {entry.kind === 'folder' ? (
                      <FolderListRow
                        folder={entry.folder}
                        selected={folderSelectionState(entry.folder).all}
                        indeterminate={folderSelectionState(entry.folder).indeterminate}
                        selectionActive={selectionActive}
                        onToggleSelect={(shiftKey) => selectFolderWithShift(entry.folder, shiftKey)}
                        onOpen={() => openFolder(entry.folder)}
                        onContextMenu={(event) => openFolderContextMenu(event, entry.folder)}
                      />
                    ) : (
                      <ChatListRow
                        row={entry.row}
                        selected={selectedSet.has(entry.row.chat.chat_id)}
                        selectionActive={selectionActive}
                        onToggleSelect={(shiftKey) =>
                          selectChatWithShift(entry.row.chat.chat_id, shiftKey)
                        }
                        onOpen={() =>
                          onSelectChat(entry.row.chat.chat_id, entry.row.matchedMessageId)
                        }
                        onContextMenu={(event) => openChatContextMenu(event, entry.row)}
                      />
                    )}
                  </Fragment>
                ))}
              </div>
            ) : viewMode === 'tree' ? (
              <BrowserTree
                entries={treeEntries}
                collapsed={collapsedTreeKeys}
                selectedIds={selectedSet}
                selectionActive={selectionActive}
                folderSelection={folderSelectionState}
                onToggleExpand={toggleTreeFolder}
                onToggleChat={toggleTreeChat}
                onToggleFolder={(folder, shiftKey) => selectFolderWithShift(folder, shiftKey)}
                onToggleRow={(chatId, shiftKey) => selectChatWithShift(chatId, shiftKey)}
                onOpenChat={(row) => onSelectChat(row.chat.chat_id, row.matchedMessageId)}
                onFolderContextMenu={openFolderContextMenu}
                onChatContextMenu={openChatContextMenu}
              />
            ) : (
              <div
                role="list"
                className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4"
              >
                {orderedItems.map((entry) =>
                  entry.kind === 'folder' ? (
                    renderFolderGridCard(entry.folder)
                  ) : (
                    renderChatGridCard(entry.row)
                  ),
                )}
              </div>
            )}
          </div>

          <BrowserStatusBar
            left={
              <span className="inline-flex items-center gap-2">
                {selectionActive && (
                  <Checkbox
                    checked={currentSelectionState.all}
                    indeterminate={currentSelectionState.indeterminate}
                    onCheckedChange={toggleSelectAllCurrent}
                    aria-label="Select all in current folder"
                    className="h-3.5 w-3.5 rounded"
                  />
                )}
                <span className="tabular-nums">
                  {totalChats} {totalChats === 1 ? 'conversation' : 'conversations'}
                </span>
                {folderCount > 0 && (
                  <span className="text-[var(--cv-ink-subtle)]">
                    · {folderCount} {folderCount === 1 ? 'folder' : 'folders'}
                  </span>
                )}
                {selectedIds.length > 0 && (
                  <span className="text-[var(--cv-accent-ink)]">
                    · {selectedIds.length} selected
                    {selectedSize > 0 ? ` · ${formatBytes(selectedSize)}` : ''}
                  </span>
                )}
              </span>
            }
            middle={
              <span className="text-[var(--cv-ink-subtle)]">
                {path.provider
                  ? [SOURCE_LABELS[path.provider], ...projectPath.map((segment) => segment.name)]
                      .filter(Boolean)
                      .join(' / ')
                  : 'All sources / projects'}
              </span>
            }
            right={
              <span className="inline-flex items-center gap-2">
                {remoteSearchActive && remoteSearch?.loading && (
                  <span className="text-[var(--cv-accent)]">Searching…</span>
                )}
                {remoteSearchActive && remoteSearch?.error && (
                  <span className="text-[var(--cv-danger)]">Search failed</span>
                )}
                <span className="text-[var(--cv-ink-subtle)]">
                  {getSearchScopeLabel(searchScope, searchRole)}
                </span>
              </span>
            }
          />
        </div>
      )}

      {folderCreator && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) cancelCreateFolder();
          }}
        >
          <DialogContent
            showCloseButton
            data-testid="search-folder-creator"
            className="gap-4 rounded-2xl border border-[var(--cv-border)] bg-[var(--cv-surface)] p-5 text-[var(--cv-ink)] shadow-xl sm:max-w-sm"
          >
            <form
              onSubmit={(event) => {
                event.preventDefault();
                submitCreateFolder();
              }}
              className="grid gap-4"
            >
              <DialogHeader className="gap-1.5 text-left">
                <DialogTitle className="flex items-center gap-2 font-display text-sm font-semibold text-[var(--cv-ink)]">
                  <FolderPlus className="h-4 w-4 text-[var(--cv-accent)]" />
                  New {folderCreator.parentId ? 'subfolder' : 'folder'}
                </DialogTitle>
                <DialogDescription className="text-xs text-[var(--cv-ink-muted)]">
                  Creating in{' '}
                  <strong className="font-medium text-[var(--cv-ink)]">
                    {folderCreator.label}
                  </strong>
                </DialogDescription>
              </DialogHeader>
              <Input
                type="text"
                autoFocus
                value={newFolderName}
                onChange={(event) => setNewFolderName(event.target.value)}
                placeholder="Folder name"
                aria-label="New folder name"
                data-testid="search-new-folder-input"
                className="h-9 w-full rounded-lg border-[var(--cv-border)] bg-[var(--cv-surface)] px-3 text-xs"
              />
              <DialogFooter className="gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={cancelCreateFolder}
                  className="h-8 rounded-lg px-3 text-xs"
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  size="sm"
                  disabled={!newFolderName.trim()}
                  className="h-8 rounded-lg px-3 text-xs"
                >
                  Create
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      )}

      <BrowserContextMenu menu={contextMenu} onClose={() => setContextMenu(null)} />
    </div>
    </ShortcutScope>
  );
}
