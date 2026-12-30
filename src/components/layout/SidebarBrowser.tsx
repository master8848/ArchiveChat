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
          className={`h-5 w-5 rounded p-0 text-[var(--cv-ink-subtle)] hover:bg-[var(--cv-surface-hover)] hover:text-[var(--cv-ink)] ${
            isOpen
              ? 'bg-[var(--cv-surface-hover)] opacity-100'
              : 'opacity-0 group-hover:opacity-100'
          }`}
        >
          <MoreHorizontal className="h-3.5 w-3.5" />
        </Button>

        {isOpen && (
          <div
            role="menu"
            className="absolute right-0 top-6 z-40 w-48 rounded-xl border border-[var(--cv-border)] bg-[var(--cv-surface)] p-1 shadow-lg"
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
                className="h-auto w-full justify-start gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-normal text-[var(--cv-ink)] hover:bg-[var(--cv-surface-tonal)]"
              >
                <Pencil className="h-3.5 w-3.5 text-[var(--cv-ink-muted)]" />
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
              className="h-auto w-full justify-start gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-normal text-[var(--cv-ink)] hover:bg-[var(--cv-surface-tonal)]"
            >
              <Download className="h-3.5 w-3.5 text-[var(--cv-ink-muted)]" />
              <span>Export Markdown (.zip)</span>
            </Button>
            <div className="my-1 border-t border-[var(--cv-border)]" />
            <Button
              type="button"
              variant="ghost"
              size="xs"
              role="menuitem"
              onClick={() => {
                setOpenFolderMenu(null);
                onPruneFolderByClass(scope, 'thinking');
              }}
              className="h-auto w-full justify-start gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-normal text-[var(--cv-ink)] hover:bg-[var(--cv-surface-tonal)]"
            >
              <Scissors className="h-3.5 w-3.5 text-[var(--cv-ink-muted)]" />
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
              className="h-auto w-full justify-start gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-normal text-[var(--cv-ink)] hover:bg-[var(--cv-surface-tonal)]"
            >
              <Scissors className="h-3.5 w-3.5 text-[var(--cv-ink-muted)]" />
              <span>Delete tools in folder</span>
            </Button>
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

  const borderClass =
    railSide === 'left'
      ? 'border-r border-[var(--cv-border)]'
      : 'border-l border-[var(--cv-border)]';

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

  // Collapsed vertical rail
  if (!drawerExpanded) {
    return (
      <aside
        aria-label="Primary navigation"
        data-testid="sidebar-rail"
        className={`flex h-full w-14 shrink-0 flex-col items-center justify-between bg-[var(--cv-surface)] py-3 ${borderClass}`}
      >
        <div className="flex flex-col items-center gap-1.5">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={onToggleDrawer}
            aria-label="Expand sidebar"
            title="Expand sidebar"
            className="rounded-lg text-[var(--cv-ink-muted)] hover:bg-[var(--cv-surface-tonal)] hover:text-[var(--cv-ink)]"
          >
            {railSide === 'left' ? (
              <PanelLeft className="h-4 w-4" />
            ) : (
              <PanelRight className="h-4 w-4" />
            )}
          </Button>
          <div className="my-1 h-px w-6 bg-[var(--cv-border)]" />
          {ribbonItems.map((item) => {
            const Icon = item.icon;
            return (
              <Button
                key={item.id}
                type="button"
                variant="ghost"
                size="icon"
                onClick={item.onClick}
                aria-label={item.label}
                title={item.title}
                className={`rounded-lg ${
                  item.active
                    ? 'bg-[var(--cv-accent-container)] text-[var(--cv-accent-ink)]'
                    : 'text-[var(--cv-ink-muted)] hover:bg-[var(--cv-surface-tonal)] hover:text-[var(--cv-ink)]'
                }`}
              >
                <Icon className="h-4 w-4" />
              </Button>
            );
          })}
        </div>

        <div className="flex flex-col items-center gap-1.5">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={onOpenCommandPalette}
            aria-label="Command palette"
            title="Command palette (⌘K)"
            className="rounded-lg text-[var(--cv-ink-muted)] hover:bg-[var(--cv-surface-tonal)] hover:text-[var(--cv-ink)]"
          >
            <Command className="h-4 w-4" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={() => onSelectScreen('settings')}
            aria-label="Settings"
            title="Settings"
            className={`rounded-lg ${
              activeScreen === 'settings'
                ? 'bg-[var(--cv-accent-container)] text-[var(--cv-accent-ink)]'
                : 'text-[var(--cv-ink-muted)] hover:bg-[var(--cv-surface-tonal)] hover:text-[var(--cv-ink)]'
            }`}
          >
            <Settings className="h-4 w-4" />
          </Button>
        </div>
      </aside>
    );
  }

  return (
    <aside
      aria-label="Primary navigation"
      data-testid="sidebar-browser"
      className={`flex h-full w-[268px] shrink-0 flex-col bg-[var(--cv-surface)] ${borderClass}`}
    >
      {/* Top Bar: Clean wordmark + collapse */}
      <div className="flex h-12 shrink-0 items-center justify-between gap-2 px-3.5">
        <Button
          type="button"
          variant="ghost"
          size="xs"
          onClick={onOpenAllChats}
          className="h-auto px-0 font-display text-sm font-bold tracking-tight text-[var(--cv-ink)] hover:bg-transparent hover:text-[var(--cv-accent)]"
        >
          ChatVault
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          onClick={onToggleDrawer}
          aria-label="Collapse sidebar"
          title="Collapse sidebar"
          className="h-7 w-7 rounded-md text-[var(--cv-ink-subtle)] hover:bg-[var(--cv-surface-tonal)] hover:text-[var(--cv-ink)]"
        >
          {railSide === 'left' ? (
            <PanelLeft className="h-3.5 w-3.5" />
          ) : (
            <PanelRight className="h-3.5 w-3.5" />
          )}
        </Button>
      </div>

      {/* VS Code-style Ribbon Tab Bar */}
      <nav
        aria-label="Sidebar views"
        data-testid="sidebar-ribbon"
        className="grid shrink-0 grid-cols-5 border-t border-b border-[var(--cv-border)] bg-[var(--cv-surface-tonal)]/40"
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
                  ? 'bg-[var(--cv-surface)] text-[var(--cv-accent)]'
                  : 'text-[var(--cv-ink-muted)] hover:bg-[var(--cv-surface-tonal)] hover:text-[var(--cv-ink)]'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span className="truncate">{item.label}</span>
              {isSelected && (
                <span
                  aria-hidden="true"
                  className="absolute inset-x-0 bottom-0 h-0.5 bg-[var(--cv-accent)]"
                />
              )}
            </Button>
          );
        })}
      </nav>

      {/* Scrollable Body for Active Ribbon View (Sources | Tags | Lists) */}
      <div className="cv-scroll flex-1 overflow-y-auto px-2 py-3 space-y-3">
        {sidebarTab === 'sources' && (
          <section>
            <div className="flex items-center justify-between px-2.5 pb-1.5">
              <span className="text-[11px] font-medium text-[var(--cv-ink-subtle)]">
                Sources & Projects
              </span>
              <span className="font-mono text-[10px] tabular-nums text-[var(--cv-ink-subtle)]">
                {visibleChats.length}
              </span>
            </div>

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
                          ? 'bg-[var(--cv-accent-container)] text-[var(--cv-accent-ink)]'
                          : 'text-[var(--cv-ink-muted)] hover:bg-[var(--cv-surface-tonal)] hover:text-[var(--cv-ink)]'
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
                      <span className="flex shrink-0 items-center gap-1 font-mono text-[10px] text-[var(--cv-ink-subtle)]">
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
                    <div className="group flex items-center justify-between gap-1 rounded-md px-2 py-1.5 text-xs font-medium text-[var(--cv-ink-muted)] hover:bg-[var(--cv-surface-tonal)] hover:text-[var(--cv-ink)]">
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
                        <span className="font-mono text-[10px] tabular-nums text-[var(--cv-ink-subtle)]">
                          {prov.total}
                        </span>
                      </div>
                    </div>

                    {provOpen && (
                      <div className="ml-3 space-y-0.5 border-l border-[var(--cv-border)] pl-2">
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
                                isDropping ? 'bg-[var(--cv-accent-container)]/70' : ''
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
                                  className="my-0.5 h-auto w-full rounded border border-[var(--cv-accent)] bg-[var(--cv-surface)] px-2 py-1 text-xs text-[var(--cv-ink)] focus:outline-none"
                                />
                              ) : (
                                <div className="group flex items-center justify-between gap-1 rounded-md px-1.5 py-1 text-xs text-[var(--cv-ink-muted)] hover:bg-[var(--cv-surface-tonal)] hover:text-[var(--cv-ink)]">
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
                                      <FolderOpen className="h-3.5 w-3.5 shrink-0 text-[var(--cv-accent)]" />
                                    ) : (
                                      <Folder className="h-3.5 w-3.5 shrink-0 text-[var(--cv-ink-subtle)]" />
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
                                            ? 'bg-[var(--cv-accent-container)] text-[var(--cv-accent-ink)] font-medium'
                                            : 'text-[var(--cv-ink)] hover:bg-[var(--cv-surface-tonal)]'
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
                                            className="rounded p-1 text-[var(--cv-ink-subtle)] opacity-0 hover:bg-[var(--cv-danger-bg)] hover:text-[var(--cv-danger)] group-hover/chat:opacity-100"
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
          </section>
        )}

        {sidebarTab === 'tags' && (
          <section>
            <div className="flex items-center justify-between px-2.5 pb-1.5">
              <span className="text-[11px] font-medium text-[var(--cv-ink-subtle)]">
                Labels (#tags)
              </span>
              <span className="font-mono text-[10px] tabular-nums text-[var(--cv-ink-subtle)]">
                {tagTree.length}
              </span>
            </div>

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
                      isDropping ? 'bg-[var(--cv-accent-container)]/70' : ''
                    }`}
                  >
                    <div className="group flex items-center justify-between gap-1 rounded-md px-2 py-1.5 text-xs font-medium text-[var(--cv-ink-muted)] hover:bg-[var(--cv-surface-tonal)] hover:text-[var(--cv-ink)]">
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
                        <Hash className="h-3 w-3 shrink-0 text-[var(--cv-accent)]" />
                        <span className="truncate font-mono">{group.tag}</span>
                      </Button>
                      <div className="flex items-center gap-1">
                        <Button
                          type="button"
                          variant="ghost"
                          size="xs"
                          onClick={() => onFilterByTag(group.tag)}
                          title={`Filter chats by #${group.tag}`}
                          className="h-auto rounded px-1 py-0 text-[10px] font-normal text-[var(--cv-accent)] opacity-0 hover:bg-transparent hover:underline group-hover:opacity-100"
                        >
                          Filter
                        </Button>
                        {renderFolderMenu(tagKey, {
                          tag: group.tag,
                          label: group.tag,
                        })}
                        <span className="font-mono text-[10px] tabular-nums text-[var(--cv-ink-subtle)]">
                          {group.chats.length}
                        </span>
                      </div>
                    </div>

                    {tagOpen && (
                      <div className="ml-4 space-y-0.5 border-l border-[var(--cv-border)] pl-2">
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
                                  ? 'bg-[var(--cv-accent-container)] text-[var(--cv-accent-ink)] font-medium'
                                  : 'text-[var(--cv-ink)] hover:bg-[var(--cv-surface-tonal)]'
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
                                  className="rounded p-1 text-[var(--cv-ink-subtle)] opacity-0 hover:bg-[var(--cv-danger-bg)] hover:text-[var(--cv-danger)] group-hover/chat:opacity-100"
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
          </section>
        )}

        {sidebarTab === 'lists' && (
          <div className="space-y-4">
            <section>
              <div className="flex items-center justify-between px-2.5 pb-1.5">
                <span className="text-[11px] font-medium text-[var(--cv-ink-subtle)]">
                  Smart Lists (saved searches)
                </span>
              </div>
              <div className="space-y-0.5">
                {smartWithCounts.map(({ list, count }) => (
                  <Button
                    key={list.smart_id}
                    type="button"
                    variant="ghost"
                    size="xs"
                    onClick={() => onApplySmartList(list)}
                    data-testid={`pinned-smart-${list.smart_id}`}
                    className="h-auto w-full justify-between gap-2 rounded-md px-2 py-1.5 text-left text-xs font-medium text-[var(--cv-ink)] hover:bg-[var(--cv-surface-tonal)]"
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <Filter className="h-3.5 w-3.5 shrink-0 text-[var(--cv-accent)]" />
                      <span className="truncate">{list.name}</span>
                    </span>
                    <span className="font-mono text-[10px] tabular-nums text-[var(--cv-ink-subtle)]">
                      {count}
                    </span>
                  </Button>
                ))}
              </div>
            </section>

            <section>
              <div className="flex items-center justify-between px-2.5 pb-1.5">
                <span className="text-[11px] font-medium text-[var(--cv-ink-subtle)]">
                  Manual Lists (collections)
                </span>
              </div>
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
                        className="h-auto w-full justify-between gap-2 rounded-md px-2 py-1.5 text-xs font-medium text-[var(--cv-ink-muted)] hover:bg-[var(--cv-surface-tonal)] hover:text-[var(--cv-ink)]"
                      >
                        <span className="flex min-w-0 items-center gap-1.5">
                          {listOpen ? (
                            <ChevronDown className="h-3.5 w-3.5 shrink-0" />
                          ) : (
                            <ChevronRight className="h-3.5 w-3.5 shrink-0" />
                          )}
                          {list.pinned ? (
                            <Pin className="h-3 w-3 shrink-0 text-[var(--cv-accent)]" />
                          ) : (
                            <Bookmark className="h-3 w-3 shrink-0" />
                          )}
                          <span className="truncate">{list.name}</span>
                        </span>
                        <span className="font-mono text-[10px] tabular-nums text-[var(--cv-ink-subtle)]">
                          {list.items.length}
                        </span>
                      </Button>

                      {listOpen && (
                        <div className="ml-4 space-y-0.5 border-l border-[var(--cv-border)] pl-2">
                          {list.items.length === 0 ? (
                            <div className="px-2 py-1 text-[11px] text-[var(--cv-ink-subtle)]">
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
                                className="h-auto w-full justify-start gap-2 rounded-md px-2 py-1 text-left text-xs font-normal text-[var(--cv-ink)] hover:bg-[var(--cv-surface-tonal)]"
                              >
                                {item.kind === 'message' ? (
                                  <MessageSquare className="h-3 w-3 shrink-0 text-[var(--cv-accent)]" />
                                ) : (
                                  <Circle className="h-2 w-2 shrink-0 text-[var(--cv-ink-subtle)]" />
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
            </section>
          </div>
        )}
      </div>

      {/* Bottom Docked Area: Settings + Command Palette trigger (⌘K) */}
      <div className="flex shrink-0 items-center gap-1 border-t border-[var(--cv-border)] p-2">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => onSelectScreen('settings')}
          data-testid="nav-settings"
          className={`h-auto flex-1 justify-start gap-2.5 rounded-lg px-2.5 py-2 text-xs font-medium ${
            activeScreen === 'settings'
              ? 'bg-[var(--cv-accent-container)] text-[var(--cv-accent-ink)]'
              : 'text-[var(--cv-ink-muted)] hover:bg-[var(--cv-surface-tonal)] hover:text-[var(--cv-ink)]'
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
          className="h-8 gap-1 px-2 font-mono text-[10px] text-[var(--cv-ink-subtle)] hover:bg-[var(--cv-surface-tonal)] hover:text-[var(--cv-ink)]"
        >
          <Command className="h-3 w-3" />
          <span>K</span>
        </Button>
      </div>
    </aside>
  );
}
