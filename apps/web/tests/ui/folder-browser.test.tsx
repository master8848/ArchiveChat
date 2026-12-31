import { beforeEach, describe, expect, test } from 'bun:test';
import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ChatResultsList } from '@/components/workspace/ChatResultsList';
import type { Project } from '@/types';
import type { Chat, ParsedFilterToken, SortRule } from '@/types/vault';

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
    size_bytes: 2048,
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
    size_bytes: 512,
  },
  {
    chat_id: 'chat-c',
    title: 'Gamma session',
    source: 'claude_code',
    source_session_id: 's-c',
    project_name: 'Alpha',
    batch_id: 'b',
    import_tags: [],
    created_at: '2026-01-03T00:00:00.000Z',
    imported_at: '2026-01-01T00:00:00.000Z',
    tier: 'live',
    hidden: false,
    trashed: false,
    pinned: false,
    has_ascii: false,
    ascii_ratio: 0,
    messages: [],
    size_bytes: 1024,
  },
  {
    chat_id: 'chat-d',
    title: 'Delta session',
    source: 'claude_code',
    source_session_id: 's-d',
    project_name: 'Alpha',
    batch_id: 'b',
    import_tags: [],
    created_at: '2026-01-04T00:00:00.000Z',
    imported_at: '2026-01-01T00:00:00.000Z',
    tier: 'live',
    hidden: false,
    trashed: false,
    pinned: false,
    has_ascii: false,
    ascii_ratio: 0,
    messages: [],
    size_bytes: 4096,
  },
];

beforeEach(() => {
  window.localStorage.clear();
});

function renderBrowser(
  onChangeSelectedIds?: (ids: string[]) => void,
  extra: {
    projects?: Project[];
    onCreateProject?: (input: {
      name: string;
      parentId?: string | null;
      source?: string;
    }) => void;
    tokens?: ParsedFilterToken[];
    freeText?: string;
    sortRules?: SortRule[];
  } = {},
) {
  const noop = () => {};
  const sortRules: SortRule[] = extra.sortRules ?? [{ key: 'updated_at', direction: 'desc' }];
  return render(
    <ChatResultsList
      chats={chats}
      results={chats.map((chat) => ({ chat }))}
      tokens={extra.tokens ?? ([] as ParsedFilterToken[])}
      freeText={extra.freeText ?? ''}
      tagMatchMode="any"
      searchScope="all"
      searchRole="all"
      sortRules={sortRules}
      onChangeTokens={noop}
      onChangeFreeText={noop}
      onChangeTagMatchMode={noop}
      onChangeSearchScope={noop}
      onChangeSearchRole={noop}
      onChangeSortRules={noop}
      onSaveSmartList={noop}
      selectedIds={[]}
      onChangeSelectedIds={onChangeSelectedIds ?? noop}
      openRowMenuId={null}
      onChangeOpenRowMenuId={noop}
      openExportRowId={null}
      onChangeOpenExportRowId={noop}
      rowMenuRef={{ current: null }}
      exportMenuRef={{ current: null }}
      onSelectChat={noop}
      onOpenChatWithDetails={noop}
      onToggleHidden={noop}
      onMoveChatsToProject={noop}
      projects={extra.projects}
      onCreateProject={extra.onCreateProject}
      onExportChat={noop}
      onOpenImport={noop}
    />,
  );
}

function renderControlledBrowser() {
  function Harness() {
    const [selectedIds, setSelectedIds] = useState<string[]>([]);
    const noop = () => {};
    const sortRules: SortRule[] = [{ key: 'updated_at', direction: 'desc' }];
    return (
      <ChatResultsList
        chats={chats}
        results={chats.map((chat) => ({ chat }))}
        tokens={[] as ParsedFilterToken[]}
        freeText=""
        tagMatchMode="any"
        searchScope="all"
        searchRole="all"
        sortRules={sortRules}
        onChangeTokens={noop}
        onChangeFreeText={noop}
        onChangeTagMatchMode={noop}
        onChangeSearchScope={noop}
        onChangeSearchRole={noop}
        onChangeSortRules={noop}
        onSaveSmartList={noop}
        selectedIds={selectedIds}
        onChangeSelectedIds={setSelectedIds}
        openRowMenuId={null}
        onChangeOpenRowMenuId={noop}
        openExportRowId={null}
        onChangeOpenExportRowId={noop}
        rowMenuRef={{ current: null }}
        exportMenuRef={{ current: null }}
        onSelectChat={noop}
        onOpenChatWithDetails={noop}
        onToggleHidden={noop}
        onMoveChatsToProject={noop}
        onExportChat={noop}
        onOpenImport={noop}
      />
    );
  }
  return render(<Harness />);
}

describe('folder browser view', () => {
  test('uses the provider icon as the animated folder logo', () => {
    renderBrowser();
    const card = screen.getByTestId('folder-card-provider:claude_code');
    expect(card.querySelector('.folder-logo-badge [data-source-icon="claude_code"]')).toBeTruthy();
  });

  test('applies sidebar folder icon and color prefs in search card and rows', () => {
    window.localStorage.setItem(
      'ocv.sidebar.folderPrefs.v1',
      JSON.stringify({ 'folder:claude_code:Alpha': { icon: 'star', color: '#ef4444' } }),
    );
    renderBrowser();
    fireEvent.click(screen.getByText('Claude Code'));
    const card = screen.getByTestId('folder-card-project:claude_code:Alpha');
    expect(card.querySelector('[data-folder-icon="star"]')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'List view' }));
    const row = screen.getByTestId('folder-row-project:claude_code:Alpha');
    expect(row.querySelector('[data-folder-icon="star"]')).toBeTruthy();
  });

  test('drills provider folder to project folder to chats', () => {
    renderBrowser();
    expect(screen.getByText('Claude Code')).toBeTruthy();
    expect(screen.getByText('Pi')).toBeTruthy();
    expect(screen.queryByText('Alpha session')).toBeNull();

    fireEvent.click(screen.getByText('Claude Code'));
    expect(screen.getByText('Alpha')).toBeTruthy();
    expect(screen.queryByText('Alpha session')).toBeNull();

    fireEvent.click(screen.getByText('Alpha'));
    expect(screen.getByText('Alpha session')).toBeTruthy();
    expect(screen.queryByText('Beta session')).toBeNull();
  });

  test('switches views and selects all chats from a folder context menu', () => {
    const selected: string[][] = [];
    renderBrowser((ids) => selected.push(ids));
    fireEvent.click(screen.getByText('Claude Code'));
    fireEvent.click(screen.getByText('Alpha'));

    fireEvent.click(screen.getByRole('button', { name: 'Table view' }));
    expect(screen.getByTestId('chat-table-row-chat-a')).toBeTruthy();

    fireEvent.contextMenu(screen.getByTestId('chat-table-row-chat-a'));
    fireEvent.click(screen.getByText('Select all in folder'));
    expect(selected.at(-1)?.sort()).toEqual(['chat-a', 'chat-c', 'chat-d']);
  });

  test('right-click at root shows all chat selection actions', () => {
    const selected: string[][] = [];
    renderBrowser((ids) => selected.push(ids));
    fireEvent.contextMenu(screen.getByTestId('conversation-list-scroll'));
    fireEvent.click(screen.getByText('Select all in this folder'));
    expect(selected.at(-1)?.sort()).toEqual(['chat-a', 'chat-b', 'chat-c', 'chat-d']);
  });

  test('shift-click selects a contiguous range of chats in the current folder', () => {
    renderControlledBrowser();
    fireEvent.click(screen.getByText('Claude Code'));
    fireEvent.click(screen.getByText('Alpha'));

    const chatBoxes = screen.getAllByRole('checkbox', { name: /^Select .* session$/ });
    expect(chatBoxes).toHaveLength(3);
    fireEvent.click(chatBoxes[0]);
    expect(screen.getAllByText(/1 selected/).length).toBeGreaterThan(0);
    fireEvent.click(chatBoxes[2], { shiftKey: true });
    expect(screen.getAllByText(/3 selected/).length).toBeGreaterThan(0);
  });

  test('shift-click ranges across folders at the same level', () => {
    renderControlledBrowser();
    const claude = screen.getByRole('checkbox', { name: 'Select folder Claude Code' });
    const pi = screen.getByRole('checkbox', { name: 'Select folder Pi' });
    fireEvent.click(claude);
    expect(screen.getAllByText(/3 selected/).length).toBeGreaterThan(0);
    fireEvent.click(pi, { shiftKey: true });
    expect(screen.getAllByText(/4 selected/).length).toBeGreaterThan(0);
  });

  test('renders nested folders in tree view and collapses them inline', () => {
    renderBrowser();
    fireEvent.click(screen.getByRole('button', { name: 'Tree view' }));

    expect(screen.getByTestId('browser-tree')).toBeTruthy();
    expect(screen.getByTestId('folder-tree-row-provider:claude_code')).toBeTruthy();
    expect(screen.getByTestId('folder-tree-row-project:pi:Beta')).toBeTruthy();
    expect(screen.getByTestId('chat-tree-row-chat-b')).toBeTruthy();
    expect(screen.getByTestId('chat-tree-row-chat-a')).toBeTruthy();

    fireEvent.click(screen.getByTestId('tree-toggle-provider:pi'));
    expect(screen.queryByTestId('chat-tree-row-chat-b')).toBeNull();

    fireEvent.click(screen.getByTestId('tree-toggle-provider:pi'));
    expect(screen.getByTestId('chat-tree-row-chat-b')).toBeTruthy();
  });

  test('navigates nested project folders using the project hierarchy', () => {
    const nestedProjects: Project[] = [
      {
        raw: { provenance: { origin: 'manual', source: 'claude_code' } },
        id: 'proj-parent',
        name: 'Parent',
        worktree: 'Parent',
        parentId: null,
        adapter: 'manual',
        iconColor: null,
        updatedAt: null,
      },
      {
        raw: {},
        id: 'proj-alpha',
        name: 'Alpha',
        worktree: '/tmp/alpha',
        parentId: 'proj-parent',
        adapter: 'manual',
        iconColor: null,
        updatedAt: null,
      },
    ];
    renderBrowser(undefined, { projects: nestedProjects });
    fireEvent.click(screen.getByText('Claude Code'));
    expect(screen.getByText('Parent')).toBeTruthy();
    expect(screen.queryByText('Alpha')).toBeNull();
    fireEvent.click(screen.getByText('Parent'));
    expect(screen.getByText('Alpha')).toBeTruthy();
    fireEvent.click(screen.getByText('Alpha'));
    expect(screen.getByText('Alpha session')).toBeTruthy();
  });

  test('creates a folder and nested subfolder from the search view', async () => {
    const user = userEvent.setup();
    const calls: Array<{
      name: string;
      parentId?: string | null;
      source?: string;
    }> = [];
    const projects: Project[] = [
      {
        raw: {},
        id: 'proj-alpha',
        name: 'Alpha',
        worktree: '/tmp/alpha',
        parentId: null,
        adapter: 'manual',
        iconColor: null,
        updatedAt: null,
      },
    ];
    renderBrowser(undefined, {
      projects,
      onCreateProject: (input) => calls.push(input),
    });
    await user.click(screen.getByText('Claude Code'));
    expect(screen.queryByRole('dialog')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'New folder' }));
    expect(screen.getByRole('dialog')).toBeTruthy();
    await user.type(
      screen.getByTestId('search-new-folder-input'),
      'New Folder{Enter}',
    );
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(calls.at(-1)).toEqual({
      name: 'New Folder',
      parentId: null,
      source: 'claude_code',
    });

    await user.click(screen.getByText('Alpha'));
    await user.click(screen.getByRole('button', { name: 'New folder' }));
    await user.type(screen.getByTestId('search-new-folder-input'), 'Child Folder');
    await user.click(screen.getByRole('button', { name: 'Create' }));
    expect(calls.at(-1)).toEqual({
      name: 'Child Folder',
      parentId: 'proj-alpha',
      source: 'claude_code',
    });
  });

  test('cancels folder creation from the dialog without creating a folder', async () => {
    const user = userEvent.setup();
    const calls: Array<{ name: string }> = [];
    renderBrowser(undefined, {
      onCreateProject: (input) => calls.push(input),
    });
    await user.click(screen.getByText('Claude Code'));
    await user.click(screen.getByRole('button', { name: 'New folder' }));
    await user.type(screen.getByTestId('search-new-folder-input'), 'Nope');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(calls).toHaveLength(0);

    await user.click(screen.getByRole('button', { name: 'New folder' }));
    expect(screen.getByTestId('search-new-folder-input')).toHaveProperty('value', '');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(calls).toHaveLength(0);
  });

  test('ungrouped table lists and sorts individual chats across providers', async () => {
    const user = userEvent.setup();
    renderBrowser(undefined, {
      sortRules: [{ key: 'size', direction: 'desc' }],
    });
    await user.click(screen.getByRole('button', { name: 'Table view' }));
    expect(screen.getByTestId('folder-table-row-provider:claude_code')).toBeTruthy();
    expect(screen.queryByTestId('chat-table-row-chat-a')).toBeNull();

    await user.click(screen.getByTestId('view-options-btn'));
    await user.click(screen.getByTestId('toggle-group-by-folder'));

    expect(screen.queryByTestId('folder-table-row-provider:claude_code')).toBeNull();
    const rowIds = screen
      .getAllByTestId(/^chat-table-row-/)
      .map((row) => row.getAttribute('data-testid'));
    expect(rowIds).toEqual([
      'chat-table-row-chat-d',
      'chat-table-row-chat-a',
      'chat-table-row-chat-c',
      'chat-table-row-chat-b',
    ]);
  });

  test('table view breaks folder grouping while a search or filter is active', async () => {
    const user = userEvent.setup();
    renderBrowser(undefined, { freeText: 'session' });
    await user.click(screen.getByRole('button', { name: 'Table view' }));

    expect(screen.queryByTestId(/^folder-table-row-/)).toBeNull();
    expect(screen.getByTestId('chat-table-row-chat-a')).toBeTruthy();
    expect(screen.getByTestId('chat-table-row-chat-b')).toBeTruthy();

    await user.click(screen.getByTestId('view-options-btn'));
    const toggle = screen.getByTestId('toggle-group-by-folder');
    expect(toggle.hasAttribute('disabled')).toBe(true);
    expect(toggle.getAttribute('aria-checked')).toBe('false');
  });
});
