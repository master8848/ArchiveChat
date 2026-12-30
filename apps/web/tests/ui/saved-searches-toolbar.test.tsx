import { describe, expect, test } from 'bun:test';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { FilterToolbar } from '@/components/ui/FilterToolbar';
import type { Chat, ParsedFilterToken, SmartList } from '@/types/vault';

const chats: Chat[] = [
  {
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
  },
];

const smartLists: SmartList[] = [
  {
    smart_id: 'smart-pi',
    name: 'Pi chats',
    pinned: false,
    tokens: [{ key: 'provider', value: 'pi' }],
    freeText: '',
    includeCold: true,
    tagMatchMode: 'any',
    created_at: '2026-01-01T00:00:00.000Z',
  },
  {
    smart_id: 'smart-work',
    name: 'Work tags',
    pinned: true,
    tokens: [{ key: 'tag', value: 'work' }],
    freeText: '',
    includeCold: false,
    tagMatchMode: 'all',
    created_at: '2026-01-02T00:00:00.000Z',
  },
];

const tokens: ParsedFilterToken[] = [{ key: 'provider', value: 'pi' }];

function renderToolbar(overrides: {
  smartLists?: SmartList[];
  onSaveSmartList?: (name: string) => void;
  onApplySmartList?: (list: SmartList) => void;
  onTogglePinSmartList?: (id: string) => void;
  onDeleteSmartList?: (id: string) => void;
  tokens?: ParsedFilterToken[];
} = {}) {
  const noop = () => {};
  return render(
    <FilterToolbar
      chats={chats}
      tokens={overrides.tokens ?? tokens}
      freeText=""
      tagMatchMode="any"
      searchScope="all"
      searchRole="all"
      resultCount={chats.length}
      onAddToken={noop}
      onRemoveToken={noop}
      onRemoveTokenByMatch={noop}
      onSetDateTokens={noop}
      onChangeFreeText={noop}
      onClearAll={noop}
      onChangeTagMatchMode={noop}
      onChangeSearchScope={noop}
      onChangeSearchRole={noop}
      onSaveSmartList={overrides.onSaveSmartList ?? noop}
      smartLists={overrides.smartLists}
      onApplySmartList={overrides.onApplySmartList}
      onTogglePinSmartList={overrides.onTogglePinSmartList}
      onDeleteSmartList={overrides.onDeleteSmartList}
    />,
  );
}

describe('FilterToolbar saved searches', () => {
  test('lists saved searches and wires apply, pin, and delete callbacks', async () => {
    const applied: SmartList[] = [];
    const pinned: string[] = [];
    const deleted: string[] = [];

    renderToolbar({
      smartLists,
      onApplySmartList: (list) => applied.push(list),
      onTogglePinSmartList: (id) => pinned.push(id),
      onDeleteSmartList: (id) => deleted.push(id),
    });

    fireEvent.click(screen.getByTestId('saved-searches-btn'));
    expect(await screen.findByTestId('saved-searches-menu')).toBeTruthy();
    expect(screen.getAllByText('Pi chats').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Work tags').length).toBeGreaterThan(0);
    expect(screen.getByTestId('pinned-saved-search-smart-work')).toBeTruthy();

    fireEvent.click(screen.getByTestId('saved-search-pin-smart-pi'));
    expect(pinned).toEqual(['smart-pi']);
    expect(screen.getByLabelText('Pin Pi chats')).toBeTruthy();
    expect(screen.getByLabelText('Unpin Work tags')).toBeTruthy();

    fireEvent.click(screen.getByTestId('saved-search-delete-smart-work'));
    expect(deleted).toEqual(['smart-work']);

    fireEvent.click(screen.getByTestId('saved-search-apply-smart-pi'));
    expect(applied).toHaveLength(1);
    expect(applied[0]?.smart_id).toBe('smart-pi');
  });

  test('shows an empty state and keeps save search controls when no smart lists exist', async () => {
    const saved: string[] = [];
    const user = userEvent.setup();

    renderToolbar({ onSaveSmartList: (name) => saved.push(name) });

    fireEvent.click(screen.getByTestId('saved-searches-btn'));
    expect(await screen.findByTestId('saved-searches-empty')).toBeTruthy();

    await user.click(screen.getByTestId('save-smart-list-btn'));
    await user.type(screen.getByPlaceholderText('Saved search name…'), 'Pi only');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(saved).toEqual(['Pi only']);
  });

  test('does not render smart list action buttons as enabled without callbacks', async () => {
    renderToolbar({ smartLists });

    fireEvent.click(screen.getByTestId('saved-searches-btn'));
    expect(await screen.findByTestId('saved-searches-menu')).toBeTruthy();
    expect((screen.getByTestId('saved-search-apply-smart-pi') as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByTestId('saved-search-pin-smart-pi') as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByTestId('saved-search-delete-smart-pi') as HTMLButtonElement).disabled).toBe(true);
  });
});
