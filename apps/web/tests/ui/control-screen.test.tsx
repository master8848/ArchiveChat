import { afterAll, beforeAll, describe, expect, mock, test } from 'bun:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ControlScreen } from '@/components/screens/ControlScreen';
import type { Project } from '@/types';
import type { Chat, SavedList } from '@/types/vault';

function makeChat(overrides: Partial<Chat> = {}): Chat {
  return {
    chat_id: '__active__::s3',
    title: 'Archived chat',
    source: 'opencode',
    source_session_id: 's3',
    project_name: 'legacy-chats',
    batch_id: 'b1',
    import_tags: [],
    created_at: '2026-01-01T00:00:00.000Z',
    imported_at: '2026-01-01T00:00:00.000Z',
    tier: 'live',
    hidden: true,
    trashed: false,
    pinned: false,
    has_ascii: false,
    ascii_ratio: 0,
    messages: [],
    ...overrides,
  };
}

const chats: Chat[] = [
  makeChat(),
  makeChat({
    chat_id: '__active__::s2',
    title: 'Visible chat',
    hidden: false,
    source_session_id: 's2',
  }),
];

const projects: Project[] = [
  {
    raw: {},
    id: 'proj-1',
    name: 'legacy-chats',
    worktree: '/tmp/legacy-chats',
    iconColor: null,
    updatedAt: null,
  },
];

const archiveItems: SavedList['items'] = [
  {
    id: 'item-chat',
    kind: 'chat',
    chat_id: '__active__::s3',
    label: 'Archived chat',
    added_at: '2026-01-02T00:00:00.000Z',
  },
  {
    id: 'item-message',
    kind: 'message',
    chat_id: '__active__::s3',
    message_id: 'msg-9',
    label: 'Pinned reply',
    added_at: '2026-01-02T00:01:00.000Z',
  },
  {
    id: 'item-provider',
    kind: 'provider',
    chat_id: 'opencode',
    label: 'opencode',
    added_at: '2026-01-02T00:02:00.000Z',
  },
  {
    id: 'item-folder',
    kind: 'folder',
    chat_id: 'opencode::legacy-chats',
    label: 'opencode::legacy-chats',
    added_at: '2026-01-02T00:03:00.000Z',
  },
  {
    id: 'item-project',
    kind: 'project',
    chat_id: 'proj-1',
    label: 'proj-1',
    added_at: '2026-01-02T00:04:00.000Z',
  },
];

function makeArchiveList(items: SavedList['items'] = archiveItems): SavedList {
  return {
    list_id: '__archive__',
    name: 'Archived',
    pinned: false,
    parent_id: null,
    items,
  };
}

const originalFetch = globalThis.fetch;

beforeAll(() => {
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })) as unknown as typeof fetch;
});

afterAll(() => {
  globalThis.fetch = originalFetch;
});

function renderControl(
  overrides: {
    archiveList?: SavedList;
    chats?: Chat[];
    archiveListLoading?: boolean;
    onUnarchiveItem?: (itemId: string) => void;
    onUnarchiveChat?: (chatId: string) => void;
    onOpenChat?: (chatId: string, messageId?: string) => void;
  } = {},
) {
  const onUnarchiveItem = overrides.onUnarchiveItem ?? mock(() => {});
  const onUnarchiveChat = overrides.onUnarchiveChat ?? mock(() => {});
  const onOpenChat = overrides.onOpenChat ?? mock(() => {});
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <ControlScreen
        chats={overrides.chats ?? chats}
        projects={projects}
        archiveList={overrides.archiveList ?? makeArchiveList()}
        archiveListLoading={overrides.archiveListLoading}
        onUnarchiveItem={onUnarchiveItem as never}
        onUnarchiveChat={onUnarchiveChat as never}
        onOpenChat={onOpenChat as never}
      />
    </QueryClientProvider>,
  );
  return { onUnarchiveItem, onUnarchiveChat, onOpenChat };
}

describe('ControlScreen', () => {
  test('renders only archived files and archived projects with search', () => {
    renderControl();
    expect(screen.getByTestId('control-screen')).toBeTruthy();
    expect(screen.getByTestId('control-search-input')).toBeTruthy();
    expect(screen.getByTestId('control-section-files')).toBeTruthy();
    expect(screen.getByTestId('control-section-projects')).toBeTruthy();
    expect(screen.getByTestId('control-file-item-chat')).toBeTruthy();
    expect(screen.getByTestId('control-file-item-message')).toBeTruthy();
    expect(screen.getByTestId('control-mark-provider:opencode')).toBeTruthy();
    expect(screen.getByTestId('control-mark-folder:opencode::legacy-chats')).toBeTruthy();
    expect(screen.getByTestId('control-mark-project:proj-1')).toBeTruthy();
    // Normal provider/folder/project archive controls are gone.
    expect(screen.queryByTestId('control-archive-provider-pi')).toBeNull();
    expect(screen.queryByTestId('control-section-archived')).toBeNull();
  });

  test('unarchives file and project items through the archive list', async () => {
    const user = userEvent.setup();
    const { onUnarchiveItem } = renderControl();

    await user.click(screen.getByTestId('control-unarchive-item-chat'));
    expect(onUnarchiveItem).toHaveBeenCalledWith('item-chat');

    await user.click(screen.getByTestId('control-unarchive-mark-project:proj-1'));
    expect(onUnarchiveItem).toHaveBeenCalledWith('item-project');

    await user.click(screen.getByTestId('control-unarchive-mark-provider:opencode'));
    expect(onUnarchiveItem).toHaveBeenCalledWith('item-provider');
  });

  test('opens archived chats and message references', async () => {
    const user = userEvent.setup();
    const { onOpenChat } = renderControl();
    await user.click(
      within(screen.getByTestId('control-file-item-chat')).getByRole('button', {
        name: /Archived chat/,
      }),
    );
    expect(onOpenChat).toHaveBeenCalledWith('__active__::s3', undefined);
    await user.click(screen.getByText(/Message reference/));
    expect(onOpenChat).toHaveBeenLastCalledWith('__active__::s3', 'msg-9');
  });

  test('filters archived items with the search box', async () => {
    const user = userEvent.setup();
    renderControl();
    await user.type(screen.getByTestId('control-search-input'), 'proj-1');
    expect(screen.getByTestId('control-mark-project:proj-1')).toBeTruthy();
    expect(screen.queryByTestId('control-mark-provider:opencode')).toBeNull();
    expect(screen.queryByTestId('control-file-item-chat')).toBeNull();
  });

  test('shows empty state when nothing is archived', () => {
    renderControl({
      archiveList: makeArchiveList([]),
      chats: [makeChat({ hidden: false })],
    });
    expect(screen.getByTestId('control-empty')).toBeTruthy();
    expect(screen.getByText('No archived files or projects yet.')).toBeTruthy();
  });

  test('keeps legacy hidden chats unarchivable', async () => {
    const user = userEvent.setup();
    const { onUnarchiveChat } = renderControl({
      archiveList: makeArchiveList([]),
      chats: [makeChat({ chat_id: 'chat-hidden', source_session_id: 's3', hidden: true })],
    });
    expect(screen.getByTestId('control-file-hidden:chat-hidden')).toBeTruthy();
    await user.click(screen.getByTestId('control-unarchive-hidden:chat-hidden'));
    expect(onUnarchiveChat).toHaveBeenCalledWith('chat-hidden');
  });
});
