/**
 * SidebarBrowser.tsx
 *
 * What is in this file:
 * - `SidebarBrowser`: the stateful primary navigation sidebar (expanded
 *   sidebar and collapsed icon rail). It owns expansion/collapse state for
 *   providers/projects/tags/lists, folder icon/color preferences, project
 *   creation and inline rename state, chat drag/drop state, and the chat
 *   context menu state.
 * - Derives visible/non-trashed chats, folder-name suggestions, pinned smart
 *   list counts, the provider/project tree (via buildSidebarProviderTree),
 *   the tag tree, selected-chat reveal keys and scroll-into-view behavior,
 *   and the source switcher options.
 * - Renders the ribbon tabs, Sources/Tags/Lists sidebar sections, project
 *   node tree, chat rows, ribbon footer and ChatActionMenu, delegating the
 *   reusable pieces to SidebarBrowserParts.tsx.
 * - Also exports `FolderCleanupScope` (re-exported from the parts module),
 *   `RibbonItemId` and `resolveActiveRibbonId` for consumers.
 */

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  BarChart3,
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
  SlidersHorizontal,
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
import type { ArchiveMark } from '../../types/library';
import { isChatHiddenByArchive } from '../../utils/archive';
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
  saveFolderPrefs,
  useFolderPrefs,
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
import {
  FolderActionsMenu,
  SidebarChatRow,
  SectionActionsMenu,
  buildSidebarProviderTree,
  type ChatMenuState,
  type FolderCleanupScope,
  type SidebarProjectNode,
  type SidebarProviderNode,
} from './SidebarBrowserParts';

export type { FolderCleanupScope } from './SidebarBrowserParts';


export type RibbonItemId = 'sources' | 'search' | 'control' | 'analytics' | 'import';

type ExplorerMode = 'providers' | 'lists';

const EXPLORER_MODE_STORAGE_KEY = 'cv.sidebar.explorerMode';
const EMPTY_ARCHIVE_MARKS: ArchiveMark[] = [];

function readExplorerMode(): ExplorerMode {
  try {
    return window.localStorage.getItem(EXPLORER_MODE_STORAGE_KEY) === 'lists'
      ? 'lists'
      : 'providers';
  } catch {
    return 'providers';
  }
}

/**
 * Single source of truth for the active ribbon item. The full-screen modes
 * (import, lists page, search page) take precedence over the sidebar view
 * tab, so exactly one item is ever active.
 */
export function resolveActiveRibbonId(
  activeScreen: ScreenId,
  selectedChatId: string | null,
  _sidebarTab: SidebarTabId
): RibbonItemId {
  if (activeScreen === 'import') return 'import';
  if (activeScreen === 'control') return 'control';
  if (activeScreen === 'analytics') return 'analytics';
  if (activeScreen === 'chats' && !selectedChatId) return 'search';
  return 'sources';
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
  archiveMarks,
  onToggleHidden,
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
  archiveMarks?: ArchiveMark[];
  onToggleHidden?: (chatId: string) => void;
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
  const folderPrefs = useFolderPrefs();
  const [dragChatId, setDragChatId] = useState<string | null>(null);
  const [dragFromTag, setDragFromTag] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [chatMenu, setChatMenu] = useState<ChatMenuState | null>(null);
  const [renamingChatKey, setRenamingChatKey] = useState<string | null>(null);
  const [chatRenameValue, setChatRenameValue] = useState('');
  const [explorerMode, setExplorerModeState] = useState<ExplorerMode>(readExplorerMode);
  const setExplorerMode = (mode: ExplorerMode) => {
    setExplorerModeState(mode);
    try {
      window.localStorage.setItem(EXPLORER_MODE_STORAGE_KEY, mode);
    } catch {
      /* ignore storage failures */
    }
  };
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
    const current = folderPrefs[key] ?? {};
    const next: FolderPref = { ...current, ...patch };
    if (!next.icon) delete next.icon;
    if (!next.color) delete next.color;
    const updated = { ...folderPrefs };
    if (next.icon || next.color) {
      updated[key] = next;
    } else {
      delete updated[key];
    }
    saveFolderPrefs(updated);
  };

  const resetFolderPref = (key: string) => {
    if (!(key in folderPrefs)) return;
    const updated = { ...folderPrefs };
    delete updated[key];
    saveFolderPrefs(updated);
  };

  const nonTrashedChats = useMemo(
    () => chats.filter((c) => !c.trashed),
    [chats]
  );

  const archiveMarkList = archiveMarks ?? EMPTY_ARCHIVE_MARKS;
  const visibleChats = useMemo(
    () =>
      nonTrashedChats.filter(
        (c) =>
          !c.hidden &&
          !isChatHiddenByArchive(c, archiveMarkList, projects ?? [])
      ),
    [nonTrashedChats, archiveMarkList, projects]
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

  const providerTree = useMemo<SidebarProviderNode[]>(
    () => buildSidebarProviderTree(visibleChats, projects),
    [visibleChats, projects]
  );

  const listChildren = useMemo(() => {
    const ids = new Set(savedLists.map((list) => list.list_id));
    const byParent = new Map<string | null, SavedList[]>();
    for (const list of savedLists) {
      const parent =
        list.parent_id && ids.has(list.parent_id) ? list.parent_id : null;
      const bucket = byParent.get(parent) ?? [];
      bucket.push(list);
      byParent.set(parent, bucket);
    }
    return byParent;
  }, [savedLists]);

  const visibleChatById = useMemo(
    () => new Map(visibleChats.map((c) => [c.chat_id, c])),
    [visibleChats]
  );
  const knownChatIds = useMemo(
    () => new Set(nonTrashedChats.map((c) => c.chat_id)),
    [nonTrashedChats]
  );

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
    if (explorerMode === 'lists') {
      const byId = new Map(savedLists.map((list) => [list.list_id, list]));
      const keys: string[] = [];
      for (const list of savedLists) {
        if (
          !list.items.some((item) => item.chat_id === selectedChat.chat_id)
        ) {
          continue;
        }
        keys.push(`list:${list.list_id}`);
        let cursor = list.parent_id ?? null;
        const seen = new Set<string>();
        while (cursor && !seen.has(cursor)) {
          seen.add(cursor);
          keys.push(`list:${cursor}`);
          cursor = byId.get(cursor)?.parent_id ?? null;
        }
      }
      return keys;
    }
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
  }, [selectedChat, explorerMode, savedLists, projects]);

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
        className="h-7 w-full bg-background px-2 py-1 text-xs text-foreground"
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
  }, [activeScreen, revealKeys, selectedChatId, explorerMode]);

  useEffect(() => {
    if (activeScreen !== 'chats' || !selectedChatId || !showExpanded) return;
    const revealToken = `${explorerMode}:${selectedChatId}`;
    if (lastRevealedRef.current === revealToken) return;
    const row = document.querySelector(
      '[data-testid="sidebar-browser"] [data-testid="sidebar-chat-row"][data-active="true"]'
    );
    if (!row) return;
    lastRevealedRef.current = revealToken;
    row.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [activeScreen, expandedKeys, selectedChatId, showExpanded, explorerMode]);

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
      onToggleHidden ||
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
        className={`col-start-1 row-start-1 font-mono text-[10px] tabular-nums text-sidebar-foreground/60 ${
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

  const chatRowCommon = {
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
  };

  const folderMenuCommon = {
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
        className={`rounded-md ${isDropping ? 'bg-sidebar-active/25' : ''}`}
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
            className="my-0.5 h-8 w-full bg-background px-2 py-1 text-xs text-foreground"
          />
        ) : (
          <div className="group/folder flex items-center justify-between gap-1 rounded-md px-2 py-1 text-xs text-sidebar-foreground/80 hover:bg-sidebar-accent hover:text-sidebar-foreground">
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={() => toggleCollapse(projKey)}
              className="h-auto min-w-0 flex-1 justify-start gap-1.5 px-0 text-left text-xs font-medium hover:bg-transparent dark:hover:bg-transparent"
            >
              {folderPref?.icon ? (
                <FolderIcon
                  name={folderPref.icon}
                  className="h-3.5 w-3.5 shrink-0"
                  style={
                    iconStyle ?? {
                      color: projOpen ? 'var(--sidebar-foreground)' : undefined,
                    }
                  }
                />
              ) : projOpen ? (
                <FolderOpen
                  className="h-3.5 w-3.5 shrink-0 text-sidebar-foreground"
                  style={iconStyle}
                />
              ) : (
                <Folder
                  className="h-3.5 w-3.5 shrink-0 text-sidebar-foreground/65"
                  style={iconStyle}
                />
              )}
              <span className="truncate font-medium">{displayName}</span>
            </Button>
            {renderCountSlot(
              countProjectChats(proj),
              openFolderMenu === projKey,
            <FolderActionsMenu
              {...folderMenuCommon}
              menuKey={projKey}
              scope={{
                source: prov.source,
                project: proj.name,
                projectId: proj.projectId,
                label: proj.name,
              }}
              options={{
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
              }}
            />
            )}
          </div>
        )}

        {projOpen && (
          <div className="ml-3 space-y-0.5 pl-1">
            {creatingProject?.parentKey === projKey &&
              renderCreateProjectInput()}
            {proj.children.map((child) => renderProjectNode(prov, child))}
            {proj.chats.map((chat) => (
              <SidebarChatRow
                {...chatRowCommon}
                key={chat.chat_id}
                chat={chat}
                rowKey={`src:${chat.chat_id}`}
                dragTag={null}
              />
            ))}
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
      onClick: () => {
        setExplorerMode('providers');
        onChangeSidebarTab('sources');
      },
      testId: 'ribbon-sources',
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
      id: 'control',
      label: 'Control',
      title: 'Control: archive management',
      icon: SlidersHorizontal,
      onClick: () => onSelectScreen('control'),
      testId: 'ribbon-control',
    },
    {
      id: 'analytics',
      label: 'Analytics',
      title: 'Analytics: usage and activity',
      icon: BarChart3,
      onClick: () => onSelectScreen('analytics'),
      testId: 'ribbon-analytics',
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

  const renderListTree = (parentId: string | null): ReactNode => {
    const lists = listChildren.get(parentId) ?? [];
    return lists.map((list) => {
      const listKey = `list:${list.list_id}`;
      const listOpen = Boolean(expandedKeys[listKey]);
      const childLists = listChildren.get(list.list_id) ?? [];
      const items = list.items.filter(
        (item) => !knownChatIds.has(item.chat_id) || visibleChatById.has(item.chat_id)
      );
      return (
        <div key={list.list_id}>
          <div className="group/folder flex items-center justify-between gap-1 rounded-md hover:bg-sidebar-accent">
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={() => toggleCollapse(listKey)}
              data-testid={`explorer-list-toggle-${list.list_id}`}
              className="h-auto min-w-0 flex-1 justify-start gap-1.5 px-2 py-1.5 text-left text-xs font-medium text-sidebar-foreground/80 hover:bg-transparent dark:hover:bg-transparent hover:text-sidebar-foreground"
            >
              {listOpen ? (
                <ChevronDown className="h-3.5 w-3.5 shrink-0" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5 shrink-0" />
              )}
              {list.pinned ? (
                <Pin className="h-3 w-3 shrink-0 text-sidebar-foreground" />
              ) : (
                <Bookmark className="h-3 w-3 shrink-0" />
              )}
              <span className="truncate">{list.name}</span>
            </Button>
            <span className="shrink-0 pr-2 font-mono text-[10px] tabular-nums text-sidebar-foreground/60">
              {items.length}
            </span>
          </div>
          {listOpen && (
            <div className="ml-3 space-y-0.5 border-l border-sidebar-border pl-2">
              {renderListTree(list.list_id)}
              {items.length === 0 && childLists.length === 0 && (
                <div className="px-2 py-1 text-[11px] text-sidebar-foreground/60">
                  Empty list
                </div>
              )}
              {items.map((item) => {
                const chat = visibleChatById.get(item.chat_id);
                return (
                  <Button
                    key={item.id}
                    type="button"
                    variant="ghost"
                    size="xs"
                    data-testid={`explorer-list-item-${item.id}`}
                    onClick={() => onOpenChat(item.chat_id, item.message_id)}
                    className="h-auto w-full justify-start gap-2 rounded-md px-2 py-1 text-left text-xs font-normal text-sidebar-foreground hover:bg-sidebar-accent dark:hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
                  >
                    {chat ? (
                      <SourceIcon
                        source={chat.source}
                        className="h-3 w-3 shrink-0 opacity-75"
                      />
                    ) : item.kind === 'message' ? (
                      <MessageSquare className="h-3 w-3 shrink-0 text-sidebar-foreground" />
                    ) : (
                      <Circle className="h-2 w-2 shrink-0 text-sidebar-foreground/60" />
                    )}
                    <span className="truncate">{chat ? chat.title : item.label}</span>
                  </Button>
                );
              })}
            </div>
          )}
        </div>
      );
    });
  };

  const railShiftClass = railSide === 'right' ? 'translate-x-2' : '-translate-x-2';

  return (
    <Sidebar
      side={railSide}
      collapsible="icon"
      aria-label="Primary navigation"
      data-testid={showExpanded ? 'sidebar-browser' : 'sidebar-rail'}
      className="border-sidebar-divider"
    >
      <div className="relative size-full min-h-0 overflow-hidden">
      {!isMobile && (
        <div
          aria-hidden={showExpanded}
          inert={showExpanded}
          className={`absolute inset-y-0 flex w-(--sidebar-width-icon) flex-col items-center transition-[opacity,transform] duration-200 ease-out motion-reduce:transition-none ${
            railSide === 'right' ? 'right-0' : 'left-0'
          } ${
            showExpanded
              ? `pointer-events-none opacity-0 ${railShiftClass}`
              : 'translate-x-0 opacity-100'
          }`}
        >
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
                      className="justify-center px-0 data-[active=true]:bg-sidebar-active data-[active=true]:text-sidebar-active-foreground data-[active=true]:hover:bg-sidebar-active data-[active=true]:hover:text-sidebar-active-foreground"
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
                  className="justify-center px-0 data-[active=true]:bg-sidebar-active data-[active=true]:text-sidebar-active-foreground data-[active=true]:hover:bg-sidebar-active data-[active=true]:hover:text-sidebar-active-foreground"
                >
                  <Settings />
                </SidebarMenuButton>
              </SidebarMenuItem>
            </SidebarMenu>
          </SidebarFooter>
        </>
        </div>
      )}

      <div
        aria-hidden={!showExpanded}
        inert={!showExpanded}
        className={`absolute inset-y-0 flex w-(--sidebar-width) min-h-0 flex-col transition-[opacity,transform] duration-200 ease-out motion-reduce:transition-none ${
          railSide === 'right' ? 'right-0' : 'left-0'
        } ${
          showExpanded
            ? 'translate-x-0 opacity-100'
            : `pointer-events-none opacity-0 ${railShiftClass}`
        }`}
      >
        <>
          {/* Top Bar: Clean wordmark + collapse */}
          <SidebarHeader className="flex h-12 shrink-0 flex-row items-center justify-between gap-2 px-3.5 py-0">
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={onOpenAllChats}
              className="h-auto px-0 font-display text-base font-bold tracking-tight text-sidebar-foreground hover:bg-transparent dark:hover:bg-transparent hover:text-sidebar-foreground hover:opacity-80"
            >
              ChatVault
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={handleToggleDrawer}
              aria-label={collapseLabel}
              className="text-sidebar-foreground/70 hover:bg-sidebar-accent dark:hover:bg-sidebar-accent hover:text-sidebar-foreground"
            >
              {railSide === 'left' ? (
                <PanelLeft className="h-3.5 w-3.5" />
              ) : (
                <PanelRight className="h-3.5 w-3.5" />
              )}
            </Button>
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
                    ? 'bg-sidebar-active text-sidebar-active-foreground hover:bg-sidebar-active dark:hover:bg-sidebar-active hover:text-sidebar-active-foreground'
                    : 'text-sidebar-foreground/70 hover:bg-sidebar-accent dark:hover:bg-sidebar-accent hover:text-sidebar-accent-foreground'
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
                    className="absolute inset-x-0 bottom-0 h-0.5 bg-sidebar-active-foreground"
                  />
                )}
              </Button>
          );
        })}
        </nav>
      </SidebarGroup>

      {/* Scrollable explorer body (Providers | Lists) */}
      <SidebarContent className="gap-3 overflow-y-auto px-2 py-3">
        <SidebarGroup className="p-0">
          <SidebarGroupLabel className="h-auto justify-between px-2.5 pb-1.5 text-[11px] font-medium text-sidebar-foreground/60">
            <span className="flex min-w-0 items-center gap-1.5">
              <span className="truncate">
                {explorerMode === 'lists' ? 'Lists' : 'Sources & Projects'}
              </span>
              <span className="font-mono text-[10px] tabular-nums">
                {explorerMode === 'lists' ? savedLists.length : visibleChats.length}
              </span>
            </span>
            <SectionActionsMenu
              label={explorerMode === 'lists' ? 'Lists' : 'Sources & Projects'}
              onCollapseAll={collapseAll}
              onExpandAll={expandAll}
            />
          </SidebarGroupLabel>

          <div
            role="tablist"
            aria-label="Explorer mode"
            data-testid="explorer-mode-switch"
            className="mx-1 mb-2 grid grid-cols-2 gap-0.5 rounded-md bg-sidebar-accent/50 p-0.5 text-[11px]"
          >
            <Button
              type="button"
              variant="ghost"
              size="xs"
              role="tab"
              aria-selected={explorerMode === 'providers'}
              data-testid="explorer-mode-providers"
              onClick={() => setExplorerMode('providers')}
              className={`h-auto rounded px-2 py-1 font-medium ${
                explorerMode === 'providers'
                  ? 'bg-sidebar-active text-sidebar-active-foreground hover:bg-sidebar-active dark:hover:bg-sidebar-active hover:text-sidebar-active-foreground'
                  : 'text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-foreground'
              }`}
            >
              Providers
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="xs"
              role="tab"
              aria-selected={explorerMode === 'lists'}
              data-testid="explorer-mode-lists"
              onClick={() => setExplorerMode('lists')}
              className={`h-auto rounded px-2 py-1 font-medium ${
                explorerMode === 'lists'
                  ? 'bg-sidebar-active text-sidebar-active-foreground hover:bg-sidebar-active dark:hover:bg-sidebar-active hover:text-sidebar-active-foreground'
                  : 'text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-foreground'
              }`}
            >
              Lists
            </Button>
          </div>

          {explorerMode === 'providers' ? (
            <>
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
                      <Button
                        key={source.id}
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={switchingSource || (source.available === false && !active)}
                        onClick={() => onSwitchSource(source.id)}
                        className={`h-auto w-full justify-between gap-2 rounded-md px-2 py-1.5 text-left text-xs font-normal ${
                          active
                            ? 'bg-sidebar-active text-sidebar-active-foreground hover:bg-sidebar-active dark:hover:bg-sidebar-active hover:text-sidebar-active-foreground'
                            : 'text-sidebar-foreground/80 hover:bg-sidebar-accent dark:hover:bg-sidebar-accent hover:text-sidebar-foreground'
                        }`}
                      >
                        <span className="flex min-w-0 items-center gap-1.5">
                          <SourceIcon
                            source={(source.vendor ?? '') as SourcePlatform}
                            className="h-3.5 w-3.5 shrink-0"
                          />
                          <span className="truncate font-medium">{label}</span>
                        </span>
                        <span
                          className={`flex shrink-0 items-center gap-1 font-mono text-[10px] ${
                            active
                              ? 'text-sidebar-active-foreground/70'
                              : 'text-sidebar-foreground/60'
                          }`}
                        >
                          {source.available === false
                            ? 'offline'
                            : active
                              ? visibleChats.length
                              : kindLabel}
                        </span>
                      </Button>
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
                      <div className="group/folder flex items-center justify-between gap-1 rounded-md px-2 py-1.5 text-xs font-medium text-sidebar-foreground/80 hover:bg-sidebar-accent hover:text-sidebar-foreground">
                        <Button
                          type="button"
                          variant="ghost"
                          size="xs"
                          onClick={() => toggleCollapse(provKey)}
                          className="h-auto min-w-0 flex-1 justify-start gap-1.5 px-0 text-left text-xs font-medium hover:bg-transparent dark:hover:bg-transparent"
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
                        <FolderActionsMenu
                          {...folderMenuCommon}
                          menuKey={provKey}
                          scope={{ source: prov.source, label: prov.label }}
                          options={{
                            onCreateSubproject: onCreateProject
                              ? () => startCreateProject(prov.source, null, provKey)
                              : undefined,
                          }}
                        />
                        )}
                      </div>

                      {provOpen && (
                        <div className="ml-3 space-y-0.5 border-l border-sidebar-border pl-[7px]">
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
            </>
          ) : (
            <div className="space-y-3" data-testid="explorer-lists">
              {pinnedSmartWithCounts.length > 0 && (
                <div className="space-y-0.5">
                  <div className="px-2 text-[10px] font-medium uppercase tracking-wide text-sidebar-foreground/50">
                    Pinned searches
                  </div>
                  {pinnedSmartWithCounts.map(({ list, count }) => (
                    <Button
                      key={list.smart_id}
                      type="button"
                      variant="ghost"
                      size="xs"
                      onClick={() => onApplySmartList(list)}
                      data-testid={`pinned-smart-${list.smart_id}`}
                      className="h-auto w-full justify-between gap-2 rounded-md px-2 py-1.5 text-left text-xs font-medium text-sidebar-foreground hover:bg-sidebar-accent dark:hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <Filter className="h-3.5 w-3.5 shrink-0 text-sidebar-foreground" />
                        <span className="truncate">{list.name}</span>
                      </span>
                      <span className="font-mono text-[10px] tabular-nums text-sidebar-foreground/60">
                        {count}
                      </span>
                    </Button>
                  ))}
                </div>
              )}

              <div className="flex items-center justify-between px-1">
                <span className="text-[10px] font-medium uppercase tracking-wide text-sidebar-foreground/50">
                  Saved lists
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  data-testid="explorer-manage-lists"
                  onClick={() => onSelectScreen('lists')}
                  className="h-auto rounded px-1.5 py-0.5 text-[10px] font-normal text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-foreground"
                >
                  Manage
                </Button>
              </div>

              {savedLists.length === 0 ? (
                <div
                  data-testid="explorer-lists-empty"
                  className="px-2 py-3 text-[11px] leading-snug text-sidebar-foreground/60"
                >
                  No saved lists yet. Add chats to a list from a chat's action
                  menu, or open the Lists page.
                </div>
              ) : (
                <div className="space-y-0.5">{renderListTree(null)}</div>
              )}
            </div>
          )}
        </SidebarGroup>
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
              ? 'bg-sidebar-active text-sidebar-active-foreground hover:bg-sidebar-active dark:hover:bg-sidebar-active hover:text-sidebar-active-foreground'
              : 'text-sidebar-foreground/70 hover:bg-sidebar-accent dark:hover:bg-sidebar-accent hover:text-sidebar-accent-foreground'
          }`}
        >
          <Settings className="h-4 w-4" />
          <span>Settings</span>
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={onOpenCommandPalette}
          data-testid="nav-command-palette"
          aria-label="Open command palette"
          className="h-8 gap-1 border-sidebar-border bg-transparent px-2 font-mono text-[10px] text-sidebar-foreground/70 hover:bg-sidebar-accent dark:hover:bg-sidebar-accent hover:text-sidebar-foreground"
        >
          <Command className="h-3 w-3" />
          <span>K</span>
        </Button>
      </SidebarFooter>
        </>
      </div>
      </div>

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
          onToggleArchive={
            onToggleHidden
              ? () => onToggleHidden(chatMenuChat.chat_id)
              : undefined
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
