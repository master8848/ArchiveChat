import { describe, expect, test } from 'bun:test';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ChatReader } from '@/components/workspace/ChatReader';
import { useReaderState } from '@/components/workspace/useReaderState';
import type { Chat } from '@/types/vault';

const chat: Chat = {
  chat_id: 'c1',
  title: 'Reader shortcuts',
  source: 'opencode',
  source_session_id: 's1',
  project_name: 'legacy-chats',
  batch_id: 'b1',
  import_tags: [],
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

function ReaderHarness() {
  const reader = useReaderState();
  const noop = () => {};
  return (
    <ChatReader
      selectedChat={chat}
      chats={[chat]}
      reader={reader}
      chatLayout="aligned"
      savedLists={[]}
      highlightMessageId={null}
      onBackToList={noop}
      onChangeTokens={noop}
      onToggleHidden={noop}
      onRenameProject={noop}
      onPrunePart={noop}
      onPurgePart={noop}
      onPruneChatByClass={noop}
      onRenameChat={noop}
      onUpdateChatTags={noop}
      onUpdateChatNote={noop}
      onEditPartContent={noop}
      onExportChat={noop}
      onCopyMessage={noop}
      onCopyText={noop}
      onAddToList={noop}
      onCreateListAndAdd={noop}
    />
  );
}

describe('ChatReader shortcuts and title editing', () => {
  test('toggles the find bar when Cmd/Ctrl+F is pressed twice', () => {
    render(<ReaderHarness />);

    expect(screen.queryByTestId('reader-find-input')).toBeNull();

    fireEvent.keyDown(window, { key: 'f', metaKey: true });
    expect(screen.getByTestId('reader-find-input')).toBeTruthy();

    fireEvent.keyDown(window, { key: 'f', metaKey: true });
    expect(screen.queryByTestId('reader-find-input')).toBeNull();
  });

  test('centers and widens the transcript column', () => {
    render(<ReaderHarness />);

    const content = document.querySelector('[data-slot="message-scroller-content"]');
    expect(content).toBeTruthy();
    expect(content?.className).toContain('mx-auto');
    expect(content?.className).toContain('max-w-[1220px]');
    expect(content?.className).not.toContain('mr-auto');
    expect(content?.className).not.toContain('max-w-4xl');
  });

  test('uses a ghost-style title edit input', async () => {
    const user = userEvent.setup();
    render(<ReaderHarness />);

    await user.click(screen.getByTestId('reader-title-btn'));
    const input = screen.getByTestId('reader-title-input');
    expect(input.className).toContain('bg-transparent');
    expect(input.className).toContain('focus-visible:ring-0');
    expect(input.className).not.toContain('flex-1');
  });
});
