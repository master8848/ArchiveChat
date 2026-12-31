import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import {
  Archive,
  ArrowLeft,
  Bookmark,
  Check,
  Folder,
  Info,
  Pencil,
  Plus,
  Tag,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import type { Chat, SavedList } from '../../types/vault';
import { Input } from '../ui/input';
import { TooltipHint } from '../ui/tooltip';

export interface ChatActionMenuProps {
  chat: Chat;
  x: number;
  y: number;
  lists: SavedList[];
  onClose: () => void;
  onRename: () => void;
  onOpenDetails: () => void;
  folders: string[];
  onMoveToFolder: (folder: string) => void;
  onAddToList: (listId: string) => void;
  onCreateListAndAdd: (name: string) => void;
  onUpdateTags: (tags: string[]) => void;
  onToggleArchive?: () => void;
  onDelete?: () => void;
}

type MenuMode = 'main' | 'lists' | 'tags' | 'folders';

const MENU_WIDTH = 236;
const MENU_MAX_HEIGHT = 360;

function menuItemClass(danger = false): string {
  return `flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors cursor-pointer ${
    danger
      ? 'text-destructive hover:bg-destructive/10'
      : 'text-popover-foreground hover:bg-accent hover:text-accent-foreground'
  }`;
}

function MenuItem({
  icon,
  label,
  meta,
  trailing,
  danger,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  meta?: number;
  trailing?: ReactNode;
  danger?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      onClick={onClick}
      className={menuItemClass(danger)}
    >
      {icon}
      <span>{label}</span>
      {trailing !== undefined ? (
        <span className="ml-auto flex shrink-0 items-center">{trailing}</span>
      ) : typeof meta === 'number' ? (
        <span className="ml-auto shrink-0 font-mono text-[10px] tabular-nums text-muted-foreground/70">
          {meta}
        </span>
      ) : null}
    </button>
  );
}

function MenuSectionHeader({
  label,
  onBack,
}: {
  label: string;
  onBack: () => void;
}) {
  return (
    <div className="flex items-center justify-between gap-2 px-1 pb-1">
      <span className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground/70">
        {label}
      </span>
      <button
        type="button"
        onClick={onBack}
        className="flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] text-muted-foreground hover:bg-accent hover:text-foreground cursor-pointer"
      >
        <ArrowLeft className="h-3 w-3" />
        Back
      </button>
    </div>
  );
}

function ChatListsPanel({
  lists,
  onAddToList,
  onCreateListAndAdd,
  onBack,
  onClose,
}: {
  lists: SavedList[];
  onAddToList: (listId: string) => void;
  onCreateListAndAdd: (name: string) => void;
  onBack: () => void;
  onClose: () => void;
}) {
  const [newListName, setNewListName] = useState('');

  const submitNewList = () => {
    const name = newListName.trim();
    if (!name) return;
    onCreateListAndAdd(name);
    setNewListName('');
    onClose();
  };

  return (
    <div className="pt-1">
      <MenuSectionHeader label="Add to list" onBack={onBack} />

      {lists.length === 0 ? (
        <div className="px-2.5 py-1.5 text-[11px] text-muted-foreground">
          No lists yet
        </div>
      ) : (
        lists.map((list) => (
          <MenuItem
            key={list.list_id}
            icon={
              <Bookmark className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
            }
            label={list.name}
            meta={list.items.length}
            onClick={() => {
              onAddToList(list.list_id);
              onClose();
            }}
          />
        ))
      )}

      <div className="mt-1 flex items-center gap-1 border-t border-border px-1 pt-1.5">
        <Input
          type="text"
          value={newListName}
          autoFocus
          onChange={(e) => setNewListName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              submitNewList();
            }
          }}
          placeholder="New list name…"
          aria-label="New list name"
          data-testid="chat-menu-new-list-input"
          className="h-7 min-w-0 flex-1 bg-background px-2 py-1 text-xs"
        />
        <TooltipHint content="Create list and add chat">
        <button
          type="button"
          onClick={submitNewList}
          aria-label="Create list and add chat"
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-border text-muted-foreground hover:bg-accent hover:text-foreground cursor-pointer"
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
        </TooltipHint>
      </div>
    </div>
  );
}

function ChatTagsPanel({
  chat,
  onUpdateTags,
  onBack,
}: {
  chat: Chat;
  onUpdateTags: (tags: string[]) => void;
  onBack: () => void;
}) {
  const [tagDraft, setTagDraft] = useState('');

  const addTags = () => {
    const additions = tagDraft
      .split(',')
      .map((tag) => tag.trim().replace(/^#+/, '').trim())
      .filter(Boolean);
    if (additions.length === 0) return;
    onUpdateTags(Array.from(new Set([...chat.import_tags, ...additions])));
    setTagDraft('');
  };

  return (
    <div className="pt-1">
      <MenuSectionHeader label="Tags" onBack={onBack} />

      <div className="flex flex-wrap gap-1 px-1.5 pb-1.5">
        {chat.import_tags.length === 0 ? (
          <span className="text-[11px] text-muted-foreground">No tags yet</span>
        ) : (
          chat.import_tags.map((tag) => (
            <span
              key={tag}
              className="inline-flex max-w-full items-center gap-1 rounded-md bg-accent px-1.5 py-0.5 font-mono text-[10px] text-accent-foreground"
            >
              <span className="truncate">#{tag}</span>
              <button
                type="button"
                onClick={() =>
                  onUpdateTags(
                    chat.import_tags.filter((item) => item !== tag)
                  )
                }
                aria-label={`Remove tag ${tag}`}
                className="rounded text-muted-foreground hover:text-destructive cursor-pointer"
              >
                <X className="h-2.5 w-2.5" />
              </button>
            </span>
          ))
        )}
      </div>

      <div className="flex items-center gap-1 border-t border-border px-1 pt-1.5">
        <Input
          type="text"
          value={tagDraft}
          autoFocus
          onChange={(e) => setTagDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              addTags();
            }
          }}
          placeholder="Add tag, Enter to save"
          aria-label="Add tag"
          data-testid="chat-menu-tag-input"
          className="h-7 min-w-0 flex-1 bg-background px-2 py-1 text-xs"
        />
        <TooltipHint content="Add tag">
        <button
          type="button"
          onClick={addTags}
          aria-label="Add tag"
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-border text-muted-foreground hover:bg-accent hover:text-foreground cursor-pointer"
        >
          <Check className="h-3.5 w-3.5" />
        </button>
        </TooltipHint>
      </div>
    </div>
  );
}

function ChatFoldersPanel({
  folders,
  currentFolder,
  onMoveToFolder,
  onBack,
  onClose,
}: {
  folders: string[];
  currentFolder: string;
  onMoveToFolder: (folder: string) => void;
  onBack: () => void;
  onClose: () => void;
}) {
  return (
    <div className="pt-1">
      <MenuSectionHeader label="Move to folder" onBack={onBack} />
      {folders.length === 0 ? (
        <div className="px-2.5 py-1.5 text-[11px] text-muted-foreground">
          No folders yet
        </div>
      ) : (
        folders.map((folder) => {
          const current = folder === currentFolder;
          return (
            <MenuItem
              key={folder}
              icon={
                <Folder
                  className={`h-3.5 w-3.5 shrink-0 ${
                    current ? 'text-primary' : 'text-muted-foreground'
                  }`}
                />
              }
              label={folder}
              trailing={
                current ? <Check className="h-3 w-3 text-primary" /> : undefined
              }
              onClick={() => {
                if (!current) onMoveToFolder(folder);
                onClose();
              }}
            />
          );
        })
      )}
    </div>
  );
}

export function ChatActionMenu({
  chat,
  x,
  y,
  lists,
  onClose,
  onRename,
  onOpenDetails,
  folders,
  onMoveToFolder,
  onAddToList,
  onCreateListAndAdd,
  onUpdateTags,
  onToggleArchive,
  onDelete,
}: ChatActionMenuProps) {
  const [mode, setMode] = useState<MenuMode>('main');
  const menuRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    setMode('main');
  }, [chat.chat_id]);

  useEffect(() => {
    const onDown = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        onCloseRef.current();
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onCloseRef.current();
      }
    };
    const onViewportChange = (event: Event) => {
      const target = event.target;
      if (
        menuRef.current &&
        target instanceof Node &&
        menuRef.current.contains(target)
      ) {
        return;
      }
      onCloseRef.current();
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', onViewportChange);
    window.addEventListener('scroll', onViewportChange, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('resize', onViewportChange);
      window.removeEventListener('scroll', onViewportChange, true);
    };
  }, []);

  const clampX = (value: number) => {
    if (typeof window === 'undefined') return value;
    return Math.max(8, Math.min(value, window.innerWidth - MENU_WIDTH - 8));
  };
  const clampY = (value: number) => {
    if (typeof window === 'undefined') return value;
    return Math.max(8, Math.min(value, window.innerHeight - MENU_MAX_HEIGHT - 8));
  };

  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      aria-label={`Actions for ${chat.title}`}
      data-testid="chat-action-menu"
      style={{ left: clampX(x), top: clampY(y), width: MENU_WIDTH }}
      className="fixed z-[70] max-h-[min(60vh,360px)] overflow-y-auto overscroll-contain rounded-xl border border-border bg-popover p-1 text-xs text-popover-foreground shadow-xl"
    >
      <TooltipHint content={chat.title}>
      <div
        className="truncate border-b border-border px-2.5 pb-1.5 pt-1 text-[10px] text-muted-foreground"
      >
        {chat.title}
      </div>
      </TooltipHint>

      {mode === 'main' && (
        <div className="pt-1">
          <MenuItem
            icon={<Pencil className="h-3.5 w-3.5 text-muted-foreground" />}
            label="Rename"
            onClick={() => {
              onClose();
              onRename();
            }}
          />
          <MenuItem
            icon={<Info className="h-3.5 w-3.5 text-muted-foreground" />}
            label="Details"
            onClick={() => {
              onClose();
              onOpenDetails();
            }}
          />
          <MenuItem
            icon={<Folder className="h-3.5 w-3.5 text-muted-foreground" />}
            label="Move to folder"
            onClick={() => setMode('folders')}
          />
          <MenuItem
            icon={<Bookmark className="h-3.5 w-3.5 text-muted-foreground" />}
            label="Add to list"
            onClick={() => setMode('lists')}
          />
          <MenuItem
            icon={<Tag className="h-3.5 w-3.5 text-muted-foreground" />}
            label="Add tags"
            meta={chat.import_tags.length > 0 ? chat.import_tags.length : undefined}
            onClick={() => setMode('tags')}
          />
          {onToggleArchive && (
            <MenuItem
              icon={
                chat.hidden ? (
                  <Undo2 className="h-3.5 w-3.5 text-muted-foreground" />
                ) : (
                  <Archive className="h-3.5 w-3.5 text-muted-foreground" />
                )
              }
              label={chat.hidden ? 'Unarchive chat' : 'Archive chat'}
              onClick={() => {
                onClose();
                onToggleArchive();
              }}
            />
          )}
          {onDelete && (
            <>
              <div className="my-1 border-t border-border" />
              <MenuItem
                danger
                icon={<Trash2 className="h-3.5 w-3.5" />}
                label="Delete chat"
                onClick={() => {
                  onClose();
                  onDelete();
                }}
              />
            </>
          )}
        </div>
      )}

      {mode === 'lists' && (
        <ChatListsPanel
          lists={lists}
          onAddToList={onAddToList}
          onCreateListAndAdd={onCreateListAndAdd}
          onBack={() => setMode('main')}
          onClose={onClose}
        />
      )}

      {mode === 'tags' && (
        <ChatTagsPanel
          chat={chat}
          onUpdateTags={onUpdateTags}
          onBack={() => setMode('main')}
        />
      )}

      {mode === 'folders' && (
        <ChatFoldersPanel
          folders={folders}
          currentFolder={chat.project_name}
          onMoveToFolder={onMoveToFolder}
          onBack={() => setMode('main')}
          onClose={onClose}
        />
      )}
    </div>,
    document.body
  );
}
