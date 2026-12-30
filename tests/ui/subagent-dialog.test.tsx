import { describe, expect, mock, test } from 'bun:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ChatReader } from '@/components/workspace/ChatReader';
import { useReaderState } from '@/components/workspace/useReaderState';
import { encodeChatId, vaultKeys } from '@/state/vault';
import type { SessionDetail } from '@/types';
import type { Chat, Message, Part } from '@/types/vault';

const SOURCE_ID = 'src-1';
const PARENT_CHAT_ID = encodeChatId(SOURCE_ID, 'parent-1');

function makePart(overrides: Partial<Part> = {}): Part {
  return {
    part_id: 'p1',
    class: 'text',
    state: 'live',
    raw_bytes: 5,
    compressed_bytes: 5,
    content: 'hello',
    ...overrides,
  };
}

function makeDetail(id: string, title: string, messages: SessionDetail['messages']): SessionDetail {
  return {
    payload: {},
    session: { id, title },
    title,
    updatedAt: Date.parse('2026-01-01T00:00:00.000Z'),
    messages,
    events: [],
    branches: [],
  };
}

function makeChat(): Chat {
  const parentMessage: Message = {
    message_id: 'm1',
    role: 'user',
    timestamp: '2026-01-01T00:00:00.000Z',
    parts: [makePart({ part_id: 'p1', content: 'Parent prompt' })],
  };
  const subagentRef: Message = {
    message_id: 'subagent:sub-1',
    role: 'assistant',
    subagent: true,
    subagent_session_id: 'sub-1',
    subagent_title: 'Audit build',
    subagent_summary: 'Checking build logs',
    timestamp: '2026-01-01T00:05:00.000Z',
    parts: [
      makePart({
        part_id: 'sub-1:subagent',
        content: 'Subagent session: Audit build',
      }),
    ],
  };
  return {
    chat_id: PARENT_CHAT_ID,
    title: 'Parent chat',
    source: 'opencode',
    source_session_id: 'parent-1',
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
    messages: [parentMessage, subagentRef],
  };
}

function makeClient(): QueryClient {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, staleTime: 60_000 },
    },
  });
  client.setQueryData(
    vaultKeys.detail(SOURCE_ID, 'sub-1'),
    makeDetail('sub-1', 'Audit build', [
      {
        raw: {},
        _type: 'message',
        id: 'sm1',
        role: 'user',
        model: null,
        timestamp: null,
        cost: null,
        tokens: null,
        parts: [{ type: 'text', id: 'sp1', text: 'Inspect the build logs' }],
      },
      {
        raw: {},
        _type: 'message',
        id: 'sm2',
        role: 'assistant',
        model: null,
        timestamp: null,
        cost: null,
        tokens: null,
        parts: [
          { type: 'reasoning', id: 'sp2', text: 'thinking about the build' },
          {
            type: 'tool',
            id: 'sp3',
            name: 'shell',
            input: { command: 'cat build.log' },
            output: 'all good',
          },
          { type: 'text', id: 'sp4', text: 'Build looks fine' },
        ],
      },
      {
        raw: {},
        _type: 'subagent',
        id: 'sub-2',
        title: 'Nested audit',
        summary: 'Follow-up check',
        ordinal: 10,
        role: null,
        model: null,
        timestamp: null,
        cost: null,
        tokens: null,
        parts: [],
      },
    ]),
  );
  client.setQueryData(
    vaultKeys.detail(SOURCE_ID, 'sub-2'),
    makeDetail('sub-2', 'Nested audit', [
      {
        raw: {},
        _type: 'message',
        id: 'nm1',
        role: 'user',
        model: null,
        timestamp: null,
        cost: null,
        tokens: null,
        parts: [{ type: 'text', id: 'np1', text: 'Nested prompt' }],
      },
    ]),
  );
  return client;
}

function ReaderHarness({
  onPruneChatByClass,
}: {
  onPruneChatByClass: (chatId: string, targetClass: string) => void;
}) {
  const chat = makeChat();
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
      onPruneChatByClass={onPruneChatByClass}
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

describe('subagent dialog UI', () => {
  test('opens a subagent card in an opaque dialog and navigates nested subagents', async () => {
    const user = userEvent.setup();
    const client = makeClient();
    const onPrune = mock(() => {});
    render(
      <QueryClientProvider client={client}>
        <ReaderHarness onPruneChatByClass={onPrune} />
      </QueryClientProvider>,
    );

    expect(screen.queryByTestId('subagent-dialog')).toBeNull();
    await user.click(screen.getByTestId('subagent-card-sub-1'));

    const dialog = await screen.findByTestId('subagent-dialog');
    expect(dialog.className).toContain('bg-[var(--cv-surface)]');
    expect(screen.getByText('Inspect the build logs')).toBeTruthy();
    expect(screen.getByText('Build looks fine')).toBeTruthy();
    expect(screen.getByTestId('subagent-dialog-transcript')).toBeTruthy();

    await user.click(screen.getByTestId('subagent-dialog-nested-sub-2'));
    await waitFor(() => {
      expect(screen.getByText('Nested prompt')).toBeTruthy();
    });
    expect(screen.getByTestId('subagent-dialog-back')).toBeTruthy();

    await user.click(screen.getByTestId('subagent-dialog-back'));
    await waitFor(() => {
      expect(screen.getByText('Build looks fine')).toBeTruthy();
    });

    await user.click(screen.getAllByRole('button', { name: 'Close' })[0]!);
    await waitFor(() => {
      expect(screen.queryByTestId('subagent-dialog')).toBeNull();
    });
  });

  test('reader inspector exposes subagent clear actions', async () => {
    const user = userEvent.setup();
    const client = makeClient();
    const onPrune = mock(() => {});
    render(
      <QueryClientProvider client={client}>
        <ReaderHarness onPruneChatByClass={onPrune} />
      </QueryClientProvider>,
    );

    await user.click(screen.getByTestId('reader-details-toggle'));
    const detailButton = screen.getByTestId('prune-subagent-detail-btn');
    const clearButton = screen.getByTestId('prune-subagent-clear-btn');
    expect(detailButton.hasAttribute('disabled')).toBe(false);
    expect(clearButton.hasAttribute('disabled')).toBe(false);

    await user.click(detailButton);
    expect(onPrune).toHaveBeenCalledWith(PARENT_CHAT_ID, 'subagent_detail');
    await user.click(clearButton);
    expect(onPrune).toHaveBeenCalledWith(PARENT_CHAT_ID, 'subagent_clear');
  });
});
