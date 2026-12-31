import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Bookmark,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Circle,
  Command,
  Filter,
  Folder,
  FolderOpen,
  FolderPlus,
  Hash,
  MessageSquare,
  MoreHorizontal,
  PanelLeft,
  PanelRight,
  Pencil,
  Pin,
  Scissors,
  Search,
  Settings,
  Trash2,
  Upload,
} from 'lucide-react';
import type { Project, SourceRegistration } from '../../types';
import type {
  Chat,
  RailSide,
  SavedList,
  ScreenId,
  SidebarGroupMode,
  SidebarTabId,
  SmartList,
  SourcePlatform,
} from '../../types/vault';
import {
  chatMatchesFilters,
  CODING_PROVIDERS,
  SOURCE_LABELS,
  sourceDisplayLabel,
} from '../../utils/format';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { SourceIcon } from '../ui/source-icon';
import {
  FOLDER_COLORS,
  FOLDER_ICON_DEFS,
  FolderIcon,
  folderBasename,
  loadFolderPrefs,
  saveFolderPrefs,
  type FolderPref,
} from './folder-icons';
import { ChatActionMenu } from './ChatActionMenu';
import { Popover, PopoverContent, PopoverTrigger } from '../ui/popover';
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarSeparator,
  useSidebar,
} from '../ui/sidebar';
import { TooltipHint } from '../ui/tooltip';

export interface FolderCleanupScope {
  source?: SourcePlatform;
  project?: string;
  projectId?: string;
  tag?: string;
  label: string;
}

export type RibbonItemId = 'sources' | 'tags' | 'lists' | 'search' | 'import';

/**
 * Single source of truth for the active ribbon item. The full-screen modes
 * (import, lists page, search page) take precedence over the sidebar view
 * tab, so exactly one item is ever active.
 */
export function resolveActiveRibbonId(
  activeScreen: ScreenId,
  selectedChatId: string | null,
  sidebarTab: SidebarTabId
): RibbonItemId {
  if (activeScreen === 'import') return 'import';
  if (activeScreen === 'lists') return 'lists';
  if (activeScreen === 'chats' && !selectedChatId) return 'search';
  return sidebarTab;
}

interface SidebarProjectNode {
  name: string;
  path?: string;
  projectId?: string;
  parentId: string | null;
  chats: Chat[];
  children: SidebarProjectNode[];
}

interface SidebarProviderNode {
  source: SourcePlatform;
  label: string;
  isCoding: boolean;
  total: number;
  projects: SidebarProjectNode[];
}

function SectionActionsMenu({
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
    'h-auto w-full justify-start gap-2 whitespace-normal rounded-lg px-2.5 py-1.5 text-left text-xs font-normal leading-snug text-foreground hover:bg-sidebar-accent';
  return (
    <div className="flex shrink-0 items-center gap-0.5">
      <TooltipHint content="Collapse all">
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
        className="h-5 w-5 rounded p-0 text-muted-foreground/70 hover:bg-muted hover:text-foreground"
      >
        <ChevronsDownUp className="h-3.5 w-3.5" />
      </Button>
      </TooltipHint>
      <Popover open={open} onOpenChange={setOpen}>
        <TooltipHint content="Section actions">
        <PopoverTrigger
          render={
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label={`Section actions for ${label}`}
              data-testid="sidebar-section-actions"
              className={`h-5 w-5 rounded p-0 text-muted-foreground/70 hover:bg-muted hover:text-foreground ${
                open ? 'bg-muted opacity-100' : ''
              }`}
            />
          }
        >
          <MoreHorizontal className="h-3.5 w-3.5" />
        </PopoverTrigger>
        </TooltipHint>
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

export function SidebarBrowser({
  chats,
  savedLists,
  smartLists,
  activeScreen,
  selectedChatId,
  sidebarTab,
  onChangeSidebarTab,
  drawerExpanded,
  onToggleDrawer,
  railSide,
  onSelectScreen,
  onOpenChat,
  onOpenAllChats,
  onOpenCommandPalette,
  sources,
  activeSourceId,
  switchingSource,
  onSwitchSource,
  onApplySmartList,
  onFilterByTag,
  onRenameProject,
  onMoveChatToProject,
  onMoveChatToTag,
  onPruneFolderByClass,
  onDeleteProviderChats,
  onDeleteFolderChats,
  onDeleteFolder,
  onCreateProject,
  projects,
  onDeleteChat,
  onRenameChat,
  onUpdateChatTags,
  onAddChatToList,
  onCreateListAndAddChat,
  onOpenChatWithDetails,
}: {
  chats: Chat[];
  savedLists: SavedList[];
  smartLists: SmartList[];
  activeScreen: ScreenId;
  selectedChatId: string | null;
  sidebarTab: SidebarTabId;
  onChangeSidebarTab: (tab: SidebarTabId) => void;
  /** Kept for compatibility */
  groupMode?: SidebarGroupMode;
  onChangeGroupMode?: (mode: SidebarGroupMode) => void;
  drawerExpanded: boolean;
  onToggleDrawer: () => void;
  railSide: RailSide;
  onSelectScreen: (screen: ScreenId) => void;
  onOpenChat: (chatId: string, messageId?: string) => void;
  onOpenAllChats: () => void;
  onOpenCommandPalette: () => void;
  sources?: SourceRegistration[];
  projects?: Project[];
  activeSourceId?: string | null;
  switchingSource?: boolean;
  onSwitchSource?: (sourceId: string) => void;
  onApplySmartList: (list: SmartList) => void;
  onFilterByTag: (tag: string) => void;
  onRenameProject: (oldName: string, newName: string, projectId?: string) => void;
  onMoveChatToProject: (
    chatId: string,
    targetProject: string,
    targetSource?: SourcePlatform,
    targetProjectId?: string,
    targetWorktree?: string
  ) => void;
  onMoveChatToTag: (chatId: string, fromTag: string, toTag: string) => void;
  onPruneFolderByClass: (
    scope: FolderCleanupScope,
    targetClass:
      | 'thinking'
      | 'all_tools'
      | 'subagent_detail'
      | 'subagent_clear'
  ) => void;
  onDeleteProviderChats?: (scope: FolderCleanupScope) => void;
  onDeleteFolderChats?: (scope: FolderCleanupScope) => void;
  onDeleteFolder?: (scope: FolderCleanupScope) => void;
  onCreateProject?: (input: {
    name: string;
    parentId?: string | null;
    source?: SourcePlatform;
  }) => void | Promise<void>;
  onDeleteChat?: (chatId: string) => void;
  onRenameChat?: (chatId: string, nextTitle: string) => void;
  onUpdateChatTags?: (chatId: string, nextTags: string[]) => void;
  onAddChatToList?: (listId: string, chat: Chat) => void;
  onCreateListAndAddChat?: (listName: string, chat: Chat) => void;
  onOpenChatWithDetails?: (chatId: string) => void;
}) {
  const [expandedKeys, setExpandedKeys] = useState<Record<string, boolean>>({});
  const lastRevealedRef = useRef<string | null>(null);
  const [creatingProject, setCreatingProject] = useState<{
    parentId: string | null;
    parentKey: string;
    source: SourcePlatform;
  } | null>(null);
  const [newProjectName, setNewProjectName] = useState('');
  const [renamingKey, setRenamingKey] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [openFolderMenu, setOpenFolderMenu] = useState<string | null>(null);
  const [customizeKey, setCustomizeKey] = useState<string | null>(null);
  const [folderPrefs, setFolderPrefs] =
    useState<Record<string, FolderPref>>(loadFolderPrefs);
  const [dragChatId, setDragChatId] = useState<string | null>(null);
  const [dragFromTag, setDragFromTag] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [chatMenu, setChatMenu] = useState<{
    chatId: string;
    rowKey: string;
    x: number;
    y: number;
  } | null>(null);
  const [renamingChatKey, setRenamingChatKey] = useState<string | null>(null);
  const [chatRenameValue, setChatRenameValue] = useState('');
  const { isMobile, setOpenMobile } = useSidebar();
  const showExpanded = isMobile || drawerExpanded;
  const handleToggleDrawer = () => {
    if (isMobile) {
      setOpenMobile(false);
      return;
    }
    onToggleDrawer();
  };

  const updateFolderPref = (key: string, patch: Partial<FolderPref>) => {
    setFolderPrefs((prev) => {
      const current = prev[key] ?? {};
      const next: FolderPref = { ...current, ...patch };
      if (!next.icon) delete next.icon;
      if (!next.color) delete next.color;
      const updated = { ...prev };
      if (next.icon || next.color) {
        updated[key] = next;
      } else {
        delete updated[key];
      }
      saveFolderPrefs(updated);
      return updated;
    });
  };

  const resetFolderPref = (key: string) => {
    setFolderPrefs((prev) => {
      if (!(key in prev)) return prev;
      const updated = { ...prev };
      delete updated[key];
      saveFolderPrefs(updated);
      return updated;
    });
  };

  const nonTrashedChats = useMemo(
    () => chats.filter((c) => !c.trashed),
    [chats]
  );

  const visibleChats = useMemo(
    () => nonTrashedChats.filter((c) => !c.hidden),
    [nonTrashedChats]
  );

  const availableFolders = useMemo(() => {
    const names = new Set<string>();
    for (const chat of nonTrashedChats) {
      if (chat.project_name) names.add(chat.project_name);
    }
    for (const project of projects ?? []) {
      if (project.name) names.add(project.name);
    }
    return Array.from(names).sort((a, b) => a.localeCompare(b));
  }, [nonTrashedChats, projects]);

  const pinnedSmartWithCounts = useMemo(
    () =>
      smartLists
        .filter((list) => list.pinned)
        .map((list) => ({
          list,
          count: nonTrashedChats.filter(
            (c) =>
              chatMatchesFilters(
                c,
                list.tokens,
                list.freeText,
                false,
                list.tagMatchMode,
                'all',
                'all',
                nonTrashedChats
              ).matched
          ).length,
        })),
    [smartLists, nonTrashedChats]
  );

  const providerTree = useMemo<SidebarProviderNode[]>(() => {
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
  }, [visibleChats, projects]);

  const tagTree = useMemo(() => {
    const map = new Map<string, Chat[]>();
    for (const c of visibleChats) {
      const tags = c.import_tags.length > 0 ? c.import_tags : ['untagged'];
      for (const tag of tags) {
        const list = map.get(tag) ?? [];
        list.push(c);
        map.set(tag, list);
      }
    }
    return Array.from(map.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([tag, list]) => ({ tag, chats: list }));
  }, [visibleChats]);

  const toggleCollapse = (key: string) => {
    setExpandedKeys((prev) => {
      const next = { ...prev };
      if (next[key]) {
        delete next[key];
      } else {
        next[key] = true;
      }
      return next;
    });
  };

  const collapseAll = () => {
    setExpandedKeys({});
  };

  const expandAll = () => {
    const next: Record<string, boolean> = {};
    const addProjectKeys = (
      source: SourcePlatform,
      list: SidebarProjectNode[]
    ) => {
      for (const proj of list) {
        next[`proj:${source}:${proj.name}`] = true;
        addProjectKeys(source, proj.children);
      }
    };
    for (const prov of providerTree) {
      next[`prov:${prov.source}`] = true;
      addProjectKeys(prov.source, prov.projects);
    }
    for (const group of tagTree) {
      next[`tag:${group.tag}`] = true;
    }
    for (const list of savedLists) {
      next[`list:${list.list_id}`] = true;
    }
    setExpandedKeys(next);
  };

  const selectedChat = useMemo(
    () =>
      selectedChatId
        ? chats.find((c) => c.chat_id === selectedChatId) ?? null
        : null,
    [chats, selectedChatId]
  );

  const revealKeys = useMemo(() => {
    if (!selectedChat) return [] as string[];
    if (sidebarTab === 'sources') {
      const keys = [
        `prov:${selectedChat.source}`,
        `proj:${selectedChat.source}:${selectedChat.project_name}`,
      ];
      const projectList = projects ?? [];
      const byId = new Map(projectList.map((project) => [project.id, project]));
      const direct = projectList.find(
        (project) => project.name === selectedChat.project_name
      );
      let cursor = direct?.parentId ?? null;
      const seen = new Set<string>();
      while (cursor && !seen.has(cursor)) {
        seen.add(cursor);
        const parent = byId.get(cursor);
        if (!parent) break;
        keys.push(`proj:${selectedChat.source}:${parent.name}`);
        cursor = parent.parentId ?? null;
      }
      return keys;
    }
    if (sidebarTab === 'tags') {
      const tags =
        selectedChat.import_tags.length > 0
          ? selectedChat.import_tags
          : ['untagged'];
      return tags.map((tag) => `tag:${tag}`);
    }
    if (sidebarTab === 'lists') {
      return savedLists
        .filter((list) =>
          list.items.some((item) => item.chat_id === selectedChat.chat_id)
        )
        .map((list) => `list:${list.list_id}`);
    }
    return [] as string[];
  }, [selectedChat, sidebarTab, savedLists, projects]);

  const startCreateProject = (
    source: SourcePlatform,
    parentId: string | null,
    parentKey: string
  ) => {
    if (!onCreateProject) return;
    setOpenFolderMenu(null);
    setCustomizeKey(null);
    setCreatingProject({ parentId, parentKey, source });
    setNewProjectName('');
    setExpandedKeys((prev) => ({
      ...prev,
      [`prov:${source}`]: true,
      [parentKey]: true,
    }));
  };

  const cancelCreateProject = () => {
    setCreatingProject(null);
    setNewProjectName('');
  };

  const commitCreateProject = () => {
    const pending = creatingProject;
    const name = newProjectName.trim();
    if (!pending || !name) {
      cancelCreateProject();
      return;
    }
    void onCreateProject?.({
      name,
      parentId: pending.parentId,
      source: pending.source,
    });
    cancelCreateProject();
  };

  const renderCreateProjectInput = () => (
    <div className="px-1 py-0.5">
      <Input
        type="text"
        autoFocus
        value={newProjectName}
        onChange={(e) => setNewProjectName(e.target.value)}
        onBlur={() => {
          if (newProjectName.trim()) {
            commitCreateProject();
          } else {
            cancelCreateProject();
          }
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commitCreateProject();
          if (e.key === 'Escape') cancelCreateProject();
        }}
        placeholder="Project name"
        aria-label="New project name"
        data-testid="sidebar-new-project-input"
        className="h-7 w-full bg-background px-2 py-1 text-xs"
      />
    </div>
  );

  // VS Code-style reveal: opening a chat expands its source/project (or tag/list)
  // ancestors and scrolls the active row into view. Everything starts collapsed.
  useEffect(() => {
    if (activeScreen !== 'chats' || revealKeys.length === 0) return;
    setExpandedKeys((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const key of revealKeys) {
        if (!next[key]) {
          next[key] = true;
          changed = true;
        }
      }
      return changed ? next : prev;
    });
    lastRevealedRef.current = null;
  }, [activeScreen, revealKeys, selectedChatId, sidebarTab]);

  useEffect(() => {
    if (activeScreen !== 'chats' || !selectedChatId || !showExpanded) return;
    const revealToken = `${sidebarTab}:${selectedChatId}`;
    if (lastRevealedRef.current === revealToken) return;
    const row = document.querySelector(
      '[data-testid="sidebar-browser"] [data-testid="sidebar-chat-row"][data-active="true"]'
    );
    if (!row) return;
    lastRevealedRef.current = revealToken;
    row.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [activeScreen, expandedKeys, selectedChatId, showExpanded, sidebarTab]);

  const commitRename = (oldName: string, projectId?: string) => {
    const next = renameValue.trim();
    if (next && next !== oldName) {
      onRenameProject(oldName, next, projectId);
    }
    setRenamingKey(null);
  };

  const hasChatActions = Boolean(
    onDeleteChat ||
      onRenameChat ||
      onUpdateChatTags ||
      onAddChatToList ||
      onCreateListAndAddChat ||
      onOpenChatWithDetails
  );

  const commitChatRename = (chat: Chat) => {
    const next = chatRenameValue.trim();
    if (next && next !== chat.title) {
      onRenameChat?.(chat.chat_id, next);
    }
    setRenamingChatKey(null);
  };

  const renderCountSlot = (
    count: number,
    menuOpen: boolean,
    menu: ReactNode
  ) => (
    <div className="grid shrink-0 items-center justify-items-end">
      <span
        className={`col-start-1 row-start-1 font-mono text-[10px] tabular-nums text-muted-foreground/70 ${
          menuOpen ? 'invisible' : 'group-hover/folder:invisible'
        }`}
      >
        {count}
      </span>
      <div className="col-start-1 row-start-1 flex items-center justify-end">
        {menu}
      </div>
    </div>
  );

  const renderChatRow = (
    chat: Chat,
    rowKey: string,
    dragTag: string | null
  ) => {
    const active =
      activeScreen === 'chats' && selectedChatId === chat.chat_id;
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
            ? 'bg-accent text-accent-foreground font-medium'
            : 'text-foreground hover:bg-sidebar-accent'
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
            className="my-0.5 h-7 w-full bg-background px-2 py-1 text-[13px]"
          />
        ) : (
          <>
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={() => onOpenChat(chat.chat_id)}
              className="h-auto min-w-0 flex-1 justify-start gap-1.5 px-2 py-1.5 text-left text-[13px] font-normal text-inherit hover:bg-transparent hover:text-inherit"
            >
              <SourceIcon
                source={chat.source}
                className="h-3 w-3 shrink-0 opacity-75"
              />
              <span className="truncate">{chat.title}</span>
            </Button>
            {hasChatActions && (
              <TooltipHint content="Chat actions">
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
                className={`rounded p-1 text-current hover:bg-muted/60 ${
                  menuOpen
                    ? 'opacity-100'
                    : 'opacity-60 group-hover/chat:opacity-100'
                }`}
              >
                <MoreHorizontal className="h-3.5 w-3.5" />
              </Button>
              </TooltipHint>
            )}
          </>
        )}
      </div>
    );
  };

  const renderFolderMenu = (
    menuKey: string,
    scope: FolderCleanupScope,
    options: {
      onRename?: () => void;
      folderKey?: string;
      folderPath?: string;
      onCreateSubproject?: () => void;
    } = {}
  ) => {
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
      'h-auto w-full justify-start gap-2 whitespace-normal break-words rounded-lg px-2.5 py-1.5 text-left text-xs font-normal leading-snug text-foreground hover:bg-sidebar-accent';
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
        <TooltipHint content="Folder actions">
        <PopoverTrigger
          render={
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              onClick={(e) => e.stopPropagation()}
              aria-label={`Folder actions for ${scope.label}`}
              className={`h-5 w-5 rounded p-0 text-muted-foreground/70 hover:bg-muted hover:text-foreground ${
                isOpen
                  ? 'bg-muted opacity-100'
                  : 'opacity-0 group-hover/folder:opacity-100'
              }`}
            />
          }
        >
          <MoreHorizontal className="h-3.5 w-3.5" />
        </PopoverTrigger>
        </TooltipHint>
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
                    <TooltipHint content={folderPath ?? scope.label}>
                    <div
                      className="break-all text-[10px] leading-snug text-muted-foreground"
                    >
                      {folderPath ?? scope.label}
                    </div>
                    </TooltipHint>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    onClick={() => setCustomizeKey(null)}
                    className="h-auto shrink-0 rounded px-1.5 py-0.5 text-[10px] font-normal text-muted-foreground hover:bg-sidebar-accent hover:text-foreground"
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
                        <TooltipHint key={iconDef.id} content={iconDef.label}>
                        <button
                          key={iconDef.id}
                          type="button"
                          aria-label={iconDef.label}
                          aria-pressed={selected}
                          onClick={() => updateFolderPref(folderKey, { icon: iconDef.id })}
                          className={`flex h-8 w-8 items-center justify-center rounded-md border transition-colors ${
                            selected
                              ? 'border-primary bg-accent text-accent-foreground'
                              : 'border-border text-muted-foreground hover:bg-sidebar-accent hover:text-foreground'
                          }`}
                        >
                          <FolderIcon name={iconDef.id} className="h-4 w-4" />
                        </button>
                        </TooltipHint>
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
                        <TooltipHint key={color.id} content={color.label}>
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
                        </TooltipHint>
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
                      className="h-auto rounded px-2 py-1 text-[10px] font-normal text-muted-foreground hover:bg-sidebar-accent hover:text-foreground"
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
                    <TooltipHint content={scope.project ? scope.label : undefined}>
                    <span
                      className="truncate"
                    >
                      {headingLabel}
                    </span>
                    </TooltipHint>
                  </div>
                  {detailPath && (
                    <TooltipHint content={detailPath}>
                    <div
                      className="mt-0.5 break-all text-[10px] leading-snug text-muted-foreground"
                    >
                      {detailPath}
                    </div>
                    </TooltipHint>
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
  };

  const countProjectChats = (node: SidebarProjectNode): number =>
    node.chats.length +
    node.children.reduce((sum, child) => sum + countProjectChats(child), 0);

  const renderProjectNode = (
    prov: SidebarProviderNode,
    proj: SidebarProjectNode
  ) => {
    const projKey = `proj:${prov.source}:${proj.name}`;
    const projOpen = Boolean(expandedKeys[projKey]);
    const isDropping = dropTarget === projKey;
    const folderKey = proj.projectId
      ? `project:${proj.projectId}`
      : `folder:${prov.source}:${proj.path ?? proj.name}`;
    const folderPref = folderPrefs[folderKey];
    const displayName = folderBasename(proj.name) || proj.name;
    const iconStyle = folderPref?.color
      ? { color: folderPref.color }
      : undefined;

    return (
      <div
        key={projKey}
        data-project-key={projKey}
        onDragOver={(e) => {
          if (dragChatId) {
            e.preventDefault();
            e.stopPropagation();
            setDropTarget(projKey);
          }
        }}
        onDragLeave={(e) => {
          e.stopPropagation();
          if (dropTarget === projKey) setDropTarget(null);
        }}
        onDrop={(e) => {
          e.preventDefault();
          e.stopPropagation();
          if (dragChatId) {
            onMoveChatToProject(
              dragChatId,
              proj.name,
              prov.source,
              proj.projectId,
              proj.path
            );
          }
          setDragChatId(null);
          setDropTarget(null);
        }}
        className={`rounded-md ${isDropping ? 'bg-accent/70' : ''}`}
      >
        {renamingKey === projKey ? (
          <Input
            type="text"
            autoFocus
            value={renameValue}
            onChange={(e) => setRenameValue(e.target.value)}
            onBlur={() => commitRename(proj.name, proj.projectId)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                commitRename(proj.name, proj.projectId);
              }
              if (e.key === 'Escape') setRenamingKey(null);
            }}
            aria-label="Rename workspace folder"
            className="my-0.5 h-8 w-full bg-background px-2 py-1 text-xs"
          />
        ) : (
          <div className="group/folder flex items-center justify-between gap-1 rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-sidebar-accent hover:text-foreground">
            <TooltipHint content={proj.path ? `Original path: ${proj.path}` : proj.name}>
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={() => toggleCollapse(projKey)}
              className="h-auto min-w-0 flex-1 justify-start gap-1.5 px-0 text-left text-xs font-medium hover:bg-transparent"
            >
              {folderPref?.icon ? (
                <FolderIcon
                  name={folderPref.icon}
                  className="h-3.5 w-3.5 shrink-0"
                  style={
                    iconStyle ?? {
                      color: projOpen ? 'var(--primary)' : undefined,
                    }
                  }
                />
              ) : projOpen ? (
                <FolderOpen
                  className="h-3.5 w-3.5 shrink-0 text-primary"
                  style={iconStyle}
                />
              ) : (
                <Folder
                  className="h-3.5 w-3.5 shrink-0 text-muted-foreground/70"
                  style={iconStyle}
                />
              )}
              <span className="truncate font-medium">{displayName}</span>
            </Button>
            </TooltipHint>
            {renderCountSlot(
              countProjectChats(proj),
              openFolderMenu === projKey,
              renderFolderMenu(
                projKey,
                {
                  source: prov.source,
                  project: proj.name,
                  projectId: proj.projectId,
                  label: proj.name,
                },
                {
                  onRename: () => {
                    setRenamingKey(projKey);
                    setRenameValue(proj.name);
                  },
                  folderKey,
                  folderPath: proj.path ?? proj.name,
                  onCreateSubproject:
                    onCreateProject && proj.projectId
                      ? () =>
                          startCreateProject(
                            prov.source,
                            proj.projectId ?? null,
                            projKey
                          )
                      : undefined,
                }
              )
            )}
          </div>
        )}

        {projOpen && (
          <div className="ml-3 space-y-0.5 pl-1">
            {creatingProject?.parentKey === projKey &&
              renderCreateProjectInput()}
            {proj.children.map((child) => renderProjectNode(prov, child))}
            {proj.chats.map((chat) =>
              renderChatRow(chat, `src:${chat.chat_id}`, null)
            )}
          </div>
        )}
      </div>
    );
  };

  // The local App Library backs the active data view, so it should not appear
  // as a selectable source row in the sidebar.
  const hasLibrarySource = (sources ?? []).some(
    (source) =>
      source.kind === 'library' || String(source.vendor ?? '').toLowerCase() === 'library',
  );
  const sourceOptions = hasLibrarySource ? [] : sources ?? [];

  const collapseLabel = isMobile ? 'Close sidebar' : 'Collapse sidebar';

  const chatMenuChat = chatMenu
    ? chats.find((chat) => chat.chat_id === chatMenu.chatId) ?? null
    : null;

  const activeRibbonId = resolveActiveRibbonId(
    activeScreen,
    selectedChatId,
    sidebarTab
  );

  const ribbonItems: {
    id: string;
    label: string;
    title: string;
    icon: typeof Folder;
    onClick: () => void;
    testId: string;
  }[] = [
    {
      id: 'sources',
      label: 'Sources',
      title: 'Sources & projects',
      icon: Folder,
      onClick: () => onChangeSidebarTab('sources'),
      testId: 'ribbon-sources',
    },
    {
      id: 'tags',
      label: 'Tags',
      title: 'Tags: browse by #tag',
      icon: Hash,
      onClick: () => onChangeSidebarTab('tags'),
      testId: 'ribbon-tags',
    },
    {
      id: 'lists',
      label: 'Lists',
      title: 'Lists and pinned searches',
      icon: Bookmark,
      onClick: () => {
        onChangeSidebarTab('lists');
        onSelectScreen('lists');
      },
      testId: 'ribbon-lists',
    },
    {
      id: 'search',
      label: 'Search',
      title: 'Search all chats (⌘⇧F)',
      icon: Search,
      onClick: onOpenAllChats,
      testId: 'ribbon-search',
    },
    {
      id: 'import',
      label: 'Import',
      title: 'Import chats from provider or file',
      icon: Upload,
      onClick: () => onSelectScreen('import'),
      testId: 'ribbon-import',
    },
  ];

  return (
    <Sidebar
      side={railSide}
      collapsible="icon"
      aria-label="Primary navigation"
      data-testid={showExpanded ? 'sidebar-browser' : 'sidebar-rail'}
      className="border-sidebar-border"
    >
      {!showExpanded ? (
        <>
          <SidebarHeader className="items-center gap-1.5 p-2">
            <SidebarMenu className="items-center gap-1">
              <SidebarMenuItem>
                <SidebarMenuButton
                  type="button"
                  size="lg"
                  onClick={handleToggleDrawer}
                  aria-label="Expand sidebar"
                  tooltip="Expand sidebar"
                  className="justify-center px-0 text-sidebar-foreground"
                >
                  {railSide === 'left' ? <PanelLeft /> : <PanelRight />}
                </SidebarMenuButton>
              </SidebarMenuItem>
            </SidebarMenu>
          </SidebarHeader>
          <SidebarSeparator />
          <SidebarContent className="items-center px-2 py-2">
            <SidebarMenu className="items-center gap-1">
              {ribbonItems.map((item) => {
                const Icon = item.icon;
                return (
                  <SidebarMenuItem key={item.id}>
                    <SidebarMenuButton
                      type="button"
                      size="lg"
                      isActive={item.id === activeRibbonId}
                      onClick={item.onClick}
                      aria-label={item.label}
                      tooltip={item.title}
                      className="justify-center px-0 data-[active=true]:bg-accent data-[active=true]:text-accent-foreground"
                    >
                      <Icon />
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                );
              })}
            </SidebarMenu>
          </SidebarContent>
          <SidebarFooter className="items-center gap-1 border-t border-sidebar-border p-2">
            <SidebarMenu className="items-center gap-1">
              <SidebarMenuItem>
                <SidebarMenuButton
                  type="button"
                  size="lg"
                  onClick={onOpenCommandPalette}
                  aria-label="Command palette"
                  tooltip="Command palette (⌘K)"
                  className="justify-center px-0"
                >
                  <Command />
                </SidebarMenuButton>
              </SidebarMenuItem>
              <SidebarMenuItem>
                <SidebarMenuButton
                  type="button"
                  size="lg"
                  isActive={activeScreen === 'settings'}
                  onClick={() => onSelectScreen('settings')}
                  aria-label="Settings"
                  tooltip="Settings"
                  className="justify-center px-0 data-[active=true]:bg-accent data-[active=true]:text-accent-foreground"
                >
                  <Settings />
                </SidebarMenuButton>
              </SidebarMenuItem>
            </SidebarMenu>
          </SidebarFooter>
        </>
      ) : (
        <>
          {/* Top Bar: Clean wordmark + collapse */}
          <SidebarHeader className="flex h-12 shrink-0 flex-row items-center justify-between gap-2 px-3.5 py-0">
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={onOpenAllChats}
              className="h-auto px-0 font-display text-base font-bold tracking-tight text-sidebar-foreground hover:bg-transparent hover:text-sidebar-primary"
            >
              ChatVault
            </Button>
            <TooltipHint content={collapseLabel}>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={handleToggleDrawer}
              aria-label={collapseLabel}
              className="text-muted-foreground hover:text-foreground"
            >
              {railSide === 'left' ? (
                <PanelLeft className="h-3.5 w-3.5" />
              ) : (
                <PanelRight className="h-3.5 w-3.5" />
              )}
            </Button>
            </TooltipHint>
          </SidebarHeader>

      {/* VS Code-style Ribbon Tab Bar */}
      <SidebarGroup className="shrink-0 border-y border-sidebar-border bg-sidebar-accent/40 p-0">
        <nav
          aria-label="Sidebar views"
          data-testid="sidebar-ribbon"
          className="grid w-full shrink-0 grid-cols-5"
        >
        {ribbonItems.map((item, index) => {
          const Icon = item.icon;
          const isSelected = item.id === activeRibbonId;

          return (
            <TooltipHint
              key={item.id}
              content={item.title}
              side="bottom"
            >
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={item.onClick}
                data-testid={item.testId}
                data-active={isSelected ? 'true' : 'false'}
                aria-label={item.label}
                className={`relative h-11 w-full flex-col gap-0.5 rounded-none px-1 py-0 ${
                  isSelected
                    ? 'bg-sidebar text-sidebar-primary'
                    : 'text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground'
                }`}
              >
                <Icon className="size-5" />
                {index < ribbonItems.length - 1 && (
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute right-0 top-1/2 h-4 w-px -translate-y-1/2 bg-sidebar-border"
                  />
                )}
                {isSelected && (
                  <span
                    aria-hidden="true"
                    className="absolute inset-x-0 bottom-0 h-0.5 bg-sidebar-primary"
                  />
                )}
              </Button>
            </TooltipHint>
          );
        })}
        </nav>
      </SidebarGroup>

      {/* Scrollable Body for Active Ribbon View (Sources | Tags | Lists) */}
      <SidebarContent className="gap-3 overflow-y-auto px-2 py-3">
        {sidebarTab === 'sources' && (
          <SidebarGroup className="p-0">
            <SidebarGroupLabel className="h-auto justify-between px-2.5 pb-1.5 text-[11px] font-medium text-sidebar-foreground/60">
              <span className="flex min-w-0 items-center gap-1.5">
                <span className="truncate">Sources &amp; Projects</span>
                <span className="font-mono text-[10px] tabular-nums">
                  {visibleChats.length}
                </span>
              </span>
              <SectionActionsMenu
                label="Sources & Projects"
                onCollapseAll={collapseAll}
                onExpandAll={expandAll}
              />
            </SidebarGroupLabel>

            {sourceOptions.length > 0 && onSwitchSource && (
              <div className="space-y-0.5 px-1 pb-2" data-testid="source-switcher">
                {sourceOptions.map((source) => {
                  const label = sourceDisplayLabel(
                    source.vendor ?? source.kind ?? source.id,
                    source.label
                  );
                  const active = source.id === activeSourceId;
                  const kindLabel =
                    source.kind === 'library'
                      ? 'library'
                      : source.kind === 'archive'
                        ? 'archive'
                        : source.vendor ?? '';
                  return (
                    <TooltipHint key={source.id} content={source.path ?? label}>
                    <Button
                      key={source.id}
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={switchingSource || (source.available === false && !active)}
                      onClick={() => onSwitchSource(source.id)}
                      className={`h-auto w-full justify-between gap-2 rounded-md px-2 py-1.5 text-left text-xs font-normal ${
                        active
                          ? 'bg-accent text-accent-foreground'
                          : 'text-muted-foreground hover:bg-sidebar-accent hover:text-foreground'
                      }`}
                    >
                      <span className="flex min-w-0 items-center gap-1.5">
                        <SourceIcon
                          source={(source.vendor ?? '') as SourcePlatform}
                          className="h-3.5 w-3.5 shrink-0"
                        />
                        <span className="truncate font-medium">{label}</span>
                      </span>
                      <span className="flex shrink-0 items-center gap-1 font-mono text-[10px] text-muted-foreground/70">
                        {source.available === false ? 'offline' : active ? visibleChats.length : kindLabel}
                      </span>
                    </Button>
                    </TooltipHint>
                  );
                })}
              </div>
            )}

            <div className="space-y-1">
              {providerTree.map((prov) => {
                const provKey = `prov:${prov.source}`;
                const provOpen = Boolean(expandedKeys[provKey]);

                return (
                  <div key={prov.source}>
                    <div className="group/folder flex items-center justify-between gap-1 rounded-md px-2 py-1.5 text-xs font-medium text-muted-foreground hover:bg-sidebar-accent hover:text-foreground">
                      <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        onClick={() => toggleCollapse(provKey)}
                        className="h-auto min-w-0 flex-1 justify-start gap-1.5 px-0 text-left text-xs font-medium hover:bg-transparent"
                      >
                        {provOpen ? (
                          <ChevronDown className="h-3.5 w-3.5 shrink-0" />
                        ) : (
                          <ChevronRight className="h-3.5 w-3.5 shrink-0" />
                        )}
                        <SourceIcon
                          source={prov.source}
                          className="h-3.5 w-3.5 shrink-0"
                        />
                        <span className="truncate">{prov.label}</span>
                      </Button>
                      {renderCountSlot(
                        prov.total,
                        openFolderMenu === provKey,
                        renderFolderMenu(
                          provKey,
                          {
                            source: prov.source,
                            label: prov.label,
                          },
                          {
                            onCreateSubproject: onCreateProject
                              ? () =>
                                  startCreateProject(prov.source, null, provKey)
                              : undefined,
                          }
                        )
                      )}
                    </div>

                    {provOpen && (
                      <div className="ml-3 space-y-0.5 border-l border-border pl-[7px]">
                        {creatingProject?.parentKey === provKey &&
                          renderCreateProjectInput()}
                        {prov.projects.map((proj) =>
                          renderProjectNode(prov, proj)
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </SidebarGroup>
        )}

        {sidebarTab === 'tags' && (
          <SidebarGroup className="p-0">
            <SidebarGroupLabel className="h-auto justify-between px-2.5 pb-1.5 text-[11px] font-medium text-sidebar-foreground/60">
              <span className="flex min-w-0 items-center gap-1.5">
                <span className="truncate">Labels (#tags)</span>
                <span className="font-mono text-[10px] tabular-nums">
                  {tagTree.length}
                </span>
              </span>
              <SectionActionsMenu
                label="Labels"
                onCollapseAll={collapseAll}
                onExpandAll={expandAll}
              />
            </SidebarGroupLabel>

            <div className="space-y-1">
              {tagTree.map((group) => {
                const tagKey = `tag:${group.tag}`;
                const tagOpen = Boolean(expandedKeys[tagKey]);
                const isDropping = dropTarget === tagKey;

                return (
                  <div
                    key={group.tag}
                    onDragOver={(e) => {
                      if (dragChatId) {
                        e.preventDefault();
                        setDropTarget(tagKey);
                      }
                    }}
                    onDragLeave={() => {
                      if (dropTarget === tagKey) setDropTarget(null);
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      if (dragChatId && dragFromTag && dragFromTag !== group.tag) {
                        onMoveChatToTag(dragChatId, dragFromTag, group.tag);
                      }
                      setDragChatId(null);
                      setDragFromTag(null);
                      setDropTarget(null);
                    }}
                    className={`rounded-md ${
                      isDropping ? 'bg-accent/70' : ''
                    }`}
                  >
                    <div className="group/folder flex items-center justify-between gap-1 rounded-md px-2 py-1.5 text-xs font-medium text-muted-foreground hover:bg-sidebar-accent hover:text-foreground">
                      <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        onClick={() => toggleCollapse(tagKey)}
                        className="h-auto min-w-0 flex-1 justify-start gap-1.5 px-0 text-left text-xs font-medium hover:bg-transparent"
                      >
                        {tagOpen ? (
                          <ChevronDown className="h-3.5 w-3.5 shrink-0" />
                        ) : (
                          <ChevronRight className="h-3.5 w-3.5 shrink-0" />
                        )}
                        <Hash className="h-3 w-3 shrink-0 text-primary" />
                        <span className="truncate font-mono">{group.tag}</span>
                      </Button>
                      <div className="flex items-center gap-1">
                        <TooltipHint content={`Filter chats by #${group.tag}`}>
                        <Button
                          type="button"
                          variant="ghost"
                          size="xs"
                          onClick={() => onFilterByTag(group.tag)}
                          className="h-auto rounded px-1 py-0 text-[10px] font-normal text-primary opacity-0 hover:bg-transparent hover:underline group-hover/folder:opacity-100"
                        >
                          Filter
                        </Button>
                        </TooltipHint>
                        {renderCountSlot(
                          group.chats.length,
                          openFolderMenu === tagKey,
                          renderFolderMenu(tagKey, {
                            tag: group.tag,
                            label: group.tag,
                          })
                        )}
                      </div>
                    </div>

                    {tagOpen && (
                      <div className="ml-4 space-y-0.5 border-l border-border pl-2">
                        {group.chats.map((chat) =>
                          renderChatRow(
                            chat,
                            `tag:${group.tag}:${chat.chat_id}`,
                            group.tag
                          )
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </SidebarGroup>
        )}

        {sidebarTab === 'lists' && (
          <div className="space-y-4">
            {pinnedSmartWithCounts.length > 0 && (
              <SidebarGroup className="p-0">
                <SidebarGroupLabel className="h-auto px-2.5 pb-1.5 text-[11px] font-medium text-sidebar-foreground/60">
                  Pinned saved searches
                </SidebarGroupLabel>
                <div className="space-y-0.5">
                  {pinnedSmartWithCounts.map(({ list, count }) => (
                    <Button
                      key={list.smart_id}
                      type="button"
                      variant="ghost"
                      size="xs"
                      onClick={() => onApplySmartList(list)}
                      data-testid={`pinned-smart-${list.smart_id}`}
                      className="h-auto w-full justify-between gap-2 rounded-md px-2 py-1.5 text-left text-xs font-medium text-foreground hover:bg-sidebar-accent"
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <Filter className="h-3.5 w-3.5 shrink-0 text-primary" />
                        <span className="truncate">{list.name}</span>
                      </span>
                      <span className="font-mono text-[10px] tabular-nums text-muted-foreground/70">
                        {count}
                      </span>
                    </Button>
                  ))}
                </div>
              </SidebarGroup>
            )}

            <SidebarGroup className="p-0">
              <SidebarGroupLabel className="h-auto justify-between px-2.5 pb-1.5 text-[11px] font-medium text-sidebar-foreground/60">
                <span>Manual Lists (collections)</span>
                <SectionActionsMenu
                  label="Manual Lists"
                  onCollapseAll={collapseAll}
                  onExpandAll={expandAll}
                />
              </SidebarGroupLabel>
              <div className="space-y-0.5">
                {savedLists.map((list) => {
                  const listKey = `list:${list.list_id}`;
                  const listOpen = Boolean(expandedKeys[listKey]);
                  return (
                    <div key={list.list_id}>
                      <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        onClick={() => toggleCollapse(listKey)}
                        className="h-auto w-full justify-between gap-2 rounded-md px-2 py-1.5 text-xs font-medium text-muted-foreground hover:bg-sidebar-accent hover:text-foreground"
                      >
                        <span className="flex min-w-0 items-center gap-1.5">
                          {listOpen ? (
                            <ChevronDown className="h-3.5 w-3.5 shrink-0" />
                          ) : (
                            <ChevronRight className="h-3.5 w-3.5 shrink-0" />
                          )}
                          {list.pinned ? (
                            <Pin className="h-3 w-3 shrink-0 text-primary" />
                          ) : (
                            <Bookmark className="h-3 w-3 shrink-0" />
                          )}
                          <span className="truncate">{list.name}</span>
                        </span>
                        <span className="font-mono text-[10px] tabular-nums text-muted-foreground/70">
                          {list.items.length}
                        </span>
                      </Button>

                      {listOpen && (
                        <div className="ml-4 space-y-0.5 border-l border-border pl-2">
                          {list.items.length === 0 ? (
                            <div className="px-2 py-1 text-[11px] text-muted-foreground/70">
                              Empty list
                            </div>
                          ) : (
                            list.items.map((item) => (
                              <Button
                                key={item.id}
                                type="button"
                                variant="ghost"
                                size="xs"
                                onClick={() =>
                                  onOpenChat(item.chat_id, item.message_id)
                                }
                                className="h-auto w-full justify-start gap-2 rounded-md px-2 py-1 text-left text-xs font-normal text-foreground hover:bg-sidebar-accent"
                              >
                                {item.kind === 'message' ? (
                                  <MessageSquare className="h-3 w-3 shrink-0 text-primary" />
                                ) : (
                                  <Circle className="h-2 w-2 shrink-0 text-muted-foreground/70" />
                                )}
                                <span className="truncate">{item.label}</span>
                              </Button>
                            ))
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </SidebarGroup>
          </div>
        )}
      </SidebarContent>

      {/* Bottom Docked Area: Settings + Command Palette trigger (⌘K) */}
      <SidebarFooter className="flex-row items-center gap-1 border-t border-sidebar-border p-2">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => onSelectScreen('settings')}
          data-testid="nav-settings"
          className={`h-auto flex-1 justify-start gap-2.5 rounded-lg px-2.5 py-2 text-xs font-medium ${
            activeScreen === 'settings'
              ? 'bg-accent text-accent-foreground'
              : 'text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground'
          }`}
        >
          <Settings className="h-4 w-4" />
          <span>Settings</span>
        </Button>
        <TooltipHint content="Command palette (⌘K)">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={onOpenCommandPalette}
          data-testid="nav-command-palette"
          aria-label="Open command palette"
          className="h-8 gap-1 px-2 font-mono text-[10px] text-sidebar-foreground/60"
        >
          <Command className="h-3 w-3" />
          <span>K</span>
        </Button>
        </TooltipHint>
      </SidebarFooter>
        </>
      )}

      {chatMenu && chatMenuChat && (
        <ChatActionMenu
          key={chatMenu.rowKey}
          chat={chatMenuChat}
          x={chatMenu.x}
          y={chatMenu.y}
          lists={savedLists}
          onClose={() => setChatMenu(null)}
          onRename={() => {
            setChatMenu(null);
            setRenamingChatKey(chatMenu.rowKey);
            setChatRenameValue(chatMenuChat.title);
          }}
          onOpenDetails={() => onOpenChatWithDetails?.(chatMenuChat.chat_id)}
          folders={availableFolders}
          onMoveToFolder={(folder) => {
            const project = (projects ?? []).find((p) => p.name === folder);
            onMoveChatToProject(
              chatMenuChat.chat_id,
              folder,
              undefined,
              project?.id,
              project?.worktree
            );
          }}
          onAddToList={(listId) => onAddChatToList?.(listId, chatMenuChat)}
          onCreateListAndAdd={(name) =>
            onCreateListAndAddChat?.(name, chatMenuChat)
          }
          onUpdateTags={(tags) =>
            onUpdateChatTags?.(chatMenuChat.chat_id, tags)
          }
          onDelete={
            onDeleteChat
              ? () => onDeleteChat(chatMenuChat.chat_id)
              : undefined
          }
        />
      )}
    </Sidebar>
  );
}
