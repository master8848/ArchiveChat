import { useEffect, useMemo, useRef, useState } from 'react';
import { Search, Snowflake, X } from 'lucide-react';
import type { ParsedFilterToken, SourcePlatform } from '../../types/vault';
import { SOURCE_LABELS, SOURCE_SLUG } from '../../utils/format';

type FilterKey = ParsedFilterToken['key'];

interface Suggestion {
  kind: 'key' | 'value';
  insertKey: FilterKey;
  insertValue?: string;
  label: string;
  description: string;
}

const KEY_DEFS: { key: FilterKey; description: string }[] = [
  { key: 'provider', description: 'Source app or coding agent' },
  { key: 'project', description: 'Workspace or archived folder name' },
  { key: 'tag', description: 'Tag assigned at import' },
  { key: 'is', description: 'Flag: ascii, non-ascii, pinned, hidden, stub, cold, live' },
  { key: 'has', description: 'Content: thinking, tools, attachment' },
  { key: 'tier', description: 'Storage tier: live or cold' },
];

export function GitHubFilterBar({
  tokens,
  freeText,
  includeCold,
  skippedColdCount,
  availableProviders,
  availableProjects,
  availableTags,
  onAddToken,
  onRemoveToken,
  onChangeFreeText,
  onClearAll,
  onToggleIncludeCold,
}: {
  tokens: ParsedFilterToken[];
  freeText: string;
  includeCold: boolean;
  skippedColdCount: number;
  availableProviders: SourcePlatform[];
  availableProjects: string[];
  availableTags: string[];
  onAddToken: (token: ParsedFilterToken) => void;
  onRemoveToken: (index: number) => void;
  onChangeFreeText: (value: string) => void;
  onClearAll: () => void;
  onToggleIncludeCold: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [highlightIdx, setHighlightIdx] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onOutsideClick = (e: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onOutsideClick);
    return () => document.removeEventListener('mousedown', onOutsideClick);
  }, []);

  const suggestions: Suggestion[] = useMemo(() => {
    const trimmed = freeText.trimStart();
    const colonIdx = trimmed.indexOf(':');

    if (colonIdx > 0) {
      const rawKey = trimmed.slice(0, colonIdx).toLowerCase() as FilterKey;
      const rawVal = trimmed.slice(colonIdx + 1).toLowerCase();

      if (rawKey === 'provider') {
        return availableProviders
          .map((src) => ({
            kind: 'value' as const,
            insertKey: 'provider' as const,
            insertValue: SOURCE_SLUG[src],
            label: `provider:${SOURCE_SLUG[src]}`,
            description: SOURCE_LABELS[src],
          }))
          .filter((s) => s.label.toLowerCase().includes(rawVal) || s.description.toLowerCase().includes(rawVal));
      }

      if (rawKey === 'project') {
        return availableProjects
          .map((p) => ({
            kind: 'value' as const,
            insertKey: 'project' as const,
            insertValue: p,
            label: `project:${p}`,
            description: 'Workspace / archive folder',
          }))
          .filter((s) => s.insertValue!.toLowerCase().includes(rawVal));
      }

      if (rawKey === 'tag') {
        return availableTags
          .map((t) => ({
            kind: 'value' as const,
            insertKey: 'tag' as const,
            insertValue: t,
            label: `tag:${t}`,
            description: 'Import tag',
          }))
          .filter((s) => s.insertValue!.toLowerCase().includes(rawVal));
      }

      if (rawKey === 'tier') {
        return [
          {
            kind: 'value' as const,
            insertKey: 'tier' as const,
            insertValue: 'live',
            label: 'tier:live',
            description: 'Included in instant search',
          },
          {
            kind: 'value' as const,
            insertKey: 'tier' as const,
            insertValue: 'cold',
            label: 'tier:cold',
            description: 'Compressed cold archive',
          },
        ].filter((s) => s.insertValue!.includes(rawVal));
      }

      if (rawKey === 'is') {
        return [
          { value: 'ascii', desc: 'Contains ASCII diagrams or tables' },
          { value: 'non-ascii', desc: 'Exclude ASCII-heavy chats' },
          { value: 'pinned', desc: 'Pinned conversations' },
          { value: 'hidden', desc: 'Hidden from default view' },
          { value: 'cold', desc: 'Hard-archived (Cold tier)' },
          { value: 'stub', desc: 'Contains dropped metadata stubs' },
        ]
          .filter((o) => o.value.includes(rawVal))
          .map((o) => ({
            kind: 'value' as const,
            insertKey: 'is' as const,
            insertValue: o.value,
            label: `is:${o.value}`,
            description: o.desc,
          }));
      }

      if (rawKey === 'has') {
        return [
          { value: 'thinking', desc: 'Includes thinking traces' },
          { value: 'tools', desc: 'Includes tool calls or outputs' },
          { value: 'attachment', desc: 'Includes attachments' },
        ]
          .filter((o) => o.value.includes(rawVal))
          .map((o) => ({
            kind: 'value' as const,
            insertKey: 'has' as const,
            insertValue: o.value,
            label: `has:${o.value}`,
            description: o.desc,
          }));
      }
    }

    const q = trimmed.toLowerCase();
    const keyItems: Suggestion[] = KEY_DEFS.filter(
      (d) => !q || d.key.startsWith(q)
    ).map((d) => ({
      kind: 'key',
      insertKey: d.key,
      label: `${d.key}:`,
      description: d.description,
    }));

    const quickExamples: Suggestion[] = (
      [
        {
          kind: 'value' as const,
          insertKey: 'is' as const,
          insertValue: 'ascii',
          label: 'is:ascii',
          description: 'ASCII-heavy compression candidates',
        },
        {
          kind: 'value' as const,
          insertKey: 'is' as const,
          insertValue: 'non-ascii',
          label: 'is:non-ascii',
          description: 'Plain prose & standard chats only',
        },
        {
          kind: 'value' as const,
          insertKey: 'is' as const,
          insertValue: 'hidden',
          label: 'is:hidden',
          description: 'Show hidden conversations',
        },
      ] satisfies Suggestion[]
    ).filter((s) => !q || s.label.includes(q));

    return [...keyItems, ...quickExamples];
  }, [freeText, availableProviders, availableProjects, availableTags]);

  useEffect(() => {
    setHighlightIdx(0);
  }, [suggestions.length, freeText]);

  const applySuggestion = (s: Suggestion) => {
    if (s.kind === 'key') {
      onChangeFreeText(`${s.insertKey}:`);
      setOpen(true);
      inputRef.current?.focus();
    } else if (s.insertValue) {
      onAddToken({ key: s.insertKey, value: s.insertValue });
      onChangeFreeText('');
      setOpen(true);
      inputRef.current?.focus();
    }
  };

  const commitTypedToken = () => {
    const raw = freeText.trim();
    const colonIdx = raw.indexOf(':');
    if (colonIdx > 0) {
      const k = raw.slice(0, colonIdx).toLowerCase();
      const v = raw.slice(colonIdx + 1).trim();
      if (
        v &&
        ['provider', 'tag', 'project', 'tier', 'is', 'has'].includes(k)
      ) {
        onAddToken({ key: k as FilterKey, value: v });
        onChangeFreeText('');
        return true;
      }
    }
    return false;
  };

  const hasAnyFilter = tokens.length > 0 || freeText.trim().length > 0;

  return (
    <div ref={containerRef} className="relative w-full">
      <div
        className={`flex min-h-10 flex-wrap items-center gap-1.5 rounded-lg border bg-[var(--cv-surface)] px-3 py-1.5 transition-colors ${
          open
            ? 'border-[var(--cv-accent)] ring-2 ring-[var(--cv-accent)]/15'
            : 'border-[var(--cv-border)] hover:border-[var(--cv-border-strong)]'
        }`}
      >
        <Search className="h-3.5 w-3.5 shrink-0 text-[var(--cv-ink-subtle)]" />

        {tokens.map((tok, idx) => (
          <span
            key={`${tok.key}-${tok.value}-${idx}`}
            data-testid={`filter-token-${tok.key}-${tok.value}`}
            className="inline-flex items-center gap-1 rounded bg-[var(--cv-accent-container)] px-2 py-0.5 font-mono text-[11px] font-medium text-[var(--cv-accent-ink)]"
          >
            <span className="opacity-75">{tok.key}:</span>
            <span>{tok.value}</span>
            <button
              type="button"
              onClick={() => onRemoveToken(idx)}
              aria-label={`Remove filter ${tok.key}:${tok.value}`}
              className="ml-0.5 opacity-70 hover:opacity-100 cursor-pointer"
            >
              <X className="h-3 w-3" />
            </button>
          </span>
        ))}

        <input
          ref={inputRef}
          type="text"
          value={freeText}
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            onChangeFreeText(e.target.value);
            setOpen(true);
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setOpen(true);
              setHighlightIdx((i) => Math.min(suggestions.length - 1, i + 1));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setHighlightIdx((i) => Math.max(0, i - 1));
            } else if (e.key === 'Escape') {
              setOpen(false);
            } else if (e.key === 'Enter') {
              if (open && suggestions[highlightIdx]) {
                e.preventDefault();
                applySuggestion(suggestions[highlightIdx]);
              } else if (commitTypedToken()) {
                e.preventDefault();
              }
            } else if (
              e.key === 'Backspace' &&
              freeText === '' &&
              tokens.length > 0
            ) {
              onRemoveToken(tokens.length - 1);
            }
          }}
          placeholder={
            tokens.length === 0
              ? 'Filter chats... (provider:, project:, tag:, is:ascii, is:non-ascii)'
              : 'Add filter or search text...'
          }
          aria-label="Filter and search chats"
          data-testid="github-filter-input"
          className="min-w-[160px] flex-1 bg-transparent text-xs text-[var(--cv-ink)] placeholder:text-[var(--cv-ink-subtle)] focus:outline-none"
        />

        {hasAnyFilter && (
          <button
            type="button"
            onClick={onClearAll}
            aria-label="Clear all filters"
            className="rounded px-1.5 py-0.5 text-[11px] text-[var(--cv-ink-subtle)] hover:bg-[var(--cv-surface-tonal)] hover:text-[var(--cv-ink)] cursor-pointer"
          >
            Clear
          </button>
        )}

        <div className="h-4 w-px bg-[var(--cv-border)] mx-0.5" />

        <button
          type="button"
          onClick={onToggleIncludeCold}
          data-testid="filter-toggle-cold"
          title={
            includeCold
              ? 'Deep search active (includes Cold archive)'
              : 'Instant search (excludes Cold archive)'
          }
          className={`inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            includeCold
              ? 'bg-[var(--cv-accent-container)] text-[var(--cv-accent-ink)]'
              : 'text-[var(--cv-ink-muted)] hover:bg-[var(--cv-surface-tonal)] hover:text-[var(--cv-ink)]'
          }`}
        >
          <Snowflake className="h-3 w-3" />
          <span>{includeCold ? 'Deep +Cold' : 'Instant'}</span>
          {!includeCold && skippedColdCount > 0 && (
            <span className="font-mono text-[10px] text-[var(--cv-accent)]">
              +{skippedColdCount}
            </span>
          )}
        </button>
      </div>

      {/* Suggestion Popup */}
      {open && suggestions.length > 0 && (
        <div
          role="listbox"
          aria-label="Filter suggestions"
          data-testid="filter-suggestion-popup"
          className="cv-scroll absolute left-0 right-0 top-[calc(100%+6px)] z-30 max-h-72 overflow-y-auto rounded-xl border border-[var(--cv-border)] bg-[var(--cv-surface)] p-1.5 shadow-lg"
        >
          {suggestions.map((item, idx) => {
            const active = idx === highlightIdx;
            return (
              <button
                key={`${item.kind}-${item.label}`}
                type="button"
                role="option"
                aria-selected={active}
                onMouseEnter={() => setHighlightIdx(idx)}
                onMouseDown={(e) => {
                  e.preventDefault();
                  applySuggestion(item);
                }}
                className={`flex w-full items-center justify-between gap-4 rounded-lg px-3 py-2 text-left text-xs transition-colors cursor-pointer ${
                  active
                    ? 'bg-[var(--cv-accent-container)] text-[var(--cv-accent-ink)]'
                    : 'text-[var(--cv-ink)] hover:bg-[var(--cv-surface-tonal)]'
                }`}
              >
                <span className="font-mono font-medium whitespace-nowrap">
                  {item.label}
                </span>
                <span
                  className={`truncate text-[11px] ${
                    active ? 'text-[var(--cv-accent-ink)]/80' : 'text-[var(--cv-ink-subtle)]'
                  }`}
                >
                  {item.description}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
