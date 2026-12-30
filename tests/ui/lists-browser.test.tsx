import { beforeEach, describe, expect, test } from 'bun:test';
import { fireEvent, render, screen } from '@testing-library/react';
import { ListsScreen } from '@/components/screens/ListsScreen';
import type { Chat, SavedList, SmartList } from '@/types/vault';

const chats: Chat[] = [
  {
    chat_id: 'chat-a',
    title: 'Alpha session',
    source: 'claude_code',
    source_session_id: 's-a',
    project_name: 'Alpha',
    batch_id: 'b',
    import_tags: [],
    created_at: '2026-01-01T00:00:00.000Z',
    imported_at: '2026-01-01T00:00:00.000Z',
    tier: 'live',
    hidden: false,
    trashed: false,
    pinned: false,
    has_ascii: false,
    ascii_ratio: 0,
    messages: [],
  },
  {
    chat_id: 'chat-b',
    title: 'Beta session',
    source: 'pi',
    source_session_id: 's-b',
    project_name: 'Beta',
    batch_id: 'b',
    import_tags: [],
    created_at: '2026-01-02T00:00:00.000Z',
    imported_at: '2026-01-01T00:00:00.000Z',
    tier: 'live',
    hidden: false,
    trashed: false,
    pinned: false,
    has_ascii: false,
    ascii_ratio: 0,
    messages: [],
  },
];

const lists: SavedList[] = [
  {
    list_id: 'reading',
    name: 'Reading',
    pinned: false,
    parent_id: null,
    created_at: '2026-01-01T00:00:00.000Z',
    items: [
      {
        id: 'item-a',
        kind: 'chat',
        chat_id: 'chat-a',
        label: 'Alpha session',
        added_at: '2026-01-01T00:00:00.000Z',
      },
    ],
  },
  {
    list_id: 'sub',
    name: 'Sub list',
    pinned: false,
    parent_id: 'reading',
    created_at: '2026-01-02T00:00:00.000Z',
    items: [
      {
        id: 'item-b',
        kind: 'chat',
        chat_id: 'chat-b',
        label: 'Beta session',
        added_at: '2026-01-02T00:00:00.000Z',
      },
    ],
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
];

function renderLists() {
  const noop = () => {};
  return render(
    <ListsScreen
      chats={chats}
      lists={lists}
      smartLists={smartLists}
      onCreateList={noop}
      onTogglePinList={noop}
      onDeleteList={noop}
      onOpenItem={noop}
      onRemoveItem={noop}
      onDeleteThinkingInList={noop}
      onDeleteToolsInList={noop}
      onApplySmartList={noop}
      onTogglePinSmartList={noop}
      onDeleteSmartList={noop}
      onDeleteThinkingInSmartList={noop}
    />,
  );
}

beforeEach(() => {
  window.localStorage.clear();
});

describe('lists folder browser', () => {
  test('shows only manual list folders and ignores smart lists', () => {
    renderLists();
    expect(screen.getByText('Reading')).toBeTruthy();
    expect(screen.getByText('2 lists')).toBeTruthy();
    expect(screen.queryByText('Sub list')).toBeNull();
    expect(screen.queryByText('Pi chats')).toBeNull();
    expect(screen.queryByText(/smart list/i)).toBeNull();
    expect(screen.queryByTestId('list-folder-smart:smart-pi')).toBeNull();
  });

  test('has no smart list folder or search UI', () => {
    renderLists();
    expect(screen.queryByText(/smart/i)).toBeNull();
    expect(screen.queryByText(/open in search/i)).toBeNull();
    expect(screen.queryByText(/pin smart list/i)).toBeNull();
    expect(screen.queryByText(/delete smart list/i)).toBeNull();

    fireEvent.click(screen.getByText('Reading'));
    expect(screen.queryByText('Pi chats')).toBeNull();
    expect(screen.queryByText(/smart/i)).toBeNull();
  });

  test('navigates nested lists and opens items inside them', () => {
    renderLists();
    fireEvent.click(screen.getByText('Reading'));
    expect(screen.getByText('Sub list')).toBeTruthy();
    expect(screen.getByText('Alpha session')).toBeTruthy();
    expect(screen.queryByText('Beta session')).toBeNull();

    fireEvent.click(screen.getByText('Sub list'));
    expect(screen.getByText('Beta session')).toBeTruthy();
    expect(screen.queryByText('Alpha session')).toBeNull();
  });

  test('renders nested list folders and items in tree view', () => {
    renderLists();
    fireEvent.click(screen.getByRole('button', { name: 'Tree view' }));

    expect(screen.getByTestId('lists-tree')).toBeTruthy();
    expect(screen.getByTestId('list-tree-row-list:reading')).toBeTruthy();
    expect(screen.getByTestId('list-tree-row-list:sub')).toBeTruthy();
    expect(screen.getByTestId('list-tree-item-item-a')).toBeTruthy();
    expect(screen.getByTestId('list-tree-item-item-b')).toBeTruthy();

    fireEvent.click(screen.getByTestId('list-tree-toggle-list:reading'));
    expect(screen.queryByTestId('list-tree-row-list:sub')).toBeNull();
    expect(screen.queryByTestId('list-tree-item-item-a')).toBeNull();

    fireEvent.click(screen.getByTestId('list-tree-toggle-list:reading'));
    expect(screen.getByTestId('list-tree-row-list:sub')).toBeTruthy();
    expect(screen.getByTestId('list-tree-item-item-a')).toBeTruthy();
  });
});
