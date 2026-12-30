import {
  Fragment,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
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
import type { RemoteSearch, WorkspaceResultRow } from './types';

const VIEW_STORAGE_KEY = 'cv-browser-view-mode';
const FOLDERS_FIRST_STORAGE_KEY = 'cv-browser-folders-first';
const GROUP_BY_FOLDER_STORAGE_KEY = 'cv-browser-group-by-folder';
const SHOW_SUBAGENTS_STORAGE_KEY = 'cv-browser-show-subagents';
const THIS_FOLDER_ONLY_STORAGE_KEY = 'cv-browser-this-folder-only';

export interface ChatResultsListProps {
  chats: Chat[];
  results: WorkspaceResultRow[];
  tokens: ParsedFilterToken[];
  freeText: string;
  tagMatchMode: TagMatchMode;
  searchScope: SearchScope;
  searchRole: SearchRole;
  sortRules: SortRule[];
  focusSearchToken?: number;
  onChangeTokens: (next: ParsedFilterToken[]) => void;
  onChangeFreeText: (next: string) => void;
  onChangeTagMatchMode: (next: TagMatchMode) => void;
  onChangeSearchScope: (next: SearchScope) => void;
  onChangeSearchRole: (next: SearchRole) => void;
  onChangeSortRules: (next: SortRule[]) => void;
  onSaveSmartList: (name: string) => void;
  selectedIds: string[];
  moveTarget?: string;
  onChangeSelectedIds: (ids: string[]) => void;
  onChangeMoveTarget?: (value: string) => void;
  openRowMenuId: string | null;
  onChangeOpenRowMenuId: (id: string | null) => void;
  openExportRowId: string | null;
  onChangeOpenExportRowId: (id: string | null) => void;
  rowMenuRef: RefObject<HTMLDivElement | null>;
  exportMenuRef: RefObject<HTMLDivElement | null>;
  remoteSearch?: RemoteSearch | null;
  savedLists?: SavedList[];
  smartLists?: SmartList[];
  onApplySmartList?: (list: SmartList) => void;
  onTogglePinSmartList?: (smartId: string) => void;
  onDeleteSmartList?: (smartId: string) => void;
  onAddChatsToList?: (listId: string, chatIds: string[]) => void;
  onCreateListWithChats?: (name: string, chatIds: string[]) => void;
  onSelectChat: (chatId: string, messageId?: string) => void;
  onOpenChatWithDetails: (chatId: string) => void;
  onToggleHidden: (chatId: string) => void;
  onMoveChatsToProject: (
    chatIds: string[],
    projectName: string,
    projectId?: string,
  ) => void;
  projects?: Project[];
  onCreateProject?: (input: {
    name: string;
    parentId?: string | null;
    source?: SourcePlatform;
  }) => void | Promise<void>;
  onDeleteFolder?: (scope: {
    source?: SourcePlatform;
    project?: string;
    projectId?: string;
    label: string;
  }) => void;
  onPruneChatsByClass?: (
    chatIds: string[],
    targetClass:
      | 'thinking'
      | 'tool_call'
      | 'tool_output'
      | 'all_tools'
      | 'subagent_detail'
      | 'subagent_clear',
  ) => void;
  onExportChat: (chat: Chat, format: 'bin' | 'markdown_zip') => void;
  onCopyText?: (text: string, label: string) => void;
  onOpenImport: () => void;
  onDeleteChat?: (chatId: string) => void;
}

type PathState = {
  provider?: SourcePlatform;
  projectPath?: Array<{ key: string; name: string }>;
};

const EMPTY_PROJECT_PATH: Array<{ key: string; name: string }> = [];

function SelectionCheckbox({
  checked,
  indeterminate,
  label,
  selectionActive,
  onToggle,
  className,
}: {
  checked: boolean;
  indeterminate?: boolean;
  label: string;
  selectionActive: boolean;
  onToggle: (shiftKey?: boolean) => void;
  className?: string;
}) {
  const shiftKeyRef = useRef(false);
  const visible = selectionActive || checked || Boolean(indeterminate);
  return (
    <span
      className={`inline-flex shrink-0 items-center transition-opacity ${
        visible
          ? 'opacity-100'
          : 'pointer-events-none opacity-0 group-hover:pointer-events-auto group-hover:opacity-100 focus-within:pointer-events-auto focus-within:opacity-100'
      }`}
      onClickCapture={(event) => {
        shiftKeyRef.current = event.shiftKey;
      }}
      onKeyDownCapture={(event) => {
        shiftKeyRef.current = event.shiftKey;
      }}
    >
      <Checkbox
        checked={checked}
        indeterminate={Boolean(indeterminate)}
        onCheckedChange={() => onToggle(shiftKeyRef.current)}
        aria-label={label}
        className={className}
      />
    </span>
  );
}

function SelectionActionBar({
  selectedIds,
  chats,
  savedLists,
  projects: projectList = [],
  onMoveChatsToProject,
  onAddChatsToList,
  onCreateListWithChats,
  onPruneChatsByClass,
  onClear,
}: {
  selectedIds: string[];
  chats: Chat[];
  savedLists: SavedList[];
  onMoveChatsToProject: (
    ids: string[],
    project: string,
    projectId?: string,
  ) => void;
  projects?: Project[];
  onAddChatsToList?: (listId: string, chatIds: string[]) => void;
  onCreateListWithChats?: (name: string, chatIds: string[]) => void;
  onPruneChatsByClass?: ChatResultsListProps['onPruneChatsByClass'];
  onClear: () => void;
}) {
  const [newListName, setNewListName] = useState('');
  const [moveOpen, setMoveOpen] = useState(false);
  const [listOpen, setListOpen] = useState(false);
  const selectedSet = new Set(selectedIds);
  const selectedChats = chats.filter((chat) => selectedSet.has(chat.chat_id));
  const selectedSize = selectedChats.reduce((sum, chat) => sum + getChatSizeValue(chat), 0);
  const projects = useMemo(() => {
    const entries: Array<{ id?: string; name: string }> = [];
    const seen = new Set<string>();
    for (const project of projectList) {
      if (!project.name || seen.has(project.name)) continue;
      seen.add(project.name);
      entries.push({ id: project.id, name: project.name });
    }
    for (const chat of chats) {
      if (!chat.project_name || seen.has(chat.project_name)) continue;
      seen.add(chat.project_name);
      entries.push({ name: chat.project_name });
    }
    return entries.sort((a, b) =>
      a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }),
    );
  }, [chats, projectList]);

  const moveSelected = (project: string, projectId?: string) => {
    if (!project) return;
    onMoveChatsToProject(selectedIds, project, projectId);
    onClear();
  };

  return (
    <div className="flex shrink-0 flex-wrap items-center gap-2 rounded-xl border border-[var(--cv-accent)]/30 bg-[var(--cv-accent-container)]/60 px-3 py-2">
      <span className="inline-flex items-center gap-2 text-xs font-medium text-[var(--cv-accent-ink)] tabular-nums">
        <span className="inline-flex h-4 w-4 items-center justify-center rounded bg-[var(--cv-accent)] text-[var(--cv-on-accent)]">
          <Check className="h-2.5 w-2.5" />
        </span>
        {selectedIds.length} selected
        {selectedSize > 0 && (
          <span className="font-mono text-[10px] font-normal text-[var(--cv-accent-ink)]/75">
            · {formatBytes(selectedSize)}
          </span>
        )}
      </span>

      <div className="ml-auto flex flex-wrap items-center gap-1.5">
        <Popover open={moveOpen} onOpenChange={setMoveOpen}>
          <PopoverTrigger
            render={
              <Button
                type="button"
                variant="outline"
                size="xs"
                aria-label="Move selected chats to folder"
                className="h-7 gap-1.5 rounded-lg border-[var(--cv-border)] bg-[var(--cv-surface)] px-2.5 text-[11px] font-medium text-[var(--cv-ink)] shadow-none hover:bg-[var(--cv-surface-tonal)] cursor-pointer"
              />
            }
          >
            <FolderInput className="h-3.5 w-3.5 text-[var(--cv-ink-muted)]" />
            <span>Move to…</span>
          </PopoverTrigger>
          <PopoverContent
            align="end"
            sideOffset={6}
            className="w-56 gap-0 rounded-xl border border-[var(--cv-border)] bg-[var(--cv-surface)] p-1.5 shadow-xl"
          >
            <div className="px-2 pb-1.5 pt-1 text-[10px] font-semibold uppercase tracking-wide text-[var(--cv-ink-subtle)]">
              Move to folder
            </div>
            <div className="cv-scroll max-h-56 space-y-0.5 overflow-y-auto">
              {projects.length === 0 ? (
                <div className="px-2 py-2 text-xs text-[var(--cv-ink-subtle)]">
                  No folders available
                </div>
              ) : (
                projects.map((project) => (
                  <button
                    key={project.name}
                    type="button"
                    onClick={() => {
                      setMoveOpen(false);
                      moveSelected(project.name, project.id);
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-[var(--cv-ink)] transition-colors hover:bg-[var(--cv-surface-tonal)] cursor-pointer"
                  >
                    <Folder className="h-3.5 w-3.5 shrink-0 text-[var(--cv-accent)]" />
                    <span className="truncate">{project.name}</span>
                  </button>
                ))
              )}
            </div>
          </PopoverContent>
        </Popover>

        {(onAddChatsToList || onCreateListWithChats) && (
          <Popover open={listOpen} onOpenChange={setListOpen}>
            <PopoverTrigger
              render={
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  aria-label="Add selected chats to a list"
                  className="h-7 gap-1.5 rounded-lg border-[var(--cv-border)] bg-[var(--cv-surface)] px-2.5 text-[11px] font-medium text-[var(--cv-ink)] shadow-none hover:bg-[var(--cv-surface-tonal)] cursor-pointer"
                />
              }
            >
              <BookmarkPlus className="h-3.5 w-3.5 text-[var(--cv-ink-muted)]" />
              <span>Add to list…</span>
            </PopoverTrigger>
            <PopoverContent
              align="end"
              sideOffset={6}
              className="w-64 gap-0 rounded-xl border border-[var(--cv-border)] bg-[var(--cv-surface)] p-1.5 shadow-xl"
            >
              <div className="px-2 pb-1.5 pt-1 text-[10px] font-semibold uppercase tracking-wide text-[var(--cv-ink-subtle)]">
                Add {selectedIds.length} to list
              </div>
              <div className="cv-scroll max-h-48 space-y-0.5 overflow-y-auto">
                {(savedLists ?? []).length === 0 ? (
                  <div className="px-2 py-2 text-xs text-[var(--cv-ink-subtle)]">
                    No lists yet — create one below
                  </div>
                ) : (
                  (savedLists ?? []).map((list) => (
                    <button
                      key={list.list_id}
                      type="button"
                      onClick={() => {
                        setListOpen(false);
                        onAddChatsToList?.(list.list_id, selectedIds);
                      }}
                      className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-[var(--cv-ink)] transition-colors hover:bg-[var(--cv-surface-tonal)] cursor-pointer"
                    >
                      <span className="inline-flex min-w-0 items-center gap-2">
                        <Folder className="h-3.5 w-3.5 shrink-0 text-[var(--cv-accent)]" />
                        <span className="truncate">{list.name}</span>
                      </span>
                      <span className="font-mono text-[10px] tabular-nums text-[var(--cv-ink-subtle)]">
                        {list.items.length}
                      </span>
                    </button>
                  ))
                )}
              </div>
              {onCreateListWithChats && (
                <div className="mt-1 flex items-center gap-1 border-t border-[var(--cv-border)] pt-2">
                  <Input
                    type="text"
                    value={newListName}
                    onChange={(event) => setNewListName(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' && newListName.trim()) {
                        setListOpen(false);
                        onCreateListWithChats(newListName.trim(), selectedIds);
                        setNewListName('');
                      }
                    }}
                    placeholder="New list name…"
                    className="h-7 flex-1 rounded-lg border-[var(--cv-border)] bg-[var(--cv-surface-tonal)] px-2 text-[11px]"
                  />
                  <Button
                    type="button"
                    size="xs"
                    disabled={!newListName.trim()}
                    onClick={() => {
                      const name = newListName.trim();
                      if (!name) return;
                      setListOpen(false);
                      onCreateListWithChats(name, selectedIds);
                      setNewListName('');
                    }}
                    className="h-7 rounded-lg px-2 text-[11px]"
                  >
                    Create
                  </Button>
                </div>
              )}
            </PopoverContent>
          </Popover>
        )}

        {onPruneChatsByClass && (
          <>
            <TooltipHint content="Delete thinking blocks in selected chats">
            <Button
              type="button"
              onClick={() => onPruneChatsByClass(selectedIds, 'thinking')}
              variant="outline"
              size="xs"
              className="h-7 gap-1.5 rounded-lg border-[var(--cv-border)] bg-[var(--cv-surface)] px-2.5 text-[11px] font-medium text-[var(--cv-ink-muted)] shadow-none hover:bg-[var(--cv-surface-tonal)] hover:text-[var(--cv-danger)] cursor-pointer"
            >
              <Scissors className="h-3 w-3" />
              <span>Thinking</span>
            </Button>
            </TooltipHint>
            <TooltipHint content="Delete tool blocks in selected chats and their subagents">
            <Button
              type="button"
              onClick={() => onPruneChatsByClass(selectedIds, 'all_tools')}
              variant="outline"
              size="xs"
              className="h-7 gap-1.5 rounded-lg border-[var(--cv-border)] bg-[var(--cv-surface)] px-2.5 text-[11px] font-medium text-[var(--cv-ink-muted)] shadow-none hover:bg-[var(--cv-surface-tonal)] hover:text-[var(--cv-danger)] cursor-pointer"
            >
              <Scissors className="h-3 w-3" />
              <span>Tools</span>
            </Button>
            </TooltipHint>
            <TooltipHint content="Clear subagent tools and thinking in selected chats">
            <Button
              type="button"
              onClick={() => onPruneChatsByClass(selectedIds, 'subagent_detail')}
              variant="outline"
              size="xs"
              className="h-7 gap-1.5 rounded-lg border-[var(--cv-border)] bg-[var(--cv-surface)] px-2.5 text-[11px] font-medium text-[var(--cv-ink-muted)] shadow-none hover:bg-[var(--cv-surface-tonal)] hover:text-[var(--cv-danger)] cursor-pointer"
            >
              <Scissors className="h-3 w-3" />
              <span>Subagent tools</span>
            </Button>
            </TooltipHint>
            <TooltipHint content="Clear subagents in selected chats (keeps prompts and responses)">
            <Button
              type="button"
              onClick={() => onPruneChatsByClass(selectedIds, 'subagent_clear')}
              variant="outline"
              size="xs"
              className="h-7 gap-1.5 rounded-lg border-[var(--cv-border)] bg-[var(--cv-surface)] px-2.5 text-[11px] font-medium text-[var(--cv-ink-muted)] shadow-none hover:bg-[var(--cv-surface-tonal)] hover:text-[var(--cv-danger)] cursor-pointer"
            >
              <Scissors className="h-3 w-3" />
              <span>Subagents</span>
            </Button>
            </TooltipHint>
          </>
        )}

        <Button
          type="button"
          onClick={onClear}
          variant="ghost"
          size="xs"
          className="h-7 rounded-lg px-2 text-[11px] text-[var(--cv-accent-ink)] hover:bg-transparent hover:underline cursor-pointer"
        >
          Clear
        </Button>
      </div>
    </div>
  );
}

function FolderListRow({
  folder,
  selected,
  indeterminate,
  selectionActive,
  onToggleSelect,
  onOpen,
  onContextMenu,
}: {
  folder: FolderNode;
  selected: boolean;
  indeterminate: boolean;
  selectionActive: boolean;
  onToggleSelect: (shiftKey?: boolean) => void;
  onOpen: () => void;
  onContextMenu: (event: React.MouseEvent) => void;
}) {
  return (
    <div
      role="listitem"
      data-testid={`folder-row-${folder.key}`}
      onContextMenu={(event) => {
        event.preventDefault();
        onContextMenu(event);
      }}
      className={`group flex items-center gap-2.5 rounded-lg border px-3 py-2 transition-colors ${
        selected
          ? 'border-[var(--cv-accent)]/50 bg-[var(--cv-accent-container)]/30'
          : 'border-transparent hover:border-[var(--cv-border)] hover:bg-[var(--cv-surface-tonal)]/35'
      }`}
    >
      <SelectionCheckbox
        checked={selected}
        indeterminate={indeterminate}
        label={`Select folder ${folder.name}`}
        selectionActive={selectionActive}
        onToggle={onToggleSelect}
        className="h-3.5 w-3.5 rounded"
      />
      <button
        type="button"
        onClick={onOpen}
        className="flex min-w-0 flex-1 items-center gap-2.5 text-left cursor-pointer"
      >
        {folder.level === 'provider' ? (
          <SourceIcon source={folder.source} className="h-4 w-4 shrink-0 text-[var(--cv-accent)]" />
        ) : (
          <FolderOpen className="h-4 w-4 shrink-0 text-[var(--cv-accent)]" />
        )}
        <span className="min-w-0 flex-1 truncate text-xs font-medium text-[var(--cv-ink)]">
          {folder.name}
        </span>
        <span className="shrink-0 text-[11px] tabular-nums text-[var(--cv-ink-subtle)]">
          {folder.itemCount} {folder.itemCount === 1 ? 'item' : 'items'}
        </span>
        {folder.sizeBytes > 0 && (
          <span className="hidden shrink-0 font-mono text-[11px] tabular-nums text-[var(--cv-ink-subtle)] sm:inline">
            {formatBytes(folder.sizeBytes)}
          </span>
        )}
        <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--cv-ink-subtle)]" />
      </button>
    </div>
  );
}

function ChatListRow({
  row,
  selected,
  selectionActive,
  onToggleSelect,
  onOpen,
  onContextMenu,
}: {
  row: WorkspaceResultRow;
  selected: boolean;
  selectionActive: boolean;
  onToggleSelect: (shiftKey?: boolean) => void;
  onOpen: () => void;
  onContextMenu: (event: React.MouseEvent) => void;
}) {
  const { chat, snippet, snippetLabel } = row;
  return (
    <div
      role="listitem"
      data-testid={`chat-row-${chat.chat_id}`}
      onContextMenu={(event) => {
        event.preventDefault();
        onContextMenu(event);
      }}
      className={`group flex items-center gap-2.5 rounded-lg border px-3 py-2 transition-colors ${
        selected
          ? 'border-[var(--cv-accent)]/50 bg-[var(--cv-accent-container)]/30'
          : 'border-transparent hover:border-[var(--cv-border)] hover:bg-[var(--cv-surface-tonal)]/35'
      }`}
    >
      <SelectionCheckbox
        checked={selected}
        label={`Select ${chat.title}`}
        selectionActive={selectionActive}
        onToggle={onToggleSelect}
        className="h-3.5 w-3.5 rounded"
      />
      <button
        type="button"
        onClick={onOpen}
        className="flex min-w-0 flex-1 items-center gap-2.5 text-left cursor-pointer"
      >
        <SourceIcon source={chat.source} className="h-3.5 w-3.5 shrink-0 text-[var(--cv-ink-muted)]" />
        <span className="min-w-0 flex-1 truncate text-xs font-medium text-[var(--cv-ink)]">
          {chat.parent_id && <Sparkles className="mr-1 inline h-3 w-3 text-[var(--cv-ink-subtle)]" />}
          {chat.title}
        </span>
        {snippet && (
          <span className="hidden min-w-0 max-w-[320px] truncate font-mono text-[10px] text-[var(--cv-ink-subtle)] lg:inline">
            {snippetLabel ? `${snippetLabel}: ` : ''}
            {snippet}
          </span>
        )}
        <span className="hidden shrink-0 text-[11px] text-[var(--cv-ink-subtle)] md:inline">
          {formatShortDate(chat.created_at)}
        </span>
        <span className="hidden shrink-0 text-[11px] text-[var(--cv-ink-subtle)] lg:inline">
          {SOURCE_LABELS[chat.source]}
        </span>
        {getChatSizeValue(chat) > 0 && (
          <span className="shrink-0 font-mono text-[11px] tabular-nums text-[var(--cv-ink-subtle)]">
            {formatBytes(getChatSizeValue(chat))}
          </span>
        )}
      </button>
    </div>
  );
}

function BrowserTable({
  folders,
  rows,
  selectedIds,
  selectionActive,
  folderSelection,
  onToggleFolder,
  onToggleRow,
  onOpenFolder,
  onOpenChat,
  onFolderContextMenu,
  onChatContextMenu,
}: {
  folders: FolderNode[];
  rows: WorkspaceResultRow[];
  selectedIds: Set<string>;
  selectionActive: boolean;
  folderSelection: (folder: FolderNode) => { all: boolean; some: boolean; indeterminate: boolean };
  onToggleFolder: (folder: FolderNode, shiftKey?: boolean) => void;
  onToggleRow: (chatId: string, shiftKey?: boolean) => void;
  onOpenFolder: (folder: FolderNode) => void;
  onOpenChat: (row: WorkspaceResultRow) => void;
  onFolderContextMenu: (event: React.MouseEvent, folder: FolderNode) => void;
  onChatContextMenu: (event: React.MouseEvent, row: WorkspaceResultRow) => void;
}) {
  const hasFolders = folders.length > 0;
  return (
    <div className="bg-[var(--cv-surface)]">
      <Table>
        <TableHeader>
          <TableRow className="border-b border-[var(--cv-border)] hover:bg-transparent">
            <TableHead className="w-8 px-3 py-2" />
            <TableHead className="h-8 px-3 text-[11px] font-medium text-[var(--cv-ink-muted)]">
              Name
            </TableHead>
            <TableHead className="h-8 px-3 text-[11px] font-medium text-[var(--cv-ink-muted)]">
              Kind
            </TableHead>
            <TableHead className="hidden h-8 px-3 text-[11px] font-medium text-[var(--cv-ink-muted)] md:table-cell">
              Source
            </TableHead>
            <TableHead className="hidden h-8 px-3 text-[11px] font-medium text-[var(--cv-ink-muted)] sm:table-cell">
              Date
            </TableHead>
            <TableHead className="h-8 px-3 text-right text-[11px] font-medium text-[var(--cv-ink-muted)]">
              Size
            </TableHead>
            <TableHead className="h-8 w-24 px-3 text-right text-[11px] font-medium text-[var(--cv-ink-muted)]">
              Items
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {hasFolders &&
            folders.map((folder) => {
              const state = folderSelection(folder);
              return (
                <TableRow
                  key={folder.key}
                  data-testid={`folder-table-row-${folder.key}`}
                  onContextMenu={(event) => {
                    event.preventDefault();
                    onFolderContextMenu(event, folder);
                  }}
                  className="group cursor-pointer border-b border-[var(--cv-border)] text-xs hover:bg-[var(--cv-surface-tonal)]/40"
                  onClick={() => onOpenFolder(folder)}
                >
                  <TableCell className="px-3 py-2" onClick={(event) => event.stopPropagation()}>
                    <SelectionCheckbox
                      checked={state.all}
                      indeterminate={state.indeterminate}
                      label={`Select folder ${folder.name}`}
                      selectionActive={selectionActive}
                      onToggle={(shiftKey) => onToggleFolder(folder, shiftKey)}
                      className="h-3.5 w-3.5 rounded"
                    />
                  </TableCell>
                  <TableCell className="px-3 py-2">
                    <span className="inline-flex min-w-0 items-center gap-2 font-medium text-[var(--cv-ink)]">
                      {folder.level === 'provider' ? (
                        <SourceIcon source={folder.source} className="h-4 w-4 shrink-0 text-[var(--cv-accent)]" />
                      ) : (
                        <FolderOpen className="h-4 w-4 shrink-0 text-[var(--cv-accent)]" />
                      )}
                      <span className="truncate">{folder.name}</span>
                    </span>
                  </TableCell>
                  <TableCell className="px-3 py-2 text-[11px] text-[var(--cv-ink-subtle)]">
                    Folder
                  </TableCell>
                  <TableCell className="hidden px-3 py-2 text-[11px] text-[var(--cv-ink-subtle)] md:table-cell">
                    {SOURCE_LABELS[folder.source]}
                  </TableCell>
                  <TableCell className="hidden px-3 py-2 text-[11px] text-[var(--cv-ink-subtle)] sm:table-cell">
                    {folder.latestCreated > 0 ? formatShortDate(new Date(folder.latestCreated).toISOString()) : '—'}
                  </TableCell>
                  <TableCell className="px-3 py-2 text-right font-mono text-[11px] tabular-nums text-[var(--cv-ink-muted)]">
                    {folder.sizeBytes > 0 ? formatBytes(folder.sizeBytes) : '—'}
                  </TableCell>
                  <TableCell className="px-3 py-2 text-right tabular-nums text-[var(--cv-ink-subtle)]">
                    {folder.itemCount}
                  </TableCell>
                </TableRow>
              );
            })}
          {rows.map((row) => {
            const { chat } = row;
            const size = getChatSizeValue(chat);
            return (
              <TableRow
                key={chat.chat_id}
                data-testid={`chat-table-row-${chat.chat_id}`}
                onContextMenu={(event) => {
                  event.preventDefault();
                  onChatContextMenu(event, row);
                }}
                className="group cursor-pointer border-b border-[var(--cv-border)] text-xs hover:bg-[var(--cv-surface-tonal)]/40"
                onClick={() => onOpenChat(row)}
              >
                <TableCell className="px-3 py-2" onClick={(event) => event.stopPropagation()}>
                  <SelectionCheckbox
                    checked={selectedIds.has(chat.chat_id)}
                    label={`Select ${chat.title}`}
                    selectionActive={selectionActive}
                    onToggle={(shiftKey) => onToggleRow(chat.chat_id, shiftKey)}
                    className="h-3.5 w-3.5 rounded"
                  />
                </TableCell>
                <TableCell className="max-w-[420px] px-3 py-2">
                  <span className="inline-flex min-w-0 items-center gap-2 font-medium text-[var(--cv-ink)]">
                    <SourceIcon source={chat.source} className="h-3.5 w-3.5 shrink-0 text-[var(--cv-ink-muted)]" />
                    <span className="truncate">{chat.title}</span>
                    {chat.parent_id && (
                      <span className="shrink-0 rounded bg-[var(--cv-surface-tonal)] px-1.5 py-0.5 text-[10px] text-[var(--cv-ink-subtle)]">
                        Subagent
                      </span>
                    )}
                  </span>
                </TableCell>
                <TableCell className="px-3 py-2 text-[11px] text-[var(--cv-ink-subtle)]">
                  {chat.parent_id ? 'Subagent' : 'Chat'}
                </TableCell>
                <TableCell className="hidden px-3 py-2 text-[11px] text-[var(--cv-ink-subtle)] md:table-cell">
                  {SOURCE_LABELS[chat.source]}
                </TableCell>
                <TableCell className="hidden px-3 py-2 text-[11px] text-[var(--cv-ink-subtle)] sm:table-cell">
                  {formatShortDate(chat.created_at)}
                </TableCell>
                <TableCell className="px-3 py-2 text-right font-mono text-[11px] tabular-nums text-[var(--cv-ink-muted)]">
                  {size > 0 ? formatBytes(size) : '—'}
                </TableCell>
                <TableCell className="px-3 py-2 text-right text-[11px] text-[var(--cv-ink-subtle)]">
                  {chat.messages.length > 0 ? `${chat.messages.length} msg` : '—'}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}

interface TreeEntry {
  kind: 'folder' | 'row';
  folder?: FolderNode;
  row?: WorkspaceResultRow;
  depth: number;
  hasChildren?: boolean;
}

function flattenChatRows(
  rows: WorkspaceResultRow[],
  depth: number,
  collapsed: Record<string, boolean>,
  rules: SortRule[],
): TreeEntry[] {
  const entries: TreeEntry[] = [];
  const rowsBySessionId = new Map<string, WorkspaceResultRow>();
  for (const row of rows) {
    const sessionId = row.chat.source_session_id;
    if (sessionId) rowsBySessionId.set(sessionId, row);
  }
  const childrenByParentId = new Map<string, WorkspaceResultRow[]>();
  const roots: WorkspaceResultRow[] = [];
  const nestedIds = new Set<string>();
  for (const row of rows) {
    const parentSessionId = row.chat.parent_id?.trim();
    const parentRow = parentSessionId
      ? rowsBySessionId.get(parentSessionId)
      : undefined;
    if (parentRow && parentRow.chat.chat_id !== row.chat.chat_id) {
      const list = childrenByParentId.get(parentRow.chat.chat_id) ?? [];
      list.push(row);
      childrenByParentId.set(parentRow.chat.chat_id, list);
      nestedIds.add(row.chat.chat_id);
    } else {
      roots.push(row);
    }
  }

  const visited = new Set<string>();
  const visit = (row: WorkspaceResultRow, rowDepth: number) => {
    const chatId = row.chat.chat_id;
    if (visited.has(chatId)) return;
    visited.add(chatId);
    const children = [...(childrenByParentId.get(chatId) ?? [])].sort((a, b) =>
      compareChatsByRules(a.chat, b.chat, rules),
    );
    entries.push({
      kind: 'row',
      row,
      depth: rowDepth,
      hasChildren: children.length > 0,
    });
    if (collapsed[`chat:${chatId}`]) return;
    for (const child of children) visit(child, rowDepth + 1);
  };

  for (const root of [...roots].sort((a, b) =>
    compareChatsByRules(a.chat, b.chat, rules),
  )) {
    visit(root, depth);
  }
  // Fallback for cycles or orphaned children that never reached a root.
  for (const row of [...rows].sort((a, b) =>
    compareChatsByRules(a.chat, b.chat, rules),
  )) {
    if (!nestedIds.has(row.chat.chat_id) && !visited.has(row.chat.chat_id)) {
      visit(row, depth);
    }
  }
  return entries;
}

function flattenTreeEntries(
  folders: FolderNode[],
  rows: WorkspaceResultRow[],
  depth: number,
  collapsed: Record<string, boolean>,
  rules: SortRule[],
): TreeEntry[] {
  const entries: TreeEntry[] = [];
  const sortedFolders = [...folders].sort((a, b) => compareFoldersByRules(a, b, rules));
  for (const folder of sortedFolders) {
    entries.push({ kind: 'folder', folder, depth });
    if (collapsed[folder.key]) continue;
    if (folder.children.length > 0) {
      entries.push(...flattenTreeEntries(folder.children, [], depth + 1, collapsed, rules));
    }
    if (folder.level !== 'provider') {
      entries.push(...flattenChatRows(folder.rows, depth + 1, collapsed, rules));
    }
  }
  entries.push(...flattenChatRows(rows, depth, collapsed, rules));
  return entries;
}

function BrowserTree({
  entries,
  collapsed,
  selectedIds,
  selectionActive,
  folderSelection,
  onToggleExpand,
  onToggleChat,
  onToggleFolder,
  onToggleRow,
  onOpenChat,
  onFolderContextMenu,
  onChatContextMenu,
}: {
  entries: TreeEntry[];
  collapsed: Record<string, boolean>;
  selectedIds: Set<string>;
  selectionActive: boolean;
  folderSelection: (folder: FolderNode) => { all: boolean; some: boolean; indeterminate: boolean };
  onToggleExpand: (folder: FolderNode) => void;
  onToggleChat: (chatId: string) => void;
  onToggleFolder: (folder: FolderNode, shiftKey?: boolean) => void;
  onToggleRow: (chatId: string, shiftKey?: boolean) => void;
  onOpenChat: (row: WorkspaceResultRow) => void;
  onFolderContextMenu: (event: React.MouseEvent, folder: FolderNode) => void;
  onChatContextMenu: (event: React.MouseEvent, row: WorkspaceResultRow) => void;
}) {
  const metaWidths = 'hidden w-24 shrink-0 text-right sm:block';
  return (
    <div role="tree" aria-label="Folder tree" data-testid="browser-tree" className="min-w-0">
      <div className="flex items-center gap-2 border-b border-[var(--cv-border)]/70 py-2 pr-3 text-[11px] font-medium text-[var(--cv-ink-muted)]">
        <span className="ml-3 w-[14px] shrink-0" />
        <span className="h-4 w-4 shrink-0" />
        <span className="min-w-0 flex-1 pl-6">Name</span>
        <span className={metaWidths}>Date</span>
        <span className={metaWidths}>Source</span>
        <span className="w-16 shrink-0 text-right">Size</span>
        <span className="w-16 shrink-0 text-right">Items</span>
      </div>
      <div className="py-1">
        {entries.map((entry) => {
          if (entry.kind === 'folder' && entry.folder) {
            const folder = entry.folder;
            const state = folderSelection(folder);
            const expanded = !collapsed[folder.key];
            return (
              <div
                key={folder.key}
                role="treeitem"
                aria-expanded={expanded}
                aria-label={folder.name}
                data-testid={`folder-tree-row-${folder.key}`}
                onContextMenu={(event) => {
                  event.preventDefault();
                  onFolderContextMenu(event, folder);
                }}
                style={{ paddingLeft: `${12 + entry.depth * 16}px` }}
                className={`group flex min-h-[32px] items-center gap-2 rounded-lg pr-3 transition-colors ${
                  state.all
                    ? 'bg-[var(--cv-accent-container)]/25'
                    : 'hover:bg-[var(--cv-surface-tonal)]/45'
                }`}
              >
                <SelectionCheckbox
                  checked={state.all}
                  indeterminate={state.indeterminate}
                  label={`Select folder ${folder.name}`}
                  selectionActive={selectionActive}
                  onToggle={(shiftKey) => onToggleFolder(folder, shiftKey)}
                  className="h-3.5 w-3.5 rounded"
                />
                <button
                  type="button"
                  onClick={() => onToggleExpand(folder)}
                  aria-label={`${expanded ? 'Collapse' : 'Expand'} ${folder.name}`}
                  data-testid={`tree-toggle-${folder.key}`}
                  className="flex h-4 w-4 shrink-0 items-center justify-center rounded text-[var(--cv-ink-subtle)] hover:bg-[var(--cv-surface-tonal)] hover:text-[var(--cv-ink)] cursor-pointer"
                >
                  {expanded ? (
                    <ChevronDown className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => onToggleExpand(folder)}
                  className="flex min-w-0 flex-1 items-center gap-2 text-left cursor-pointer"
                >
                  {folder.level === 'provider' ? (
                    <SourceIcon source={folder.source} className="h-4 w-4 shrink-0 text-[var(--cv-accent)]" />
                  ) : (
                    <FolderOpen className="h-4 w-4 shrink-0 text-[var(--cv-accent)]" />
                  )}
                  <span className="min-w-0 flex-1 truncate text-xs font-medium text-[var(--cv-ink)]">
                    {folder.name}
                  </span>
                </button>
                <span className={`${metaWidths} text-[11px] text-[var(--cv-ink-subtle)]`}>
                  {folder.latestCreated > 0
                    ? formatShortDate(new Date(folder.latestCreated).toISOString())
                    : '—'}
                </span>
                <span className={`${metaWidths} text-[11px] text-[var(--cv-ink-subtle)]`}>
                  {SOURCE_LABELS[folder.source]}
                </span>
                <span className="w-16 shrink-0 text-right font-mono text-[11px] tabular-nums text-[var(--cv-ink-muted)]">
                  {folder.sizeBytes > 0 ? formatBytes(folder.sizeBytes) : '—'}
                </span>
                <span className="w-16 shrink-0 text-right text-[11px] tabular-nums text-[var(--cv-ink-subtle)]">
                  {folder.itemCount}
                </span>
              </div>
            );
          }
          const row = entry.row;
          if (!row) return null;
          const { chat } = row;
          const size = getChatSizeValue(chat);
          const selected = selectedIds.has(chat.chat_id);
          return (
            <div
              key={chat.chat_id}
              role="treeitem"
              aria-label={chat.title}
              data-testid={`chat-tree-row-${chat.chat_id}`}
              onContextMenu={(event) => {
                event.preventDefault();
                onChatContextMenu(event, row);
              }}
              style={{ paddingLeft: `${12 + entry.depth * 16}px` }}
              className={`group flex min-h-[32px] items-center gap-2 rounded-lg pr-3 transition-colors ${
                selected
                  ? 'bg-[var(--cv-accent-container)]/25'
                  : 'hover:bg-[var(--cv-surface-tonal)]/45'
              }`}
            >
              <SelectionCheckbox
                checked={selected}
                label={`Select ${chat.title}`}
                selectionActive={selectionActive}
                onToggle={(shiftKey) => onToggleRow(chat.chat_id, shiftKey)}
                className="h-3.5 w-3.5 rounded"
              />
              {entry.hasChildren ? (
                <button
                  type="button"
                  onClick={() => onToggleChat(chat.chat_id)}
                  aria-label={`${collapsed[`chat:${chat.chat_id}`] ? 'Expand' : 'Collapse'} ${chat.title}`}
                  data-testid={`chat-tree-toggle-${chat.chat_id}`}
                  className="flex h-4 w-4 shrink-0 items-center justify-center rounded text-[var(--cv-ink-subtle)] hover:bg-[var(--cv-surface-tonal)] hover:text-[var(--cv-ink)] cursor-pointer"
                >
                  {collapsed[`chat:${chat.chat_id}`] ? (
                    <ChevronRight className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5" />
                  )}
                </button>
              ) : (
                <span className="h-4 w-4 shrink-0" aria-hidden="true" />
              )}
              <button
                type="button"
                onClick={() => onOpenChat(row)}
                className="flex min-w-0 flex-1 items-center gap-2 text-left cursor-pointer"
              >
                <SourceIcon source={chat.source} className="h-3.5 w-3.5 shrink-0 text-[var(--cv-ink-muted)]" />
                <span className="min-w-0 flex-1 truncate text-xs font-medium text-[var(--cv-ink)]">
                  {chat.parent_id && <Sparkles className="mr-1 inline h-3 w-3 text-[var(--cv-ink-subtle)]" />}
                  {chat.title}
                </span>
              </button>
              <span className={`${metaWidths} text-[11px] text-[var(--cv-ink-subtle)]`}>
                {formatShortDate(chat.created_at)}
              </span>
              <span className={`${metaWidths} text-[11px] text-[var(--cv-ink-subtle)]`}>
                {SOURCE_LABELS[chat.source]}
              </span>
              <span className="w-16 shrink-0 text-right font-mono text-[11px] tabular-nums text-[var(--cv-ink-muted)]">
                {size > 0 ? formatBytes(size) : '—'}
              </span>
              <span className="w-16 shrink-0 text-right text-[11px] tabular-nums text-[var(--cv-ink-subtle)]">
                {chat.messages.length > 0 ? `${chat.messages.length} msg` : '—'}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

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
          label: chat.hidden ? 'Unhide chat' : 'Hide chat',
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
    return (
      <FolderCard
        key={folder.key}
        testId={`folder-card-${folder.key}`}
        name={folder.name}
        itemCount={folder.itemCount}
        sizeLabel={folder.sizeBytes > 0 ? formatBytes(folder.sizeBytes) : undefined}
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

  return (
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
  );
}
