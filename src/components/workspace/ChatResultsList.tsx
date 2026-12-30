import { useRef, type RefObject } from 'react';
import { Archive, Scissors } from 'lucide-react';
import { useVirtualizer } from '@tanstack/react-virtual';
import type {
  Chat,
  ParsedFilterToken,
  SearchRole,
  SearchScope,
  SortOption,
  TagMatchMode,
} from '../../types/vault';
import { FilterToolbar } from '../ui/FilterToolbar';
import { EmptyState } from '../ui/Primitives';
import { Button } from '../ui/button';
import { Checkbox } from '../ui/checkbox';
import { Label } from '../ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select';
import { ChatResultRow } from './ChatResultRow';
import { getSearchScopeLabel } from './helpers';
import type { RemoteSearch, WorkspaceResultRow } from './types';

const MOVE_TARGET_PLACEHOLDER = '__move_target_placeholder__';

export interface ChatResultsListProps {
  chats: Chat[];
  results: WorkspaceResultRow[];
  tokens: ParsedFilterToken[];
  freeText: string;
  tagMatchMode: TagMatchMode;
  searchScope: SearchScope;
  searchRole: SearchRole;
  sortBy: SortOption;
  focusSearchToken?: number;
  onChangeTokens: (next: ParsedFilterToken[]) => void;
  onChangeFreeText: (next: string) => void;
  onChangeTagMatchMode: (next: TagMatchMode) => void;
  onChangeSearchScope: (next: SearchScope) => void;
  onChangeSearchRole: (next: SearchRole) => void;
  onChangeSortBy: (next: SortOption) => void;
  onSaveSmartList: (name: string) => void;
  selectedIds: string[];
  moveTarget: string;
  onChangeSelectedIds: (ids: string[]) => void;
  onChangeMoveTarget: (value: string) => void;
  openRowMenuId: string | null;
  onChangeOpenRowMenuId: (id: string | null) => void;
  openExportRowId: string | null;
  onChangeOpenExportRowId: (id: string | null) => void;
  rowMenuRef: RefObject<HTMLDivElement | null>;
  exportMenuRef: RefObject<HTMLDivElement | null>;
  remoteSearch?: RemoteSearch | null;
  onSelectChat: (chatId: string, messageId?: string) => void;
  onOpenChatWithDetails: (chatId: string) => void;
  onToggleHidden: (chatId: string) => void;
  onMoveChatsToProject: (chatIds: string[], projectName: string) => void;
  onPruneChatsByClass?: (
    chatIds: string[],
    targetClass: 'thinking' | 'tool_call' | 'tool_output' | 'all_tools'
  ) => void;
  onExportChat: (chat: Chat, format: 'bin' | 'markdown_zip') => void;
  onCopyText: (text: string, label: string) => void;
  onOpenImport: () => void;
  onDeleteChat?: (chatId: string) => void;
}

export function ChatResultsList({
  chats,
  results,
  tokens,
  freeText,
  tagMatchMode,
  searchScope,
  searchRole,
  sortBy,
  focusSearchToken,
  onChangeTokens,
  onChangeFreeText,
  onChangeTagMatchMode,
  onChangeSearchScope,
  onChangeSearchRole,
  onChangeSortBy,
  onSaveSmartList,
  selectedIds,
  moveTarget,
  onChangeSelectedIds,
  onChangeMoveTarget,
  openRowMenuId,
  onChangeOpenRowMenuId,
  openExportRowId,
  onChangeOpenExportRowId,
  rowMenuRef,
  exportMenuRef,
  remoteSearch,
  onSelectChat,
  onOpenChatWithDetails,
  onToggleHidden,
  onMoveChatsToProject,
  onPruneChatsByClass,
  onExportChat,
  onCopyText,
  onOpenImport,
  onDeleteChat,
}: ChatResultsListProps) {
  const listScrollRef = useRef<HTMLDivElement | null>(null);
  const rowVirtualizer = useVirtualizer({
    count: results.length,
    getScrollElement: () => listScrollRef.current,
    estimateSize: () => 112,
    overscan: 8,
    initialRect: { width: 0, height: 720 },
    getItemKey: (index) => results[index]?.chat.chat_id ?? index,
  });
  const virtualRows = rowVirtualizer.getVirtualItems();
  const isVirtualized = virtualRows.length > 0;
  const renderRows = isVirtualized
    ? virtualRows.map((row) => ({
        index: row.index,
        start: row.start,
      }))
    : results.map((result, index) => ({
        index,
        start: 0,
      }));

  const availableProjects = (() => {
    const s = new Set<string>();
    chats.forEach((c) => s.add(c.project_name));
    return Array.from(s).sort();
  })();

  const remoteSearchActive = Boolean(remoteSearch?.active);

  const handleAddToken = (tok: ParsedFilterToken) => {
    if (tokens.some((t) => t.key === tok.key && t.value === tok.value)) return;
    onChangeTokens([...tokens, tok]);
  };

  const handleRemoveTokenByMatch = (
    key: ParsedFilterToken['key'],
    value: string
  ) => {
    onChangeTokens(tokens.filter((t) => !(t.key === key && t.value === value)));
  };

  const handleSetDateTokens = (after?: string, before?: string) => {
    const base = tokens.filter((t) => t.key !== 'after' && t.key !== 'before');
    if (after) base.push({ key: 'after', value: after });
    if (before) base.push({ key: 'before', value: before });
    onChangeTokens(base);
  };

  const allVisibleSelected =
    results.length > 0 &&
    results.every((r) => selectedIds.includes(r.chat.chat_id));

  const toggleSelect = (chatId: string) => {
    onChangeSelectedIds(
      selectedIds.includes(chatId)
        ? selectedIds.filter((id) => id !== chatId)
        : [...selectedIds, chatId]
    );
  };

  return (
    <div className="mx-auto flex h-full min-h-0 w-full max-w-[1220px] flex-col gap-4 p-6">
      <div className="shrink-0">
        <FilterToolbar
          chats={chats}
          tokens={tokens}
          freeText={freeText}
          tagMatchMode={tagMatchMode}
          searchScope={searchScope}
          searchRole={searchRole}
          sortBy={sortBy}
          resultCount={results.length}
          focusSearchToken={focusSearchToken}
          onAddToken={handleAddToken}
          onRemoveToken={(idx) =>
            onChangeTokens(tokens.filter((_, i) => i !== idx))
          }
          onRemoveTokenByMatch={handleRemoveTokenByMatch}
          onSetDateTokens={handleSetDateTokens}
          onChangeFreeText={onChangeFreeText}
          onClearAll={() => {
            onChangeTokens([]);
            onChangeFreeText('');
          }}
          onChangeTagMatchMode={onChangeTagMatchMode}
          onChangeSearchScope={onChangeSearchScope}
          onChangeSearchRole={onChangeSearchRole}
          onChangeSortBy={onChangeSortBy}
          onSaveSmartList={onSaveSmartList}
        />
      </div>

      {selectedIds.length > 0 && (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--cv-accent)]/30 bg-[var(--cv-accent-container)] px-4 py-2.5">
          <span className="text-xs font-medium text-[var(--cv-accent-ink)] tabular-nums">
            {selectedIds.length} selected
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <Select
              value={moveTarget || MOVE_TARGET_PLACEHOLDER}
              onValueChange={(value) => {
                if (value !== MOVE_TARGET_PLACEHOLDER) {
                  onMoveChatsToProject(selectedIds, value);
                  onChangeMoveTarget('');
                  onChangeSelectedIds([]);
                }
              }}
            >
              <SelectTrigger
                aria-label="Move selected chats to project folder"
                className="h-8 w-full text-xs"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={MOVE_TARGET_PLACEHOLDER}>Move to folder…</SelectItem>
                {availableProjects.map((p) => (
                  <SelectItem key={p} value={p}>
                    {p}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {onPruneChatsByClass && (
              <>
                <Button
                  type="button"
                  onClick={() => onPruneChatsByClass(selectedIds, 'thinking')}
                  variant="outline"
                  size="xs"
                  className="inline-flex items-center gap-1 rounded-md border border-[var(--cv-border)] bg-[var(--cv-surface)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--cv-ink-muted)] hover:bg-[var(--cv-surface-tonal)] hover:text-[var(--cv-danger)] cursor-pointer"
                >
                  <Scissors className="h-3 w-3" />
                  <span>Delete thinking</span>
                </Button>
                <Button
                  type="button"
                  onClick={() => onPruneChatsByClass(selectedIds, 'all_tools')}
                  variant="outline"
                  size="xs"
                  className="inline-flex items-center gap-1 rounded-md border border-[var(--cv-border)] bg-[var(--cv-surface)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--cv-ink-muted)] hover:bg-[var(--cv-surface-tonal)] hover:text-[var(--cv-danger)] cursor-pointer"
                >
                  <Scissors className="h-3 w-3" />
                  <span>Delete tools</span>
                </Button>
              </>
            )}
            <Button
              type="button"
              onClick={() => onChangeSelectedIds([])}
              variant="ghost"
              size="xs"
              className="px-2 py-1 text-xs text-[var(--cv-accent-ink)] hover:underline cursor-pointer"
            >
              Clear
            </Button>
          </div>
        </div>
      )}

      {results.length === 0 ? (
        <EmptyState
          icon={<Archive className="h-5 w-5" />}
          title={
            remoteSearchActive && remoteSearch?.loading
              ? 'Searching conversations…'
              : 'No conversations match'
          }
          description={
            remoteSearchActive && remoteSearch?.loading
              ? 'Looking up matching messages on the server.'
              : remoteSearchActive && remoteSearch?.error
                ? `Server search failed: ${remoteSearch.error}`
                : 'Try removing a filter token or widening your search scope.'
          }
          actionLabel={
            tokens.length > 0 || freeText ? 'Clear Filters' : 'Import Chats'
          }
          onAction={() => {
            if (tokens.length > 0 || freeText) {
              onChangeTokens([]);
              onChangeFreeText('');
            } else onOpenImport();
          }}
        />
      ) : (
        <div
          className="flex min-h-0 flex-1 flex-col rounded-xl border border-[var(--cv-border)] bg-[var(--cv-surface)]"
          data-testid="conversation-list"
        >
          <div className="flex shrink-0 items-center justify-between gap-3 rounded-t-xl border-b border-[var(--cv-border)] bg-[var(--cv-surface-tonal)]/50 px-4 py-2 text-xs text-[var(--cv-ink-muted)]">
            <Label className="inline-flex items-center gap-2.5 cursor-pointer select-none">
              <Checkbox
                checked={allVisibleSelected}
                onCheckedChange={() =>
                  onChangeSelectedIds(
                    allVisibleSelected
                      ? []
                      : results.map((r) => r.chat.chat_id)
                  )
                }
                aria-label="Select all visible chats"
                className="h-3.5 w-3.5 rounded accent-[var(--cv-accent)] cursor-pointer"
              />
              <span className="tabular-nums">
                {results.length}{' '}
                {results.length === 1 ? 'conversation' : 'conversations'}
              </span>
            </Label>
            <span className="text-[11px] text-[var(--cv-ink-subtle)]">
              {getSearchScopeLabel(searchScope, searchRole)}
            </span>
          </div>

          <div
            ref={listScrollRef}
            className="cv-scroll min-h-0 flex-1 overflow-y-auto rounded-b-xl"
            data-testid="conversation-list-scroll"
          >
            <div
              role="list"
              className="relative divide-y divide-[var(--cv-border)]"
              style={
                isVirtualized
                  ? { height: `${rowVirtualizer.getTotalSize()}px` }
                  : undefined
              }
            >
              {renderRows.map((virtualRow) => {
                const { chat, snippet, snippetLabel, matchedMessageId } =
                  results[virtualRow.index];
                const index = virtualRow.index;
                const rowMenuOpen = openRowMenuId === chat.chat_id;
                return (
                  <div
                    key={chat.chat_id}
                    role="listitem"
                    data-index={index}
                    ref={rowVirtualizer.measureElement}
                    className={
                      isVirtualized ? 'absolute left-0 top-0 w-full' : undefined
                    }
                    style={
                      isVirtualized
                        ? {
                            transform: `translateY(${virtualRow.start}px)`,
                          }
                        : undefined
                    }
                  >
                    <ChatResultRow
                      chat={chat}
                      snippet={snippet}
                      snippetLabel={snippetLabel}
                      matchedMessageId={matchedMessageId}
                      isLast={index === results.length - 1}
                      selected={selectedIds.includes(chat.chat_id)}
                      exportMenuOpen={openExportRowId === chat.chat_id}
                      rowMenuOpen={rowMenuOpen}
                      exportMenuRef={exportMenuRef}
                      rowMenuRef={rowMenuRef}
                      onToggleSelect={() => toggleSelect(chat.chat_id)}
                      onSelectChat={onSelectChat}
                      onAddToken={handleAddToken}
                      onCopyText={onCopyText}
                      onToggleExportMenu={() =>
                        onChangeOpenExportRowId(
                          openExportRowId === chat.chat_id
                            ? null
                            : chat.chat_id
                        )
                      }
                      onExport={(format) => {
                        onChangeOpenExportRowId(null);
                        onExportChat(chat, format);
                      }}
                      onToggleRowMenu={() =>
                        onChangeOpenRowMenuId(
                          rowMenuOpen ? null : chat.chat_id
                        )
                      }
                      onOpenChatWithDetails={(chatId) => {
                        onChangeOpenRowMenuId(null);
                        onOpenChatWithDetails(chatId);
                      }}
                      onToggleHidden={(chatId) => {
                        onChangeOpenRowMenuId(null);
                        onToggleHidden(chatId);
                      }}
                      onDeleteChat={
                        onDeleteChat
                          ? (chatId) => {
                              onChangeOpenRowMenuId(null);
                              onDeleteChat(chatId);
                            }
                          : undefined
                      }
                    />
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
