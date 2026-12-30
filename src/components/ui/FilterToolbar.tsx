import { useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import {
  BookmarkPlus,
  Calendar,
  Check,
  ChevronDown,
  Hash,
  Layers,
  Minus,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import type {
  Chat,
  ParsedFilterToken,
  SearchRole,
  SearchScope,
  SortOption,
  SourcePlatform,
  TagMatchMode,
} from '../../types/vault';
import { SOURCE_LABELS, SOURCE_SLUG } from '../../utils/format';
import { Button } from './button';
import { FilterSearchInput } from './FilterSearchInput';
import { Input } from './input';
import { Label } from './label';
import { Popover, PopoverContent, PopoverTrigger } from './popover';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './select';

type FilterTab = 'tags' | 'date' | 'source';
type DatePreset = 'all' | '7d' | '30d' | 'old30' | 'old90';

interface FilterToolbarProps {
  chats: Chat[];
  tokens: ParsedFilterToken[];
  freeText: string;
  tagMatchMode: TagMatchMode;
  searchScope: SearchScope;
  searchRole: SearchRole;
  sortBy: SortOption;
  resultCount: number;
  focusSearchToken?: number;
  onAddToken: (token: ParsedFilterToken) => void;
  onRemoveToken: (index: number) => void;
  onRemoveTokenByMatch: (key: ParsedFilterToken['key'], value: string) => void;
  onSetDateTokens: (after?: string, before?: string) => void;
  onChangeFreeText: (value: string) => void;
  onClearAll: () => void;
  onChangeTagMatchMode: (mode: TagMatchMode) => void;
  onChangeSearchScope: (scope: SearchScope) => void;
  onChangeSearchRole: (role: SearchRole) => void;
  onChangeSortBy: (sort: SortOption) => void;
  onSaveSmartList: (name: string) => void;
}

function FilterPopoverTabs({
  filterTab,
  onSelect,
}: {
  filterTab: FilterTab;
  onSelect: (tab: FilterTab) => void;
}) {
  return (
    <div className="grid grid-cols-3 border-b border-[var(--cv-border)] bg-[var(--cv-surface-tonal)]/40 text-xs">
      {[
        { id: 'tags' as const, label: '# Tags', icon: Hash },
        { id: 'date' as const, label: 'Date', icon: Calendar },
        { id: 'source' as const, label: 'Source', icon: Layers },
      ].map((t) => {
        const active = filterTab === t.id;
        return (
          <Button variant="ghost" size="sm"
            key={t.id}
            type="button"
            onClick={() => onSelect(t.id)}
            className={`h-auto justify-center rounded-none bg-transparent px-0 py-2.5 text-center font-medium transition-colors border-b-2 cursor-pointer hover:bg-transparent ${
              active
                ? 'border-[var(--cv-accent)] text-[var(--cv-accent)] bg-[var(--cv-surface)]'
                : 'border-transparent text-[var(--cv-ink-muted)] hover:text-[var(--cv-ink)]'
            }`}
          >
            {t.label}
          </Button>
        );
      })}
    </div>
  );
}

function FilterTagsTab({
  tagSearch,
  onTagSearchChange,
  tagMatchMode,
  onChangeTagMatchMode,
  filteredTagList,
  selectedTags,
  excludedTags,
  onAddToken,
  onRemoveTokenByMatch,
}: {
  tagSearch: string;
  onTagSearchChange: (value: string) => void;
  tagMatchMode: TagMatchMode;
  onChangeTagMatchMode: (mode: TagMatchMode) => void;
  filteredTagList: Array<[string, number]>;
  selectedTags: string[];
  excludedTags: string[];
  onAddToken: (token: ParsedFilterToken) => void;
  onRemoveTokenByMatch: (key: ParsedFilterToken['key'], value: string) => void;
}) {
  return (
    <>
      <div className="flex items-center justify-between gap-2">
        <div className="flex flex-1 items-center gap-2 rounded-lg border border-[var(--cv-border)] bg-[var(--cv-surface-tonal)]/60 px-2.5 py-1.5">
          <Search className="h-3 w-3 shrink-0 text-[var(--cv-ink-subtle)]" />
          <Input
            type="text"
            value={tagSearch}
            onChange={(e) => onTagSearchChange(e.target.value)}
            placeholder="Find #tag…"
            className="h-auto min-w-0 w-auto flex-1 rounded-none border-0 bg-transparent px-0 py-0 text-xs text-[var(--cv-ink)] shadow-none placeholder:text-[var(--cv-ink-subtle)] focus:outline-none focus-visible:border-transparent focus-visible:ring-0 dark:bg-transparent"
          />
        </div>
        <div
          role="tablist"
          aria-label="Tag match mode"
          className="inline-flex rounded-md bg-[var(--cv-surface-tonal)] p-0.5 text-[11px] shrink-0"
        >
          <Button variant="ghost" size="xs"
            type="button"
            role="tab"
            aria-selected={tagMatchMode === 'any'}
            onClick={() => onChangeTagMatchMode('any')}
            className={`h-auto rounded px-2 py-0.5 font-medium cursor-pointer hover:bg-transparent ${
              tagMatchMode === 'any'
                ? 'bg-[var(--cv-surface)] text-[var(--cv-ink)] shadow-xs'
                : 'text-[var(--cv-ink-muted)]'
            }`}
          >
            Any
          </Button>
          <Button variant="ghost" size="xs"
            type="button"
            role="tab"
            aria-selected={tagMatchMode === 'all'}
            onClick={() => onChangeTagMatchMode('all')}
            className={`h-auto rounded px-2 py-0.5 font-medium cursor-pointer hover:bg-transparent ${
              tagMatchMode === 'all'
                ? 'bg-[var(--cv-surface)] text-[var(--cv-ink)] shadow-xs'
                : 'text-[var(--cv-ink-muted)]'
            }`}
          >
            All
          </Button>
        </div>
      </div>

      <div className="cv-scroll max-h-52 space-y-0.5 overflow-y-auto">
        {filteredTagList.map(([tag, count]) => {
          const isInc = selectedTags.includes(tag);
          const isExc = excludedTags.includes(tag);
          return (
            <div
              key={tag}
              className="flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 hover:bg-[var(--cv-surface-tonal)]"
            >
              <Button variant="ghost" size="sm"
                type="button"
                onClick={() => {
                  if (isInc) {
                    onRemoveTokenByMatch('tag', tag);
                  } else {
                    if (isExc) onRemoveTokenByMatch('excludeTag', tag);
                    onAddToken({ key: 'tag', value: tag });
                  }
                }}
                className="flex h-auto min-w-0 flex-1 items-center justify-start gap-2 rounded-none bg-transparent px-0 py-0 text-left text-xs cursor-pointer hover:bg-transparent hover:text-[var(--cv-ink)]"
              >
                <span
                  className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                    isInc
                      ? 'border-[var(--cv-accent)] bg-[var(--cv-accent)] text-white'
                      : 'border-[var(--cv-border-strong)] bg-[var(--cv-surface)]'
                  }`}
                >
                  {isInc && <Check className="h-2.5 w-2.5" />}
                </span>
                <span
                  className={`truncate font-mono ${
                    isExc ? 'line-through text-[var(--cv-danger)]' : 'text-[var(--cv-ink)]'
                  }`}
                >
                  #{tag}
                </span>
              </Button>
              <div className="flex items-center gap-1.5 shrink-0">
                <span className="font-mono text-[10px] tabular-nums text-[var(--cv-ink-subtle)]">
                  {count}
                </span>
                <Button variant="ghost" size="xs"
                  type="button"
                  title={isExc ? `Stop excluding #${tag}` : `Exclude #${tag}`}
                  onClick={() => {
                    if (isExc) {
                      onRemoveTokenByMatch('excludeTag', tag);
                    } else {
                      if (isInc) onRemoveTokenByMatch('tag', tag);
                      onAddToken({ key: 'excludeTag', value: tag });
                    }
                  }}
                  className={`flex h-5 w-5 shrink-0 items-center justify-center rounded px-0 py-0 cursor-pointer ${
                    isExc
                      ? 'bg-[var(--cv-danger-bg)] text-[var(--cv-danger)]'
                      : 'text-[var(--cv-ink-subtle)] hover:bg-[var(--cv-danger-bg)] hover:text-[var(--cv-danger)]'
                  }`}
                >
                  <Minus className="h-3 w-3" />
                </Button>
              </div>
            </div>
          );
        })}
      </div>
    </>
  );
}

function FilterDateTab({
  afterDate,
  beforeDate,
  onSetDateTokens,
  onApplyPreset,
}: {
  afterDate: string;
  beforeDate: string;
  onSetDateTokens: (after?: string, before?: string) => void;
  onApplyPreset: (preset: DatePreset) => void;
}) {
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-1.5">
        {[
          { id: '7d' as const, label: 'Last 7 days' },
          { id: '30d' as const, label: 'Last 30 days' },
          { id: 'old30' as const, label: 'Older than 30d' },
          { id: 'old90' as const, label: 'Older than 90d' },
        ].map((p) => (
          <Button variant="outline" size="sm"
            key={p.id}
            type="button"
            onClick={() => onApplyPreset(p.id)}
            className="h-auto justify-start rounded-lg border-[var(--cv-border)] bg-[var(--cv-surface-tonal)]/50 px-2.5 py-1.5 text-left text-[11px] font-medium text-[var(--cv-ink)] shadow-none hover:border-[var(--cv-accent)] hover:bg-[var(--cv-surface-tonal)]/50 hover:text-[var(--cv-accent)] dark:bg-[var(--cv-surface-tonal)]/50 dark:hover:bg-[var(--cv-surface-tonal)]/50 cursor-pointer"
          >
            {p.label}
          </Button>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-2 border-t border-[var(--cv-border)] pt-2.5">
        <Label className="block space-y-1">
          <span className="text-[11px] font-medium text-[var(--cv-ink-muted)]">After</span>
          <Input
            type="date"
            value={afterDate}
            onChange={(e) => onSetDateTokens(e.target.value || undefined, beforeDate || undefined)}
            className="h-8 w-full rounded-lg border-[var(--cv-border)] bg-[var(--cv-surface-tonal)] px-2 py-0 text-[11px] text-[var(--cv-ink)] shadow-none focus:border-[var(--cv-accent)] focus-visible:border-[var(--cv-accent)] focus-visible:ring-0 dark:bg-[var(--cv-surface-tonal)]"
          />
        </Label>
        <Label className="block space-y-1">
          <span className="text-[11px] font-medium text-[var(--cv-ink-muted)]">Before</span>
          <Input
            type="date"
            value={beforeDate}
            onChange={(e) => onSetDateTokens(afterDate || undefined, e.target.value || undefined)}
            className="h-8 w-full rounded-lg border-[var(--cv-border)] bg-[var(--cv-surface-tonal)] px-2 py-0 text-[11px] text-[var(--cv-ink)] shadow-none focus:border-[var(--cv-accent)] focus-visible:border-[var(--cv-accent)] focus-visible:ring-0"
          />
        </Label>
      </div>
    </div>
  );
}

function FilterSourcesTab({
  sourceCounts,
  selectedProviders,
  onAddToken,
  onRemoveTokenByMatch,
}: {
  sourceCounts: Array<[SourcePlatform, number]>;
  selectedProviders: string[];
  onAddToken: (token: ParsedFilterToken) => void;
  onRemoveTokenByMatch: (key: ParsedFilterToken['key'], value: string) => void;
}) {
  return (
    <div className="space-y-0.5">
      {sourceCounts.map(([src, count]) => {
        const slug = SOURCE_SLUG[src];
        const checked = selectedProviders.includes(slug);
        return (
          <Button variant="ghost" size="sm"
            key={src}
            type="button"
            onClick={() => {
              if (checked) onRemoveTokenByMatch('provider', slug);
              else onAddToken({ key: 'provider', value: slug });
            }}
            className="flex h-auto w-full items-center justify-between gap-2 rounded-lg bg-transparent px-2 py-1.5 text-left text-xs hover:bg-[var(--cv-surface-tonal)] hover:text-[var(--cv-ink)] cursor-pointer"
          >
            <span className="flex items-center gap-2 min-w-0">
              <span
                className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                  checked
                    ? 'border-[var(--cv-accent)] bg-[var(--cv-accent)] text-white'
                    : 'border-[var(--cv-border-strong)] bg-[var(--cv-surface)]'
                }`}
              >
                {checked && <Check className="h-2.5 w-2.5" />}
              </span>
              <span className="truncate text-[var(--cv-ink)]">{SOURCE_LABELS[src]}</span>
            </span>
            <span className="font-mono text-[10px] tabular-nums text-[var(--cv-ink-subtle)]">
              {count}
            </span>
          </Button>
        );
      })}
    </div>
  );
}

function FilterPopoverBody({
  filterTab,
  tagSearch,
  onTagSearchChange,
  tagMatchMode,
  onChangeTagMatchMode,
  filteredTagList,
  selectedTags,
  excludedTags,
  sourceCounts,
  selectedProviders,
  afterDate,
  beforeDate,
  onAddToken,
  onRemoveTokenByMatch,
  onSetDateTokens,
  onApplyPreset,
}: {
  filterTab: FilterTab;
  tagSearch: string;
  onTagSearchChange: (value: string) => void;
  tagMatchMode: TagMatchMode;
  onChangeTagMatchMode: (mode: TagMatchMode) => void;
  filteredTagList: Array<[string, number]>;
  selectedTags: string[];
  excludedTags: string[];
  sourceCounts: Array<[SourcePlatform, number]>;
  selectedProviders: string[];
  afterDate: string;
  beforeDate: string;
  onAddToken: (token: ParsedFilterToken) => void;
  onRemoveTokenByMatch: (key: ParsedFilterToken['key'], value: string) => void;
  onSetDateTokens: (after?: string, before?: string) => void;
  onApplyPreset: (preset: DatePreset) => void;
}) {
  return (
    <div className="p-3 space-y-2.5">
      {filterTab === 'tags' && (
        <FilterTagsTab
          tagSearch={tagSearch}
          onTagSearchChange={onTagSearchChange}
          tagMatchMode={tagMatchMode}
          onChangeTagMatchMode={onChangeTagMatchMode}
          filteredTagList={filteredTagList}
          selectedTags={selectedTags}
          excludedTags={excludedTags}
          onAddToken={onAddToken}
          onRemoveTokenByMatch={onRemoveTokenByMatch}
        />
      )}
      {filterTab === 'date' && (
        <FilterDateTab
          afterDate={afterDate}
          beforeDate={beforeDate}
          onSetDateTokens={onSetDateTokens}
          onApplyPreset={onApplyPreset}
        />
      )}
      {filterTab === 'source' && (
        <FilterSourcesTab
          sourceCounts={sourceCounts}
          selectedProviders={selectedProviders}
          onAddToken={onAddToken}
          onRemoveTokenByMatch={onRemoveTokenByMatch}
        />
      )}
    </div>
  );
}

function filterTokenLabel(tok: ParsedFilterToken) {
  if (tok.key === 'tag') return `#${tok.value}`;
  if (tok.key === 'excludeTag') return `−#${tok.value}`;
  return `${tok.key}:${tok.value}`;
}

function RoleFilterStrip({
  searchScope,
  searchRole,
  resultCount,
  onChangeSearchRole,
}: {
  searchScope: SearchScope;
  searchRole: SearchRole;
  resultCount: number;
  onChangeSearchRole: (role: SearchRole) => void;
}) {
  if (searchScope !== 'all') return null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-[11px] text-[var(--cv-ink-subtle)] mr-1">Search in:</span>
        {(
          [
            { id: 'all', label: 'All messages' },
            { id: 'user', label: 'My prompts' },
            { id: 'assistant', label: 'AI replies' },
            { id: 'tools', label: 'Tools & thinking' },
          ] as { id: SearchRole; label: string }[]
        ).map((role) => {
          const active = searchRole === role.id;
          return (
            <Button variant="ghost" size="xs"
              key={role.id}
              type="button"
              data-testid={`search-role-${role.id}`}
              onClick={() => onChangeSearchRole(role.id)}
              className={`rounded-md px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                active
                  ? 'bg-[var(--cv-accent-container)] text-[var(--cv-accent-ink)] hover:bg-[var(--cv-accent-container)] hover:text-[var(--cv-accent-ink)]'
                  : 'bg-transparent text-[var(--cv-ink-muted)] hover:bg-[var(--cv-surface-tonal)] hover:text-[var(--cv-ink)]'
              }`}
            >
              {role.label}
            </Button>
          );
        })}
      </div>
      <span className="font-mono text-[11px] tabular-nums text-[var(--cv-ink-subtle)]">
        {resultCount} {resultCount === 1 ? 'chat' : 'chats'}
      </span>
    </div>
  );
}

function ActiveFilterStrip({
  tokens,
  searchScope,
  resultCount,
  selectedTags,
  tagMatchMode,
  savingSmart,
  smartName,
  onSmartNameChange,
  onStartSavingSmart,
  onCancelSavingSmart,
  onCommitSmartList,
  onRemoveToken,
  onClearAll,
}: {
  tokens: ParsedFilterToken[];
  searchScope: SearchScope;
  resultCount: number;
  selectedTags: string[];
  tagMatchMode: TagMatchMode;
  savingSmart: boolean;
  smartName: string;
  onSmartNameChange: (value: string) => void;
  onStartSavingSmart: () => void;
  onCancelSavingSmart: () => void;
  onCommitSmartList: () => void;
  onRemoveToken: (index: number) => void;
  onClearAll: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 text-xs">
      {tokens.map((tok, idx) => (
        <Button variant="outline" size="xs"
          key={`${tok.key}-${tok.value}-${idx}`}
          type="button"
          onClick={() => onRemoveToken(idx)}
          data-testid={`filter-token-${tok.key}-${tok.value}`}
          title="Click to remove filter"
          className={`inline-flex h-auto items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-[11px] font-medium shadow-none cursor-pointer ${
            tok.key === 'excludeTag'
              ? 'border-[var(--cv-danger)]/30 bg-[var(--cv-danger-bg)] text-[var(--cv-danger)] hover:bg-[var(--cv-danger-bg)] hover:text-[var(--cv-danger)] dark:bg-[var(--cv-danger-bg)]'
              : 'border-[var(--cv-accent)]/25 bg-[var(--cv-accent-container)] text-[var(--cv-accent-ink)] hover:bg-[var(--cv-accent-container)] hover:text-[var(--cv-accent-ink)] dark:bg-[var(--cv-accent-container)]'
          }`}
        >
          <span>{filterTokenLabel(tok)}</span>
          <X className="h-3 w-3 opacity-70" />
        </Button>
      ))}

      {selectedTags.length > 1 && (
        <span className="text-[11px] text-[var(--cv-ink-subtle)]">(match {tagMatchMode})</span>
      )}

      {savingSmart ? (
        <div className="inline-flex items-center gap-1.5">
          <Input
            type="text"
            autoFocus
            value={smartName}
            onChange={(e) => onSmartNameChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') onCommitSmartList();
              if (e.key === 'Escape') onCancelSavingSmart();
            }}
            placeholder="Smart list name…"
            className="h-6 w-40 rounded border-[var(--cv-accent)] bg-[var(--cv-surface)] px-2 py-0 text-[11px] text-[var(--cv-ink)] shadow-none focus:outline-none focus-visible:border-[var(--cv-accent)] focus-visible:ring-0 dark:bg-[var(--cv-surface)]"
          />
          <Button variant="default" size="xs"
            type="button"
            onClick={onCommitSmartList}
            className="h-auto rounded bg-[var(--cv-accent)] px-2 py-0.5 text-[11px] font-medium text-white shadow-none hover:bg-[var(--cv-accent-hover)] cursor-pointer"
          >
            Save
          </Button>
        </div>
      ) : (
        <Button variant="ghost" size="xs"
          type="button"
          onClick={onStartSavingSmart}
          data-testid="save-smart-list-btn"
          className="inline-flex h-auto items-center gap-1 rounded-none bg-transparent px-0 py-0 text-[11px] font-medium text-[var(--cv-accent)] hover:bg-transparent hover:text-[var(--cv-accent)] hover:underline cursor-pointer"
        >
          <BookmarkPlus className="h-3 w-3" />
          <span>Save as smart list</span>
        </Button>
      )}

      <span className="text-[var(--cv-border-strong)]" aria-hidden="true">
        ·
      </span>
      <Button variant="ghost" size="xs"
        type="button"
        onClick={onClearAll}
        className="h-auto rounded-none bg-transparent px-0 py-0 text-[11px] text-[var(--cv-ink-subtle)] hover:bg-transparent hover:text-[var(--cv-ink)] hover:underline cursor-pointer"
      >
        Clear all
      </Button>

      {searchScope === 'title' && (
        <span className="ml-auto font-mono text-[11px] tabular-nums text-[var(--cv-ink-subtle)]">
          {resultCount} {resultCount === 1 ? 'chat' : 'chats'}
        </span>
      )}
    </div>
  );
}

function FilterSearchBox({
  chats,
  tokens,
  freeText,
  searchScope,
  searchRole,
  focusSearchToken,
  onAddToken,
  onRemoveToken,
  onSetDateTokens,
  onChangeFreeText,
}: Pick<
  FilterToolbarProps,
  | 'chats'
  | 'tokens'
  | 'freeText'
  | 'searchScope'
  | 'searchRole'
  | 'focusSearchToken'
  | 'onAddToken'
  | 'onRemoveToken'
  | 'onSetDateTokens'
  | 'onChangeFreeText'
>) {
  return (
    <div className="relative flex h-10 min-w-[200px] flex-1 items-center gap-2 rounded-lg border border-[var(--cv-border)] bg-[var(--cv-surface)] px-3 focus-within:border-[var(--cv-accent)] focus-within:ring-2 focus-within:ring-[var(--cv-accent)]/15 transition-colors">
      <Search className="h-3.5 w-3.5 shrink-0 text-[var(--cv-ink-subtle)]" />
      <FilterSearchInput
        chats={chats}
        tokens={tokens}
        freeText={freeText}
        searchScope={searchScope}
        searchRole={searchRole}
        focusSearchToken={focusSearchToken}
        onAddToken={onAddToken}
        onRemoveToken={onRemoveToken}
        onSetDateTokens={onSetDateTokens}
        onChangeFreeText={onChangeFreeText}
      />
      {freeText ? (
        <Button variant="ghost" size="icon-xs"
          type="button"
          onClick={() => onChangeFreeText('')}
          aria-label="Clear search text"
          className="h-auto w-auto rounded bg-transparent p-0.5 text-[var(--cv-ink-subtle)] hover:bg-transparent hover:text-[var(--cv-ink)] cursor-pointer"
        >
          <X className="h-3.5 w-3.5" />
        </Button>
      ) : (
        <kbd className="hidden sm:inline-block shrink-0 rounded border border-[var(--cv-border)] bg-[var(--cv-surface-tonal)] px-1.5 py-0.5 font-mono text-[10px] leading-none text-[var(--cv-ink-subtle)]">
          ⌘⇧F
        </kbd>
      )}
    </div>
  );
}

function SearchScopeToggle({
  searchScope,
  onChangeSearchScope,
}: {
  searchScope: SearchScope;
  onChangeSearchScope: (scope: SearchScope) => void;
}) {
  return (
    <div
      role="tablist"
      aria-label="Search scope"
      className="inline-flex h-10 items-center rounded-lg border border-[var(--cv-border)] bg-[var(--cv-surface-tonal)]/70 p-0.5 text-xs shrink-0"
    >
      <Button variant="ghost" size="sm"
        type="button"
        role="tab"
        aria-selected={searchScope === 'title'}
        data-testid="search-scope-title"
        onClick={() => onChangeSearchScope('title')}
        className={`h-full rounded-md px-2.5 font-medium whitespace-nowrap transition-colors cursor-pointer hover:bg-transparent ${
          searchScope === 'title'
            ? 'bg-[var(--cv-surface)] text-[var(--cv-ink)] shadow-xs hover:bg-[var(--cv-surface)] hover:text-[var(--cv-ink)]'
            : 'text-[var(--cv-ink-muted)] hover:text-[var(--cv-ink)]'
        }`}
      >
        Title
      </Button>
      <Button variant="ghost" size="sm"
        type="button"
        role="tab"
        aria-selected={searchScope === 'all'}
        data-testid="search-scope-all"
        onClick={() => onChangeSearchScope('all')}
        className={`h-full rounded-md px-2.5 font-medium whitespace-nowrap transition-colors cursor-pointer hover:bg-transparent ${
          searchScope === 'all'
            ? 'bg-[var(--cv-surface)] text-[var(--cv-ink)] shadow-xs hover:bg-[var(--cv-surface)] hover:text-[var(--cv-ink)]'
            : 'text-[var(--cv-ink-muted)] hover:text-[var(--cv-ink)]'
        }`}
      >
        Title + Chat
      </Button>
    </div>
  );
}

function FiltersPopover({
  open,
  onOpenChange,
  activeFilterCount,
  filterTab,
  onSelectTab,
  body,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  activeFilterCount: number;
  filterTab: FilterTab;
  onSelectTab: (tab: FilterTab) => void;
  body: ReactNode;
}) {
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="sm"
          type="button"
          data-testid="filter-menu-btn"
          className={`inline-flex h-10 shrink-0 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
            activeFilterCount > 0 || open
              ? 'border-[var(--cv-accent)] bg-[var(--cv-accent-container)]/70 text-[var(--cv-accent-ink)] hover:bg-[var(--cv-accent-container)]/70 hover:text-[var(--cv-accent-ink)]'
              : 'border-[var(--cv-border)] bg-[var(--cv-surface)] text-[var(--cv-ink)] hover:bg-[var(--cv-surface-tonal)] hover:text-[var(--cv-ink)]'
          }`}
        >
          <SlidersHorizontal className="h-3.5 w-3.5 opacity-80" />
          <span>Filters</span>
          {activeFilterCount > 0 && (
            <span className="font-mono text-[10px] tabular-nums opacity-85">
              ({activeFilterCount})
            </span>
          )}
          <ChevronDown className="h-3 w-3 opacity-70" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        sideOffset={6}
        data-testid="filter-popover"
        className="w-80 overflow-hidden rounded-xl border border-[var(--cv-border)] bg-[var(--cv-surface)] p-0 shadow-xl"
      >
        <FilterPopoverTabs filterTab={filterTab} onSelect={onSelectTab} />
        {body}
      </PopoverContent>
    </Popover>
  );
}

function FilterSortSelect({
  sortBy,
  onChangeSortBy,
}: {
  sortBy: SortOption;
  onChangeSortBy: (sort: SortOption) => void;
}) {
  return (
    <Select value={sortBy} onValueChange={(value) => onChangeSortBy(value as SortOption)}>
      <SelectTrigger
        size="sm"
        aria-label="Sort chats"
        data-testid="filter-sort-select"
        className="h-10 shrink-0 rounded-lg border-[var(--cv-border)] bg-[var(--cv-surface)] px-2.5 text-xs font-medium text-[var(--cv-ink)] shadow-none focus:border-[var(--cv-accent)] focus-visible:border-[var(--cv-accent)] focus-visible:ring-0 data-[size=sm]:h-10 dark:bg-[var(--cv-surface)] [&_svg:not([class*='text-'])]:text-[var(--cv-ink-subtle)]"
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent align="end">
        <SelectItem value="newest">Newest</SelectItem>
        <SelectItem value="oldest">Oldest</SelectItem>
        <SelectItem value="largest">Largest</SelectItem>
        <SelectItem value="messages">Most messages</SelectItem>
      </SelectContent>
    </Select>
  );
}

function useFilterToolbarData(chats: Chat[], tokens: ParsedFilterToken[], tagSearch: string) {
  const tagCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const c of chats) {
      for (const t of c.import_tags) {
        map.set(t, (map.get(t) ?? 0) + 1);
      }
    }
    return Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [chats]);

  const sourceCounts = useMemo(() => {
    const map = new Map<SourcePlatform, number>();
    for (const c of chats) {
      map.set(c.source, (map.get(c.source) ?? 0) + 1);
    }
    return Array.from(map.entries()).sort((a, b) => b[1] - a[1]);
  }, [chats]);

  const selectedTags = tokens.filter((t) => t.key === 'tag').map((t) => t.value);
  const excludedTags = tokens.filter((t) => t.key === 'excludeTag').map((t) => t.value);
  const selectedProviders = tokens.filter((t) => t.key === 'provider').map((t) => t.value);
  const afterDate = tokens.find((t) => t.key === 'after')?.value ?? '';
  const beforeDate = tokens.find((t) => t.key === 'before')?.value ?? '';

  const filteredTagList = useMemo(() => {
    const q = tagSearch.trim().toLowerCase();
    return tagCounts.filter(([tag]) => !q || tag.toLowerCase().includes(q));
  }, [tagCounts, tagSearch]);

  return {
    sourceCounts,
    selectedTags,
    excludedTags,
    selectedProviders,
    afterDate,
    beforeDate,
    filteredTagList,
  };
}

export function FilterToolbar({
  chats,
  tokens,
  freeText,
  tagMatchMode,
  searchScope,
  searchRole,
  sortBy,
  resultCount,
  focusSearchToken,
  onAddToken,
  onRemoveToken,
  onRemoveTokenByMatch,
  onSetDateTokens,
  onChangeFreeText,
  onClearAll,
  onChangeTagMatchMode,
  onChangeSearchScope,
  onChangeSearchRole,
  onChangeSortBy,
  onSaveSmartList,
}: FilterToolbarProps) {
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [filterTab, setFilterTab] = useState<FilterTab>('tags');
  const [tagSearch, setTagSearch] = useState('');
  const [savingSmart, setSavingSmart] = useState(false);
  const [smartName, setSmartName] = useState('');

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSavingSmart(false);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  const {
    sourceCounts,
    selectedTags,
    excludedTags,
    selectedProviders,
    afterDate,
    beforeDate,
    filteredTagList,
  } = useFilterToolbarData(chats, tokens, tagSearch);

  const activeFilterCount = tokens.length;
  const hasAnyFilter = tokens.length > 0 || freeText.trim().length > 0;

  const applyDatePreset = (preset: DatePreset) => {
    const today = new Date('2026-12-29T12:00:00Z');
    const shift = (days: number) =>
      new Date(today.getTime() - days * 86400000).toISOString().slice(0, 10);
    if (preset === 'all') onSetDateTokens(undefined, undefined);
    else if (preset === '7d') onSetDateTokens(shift(7), undefined);
    else if (preset === '30d') onSetDateTokens(shift(30), undefined);
    else if (preset === 'old30') onSetDateTokens(undefined, shift(30));
    else if (preset === 'old90') onSetDateTokens(undefined, shift(90));
  };

  const handleCommitSmartList = () => {
    const trimmed = smartName.trim();
    if (!trimmed) return;
    onSaveSmartList(trimmed);
    setSmartName('');
    setSavingSmart(false);
  };

  return (
    <div className="space-y-2.5">
      {/* Row 1: Search input + Scope toggle + Filters popover + Sort */}
      <div className="flex flex-wrap items-center gap-2">
        <FilterSearchBox
          chats={chats}
          tokens={tokens}
          freeText={freeText}
          searchScope={searchScope}
          searchRole={searchRole}
          focusSearchToken={focusSearchToken}
          onAddToken={onAddToken}
          onRemoveToken={onRemoveToken}
          onSetDateTokens={onSetDateTokens}
          onChangeFreeText={onChangeFreeText}
        />
        <SearchScopeToggle searchScope={searchScope} onChangeSearchScope={onChangeSearchScope} />
        <FiltersPopover
          open={filtersOpen}
          onOpenChange={setFiltersOpen}
          activeFilterCount={activeFilterCount}
          filterTab={filterTab}
          onSelectTab={setFilterTab}
          body={
            <FilterPopoverBody
              filterTab={filterTab}
              tagSearch={tagSearch}
              onTagSearchChange={setTagSearch}
              tagMatchMode={tagMatchMode}
              onChangeTagMatchMode={onChangeTagMatchMode}
              filteredTagList={filteredTagList}
              selectedTags={selectedTags}
              excludedTags={excludedTags}
              sourceCounts={sourceCounts}
              selectedProviders={selectedProviders}
              afterDate={afterDate}
              beforeDate={beforeDate}
              onAddToken={onAddToken}
              onRemoveTokenByMatch={onRemoveTokenByMatch}
              onSetDateTokens={onSetDateTokens}
              onApplyPreset={applyDatePreset}
            />
          }
        />
        <FilterSortSelect sortBy={sortBy} onChangeSortBy={onChangeSortBy} />
      </div>

      {/* Role filter strip (only shown when searching Title + Chat) */}
      <RoleFilterStrip
        searchScope={searchScope}
        searchRole={searchRole}
        resultCount={resultCount}
        onChangeSearchRole={onChangeSearchRole}
      />

      {/* Active filter strip (only shown when tokens or query exist) */}
      {hasAnyFilter && (
        <ActiveFilterStrip
          tokens={tokens}
          searchScope={searchScope}
          resultCount={resultCount}
          selectedTags={selectedTags}
          tagMatchMode={tagMatchMode}
          savingSmart={savingSmart}
          smartName={smartName}
          onSmartNameChange={setSmartName}
          onStartSavingSmart={() => setSavingSmart(true)}
          onCancelSavingSmart={() => setSavingSmart(false)}
          onCommitSmartList={handleCommitSmartList}
          onRemoveToken={onRemoveToken}
          onClearAll={onClearAll}
        />
      )}
    </div>
  );
}
