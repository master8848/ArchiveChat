import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bookmark,
  ChevronDown,
  ChevronRight,
  Circle,
  Command,
  Download,
  Filter,
  Folder,
  FolderOpen,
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
} from '../../utils/format';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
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

export interface FolderCleanupScope {
  source?: SourcePlatform;
  project?: string;
  projectId?: string;
  tag?: string;
  label: string;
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
  onExportFolderMarkdown,
  projects,
  onDeleteChat,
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
    targetClass: 'thinking' | 'all_tools'
  ) => void;
  onDeleteProviderChats?: (scope: FolderCleanupScope) => void;
  onExportFolderMarkdown: (scope: FolderCleanupScope) => void;
  onDeleteChat?: (chatId: string) => void;
}) {
  const [collapsedKeys, setCollapsedKeys] = useState<Record<string, boolean>>({});
  const [renamingKey, setRenamingKey] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [openFolderMenu, setOpenFolderMenu] = useState<string | null>(null);
  const [dragChatId, setDragChatId] = useState<string | null>(null);
  const [dragFromTag, setDragFromTag] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const folderMenuRef = useRef<HTMLDivElement>(null);
  const { isMobile, setOpenMobile } = useSidebar();
  const showExpanded = isMobile || drawerExpanded;
  const handleToggleDrawer = () => {
    if (isMobile) {
      setOpenMobile(false);
      return;
    }
    onToggleDrawer();
  };

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (
        folderMenuRef.current &&
        !folderMenuRef.current.contains(e.target as Node)
      ) {
        setOpenFolderMenu(null);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  const nonTrashedChats = useMemo(
    () => chats.filter((c) => !c.trashed),
    [chats]
  );

  const projectIdByName = useMemo(() => {
    const map = new Map<string, string>();
    for (const project of projects ?? []) {
      if (project.name) map.set(project.name, project.id);
    }
    return map;
  }, [projects]);

  const visibleChats = useMemo(
    () => nonTrashedChats.filter((c) => !c.hidden),
    [nonTrashedChats]
  );

  const smartWithCounts = useMemo(
    () =>
      smartLists.map((list) => ({
        list,
        count: nonTrashedChats.filter(
          (c) =>
            chatMatchesFilters(
              c,
              list.tokens,
              list.freeText,
              false,
              list.tagMatchMode
            ).matched
        ).length,
      })),
    [smartLists, nonTrashedChats]
  );

  const providerTree = useMemo(() => {
    const order: SourcePlatform[] = [
      'claude_code',
      'opencode',
      'codex',
      'pi',
      'jcode',
      'claude',
      'chatgpt',
      'gemini',
    ];
    return order
      .map((source) => {
        const sourceChats = visibleChats.filter((c) => c.source === source);
        if (sourceChats.length === 0) return null;
        const projectsMap = new Map<string, { path?: string; chats: Chat[] }>();
        for (const c of sourceChats) {
          const existing = projectsMap.get(c.project_name);
          if (existing) {
            existing.chats.push(c);
          } else {
            projectsMap.set(c.project_name, {
              path: c.workspace_path,
              chats: [c],
            });
          }
        }
        return {
          source,
          label: SOURCE_LABELS[source],
          isCoding: CODING_PROVIDERS.has(source),
          total: sourceChats.length,
          projects: Array.from(projectsMap.entries()).map(([name, info]) => ({
            name,
            path: info.path,
            projectId: projectIdByName.get(name),
            chats: info.chats,
          })),
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);
  }, [visibleChats, projectIdByName]);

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
    setCollapsedKeys((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const commitRename = (oldName: string, projectId?: string) => {
    const next = renameValue.trim();
    if (next && next !== oldName) {
      onRenameProject(oldName, next, projectId);
    }
    setRenamingKey(null);
  };

  const renderFolderMenu = (
    menuKey: string,
    scope: FolderCleanupScope,
    onRename?: () => void
  ) => {
    const isOpen = openFolderMenu === menuKey;
    return (
      <div className="relative shrink-0" ref={isOpen ? folderMenuRef : undefined}>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          onClick={(e) => {
            e.stopPropagation();
            setOpenFolderMenu(isOpen ? null : menuKey);
          }}
          aria-label={`Folder actions for ${scope.label}`}
          title="Folder actions"
          className={`h-5 w-5 rounded p-0 text-muted-foreground/70 hover:bg-muted hover:text-foreground ${
            isOpen
              ? 'bg-muted opacity-100'
              : 'opacity-0 group-hover:opacity-100'
          }`}
        >
          <MoreHorizontal className="h-3.5 w-3.5" />
        </Button>

        {isOpen && (
          <div
            role="menu"
            className="absolute right-0 top-6 z-40 w-48 rounded-xl border border-border bg-popover p-1 text-popover-foreground shadow-lg"
          >
            {onRename && (
              <Button
                type="button"
                variant="ghost"
                size="xs"
                role="menuitem"
                onClick={() => {
                  setOpenFolderMenu(null);
                  onRename();
                }}
                className="h-auto w-full justify-start gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-normal text-foreground hover:bg-sidebar-accent"
              >
                <Pencil className="h-3.5 w-3.5 text-muted-foreground" />
                <span>Rename folder</span>
              </Button>
            )}
            <Button
              type="button"
              variant="ghost"
              size="xs"
              role="menuitem"
              onClick={() => {
                setOpenFolderMenu(null);
                onExportFolderMarkdown(scope);
              }}
              className="h-auto w-full justify-start gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-normal text-foreground hover:bg-sidebar-accent"
            >
              <Download className="h-3.5 w-3.5 text-muted-foreground" />
              <span>Export Markdown (.zip)</span>
            </Button>
            <div className="my-1 border-t border-border" />
            <Button
              type="button"
              variant="ghost"
              size="xs"
              role="menuitem"
              onClick={() => {
                setOpenFolderMenu(null);
                onPruneFolderByClass(scope, 'thinking');
              }}
              className="h-auto w-full justify-start gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-normal text-foreground hover:bg-sidebar-accent"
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
                onPruneFolderByClass(scope, 'all_tools');
              }}
              className="h-auto w-full justify-start gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-normal text-foreground hover:bg-sidebar-accent"
            >
              <Scissors className="h-3.5 w-3.5 text-muted-foreground" />
              <span>Delete tools in folder</span>
            </Button>
            {onDeleteProviderChats && scope.source && !scope.project && !scope.tag && (
              <Button
                type="button"
                variant="ghost"
                size="xs"
                role="menuitem"
                onClick={() => {
                  setOpenFolderMenu(null);
                  onDeleteProviderChats(scope);
                }}
                className="h-auto w-full justify-start gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-normal text-[var(--cv-danger)] hover:bg-sidebar-accent hover:text-[var(--cv-danger)]"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>Delete provider chats</span>
              </Button>
            )}
          </div>
        )}
      </div>
    );
  };

  const librarySources = (sources ?? []).filter(
    (source) =>
      source.kind === 'library' || String(source.vendor ?? '').toLowerCase() === 'library',
  );
  const sourceOptions = librarySources.length > 0 ? librarySources : sources ?? [];

  const collapseLabel = isMobile ? 'Close sidebar' : 'Collapse sidebar';

  const ribbonItems: {
    id: string;
    label: string;
    title: string;
    icon: typeof Folder;
    active: boolean;
    onClick: () => void;
    testId: string;
  }[] = [
    {
      id: 'sources',
      label: 'Sources',
      title: 'Sources & projects',
      icon: Folder,
      active: sidebarTab === 'sources' && activeScreen === 'chats' && Boolean(selectedChatId),
      onClick: () => onChangeSidebarTab('sources'),
      testId: 'ribbon-sources',
    },
    {
      id: 'tags',
      label: 'Tags',
      title: 'Browse by #tag',
      icon: Hash,
      active: sidebarTab === 'tags',
      onClick: () => onChangeSidebarTab('tags'),
      testId: 'ribbon-tags',
    },
    {
      id: 'lists',
      label: 'Lists',
      title: 'Manual & smart lists',
      icon: Bookmark,
      active: sidebarTab === 'lists' || activeScreen === 'lists',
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
      active: activeScreen === 'chats' && !selectedChatId,
      onClick: onOpenAllChats,
      testId: 'ribbon-search',
    },
    {
      id: 'import',
      label: 'Import',
      title: 'Import chats from provider or file',
      icon: Upload,
      active: activeScreen === 'import',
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
                      isActive={item.active}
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
              className="h-auto px-0 font-display text-sm font-bold tracking-tight text-sidebar-foreground hover:bg-transparent hover:text-sidebar-primary"
            >
              ChatVault
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={handleToggleDrawer}
              aria-label={collapseLabel}
              title={collapseLabel}
              className="text-muted-foreground hover:text-foreground"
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
        {ribbonItems.map((item) => {
          const Icon = item.icon;
          const isSelected =
            (item.id === 'sources' && sidebarTab === 'sources') ||
            (item.id === 'tags' && sidebarTab === 'tags') ||
            (item.id === 'lists' && sidebarTab === 'lists') ||
            (item.id === 'search' && activeScreen === 'chats' && !selectedChatId) ||
            (item.id === 'import' && activeScreen === 'import');

          return (
            <Button
              key={item.id}
              type="button"
              variant="ghost"
              size="xs"
              onClick={item.onClick}
              data-testid={item.testId}
              aria-label={item.label}
              title={item.title}
              className={`relative h-auto w-full flex-col gap-0.5 rounded-none px-1 py-2 text-[10px] font-medium ${
                isSelected
                  ? 'bg-sidebar text-sidebar-primary'
                  : 'text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span className="truncate">{item.label}</span>
              {isSelected && (
                <span
                  aria-hidden="true"
                  className="absolute inset-x-0 bottom-0 h-0.5 bg-sidebar-primary"
                />
              )}
            </Button>
          );
        })}
        </nav>
      </SidebarGroup>

      {/* Scrollable Body for Active Ribbon View (Sources | Tags | Lists) */}
      <SidebarContent className="gap-3 overflow-y-auto px-2 py-3">
        {sidebarTab === 'sources' && (
          <SidebarGroup className="p-0">
            <SidebarGroupLabel className="h-auto justify-between px-2.5 pb-1.5 text-[11px] font-medium text-sidebar-foreground/60">
              <span>Sources & Projects</span>
              <span className="font-mono text-[10px] tabular-nums">
                {visibleChats.length}
              </span>
            </SidebarGroupLabel>

            {sourceOptions.length > 0 && onSwitchSource && (
              <div className="space-y-0.5 px-1 pb-2" data-testid="source-switcher">
                {sourceOptions.map((source) => {
                  const label = source.label ?? source.vendor ?? source.id;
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
                      title={source.path ?? label}
                      disabled={switchingSource || (source.available === false && !active)}
                      onClick={() => onSwitchSource(source.id)}
                      className={`h-auto w-full justify-between gap-2 rounded-md px-2 py-1.5 text-left text-xs font-normal ${
                        active
                          ? 'bg-accent text-accent-foreground'
                          : 'text-muted-foreground hover:bg-sidebar-accent hover:text-foreground'
                      }`}
                    >
                      <span className="flex min-w-0 items-center gap-1.5">
                        {active ? (
                          <FolderOpen className="h-3.5 w-3.5 shrink-0" />
                        ) : (
                          <Folder className="h-3.5 w-3.5 shrink-0" />
                        )}
                        <span className="truncate font-medium">{label}</span>
                      </span>
                      <span className="flex shrink-0 items-center gap-1 font-mono text-[10px] text-muted-foreground/70">
                        {source.available === false ? 'offline' : active ? visibleChats.length : kindLabel}
                      </span>
                    </Button>
                  );
                })}
              </div>
            )}

            <div className="space-y-1">
              {providerTree.map((prov) => {
                const provKey = `prov:${prov.source}`;
                const provOpen = !collapsedKeys[provKey];

                return (
                  <div key={prov.source}>
                    <div className="group flex items-center justify-between gap-1 rounded-md px-2 py-1.5 text-xs font-medium text-muted-foreground hover:bg-sidebar-accent hover:text-foreground">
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
                        <span className="truncate">{prov.label}</span>
                      </Button>
                      <div className="flex items-center gap-1">
                        {renderFolderMenu(provKey, {
                          source: prov.source,
                          label: prov.label,
                        })}
                        <span className="font-mono text-[10px] tabular-nums text-muted-foreground/70">
                          {prov.total}
                        </span>
                      </div>
                    </div>

                    {provOpen && (
                      <div className="ml-3 space-y-0.5 border-l border-border pl-2">
                        {prov.projects.map((proj) => {
                          const projKey = `proj:${prov.source}:${proj.name}`;
                          const projOpen = !collapsedKeys[projKey];
                          const isDropping = dropTarget === projKey;

                          return (
                            <div
                              key={projKey}
                              onDragOver={(e) => {
                                if (dragChatId) {
                                  e.preventDefault();
                                  setDropTarget(projKey);
                                }
                              }}
                              onDragLeave={() => {
                                if (dropTarget === projKey) setDropTarget(null);
                              }}
                              onDrop={(e) => {
                                e.preventDefault();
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
                              className={`rounded-md ${
                                isDropping ? 'bg-accent/70' : ''
                              }`}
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
                                <div className="group flex items-center justify-between gap-1 rounded-md px-1.5 py-1 text-xs text-muted-foreground hover:bg-sidebar-accent hover:text-foreground">
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="xs"
                                    onClick={() => toggleCollapse(projKey)}
                                    title={
                                      proj.path
                                        ? `Original path: ${proj.path}`
                                        : proj.name
                                    }
                                    className="h-auto min-w-0 flex-1 justify-start gap-1.5 px-0 text-left text-xs font-medium hover:bg-transparent"
                                  >
                                    {projOpen ? (
                                      <FolderOpen className="h-3.5 w-3.5 shrink-0 text-primary" />
                                    ) : (
                                      <Folder className="h-3.5 w-3.5 shrink-0 text-muted-foreground/70" />
                                    )}
                                    <span className="truncate font-medium">
                                      {proj.name}
                                    </span>
                                  </Button>
                                  {renderFolderMenu(
                                    projKey,
                                    {
                                      source: prov.source,
                                      project: proj.name,
                                      projectId: proj.projectId,
                                      label: proj.name,
                                    },
                                    () => {
                                      setRenamingKey(projKey);
                                      setRenameValue(proj.name);
                                    }
                                  )}
                                </div>
                              )}

                              {projOpen && (
                                <div className="ml-3 space-y-0.5 pl-1">
                                  {proj.chats.map((chat) => {
                                    const active =
                                      activeScreen === 'chats' &&
                                      selectedChatId === chat.chat_id;
                                    return (
                                      <div
                                        key={chat.chat_id}
                                        draggable
                                        onDragStart={() => {
                                          setDragChatId(chat.chat_id);
                                          setDragFromTag(null);
                                        }}
                                        onDragEnd={() => {
                                          setDragChatId(null);
                                          setDropTarget(null);
                                        }}
                                        className={`group/chat flex w-full items-center gap-1 rounded-md pr-1 transition-colors ${
                                          active
                                            ? 'bg-accent text-accent-foreground font-medium'
                                            : 'text-foreground hover:bg-sidebar-accent'
                                        }`}
                                      >
                                        <Button
                                          type="button"
                                          variant="ghost"
                                          size="xs"
                                          onClick={() => onOpenChat(chat.chat_id)}
                                          className="h-auto min-w-0 flex-1 justify-start px-2 py-1.5 text-left text-[13px] font-normal hover:bg-transparent"
                                        >
                                          <span className="truncate">{chat.title}</span>
                                        </Button>
                                        {onDeleteChat && (
                                          <Button
                                            type="button"
                                            variant="ghost"
                                            size="icon-xs"
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              onDeleteChat(chat.chat_id);
                                            }}
                                            aria-label={`Delete ${chat.title}`}
                                            title="Delete chat permanently"
                                            className="rounded p-1 text-muted-foreground/70 opacity-0 hover:bg-destructive/10 hover:text-destructive group-hover/chat:opacity-100"
                                          >
                                            <Trash2 className="h-3 w-3" />
                                          </Button>
                                        )}
                                      </div>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          );
                        })}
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
              <span>Labels (#tags)</span>
              <span className="font-mono text-[10px] tabular-nums">
                {tagTree.length}
              </span>
            </SidebarGroupLabel>

            <div className="space-y-1">
              {tagTree.map((group) => {
                const tagKey = `tag:${group.tag}`;
                const tagOpen = !collapsedKeys[tagKey];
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
                    <div className="group flex items-center justify-between gap-1 rounded-md px-2 py-1.5 text-xs font-medium text-muted-foreground hover:bg-sidebar-accent hover:text-foreground">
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
                        <Button
                          type="button"
                          variant="ghost"
                          size="xs"
                          onClick={() => onFilterByTag(group.tag)}
                          title={`Filter chats by #${group.tag}`}
                          className="h-auto rounded px-1 py-0 text-[10px] font-normal text-primary opacity-0 hover:bg-transparent hover:underline group-hover:opacity-100"
                        >
                          Filter
                        </Button>
                        {renderFolderMenu(tagKey, {
                          tag: group.tag,
                          label: group.tag,
                        })}
                        <span className="font-mono text-[10px] tabular-nums text-muted-foreground/70">
                          {group.chats.length}
                        </span>
                      </div>
                    </div>

                    {tagOpen && (
                      <div className="ml-4 space-y-0.5 border-l border-border pl-2">
                        {group.chats.map((chat) => {
                          const active =
                            activeScreen === 'chats' &&
                            selectedChatId === chat.chat_id;
                          return (
                            <div
                              key={`${group.tag}-${chat.chat_id}`}
                              draggable
                              onDragStart={() => {
                                setDragChatId(chat.chat_id);
                                setDragFromTag(group.tag);
                              }}
                              onDragEnd={() => {
                                setDragChatId(null);
                                setDragFromTag(null);
                                setDropTarget(null);
                              }}
                              className={`group/chat flex w-full items-center gap-1 rounded-md pr-1 transition-colors ${
                                active
                                  ? 'bg-accent text-accent-foreground font-medium'
                                  : 'text-foreground hover:bg-sidebar-accent'
                              }`}
                            >
                              <Button
                                type="button"
                                variant="ghost"
                                size="xs"
                                onClick={() => onOpenChat(chat.chat_id)}
                                className="h-auto min-w-0 flex-1 justify-start px-2 py-1.5 text-left text-[13px] font-normal hover:bg-transparent"
                              >
                                <span className="truncate">{chat.title}</span>
                              </Button>
                              {onDeleteChat && (
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon-xs"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onDeleteChat(chat.chat_id);
                                  }}
                                  aria-label={`Delete ${chat.title}`}
                                  title="Delete chat permanently"
                                  className="rounded p-1 text-muted-foreground/70 opacity-0 hover:bg-destructive/10 hover:text-destructive group-hover/chat:opacity-100"
                                >
                                  <Trash2 className="h-3 w-3" />
                                </Button>
                              )}
                            </div>
                          );
                        })}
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
            <SidebarGroup className="p-0">
              <SidebarGroupLabel className="h-auto px-2.5 pb-1.5 text-[11px] font-medium text-sidebar-foreground/60">
                Smart Lists (saved searches)
              </SidebarGroupLabel>
              <div className="space-y-0.5">
                {smartWithCounts.map(({ list, count }) => (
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

            <SidebarGroup className="p-0">
              <SidebarGroupLabel className="h-auto px-2.5 pb-1.5 text-[11px] font-medium text-sidebar-foreground/60">
                Manual Lists (collections)
              </SidebarGroupLabel>
              <div className="space-y-0.5">
                {savedLists.map((list) => {
                  const listKey = `list:${list.list_id}`;
                  const listOpen = !collapsedKeys[listKey];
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
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={onOpenCommandPalette}
          data-testid="nav-command-palette"
          title="Command palette (⌘K)"
          aria-label="Open command palette"
          className="h-8 gap-1 px-2 font-mono text-[10px] text-sidebar-foreground/60"
        >
          <Command className="h-3 w-3" />
          <span>K</span>
        </Button>
      </SidebarFooter>
        </>
      )}
    </Sidebar>
  );
}
