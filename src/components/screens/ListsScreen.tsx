import { useMemo, useState } from 'react';
import { useForm } from '@tanstack/react-form';
import { useMutation, useQueries } from '@tanstack/react-query';
import {
  Bookmark,
  Circle,
  Download,
  Filter,
  MessageSquare,
  Pin,
  Plus,
  Scissors,
  Search,
  Trash2,
} from 'lucide-react';
import { downloadBlob, exportLibraryArchive } from '../../api/client';
import { evaluateSmartList } from '../../api/library';
import { decodeChatId } from '../../state/vault';
import type { Chat, SavedList, SmartList } from '../../types/vault';
import { formatFilterQuerySummary } from '../../utils/format';
import { EmptyState, SegmentedControl } from '../ui/Primitives';
import { Button } from '../ui/button';
import { Field, FieldError } from '../ui/field';
import { Input } from '../ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '../ui/popover';
import { validateListName } from '../../../shared/validation';
import { errorMessage, Notice } from '../library/shared';

type ListsTab = 'manual' | 'smart';

export function ListsScreen({
  chats,
  lists,
  smartLists,
  onCreateList,
  onTogglePinList,
  onDeleteList,
  onOpenItem,
  onRemoveItem,
  onDeleteThinkingInList,
  onDeleteToolsInList,
  onExportListMarkdown,
  onApplySmartList,
  onTogglePinSmartList,
  onDeleteSmartList,
  onDeleteThinkingInSmartList,
  onExportSmartListMarkdown,
}: {
  chats: Chat[];
  lists: SavedList[];
  smartLists: SmartList[];
  onCreateList: (name: string) => void;
  onTogglePinList: (listId: string) => void;
  onDeleteList: (listId: string, deleteChats?: boolean) => void;
  onOpenItem: (chatId: string, messageId?: string) => void;
  onRemoveItem: (listId: string, itemId: string) => void;
  onDeleteThinkingInList: (list: SavedList) => void;
  onDeleteToolsInList: (list: SavedList) => void;
  onExportListMarkdown: (list: SavedList) => void;
  onApplySmartList: (list: SmartList) => void;
  onTogglePinSmartList: (smartId: string) => void;
  onDeleteSmartList: (smartId: string) => void;
  onDeleteThinkingInSmartList: (list: SmartList, matchingIds: string[]) => void;
  onExportSmartListMarkdown: (list: SmartList, matchingIds: string[]) => void;
}) {
  const [tab, setTab] = useState<ListsTab>('manual');
  const [exportError, setExportError] = useState<string | null>(null);
  const listForm = useForm({
    defaultValues: { name: '' },
    onSubmit: ({ value }) => {
      const parsed = validateListName(value.name);
      if (!parsed.ok) return;
      onCreateList(parsed.value);
      listForm.reset();
    },
  });

  const nonTrashed = useMemo(() => chats.filter((c) => !c.trashed), [chats]);

  const exportMutation = useMutation({
    mutationFn: async (input: { label: string; chatIds: string[]; onDone: () => void }) => {
      const ids = Array.from(new Set(input.chatIds))
        .map((chatId) => {
          const chat = chats.find((c) => c.chat_id === chatId);
          return chat ? chat.source_session_id || chat.chat_id : chatId;
        })
        .filter(Boolean);
      const result = await exportLibraryArchive({
        format: 'md',
        profile: 'readable',
        includeSubagents: true,
        ...(ids.length ? { sessionIds: ids } : {}),
      });
      return { ...result, label: input.label, onDone: input.onDone };
    },
    onMutate: () => setExportError(null),
    onSuccess: (result) => {
      downloadBlob(result.blob, result.filename, result.blob.type);
      result.onDone();
    },
    onError: (err) => setExportError(errorMessage(err)),
  });

  const exportListMarkdown = (list: SavedList) => {
    exportMutation.mutate({
      label: list.name,
      chatIds: list.items.map((item) => item.chat_id),
      onDone: () => onExportListMarkdown(list),
    });
  };

  const exportSmartListMarkdown = (list: SmartList, matchingIds: string[]) => {
    exportMutation.mutate({
      label: list.name,
      chatIds: matchingIds,
      onDone: () => onExportSmartListMarkdown(list, matchingIds),
    });
  };

  const sorted = useMemo(
    () => [...lists].sort((a, b) => Number(b.pinned) - Number(a.pinned)),
    [lists]
  );

  const smartQueries = useQueries({
    queries: smartLists.map((list) => ({
      queryKey: [
        'smart-list-eval',
        list.smart_id,
        list.tokens,
        list.freeText,
        list.tagMatchMode,
      ],
      queryFn: () => evaluateSmartList(list.smart_id),
      staleTime: 15_000,
      retry: 0,
    })),
  });

  const smartWithMatches = useMemo(() => {
    const bySession = new Map<string, Chat>();
    for (const chat of nonTrashed) {
      bySession.set(chat.source_session_id, chat);
      bySession.set(decodeChatId(chat.chat_id).sessionId, chat);
    }
    const evalBySmartId = new Map<string, (typeof smartQueries)[number]>();
    smartLists.forEach((list, index) => {
      if (smartQueries[index]) evalBySmartId.set(list.smart_id, smartQueries[index]);
    });
    return [...smartLists]
      .sort((a, b) => Number(b.pinned) - Number(a.pinned))
      .map((list) => {
        const query = evalBySmartId.get(list.smart_id);
        const matched = new Map<string, Chat>();
        for (const hit of query?.data?.hits ?? []) {
          const chat =
            bySession.get(hit.sessionId) ??
            (hit.logicalId ? bySession.get(hit.logicalId) : undefined);
          if (chat) matched.set(chat.chat_id, chat);
        }
        return {
          list,
          matching: Array.from(matched.values()),
          loading: query?.isLoading ?? false,
        };
      });
  }, [smartLists, nonTrashed, smartQueries]);

  return (
    <div className="mx-auto max-w-[1220px] space-y-6 p-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <h2 className="font-display text-lg font-semibold text-[var(--cv-ink)]">
            Lists
          </h2>
          <p className="text-xs text-[var(--cv-ink-muted)]">
            Manual bookmarks and live smart lists saved from your search filters.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <SegmentedControl<ListsTab>
            ariaLabel="List type"
            testId="lists-type-toggle"
            value={tab}
            onChange={setTab}
            options={[
              { value: 'manual', label: `Manual (${lists.length})` },
              { value: 'smart', label: `Smart (${smartLists.length})` },
            ]}
          />

          {tab === 'manual' && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                listForm.handleSubmit();
              }}
              className="flex items-start gap-2"
            >
              <listForm.Field
                name="name"
                validators={{
                  onChange: ({ value }) => {
                    if (!value.trim()) return undefined;
                    const parsed = validateListName(value);
                    return parsed.ok ? undefined : parsed.error;
                  },
                }}
              >
                {(field) => (
                  <Field
                    data-invalid={field.state.meta.errors.length > 0}
                    className="w-48 gap-1"
                  >
                    <Input
                      type="text"
                      value={field.state.value}
                      onChange={(e) => field.handleChange(e.target.value)}
                      onBlur={field.handleBlur}
                      placeholder="New list name…"
                      aria-label="New list name"
                      aria-invalid={field.state.meta.errors.length > 0}
                      data-testid="lists-new-input"
                    />
                    <FieldError
                      errors={field.state.meta.errors.map((error) => ({
                        message:
                          typeof error === 'string'
                            ? error
                            : error
                              ? String(error)
                              : undefined,
                      }))}
                    />
                  </Field>
                )}
              </listForm.Field>
              <Button
                type="submit"
                data-testid="lists-create-btn"
                className="bg-[var(--cv-accent)] text-white hover:bg-[var(--cv-accent-hover)]"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Create list</span>
              </Button>
            </form>
          )}
        </div>
      </div>

      {exportError && <Notice>{exportError}</Notice>}

      {tab === 'manual' ? (
        sorted.length === 0 ? (
          <EmptyState
            icon={<Bookmark className="h-5 w-5" />}
            title="No lists yet"
            description="Create a list above, or use the three-dot menu on any message in a chat to save a message reference or whole conversation."
          />
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {sorted.map((list) => (
              <div
                key={list.list_id}
                data-testid={`list-card-${list.list_id}`}
                className="flex flex-col rounded-xl border border-[var(--cv-border)] bg-[var(--cv-surface)] p-5 space-y-4"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <h3 className="truncate font-display text-sm font-semibold text-[var(--cv-ink)]">
                        {list.name}
                      </h3>
                      {list.pinned && (
                        <Pin className="h-3.5 w-3.5 shrink-0 text-[var(--cv-accent)]" />
                      )}
                    </div>
                    <div className="mt-0.5 text-[11px] text-[var(--cv-ink-subtle)] tabular-nums">
                      {list.items.length} {list.items.length === 1 ? 'item' : 'items'}
                      {list.pinned ? ' · Pinned in sidebar' : ''}
                    </div>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      onClick={() => onTogglePinList(list.list_id)}
                      title={list.pinned ? 'Unpin list' : 'Pin list to sidebar'}
                      aria-label={list.pinned ? `Unpin ${list.name}` : `Pin ${list.name}`}
                      className={`p-1.5 ${
                        list.pinned
                          ? 'bg-[var(--cv-accent-container)] text-[var(--cv-accent-ink)]'
                          : 'text-[var(--cv-ink-subtle)] hover:bg-[var(--cv-surface-tonal)] hover:text-[var(--cv-ink)]'
                      }`}
                    >
                      <Pin className="h-3.5 w-3.5" />
                    </Button>
                    <Popover>
                      <PopoverTrigger asChild>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-xs"
                          title="Delete list"
                          aria-label={`Delete ${list.name}`}
                          className="p-1.5 text-[var(--cv-ink-subtle)] hover:bg-[var(--cv-danger-bg)] hover:text-[var(--cv-danger)]"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </PopoverTrigger>
                      <PopoverContent align="end" className="w-44 p-1">
                        <Button
                          type="button"
                          variant="ghost"
                          size="xs"
                          role="menuitem"
                          onClick={() => onDeleteList(list.list_id, false)}
                          className="h-auto w-full justify-start gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-normal"
                        >
                          <span>Delete list only</span>
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="xs"
                          role="menuitem"
                          onClick={() => onDeleteList(list.list_id, true)}
                          className="h-auto w-full justify-start gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-normal text-[var(--cv-danger)] hover:text-[var(--cv-danger)]"
                        >
                          <span>Delete list and chats</span>
                        </Button>
                      </PopoverContent>
                    </Popover>
                  </div>
                </div>

                {list.items.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-[var(--cv-border)] px-3 py-5 text-center text-xs text-[var(--cv-ink-subtle)]">
                    No saved items yet
                  </div>
                ) : (
                  <div className="divide-y divide-[var(--cv-border)] border-t border-b border-[var(--cv-border)] flex-1">
                    {list.items.map((item) => (
                      <div
                        key={item.id}
                        className="group flex items-center justify-between gap-2 py-2"
                      >
                        <Button
                          type="button"
                          variant="ghost"
                          size="xs"
                          onClick={() => onOpenItem(item.chat_id, item.message_id)}
                          className="h-auto min-w-0 flex-1 justify-start gap-2 px-0 text-left text-xs font-normal text-[var(--cv-ink)] hover:bg-transparent hover:text-[var(--cv-accent)]"
                        >
                          {item.kind === 'message' ? (
                            <MessageSquare className="h-3.5 w-3.5 shrink-0 text-[var(--cv-accent)]" />
                          ) : (
                            <Circle className="h-2.5 w-2.5 shrink-0 text-[var(--cv-ink-subtle)]" />
                          )}
                          <span className="truncate">{item.label}</span>
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-xs"
                          onClick={() => onRemoveItem(list.list_id, item.id)}
                          aria-label={`Remove ${item.label}`}
                          className="rounded p-0.5 opacity-0 group-hover:opacity-100 text-[var(--cv-ink-subtle)] hover:bg-transparent hover:text-[var(--cv-danger)]"
                        >
                          <Trash2 className="h-3 w-3" />
                        </Button>
                      </div>
                    ))}
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    disabled={list.items.length === 0}
                    onClick={() => onDeleteThinkingInList(list)}
                    className="gap-1 px-2.5 py-1 text-[11px] text-[var(--cv-ink-muted)] hover:bg-[var(--cv-surface-tonal)] hover:text-[var(--cv-ink)]"
                  >
                    <Scissors className="h-3 w-3" />
                    <span>Delete thinking</span>
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    disabled={list.items.length === 0}
                    onClick={() => onDeleteToolsInList(list)}
                    className="gap-1 px-2.5 py-1 text-[11px] text-[var(--cv-ink-muted)] hover:bg-[var(--cv-surface-tonal)] hover:text-[var(--cv-ink)]"
                  >
                    <Scissors className="h-3 w-3" />
                    <span>Delete tools</span>
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    disabled={list.items.length === 0 || exportMutation.isPending}
                    onClick={() => exportListMarkdown(list)}
                    title="Export list as Markdown"
                    data-testid={`list-export-${list.list_id}`}
                    className="ml-auto gap-1 px-2.5 py-1 text-[11px] text-[var(--cv-ink)] hover:bg-[var(--cv-surface-tonal)]"
                  >
                    <Download className="h-3 w-3" />
                    <span>{exportMutation.isPending ? 'Exporting…' : 'Markdown (.md)'}</span>
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )
      ) : smartWithMatches.length === 0 ? (
        <EmptyState
          icon={<Filter className="h-5 w-5" />}
          title="No smart lists yet"
          description="Apply any tag, date, source, or text filter in Search / All chats, then click 'Save as smart list'."
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {smartWithMatches.map(({ list, matching }) => {
            const matchingIds = matching.map((c) => c.chat_id);
            return (
              <div
                key={list.smart_id}
                data-testid={`smart-list-card-${list.smart_id}`}
                className="flex flex-col rounded-xl border border-[var(--cv-border)] bg-[var(--cv-surface)] p-5 space-y-4"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <Filter className="h-3.5 w-3.5 shrink-0 text-[var(--cv-accent)]" />
                      <h3 className="truncate font-display text-sm font-semibold text-[var(--cv-ink)]">
                        {list.name}
                      </h3>
                    </div>
                    <div className="mt-1 text-[11px] text-[var(--cv-ink-subtle)] tabular-nums">
                      {matching.length} matching {matching.length === 1 ? 'chat' : 'chats'}
                      {list.pinned ? ' · Pinned' : ''}
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      onClick={() => onTogglePinSmartList(list.smart_id)}
                      title={list.pinned ? 'Unpin smart list' : 'Pin smart list to sidebar'}
                      className={`p-1.5 ${
                        list.pinned
                          ? 'bg-[var(--cv-accent-container)] text-[var(--cv-accent-ink)]'
                          : 'text-[var(--cv-ink-subtle)] hover:bg-[var(--cv-surface-tonal)] hover:text-[var(--cv-ink)]'
                      }`}
                    >
                      <Pin className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      onClick={() => onDeleteSmartList(list.smart_id)}
                      title="Delete smart list"
                      className="p-1.5 text-[var(--cv-ink-subtle)] hover:bg-[var(--cv-danger-bg)] hover:text-[var(--cv-danger)]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>

                <div className="rounded-lg bg-[var(--cv-surface-tonal)]/70 px-3 py-2 font-mono text-[11px] text-[var(--cv-ink-muted)] break-words">
                  {formatFilterQuerySummary(list.tokens, list.freeText, list.tagMatchMode)}
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1 mt-auto">
                  <Button
                    type="button"
                    size="xs"
                    onClick={() => onApplySmartList(list)}
                    className="gap-1 px-2.5 py-1 text-[11px] hover:bg-[var(--cv-accent-hover)]"
                  >
                    <Search className="h-3 w-3" />
                    <span>Open in search</span>
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    disabled={matchingIds.length === 0}
                    onClick={() => onDeleteThinkingInSmartList(list, matchingIds)}
                    className="gap-1 px-2.5 py-1 text-[11px] text-[var(--cv-ink-muted)] hover:bg-[var(--cv-surface-tonal)] hover:text-[var(--cv-ink)]"
                  >
                    <Scissors className="h-3 w-3" />
                    <span>Delete thinking</span>
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    disabled={matchingIds.length === 0 || exportMutation.isPending}
                    onClick={() => exportSmartListMarkdown(list, matchingIds)}
                    className="ml-auto gap-1 px-2.5 py-1 text-[11px] text-[var(--cv-ink)] hover:bg-[var(--cv-surface-tonal)]"
                  >
                    <Download className="h-3 w-3" />
                    <span>{exportMutation.isPending ? '…' : '.md'}</span>
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
