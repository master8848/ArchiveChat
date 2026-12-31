/**
 * SidebarBrowserParts.tsx
 *
 * What is in this file:
 * - Shared sidebar data types (`FolderCleanupScope`, `SidebarProjectNode`,
 *   `SidebarProviderNode`, `ChatMenuState`) and `buildSidebarProviderTree`
 *   (pure builder that turns visible chats + projects into per-source project
 *   trees, including manual projects, parent/child nesting and sorting).
 * - `SectionActionsMenu`: collapse-all/expand-all section menu.
 * - `FolderActionsMenu`: the folder/project/tag context menu popover
 *   (rename, icon/color customization, create subproject, prune actions and
 *   delete actions).
 * - `SidebarChatRow`: a single sidebar chat row with active/renaming/menu
 *   states and drag-and-drop handlers.
 *
 * The stateful sidebar container that composes these parts lives in
 * SidebarBrowser.tsx.
 */

import { useState, type Dispatch, type SetStateAction } from 'react';
import {
  ChevronsDownUp,
  ChevronsUpDown,
  FolderPlus,
  Hash,
  MoreHorizontal,
  Pencil,
  Scissors,
  Trash2,
} from 'lucide-react';
import type { Project } from '../../types';
import type { Chat, RailSide, ScreenId, SourcePlatform } from '../../types/vault';
import { CODING_PROVIDERS, SOURCE_LABELS } from '../../utils/format';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { SourceIcon } from '../ui/source-icon';
import {
  FOLDER_COLORS,
  FOLDER_ICON_DEFS,
  FolderIcon,
  folderBasename,
  type FolderPref,
} from './folder-icons';
import { Popover, PopoverContent, PopoverTrigger } from '../ui/popover';

export interface FolderCleanupScope {
  source?: SourcePlatform;
  project?: string;
  projectId?: string;
  tag?: string;
  label: string;
}

export interface SidebarProjectNode {
  name: string;
  path?: string;
  projectId?: string;
  parentId: string | null;
  chats: Chat[];
  children: SidebarProjectNode[];
}

export interface SidebarProviderNode {
  source: SourcePlatform;
  label: string;
  isCoding: boolean;
  total: number;
  projects: SidebarProjectNode[];
}

export type ChatMenuState = {
  chatId: string;
  rowKey: string;
  x: number;
  y: number;
};

export interface FolderActionsMenuOptions {
  onRename?: () => void;
  folderKey?: string;
  folderPath?: string;
  onCreateSubproject?: () => void;
}


export function SectionActionsMenu({
  label,
  onCollapseAll,
  onExpandAll,
}: {
  label: string;
  onCollapseAll: () => void;
  onExpandAll: () => void;
}) {
  const [open, setOpen] = useState(false);
  const itemClass =
    'h-auto w-full justify-start gap-2 whitespace-normal rounded-lg px-2.5 py-1.5 text-left text-xs font-normal leading-snug text-foreground hover:bg-accent';
  return (
    <div className="flex shrink-0 items-center gap-0.5">
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        onClick={(e) => {
          e.stopPropagation();
          onCollapseAll();
        }}
        aria-label={`Collapse all in ${label}`}
        data-testid="sidebar-collapse-all"
        className="h-5 w-5 rounded p-0 text-sidebar-foreground/70 hover:bg-sidebar-accent dark:hover:bg-sidebar-accent hover:text-sidebar-foreground"
      >
        <ChevronsDownUp className="h-3.5 w-3.5" />
      </Button>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger
          render={
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label={`Section actions for ${label}`}
              data-testid="sidebar-section-actions"
              className={`h-5 w-5 rounded p-0 text-sidebar-foreground/70 hover:bg-sidebar-accent dark:hover:bg-sidebar-accent hover:text-sidebar-foreground ${
                open ? 'bg-sidebar-accent opacity-100' : ''
              }`}
            />
          }
        >
          <MoreHorizontal className="h-3.5 w-3.5" />
        </PopoverTrigger>
        <PopoverContent
          role="menu"
          align="end"
          sideOffset={6}
          className="z-40 w-44 gap-0 rounded-xl border border-border bg-popover p-1 text-popover-foreground shadow-lg"
        >
          <Button
            type="button"
            variant="ghost"
            size="xs"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              onCollapseAll();
            }}
            className={itemClass}
          >
            <ChevronsDownUp className="h-3.5 w-3.5 text-muted-foreground" />
            <span>Collapse all</span>
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              onExpandAll();
            }}
            className={itemClass}
          >
            <ChevronsUpDown className="h-3.5 w-3.5 text-muted-foreground" />
            <span>Expand all</span>
          </Button>
        </PopoverContent>
      </Popover>
    </div>
  );
}

export function buildSidebarProviderTree(
  visibleChats: Chat[],
  projects: Project[] | undefined
): SidebarProviderNode[] {
    const order: SourcePlatform[] = [
      'claude_code',
      'opencode',
      'codex',
      'pi',
      'jcode',
      'antigravity',
      'claude',
      'chatgpt',
      'gemini',
    ];
    const projectList = projects ?? [];
    const projectByName = new Map<string, Project>();
    for (const project of projectList) {
      if (project.name && !projectByName.has(project.name)) {
        projectByName.set(project.name, project);
      }
    }
    const parentIdOf = (project: Project): string | null =>
      project.parentId && project.parentId.trim() ? project.parentId : null;
    const sourceOf = (project: Project): string | null => {
      const provenance = (project.raw as Record<string, unknown> | undefined)?.provenance;
      if (provenance && typeof provenance === 'object') {
        const value = (provenance as Record<string, unknown>).source;
        if (typeof value === 'string' && value) return value;
      }
      return null;
    };
    const manualProjects = projectList.filter(
      (project) => project.adapter === 'manual' && Boolean(project.name)
    );
    return order
      .map((source): SidebarProviderNode | null => {
        const sourceChats = visibleChats.filter((c) => c.source === source);
        const hasManual = manualProjects.some((project) => sourceOf(project) === source);
        if (sourceChats.length === 0 && !hasManual) return null;
        const nodes = new Map<string, SidebarProjectNode>();
        for (const c of sourceChats) {
          const existing = nodes.get(c.project_name);
          if (existing) {
            existing.chats.push(c);
          } else {
            const entity = projectByName.get(c.project_name);
            nodes.set(c.project_name, {
              name: c.project_name,
              path: c.workspace_path ?? entity?.worktree,
              projectId: entity?.id,
              parentId: entity ? parentIdOf(entity) : null,
              chats: [c],
              children: [],
            });
          }
        }
        let added = true;
        while (added) {
          added = false;
          for (const project of manualProjects) {
            if (!project.name || nodes.has(project.name)) continue;
            const parentId = parentIdOf(project);
            const matchesSource = sourceOf(project) === source;
            const parentInTree = parentId
              ? Array.from(nodes.values()).some((node) => node.projectId === parentId)
              : false;
            if (!matchesSource && !parentInTree) continue;
            nodes.set(project.name, {
              name: project.name,
              path: project.worktree,
              projectId: project.id,
              parentId,
              chats: [],
              children: [],
            });
            added = true;
          }
        }
        const nodeList = Array.from(nodes.values());
        const roots: SidebarProjectNode[] = [];
        for (const node of nodeList) {
          const parent = node.parentId
            ? nodeList.find((candidate) => candidate.projectId === node.parentId && candidate !== node)
            : undefined;
          if (parent) {
            parent.children.push(node);
          } else {
            roots.push(node);
          }
        }
        const sortNodes = (list: SidebarProjectNode[]) => {
          list.sort((a, b) => a.name.localeCompare(b.name));
          for (const node of list) sortNodes(node.children);
        };
        sortNodes(roots);
        return {
          source,
          label: SOURCE_LABELS[source],
          isCoding: CODING_PROVIDERS.has(source),
          total: sourceChats.length,
          projects: roots,
        };
      })
      .filter((x): x is SidebarProviderNode => x !== null);
}

export function SidebarChatRow(props: {
  chat: Chat;
  rowKey: string;
  dragTag: string | null;
  activeScreen: ScreenId;
  selectedChatId: string | null;
  renamingChatKey: string | null;
  chatMenu: ChatMenuState | null;
  chatRenameValue: string;
  setChatRenameValue: Dispatch<SetStateAction<string>>;
  commitChatRename: (chat: Chat) => void;
  setRenamingChatKey: Dispatch<SetStateAction<string | null>>;
  hasChatActions: boolean;
  onOpenChat: (chatId: string, messageId?: string) => void;
  setChatMenu: Dispatch<SetStateAction<ChatMenuState | null>>;
  setDragChatId: Dispatch<SetStateAction<string | null>>;
  setDragFromTag: Dispatch<SetStateAction<string | null>>;
  setDropTarget: Dispatch<SetStateAction<string | null>>;
}) {
  const {
    chat,
    rowKey,
    dragTag,
    activeScreen,
    selectedChatId,
    renamingChatKey,
    chatMenu,
    chatRenameValue,
    setChatRenameValue,
    commitChatRename,
    setRenamingChatKey,
    hasChatActions,
    onOpenChat,
    setChatMenu,
    setDragChatId,
    setDragFromTag,
    setDropTarget,
  } = props;
  const active = activeScreen === 'chats' && selectedChatId === chat.chat_id;
  const isRenaming = renamingChatKey === rowKey;
  const menuOpen = chatMenu?.rowKey === rowKey;

    return (
      <div
        key={rowKey}
        data-testid="sidebar-chat-row"
        data-chat-id={chat.chat_id}
        data-active={active ? 'true' : undefined}
        draggable={!isRenaming}
        onDragStart={() => {
          setDragChatId(chat.chat_id);
          setDragFromTag(dragTag);
        }}
        onDragEnd={() => {
          setDragChatId(null);
          setDragFromTag(null);
          setDropTarget(null);
        }}
        onContextMenu={(e) => {
          if (!hasChatActions || isRenaming) return;
          e.preventDefault();
          e.stopPropagation();
          setChatMenu({
            chatId: chat.chat_id,
            rowKey,
            x: e.clientX,
            y: e.clientY,
          });
        }}
        className={`group/chat flex w-full items-center gap-1 rounded-md pr-1 transition-colors ${
          active
            ? 'bg-sidebar-active text-sidebar-active-foreground font-medium'
            : 'text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground'
        }`}
      >
        {isRenaming ? (
          <Input
            type="text"
            autoFocus
            value={chatRenameValue}
            onChange={(e) => setChatRenameValue(e.target.value)}
            onBlur={() => commitChatRename(chat)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commitChatRename(chat);
              if (e.key === 'Escape') setRenamingChatKey(null);
            }}
            aria-label="Rename chat"
            data-testid="sidebar-chat-rename-input"
            className="my-0.5 h-7 w-full bg-background px-2 py-1 text-[13px] text-foreground"
          />
        ) : (
          <>
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={() => onOpenChat(chat.chat_id)}
              className="h-auto min-w-0 flex-1 justify-start gap-1.5 px-2 py-1.5 text-left text-[13px] font-normal text-inherit hover:bg-transparent dark:hover:bg-transparent hover:text-inherit"
            >
              <SourceIcon
                source={chat.source}
                className="h-3 w-3 shrink-0 opacity-75"
              />
              <span className="truncate">{chat.title}</span>
            </Button>
            {hasChatActions && (
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                onClick={(e) => {
                  e.stopPropagation();
                  const rect = e.currentTarget.getBoundingClientRect();
                  setChatMenu({
                    chatId: chat.chat_id,
                    rowKey,
                    x: rect.right - 236,
                    y: rect.bottom + 4,
                  });
                }}
                aria-label={`Actions for ${chat.title}`}
                aria-haspopup="menu"
                data-testid="sidebar-chat-actions"
                className={`rounded p-1 text-current hover:bg-sidebar-accent dark:hover:bg-sidebar-accent ${
                  menuOpen
                    ? 'opacity-100'
                    : 'opacity-60 group-hover/chat:opacity-100'
                }`}
              >
                <MoreHorizontal className="h-3.5 w-3.5" />
              </Button>
            )}
          </>
        )}
      </div>
    );
}

export function FolderActionsMenu(props: {
  menuKey: string;
  scope: FolderCleanupScope;
  options?: FolderActionsMenuOptions;
  openFolderMenu: string | null;
  customizeKey: string | null;
  setOpenFolderMenu: Dispatch<SetStateAction<string | null>>;
  setCustomizeKey: Dispatch<SetStateAction<string | null>>;
  folderPrefs: Record<string, FolderPref>;
  updateFolderPref: (key: string, patch: Partial<FolderPref>) => void;
  resetFolderPref: (key: string) => void;
  railSide: RailSide;
  onPruneFolderByClass: (
    scope: FolderCleanupScope,
    targetClass: 'thinking' | 'all_tools' | 'subagent_detail' | 'subagent_clear'
  ) => void;
  onDeleteProviderChats?: (scope: FolderCleanupScope) => void;
  onDeleteFolderChats?: (scope: FolderCleanupScope) => void;
  onDeleteFolder?: (scope: FolderCleanupScope) => void;
}) {
  const {
    menuKey,
    scope,
    options = {},
    openFolderMenu,
    customizeKey,
    setOpenFolderMenu,
    setCustomizeKey,
    folderPrefs,
    updateFolderPref,
    resetFolderPref,
    railSide,
    onPruneFolderByClass,
    onDeleteProviderChats,
    onDeleteFolderChats,
    onDeleteFolder,
  } = props;
  const { onRename, folderKey, folderPath, onCreateSubproject } = options;
    const isOpen = openFolderMenu === menuKey;
    const isCustomizing = isOpen && customizeKey === menuKey && Boolean(folderKey);
    const pref = folderKey ? folderPrefs[folderKey] : undefined;
    const isProviderScope = Boolean(scope.source && !scope.project && !scope.tag);
    const headingLabel = scope.tag
      ? `#${scope.label}`
      : scope.project
        ? folderBasename(scope.label) || scope.label
        : scope.label;
    const detailPath =
      folderPath && folderPath !== folderBasename(folderPath) ? folderPath : undefined;
    const headingIcon = scope.tag ? (
      <Hash className="h-3.5 w-3.5 shrink-0 text-primary" />
    ) : isProviderScope && scope.source ? (
      <SourceIcon source={scope.source} className="h-3.5 w-3.5 shrink-0" />
    ) : (
      <FolderIcon
        name={pref?.icon}
        className="h-3.5 w-3.5 shrink-0"
        style={pref?.color ? { color: pref.color } : undefined}
      />
    );
    const menuItemClass =
      'h-auto w-full justify-start gap-2 whitespace-normal break-words rounded-lg px-2.5 py-1.5 text-left text-xs font-normal leading-snug text-foreground hover:bg-accent';
    return (
      <Popover
        open={isOpen}
        onOpenChange={(next) => {
          if (next) {
            setOpenFolderMenu(menuKey);
            setCustomizeKey(null);
          } else {
            setOpenFolderMenu(null);
            setCustomizeKey(null);
          }
        }}
      >
        <PopoverTrigger
          render={
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              onClick={(e) => e.stopPropagation()}
              aria-label={`Folder actions for ${scope.label}`}
              className={`h-5 w-5 rounded p-0 text-sidebar-foreground/70 hover:bg-sidebar-accent dark:hover:bg-sidebar-accent hover:text-sidebar-foreground ${
                isOpen
                  ? 'bg-sidebar-accent opacity-100'
                  : 'opacity-0 group-hover/folder:opacity-100'
              }`}
            />
          }
        >
          <MoreHorizontal className="h-3.5 w-3.5" />
        </PopoverTrigger>
        <PopoverContent
          role="menu"
          align="start"
          side={railSide === 'left' ? 'right' : 'left'}
          sideOffset={8}
          className="z-40 max-h-[70vh] w-64 max-w-[calc(100vw-1rem)] gap-0 overflow-y-auto overscroll-contain rounded-xl border border-border bg-popover p-1 text-popover-foreground shadow-lg"
        >
            {isCustomizing && folderKey ? (
              <div className="space-y-2 p-1.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-foreground">
                      Change icon &amp; color
                    </div>
                    <div
                      className="break-all text-[10px] leading-snug text-muted-foreground"
                    >
                      {folderPath ?? scope.label}
                    </div>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    onClick={() => setCustomizeKey(null)}
                    className="h-auto shrink-0 rounded px-1.5 py-0.5 text-[10px] font-normal text-muted-foreground hover:bg-accent hover:text-foreground"
                  >
                    Back
                  </Button>
                </div>

                <div>
                  <div className="px-0.5 pb-1 text-[10px] font-medium uppercase tracking-wide text-muted-foreground/70">
                    Icon
                  </div>
                  <div className="grid grid-cols-5 gap-1">
                    {FOLDER_ICON_DEFS.map((iconDef) => {
                      const selected = (pref?.icon ?? 'folder') === iconDef.id;
                      return (
                        <button
                          key={iconDef.id}
                          type="button"
                          aria-label={iconDef.label}
                          aria-pressed={selected}
                          onClick={() => updateFolderPref(folderKey, { icon: iconDef.id })}
                          className={`flex h-8 w-8 items-center justify-center rounded-md border transition-colors ${
                            selected
                              ? 'border-primary bg-accent text-accent-foreground'
                              : 'border-border text-muted-foreground hover:bg-accent hover:text-foreground'
                          }`}
                        >
                          <FolderIcon name={iconDef.id} className="h-4 w-4" />
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <div className="px-0.5 pb-1 text-[10px] font-medium uppercase tracking-wide text-muted-foreground/70">
                    Color
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {FOLDER_COLORS.map((color) => {
                      const selected = (pref?.color ?? '') === color.value;
                      return (
                        <button
                          key={color.id}
                          type="button"
                          aria-label={`${color.label} color`}
                          aria-pressed={selected}
                          onClick={() => updateFolderPref(folderKey, { color: color.value })}
                          className={`flex h-5 w-5 items-center justify-center rounded-full border ${
                            selected ? 'border-foreground ring-1 ring-foreground' : 'border-border'
                          }`}
                          style={color.value ? { backgroundColor: color.value } : undefined}
                        >
                          {!color.value && (
                            <span className="block h-full w-full rounded-full bg-muted-foreground/20" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                  <div className="mt-2 flex items-center justify-between gap-2">
                    <label className="flex items-center gap-1.5 text-[10px] text-muted-foreground">
                      <input
                        type="color"
                        aria-label="Custom color"
                        value={pref?.color || '#6366f1'}
                        onChange={(e) => updateFolderPref(folderKey, { color: e.target.value })}
                        className="h-6 w-7 cursor-pointer rounded border border-border bg-transparent p-0"
                      />
                      Custom
                    </label>
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      onClick={() => resetFolderPref(folderKey)}
                      className="h-auto rounded px-2 py-1 text-[10px] font-normal text-muted-foreground hover:bg-accent hover:text-foreground"
                    >
                      Reset
                    </Button>
                  </div>
                </div>
              </div>
            ) : (
              <>
                <div
                  data-testid="folder-menu-heading"
                  className="mb-1 min-w-0 border-b border-border px-2.5 pb-1.5 pt-1"
                >
                  <div className="flex min-w-0 items-center gap-1.5 text-xs font-medium text-foreground">
                    {headingIcon}
                    <span
                      className="truncate"
                    >
                      {headingLabel}
                    </span>
                  </div>
                  {detailPath && (
                    <div
                      className="mt-0.5 break-all text-[10px] leading-snug text-muted-foreground"
                    >
                      {detailPath}
                    </div>
                  )}
                </div>
            {onRename && (
              <Button
                type="button"
                variant="ghost"
                size="xs"
                role="menuitem"
                onClick={() => {
                  setOpenFolderMenu(null);
                  setCustomizeKey(null);
                  onRename();
                }}
                className={menuItemClass}
              >
                <Pencil className="h-3.5 w-3.5 text-muted-foreground" />
                <span>Rename folder</span>
              </Button>
            )}
            {folderKey && (
              <Button
                type="button"
                variant="ghost"
                size="xs"
                role="menuitem"
                onClick={() => setCustomizeKey(menuKey)}
                className={menuItemClass}
              >
                <FolderIcon
                  name={pref?.icon}
                  className="h-3.5 w-3.5 shrink-0"
                  style={pref?.color ? { color: pref.color } : undefined}
                />
                <span>Change icon &amp; color</span>
              </Button>
            )}
            {onCreateSubproject && (
              <Button
                type="button"
                variant="ghost"
                size="xs"
                role="menuitem"
                onClick={() => {
                  setOpenFolderMenu(null);
                  setCustomizeKey(null);
                  onCreateSubproject();
                }}
                className={menuItemClass}
              >
                <FolderPlus className="h-3.5 w-3.5 text-muted-foreground" />
                <span>{scope.project ? 'New subproject' : 'New project'}</span>
              </Button>
            )}
            <div className="my-1 border-t border-border" />
            <Button
              type="button"
              variant="ghost"
              size="xs"
              role="menuitem"
              onClick={() => {
                setOpenFolderMenu(null);
                setCustomizeKey(null);
                onPruneFolderByClass(scope, 'thinking');
              }}
              className={menuItemClass}
            >
              <Scissors className="h-3.5 w-3.5 text-muted-foreground" />
              <span>Delete thinking in folder</span>
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="xs"
              role="menuitem"
              onClick={() => {
                setOpenFolderMenu(null);
                setCustomizeKey(null);
                onPruneFolderByClass(scope, 'all_tools');
              }}
              className={menuItemClass}
            >
              <Scissors className="h-3.5 w-3.5 text-muted-foreground" />
              <span>Delete tools in folder</span>
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="xs"
              role="menuitem"
              onClick={() => {
                setOpenFolderMenu(null);
                setCustomizeKey(null);
                onPruneFolderByClass(scope, 'subagent_detail');
              }}
              className={menuItemClass}
            >
              <Scissors className="h-3.5 w-3.5 text-muted-foreground" />
              <span>Clear subagent tools &amp; thinking in folder</span>
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="xs"
              role="menuitem"
              onClick={() => {
                setOpenFolderMenu(null);
                setCustomizeKey(null);
                onPruneFolderByClass(scope, 'subagent_clear');
              }}
              className={menuItemClass}
            >
              <Scissors className="h-3.5 w-3.5 text-muted-foreground" />
              <span>Clear subagents in folder</span>
            </Button>
            {onDeleteProviderChats && scope.source && !scope.project && !scope.tag && (
              <Button
                type="button"
                variant="ghost"
                size="xs"
                role="menuitem"
                onClick={() => {
                  setOpenFolderMenu(null);
                  setCustomizeKey(null);
                  onDeleteProviderChats(scope);
                }}
                className={`${menuItemClass} text-[var(--cv-danger)] hover:text-[var(--cv-danger)]`}
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>Delete all chats in provider</span>
              </Button>
            )}
            {onDeleteFolderChats && (scope.project || scope.tag) && (
              <Button
                type="button"
                variant="ghost"
                size="xs"
                role="menuitem"
                onClick={() => {
                  setOpenFolderMenu(null);
                  setCustomizeKey(null);
                  onDeleteFolderChats(scope);
                }}
                className={`${menuItemClass} text-[var(--cv-danger)] hover:text-[var(--cv-danger)]`}
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>Delete all chats in folder</span>
              </Button>
            )}
            {onDeleteFolder && scope.project && (
              <Button
                type="button"
                variant="ghost"
                size="xs"
                role="menuitem"
                onClick={() => {
                  setOpenFolderMenu(null);
                  setCustomizeKey(null);
                  onDeleteFolder(scope);
                }}
                className={`${menuItemClass} text-[var(--cv-danger)] hover:text-[var(--cv-danger)]`}
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>Delete folder</span>
              </Button>
            )}
              </>
            )}
        </PopoverContent>
      </Popover>
    );
}
