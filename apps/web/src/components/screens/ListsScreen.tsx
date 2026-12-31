import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  Bookmark,
  ChevronDown,
  ChevronRight,
  Folder,
  FolderOpen,
  MessageSquare,
  Pin,
  Plus,
  Scissors,
  Trash2,
} from 'lucide-react';
import { decodeChatId } from '../../state/vault';
import type {
  Chat,
  SavedList,
  SmartList,
  SortKey,
  SortRule,
  SourcePlatform,
} from '../../types/vault';
import {
  formatBytes,
  formatShortDate,
  SOURCE_LABELS,
} from '../../utils/format';
import { validateListName } from '@archive-chat/shared/validation';
import {
  BrowserContextMenu,
  BrowserHeader,
  BrowserStatusBar,
  FolderCard,
  usePersistentState,
  type BrowserMenuItem,
  type BrowserViewMode,
  type ContextMenuState,
} from '../browser/BrowserChrome';
import { FolderGlyph, listFolderPrefKey } from '../layout/folder-icons';
import { EmptyState } from '../ui/Primitives';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '../ui/popover';
import { SourceIcon } from '../ui/source-icon';
import { TooltipHint } from '../ui/tooltip';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '../ui/table';
import { getChatSizeValue } from '../workspace/helpers';

const LISTS_VIEW_KEY = 'cv-lists-view-mode';
const LISTS_FOLDERS_FIRST_KEY = 'cv-lists-folders-first';
const LISTS_SORT_KEY = 'cv-lists-sort-rules';

interface ListFolder {
  key: string;
  name: string;
  pinned: boolean;
  createdAt: string;
  subtitle?: string;
  itemCount: number;
  sizeBytes: number;
  list: SavedList;
}

interface ListTreeEntry {
  kind: 'folder' | 'item';
  depth: number;
  folder?: ListFolder;
  item?: SavedList['items'][number];
  ownerList?: SavedList | null;
}

function timestamp(value: string | null | undefined): number {
  if (!value) return 0;
  const ms = new Date(value).getTime();
  return Number.isNaN(ms) ? 0 : ms;
}

function listFolderValue(folder: ListFolder, key: SortKey): number | string {
  switch (key) {
    case 'created_at':
    case 'updated_at':
      return timestamp(folder.createdAt);
    case 'size':
      return folder.sizeBytes;
    case 'messages':
      return folder.itemCount;
    case 'source':
      return '';
    case 'title':
    case 'project':
    default:
      return folder.name;
  }
}

function compareListFolders(a: ListFolder, b: ListFolder, rules: SortRule[]): number {
  for (const rule of rules) {
    const av = listFolderValue(a, rule.key);
    const bv = listFolderValue(b, rule.key);
    const delta =
      typeof av === 'number' && typeof bv === 'number'
        ? av - bv
        : String(av).localeCompare(String(bv), undefined, { sensitivity: 'base' });
    if (delta !== 0) return rule.direction === 'asc' ? delta : -delta;
  }
  return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
}

function ListChatCard({
  chat,
  label,
  title,
  source,
  itemMeta,
  onOpen,
  onRemove,
}: {
  chat?: Chat;
  label: string;
  title?: string;
  source?: SourcePlatform;
  itemMeta?: string;
  onOpen: () => void;
  onRemove?: () => void;
}) {
  const heading = title ?? chat?.title ?? label;
  const sourcePlatform = source ?? chat?.source;
  const sizeBytes = chat ? getChatSizeValue(chat) : 0;
  return (
    <div className="group relative flex flex-col rounded-xl border border-[var(--cv-border)] bg-[var(--cv-surface)] p-3.5 transition-colors hover:border-[var(--cv-border-strong)] hover:bg-[var(--cv-surface-tonal)]/30">
      <button
        type="button"
        onClick={onOpen}
        className="flex min-w-0 items-start gap-2 text-left cursor-pointer"
      >
        {sourcePlatform ? (
          <span className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-[var(--cv-surface-tonal)] text-[var(--cv-ink-muted)]">
            <SourceIcon source={sourcePlatform} className="h-3 w-3" />
          </span>
        ) : (
          <MessageSquare className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--cv-accent)]" />
        )}
        <span className="min-w-0 flex-1">
          <span className="line-clamp-2 block text-[13px] font-medium leading-snug text-[var(--cv-ink)] group-hover:text-[var(--cv-accent)]">
            {heading}
          </span>
          {itemMeta && (
            <span className="mt-1 block truncate font-mono text-[10px] text-[var(--cv-ink-subtle)]">
              {itemMeta}
            </span>
          )}
        </span>
      </button>
      <div className="mt-2 flex items-center gap-1.5 text-[11px] text-[var(--cv-ink-subtle)] tabular-nums">
        {chat ? (
          <>
            <span>{formatShortDate(chat.created_at)}</span>
            <span aria-hidden="true">·</span>
            <span>{SOURCE_LABELS[chat.source]}</span>
            <span aria-hidden="true">·</span>
            <span className="truncate">{chat.project_name}</span>
            {sizeBytes > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono">{formatBytes(sizeBytes)}</span>
              </>
            )}
          </>
        ) : (
          <span className="truncate">Saved reference</span>
        )}
        {onRemove && (
          <TooltipHint content="Remove from list">
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label={`Remove ${heading} from list`}
            onClick={onRemove}
            className="ml-auto h-6 w-6 rounded p-0 text-[var(--cv-ink-subtle)] hover:bg-[var(--cv-danger-bg)] hover:text-[var(--cv-danger)]"
          >
            <Trash2 className="h-3 w-3" />
          </Button>
          </TooltipHint>
        )}
      </div>
    </div>
  );
}

function NewListControl({
  label,
  parentId,
  onCreate,
}: {
  label: string;
  parentId: string | null;
  onCreate: (name: string, parentId?: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const submit = () => {
    const parsed = validateListName(name);
    if (!parsed.ok) return;
    onCreate(parsed.value, parentId);
    setName('');
    setOpen(false);
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            type="button"
            variant="outline"
            size="xs"
            className="h-8 gap-1.5 rounded-lg border-[var(--cv-border)] bg-[var(--cv-surface)] px-2.5 text-[11px] font-medium text-[var(--cv-ink)] shadow-none hover:bg-[var(--cv-surface-tonal)] cursor-pointer"
          />
        }
      >
        <Plus className="h-3.5 w-3.5" />
        <span>{label}</span>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        sideOffset={6}
        className="w-64 gap-0 rounded-xl border border-[var(--cv-border)] bg-[var(--cv-surface)] p-2.5 shadow-xl"
      >
        <div className="pb-2 text-xs font-semibold text-[var(--cv-ink)]">
          {label}
        </div>
        <div className="flex items-center gap-1.5">
          <Input
            type="text"
            value={name}
            autoFocus
            onChange={(event) => setName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') submit();
            }}
            placeholder="List name…"
            data-testid="lists-new-input"
            className="h-8 flex-1 rounded-lg border-[var(--cv-border)] bg-[var(--cv-surface-tonal)] px-2 text-xs"
          />
          <Button
            type="button"
            size="xs"
            data-testid="lists-create-btn"
            disabled={!name.trim()}
            onClick={submit}
            className="h-8 rounded-lg px-2.5 text-[11px]"
          >
            Create
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

export function ListsScreen({
  chats,
  lists,
  onCreateList,
  onTogglePinList,
  onDeleteList,
  onOpenItem,
  onRemoveItem,
  onDeleteThinkingInList,
  onDeleteToolsInList,
}: {
  chats: Chat[];
  lists: SavedList[];
  /**
   * Temporarily accepted for backwards compatibility while saved searches move
   * into the Search UI. Smart lists are no longer rendered on the Lists page.
   */
  smartLists?: SmartList[];
  onCreateList: (name: string, parentId?: string | null) => void;
  onTogglePinList: (listId: string) => void;
  onDeleteList: (listId: string, deleteChats?: boolean) => void;
  onOpenItem: (chatId: string, messageId?: string) => void;
  onRemoveItem: (listId: string, itemId: string) => void;
  onDeleteThinkingInList: (list: SavedList) => void;
  onDeleteToolsInList: (list: SavedList) => void;
  /** @deprecated Smart lists live in Search now. */
  onApplySmartList?: (list: SmartList) => void;
  /** @deprecated Smart lists live in Search now. */
  onTogglePinSmartList?: (smartId: string) => void;
  /** @deprecated Smart lists live in Search now. */
  onDeleteSmartList?: (smartId: string) => void;
  /** @deprecated Smart lists live in Search now. */
  onDeleteThinkingInSmartList?: (list: SmartList, matchingIds: string[]) => void;
}) {
  const [viewMode, setViewMode] = usePersistentState<BrowserViewMode>(
    LISTS_VIEW_KEY,
    'grid',
    (value): value is BrowserViewMode =>
      value === 'grid' || value === 'list' || value === 'table' || value === 'tree',
  );
  const [foldersFirst, setFoldersFirst] = usePersistentState<boolean>(
    LISTS_FOLDERS_FIRST_KEY,
    true,
    (value): value is boolean => typeof value === 'boolean',
  );
  const [sortRules, setSortRules] = usePersistentState<SortRule[]>(
    LISTS_SORT_KEY,
    [{ key: 'title', direction: 'asc' }],
    (value): value is SortRule[] => Array.isArray(value) && value.length > 0,
  );
  const [path, setPath] = useState<{ listId?: string }>({});
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [collapsedTreeKeys, setCollapsedTreeKeys] = useState<Record<string, boolean>>({});
  useEffect(() => {
    setCollapsedTreeKeys({});
  }, [path.listId, viewMode]);

  const nonTrashed = useMemo(() => chats.filter((chat) => !chat.trashed), [chats]);
  const chatById = useMemo(() => {
    const map = new Map<string, Chat>();
    for (const chat of nonTrashed) {
      map.set(chat.chat_id, chat);
      map.set(chat.source_session_id, chat);
      map.set(decodeChatId(chat.chat_id).sessionId, chat);
    }
    return map;
  }, [nonTrashed]);

  const listById = useMemo(() => new Map(lists.map((list) => [list.list_id, list])), [lists]);
  const childrenByParent = useMemo(() => {
    const map = new Map<string | null, SavedList[]>();
    for (const list of lists) {
      const parentKey = list.parent_id && listById.has(list.parent_id) ? list.parent_id : null;
      const bucket = map.get(parentKey) ?? [];
      bucket.push(list);
      map.set(parentKey, bucket);
    }
    return map;
  }, [lists, listById]);

  const descendantStats = (listId: string): { count: number; sizeBytes: number; chatIds: string[] } => {
    const list = listById.get(listId);
    const chatIds: string[] = [];
    let sizeBytes = 0;
    for (const item of list?.items ?? []) {
      chatIds.push(item.chat_id);
      const chat = chatById.get(item.chat_id);
      if (chat) sizeBytes += getChatSizeValue(chat);
    }
    for (const child of childrenByParent.get(listId) ?? []) {
      const nested = descendantStats(child.list_id);
      chatIds.push(...nested.chatIds);
      sizeBytes += nested.sizeBytes;
    }
    return { count: chatIds.length, sizeBytes, chatIds };
  };

  const currentList = path.listId ? listById.get(path.listId) : undefined;

  const rootFolders: ListFolder[] = useMemo(() => {
    if (path.listId) return [];
    return (childrenByParent.get(null) ?? []).map((list) => {
      const stats = descendantStats(list.list_id);
      const childCount = (childrenByParent.get(list.list_id) ?? []).length;
      return {
        key: `list:${list.list_id}`,
        name: list.name,
        pinned: list.pinned,
        createdAt: list.created_at ?? '',
        subtitle:
          childCount > 0
            ? `${childCount} ${childCount === 1 ? 'sublist' : 'sublists'}`
            : 'List folder',
        itemCount: stats.count,
        sizeBytes: stats.sizeBytes,
        list,
      };
    });
  }, [path.listId, childrenByParent, listById]);

  const childFolders: ListFolder[] = useMemo(() => {
    if (!path.listId) return [];
    return (childrenByParent.get(path.listId) ?? []).map((list) => {
      const stats = descendantStats(list.list_id);
      const childCount = (childrenByParent.get(list.list_id) ?? []).length;
      return {
        key: `list:${list.list_id}`,
        name: list.name,
        pinned: list.pinned,
        createdAt: list.created_at ?? '',
        subtitle:
          childCount > 0
            ? `${childCount} ${childCount === 1 ? 'sublist' : 'sublists'}`
            : 'Sublist',
        itemCount: stats.count,
        sizeBytes: stats.sizeBytes,
        list,
      };
    });
  }, [path.listId, childrenByParent]);

  const visibleFolders = useMemo(() => {
    const source = path.listId ? childFolders : rootFolders;
    return [...source].sort((a, b) => compareListFolders(a, b, sortRules));
  }, [path.listId, childFolders, rootFolders, sortRules]);

  const sortedItems = useMemo(() => currentList?.items ?? [], [currentList]);

  const toTreeFolder = (list: SavedList): ListFolder => {
    const stats = descendantStats(list.list_id);
    const childCount = (childrenByParent.get(list.list_id) ?? []).length;
    return {
      key: `list:${list.list_id}`,
      name: list.name,
      pinned: list.pinned,
      createdAt: list.created_at ?? '',
      subtitle:
        childCount > 0
          ? `${childCount} ${childCount === 1 ? 'sublist' : 'sublists'}`
          : 'Sublist',
      itemCount: stats.count,
      sizeBytes: stats.sizeBytes,
      list,
    };
  };

  const treeEntries = useMemo<ListTreeEntry[]>(() => {
    if (viewMode !== 'tree') return [];
    const entries: ListTreeEntry[] = [];
    const addFolder = (folder: ListFolder, depth: number) => {
      entries.push({ kind: 'folder', folder, depth });
      if (collapsedTreeKeys[folder.key]) return;
      const children = [...(childrenByParent.get(folder.list.list_id) ?? [])]
        .map(toTreeFolder)
        .sort((a, b) => compareListFolders(a, b, sortRules));
      for (const child of children) addFolder(child, depth + 1);
      for (const item of folder.list.items) {
        entries.push({ kind: 'item', item, depth: depth + 1, ownerList: folder.list });
      }
    };
    const roots = [...visibleFolders].sort((a, b) => compareListFolders(a, b, sortRules));
    for (const folder of roots) addFolder(folder, 0);
    for (const item of sortedItems) {
      entries.push({ kind: 'item', item, depth: 0, ownerList: currentList ?? null });
    }
    return entries;
  }, [viewMode, visibleFolders, sortedItems, currentList, collapsedTreeKeys, childrenByParent, sortRules]);

  const toggleTreeFolder = (folder: ListFolder) => {
    setCollapsedTreeKeys((prev) => ({ ...prev, [folder.key]: !prev[folder.key] }));
  };

  const openFolder = (folder: ListFolder) => {
    setPath({ listId: folder.list.list_id });
  };

  const folderMenuItems = (folder: ListFolder): BrowserMenuItem[] => {
    const list = folder.list;
    return [
      {
        label: 'Open',
        icon: <FolderOpen className="h-3.5 w-3.5 text-[var(--cv-ink-muted)]" />,
        onClick: () => openFolder(folder),
      },
      {
        label: 'New sublist',
        icon: <Plus className="h-3.5 w-3.5 text-[var(--cv-ink-muted)]" />,
        onClick: () => setPath({ listId: list.list_id }),
      },
      {
        label: list.pinned ? 'Unpin list' : 'Pin list',
        icon: <Pin className="h-3.5 w-3.5 text-[var(--cv-ink-muted)]" />,
        separatorBefore: true,
        onClick: () => onTogglePinList(list.list_id),
      },
      {
        label: 'Delete thinking',
        icon: <Scissors className="h-3.5 w-3.5 text-[var(--cv-ink-muted)]" />,
        disabled: list.items.length === 0,
        onClick: () => onDeleteThinkingInList(list),
      },
      {
        label: 'Delete tools',
        icon: <Scissors className="h-3.5 w-3.5 text-[var(--cv-ink-muted)]" />,
        disabled: list.items.length === 0,
        onClick: () => onDeleteToolsInList(list),
      },
      {
        label: 'Delete list only',
        icon: <Trash2 className="h-3.5 w-3.5" />,
        danger: true,
        separatorBefore: true,
        onClick: () => onDeleteList(list.list_id, false),
      },
      {
        label: 'Delete list and chats',
        icon: <Trash2 className="h-3.5 w-3.5" />,
        danger: true,
        onClick: () => onDeleteList(list.list_id, true),
      },
    ];
  };

  const openFolderMenu = (event: React.MouseEvent, folder: ListFolder) => {
    event.preventDefault();
    event.stopPropagation();
    setContextMenu({
      x: event.clientX,
      y: event.clientY,
      items: folderMenuItems(folder),
    });
  };

  const folderCardFor = (folder: ListFolder) => (
    <FolderCard
      key={folder.key}
      testId={`list-folder-${folder.key}`}
      name={folder.name}
      itemCount={folder.itemCount}
      sizeLabel={folder.sizeBytes > 0 ? formatBytes(folder.sizeBytes) : undefined}
      subtitle={folder.subtitle}
      prefKey={listFolderPrefKey(folder.list.list_id)}
      previewItems={folder.list.items
        .slice(0, 6)
        .map((item) => item.label || item.chat_id)}
      selected={false}
      onSelect={() => {}}
      showCheckbox={false}
      onOpen={() => openFolder(folder)}
      onContextMenu={(event) => openFolderMenu(event, folder)}
      icon={
        folder.pinned ? <Bookmark className="h-6 w-6" /> : <FolderOpen className="h-6 w-6" />
      }
    />
  );

  const folderRowFor = (folder: ListFolder) => (
    <div
      key={folder.key}
      role="listitem"
      onContextMenu={(event) => openFolderMenu(event, folder)}
      className="flex items-center gap-2.5 rounded-lg border border-transparent px-3 py-2 transition-colors hover:border-[var(--cv-border)] hover:bg-[var(--cv-surface-tonal)]/35"
    >
      <button
        type="button"
        onClick={() => openFolder(folder)}
        className="flex min-w-0 flex-1 items-center gap-2.5 text-left cursor-pointer"
      >
        <FolderGlyph
          prefKey={listFolderPrefKey(folder.list.list_id)}
          fallback={folder.pinned ? 'bookmark' : 'folder-open'}
          className="h-4 w-4 shrink-0"
        />
        <span className="min-w-0 flex-1 truncate text-xs font-medium text-[var(--cv-ink)]">
          {folder.name}
        </span>
        {folder.subtitle && (
          <span className="hidden min-w-0 max-w-[280px] truncate text-[11px] text-[var(--cv-ink-subtle)] md:inline">
            {folder.subtitle}
          </span>
        )}
        <span className="shrink-0 text-[11px] tabular-nums text-[var(--cv-ink-subtle)]">
          {folder.itemCount} {folder.itemCount === 1 ? 'item' : 'items'}
        </span>
        {folder.sizeBytes > 0 && (
          <span className="hidden shrink-0 font-mono text-[11px] tabular-nums text-[var(--cv-ink-subtle)] sm:inline">
            {formatBytes(folder.sizeBytes)}
          </span>
        )}
      </button>
    </div>
  );

  const itemCardFor = (item: (typeof sortedItems)[number]) => {
    const chat = chatById.get(item.chat_id);
    const isMessage = item.kind === 'message';
    return (
      <ListChatCard
        key={item.id}
        chat={chat}
        label={item.label}
        source={chat?.source}
        itemMeta={isMessage && item.message_id ? `Message ${item.message_id}` : undefined}
        onOpen={() => onOpenItem(item.chat_id, item.message_id)}
        onRemove={currentList ? () => onRemoveItem(currentList.list_id, item.id) : undefined}
      />
    );
  };

  const itemRowFor = (item: (typeof sortedItems)[number]) => {
    const chat = chatById.get(item.chat_id);
    return (
      <div
        key={item.id}
        role="listitem"
        className="flex items-center gap-2.5 rounded-lg border border-transparent px-3 py-2 transition-colors hover:border-[var(--cv-border)] hover:bg-[var(--cv-surface-tonal)]/35"
      >
        <button
          type="button"
          onClick={() => onOpenItem(item.chat_id, item.message_id)}
          className="flex min-w-0 flex-1 items-center gap-2.5 text-left cursor-pointer"
        >
          {item.kind === 'message' ? (
            <MessageSquare className="h-3.5 w-3.5 shrink-0 text-[var(--cv-accent)]" />
          ) : chat ? (
            <SourceIcon source={chat.source} className="h-3.5 w-3.5 shrink-0 text-[var(--cv-ink-muted)]" />
          ) : (
            <Folder className="h-3.5 w-3.5 shrink-0 text-[var(--cv-ink-muted)]" />
          )}
          <span className="min-w-0 flex-1 truncate text-xs font-medium text-[var(--cv-ink)]">
            {item.label}
          </span>
          {chat && (
            <>
              <span className="hidden shrink-0 text-[11px] text-[var(--cv-ink-subtle)] md:inline">
                {formatShortDate(chat.created_at)}
              </span>
              <span className="hidden shrink-0 text-[11px] text-[var(--cv-ink-subtle)] lg:inline">
                {chat.project_name}
              </span>
              {getChatSizeValue(chat) > 0 && (
                <span className="shrink-0 font-mono text-[11px] tabular-nums text-[var(--cv-ink-subtle)]">
                  {formatBytes(getChatSizeValue(chat))}
                </span>
              )}
            </>
          )}
        </button>
        {currentList && (
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label={`Remove ${item.label} from list`}
            onClick={() => onRemoveItem(currentList.list_id, item.id)}
            className="h-6 w-6 rounded p-0 text-[var(--cv-ink-subtle)] hover:bg-[var(--cv-danger-bg)] hover:text-[var(--cv-danger)]"
          >
            <Trash2 className="h-3 w-3" />
          </Button>
        )}
      </div>
    );
  };

  const crumbs = useMemo(() => {
    const items: { label: string; icon?: ReactNode; onClick?: () => void }[] = [
      {
        label: 'All lists',
        icon: <FolderOpen className="h-3.5 w-3.5" />,
        onClick: path.listId ? () => setPath({}) : undefined,
      },
    ];
    if (currentList) {
      const ancestors: SavedList[] = [];
      let cursor = currentList.parent_id ? listById.get(currentList.parent_id) : undefined;
      let guard = 0;
      while (cursor && guard < 20) {
        ancestors.unshift(cursor);
        cursor = cursor.parent_id ? listById.get(cursor.parent_id) : undefined;
        guard += 1;
      }
      for (const ancestor of ancestors) {
        items.push({
          label: ancestor.name,
          icon: <Folder className="h-3.5 w-3.5" />,
          onClick: () => setPath({ listId: ancestor.list_id }),
        });
      }
      items.push({
        label: currentList.name,
        icon: currentList.pinned ? <Pin className="h-3.5 w-3.5" /> : <Folder className="h-3.5 w-3.5" />,
      });
    }
    return items;
  }, [path.listId, currentList, listById]);

  const atRoot = !path.listId;
  const mixedItems = foldersFirst
    ? [
        ...visibleFolders.map((folder) => ({ kind: 'folder' as const, folder })),
        ...sortedItems.map((item) => ({ kind: 'item' as const, item })),
      ]
    : [
        ...sortedItems.map((item) => ({ kind: 'item' as const, item })),
        ...visibleFolders.map((folder) => ({ kind: 'folder' as const, folder })),
      ];

  const isEmpty = visibleFolders.length === 0 && sortedItems.length === 0;

  return (
    <div className="mx-auto flex h-full min-h-0 w-full max-w-[1220px] flex-col gap-3 p-6">
      <div className="flex shrink-0 flex-wrap items-end justify-between gap-3">
        <div className="space-y-1">
          <h2 className="font-display text-lg font-semibold text-[var(--cv-ink)]">Lists</h2>
          <p className="text-xs text-[var(--cv-ink-muted)]">
            Folders of saved bookmarks. Lists can nest inside other lists.
          </p>
        </div>
        <div className="flex items-center gap-2 text-[11px] text-[var(--cv-ink-subtle)]">
          <span>
            {lists.length} {lists.length === 1 ? 'list' : 'lists'}
          </span>
        </div>
      </div>

      {atRoot && lists.length === 0 ? (
        <EmptyState
          icon={<Bookmark className="h-5 w-5" />}
          title="No lists yet"
          description="Create a list folder, or select chats in Search and add them to a list."
        />
      ) : (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-[var(--cv-border)] bg-[var(--cv-surface)]">
          <BrowserHeader
            crumbs={crumbs}
            viewMode={viewMode}
            onChangeViewMode={setViewMode}
            sortRules={sortRules}
            onChangeSortRules={setSortRules}
            foldersFirst={foldersFirst}
            onChangeFoldersFirst={setFoldersFirst}
            thisFolderOnly={false}
            onChangeThisFolderOnly={() => {}}
            extraActions={
              <NewListControl
                label={currentList ? 'New sublist' : 'New list'}
                parentId={currentList?.list_id ?? null}
                onCreate={onCreateList}
              />
            }
          />

          <div
            className="cv-scroll min-h-0 flex-1 overflow-y-auto px-4 py-4"
            onContextMenu={(event) => {
              if (event.defaultPrevented) return;
              event.preventDefault();
              if (currentList) {
                setContextMenu({
                  x: event.clientX,
                  y: event.clientY,
                  items: [
                    {
                      label: currentList.pinned ? 'Unpin list' : 'Pin list',
                      icon: <Pin className="h-3.5 w-3.5" />,
                      onClick: () => onTogglePinList(currentList.list_id),
                    },
                    {
                      label: 'Delete list only',
                      icon: <Trash2 className="h-3.5 w-3.5" />,
                      danger: true,
                      separatorBefore: true,
                      onClick: () => {
                        const parentId = currentList.parent_id ?? null;
                        onDeleteList(currentList.list_id, false);
                        setPath(parentId ? { listId: parentId } : {});
                      },
                    },
                    {
                      label: 'Delete list and chats',
                      icon: <Trash2 className="h-3.5 w-3.5" />,
                      danger: true,
                      onClick: () => {
                        const parentId = currentList.parent_id ?? null;
                        onDeleteList(currentList.list_id, true);
                        setPath(parentId ? { listId: parentId } : {});
                      },
                    },
                  ],
                });
              }
            }}
          >
            {isEmpty ? (
              <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-[var(--cv-border)] px-6 py-14 text-center">
                <FolderOpen className="mb-2 h-6 w-6 text-[var(--cv-ink-subtle)]" />
                <div className="text-sm font-medium text-[var(--cv-ink)]">
                  {currentList ? 'This list is empty' : 'No lists yet'}
                </div>
                {currentList && (
                  <p className="mt-1 text-xs text-[var(--cv-ink-muted)]">
                    Select chats in Search and use "Add to list…" to fill this folder.
                  </p>
                )}
              </div>
            ) : viewMode === 'table' ? (
              <div className="rounded-xl border border-[var(--cv-border)] bg-[var(--cv-surface)]">
                <Table>
                  <TableHeader>
                    <TableRow className="border-b border-[var(--cv-border)] hover:bg-transparent">
                      <TableHead className="h-8 px-3 text-[11px] font-medium text-[var(--cv-ink-muted)]">Name</TableHead>
                      <TableHead className="h-8 px-3 text-[11px] font-medium text-[var(--cv-ink-muted)]">Kind</TableHead>
                      <TableHead className="h-8 px-3 text-right text-[11px] font-medium text-[var(--cv-ink-muted)]">Items</TableHead>
                      <TableHead className="h-8 px-3 text-right text-[11px] font-medium text-[var(--cv-ink-muted)]">Size</TableHead>
                      <TableHead className="h-8 px-3 text-[11px] font-medium text-[var(--cv-ink-muted)]">Details</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {visibleFolders.map((folder) => (
                      <TableRow
                        key={folder.key}
                        onContextMenu={(event) => openFolderMenu(event, folder)}
                        onClick={() => openFolder(folder)}
                        className="cursor-pointer border-b border-[var(--cv-border)]/60 text-xs hover:bg-[var(--cv-surface-tonal)]/40"
                      >
                        <TableCell className="px-3 py-2">
                          <span className="inline-flex items-center gap-2 font-medium text-[var(--cv-ink)]">
                            <FolderGlyph
                              prefKey={listFolderPrefKey(folder.list.list_id)}
                              fallback={folder.pinned ? 'bookmark' : 'folder-open'}
                              className="h-4 w-4 shrink-0"
                            />
                            {folder.name}
                          </span>
                        </TableCell>
                        <TableCell className="px-3 py-2 text-[11px] text-[var(--cv-ink-subtle)]">
                          List folder
                        </TableCell>
                        <TableCell className="px-3 py-2 text-right tabular-nums text-[var(--cv-ink-subtle)]">
                          {folder.itemCount}
                        </TableCell>
                        <TableCell className="px-3 py-2 text-right font-mono text-[11px] tabular-nums text-[var(--cv-ink-muted)]">
                          {folder.sizeBytes > 0 ? formatBytes(folder.sizeBytes) : '—'}
                        </TableCell>
                        <TableCell className="max-w-[320px] truncate px-3 py-2 text-[11px] text-[var(--cv-ink-subtle)]">
                          {folder.subtitle}
                        </TableCell>
                      </TableRow>
                    ))}
                    {sortedItems.map((item) => {
                      const chat = chatById.get(item.chat_id);
                      return (
                        <TableRow
                          key={item.id}
                          onClick={() => onOpenItem(item.chat_id, item.message_id)}
                          className="cursor-pointer border-b border-[var(--cv-border)]/60 text-xs hover:bg-[var(--cv-surface-tonal)]/40"
                        >
                          <TableCell className="max-w-[420px] px-3 py-2">
                            <span className="inline-flex items-center gap-2 font-medium text-[var(--cv-ink)]">
                              {item.kind === 'message' ? (
                                <MessageSquare className="h-3.5 w-3.5 text-[var(--cv-accent)]" />
                              ) : chat ? (
                                <SourceIcon source={chat.source} className="h-3.5 w-3.5 text-[var(--cv-ink-muted)]" />
                              ) : null}
                              <span className="truncate">{item.label}</span>
                            </span>
                          </TableCell>
                          <TableCell className="px-3 py-2 text-[11px] text-[var(--cv-ink-subtle)]">
                            {item.kind === 'message' ? 'Message' : 'Chat'}
                          </TableCell>
                          <TableCell className="px-3 py-2 text-right text-[11px] text-[var(--cv-ink-subtle)]">
                            {chat?.messages.length || '—'}
                          </TableCell>
                          <TableCell className="px-3 py-2 text-right font-mono text-[11px] tabular-nums text-[var(--cv-ink-muted)]">
                            {chat && getChatSizeValue(chat) > 0 ? formatBytes(getChatSizeValue(chat)) : '—'}
                          </TableCell>
                          <TableCell className="px-3 py-2 text-[11px] text-[var(--cv-ink-subtle)]">
                            {chat ? `${formatShortDate(chat.created_at)} · ${chat.project_name}` : '—'}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
            ) : viewMode === 'list' ? (
              <div role="list" className="space-y-1">
                {mixedItems.map((entry) =>
                  entry.kind === 'folder' ? folderRowFor(entry.folder) : itemRowFor(entry.item),
                )}
              </div>
            ) : viewMode === 'tree' ? (
              <div role="tree" aria-label="List tree" data-testid="lists-tree" className="min-w-0">
                <div className="flex items-center gap-2 border-b border-[var(--cv-border)]/70 py-2 pr-3 text-[11px] font-medium text-[var(--cv-ink-muted)]">
                  <span className="ml-3 h-4 w-4 shrink-0" />
                  <span className="min-w-0 flex-1 pl-6">Name</span>
                  <span className="hidden w-28 shrink-0 text-right sm:block">Details</span>
                  <span className="w-16 shrink-0 text-right">Size</span>
                  <span className="w-16 shrink-0 text-right">Items</span>
                  <span className="w-6 shrink-0" />
                </div>
                <div className="py-1">
                  {treeEntries.map((entry) => {
                    if (entry.kind === 'folder' && entry.folder) {
                      const folder = entry.folder;
                      const expanded = !collapsedTreeKeys[folder.key];
                      const hasChildren =
                        (childrenByParent.get(folder.list.list_id)?.length ?? 0) > 0 ||
                        folder.list.items.length > 0;
                      return (
                        <div
                          key={folder.key}
                          role="treeitem"
                          aria-expanded={expanded}
                          aria-label={folder.name}
                          data-testid={`list-tree-row-${folder.key}`}
                          onContextMenu={(event) => openFolderMenu(event, folder)}
                          style={{ paddingLeft: `${12 + entry.depth * 16}px` }}
                          className="flex min-h-[32px] items-center gap-2 rounded-lg pr-3 transition-colors hover:bg-[var(--cv-surface-tonal)]/45"
                        >
                          {hasChildren ? (
                            <button
                              type="button"
                              onClick={() => toggleTreeFolder(folder)}
                              aria-label={`${expanded ? 'Collapse' : 'Expand'} ${folder.name}`}
                              data-testid={`list-tree-toggle-${folder.key}`}
                              className="flex h-4 w-4 shrink-0 items-center justify-center rounded text-[var(--cv-ink-subtle)] hover:bg-[var(--cv-surface-tonal)] hover:text-[var(--cv-ink)] cursor-pointer"
                            >
                              {expanded ? (
                                <ChevronDown className="h-3.5 w-3.5" />
                              ) : (
                                <ChevronRight className="h-3.5 w-3.5" />
                              )}
                            </button>
                          ) : (
                            <span className="h-4 w-4 shrink-0" aria-hidden="true" />
                          )}
                          <button
                            type="button"
                            onClick={() => toggleTreeFolder(folder)}
                            className="flex min-w-0 flex-1 items-center gap-2 text-left cursor-pointer"
                          >
                            <FolderGlyph
                              prefKey={listFolderPrefKey(folder.list.list_id)}
                              fallback={folder.pinned ? 'bookmark' : 'folder-open'}
                              className="h-4 w-4 shrink-0"
                            />
                            <span className="min-w-0 flex-1 truncate text-xs font-medium text-[var(--cv-ink)]">
                              {folder.name}
                            </span>
                          </button>
                          <span className="hidden w-28 shrink-0 truncate text-right text-[11px] text-[var(--cv-ink-subtle)] sm:block">
                            {folder.subtitle}
                          </span>
                          <span className="w-16 shrink-0 text-right font-mono text-[11px] tabular-nums text-[var(--cv-ink-muted)]">
                            {folder.sizeBytes > 0 ? formatBytes(folder.sizeBytes) : '—'}
                          </span>
                          <span className="w-16 shrink-0 text-right text-[11px] tabular-nums text-[var(--cv-ink-subtle)]">
                            {folder.itemCount}
                          </span>
                          <span className="w-6 shrink-0" />
                        </div>
                      );
                    }
                    const item = entry.item;
                    if (!item) return null;
                    const chat = chatById.get(item.chat_id);
                    const isMessage = item.kind === 'message';
                    return (
                      <div
                        key={`${entry.ownerList?.list_id ?? 'root'}:${item.id}`}
                        role="treeitem"
                        aria-label={item.label}
                        data-testid={`list-tree-item-${item.id}`}
                        style={{ paddingLeft: `${12 + entry.depth * 16}px` }}
                        className="group flex min-h-[32px] items-center gap-2 rounded-lg pr-3 transition-colors hover:bg-[var(--cv-surface-tonal)]/45"
                      >
                        <span className="h-4 w-4 shrink-0" aria-hidden="true" />
                        <button
                          type="button"
                          onClick={() => onOpenItem(item.chat_id, item.message_id)}
                          className="flex min-w-0 flex-1 items-center gap-2 text-left cursor-pointer"
                        >
                          {isMessage ? (
                            <MessageSquare className="h-3.5 w-3.5 shrink-0 text-[var(--cv-accent)]" />
                          ) : chat ? (
                            <SourceIcon source={chat.source} className="h-3.5 w-3.5 shrink-0 text-[var(--cv-ink-muted)]" />
                          ) : (
                            <Folder className="h-3.5 w-3.5 shrink-0 text-[var(--cv-ink-muted)]" />
                          )}
                          <span className="min-w-0 flex-1 truncate text-xs font-medium text-[var(--cv-ink)]">
                            {item.label}
                          </span>
                        </button>
                        <span className="hidden w-28 shrink-0 truncate text-right text-[11px] text-[var(--cv-ink-subtle)] sm:block">
                          {chat ? `${formatShortDate(chat.created_at)} · ${chat.project_name}` : '—'}
                        </span>
                        <span className="w-16 shrink-0 text-right font-mono text-[11px] tabular-nums text-[var(--cv-ink-muted)]">
                          {chat && getChatSizeValue(chat) > 0 ? formatBytes(getChatSizeValue(chat)) : '—'}
                        </span>
                        <span className="w-16 shrink-0 text-right text-[11px] tabular-nums text-[var(--cv-ink-subtle)]">
                          {chat?.messages.length || '—'}
                        </span>
                        {entry.ownerList ? (
                          <TooltipHint content="Remove from list">
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-xs"
                            aria-label={`Remove ${item.label} from list`}
                            onClick={() => onRemoveItem(entry.ownerList!.list_id, item.id)}
                            className="h-6 w-6 rounded p-0 text-[var(--cv-ink-subtle)] opacity-0 hover:bg-[var(--cv-danger-bg)] hover:text-[var(--cv-danger)] group-hover:opacity-100 focus-visible:opacity-100"
                          >
                            <Trash2 className="h-3 w-3" />
                          </Button>
                          </TooltipHint>
                        ) : (
                          <span className="w-6 shrink-0" />
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div role="list" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                {mixedItems.map((entry) =>
                  entry.kind === 'folder' ? folderCardFor(entry.folder) : itemCardFor(entry.item),
                )}
              </div>
            )}
          </div>

          <BrowserStatusBar
            left={
              <span className="tabular-nums">
                {visibleFolders.length > 0 && (
                  <>{visibleFolders.length} {visibleFolders.length === 1 ? 'folder' : 'folders'}</>
                )}
                {visibleFolders.length > 0 && sortedItems.length > 0 && ' · '}
                {sortedItems.length > 0 && (
                  <>{sortedItems.length} {sortedItems.length === 1 ? 'item' : 'items'}</>
                )}
              </span>
            }
            middle={
              <span className="text-[var(--cv-ink-subtle)]">
                {currentList ? `List / ${currentList.name}` : 'All lists'}
              </span>
            }
            right={
              <span className="text-[var(--cv-ink-subtle)]">
                {currentList
                  ? currentList.pinned
                    ? 'Pinned'
                    : 'Manual list'
                  : `${lists.length} ${lists.length === 1 ? 'folder' : 'folders'}`}
              </span>
            }
          />
        </div>
      )}

      <BrowserContextMenu menu={contextMenu} onClose={() => setContextMenu(null)} />
    </div>
  );
}
