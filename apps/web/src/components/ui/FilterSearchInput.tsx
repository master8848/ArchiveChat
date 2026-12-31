import { useEffect, useMemo, useRef } from 'react';
import { useCombobox } from 'downshift';
import type {
  Chat,
  ParsedFilterToken,
  SavedList,
  SearchRole,
  SearchScope,
  SourcePlatform,
} from '../../types/vault';
import { SOURCE_LABELS, SOURCE_SLUG } from '../../utils/format';
import { Button } from './button';
import { Input } from './input';
import { SourceIcon } from './source-icon';

type FilterKey = ParsedFilterToken['key'] | 'chatTitle';

interface Suggestion {
  kind: 'key' | 'value';
  insertKey: FilterKey;
  insertValue?: string;
  label: string;
  description: string;
  platform?: SourcePlatform;
}

const KEY_DEFS: { key: FilterKey; description: string }[] = [
  { key: 'chatTitle', description: 'Search chat titles only' },
  { key: 'provider', description: 'Source app or coding agent' },
  { key: 'project', description: 'Workspace or archived folder name' },
  { key: 'tag', description: 'Tag assigned at import' },
  { key: 'list', description: 'Saved list' },
  { key: 'import', description: 'Import batch / iteration id' },
  { key: 'is', description: 'Flag: ascii, non-ascii, pinned, archived, stub' },
  { key: 'has', description: 'Content: thinking, tools, attachment, subagent' },
];

const IS_OPTIONS = [
  { value: 'ascii', desc: 'Contains ASCII diagrams or tables' },
  { value: 'non-ascii', desc: 'Exclude ASCII-heavy chats' },
  { value: 'pinned', desc: 'Pinned conversations' },
  { value: 'archived', desc: 'Archived conversations only' },
  { value: 'hidden', desc: 'Alias for is:archived' },
  { value: 'stub', desc: 'Contains dropped metadata stubs' },
];

const HAS_OPTIONS = [
  { value: 'thinking', desc: 'Includes thinking traces' },
  { value: 'tools', desc: 'Includes tool calls or outputs' },
  { value: 'attachment', desc: 'Includes attachments' },
  { value: 'subagent', desc: 'Includes subagent sessions' },
];

const QUICK_EXAMPLES: Suggestion[] = [
  {
    kind: 'value',
    insertKey: 'is',
    insertValue: 'ascii',
    label: 'is:ascii',
    description: 'ASCII-heavy compression candidates',
  },
  {
    kind: 'value',
    insertKey: 'is',
    insertValue: 'non-ascii',
    label: 'is:non-ascii',
    description: 'Plain prose & standard chats only',
  },
  {
    kind: 'value',
    insertKey: 'is',
    insertValue: 'archived',
    label: 'is:archived',
    description: 'Show archived conversations only',
  },
  {
    kind: 'value',
    insertKey: 'has',
    insertValue: 'subagent',
    label: 'has:subagent',
    description: 'Chats that spawned subagents',
  },
];

function buildSuggestions(
  freeText: string,
  availableProviders: SourcePlatform[],
  availableProjects: string[],
  availableTags: string[],
  availableImports: string[],
  availableLists: string[],
): Suggestion[] {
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
          platform: src,
        }))
        .filter(
          (s) =>
            s.label.toLowerCase().includes(rawVal) ||
            s.description.toLowerCase().includes(rawVal),
        );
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
        .filter((s) => s.insertValue.toLowerCase().includes(rawVal));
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
        .filter((s) => s.insertValue.toLowerCase().includes(rawVal));
    }

    if (rawKey === 'list') {
      return availableLists
        .map((name) => ({
          kind: 'value' as const,
          insertKey: 'list' as const,
          insertValue: name,
          label: `list:${name}`,
          description: 'Saved list',
        }))
        .filter((s) => s.insertValue.toLowerCase().includes(rawVal));
    }

    if (rawKey === 'import') {
      return availableImports
        .map((id) => ({
          kind: 'value' as const,
          insertKey: 'import' as const,
          insertValue: id,
          label: `import:${id}`,
          description: 'Import batch / iteration',
        }))
        .filter((s) => s.insertValue.toLowerCase().includes(rawVal));
    }

    if (rawKey === 'chatTitle') {
      return [];
    }

    if (rawKey === 'is' || rawKey === 'has') {
      const options = rawKey === 'is' ? IS_OPTIONS : HAS_OPTIONS;
      return options
        .filter((o) => o.value.includes(rawVal))
        .map((o) => ({
          kind: 'value' as const,
          insertKey: rawKey,
          insertValue: o.value,
          label: `${rawKey}:${o.value}`,
          description: o.desc,
        }));
    }
  }

  const q = trimmed.toLowerCase();
  const keyItems: Suggestion[] = KEY_DEFS.filter((d) => !q || d.key.startsWith(q)).map((d) => ({
    kind: 'key',
    insertKey: d.key,
    label: `${d.key}:`,
    description: d.description,
  }));
  const quickExamples = QUICK_EXAMPLES.filter((s) => !q || s.label.includes(q));

  return [...keyItems, ...quickExamples];
}

function getPlaceholder(searchScope: SearchScope, searchRole: SearchRole) {
  if (searchScope === 'title') return 'Search chat titles…';
  if (searchRole === 'user') return 'Search your prompts…';
  if (searchRole === 'assistant') return 'Search AI replies…';
  if (searchRole === 'tools') return 'Search tool calls, outputs & thinking…';
  return 'Search titles & chats… (#tag, before:2026-12-01)';
}

type ComboboxOptions = Parameters<typeof useCombobox<Suggestion>>[0];

const filterStateReducer: NonNullable<ComboboxOptions['stateReducer']> = (state, { type, changes }) => {
  if (type === useCombobox.stateChangeTypes.InputClick) {
    return {
      ...changes,
      isOpen: true,
      highlightedIndex: state.isOpen ? state.highlightedIndex : changes.highlightedIndex,
    };
  }
  if (type === useCombobox.stateChangeTypes.ItemClick) {
    return { ...changes, isOpen: true, highlightedIndex: 0 };
  }
  if (type === useCombobox.stateChangeTypes.InputKeyDownEnter) {
    return {
      ...changes,
      isOpen: true,
      highlightedIndex: changes.selectedItem != null ? 0 : state.highlightedIndex,
    };
  }
  if (type === useCombobox.stateChangeTypes.InputKeyDownArrowUp) {
    if (!state.isOpen) {
      return { ...changes, isOpen: false, highlightedIndex: Math.max(0, state.highlightedIndex) };
    }
    if (state.highlightedIndex <= 0) {
      return { ...changes, highlightedIndex: 0 };
    }
  }
  return changes;
};

type ComboboxApi = ReturnType<typeof useCombobox<Suggestion>>;

function FilterSuggestionMenu({
  isVisible,
  suggestions,
  highlightedIndex,
  getMenuProps,
  getItemProps,
}: {
  isVisible: boolean;
  suggestions: Suggestion[];
  highlightedIndex: number;
  getMenuProps: ComboboxApi['getMenuProps'];
  getItemProps: ComboboxApi['getItemProps'];
}) {
  return (
    <div
      {...getMenuProps({
        'aria-label': 'Filter suggestions',
        'data-testid': isVisible ? 'filter-suggestion-popup' : undefined,
        className: isVisible
          ? 'cv-scroll absolute left-0 right-0 top-[calc(100%+6px)] z-30 max-h-72 overflow-y-auto rounded-xl border border-[var(--cv-border)] bg-[var(--cv-surface)] p-1.5 shadow-lg'
          : 'hidden',
      })}
    >
      {isVisible &&
        suggestions.map((item, idx) => {
          const active = idx === highlightedIndex;
          return (
            <Button
              key={`${item.kind}-${item.label}`}
              variant="ghost"
              size="sm"
              {...getItemProps({
                item,
                index: idx,
                className: `flex h-auto w-full items-center justify-between gap-4 rounded-lg px-3 py-2 text-left text-xs transition-colors cursor-pointer ${
                  active
                    ? 'bg-[var(--cv-accent-container)] text-[var(--cv-accent-ink)]'
                    : 'text-[var(--cv-ink)] hover:bg-[var(--cv-surface-tonal)] hover:text-[var(--cv-ink)]'
                }`,
              })}
            >
              <span className="flex min-w-0 items-center gap-2">
                {item.platform && (
                  <SourceIcon source={item.platform} className="h-3.5 w-3.5 shrink-0" />
                )}
                <span className="font-mono font-medium whitespace-nowrap">{item.label}</span>
              </span>
              <span
                className={`truncate text-[11px] ${
                  active ? 'text-[var(--cv-accent-ink)]/80' : 'text-[var(--cv-ink-subtle)]'
                }`}
              >
                {item.description}
              </span>
            </Button>
          );
        })}
    </div>
  );
}

export function FilterSearchInput({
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
  savedLists,
}: {
  chats: Chat[];
  tokens: ParsedFilterToken[];
  freeText: string;
  searchScope: SearchScope;
  searchRole: SearchRole;
  focusSearchToken?: number;
  onAddToken: (token: ParsedFilterToken) => void;
  onRemoveToken: (index: number) => void;
  onSetDateTokens: (after?: string, before?: string) => void;
  onChangeFreeText: (value: string) => void;
  savedLists?: SavedList[];
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const suppressFocusMenuRef = useRef(false);

  useEffect(() => {
    if (focusSearchToken && focusSearchToken > 0) {
      window.requestAnimationFrame(() => {
        const input = inputRef.current;
        if (!input) return;
        if (document.activeElement === input) {
          suppressFocusMenuRef.current = false;
          return;
        }
        // Shortcut focus should only move the cursor into the search bar,
        // not pop the suggestions dialog open.
        suppressFocusMenuRef.current = true;
        input.focus();
      });
    }
  }, [focusSearchToken]);

  const availableProviders = useMemo(
    () => Array.from(new Set(chats.map((c) => c.source))).sort(),
    [chats],
  );
  const availableProjects = useMemo(
    () =>
      Array.from(
        new Set(
          chats
            .map((c) => c.project_name.trim())
            .filter((name) => name.length > 0),
        ),
      ).sort(),
    [chats],
  );
  const availableTags = useMemo(
    () =>
      Array.from(
        new Set(
          chats
            .flatMap((c) => c.import_tags)
            .map((tag) => tag.trim())
            .filter((tag) => tag.length > 0),
        ),
      ).sort(),
    [chats],
  );
  const availableImports = useMemo(
    () =>
      Array.from(
        new Set(
          chats
            .map((c) => c.import_id?.trim())
            .filter((id): id is string => Boolean(id)),
        ),
      ).sort(),
    [chats],
  );
  const availableLists = useMemo(
    () =>
      Array.from(
        new Set(
          (savedLists ?? [])
            .map((list) => list.name.trim())
            .filter((name) => name.length > 0),
        ),
      ).sort(),
    [savedLists],
  );
  const suggestions = useMemo(
    () =>
      buildSuggestions(
        freeText,
        availableProviders,
        availableProjects,
        availableTags,
        availableImports,
        availableLists,
      ),
    [
      freeText,
      availableProviders,
      availableProjects,
      availableTags,
      availableImports,
      availableLists,
    ],
  );

  const afterDate = tokens.find((t) => t.key === 'after')?.value ?? '';
  const beforeDate = tokens.find((t) => t.key === 'before')?.value ?? '';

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
        [
          'provider',
          'tag',
          'list',
          'project',
          'import',
          'is',
          'has',
          'before',
          'after',
          'chatTitle',
        ].includes(k)
      ) {
        if (k === 'before') onSetDateTokens(afterDate || undefined, v);
        else if (k === 'after') onSetDateTokens(v, beforeDate || undefined);
        else onAddToken({ key: k as ParsedFilterToken['key'], value: v });
        onChangeFreeText('');
      }
    }
  };

  const applySuggestion = (suggestion: Suggestion) => {
    if (suggestion.kind === 'key') {
      onChangeFreeText(`${suggestion.insertKey}:`);
      inputRef.current?.focus();
    } else if (suggestion.insertValue?.trim()) {
      onAddToken({
        key: suggestion.insertKey as ParsedFilterToken['key'],
        value: suggestion.insertValue.trim(),
      });
      onChangeFreeText('');
      inputRef.current?.focus();
    }
  };

  const {
    isOpen,
    highlightedIndex,
    getMenuProps,
    getItemProps,
    getInputProps,
    openMenu,
  } = useCombobox<Suggestion>({
    items: suggestions,
    inputValue: freeText,
    defaultHighlightedIndex: 0,
    itemToString: (item) => (item ? item.label : ''),
    onInputValueChange: ({ inputValue, type }) => {
      if (type === useCombobox.stateChangeTypes.InputChange && typeof inputValue === 'string') {
        onChangeFreeText(inputValue);
      }
    },
    onSelectedItemChange: ({ selectedItem }) => {
      if (selectedItem) applySuggestion(selectedItem);
    },
    stateReducer: filterStateReducer,
  });

  return (
    <>
      <Input
        {...getInputProps({
          ref: inputRef,
          onFocus: () => {
            if (suppressFocusMenuRef.current) {
              suppressFocusMenuRef.current = false;
              return;
            }
            openMenu();
          },
          onKeyDown: (e) => {
            if (e.key === 'Enter') {
              if (!isOpen || !suggestions[highlightedIndex]) {
                commitPowerSyntax();
                e.preventDefault();
              }
            } else if (e.key === 'Backspace' && freeText === '' && tokens.length > 0) {
              onRemoveToken(tokens.length - 1);
            }
          },
          placeholder: getPlaceholder(searchScope, searchRole),
          'aria-label': 'Search chats',
          'data-testid': 'github-filter-input',
          className:
            'h-auto min-w-0 w-auto flex-1 rounded-none border-0 bg-transparent px-0 py-0 text-xs text-[var(--cv-ink)] shadow-none placeholder:text-[var(--cv-ink-subtle)] focus:outline-none focus-visible:border-transparent focus-visible:ring-0 dark:bg-transparent',
        })}
      />
      <FilterSuggestionMenu
        isVisible={isOpen && suggestions.length > 0}
        suggestions={suggestions}
        highlightedIndex={highlightedIndex}
        getMenuProps={getMenuProps}
        getItemProps={getItemProps}
      />
    </>
  );
}
