import { afterEach, describe, expect, test } from 'bun:test';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Chat, Part } from '@/types/vault';
import { ChatReader } from '@/components/workspace/ChatReader';
import { useReaderState } from '@/components/workspace/useReaderState';
import {
  captureChatScrollSnapshot,
  readChatScrollSnapshot,
  rememberChatScrollPosition,
  resetChatScrollMemory,
  writeChatScrollSnapshot,
} from '@/components/workspace/chat-scroll-memory';

function mockRect(
  element: Element,
  rect: { top: number; height: number },
): void {
  Object.defineProperty(element, 'getBoundingClientRect', {
    configurable: true,
    value: () => ({
      top: rect.top,
      bottom: rect.top + rect.height,
      height: rect.height,
      left: 0,
      right: 0,
      width: 0,
      x: 0,
      y: rect.top,
      toJSON: () => ({}),
    }),
  });
}

function makeViewport(children: Array<{ id: string; top: number; height: number }>) {
  const viewport = document.createElement('div');
  viewport.scrollTop = 500;
  mockRect(viewport, { top: 0, height: 400 });
  for (const child of children) {
    const node = document.createElement('div');
    node.dataset.messageId = child.id;
    mockRect(node, { top: child.top, height: child.height });
    viewport.appendChild(node);
  }
  document.body.appendChild(viewport);
  return viewport;
}

function makeChat(): Chat {
  const part: Part = {
    part_id: 'p1',
    class: 'text',
    state: 'live',
    raw_bytes: 12,
    compressed_bytes: 12,
    content: 'Hello from the transcript',
  };
  return {
    chat_id: 'c1',
    title: 'Reader test',
    source: 'claude_code',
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
        parts: [part],
      },
    ],
  };
}

function ReaderHarness() {
  const reader = useReaderState();
  const chat = makeChat();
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

describe('chat scroll memory', () => {
  afterEach(() => {
    resetChatScrollMemory();
  });

  test('captures the message at the top edge as the anchor', () => {
    const viewport = makeViewport([
      { id: 'm1', top: -200, height: 100 },
      { id: 'm2', top: 40, height: 100 },
      { id: 'm3', top: 200, height: 100 },
    ]);
    expect(captureChatScrollSnapshot(viewport)).toEqual({
      scrollTop: 500,
      anchorId: 'm1',
      anchorOffset: -200,
    });
  });

  test('uses the first message below the top edge when none is above it', () => {
    const viewport = makeViewport([
      { id: 'm1', top: 40, height: 100 },
      { id: 'm2', top: 200, height: 100 },
    ]);
    expect(captureChatScrollSnapshot(viewport)).toEqual({
      scrollTop: 500,
      anchorId: 'm1',
      anchorOffset: 40,
    });
  });

  test('stores and reads snapshots per chat', () => {
    writeChatScrollSnapshot('chat-a', {
      scrollTop: 320,
      anchorId: 'm2',
      anchorOffset: -12,
    });
    expect(readChatScrollSnapshot('chat-a')).toEqual({
      scrollTop: 320,
      anchorId: 'm2',
      anchorOffset: -12,
    });
    expect(readChatScrollSnapshot('chat-b')).toBeNull();

    const viewport = makeViewport([{ id: 'm9', top: -30, height: 100 }]);
    rememberChatScrollPosition('chat-b', viewport);
    expect(readChatScrollSnapshot('chat-b')).toEqual({
      scrollTop: 500,
      anchorId: 'm9',
      anchorOffset: -30,
    });
  });

  test('restores the saved scroll position when the reader mounts', async () => {
    writeChatScrollSnapshot('c1', {
      scrollTop: 420,
      anchorId: null,
      anchorOffset: 0,
    });
    render(<ReaderHarness />);
    const viewport = screen.getByRole('region', { name: 'Messages' });
    await waitFor(() => {
      expect(viewport.scrollTop).toBe(420);
    });
  });

  test('records scroll position for the active chat', async () => {
    render(<ReaderHarness />);
    const viewport = screen.getByRole('region', { name: 'Messages' });
    await waitFor(() => {
      expect(viewport.scrollTop).toBe(0);
    });
    viewport.scrollTop = 180;
    fireEvent.scroll(viewport);
    expect(readChatScrollSnapshot('c1')?.scrollTop).toBe(180);
  });
});
