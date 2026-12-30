import { describe, expect, test } from 'bun:test';
import { useState } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { FilterToolbar } from '@/components/ui/FilterToolbar';
import type { Chat, ParsedFilterToken } from '@/types/vault';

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

const chats = [
  makeChat(),
  makeChat({
    chat_id: 'chat-2',
    source: 'pi',
    project_name: 'Beta',
    import_tags: ['work', 'review'],
  }),
];

function Harness() {
  const [tokens, setTokens] = useState<ParsedFilterToken[]>([]);
  const [freeText, setFreeText] = useState('');
  const addToken = (token: ParsedFilterToken) => {
    setTokens((prev) =>
      prev.some((t) => t.key === token.key && t.value === token.value) ? prev : [...prev, token],
    );
  };
  const setDateTokens = (after?: string, before?: string) => {
    const rest = tokens.filter((t) => t.key !== 'after' && t.key !== 'before');
    const next = [...rest];
    if (after) next.push({ key: 'after', value: after });
    if (before) next.push({ key: 'before', value: before });
    setTokens(next);
  };

  return (
    <div>
      <FilterToolbar
        chats={chats}
        tokens={tokens}
        freeText={freeText}
        tagMatchMode="all"
        searchScope="title"
        searchRole="all"
        sortBy="newest"
        resultCount={chats.length}
        onAddToken={addToken}
        onRemoveToken={(index) => setTokens((prev) => prev.filter((_, i) => i !== index))}
        onRemoveTokenByMatch={(key, value) =>
          setTokens((prev) => prev.filter((t) => !(t.key === key && t.value === value)))
        }
        onSetDateTokens={setDateTokens}
        onChangeFreeText={setFreeText}
        onClearAll={() => {
          setTokens([]);
          setFreeText('');
        }}
        onChangeTagMatchMode={() => {}}
        onChangeSearchScope={() => {}}
        onChangeSearchRole={() => {}}
        onChangeSortBy={() => {}}
        onSaveSmartList={() => {}}
      />
      <output data-testid="tokens">{tokens.map((t) => `${t.key}:${t.value}`).join(',')}</output>
      <output data-testid="free-text">{freeText}</output>
    </div>
  );
}

describe('FilterSearchInput', () => {
  test('opens suggestions on focus and selects a chat-derived project with a click', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const input = screen.getByTestId('github-filter-input');
    await user.click(input);
    expect(screen.getByTestId('filter-suggestion-popup')).toBeTruthy();
    expect(screen.getByRole('option', { name: /project:/ })).toBeTruthy();

    await user.type(input, 'project:be');
    const option = screen.getByRole('option', { name: /project:Beta/ });
    await user.click(option);

    expect(screen.getByTestId('tokens').textContent).toBe('project:Beta');
    expect(screen.getByTestId('free-text').textContent).toBe('');
  });

  test('supports keyboard navigation and Enter selection from derived suggestions', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const input = screen.getByTestId('github-filter-input');
    await user.click(input);
    await user.type(input, 'provider:');
    expect(screen.getAllByRole('option').length).toBeGreaterThan(1);

    await user.keyboard('{ArrowDown}{Enter}');
    expect(screen.getByTestId('tokens').textContent).toBe('provider:pi');
  });

  test('commits power syntax on Enter when no suggestion is highlighted', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const input = screen.getByTestId('github-filter-input');
    await user.click(input);
    await user.type(input, '#urgent{Enter}');
    expect(screen.getByTestId('tokens').textContent).toBe('tag:urgent');
    expect(screen.getByTestId('free-text').textContent).toBe('');

    await user.type(input, 'before:2026-12-01{Enter}');
    expect(screen.getByTestId('tokens').textContent).toBe('tag:urgent,before:2026-12-01');
    expect(screen.getByTestId('free-text').textContent).toBe('');
  });
});
