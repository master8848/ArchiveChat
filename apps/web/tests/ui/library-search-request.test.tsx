import { describe, expect, test } from 'bun:test';
import { useState } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { buildLibrarySearchRequest } from '@/state/vault';
import { decodeFilterTokens, encodeFilterTokens } from '@/routes/workspace';
import { FilterToolbar } from '@/components/ui/FilterToolbar';
import { chatMatchesFilters } from '@/utils/format';
import type { Chat, ParsedFilterToken, SavedList } from '@/types/vault';

function makeChat(overrides: Partial<Chat> = {}): Chat {
  return {
    chat_id: 'chat-1',
    title: 'Chat title',
    source: 'claude_code',
    source_session_id: 'session-1',
    project_name: 'Alpha',
    batch_id: 'batch-1',
    import_tags: ['work'],
    created_at: '2026-01-01T00:00:00Z',
    imported_at: '2026-01-02T00:00:00Z',
    tier: 'live',
    hidden: false,
    trashed: false,
    pinned: false,
    has_ascii: false,
    ascii_ratio: 0,
    messages: [],
    ...overrides,
  };
}

function requestFor(tokens: ParsedFilterToken[]) {
  return buildLibrarySearchRequest({
    query: '',
    tokens,
    tagMatchMode: 'all',
    searchScope: 'all',
    role: 'all',
    projects: [],
  });
}

describe('library search request token mapping', () => {
  test('maps list token to request.lists', () => {
    const request = requestFor([{ key: 'list', value: 'Reading' }]);
    expect(request.lists).toEqual(['Reading']);
    expect(request.tokens).toBeUndefined();
  });

  test('maps is:archived and is:hidden to archived-only server token', () => {
    for (const value of ['archived', 'hidden']) {
      const request = requestFor([{ key: 'is', value }]);
      expect(request.tokens).toEqual([{ key: 'is', value: 'archived' }]);
      expect(request.includeHidden).toBeUndefined();
    }
  });

  test('keeps provider, tag and project mappings alongside list tokens', () => {
    const request = requestFor([
      { key: 'provider', value: 'claude_code' },
      { key: 'tag', value: 'work' },
      { key: 'list', value: 'Reading' },
    ]);
    expect(request.provider).toEqual(['claude_code']);
    expect(request.tags).toEqual(['work']);
    expect(request.lists).toEqual(['Reading']);
  });

  test('round-trips list tokens through route encoding', () => {
    const tokens: ParsedFilterToken[] = [
      { key: 'list', value: 'Reading' },
      { key: 'tag', value: 'work' },
    ];
    expect(decodeFilterTokens(encodeFilterTokens(tokens))).toEqual(tokens);
  });

  test('local archived filter requires hidden chats for is:archived', () => {
    const archived = makeChat({ chat_id: 'a', hidden: true });
    const active = makeChat({ chat_id: 'b', hidden: false });
    const tokens: ParsedFilterToken[] = [{ key: 'is', value: 'archived' }];
    expect(chatMatchesFilters(archived, tokens, '', false).matched).toBe(true);
    expect(chatMatchesFilters(active, tokens, '', false).matched).toBe(false);

    const hiddenTokens: ParsedFilterToken[] = [{ key: 'is', value: 'hidden' }];
    expect(chatMatchesFilters(archived, hiddenTokens, '', false).matched).toBe(true);
    expect(chatMatchesFilters(active, hiddenTokens, '', false).matched).toBe(false);
  });
});

const savedLists: SavedList[] = [
  {
    list_id: 'list-reading',
    name: 'Reading',
    pinned: false,
    items: [],
  },
];

function Harness() {
  const [tokens, setTokens] = useState<ParsedFilterToken[]>([]);
  const [freeText, setFreeText] = useState('');
  return (
    <div>
      <FilterToolbar
        chats={[makeChat()]}
        savedLists={savedLists}
        tokens={tokens}
        freeText={freeText}
        tagMatchMode="all"
        searchScope="all"
        searchRole="all"
        resultCount={1}
        onAddToken={(token) =>
          setTokens((prev) =>
            prev.some((t) => t.key === token.key && t.value === token.value)
              ? prev
              : [...prev, token],
          )
        }
        onRemoveToken={(index) => setTokens((prev) => prev.filter((_, i) => i !== index))}
        onRemoveTokenByMatch={(key, value) =>
          setTokens((prev) => prev.filter((t) => !(t.key === key && t.value === value)))
        }
        onSetDateTokens={() => {}}
        onChangeFreeText={setFreeText}
        onClearAll={() => {
          setTokens([]);
          setFreeText('');
        }}
        onChangeTagMatchMode={() => {}}
        onChangeSearchScope={() => {}}
        onChangeSearchRole={() => {}}
        onSaveSmartList={() => {}}
      />
      <output data-testid="tokens">{tokens.map((t) => `${t.key}:${t.value}`).join(',')}</output>
    </div>
  );
}

describe('FilterSearchInput list and archived suggestions', () => {
  test('suggests saved lists for list: token and commits on click', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const input = screen.getByTestId('github-filter-input');
    await user.click(input);
    await user.type(input, 'list:re');
    const option = screen.getByRole('option', { name: /list:Reading/ });
    await user.click(option);
    expect(screen.getByTestId('tokens').textContent).toBe('list:Reading');
  });

  test('suggests is:archived', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const input = screen.getByTestId('github-filter-input');
    await user.click(input);
    await user.type(input, 'is:arch');
    const option = screen.getByRole('option', { name: /is:archived/ });
    await user.click(option);
    expect(screen.getByTestId('tokens').textContent).toBe('is:archived');
  });

  test('commits list: token via power syntax on Enter', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const input = screen.getByTestId('github-filter-input');
    await user.click(input);
    await user.type(input, 'list:Reading{Enter}');
    expect(screen.getByTestId('tokens').textContent).toBe('list:Reading');
  });
});
