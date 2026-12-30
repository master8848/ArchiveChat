import { describe, expect, mock, test } from 'bun:test';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SidebarBrowser } from '@/components/layout/SidebarBrowser';
import { SidebarProvider } from '@/components/ui/sidebar';
import type { Project } from '@/types';
import type {
  Chat,
  RailSide,
  SavedList,
  ScreenId,
  SidebarTabId,
  SmartList,
} from '@/types/vault';

const chat: Chat = {
  chat_id: 'chat-1',
  title: 'Native chat',
  source: 'opencode',
  source_session_id: 's1',
  project_name: 'legacy-chats',
  batch_id: 'b1',
  import_tags: ['radix'],
  created_at: '2026-01-01T00:00:00.000Z',
  imported_at: '2026-01-01T00:00:00.000Z',
  tier: 'live',
  hidden: false,
  trashed: false,
  pinned: false,
  has_ascii: false,
  ascii_ratio: 0,
  messages: [],
};

const savedList: SavedList = {
  list_id: 'list-1',
  name: 'Reading',
  pinned: false,
  items: [],
};

function renderSidebar(overrides: {
  onRenameChat?: (chatId: string, nextTitle: string) => void;
  onOpenChatWithDetails?: (chatId: string) => void;
  onAddChatToList?: (listId: string, chat: Chat) => void;
  onCreateListAndAddChat?: (name: string, chat: Chat) => void;
  onUpdateChatTags?: (chatId: string, nextTags: string[]) => void;
  onDeleteChat?: (chatId: string) => void;
  savedLists?: SavedList[];
  projects?: Project[];
  onMoveChatToProject?: (
    chatId: string,
    targetProject: string,
    targetSource?: unknown,
    targetProjectId?: string,
    targetWorktree?: string,
  ) => void;
} = {}) {
  const noop = () => {};
  const smartLists: SmartList[] = [];
  return render(
    <SidebarProvider open onOpenChange={noop}>
      <SidebarBrowser
        chats={[chat]}
        savedLists={overrides.savedLists ?? [savedList]}
        smartLists={smartLists}
        activeScreen={'chats' as ScreenId}
        selectedChatId={null}
        sidebarTab={'sources' as SidebarTabId}
        onChangeSidebarTab={noop}
        drawerExpanded
        onToggleDrawer={noop}
        railSide={'left' as RailSide}
        onSelectScreen={noop}
        onOpenChat={noop}
        onOpenAllChats={noop}
        onOpenCommandPalette={noop}
        onApplySmartList={noop}
        onFilterByTag={noop}
        onRenameProject={noop}
        onMoveChatToProject={overrides.onMoveChatToProject ?? noop}
        onMoveChatToTag={noop}
        projects={overrides.projects}
        onPruneFolderByClass={noop}
        onDeleteChat={overrides.onDeleteChat ?? noop}
        onRenameChat={overrides.onRenameChat ?? noop}
        onOpenChatWithDetails={overrides.onOpenChatWithDetails ?? noop}
        onAddChatToList={overrides.onAddChatToList ?? noop}
        onCreateListAndAddChat={overrides.onCreateListAndAddChat ?? noop}
        onUpdateChatTags={overrides.onUpdateChatTags ?? noop}
      />
    </SidebarProvider>,
  );
}


async function expandSidebarFolders(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: 'OpenCode' }));
  await user.click(screen.getByRole('button', { name: 'legacy-chats' }));
}

describe('sidebar chat actions', () => {
  test('opens the action menu from the 3-dot button', async () => {
    const user = userEvent.setup();
    renderSidebar();
    await expandSidebarFolders(user);

    const trigger = screen.getByTestId('sidebar-chat-actions');
    await user.click(trigger);

    expect(screen.getByTestId('chat-action-menu')).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: 'Rename' })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: 'Details' })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: 'Move to folder' })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: 'Add to list' })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: /Add tags/ })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: 'Delete chat' })).toBeTruthy();
  });

  test('opens the action menu on right click and handles details/delete', async () => {
    const onOpenChatWithDetails = mock(() => {});
    const onDeleteChat = mock(() => {});
    const user = userEvent.setup();
    renderSidebar({ onOpenChatWithDetails, onDeleteChat });
    await expandSidebarFolders(user);

    fireEvent.contextMenu(screen.getByTestId('sidebar-chat-row'));
    expect(screen.getByTestId('chat-action-menu')).toBeTruthy();
    await user.click(screen.getByRole('menuitem', { name: 'Details' }));
    expect(onOpenChatWithDetails).toHaveBeenCalledWith('chat-1');

    fireEvent.contextMenu(screen.getByTestId('sidebar-chat-row'));
    await user.click(screen.getByRole('menuitem', { name: 'Delete chat' }));
    expect(onDeleteChat).toHaveBeenCalledWith('chat-1');
  });

  test('renames a chat inline from the menu', async () => {
    const onRenameChat = mock((_chatId: string, _title: string) => {});
    const user = userEvent.setup();
    renderSidebar({ onRenameChat });
    await expandSidebarFolders(user);

    await user.click(screen.getByTestId('sidebar-chat-actions'));
    await user.click(screen.getByRole('menuitem', { name: 'Rename' }));

    const input = screen.getByTestId('sidebar-chat-rename-input');
    expect((input as HTMLInputElement).value).toBe('Native chat');
    await user.clear(input);
    await user.type(input, 'Renamed chat{Enter}');

    expect(onRenameChat).toHaveBeenCalledWith('chat-1', 'Renamed chat');
  });

  test('adds a chat to an existing list or a new list', async () => {
    const onAddChatToList = mock((_listId: string, _chat: Chat) => {});
    const onCreateListAndAddChat = mock((_name: string, _chat: Chat) => {});
    const user = userEvent.setup();
    renderSidebar({ onAddChatToList, onCreateListAndAddChat });
    await expandSidebarFolders(user);

    await user.click(screen.getByTestId('sidebar-chat-actions'));
    await user.click(screen.getByRole('menuitem', { name: 'Add to list' }));
    await user.click(screen.getByRole('menuitem', { name: /Reading/ }));
    expect(onAddChatToList).toHaveBeenCalledWith('list-1', expect.objectContaining({ chat_id: 'chat-1' }));

    await user.click(screen.getByTestId('sidebar-chat-actions'));
    await user.click(screen.getByRole('menuitem', { name: 'Add to list' }));
    await user.type(screen.getByTestId('chat-menu-new-list-input'), 'Research{Enter}');
    expect(onCreateListAndAddChat).toHaveBeenCalledWith('Research', expect.objectContaining({ chat_id: 'chat-1' }));
  });

  test('adds and removes tags from the menu', async () => {
    const onUpdateChatTags = mock((_chatId: string, _tags: string[]) => {});
    const user = userEvent.setup();
    renderSidebar({ onUpdateChatTags });
    await expandSidebarFolders(user);

    await user.click(screen.getByTestId('sidebar-chat-actions'));
    await user.click(screen.getByRole('menuitem', { name: /Add tags/ }));
    await user.type(screen.getByTestId('chat-menu-tag-input'), 'design, #ui{Enter}');
    expect(onUpdateChatTags).toHaveBeenLastCalledWith('chat-1', ['radix', 'design', 'ui']);

    await user.click(screen.getByRole('button', { name: 'Remove tag radix' }));
    expect(onUpdateChatTags).toHaveBeenLastCalledWith('chat-1', []);
  });

  test('moves a chat to another folder from the menu', async () => {
    const onMoveChatToProject = mock(() => {});
    const user = userEvent.setup();
    renderSidebar({
      onMoveChatToProject,
      projects: [
        {
          raw: {},
          id: 'p2',
          name: 'Other folder',
          worktree: '/tmp/other',
          iconColor: null,
          updatedAt: null,
        },
      ],
    });
    await expandSidebarFolders(user);

    await user.click(screen.getByTestId('sidebar-chat-actions'));
    await user.click(screen.getByRole('menuitem', { name: 'Move to folder' }));
    expect(screen.getByRole('menuitem', { name: /Other folder/ })).toBeTruthy();
    await user.click(screen.getByRole('menuitem', { name: /Other folder/ }));
    expect(onMoveChatToProject).toHaveBeenCalledWith(
      'chat-1',
      'Other folder',
      undefined,
      'p2',
      '/tmp/other',
    );
  });
});
