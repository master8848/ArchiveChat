import { useEffect, useMemo, useRef, useState } from 'react';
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
  Snowflake,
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

type FilterTab = 'tags' | 'date' | 'source';

export function FilterToolbar({
  chats,
  tokens,
  freeText,
  includeCold,
  skippedColdCount,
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
  onToggleIncludeCold,
  onChangeTagMatchMode,
  onChangeSearchScope,
  onChangeSearchRole,
  onChangeSortBy,
  onSaveSmartList,
}: {
  chats: Chat[];
  tokens: ParsedFilterToken[];
  freeText: string;
  includeCold: boolean;
  skippedColdCount: number;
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
  onToggleIncludeCold: () => void;
  onChangeTagMatchMode: (mode: TagMatchMode) => void;
  onChangeSearchScope: (scope: SearchScope) => void;
  onChangeSearchRole: (role: SearchRole) => void;
  onChangeSortBy: (sort: SortOption) => void;
  onSaveSmartList: (name: string) => void;
}) {
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [filterTab, setFilterTab] = useState<FilterTab>('tags');
  const [tagSearch, setTagSearch] = useState('');
  const [savingSmart, setSavingSmart] = useState(false);
  const [smartName, setSmartName] = useState('');
  const barRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (focusSearchToken && focusSearchToken > 0) {
      window.requestAnimationFrame(() => searchInputRef.current?.focus());
    }
  }, [focusSearchToken]);

  useEffect(() => {
    const onOutside = (e: MouseEvent) => {
      if (barRef.current && !barRef.current.contains(e.target as Node)) {
        setFiltersOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setFiltersOpen(false);
        setSavingSmart(false);
      }
    };
    document.addEventListener('mousedown', onOutside);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('keydown', onKey);
    };
  }, []);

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
  const excludedTags = tokens
    .filter((t) => t.key === 'excludeTag')
    .map((t) => t.value);
  const selectedProviders = tokens
    .filter((t) => t.key === 'provider')
    .map((t) => t.value);
  const afterDate = tokens.find((t) => t.key === 'after')?.value ?? '';
  const beforeDate = tokens.find((t) => t.key === 'before')?.value ?? '';

  const filteredTagList = useMemo(() => {
    const q = tagSearch.trim().toLowerCase();
    return tagCounts.filter(([tag]) => !q || tag.toLowerCase().includes(q));
  }, [tagCounts, tagSearch]);

  const activeFilterCount = tokens.length + (includeCold ? 1 : 0);
  const hasAnyFilter = tokens.length > 0 || freeText.trim().length > 0;

  const commitPowerSyntax = () => {
    const raw = freeText.trim();
    if (raw.startsWith('-#') || raw.startsWith('-tag:')) {
      const val = raw.replace(/^(-#|(-tag:))/, '').trim();
      if (val) {
        onAddToken({ key: 'excludeTag', value: val });
        onChangeFreeText('');
      }
      return;
    }
    if (raw.startsWith('#')) {
      const val = raw.slice(1).trim();
      if (val) {
        onAddToken({ key: 'tag', value: val });
        onChangeFreeText('');
      }
      return;
    }
    const colonIdx = raw.indexOf(':');
    if (colonIdx > 0) {
      const k = raw.slice(0, colonIdx).toLowerCase();
      const v = raw.slice(colonIdx + 1).trim();
      if (
        v &&
        ['provider', 'tag', 'project', 'tier', 'is', 'has', 'before', 'after'].includes(k)
      ) {
        if (k === 'before') {
          onSetDateTokens(afterDate || undefined, v);
        } else if (k === 'after') {
          onSetDateTokens(v, beforeDate || undefined);
        } else {
          onAddToken({ key: k as ParsedFilterToken['key'], value: v });
        }
        onChangeFreeText('');
      }
    }
  };

  const applyDatePreset = (preset: 'all' | '7d' | '30d' | 'old30' | 'old90') => {
    const today = new Date('2026-12-29T12:00:00Z');
    const shift = (days: number) => {
      const d = new Date(today.getTime() - days * 86400000);
      return d.toISOString().slice(0, 10);
    };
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

  const formatTokenLabel = (tok: ParsedFilterToken) => {
    if (tok.key === 'tag') return `#${tok.value}`;
    if (tok.key === 'excludeTag') return `−#${tok.value}`;
    return `${tok.key}:${tok.value}`;
  };

  return (
    <div ref={barRef} className="space-y-2.5">
      {/* Row 1: Search input + Scope toggle + Filters popover + Sort */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex h-10 min-w-[200px] flex-1 items-center gap-2 rounded-lg border border-[var(--cv-border)] bg-[var(--cv-surface)] px-3 focus-within:border-[var(--cv-accent)] focus-within:ring-2 focus-within:ring-[var(--cv-accent)]/15 transition-colors">
          <Search className="h-3.5 w-3.5 shrink-0 text-[var(--cv-ink-subtle)]" />
          <input
            ref={searchInputRef}
            type="text"
            value={freeText}
            onChange={(e) => onChangeFreeText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commitPowerSyntax();
            }}
            placeholder={
              searchScope === 'title'
                ? 'Search chat titles…'
                : searchRole === 'user'
                  ? 'Search your prompts…'
                  : searchRole === 'assistant'
                    ? 'Search AI replies…'
                    : searchRole === 'tools'
                      ? 'Search tool calls, outputs & thinking…'
                      : 'Search titles & chats… (#tag, before:2026-12-01)'
            }
            aria-label="Search chats"
            data-testid="github-filter-input"
            className="min-w-0 flex-1 bg-transparent text-xs text-[var(--cv-ink)] placeholder:text-[var(--cv-ink-subtle)] focus:outline-none"
          />
          {freeText ? (
            <button
              type="button"
              onClick={() => onChangeFreeText('')}
              aria-label="Clear search text"
              className="rounded p-0.5 text-[var(--cv-ink-subtle)] hover:text-[var(--cv-ink)] cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          ) : (
            <kbd className="hidden sm:inline-block shrink-0 rounded border border-[var(--cv-border)] bg-[var(--cv-surface-tonal)] px-1.5 py-0.5 font-mono text-[10px] leading-none text-[var(--cv-ink-subtle)]">
              ⌘⇧F
            </kbd>
          )}
        </div>

        {/* Title vs Title + Chat segmented toggle */}
        <div
          role="tablist"
          aria-label="Search scope"
          className="inline-flex h-10 items-center rounded-lg border border-[var(--cv-border)] bg-[var(--cv-surface-tonal)]/70 p-0.5 text-xs shrink-0"
        >
          <button
            type="button"
            role="tab"
            aria-selected={searchScope === 'title'}
            data-testid="search-scope-title"
            onClick={() => onChangeSearchScope('title')}
            className={`h-full rounded-md px-2.5 font-medium whitespace-nowrap transition-colors cursor-pointer ${
              searchScope === 'title'
                ? 'bg-[var(--cv-surface)] text-[var(--cv-ink)] shadow-xs'
                : 'text-[var(--cv-ink-muted)] hover:text-[var(--cv-ink)]'
            }`}
          >
            Title
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={searchScope === 'all'}
            data-testid="search-scope-all"
            onClick={() => onChangeSearchScope('all')}
            className={`h-full rounded-md px-2.5 font-medium whitespace-nowrap transition-colors cursor-pointer ${
              searchScope === 'all'
                ? 'bg-[var(--cv-surface)] text-[var(--cv-ink)] shadow-xs'
                : 'text-[var(--cv-ink-muted)] hover:text-[var(--cv-ink)]'
            }`}
          >
            Title + Chat
          </button>
        </div>

        {/* Unified Filters popover (Tags, Date, Source, Cold) */}
        <div className="relative shrink-0">
          <button
            type="button"
            onClick={() => setFiltersOpen((v) => !v)}
            data-testid="filter-menu-btn"
            className={`inline-flex h-10 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
              activeFilterCount > 0 || filtersOpen
                ? 'border-[var(--cv-accent)] bg-[var(--cv-accent-container)]/70 text-[var(--cv-accent-ink)]'
                : 'border-[var(--cv-border)] bg-[var(--cv-surface)] text-[var(--cv-ink)] hover:bg-[var(--cv-surface-tonal)]'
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
          </button>

          {filtersOpen && (
            <div
              data-testid="filter-popover"
              className="absolute right-0 top-[calc(100%+6px)] z-30 w-80 rounded-xl border border-[var(--cv-border)] bg-[var(--cv-surface)] shadow-xl overflow-hidden"
            >
              {/* Popover tabs */}
              <div className="grid grid-cols-3 border-b border-[var(--cv-border)] bg-[var(--cv-surface-tonal)]/40 text-xs">
                {[
                  { id: 'tags' as const, label: '# Tags', icon: Hash },
                  { id: 'date' as const, label: 'Date', icon: Calendar },
                  { id: 'source' as const, label: 'Source', icon: Layers },
                ].map((t) => {
                  const active = filterTab === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setFilterTab(t.id)}
                      className={`py-2.5 text-center font-medium transition-colors border-b-2 cursor-pointer ${
                        active
                          ? 'border-[var(--cv-accent)] text-[var(--cv-accent)] bg-[var(--cv-surface)]'
                          : 'border-transparent text-[var(--cv-ink-muted)] hover:text-[var(--cv-ink)]'
                      }`}
                    >
                      {t.label}
                    </button>
                  );
                })}
              </div>

              <div className="p-3 space-y-2.5">
                {filterTab === 'tags' && (
                  <>
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex flex-1 items-center gap-2 rounded-lg border border-[var(--cv-border)] bg-[var(--cv-surface-tonal)]/60 px-2.5 py-1.5">
                        <Search className="h-3 w-3 shrink-0 text-[var(--cv-ink-subtle)]" />
                        <input
                          type="text"
                          value={tagSearch}
                          onChange={(e) => setTagSearch(e.target.value)}
                          placeholder="Find #tag…"
                          className="min-w-0 flex-1 bg-transparent text-xs text-[var(--cv-ink)] placeholder:text-[var(--cv-ink-subtle)] focus:outline-none"
                        />
                      </div>
                      <div
                        role="tablist"
                        aria-label="Tag match mode"
                        className="inline-flex rounded-md bg-[var(--cv-surface-tonal)] p-0.5 text-[11px] shrink-0"
                      >
                        <button
                          type="button"
                          role="tab"
                          aria-selected={tagMatchMode === 'any'}
                          onClick={() => onChangeTagMatchMode('any')}
                          className={`rounded px-2 py-0.5 font-medium cursor-pointer ${
                            tagMatchMode === 'any'
                              ? 'bg-[var(--cv-surface)] text-[var(--cv-ink)] shadow-xs'
                              : 'text-[var(--cv-ink-muted)]'
                          }`}
                        >
                          Any
                        </button>
                        <button
                          type="button"
                          role="tab"
                          aria-selected={tagMatchMode === 'all'}
                          onClick={() => onChangeTagMatchMode('all')}
                          className={`rounded px-2 py-0.5 font-medium cursor-pointer ${
                            tagMatchMode === 'all'
                              ? 'bg-[var(--cv-surface)] text-[var(--cv-ink)] shadow-xs'
                              : 'text-[var(--cv-ink-muted)]'
                          }`}
                        >
                          All
                        </button>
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
                            <button
                              type="button"
                              onClick={() => {
                                if (isInc) {
                                  onRemoveTokenByMatch('tag', tag);
                                } else {
                                  if (isExc) onRemoveTokenByMatch('excludeTag', tag);
                                  onAddToken({ key: 'tag', value: tag });
                                }
                              }}
                              className="flex min-w-0 flex-1 items-center gap-2 text-left text-xs cursor-pointer"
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
                                  isExc
                                    ? 'line-through text-[var(--cv-danger)]'
                                    : 'text-[var(--cv-ink)]'
                                }`}
                              >
                                #{tag}
                              </span>
                            </button>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <span className="font-mono text-[10px] tabular-nums text-[var(--cv-ink-subtle)]">
                                {count}
                              </span>
                              <button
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
                                className={`flex h-5 w-5 items-center justify-center rounded cursor-pointer ${
                                  isExc
                                    ? 'bg-[var(--cv-danger-bg)] text-[var(--cv-danger)]'
                                    : 'text-[var(--cv-ink-subtle)] hover:bg-[var(--cv-danger-bg)] hover:text-[var(--cv-danger)]'
                                }`}
                              >
                                <Minus className="h-3 w-3" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </>
                )}

                {filterTab === 'date' && (
                  <div className="space-y-3">
                    <div className="grid grid-cols-2 gap-1.5">
                      {[
                        { id: '7d' as const, label: 'Last 7 days' },
                        { id: '30d' as const, label: 'Last 30 days' },
                        { id: 'old30' as const, label: 'Older than 30d' },
                        { id: 'old90' as const, label: 'Older than 90d' },
                      ].map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => applyDatePreset(p.id)}
                          className="rounded-lg border border-[var(--cv-border)] bg-[var(--cv-surface-tonal)]/50 px-2.5 py-1.5 text-left text-[11px] font-medium text-[var(--cv-ink)] hover:border-[var(--cv-accent)] hover:text-[var(--cv-accent)] cursor-pointer"
                        >
                          {p.label}
                        </button>
                      ))}
                    </div>
                    <div className="grid grid-cols-2 gap-2 border-t border-[var(--cv-border)] pt-2.5">
                      <label className="block space-y-1">
                        <span className="text-[11px] font-medium text-[var(--cv-ink-muted)]">
                          After
                        </span>
                        <input
                          type="date"
                          value={afterDate}
                          onChange={(e) =>
                            onSetDateTokens(
                              e.target.value || undefined,
                              beforeDate || undefined
                            )
                          }
                          className="h-8 w-full rounded-lg border border-[var(--cv-border)] bg-[var(--cv-surface-tonal)] px-2 text-[11px] text-[var(--cv-ink)]"
                        />
                      </label>
                      <label className="block space-y-1">
                        <span className="text-[11px] font-medium text-[var(--cv-ink-muted)]">
                          Before
                        </span>
                        <input
                          type="date"
                          value={beforeDate}
                          onChange={(e) =>
                            onSetDateTokens(
                              afterDate || undefined,
                              e.target.value || undefined
                            )
                          }
                          className="h-8 w-full rounded-lg border border-[var(--cv-border)] bg-[var(--cv-surface-tonal)] px-2 text-[11px] text-[var(--cv-ink)]"
                        />
                      </label>
                    </div>
                  </div>
                )}

                {filterTab === 'source' && (
                  <div className="space-y-0.5">
                    {sourceCounts.map(([src, count]) => {
                      const slug = SOURCE_SLUG[src];
                      const checked = selectedProviders.includes(slug);
                      return (
                        <button
                          key={src}
                          type="button"
                          onClick={() => {
                            if (checked) onRemoveTokenByMatch('provider', slug);
                            else onAddToken({ key: 'provider', value: slug });
                          }}
                          className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-xs hover:bg-[var(--cv-surface-tonal)] cursor-pointer"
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
                            <span className="truncate text-[var(--cv-ink)]">
                              {SOURCE_LABELS[src]}
                            </span>
                          </span>
                          <span className="font-mono text-[10px] tabular-nums text-[var(--cv-ink-subtle)]">
                            {count}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}

                {/* Bottom Cold archive toggle inside popover */}
                <div className="border-t border-[var(--cv-border)] pt-2.5">
                  <button
                    type="button"
                    onClick={onToggleIncludeCold}
                    data-testid="filter-toggle-cold"
                    className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-xs font-medium transition-colors cursor-pointer ${
                      includeCold
                        ? 'bg-[var(--cv-accent-container)] text-[var(--cv-accent-ink)]'
                        : 'bg-[var(--cv-surface-tonal)]/60 text-[var(--cv-ink-muted)] hover:text-[var(--cv-ink)]'
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <Snowflake className="h-3.5 w-3.5" />
                      <span>Include Cold archive</span>
                    </span>
                    <span className="font-mono text-[10px]">
                      {includeCold
                        ? 'On'
                        : skippedColdCount > 0
                          ? `+${skippedColdCount} hidden`
                          : 'Off'}
                    </span>
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Sort select */}
        <select
          value={sortBy}
          onChange={(e) => onChangeSortBy(e.target.value as SortOption)}
          aria-label="Sort chats"
          data-testid="filter-sort-select"
          className="h-10 shrink-0 rounded-lg border border-[var(--cv-border)] bg-[var(--cv-surface)] px-2.5 text-xs font-medium text-[var(--cv-ink)] focus:border-[var(--cv-accent)] focus:outline-none cursor-pointer"
        >
          <option value="newest">Newest</option>
          <option value="oldest">Oldest</option>
          <option value="largest">Largest</option>
          <option value="messages">Most messages</option>
        </select>
      </div>

      {/* Role filter strip (only shown when searching Title + Chat) */}
      {searchScope === 'all' && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] text-[var(--cv-ink-subtle)] mr-1">
              Search in:
            </span>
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
                <button
                  key={role.id}
                  type="button"
                  data-testid={`search-role-${role.id}`}
                  onClick={() => onChangeSearchRole(role.id)}
                  className={`rounded-md px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                    active
                      ? 'bg-[var(--cv-accent-container)] text-[var(--cv-accent-ink)]'
                      : 'text-[var(--cv-ink-muted)] hover:bg-[var(--cv-surface-tonal)] hover:text-[var(--cv-ink)]'
                  }`}
                >
                  {role.label}
                </button>
              );
            })}
          </div>
          <span className="font-mono text-[11px] tabular-nums text-[var(--cv-ink-subtle)]">
            {resultCount} {resultCount === 1 ? 'chat' : 'chats'}
          </span>
        </div>
      )}

      {/* Active filter strip (only shown when tokens or query exist) */}
      {hasAnyFilter && (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 text-xs">
          {tokens.map((tok, idx) => (
            <button
              key={`${tok.key}-${tok.value}-${idx}`}
              type="button"
              onClick={() => onRemoveToken(idx)}
              data-testid={`filter-token-${tok.key}-${tok.value}`}
              title="Click to remove filter"
              className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-[11px] font-medium cursor-pointer ${
                tok.key === 'excludeTag'
                  ? 'border-[var(--cv-danger)]/30 bg-[var(--cv-danger-bg)] text-[var(--cv-danger)]'
                  : 'border-[var(--cv-accent)]/25 bg-[var(--cv-accent-container)] text-[var(--cv-accent-ink)]'
              }`}
            >
              <span>{formatTokenLabel(tok)}</span>
              <X className="h-3 w-3 opacity-70" />
            </button>
          ))}

          {selectedTags.length > 1 && (
            <span className="text-[11px] text-[var(--cv-ink-subtle)]">
              (match {tagMatchMode})
            </span>
          )}

          {savingSmart ? (
            <div className="inline-flex items-center gap-1.5">
              <input
                type="text"
                autoFocus
                value={smartName}
                onChange={(e) => setSmartName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleCommitSmartList();
                  if (e.key === 'Escape') setSavingSmart(false);
                }}
                placeholder="Smart list name…"
                className="h-6 w-40 rounded border border-[var(--cv-accent)] bg-[var(--cv-surface)] px-2 text-[11px] text-[var(--cv-ink)] focus:outline-none"
              />
              <button
                type="button"
                onClick={handleCommitSmartList}
                className="rounded bg-[var(--cv-accent)] px-2 py-0.5 text-[11px] font-medium text-white cursor-pointer"
              >
                Save
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setSavingSmart(true)}
              data-testid="save-smart-list-btn"
              className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--cv-accent)] hover:underline cursor-pointer"
            >
              <BookmarkPlus className="h-3 w-3" />
              <span>Save as smart list</span>
            </button>
          )}

          <span className="text-[var(--cv-border-strong)]" aria-hidden="true">
            ·
          </span>
          <button
            type="button"
            onClick={onClearAll}
            className="text-[11px] text-[var(--cv-ink-subtle)] hover:text-[var(--cv-ink)] hover:underline cursor-pointer"
          >
            Clear all
          </button>

          {searchScope === 'title' && (
            <span className="ml-auto font-mono text-[11px] tabular-nums text-[var(--cv-ink-subtle)]">
              {resultCount} {resultCount === 1 ? 'chat' : 'chats'}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
