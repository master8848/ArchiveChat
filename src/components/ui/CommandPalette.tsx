import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bookmark,
  Filter,
  HardDrive,
  Hash,
  MessageSquare,
  Moon,
  Search,
  Settings,
  Sun,
  Terminal,
  Trash2,
  Upload,
} from 'lucide-react';
import type { Chat, SavedList, SettingsTabId, SmartList, ThemeMode } from '../../types/vault';
import { buildResumeCommand, SOURCE_LABELS } from '../../utils/format';

export function CommandPalette({
  open,
  chats,
  savedLists,
  smartLists,
  selectedChat,
  onClose,
  onOpenChat,
  onOpenAllChats,
  onApplySmartList,
  onOpenImport,
  onOpenLists,
  onOpenStorageSettings,
  onOpenSettingsTab,
  theme,
  onToggleTheme,
  onFilterByTag,
  onCopyResume,
}: {
  open: boolean;
  chats: Chat[];
  savedLists: SavedList[];
  smartLists: SmartList[];
  selectedChat: Chat | null;
  onClose: () => void;
  onOpenChat: (chatId: string) => void;
  onOpenAllChats: () => void;
  onApplySmartList: (list: SmartList) => void;
  onOpenImport: () => void;
  onOpenLists: () => void;
  onOpenStorageSettings: () => void;
  onOpenSettingsTab?: (tab: SettingsTabId) => void;
  theme?: ThemeMode;
  onToggleTheme?: () => void;
  onFilterByTag: (tag: string) => void;
  onCopyResume: (command: string) => void;
}) {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIndex(0);
      window.requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [open]);

  const items = useMemo(() => {
    const q = query.trim().toLowerCase();
    const out: {
      id: string;
      group: string;
      label: string;
      hint?: string;
      icon: typeof Search;
      onSelect: () => void;
    }[] = [];

    // Actions
    const actions = [
      {
        id: 'act-all',
        group: 'Actions',
        label: 'Search & view all chats',
        hint: '⌘⇧F',
        icon: Search,
        onSelect: () => {
          onOpenAllChats();
          onClose();
        },
      },
      {
        id: 'act-import',
        group: 'Actions',
        label: 'Import chats from provider or file…',
        hint: 'OpenCode, Codex, Claude Code, Pi',
        icon: Upload,
        onSelect: () => {
          onOpenImport();
          onClose();
        },
      },
      {
        id: 'act-lists',
        group: 'Actions',
        label: 'Open Lists & Smart Lists',
        hint: `${savedLists.length + smartLists.length} saved`,
        icon: Bookmark,
        onSelect: () => {
          onOpenLists();
          onClose();
        },
      },
      {
        id: 'act-storage',
        group: 'Settings',
        label: 'Storage & cleanup',
        hint: 'Settings',
        icon: HardDrive,
        onSelect: () => {
          onOpenStorageSettings();
          onClose();
        },
      },
    ];

    if (onOpenSettingsTab) {
      actions.push(
        {
          id: 'act-settings-general',
          group: 'Settings',
          label: 'General settings',
          hint: 'Theme, layout',
          icon: Settings,
          onSelect: () => {
            onOpenSettingsTab('general');
            onClose();
          },
        },
        {
          id: 'act-settings-trash',
          group: 'Settings',
          label: 'Trash & auto-clean',
          hint: 'Settings',
          icon: Trash2,
          onSelect: () => {
            onOpenSettingsTab('trash');
            onClose();
          },
        }
      );
    }

    if (onToggleTheme) {
      actions.push({
        id: 'act-theme',
        group: 'Settings',
        label: theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme',
        hint: 'Appearance',
        icon: theme === 'dark' ? Sun : Moon,
        onSelect: () => {
          onToggleTheme();
          onClose();
        },
      });
    }

    if (selectedChat) {
      actions.unshift({
        id: 'act-resume',
        group: 'Actions',
        label: 'Copy resume command for current chat',
        hint: SOURCE_LABELS[selectedChat.source],
        icon: Terminal,
        onSelect: () => {
          onCopyResume(buildResumeCommand(selectedChat));
          onClose();
        },
      });
    }

    for (const act of actions) {
      if (!q || act.label.toLowerCase().includes(q) || (act.hint ?? '').toLowerCase().includes(q)) {
        out.push(act);
      }
    }

    // Smart Lists
    for (const sl of smartLists) {
      if (!q || sl.name.toLowerCase().includes(q)) {
        out.push({
          id: `smart-${sl.smart_id}`,
          group: 'Smart Lists',
          label: sl.name,
          hint: 'Saved query',
          icon: Filter,
          onSelect: () => {
            onApplySmartList(sl);
            onClose();
          },
        });
      }
    }

    // Chats
    const visibleChats = chats.filter((c) => !c.trashed);
    const matchedChats = visibleChats
      .filter((c) => {
        if (!q) return true;
        return (
          c.title.toLowerCase().includes(q) ||
          c.project_name.toLowerCase().includes(q) ||
          SOURCE_LABELS[c.source].toLowerCase().includes(q) ||
          c.import_tags.some((t) => t.toLowerCase().includes(q))
        );
      })
      .slice(0, q ? 8 : 5);

    for (const chat of matchedChats) {
      out.push({
        id: `chat-${chat.chat_id}`,
        group: 'Chats',
        label: chat.title,
        hint: `${SOURCE_LABELS[chat.source]} · ${chat.project_name}`,
        icon: MessageSquare,
        onSelect: () => {
          onOpenChat(chat.chat_id);
          onClose();
        },
      });
    }

    // Tags
    const tagSet = new Set<string>();
    for (const c of visibleChats) {
      for (const t of c.import_tags) tagSet.add(t);
    }
    const matchedTags = Array.from(tagSet)
      .sort()
      .filter((t) => q && t.toLowerCase().includes(q))
      .slice(0, 5);

    for (const tag of matchedTags) {
      out.push({
        id: `tag-${tag}`,
        group: 'Tags (#labels)',
        label: `#${tag}`,
        hint: 'Filter chats',
        icon: Hash,
        onSelect: () => {
          onFilterByTag(tag);
          onClose();
        },
      });
    }

    return out;
  }, [
    query,
    chats,
    savedLists.length,
    smartLists,
    selectedChat,
    theme,
    onOpenAllChats,
    onOpenImport,
    onOpenLists,
    onOpenStorageSettings,
    onOpenSettingsTab,
    onToggleTheme,
    onApplySmartList,
    onOpenChat,
    onFilterByTag,
    onCopyResume,
    onClose,
  ]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  if (!open) return null;

  let lastGroup = '';

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/45 px-4 pt-[12vh]"
      role="dialog"
      aria-modal="true"
      aria-label="Command palette"
      data-testid="command-palette"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-xl overflow-hidden rounded-xl border border-[var(--cv-border)] bg-[var(--cv-surface)] shadow-2xl">
        <div className="flex items-center gap-2.5 border-b border-[var(--cv-border)] px-4 py-3">
          <Search className="h-4 w-4 shrink-0 text-[var(--cv-ink-subtle)]" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                onClose();
              } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                setActiveIndex((i) => Math.min(items.length - 1, i + 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setActiveIndex((i) => Math.max(0, i - 1));
              } else if (e.key === 'Enter' && items[activeIndex]) {
                e.preventDefault();
                items[activeIndex].onSelect();
              }
            }}
            placeholder="Run command, change settings, or jump to chat… (⌘⇧F to search chats)"
            aria-label="Command palette search"
            data-testid="command-palette-input"
            className="min-w-0 flex-1 bg-transparent text-sm text-[var(--cv-ink)] placeholder:text-[var(--cv-ink-subtle)] focus:outline-none"
          />
          <kbd className="rounded border border-[var(--cv-border)] bg-[var(--cv-surface-tonal)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--cv-ink-subtle)]">
            Esc
          </kbd>
        </div>

        <div className="cv-scroll max-h-80 overflow-y-auto p-1.5">
          {items.length === 0 ? (
            <div className="px-4 py-8 text-center text-xs text-[var(--cv-ink-subtle)]">
              No matching chats, tags, or actions.
            </div>
          ) : (
            items.map((item, idx) => {
              const Icon = item.icon;
              const active = idx === activeIndex;
              const showGroup = item.group !== lastGroup;
              lastGroup = item.group;
              return (
                <div key={item.id}>
                  {showGroup && (
                    <div className="px-3 pt-2 pb-1 text-[11px] font-medium text-[var(--cv-ink-subtle)]">
                      {item.group}
                    </div>
                  )}
                  <button
                    type="button"
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={item.onSelect}
                    className={`flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2 text-left text-xs transition-colors cursor-pointer ${
                      active
                        ? 'bg-[var(--cv-accent-container)] text-[var(--cv-accent-ink)]'
                        : 'text-[var(--cv-ink)] hover:bg-[var(--cv-surface-tonal)]'
                    }`}
                  >
                    <span className="flex min-w-0 items-center gap-2.5">
                      <Icon className="h-3.5 w-3.5 shrink-0 opacity-75" />
                      <span className="truncate font-medium">{item.label}</span>
                    </span>
                    {item.hint && (
                      <span
                        className={`shrink-0 truncate text-[11px] ${
                          active ? 'text-[var(--cv-accent-ink)]/75' : 'text-[var(--cv-ink-subtle)]'
                        }`}
                      >
                        {item.hint}
                      </span>
                    )}
                  </button>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
