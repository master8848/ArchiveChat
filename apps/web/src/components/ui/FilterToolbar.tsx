import { useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { format } from 'date-fns';
import {
  BookmarkPlus,
  Calendar as CalendarIcon,
  Check,
  ChevronDown,
  Minus,
  Pin,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import type {
  Chat,
  ParsedFilterToken,
  SearchRole,
  SearchScope,
  SavedList,
  SmartList,
  SortOption,
  SourcePlatform,
  TagMatchMode,
} from '../../types/vault';
import {
  formatFilterQuerySummary,
  isFilterDraftText,
  SOURCE_LABELS,
  SOURCE_SLUG,
} from '../../utils/format';
import { TooltipHint } from './tooltip';
import { useDebouncedValue } from '../../utils/debounce';
import { Button } from './button';
import { Calendar } from './calendar';
import { FilterSearchInput } from './FilterSearchInput';
import { Input } from './input';
import { Popover, PopoverContent, PopoverTrigger } from './popover';
import { SavedSearchesMenu } from './SavedSearchesMenu';
import { SourceIcon } from './source-icon';

type FilterTab = 'tags' | 'date' | 'source' | 'search';
type DatePreset = 'all' | '7d' | '30d' | 'old30' | 'old90';

interface FilterToolbarProps {
  chats: Chat[];
  tokens: ParsedFilterToken[];
  freeText: string;
  tagMatchMode: TagMatchMode;
  searchScope: SearchScope;
  searchRole: SearchRole;
  sortBy?: SortOption;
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
  onChangeSortBy?: (sort: SortOption) => void;
  onSaveSmartList: (name: string) => void;
  smartLists?: SmartList[];
  savedLists?: SavedList[];
  onApplySmartList?: (list: SmartList) => void;
  onTogglePinSmartList?: (id: string) => void;
  onDeleteSmartList?: (id: string) => void;
}

function FilterPopoverTabs({
  filterTab,
  onSelect,
}: {
  filterTab: FilterTab;
  onSelect: (tab: FilterTab) => void;
}) {
  return (
    <div
      role="tablist"
      aria-label="Filter sections"
      className="grid grid-cols-4 border-b border-[var(--cv-border)] bg-[var(--cv-surface-tonal)]/40 text-xs"
    >
      {[
        { id: 'tags' as const, label: '# Tags' },
        { id: 'date' as const, label: 'Date' },
        { id: 'source' as const, label: 'Source' },
        { id: 'search' as const, label: 'Search' },
      ].map((t) => {
        const active = filterTab === t.id;
        return (
          <Button variant="ghost" size="sm"
            key={t.id}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onSelect(t.id)}
            className={`relative h-auto justify-center rounded-none border-0 bg-transparent px-0 py-2.5 text-center text-[11px] font-medium shadow-none outline-none transition-colors cursor-pointer focus:outline-none focus-visible:border-transparent focus-visible:ring-0 hover:bg-transparent ${
              active
                ? 'text-[var(--cv-ink)] after:absolute after:inset-x-3 after:bottom-0 after:h-0.5 after:rounded-full after:bg-[var(--cv-ink)]/70'
                : 'text-[var(--cv-ink-muted)] hover:text-[var(--cv-ink)]'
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
                      ? 'border-[var(--cv-accent)] bg-[var(--cv-accent)] text-[var(--cv-on-accent)]'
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
                <TooltipHint content={isExc ? `Stop excluding #${tag}` : `Exclude #${tag}`}>
                <Button variant="ghost" size="xs"
                  type="button"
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
                </TooltipHint>
              </div>
            </div>
          );
        })}
      </div>
    </>
  );
}

function pad2(value: number) {
  return String(value).padStart(2, '0');
}

function toIsoDate(date: Date) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

function parseIsoDate(value: string): Date | undefined {
  if (!value) return undefined;
  const [year, month, day] = value.split('-').map(Number);
  if (!year || !month || !day) return undefined;
  return new Date(year, month - 1, day);
}

function shiftDate(days: number) {
  const date = new Date();
  date.setDate(date.getDate() - days);
  return toIsoDate(date);
}

function FilterDateField({
  label,
  value,
  placeholder,
  testId,
  onChange,
}: {
  label: string;
  value: string;
  placeholder: string;
  testId: string;
  onChange: (value?: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const selected = parseIsoDate(value);

  return (
    <div className="space-y-1.5">
      <span className="block text-[11px] font-medium text-[var(--cv-ink-muted)]">{label}</span>
      <div className="flex items-center gap-1">
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger
            render={
              <Button
                variant="outline"
                type="button"
                data-testid={testId}
                className="h-8 min-w-0 flex-1 justify-start gap-1.5 rounded-lg border-[var(--cv-border)] bg-[var(--cv-surface)] px-2 text-left text-[11px] font-normal text-[var(--cv-ink)] shadow-none focus-visible:border-[var(--cv-border-strong)] focus-visible:ring-0 dark:bg-[var(--cv-surface)] dark:hover:bg-[var(--cv-surface-tonal)]"
              />
            }
          >
            <CalendarIcon className="h-3 w-3 shrink-0 text-[var(--cv-ink-subtle)]" />
            <span
              className={`truncate ${
                selected ? 'text-[var(--cv-ink)]' : 'text-[var(--cv-ink-subtle)]'
              }`}
            >
              {selected ? format(selected, 'MMM d, yyyy') : placeholder}
            </span>
          </PopoverTrigger>
          <PopoverContent
            align="start"
            sideOffset={6}
            className="w-auto rounded-xl border border-[var(--cv-border)] bg-[var(--cv-surface)] p-0 shadow-xl"
          >
            <Calendar
              mode="single"
              selected={selected}
              defaultMonth={selected ?? new Date()}
              onSelect={(day) => {
                if (!day) return;
                onChange(toIsoDate(day));
                setOpen(false);
              }}
            />
          </PopoverContent>
        </Popover>
        {value && (
          <Button
            variant="ghost"
            size="icon-xs"
            type="button"
            aria-label={`Clear ${label.toLowerCase()} date`}
            onClick={() => onChange(undefined)}
            className="h-8 w-7 shrink-0 rounded-lg bg-transparent p-0 text-[var(--cv-ink-subtle)] shadow-none hover:bg-[var(--cv-surface-tonal)] hover:text-[var(--cv-ink)] cursor-pointer"
          >
            <X className="h-3 w-3" />
          </Button>
        )}
      </div>
    </div>
  );
}

function activeDatePreset(afterDate: string, beforeDate: string): DatePreset | null {
  if (!afterDate && !beforeDate) return 'all';
  if (afterDate === shiftDate(7) && !beforeDate) return '7d';
  if (afterDate === shiftDate(30) && !beforeDate) return '30d';
  if (!afterDate && beforeDate === shiftDate(30)) return 'old30';
  if (!afterDate && beforeDate === shiftDate(90)) return 'old90';
  return null;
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
  const activePreset = activeDatePreset(afterDate, beforeDate);

  return (
    <div className="space-y-3">
      <div className="space-y-1.5">
        <span className="block text-[11px] font-medium text-[var(--cv-ink-muted)]">Presets</span>
        <div className="grid grid-cols-2 gap-1.5">
          {(
            [
              { id: 'all' as const, label: 'Any time' },
              { id: '7d' as const, label: 'Last 7 days' },
              { id: '30d' as const, label: 'Last 30 days' },
              { id: 'old30' as const, label: 'Older than 30d' },
              { id: 'old90' as const, label: 'Older than 90d' },
            ] as { id: DatePreset; label: string }[]
          ).map((p) => {
            const active = activePreset === p.id;
            return (
              <Button
                variant="ghost"
                key={p.id}
                type="button"
                data-testid={`date-preset-${p.id}`}
                aria-pressed={active}
                onClick={() => onApplyPreset(p.id)}
                className={`h-auto justify-center rounded-full border px-2.5 py-1.5 text-center text-[11px] font-medium shadow-none outline-none transition-colors cursor-pointer focus-visible:border-transparent focus-visible:ring-0 ${
                  active
                    ? 'border-[var(--cv-accent)]/30 bg-[var(--cv-accent-container)] text-[var(--cv-accent-ink)] hover:bg-[var(--cv-accent-container)] hover:text-[var(--cv-accent-ink)]'
                    : 'border-[var(--cv-border)] bg-[var(--cv-surface-tonal)]/50 text-[var(--cv-ink-muted)] hover:bg-[var(--cv-surface-tonal)] hover:text-[var(--cv-ink)] dark:bg-[var(--cv-surface-tonal)]/50 dark:hover:bg-[var(--cv-surface-tonal)]'
                }`}
              >
                {p.label}
              </Button>
            );
          })}
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2 border-t border-[var(--cv-border)] pt-3">
        <FilterDateField
          label="After"
          value={afterDate}
          placeholder="Any date"
          testId="date-after-field"
          onChange={(value) => onSetDateTokens(value || undefined, beforeDate || undefined)}
        />
        <FilterDateField
          label="Before"
          value={beforeDate}
          placeholder="Any date"
          testId="date-before-field"
          onChange={(value) => onSetDateTokens(afterDate || undefined, value || undefined)}
        />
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
                    ? 'border-[var(--cv-accent)] bg-[var(--cv-accent)] text-[var(--cv-on-accent)]'
                    : 'border-[var(--cv-border-strong)] bg-[var(--cv-surface)]'
                }`}
              >
                {checked && <Check className="h-2.5 w-2.5" />}
              </span>
              <SourceIcon source={src} className="h-3.5 w-3.5 shrink-0" />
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

function FilterSearchTab({
  searchScope,
  searchRole,
  onChangeSearchScope,
  onChangeSearchRole,
}: {
  searchScope: SearchScope;
  searchRole: SearchRole;
  onChangeSearchScope: (scope: SearchScope) => void;
  onChangeSearchRole: (role: SearchRole) => void;
}) {
  const scopeOptions: { id: SearchScope; label: string }[] = [
    { id: 'all', label: 'Title + Chat' },
    { id: 'title', label: 'Chat titles only' },
  ];
  const roleOptions: { id: SearchRole; label: string }[] = [
    { id: 'all', label: 'All messages' },
    { id: 'user', label: 'My prompts' },
    { id: 'assistant', label: 'AI replies' },
    { id: 'tools', label: 'Tools & thinking' },
  ];
  const roleDisabled = searchScope === 'title';

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <span className="block text-[11px] font-medium text-[var(--cv-ink-muted)]">
          Search scope
        </span>
        <div
          role="tablist"
          aria-label="Search scope"
          className="grid grid-cols-2 gap-1 rounded-lg bg-[var(--cv-surface-tonal)]/60 p-1"
        >
          {scopeOptions.map((option) => {
            const active = searchScope === option.id;
            return (
              <Button
                variant="ghost"
                key={option.id}
                type="button"
                role="tab"
                aria-selected={active}
                data-testid={`search-scope-${option.id}`}
                onClick={() => onChangeSearchScope(option.id)}
                className={`h-auto justify-center rounded-md border-0 px-2 py-1.5 text-[11px] font-medium shadow-none outline-none transition-colors cursor-pointer focus-visible:border-transparent focus-visible:ring-0 ${
                  active
                    ? 'bg-[var(--cv-surface)] text-[var(--cv-ink)] hover:bg-[var(--cv-surface)] hover:text-[var(--cv-ink)]'
                    : 'bg-transparent text-[var(--cv-ink-muted)] hover:bg-transparent hover:text-[var(--cv-ink)]'
                }`}
              >
                {option.label}
              </Button>
            );
          })}
        </div>
      </div>

      <div className="space-y-2">
        <span className="block text-[11px] font-medium text-[var(--cv-ink-muted)]">
          Search in
        </span>
        <div
          role="tablist"
          aria-label="Search in"
          aria-disabled={roleDisabled}
          className={`grid grid-cols-2 gap-1 rounded-lg bg-[var(--cv-surface-tonal)]/60 p-1 ${
            roleDisabled ? 'opacity-50' : ''
          }`}
        >
          {roleOptions.map((option) => {
            const active = !roleDisabled && searchRole === option.id;
            return (
              <Button
                variant="ghost"
                key={option.id}
                type="button"
                role="tab"
                aria-selected={active}
                disabled={roleDisabled}
                data-testid={`search-role-${option.id}`}
                onClick={() => onChangeSearchRole(option.id)}
                className={`h-auto justify-center rounded-md border-0 px-2 py-1.5 text-[11px] font-medium shadow-none outline-none transition-colors cursor-pointer focus-visible:border-transparent focus-visible:ring-0 disabled:cursor-not-allowed ${
                  active
                    ? 'bg-[var(--cv-surface)] text-[var(--cv-ink)] hover:bg-[var(--cv-surface)] hover:text-[var(--cv-ink)]'
                    : 'bg-transparent text-[var(--cv-ink-muted)] hover:bg-transparent hover:text-[var(--cv-ink)] disabled:hover:text-[var(--cv-ink-muted)]'
                }`}
              >
                {option.label}
              </Button>
            );
          })}
        </div>
        {roleDisabled && (
          <p className="text-[11px] text-[var(--cv-ink-subtle)]">
            Switch scope to Title + Chat to search inside messages.
          </p>
        )}
      </div>
    </div>
  );
}

function FilterPopoverBody({
  filterTab,
  searchScope,
  searchRole,
  onChangeSearchScope,
  onChangeSearchRole,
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
  searchScope: SearchScope;
  searchRole: SearchRole;
  onChangeSearchScope: (scope: SearchScope) => void;
  onChangeSearchRole: (role: SearchRole) => void;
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
      {filterTab === 'search' && (
        <FilterSearchTab
          searchScope={searchScope}
          searchRole={searchRole}
          onChangeSearchScope={onChangeSearchScope}
          onChangeSearchRole={onChangeSearchRole}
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
        <TooltipHint key={`${tok.key}-${tok.value}-${idx}`} content="Click to remove filter">
        <Button variant="outline" size="xs"
          key={`${tok.key}-${tok.value}-${idx}`}
          type="button"
          onClick={() => onRemoveToken(idx)}
          data-testid={`filter-token-${tok.key}-${tok.value}`}
          className={`inline-flex h-auto items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-[11px] font-medium shadow-none cursor-pointer ${
            tok.key === 'excludeTag'
              ? 'border-[var(--cv-danger)]/30 bg-[var(--cv-danger-bg)] text-[var(--cv-danger)] hover:bg-[var(--cv-danger-bg)] hover:text-[var(--cv-danger)] dark:bg-[var(--cv-danger-bg)]'
              : 'border-[var(--cv-accent)]/25 bg-[var(--cv-accent-container)] text-[var(--cv-accent-ink)] hover:bg-[var(--cv-accent-container)] hover:text-[var(--cv-accent-ink)] dark:bg-[var(--cv-accent-container)]'
          }`}
        >
          <span>{filterTokenLabel(tok)}</span>
          <X className="h-3 w-3 opacity-70" />
        </Button>
        </TooltipHint>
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
            placeholder="Saved search name…"
            className="h-6 w-40 rounded border-[var(--cv-accent)] bg-[var(--cv-surface)] px-2 py-0 text-[11px] text-[var(--cv-ink)] shadow-none focus:outline-none focus-visible:border-[var(--cv-accent)] focus-visible:ring-0 dark:bg-[var(--cv-surface)]"
          />
          <Button variant="default" size="xs"
            type="button"
            onClick={onCommitSmartList}
            className="h-auto rounded bg-[var(--cv-accent)] px-2 py-0.5 text-[11px] font-medium text-[var(--cv-on-accent)] shadow-none hover:bg-[var(--cv-accent-hover)] cursor-pointer"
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
          <span>Save search</span>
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
  savedLists,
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
  | 'savedLists'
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
    <div className="relative flex h-10 min-w-0 flex-1 items-center gap-2 rounded-lg bg-[var(--cv-surface)] px-3 transition-colors sm:min-w-[200px]">
      <Search className="h-3.5 w-3.5 shrink-0 text-[var(--cv-ink-subtle)]" />
      <FilterSearchInput
        chats={chats}
        savedLists={savedLists}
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
      <PopoverTrigger
        render={
          <Button
            variant="ghost"
            size="sm"
            type="button"
            aria-label="Filters"
            data-testid="filter-menu-btn"
            className={`inline-flex h-10 shrink-0 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium whitespace-nowrap transition-colors cursor-pointer sm:px-3 ${
              activeFilterCount > 0 || open
                ? 'border-[var(--cv-accent)] bg-[var(--cv-accent-container)]/70 text-[var(--cv-accent-ink)] hover:bg-[var(--cv-accent-container)]/70 hover:text-[var(--cv-accent-ink)]'
                : 'border-[var(--cv-border)] bg-[var(--cv-surface)] text-[var(--cv-ink)] hover:bg-[var(--cv-surface-tonal)] hover:text-[var(--cv-ink)]'
            }`}
          />
        }
      >
        <SlidersHorizontal className="h-3.5 w-3.5 opacity-80" />
        <span className="hidden sm:inline">Filters</span>
        {activeFilterCount > 0 && (
          <span className="font-mono text-[10px] tabular-nums opacity-85">
            ({activeFilterCount})
          </span>
        )}
        <ChevronDown className="hidden h-3 w-3 opacity-70 sm:inline" />
      </PopoverTrigger>
      <PopoverContent
        align="end"
        sideOffset={6}
        data-testid="filter-popover"
        className="w-[min(20rem,calc(100vw-1.5rem))] overflow-hidden rounded-xl border border-[var(--cv-border)] bg-[var(--cv-surface)] p-0 shadow-xl"
      >
        <FilterPopoverTabs filterTab={filterTab} onSelect={onSelectTab} />
        {body}
      </PopoverContent>
    </Popover>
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
  onSaveSmartList,
  smartLists = [],
  savedLists = [],
  onApplySmartList,
  onTogglePinSmartList,
  onDeleteSmartList,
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

  const debouncedTagSearch = useDebouncedValue(tagSearch, 150);
  const {
    sourceCounts,
    selectedTags,
    excludedTags,
    selectedProviders,
    afterDate,
    beforeDate,
    filteredTagList,
  } = useFilterToolbarData(chats, tokens, debouncedTagSearch);

  const activeFilterCount = tokens.length;
  const hasAnyFilter =
    tokens.length > 0 || (!isFilterDraftText(freeText) && freeText.trim().length > 0);

  const applyDatePreset = (preset: DatePreset) => {
    if (preset === 'all') onSetDateTokens(undefined, undefined);
    else if (preset === '7d') onSetDateTokens(shiftDate(7), undefined);
    else if (preset === '30d') onSetDateTokens(shiftDate(30), undefined);
    else if (preset === 'old30') onSetDateTokens(undefined, shiftDate(30));
    else if (preset === 'old90') onSetDateTokens(undefined, shiftDate(90));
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
      {/* Row 1: Search input + Filters popover */}
      <div className="flex items-center gap-2">
        <FilterSearchBox
          chats={chats}
          savedLists={savedLists}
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
        <FiltersPopover
          open={filtersOpen}
          onOpenChange={setFiltersOpen}
          activeFilterCount={activeFilterCount}
          filterTab={filterTab}
          onSelectTab={setFilterTab}
          body={
            <FilterPopoverBody
              filterTab={filterTab}
              searchScope={searchScope}
              searchRole={searchRole}
              onChangeSearchScope={onChangeSearchScope}
              onChangeSearchRole={onChangeSearchRole}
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
        <SavedSearchesMenu
          smartLists={smartLists}
          onApplySmartList={onApplySmartList}
          onTogglePinSmartList={onTogglePinSmartList}
          onDeleteSmartList={onDeleteSmartList}
        />
      </div>

      {smartLists.some((list) => list.pinned) && (
        <div className="flex flex-wrap items-center gap-1.5" data-testid="pinned-saved-searches">
          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--cv-ink-muted)]">
            <Pin className="h-3 w-3" />
            Pinned searches
          </span>
          {smartLists
            .filter((list) => list.pinned)
            .map((list) => (
              <TooltipHint
                key={list.smart_id}
                content={formatFilterQuerySummary(list.tokens, list.freeText, list.tagMatchMode)}
              >
              <Button
                key={list.smart_id}
                type="button"
                variant="outline"
                size="xs"
                data-testid={`pinned-saved-search-${list.smart_id}`}
                onClick={() => onApplySmartList?.(list)}
                className="h-auto gap-1.5 rounded-full border-[var(--cv-border)] bg-[var(--cv-surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--cv-ink)] shadow-none hover:bg-[var(--cv-surface-tonal)] cursor-pointer"
              >
                <Pin className="h-3 w-3 text-[var(--cv-accent)]" />
                <span>{list.name}</span>
              </Button>
              </TooltipHint>
            ))}
        </div>
      )}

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
