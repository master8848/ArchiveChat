import { useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Circle,
  Folder,
  FolderOpen,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import type { Chat, SourcePlatform } from '../../types/vault';
import {
  formatBytes,
  formatShortDate,
  getChatByteTotals,
  SOURCE_LABELS,
} from '../../utils/format';
import { EmptyState } from '../ui/Primitives';

export function TrashScreen({
  chats,
  onRestoreChat,
  onPurgeChat,
  onEmptyTrash,
}: {
  chats: Chat[];
  onRestoreChat: (chatId: string) => void;
  onPurgeChat: (chat: Chat) => void;
  onEmptyTrash: () => void;
}) {
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const trashedChats = useMemo(() => chats.filter((c) => c.trashed), [chats]);

  const totalBytes = trashedChats.reduce(
    (sum, c) => sum + getChatByteTotals(c).compressed,
    0
  );

  const tree = useMemo(() => {
    const provMap = new Map<SourcePlatform, Map<string, Chat[]>>();
    for (const c of trashedChats) {
      let projMap = provMap.get(c.source);
      if (!projMap) {
        projMap = new Map();
        provMap.set(c.source, projMap);
      }
      const list = projMap.get(c.project_name) ?? [];
      list.push(c);
      projMap.set(c.project_name, list);
    }
    return Array.from(provMap.entries()).map(([source, projMap]) => ({
      source,
      label: SOURCE_LABELS[source],
      total: Array.from(projMap.values()).reduce((s, l) => s + l.length, 0),
      projects: Array.from(projMap.entries()).map(([name, list]) => ({
        name,
        chats: list,
      })),
    }));
  }, [trashedChats]);

  const toggle = (key: string) =>
    setCollapsed((prev) => ({ ...prev, [key]: !prev[key] }));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[var(--cv-border)] bg-[var(--cv-surface)] px-5 py-4">
        <div>
          <h2 className="font-display text-base font-semibold text-[var(--cv-ink)]">
            Trash
          </h2>
          <p className="mt-0.5 text-xs text-[var(--cv-ink-muted)]">
            Deleted chats stay organized by provider and project folder until restored or permanently removed.
          </p>
        </div>

        <div className="flex items-center gap-4">
          <div className="text-right">
            <div className="font-mono text-sm font-semibold tabular-nums text-[var(--cv-ink)]">
              {formatBytes(totalBytes)}
            </div>
            <div className="text-[11px] text-[var(--cv-ink-subtle)] tabular-nums">
              {trashedChats.length} {trashedChats.length === 1 ? 'chat' : 'chats'}
            </div>
          </div>

          {trashedChats.length > 0 && (
            <button
              type="button"
              onClick={onEmptyTrash}
              data-testid="trash-empty-btn"
              className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--cv-danger)] px-3.5 py-2 text-xs font-medium text-white hover:opacity-90 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Empty Trash</span>
            </button>
          )}
        </div>
      </div>

      {trashedChats.length === 0 ? (
        <EmptyState
          icon={<Trash2 className="h-5 w-5" />}
          title="Trash is empty"
          description="Deleted chats will appear here in their original folders so you can restore them anytime."
        />
      ) : (
        <div className="rounded-xl border border-[var(--cv-border)] bg-[var(--cv-surface)] p-3 space-y-1">
          {tree.map((prov) => {
            const provKey = `t-prov:${prov.source}`;
            const provOpen = !collapsed[provKey];

            return (
              <div key={prov.source}>
                <button
                  type="button"
                  onClick={() => toggle(provKey)}
                  className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-xs font-medium text-[var(--cv-ink-muted)] hover:bg-[var(--cv-surface-tonal)] hover:text-[var(--cv-ink)] cursor-pointer"
                >
                  <span className="flex items-center gap-2">
                    {provOpen ? (
                      <ChevronDown className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5" />
                    )}
                    <span>{prov.label}</span>
                  </span>
                  <span className="font-mono text-[11px] tabular-nums text-[var(--cv-ink-subtle)]">
                    {prov.total}
                  </span>
                </button>

                {provOpen && (
                  <div className="ml-4 space-y-1 border-l border-[var(--cv-border)] pl-3 py-1">
                    {prov.projects.map((proj) => {
                      const projKey = `t-proj:${prov.source}:${proj.name}`;
                      const projOpen = !collapsed[projKey];

                      return (
                        <div key={projKey}>
                          <button
                            type="button"
                            onClick={() => toggle(projKey)}
                            className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-xs font-medium text-[var(--cv-ink)] hover:bg-[var(--cv-surface-tonal)] cursor-pointer"
                          >
                            <span className="flex items-center gap-2">
                              {projOpen ? (
                                <FolderOpen className="h-3.5 w-3.5 text-[var(--cv-accent)]" />
                              ) : (
                                <Folder className="h-3.5 w-3.5 text-[var(--cv-ink-subtle)]" />
                              )}
                              <span>{proj.name}</span>
                            </span>
                            <span className="font-mono text-[10px] tabular-nums text-[var(--cv-ink-subtle)]">
                              {proj.chats.length}
                            </span>
                          </button>

                          {projOpen && (
                            <div className="ml-4 space-y-0.5 border-l border-[var(--cv-border)] pl-2 py-1">
                              {proj.chats.map((chat) => {
                                const totals = getChatByteTotals(chat);
                                return (
                                  <div
                                    key={chat.chat_id}
                                    className="group flex flex-wrap items-center justify-between gap-3 rounded-lg px-2.5 py-2 hover:bg-[var(--cv-surface-tonal)]/70 transition-colors"
                                  >
                                    <div className="flex min-w-0 items-center gap-2.5">
                                      <Circle className="h-2 w-2 shrink-0 text-[var(--cv-ink-subtle)]" />
                                      <div className="min-w-0">
                                        <div className="truncate text-sm font-medium text-[var(--cv-ink)]">
                                          {chat.title}
                                        </div>
                                        <div className="text-[11px] text-[var(--cv-ink-subtle)] tabular-nums">
                                          {chat.trashed_at
                                            ? `Deleted ${formatShortDate(chat.trashed_at)}`
                                            : 'Recently deleted'}{' '}
                                          · {formatBytes(totals.compressed)}
                                        </div>
                                      </div>
                                    </div>

                                    <div className="flex items-center gap-1.5 shrink-0">
                                      <button
                                        type="button"
                                        onClick={() => onRestoreChat(chat.chat_id)}
                                        data-testid={`trash-restore-${chat.chat_id}`}
                                        className="inline-flex items-center gap-1 rounded-md border border-[var(--cv-border)] bg-[var(--cv-surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--cv-ink)] hover:bg-[var(--cv-surface-tonal)] cursor-pointer"
                                      >
                                        <RotateCcw className="h-3 w-3" />
                                        <span>Restore</span>
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => onPurgeChat(chat)}
                                        data-testid={`trash-purge-${chat.chat_id}`}
                                        className="inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-medium text-[var(--cv-danger)] hover:bg-[var(--cv-danger-bg)] cursor-pointer"
                                      >
                                        <Trash2 className="h-3 w-3" />
                                        <span>Delete</span>
                                      </button>
                                    </div>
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
      )}
    </div>
  );
}
