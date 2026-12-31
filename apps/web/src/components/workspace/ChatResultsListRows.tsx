/**
 * ChatResultsListRows.tsx
 *
 * What is in this file:
 * - Presentational row/list building blocks for the chat results browser:
 *   `SelectionCheckbox` (shift-aware selection checkbox), `SelectionActionBar`
 *   (bulk actions for selected chats: move, list add, prune, clear),
 *   `FolderListRow` and `ChatListRow` (single list-view rows),
 *   `BrowserTable` (table view with folder/chat rows and selection), and
 *   `BrowserTree` (collapsible folder/chat tree view).
 * - Tree-shaping helpers used by `BrowserTree`: `TreeEntry`,
 *   `flattenChatRows` (nested subagent chat flattening with sorting and
 *   collapse support) and `flattenTreeEntries` (folders + chats flattening).
 *
 * Components receive all state and callbacks via props; the stateful
 * container lives in ChatResultsList.tsx.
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
  FolderPlus,
  Info,
  MoreHorizontal,
  MoveRight,
  Plus,
  Scissors,
  Sparkles,
  Tag,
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
import { FolderGlyph, projectFolderPrefKey } from '../layout/folder-icons';
import type { RemoteSearch, WorkspaceResultRow } from './types';

function folderGlyphFor(folder: FolderNode) {
  return (
    <FolderGlyph
      source={folder.level === 'provider' ? folder.source : undefined}
      prefKey={
        folder.level === 'project'
          ? projectFolderPrefKey({
              projectId: folder.projectId,
              source: folder.source,
              path: folder.workspacePath,
              name: folder.name,
            })
          : undefined
      }
      fallback="folder-open"
      className="h-4 w-4 shrink-0 text-[var(--cv-accent)]"
    />
  );
}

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
  onAddTagToChats?: (chatIds: string[], tag: string) => void;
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

export function SelectionCheckbox({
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

export function SelectionActionBar({
  selectedIds,
  chats,
  savedLists,
  projects: projectList = [],
  onMoveChatsToProject,
  onAddChatsToList,
  onCreateListWithChats,
  onAddTagToChats,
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
  onAddTagToChats?: (chatIds: string[], tag: string) => void;
  onPruneChatsByClass?: ChatResultsListProps['onPruneChatsByClass'];
  onClear: () => void;
}) {
  const [newListName, setNewListName] = useState('');
  const [newTagName, setNewTagName] = useState('');
  const [moveOpen, setMoveOpen] = useState(false);
  const [listOpen, setListOpen] = useState(false);
  const [tagOpen, setTagOpen] = useState(false);
  const selectedSet = new Set(selectedIds);
  const selectedChats = chats.filter((chat) => selectedSet.has(chat.chat_id));
  const knownTags = useMemo(
    () =>
      Array.from(new Set(chats.flatMap((chat) => chat.import_tags ?? [])))
        .filter(Boolean)
        .sort((a, b) => a.localeCompare(b)),
    [chats],
  );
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

        {onAddTagToChats && (
          <Popover open={tagOpen} onOpenChange={setTagOpen}>
            <PopoverTrigger
              render={
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  aria-label="Add a tag to selected chats"
                  className="h-7 gap-1.5 rounded-lg border-[var(--cv-border)] bg-[var(--cv-surface)] px-2.5 text-[11px] font-medium text-[var(--cv-ink)] shadow-none hover:bg-[var(--cv-surface-tonal)] cursor-pointer"
                />
              }
            >
              <Tag className="h-3.5 w-3.5 text-[var(--cv-ink-muted)]" />
              <span>Add tag…</span>
            </PopoverTrigger>
            <PopoverContent
              align="end"
              sideOffset={6}
              className="w-64 gap-0 rounded-xl border border-[var(--cv-border)] bg-[var(--cv-surface)] p-1.5 shadow-xl"
            >
              <div className="px-2 pb-1.5 pt-1 text-[10px] font-semibold uppercase tracking-wide text-[var(--cv-ink-subtle)]">
                Tag {selectedIds.length} selected
              </div>
              {knownTags.length > 0 && (
                <div className="cv-scroll mb-1 max-h-36 space-y-0.5 overflow-y-auto">
                  {knownTags.map((tag) => (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => {
                        onAddTagToChats(selectedIds, tag);
                        setTagOpen(false);
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-mono text-xs text-[var(--cv-ink)] transition-colors hover:bg-[var(--cv-surface-tonal)] cursor-pointer"
                    >
                      <span className="shrink-0 text-[var(--cv-ink-subtle)]">#</span>
                      <span className="truncate">{tag}</span>
                    </button>
                  ))}
                </div>
              )}
              <div className="flex items-center gap-1 border-t border-[var(--cv-border)] pt-2">
                <Input
                  type="text"
                  value={newTagName}
                  onChange={(event) => setNewTagName(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && newTagName.trim()) {
                      onAddTagToChats(selectedIds, newTagName.trim());
                      setNewTagName('');
                      setTagOpen(false);
                    }
                  }}
                  placeholder="New tag name…"
                  className="h-7 flex-1 rounded-lg border-[var(--cv-border)] bg-[var(--cv-surface-tonal)] px-2 text-[11px]"
                />
                <Button
                  type="button"
                  size="xs"
                  disabled={!newTagName.trim()}
                  onClick={() => {
                    const name = newTagName.trim();
                    if (!name) return;
                    onAddTagToChats(selectedIds, name);
                    setNewTagName('');
                    setTagOpen(false);
                  }}
                  className="h-7 rounded-lg px-2 text-[11px]"
                >
                  Add
                </Button>
              </div>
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

export function FolderListRow({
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
        {folderGlyphFor(folder)}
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

export function ChatListRow({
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

export function BrowserTable({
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
                      {folderGlyphFor(folder)}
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

export interface TreeEntry {
  kind: 'folder' | 'row';
  folder?: FolderNode;
  row?: WorkspaceResultRow;
  depth: number;
  hasChildren?: boolean;
}

export function flattenChatRows(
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

export function flattenTreeEntries(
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

export function BrowserTree({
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
                  {folderGlyphFor(folder)}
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
