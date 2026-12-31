import { describe, expect, mock, test } from 'bun:test';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ChatReader } from '@/components/workspace/ChatReader';
import { useReaderState } from '@/components/workspace/useReaderState';
import type { Chat, SavedList } from '@/types/vault';

const chat: Chat = {
  chat_id: 'c1',
  title: 'Reader actions',
  source: 'opencode',
  source_session_id: 's1',
  project_name: 'legacy-chats',
  batch_id: 'b1',
  import_tags: ['existing'],
  created_at: '2026-01-01T00:00:00.000Z',
  imported_at: '2026-01-01T00:00:00.000Z',
  tier: 'live',
  hidden: false,
  trashed: false,
  pinned: false,
  has_ascii: false,
  ascii_ratio: 0,
  messages: [
    {
      message_id: 'm1',
      role: 'user',
      timestamp: '2026-01-01T00:00:00.000Z',
      parts: [
        {
          part_id: 'p1',
          class: 'text',
          state: 'live',
          raw_bytes: 5,
          compressed_bytes: 5,
          content: 'Hello',
        },
      ],
    },
  ],
};

const savedLists: SavedList[] = [
  { list_id: 'list-1', name: 'Reading', pinned: false, items: [] },
];

function renderReader(overrides: {
  onUpdateChatTags?: (chatId: string, tags: string[]) => void;
  onAddToList?: (listId: string, item: unknown) => void;
  onCreateListAndAdd?: (name: string, item: unknown) => void;
  onPruneChatByClass?: (chatId: string, targetClass: string) => void;
} = {}) {
  const onUpdateChatTags = overrides.onUpdateChatTags ?? mock(() => {});
  const onAddToList = overrides.onAddToList ?? mock(() => {});
  const onCreateListAndAdd = overrides.onCreateListAndAdd ?? mock(() => {});
  const onPruneChatByClass = overrides.onPruneChatByClass ?? mock(() => {});
  const noop = () => {};

  function Harness() {
    const reader = useReaderState();
    return (
      <ChatReader
        selectedChat={chat}
        chats={[chat]}
        reader={reader}
        chatLayout="aligned"
        savedLists={savedLists}
        highlightMessageId={null}
        onBackToList={noop}
        onChangeTokens={noop}
        onToggleHidden={noop}
        onRenameProject={noop}
        onPrunePart={noop}
        onPurgePart={noop}
        onPruneChatByClass={onPruneChatByClass}
        onRenameChat={noop}
        onUpdateChatTags={onUpdateChatTags}
        onUpdateChatNote={noop}
        onEditPartContent={noop}
        onExportChat={noop}
        onCopyMessage={noop}
        onCopyText={noop}
        onAddToList={onAddToList}
        onCreateListAndAdd={onCreateListAndAdd}
      />
    );
  }

  render(<Harness />);
  return { onUpdateChatTags, onAddToList, onCreateListAndAdd, onPruneChatByClass };
}

describe('ChatReader tag and list actions', () => {
  test('adds the current chat to an existing list or a newly created list', async () => {
    const onAddToList = mock((_listId: string, _item: unknown) => {});
    const onCreateListAndAdd = mock((_name: string, _item: unknown) => {});
    const user = userEvent.setup();
    renderReader({ onAddToList, onCreateListAndAdd });

    await user.click(screen.getByTestId('reader-add-to-list-btn'));
    expect(screen.getByTestId('reader-list-picker')).toBeTruthy();
    await user.click(screen.getByTestId('reader-list-option-list-1'));
    expect(onAddToList).toHaveBeenCalledWith(
      'list-1',
      expect.objectContaining({ kind: 'chat', chat_id: 'c1', label: 'Reader actions' })
    );

    await user.click(screen.getByTestId('reader-add-to-list-btn'));
    const input = screen.getByTestId('reader-list-new-input');
    await user.type(input, 'Research{Enter}');
    expect(onCreateListAndAdd).toHaveBeenCalledWith(
      'Research',
      expect.objectContaining({ kind: 'chat', chat_id: 'c1' })
    );
    expect(screen.queryByTestId('reader-list-picker')).toBeNull();
  });

  test('shortcut L opens the list picker and shortcut A opens the inline tag input', async () => {
    const onUpdateChatTags = mock((_chatId: string, _tags: string[]) => {});
    const user = userEvent.setup();
    renderReader({ onUpdateChatTags });

    fireEvent.keyDown(window, { key: 'l' });
    expect(screen.getByTestId('reader-list-picker')).toBeTruthy();

    fireEvent.keyDown(window, { key: 'a' });
    expect(screen.getByTestId('reader-inline-tag-input')).toBeTruthy();
    const input = screen.getByTestId('reader-inline-tag-input');
    await user.type(input, 'design{Enter}');
    expect(onUpdateChatTags).toHaveBeenCalledWith('c1', ['existing', 'design']);
  });

  test('ignores A/L shortcuts while typing in the inline tag input', async () => {
    const user = userEvent.setup();
    renderReader();

    fireEvent.keyDown(window, { key: 'a' });
    const input = screen.getByTestId('reader-inline-tag-input');
    expect(input).toBeTruthy();
    fireEvent.keyDown(input, { key: 'l', bubbles: true });
    expect(screen.queryByTestId('reader-list-picker')).toBeNull();

    await user.type(input, '{Escape}');
  });

  test('migrated chat shortcuts toggle thinking/tools and prune', () => {
    const onPruneChatByClass = mock((_chatId: string, _targetClass: string) => {});
    renderReader({ onPruneChatByClass });

    expect(screen.getByRole('button', { name: 'Hide thinking' })).toBeTruthy();
    fireEvent.keyDown(window, { key: 'h' });
    expect(screen.getByRole('button', { name: 'Show thinking' })).toBeTruthy();
    fireEvent.keyDown(window, { key: 'h' });
    expect(screen.getByRole('button', { name: 'Hide thinking' })).toBeTruthy();

    fireEvent.keyDown(window, { key: 'H', shiftKey: true });
    expect(onPruneChatByClass).toHaveBeenCalledWith('c1', 'thinking');
    fireEvent.keyDown(window, { key: 'T', shiftKey: true });
    expect(onPruneChatByClass).toHaveBeenCalledWith('c1', 'all_tools');
  });
});
