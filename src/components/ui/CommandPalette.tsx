import { useEffect, useMemo, useState } from 'react';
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
  Upload,
} from 'lucide-react';
import type {
  Chat,
  SavedList,
  SettingsTabId,
  SmartList,
  SourcePlatform,
  ThemeMode,
} from '../../types/vault';
import { SOURCE_LABELS } from '../../utils/format';
import { useDebouncedValue } from '../../utils/debounce';
import { Command, CommandGroup, CommandInput, CommandItem, CommandList } from './command';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from './dialog';
import { SourceIcon } from './source-icon';

type PaletteItem = {
  id: string;
  group: string;
  label: string;
  hint?: string;
  icon: typeof Search;
  source?: SourcePlatform;
  onSelect: () => void;
};

type CommandPaletteProps = {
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
};

function buildActionItems({
  savedLists,
  smartLists,
  selectedChat,
  onClose,
  onOpenAllChats,
  onOpenImport,
  onOpenLists,
  onOpenStorageSettings,
  onOpenSettingsTab,
  theme,
  onToggleTheme,
}: Pick<
  CommandPaletteProps,
  | 'savedLists'
  | 'smartLists'
  | 'selectedChat'
  | 'onClose'
  | 'onOpenAllChats'
  | 'onOpenImport'
  | 'onOpenLists'
  | 'onOpenStorageSettings'
  | 'onOpenSettingsTab'
  | 'theme'
  | 'onToggleTheme'
>): PaletteItem[] {
  const actions: PaletteItem[] = [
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
      label: 'Open Lists',
      hint: `${savedLists.length} ${savedLists.length === 1 ? 'list' : 'lists'} · ${smartLists.length} saved ${smartLists.length === 1 ? 'search' : 'searches'}`,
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
    actions.push({
      id: 'act-settings-general',
      group: 'Settings',
      label: 'General settings',
      hint: 'Theme, layout',
      icon: Settings,
      onSelect: () => {
        onOpenSettingsTab('general');
        onClose();
      },
    });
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

  return actions;
}

function buildPaletteItems(
  props: CommandPaletteProps,
  query: string,
): PaletteItem[] {
  const { chats, smartLists, onClose, onApplySmartList, onOpenChat, onFilterByTag } = props;
  const q = query.trim().toLowerCase();
  const out: PaletteItem[] = [];

  for (const act of buildActionItems(props)) {
    if (!q || act.label.toLowerCase().includes(q) || (act.hint ?? '').toLowerCase().includes(q)) {
      out.push(act);
    }
  }

  for (const sl of smartLists) {
    if (!q || sl.name.toLowerCase().includes(q)) {
      out.push({
        id: `smart-${sl.smart_id}`,
        group: 'Saved searches',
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
      source: chat.source,
      onSelect: () => {
        onOpenChat(chat.chat_id);
        onClose();
      },
    });
  }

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
}

function groupPaletteItems(items: PaletteItem[]): { name: string; items: PaletteItem[] }[] {
  const groups: { name: string; items: PaletteItem[] }[] = [];
  for (const item of items) {
    const last = groups[groups.length - 1];
    if (last && last.name === item.group) {
      last.items.push(item);
    } else {
      groups.push({ name: item.group, items: [item] });
    }
  }
  return groups;
}

function CommandPaletteResults({
  items,
  groups,
}: {
  items: PaletteItem[];
  groups: { name: string; items: PaletteItem[] }[];
}) {
  return (
    <CommandList className="cv-scroll max-h-80 overflow-y-auto p-1.5">
      {items.length === 0 ? (
        <div className="px-4 py-8 text-center text-xs text-[var(--cv-ink-subtle)]">
          No matching chats, tags, or actions.
        </div>
      ) : (
        groups.map((group) => (
          <CommandGroup
            key={group.name}
            heading={group.name}
            className="p-0 text-[var(--cv-ink-subtle)] [&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:pt-2 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:font-medium"
          >
            {group.items.map((item) => {
              const Icon = item.icon;
              return (
                <CommandItem
                  key={item.id}
                  value={item.id}
                  onSelect={item.onSelect}
                  className="group flex w-full cursor-pointer items-center justify-between gap-3 rounded-lg px-3 py-2 text-left text-xs text-[var(--cv-ink)] transition-colors data-[selected=true]:bg-[var(--cv-accent-container)] data-[selected=true]:text-[var(--cv-accent-ink)]"
                >
                  <span className="flex min-w-0 items-center gap-2.5">
                    {item.source ? (
                      <SourceIcon source={item.source} className="h-3.5 w-3.5 shrink-0" />
                    ) : (
                      <Icon className="h-3.5 w-3.5 shrink-0 opacity-75" />
                    )}
                    <span className="truncate font-medium">{item.label}</span>
                  </span>
                  {item.hint && (
                    <span className="shrink-0 truncate text-[11px] text-[var(--cv-ink-subtle)] group-data-[selected=true]:text-[var(--cv-accent-ink)]/75">
                      {item.hint}
                    </span>
                  )}
                </CommandItem>
              );
            })}
          </CommandGroup>
        ))
      )}
    </CommandList>
  );
}

export function CommandPalette(props: CommandPaletteProps) {
  const { open, onClose } = props;
  const [query, setQuery] = useState('');
  const [activeValue, setActiveValue] = useState('');

  useEffect(() => {
    if (open) {
      setQuery('');
      setActiveValue('');
    }
  }, [open]);

  const debouncedQuery = useDebouncedValue(query, 200);
  const activeQuery = query.trim() ? debouncedQuery : '';
  const items = useMemo(() => buildPaletteItems(props, activeQuery), [props, activeQuery]);
  const groups = useMemo(() => groupPaletteItems(items), [items]);
  const selectedValue = items.some((item) => item.id === activeValue)
    ? activeValue
    : (items[0]?.id ?? '');

  if (!open) return null;

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose();
      }}
    >
      <DialogContent
        showCloseButton={false}
        aria-label="Command palette"
        data-testid="command-palette"
        className="top-[12vh] max-w-xl translate-y-0 gap-0 overflow-hidden rounded-xl border border-[var(--cv-border)] bg-[var(--cv-surface)] p-0 shadow-2xl sm:max-w-xl"
      >
        <DialogHeader className="sr-only">
          <DialogTitle>Command palette</DialogTitle>
          <DialogDescription>Search for a command to run.</DialogDescription>
        </DialogHeader>
        <Command
          shouldFilter={false}
          value={selectedValue}
          onValueChange={setActiveValue}
          className="bg-[var(--cv-surface)] text-[var(--cv-ink)] [&_[data-slot=command-input-wrapper]]:h-auto [&_[data-slot=command-input-wrapper]]:gap-2.5 [&_[data-slot=command-input-wrapper]]:border-[var(--cv-border)] [&_[data-slot=command-input-wrapper]]:px-4 [&_[data-slot=command-input-wrapper]]:py-3"
        >
          <div className="relative">
            <CommandInput
              autoFocus
              value={query}
              onValueChange={(nextQuery) => {
                setQuery(nextQuery);
                setActiveValue('');
              }}
              placeholder="Run command, change settings, or jump to chat… (⌘⇧F to search chats)"
              aria-label="Command palette search"
              data-testid="command-palette-input"
              className="h-auto py-0 text-sm text-[var(--cv-ink)] placeholder:text-[var(--cv-ink-subtle)] focus:outline-none"
            />
            <kbd className="pointer-events-none absolute top-1/2 right-4 -translate-y-1/2 rounded border border-[var(--cv-border)] bg-[var(--cv-surface-tonal)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--cv-ink-subtle)]">
              Esc
            </kbd>
          </div>
          <CommandPaletteResults items={items} groups={groups} />
        </Command>
      </DialogContent>
    </Dialog>
  );
}
