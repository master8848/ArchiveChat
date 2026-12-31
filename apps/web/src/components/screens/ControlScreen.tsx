import { useMemo, useState } from 'react';
import {
  Folder,
  Layers,
  MessageSquare,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Undo2,
  X,
} from 'lucide-react';
import type { Project } from '../../types';
import type { Chat, SavedList, SavedListItem, SourcePlatform } from '../../types/vault';
import { decodeChatId } from '../../state/vault';
import {
  formatShortDate,
  SOURCE_LABELS,
} from '../../utils/format';
import { SourceIcon } from '../ui/source-icon';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { getChatSizeValue } from '../workspace/helpers';
import { formatBytes } from '../../utils/format';

export interface ControlScreenProps {
  chats: Chat[];
  projects: Project[];
  archiveList: SavedList;
  archiveListLoading?: boolean;
  onUnarchiveItem: (itemId: string) => void | Promise<void>;
  onUnarchiveChat?: (chatId: string) => void | Promise<void>;
  onOpenChat: (chatId: string, messageId?: string) => void;
}

function buildChatLookup(chats: Chat[]): Map<string, Chat> {
  const map = new Map<string, Chat>();
  for (const chat of chats) {
    if (chat.trashed) continue;
    map.set(chat.chat_id, chat);
    map.set(chat.source_session_id, chat);
    const decoded = decodeChatId(chat.chat_id).sessionId;
    if (decoded) map.set(decoded, chat);
  }
  return map;
}

function resolveChatForItem(item: SavedListItem, lookup: Map<string, Chat>): Chat | undefined {
  const direct = lookup.get(item.chat_id);
  if (direct) return direct;
  const decoded = decodeChatId(item.chat_id).sessionId;
  if (decoded) {
    const byDecoded = lookup.get(decoded);
    if (byDecoded) return byDecoded;
  }
  const separator = item.chat_id.indexOf('::');
  if (separator >= 0) {
    const rest = item.chat_id.slice(separator + 2);
    return lookup.get(rest);
  }
  for (const candidate of lookup.values()) {
    if (
      item.chat_id.endsWith(`::${candidate.chat_id}`) ||
      item.chat_id.endsWith(`::${candidate.source_session_id}`)
    ) {
      return candidate;
    }
  }
  return undefined;
}

interface FileRowModel {
  item: SavedListItem;
  chat?: Chat;
  title: string;
  subtitle: string;
  meta: string;
}

function normalizeQuery(value: string): string {
  return value.trim().toLowerCase();
}

function matchesQuery(query: string, ...parts: Array<string | undefined | null>): boolean {
  if (!query) return true;
  return parts.some((part) => (part ?? '').toLowerCase().includes(query));
}

function ArchiveSection({
  title,
  description,
  count,
  testId,
  children,
}: {
  title: string;
  description?: string;
  count: number;
  testId: string;
  children: React.ReactNode;
}) {
  return (
    <section
      data-testid={testId}
      className="rounded-xl border border-border bg-card p-4 shadow-xs"
    >
      <header className="mb-3 flex items-baseline justify-between gap-2">
        <div className="min-w-0">
          <h2 className="font-display text-sm font-semibold text-foreground">{title}</h2>
          {description && (
            <p className="mt-0.5 text-[11px] text-muted-foreground">{description}</p>
          )}
        </div>
        <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">
          {count}
        </span>
      </header>
      {children}
    </section>
  );
}

function UnarchiveButton({
  testId,
  onClick,
  label = 'Unarchive',
}: {
  testId: string;
  onClick: () => void;
  label?: string;
}) {
  return (
    <Button
      type="button"
      variant="outline"
      size="xs"
      data-testid={testId}
      onClick={onClick}
      className="h-7 shrink-0 gap-1.5 rounded-md px-2 text-[11px]"
    >
      {label === 'Restore' ? (
        <RotateCcw className="h-3 w-3" />
      ) : (
        <Undo2 className="h-3 w-3" />
      )}
      {label}
    </Button>
  );
}

function FileCard({
  row,
  onOpen,
  onUnarchive,
}: {
  row: FileRowModel;
  onOpen: () => void;
  onUnarchive: () => void;
}) {
  const { item, chat } = row;
  const sizeBytes = chat ? getChatSizeValue(chat) : 0;
  const isMessage = item.kind === 'message';
  return (
    <div
      role="listitem"
      data-testid={`control-file-${item.id}`}
      className="group flex min-w-0 flex-col rounded-xl border border-[var(--cv-border)] bg-[var(--cv-surface)] p-3.5 transition-colors hover:border-[var(--cv-border-strong)] hover:bg-[var(--cv-surface-tonal)]/30"
    >
      <div className="flex min-w-0 items-start gap-3">
        <span className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-[var(--cv-surface-tonal)] text-[var(--cv-ink-muted)]">
          {chat ? (
            <SourceIcon source={chat.source} className="h-3 w-3" />
          ) : (
            <MessageSquare className="h-3 w-3" />
          )}
        </span>
        <button
          type="button"
          onClick={onOpen}
          className="min-w-0 flex-1 text-left cursor-pointer"
        >
          <span className="line-clamp-2 block text-[13px] font-medium leading-snug text-[var(--cv-ink)] group-hover:text-[var(--cv-accent)]">
            {row.title}
          </span>
          {isMessage && (
            <span className="mt-1 inline-flex items-center gap-1 rounded bg-[var(--cv-surface-tonal)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--cv-ink-subtle)]">
              <MessageSquare className="h-2.5 w-2.5" />
              Message reference · {item.label}
            </span>
          )}
        </button>
        <UnarchiveButton testId={`control-unarchive-${item.id}`} onClick={onUnarchive} />
      </div>
      <div className="mt-2 flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 pl-8 text-[11px] text-[var(--cv-ink-subtle)] tabular-nums">
        {row.subtitle && <span>{row.subtitle}</span>}
        {row.meta && (
          <>
            <span aria-hidden="true">·</span>
            <span>{row.meta}</span>
          </>
        )}
        {sizeBytes > 0 && (
          <>
            <span aria-hidden="true">·</span>
            <span className="font-mono">{formatBytes(sizeBytes)}</span>
          </>
        )}
      </div>
    </div>
  );
}

function MarkCard({
  item,
  title,
  subtitle,
  icon,
  testId,
  onUnarchive,
}: {
  item: SavedListItem;
  title: string;
  subtitle: string;
  icon: React.ReactNode;
  testId: string;
  onUnarchive: () => void;
}) {
  const badge = item.kind === 'provider' ? 'Provider' : item.kind === 'folder' ? 'Folder' : 'Project';
  return (
    <div
      role="listitem"
      data-testid={testId}
      className="group flex min-w-0 items-center justify-between gap-3 rounded-xl border border-[var(--cv-border)] bg-[var(--cv-surface)] p-3.5 transition-colors hover:border-[var(--cv-border-strong)] hover:bg-[var(--cv-surface-tonal)]/30"
    >
      <span className="flex min-w-0 items-center gap-2.5">
        <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-[var(--cv-surface-tonal)] text-[var(--cv-ink-muted)]">
          {icon}
        </span>
        <span className="min-w-0">
          <span className="flex flex-wrap items-center gap-1.5">
            <span className="truncate text-[13px] font-medium text-[var(--cv-ink)]">{title}</span>
            <span className="rounded bg-[var(--cv-surface-tonal)] px-1.5 py-0.5 font-mono text-[10px] uppercase text-[var(--cv-ink-subtle)]">
              {badge}
            </span>
          </span>
          <span className="mt-0.5 block truncate font-mono text-[10px] text-[var(--cv-ink-subtle)]">
            {subtitle}
          </span>
        </span>
      </span>
      <UnarchiveButton testId={`control-unarchive-mark-${item.kind}:${item.chat_id}`} onClick={onUnarchive} />
    </div>
  );
}

interface MarkRowModel {
  item: SavedListItem;
  title: string;
  subtitle: string;
  icon: React.ReactNode;
  testId: string;
}

function useArchivedFileRows(
  archiveList: SavedList,
  chats: Chat[],
  chatLookup: Map<string, Chat>,
  normalizedQuery: string,
): FileRowModel[] {
  return useMemo<FileRowModel[]>(() => {
    const rows: FileRowModel[] = [];
    const seenChatIds = new Set<string>();
    for (const item of archiveList.items) {
      if (item.kind !== 'chat' && item.kind !== 'message') continue;
      const chat = resolveChatForItem(item, chatLookup);
      if (chat) seenChatIds.add(chat.chat_id);
      const title = chat?.title ?? item.label;
      const subtitle = chat
        ? [
            formatShortDate(chat.created_at),
            SOURCE_LABELS[chat.source],
            chat.project_name,
          ]
            .filter(Boolean)
            .join(' · ')
        : '';
      rows.push({ item, chat, title, subtitle, meta: '' });
    }
    // Legacy fallback: hidden chats not yet mirrored into the archive list.
    for (const chat of chats) {
      if (chat.trashed || !chat.hidden || seenChatIds.has(chat.chat_id)) continue;
      rows.push({
        item: {
          id: `hidden:${chat.chat_id}`,
          kind: 'chat',
          chat_id: chat.chat_id,
          label: chat.title,
          added_at: chat.updated_at ?? chat.created_at,
        },
        chat,
        title: chat.title,
        subtitle: [
          formatShortDate(chat.created_at),
          SOURCE_LABELS[chat.source],
          chat.project_name,
        ]
          .filter(Boolean)
          .join(' · '),
        meta: '',
      });
    }
    return rows.filter((row) =>
      matchesQuery(
        normalizedQuery,
        row.title,
        row.item.label,
        row.chat?.project_name,
        row.chat?.source,
        row.item.kind,
      ),
    );
  }, [archiveList.items, chatLookup, chats, normalizedQuery]);
}

function useArchivedMarkRows(
  archiveList: SavedList,
  normalizedQuery: string,
  projectById: Map<string, Project>,
): MarkRowModel[] {
  return useMemo(() => {
    const rows: MarkRowModel[] = [];
    for (const item of archiveList.items) {
      if (item.kind !== 'provider' && item.kind !== 'folder' && item.kind !== 'project') {
        continue;
      }
      if (item.kind === 'project') {
        const project = projectById.get(item.chat_id);
        const title = project?.name || item.chat_id;
        const subtitle = project?.worktree || item.chat_id;
        if (!matchesQuery(normalizedQuery, title, subtitle, item.chat_id, item.kind)) continue;
        rows.push({
          item,
          title,
          subtitle,
          icon: <Folder className="h-3 w-3" />,
          testId: `control-mark-${item.kind}:${item.chat_id}`,
        });
        continue;
      }
      if (item.kind === 'provider') {
        const label = SOURCE_LABELS[item.chat_id as SourcePlatform] ?? item.chat_id;
        if (!matchesQuery(normalizedQuery, label, item.chat_id, item.kind)) continue;
        rows.push({
          item,
          title: label,
          subtitle: item.chat_id,
          icon: <Layers className="h-3 w-3" />,
          testId: `control-mark-${item.kind}:${item.chat_id}`,
        });
        continue;
      }
      const [source, ...rest] = item.chat_id.split('::');
      const folderName = rest.join('::') || item.chat_id;
      const sourceLabel = SOURCE_LABELS[source as SourcePlatform] ?? source;
      if (!matchesQuery(normalizedQuery, folderName, sourceLabel, item.chat_id, item.kind)) {
        continue;
      }
      rows.push({
        item,
        title: folderName.trim() || 'No project',
        subtitle: `${sourceLabel} · ${item.chat_id}`,
        icon: <Folder className="h-3 w-3" />,
        testId: `control-mark-${item.kind}:${item.chat_id}`,
      });
    }
    return rows;
  }, [archiveList.items, normalizedQuery, projectById]);
}

export function ControlScreen({
  chats,
  projects,
  archiveList,
  archiveListLoading = false,
  onUnarchiveItem,
  onUnarchiveChat,
  onOpenChat,
}: ControlScreenProps) {
  const [query, setQuery] = useState('');
  const normalizedQuery = normalizeQuery(query);
  const chatLookup = useMemo(() => buildChatLookup(chats), [chats]);
  const projectById = useMemo(
    () => new Map(projects.map((project) => [project.id, project])),
    [projects],
  );

  const fileRows = useArchivedFileRows(archiveList, chats, chatLookup, normalizedQuery);
  const markRows = useArchivedMarkRows(archiveList, normalizedQuery, projectById);

  const totalItems = archiveList.items.length;
  const totalMatches = fileRows.length + markRows.length;

  return (
    <div
      data-testid="control-screen"
      className="min-h-full bg-[var(--cv-canvas)] px-6 py-8"
    >
      <div className="mx-auto w-full max-w-4xl space-y-5">
        <header className="flex items-center gap-2.5">
          <SlidersHorizontal className="h-5 w-5 text-foreground" />
          <div>
            <h1 className="font-display text-lg font-semibold text-foreground">Control</h1>
            <p className="text-xs text-muted-foreground">
              Archived files and archived projects. Unarchive anything to restore it.
            </p>
          </div>
        </header>

        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            type="text"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search archived files and projects…"
            data-testid="control-search-input"
            className="h-9 rounded-xl border-border bg-card pl-9 pr-9 text-xs"
          />
          {query && (
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label="Clear search"
              onClick={() => setQuery('')}
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md text-muted-foreground"
            >
              <X className="h-3.5 w-3.5" />
            </Button>
          )}
        </div>

        {archiveListLoading && totalItems === 0 && (
          <div
            data-testid="control-loading"
            className="rounded-xl border border-border bg-card px-4 py-8 text-center text-xs text-muted-foreground"
          >
            Loading archive…
          </div>
        )}

        {!archiveListLoading && totalItems === 0 && chats.every((chat) => !chat.hidden || chat.trashed) && (
          <div
            data-testid="control-empty"
            className="rounded-xl border border-border bg-card px-4 py-8 text-center text-xs text-muted-foreground"
          >
            No archived files or projects yet.
          </div>
        )}

        {totalItems > 0 && totalMatches === 0 && (
          <div
            data-testid="control-no-matches"
            className="rounded-xl border border-border bg-card px-4 py-8 text-center text-xs text-muted-foreground"
          >
            No archived items match “{query}”.
          </div>
        )}

        {fileRows.length > 0 && (
          <ArchiveSection
            title="Archived files"
            description="Archived chats and message references."
            count={fileRows.length}
            testId="control-section-files"
          >
            <div className="space-y-2.5" role="list">
              {fileRows.map((row) => {
                const legacy = row.item.id.startsWith('hidden:');
                const chatId = row.chat?.chat_id ?? row.item.chat_id;
                return (
                  <FileCard
                    key={row.item.id}
                    row={row}
                    onOpen={() => onOpenChat(chatId, row.item.message_id)}
                    onUnarchive={() => {
                      if (legacy) {
                        if (onUnarchiveChat) void onUnarchiveChat(chatId);
                        else void onUnarchiveItem(row.item.id);
                      } else {
                        void onUnarchiveItem(row.item.id);
                      }
                    }}
                  />
                );
              })}
            </div>
          </ArchiveSection>
        )}

        {markRows.length > 0 && (
          <ArchiveSection
            title="Archived projects"
            description="Archived providers, folders and vault projects."
            count={markRows.length}
            testId="control-section-projects"
          >
            <div className="space-y-2.5" role="list">
              {markRows.map((row) => (
                <MarkCard
                  key={row.item.id}
                  item={row.item}
                  title={row.title}
                  subtitle={row.subtitle}
                  icon={row.icon}
                  testId={row.testId}
                  onUnarchive={() => void onUnarchiveItem(row.item.id)}
                />
              ))}
            </div>
          </ArchiveSection>
        )}
      </div>
    </div>
  );
}
