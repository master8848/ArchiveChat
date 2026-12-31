import { beforeEach, describe, expect, mock, test } from 'bun:test';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SidebarBrowser } from '@/components/layout/SidebarBrowser';
import { SidebarProvider } from '@/components/ui/sidebar';
import type { Project } from '@/types';
import type { Chat, RailSide, SavedList, SmartList } from '@/types/vault';
import type { ArchiveMark } from '@/types/library';

function makeChat(overrides: Partial<Chat> = {}): Chat {
  return {
    chat_id: 'chat-visible',
    title: 'Visible chat',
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
    messages: [],
    ...overrides,
  };
}

const chats: Chat[] = [
  makeChat(),
  makeChat({
    chat_id: 'chat-hidden',
    title: 'Archived individually',
    source_session_id: 's2',
    hidden: true,
  }),
  makeChat({
    chat_id: 'chat-hidden-provider',
    title: 'Hidden provider chat',
    source: 'pi',
    project_name: 'other',
    source_session_id: 's3',
  }),
];

const savedLists: SavedList[] = [
  {
    list_id: 'reading',
    name: 'Reading',
    pinned: false,
    parent_id: null,
    items: [
      {
        id: 'item-visible',
        kind: 'chat',
        chat_id: 'chat-visible',
        label: 'Visible chat',
        added_at: '2026-01-01T00:00:00.000Z',
      },
      {
        id: 'item-hidden',
        kind: 'chat',
        chat_id: 'chat-hidden',
        label: 'Archived individually',
        added_at: '2026-01-01T00:00:00.000Z',
      },
      {
        id: 'item-hidden-provider',
        kind: 'chat',
        chat_id: 'chat-hidden-provider',
        label: 'Hidden provider chat',
        added_at: '2026-01-01T00:00:00.000Z',
      },
    ],
  },
  {
    list_id: 'sub',
    name: 'Sub list',
    pinned: false,
    parent_id: 'reading',
    items: [
      {
        id: 'item-missing',
        kind: 'chat',
        chat_id: 'missing-chat',
        label: 'Missing chat label',
        added_at: '2026-01-01T00:00:00.000Z',
      },
    ],
  },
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

const archiveMarks: ArchiveMark[] = [{ kind: 'provider', ref: 'pi' }];

function renderSidebar(overrides: {
  selectedChatId?: string | null;
  onOpenChat?: (chatId: string, messageId?: string) => void;
  onToggleHidden?: (chatId: string) => void;
  onSelectScreen?: (screen: string) => void;
} = {}) {
  const noop = () => {};
  const smartLists: SmartList[] = [];
  render(
    <SidebarProvider open onOpenChange={noop}>
      <SidebarBrowser
        chats={chats}
        savedLists={savedLists}
        smartLists={smartLists}
        activeScreen="chats"
        selectedChatId={overrides.selectedChatId ?? null}
        sidebarTab="sources"
        onChangeSidebarTab={noop}
        drawerExpanded
        onToggleDrawer={noop}
        railSide={'left' as RailSide}
        onSelectScreen={(overrides.onSelectScreen ?? noop) as never}
        onOpenChat={overrides.onOpenChat ?? noop}
        onOpenAllChats={noop}
        onOpenCommandPalette={noop}
        onApplySmartList={noop}
        onFilterByTag={noop}
        onRenameProject={noop}
        onMoveChatToProject={noop}
        onMoveChatToTag={noop}
        onPruneFolderByClass={noop}
        onDeleteFolderChats={noop}
        onDeleteFolder={noop}
        onCreateProject={noop}
        projects={projects}
        archiveMarks={archiveMarks}
        onToggleHidden={overrides.onToggleHidden}
      />
    </SidebarProvider>,
  );
}

beforeEach(() => {
  window.localStorage.clear();
});

describe('sidebar explorer modes', () => {
  test('providers mode hides individually archived chats and archived providers', async () => {
    const user = userEvent.setup();
    renderSidebar();
    expect(screen.getByTestId('explorer-mode-providers').getAttribute('aria-selected')).toBe(
      'true',
    );
    await user.click(screen.getByRole('button', { name: 'OpenCode' }));
    await user.click(screen.getByRole('button', { name: 'legacy-chats' }));
    expect(screen.getByText('Visible chat')).toBeTruthy();
    expect(screen.queryByText('Archived individually')).toBeNull();
    // pi provider is archived by mark so it does not appear at all.
    expect(screen.queryByRole('button', { name: 'Pi' })).toBeNull();
    expect(screen.queryByText('Hidden provider chat')).toBeNull();
  });

  test('switches to lists mode, persists choice and renders hierarchical lists', async () => {
    const user = userEvent.setup();
    const onOpenChat = mock(() => {});
    renderSidebar({ onOpenChat });

    await user.click(screen.getByTestId('explorer-mode-lists'));
    expect(window.localStorage.getItem('cv.sidebar.explorerMode')).toBe('lists');
    expect(screen.getByTestId('explorer-lists')).toBeTruthy();
    expect(screen.getByText('Reading')).toBeTruthy();

    await user.click(screen.getByTestId('explorer-list-toggle-reading'));
    expect(screen.getByText('Sub list')).toBeTruthy();
    expect(screen.getByText('Visible chat')).toBeTruthy();
    expect(screen.queryByText('Archived individually')).toBeNull();
    expect(screen.queryByText('Hidden provider chat')).toBeNull();

    await user.click(screen.getByTestId('explorer-list-toggle-sub'));
    expect(screen.getByText('Missing chat label')).toBeTruthy();

    await user.click(screen.getByTestId('explorer-list-item-item-visible'));
    expect(onOpenChat).toHaveBeenCalledWith('chat-visible', undefined);
  });

  test('restores lists mode from localStorage and reveals selected chat lists', async () => {
    window.localStorage.setItem('cv.sidebar.explorerMode', 'lists');
    renderSidebar({ selectedChatId: 'chat-visible' });
    expect(screen.getByTestId('explorer-mode-lists').getAttribute('aria-selected')).toBe(
      'true',
    );
    await waitFor(() => expect(screen.getByText('Visible chat')).toBeTruthy());
    expect(screen.getByText('Reading')).toBeTruthy();
  });

  test('shows empty state and manage link when there are no lists', async () => {
    window.localStorage.setItem('cv.sidebar.explorerMode', 'lists');
    const onSelectScreen = mock(() => {});
    const noop = () => {};
    render(
      <SidebarProvider open onOpenChange={noop}>
        <SidebarBrowser
          chats={chats}
          savedLists={[]}
          smartLists={[]}
          activeScreen="chats"
          selectedChatId={null}
          sidebarTab="sources"
          onChangeSidebarTab={noop}
          drawerExpanded
          onToggleDrawer={noop}
          railSide={'left' as RailSide}
          onSelectScreen={onSelectScreen as never}
          onOpenChat={noop}
          onOpenAllChats={noop}
          onOpenCommandPalette={noop}
          onApplySmartList={noop}
          onFilterByTag={noop}
          onRenameProject={noop}
          onMoveChatToProject={noop}
          onMoveChatToTag={noop}
          onPruneFolderByClass={noop}
          projects={projects}
        />
      </SidebarProvider>,
    );
    const user = userEvent.setup();
    expect(screen.getByTestId('explorer-lists-empty')).toBeTruthy();
    await user.click(screen.getByTestId('explorer-manage-lists'));
    expect(onSelectScreen).toHaveBeenCalledWith('lists');
  });

  test('ribbon exposes sources, search, control, analytics and import only', () => {
    renderSidebar();
    expect(screen.getByTestId('ribbon-sources')).toBeTruthy();
    expect(screen.getByTestId('ribbon-search')).toBeTruthy();
    expect(screen.getByTestId('ribbon-control')).toBeTruthy();
    expect(screen.getByTestId('ribbon-analytics')).toBeTruthy();
    expect(screen.getByTestId('ribbon-import')).toBeTruthy();
    expect(screen.queryByTestId('ribbon-tags')).toBeNull();
    expect(screen.queryByTestId('ribbon-lists')).toBeNull();
  });

  test('archives a chat from the sidebar chat menu', async () => {
    const user = userEvent.setup();
    const onToggleHidden = mock(() => {});
    renderSidebar({ onToggleHidden });
    await user.click(screen.getByRole('button', { name: 'OpenCode' }));
    await user.click(screen.getByRole('button', { name: 'legacy-chats' }));
    await user.click(screen.getByTestId('sidebar-chat-actions'));
    await user.click(screen.getByRole('menuitem', { name: 'Archive chat' }));
    expect(onToggleHidden).toHaveBeenCalledWith('chat-visible');
  });
});
