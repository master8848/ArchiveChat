import { useState } from 'react';
import { Bookmark, BookmarkCheck, ChevronDown, Pin, PinOff, Trash2 } from 'lucide-react';
import type { SmartList } from '../../types/vault';
import { formatFilterQuerySummary } from '../../utils/format';
import { Button } from './button';
import { Popover, PopoverContent, PopoverTrigger } from './popover';
import { TooltipHint } from './tooltip';

export interface SavedSearchesMenuProps {
  smartLists?: SmartList[];
  onApplySmartList?: (list: SmartList) => void;
  onTogglePinSmartList?: (id: string) => void;
  onDeleteSmartList?: (id: string) => void;
}

export function SavedSearchesMenu({
  smartLists = [],
  onApplySmartList,
  onTogglePinSmartList,
  onDeleteSmartList,
}: SavedSearchesMenuProps) {
  const [open, setOpen] = useState(false);
  const sorted = [...smartLists].sort((a, b) => Number(b.pinned) - Number(a.pinned));

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            variant="ghost"
            size="sm"
            type="button"
            aria-label="Saved searches"
            data-testid="saved-searches-btn"
            className={`inline-flex h-10 shrink-0 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium whitespace-nowrap transition-colors cursor-pointer sm:px-3 ${
              open
                ? 'border-[var(--cv-accent)] bg-[var(--cv-accent-container)]/70 text-[var(--cv-accent-ink)] hover:bg-[var(--cv-accent-container)]/70 hover:text-[var(--cv-accent-ink)]'
                : 'border-[var(--cv-border)] bg-[var(--cv-surface)] text-[var(--cv-ink)] hover:bg-[var(--cv-surface-tonal)] hover:text-[var(--cv-ink)]'
            }`}
          />
        }
      >
        <Bookmark className="h-3.5 w-3.5 opacity-80" />
        <span className="hidden sm:inline">Saved searches</span>
        {smartLists.length > 0 && (
          <span className="font-mono text-[10px] tabular-nums opacity-85">
            ({smartLists.length})
          </span>
        )}
        <ChevronDown className="hidden h-3 w-3 opacity-70 sm:inline" />
      </PopoverTrigger>
      <PopoverContent
        align="end"
        sideOffset={6}
        data-testid="saved-searches-menu"
        className="w-[min(20rem,calc(100vw-1.5rem))] gap-0 overflow-hidden rounded-xl border border-[var(--cv-border)] bg-[var(--cv-surface)] p-0 shadow-xl"
      >
        <div className="flex items-center justify-between border-b border-[var(--cv-border)] px-3 py-2.5">
          <span className="text-xs font-semibold text-[var(--cv-ink)]">Saved searches</span>
          <span className="font-mono text-[10px] tabular-nums text-[var(--cv-ink-subtle)]">
            {smartLists.length}
          </span>
        </div>

        {sorted.length === 0 ? (
          <div
            data-testid="saved-searches-empty"
            className="px-3 py-6 text-center text-[11px] leading-relaxed text-[var(--cv-ink-subtle)]"
          >
            No saved searches yet.
            <br />
            Filter your chats, then choose "Save search".
          </div>
        ) : (
          <div className="cv-scroll max-h-72 space-y-0.5 overflow-y-auto p-1.5">
            {sorted.map((list) => {
              const summary =
                formatFilterQuerySummary(list.tokens, list.freeText, list.tagMatchMode) ||
                'No filters';
              return (
                <div
                  key={list.smart_id}
                  data-testid={`saved-search-item-${list.smart_id}`}
                  className="flex items-center gap-1 rounded-lg border border-transparent px-1 py-1 transition-colors hover:border-[var(--cv-border)] hover:bg-[var(--cv-surface-tonal)]/50"
                >
                  <TooltipHint content={`Apply ${list.name}`}>
                  <button
                    type="button"
                    data-testid={`saved-search-apply-${list.smart_id}`}
                    disabled={!onApplySmartList}
                    onClick={() => {
                      onApplySmartList?.(list);
                      setOpen(false);
                    }}
                    className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-1.5 py-1 text-left cursor-pointer disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {list.pinned ? (
                      <BookmarkCheck className="h-3.5 w-3.5 shrink-0 text-[var(--cv-accent)]" />
                    ) : (
                      <Bookmark className="h-3.5 w-3.5 shrink-0 text-[var(--cv-ink-muted)]" />
                    )}
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5">
                        <span className="truncate text-xs font-medium text-[var(--cv-ink)]">
                          {list.name}
                        </span>
                        {list.pinned && (
                          <Pin className="h-2.5 w-2.5 shrink-0 text-[var(--cv-accent)]" />
                        )}
                      </span>
                      <span className="block truncate font-mono text-[10px] text-[var(--cv-ink-subtle)]">
                        {summary}
                      </span>
                    </span>
                  </button>
                  </TooltipHint>
                  <TooltipHint content={list.pinned ? 'Unpin saved search' : 'Pin saved search'}>
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    type="button"
                    data-testid={`saved-search-pin-${list.smart_id}`}
                    aria-label={list.pinned ? `Unpin ${list.name}` : `Pin ${list.name}`}
                    disabled={!onTogglePinSmartList}
                    onClick={() => onTogglePinSmartList?.(list.smart_id)}
                    className={`h-6 w-6 shrink-0 rounded p-0 disabled:cursor-not-allowed disabled:opacity-40 ${
                      list.pinned
                        ? 'text-[var(--cv-accent)] hover:bg-[var(--cv-surface-tonal)]'
                        : 'text-[var(--cv-ink-subtle)] hover:bg-[var(--cv-surface-tonal)] hover:text-[var(--cv-ink)]'
                    }`}
                  >
                    {list.pinned ? <PinOff className="h-3 w-3" /> : <Pin className="h-3 w-3" />}
                  </Button>
                  </TooltipHint>
                  <TooltipHint content="Delete saved search">
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    type="button"
                    data-testid={`saved-search-delete-${list.smart_id}`}
                    aria-label={`Delete ${list.name}`}
                    disabled={!onDeleteSmartList}
                    onClick={() => onDeleteSmartList?.(list.smart_id)}
                    className="h-6 w-6 shrink-0 rounded p-0 text-[var(--cv-ink-subtle)] hover:bg-[var(--cv-danger-bg)] hover:text-[var(--cv-danger)] disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <Trash2 className="h-3 w-3" />
                  </Button>
                  </TooltipHint>
                </div>
              );
            })}
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
