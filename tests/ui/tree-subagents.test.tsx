import { describe, expect, test } from 'bun:test';
import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { ChatResultsList } from '@/components/workspace/ChatResultsList';
import type { Chat } from '@/types/vault';

function makeChat(overrides: Partial<Chat> = {}): Chat {
  return {
    chat_id: 'chat-parent',
    title: 'Parent chat',
    source: 'opencode',
    source_session_id: 'session-parent',
    project_name: 'Proj',
    batch_id: 'b',
    import_tags: [],
    created_at: '2026-01-01T00:00:00Z',
    imported_at: '2026-01-01T00:00:00Z',
    tier: 'live',
    hidden: false,
    trashed: false,
    pinned: false,
    has_ascii: false,
    ascii_ratio: 0,
    messages: [],
    size_bytes: 10,
    ...overrides,
  };
}

const parent = makeChat();
const subagent = makeChat({
  chat_id: 'chat-sub',
  title: 'Subagent task',
  source_session_id: 'session-sub',
  parent_id: 'session-parent',
  created_at: '2026-01-02T00:00:00Z',
});
const chats = [parent, subagent];

function Harness() {
  const [sortRules] = useState([{ key: 'created_at' as const, direction: 'desc' as const }]);
  const noop = () => {};
  return (
    <ChatResultsList
      chats={chats}
      results={chats.map((chat) => ({ chat }))}
      tokens={[]}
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
      selectedIds={[]}
      onChangeSelectedIds={noop}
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

describe('subagent tree nesting', () => {
  test('nests subagent chats under their parent chat and supports collapsing', () => {
    render(<Harness />);
    fireEvent.click(screen.getByTestId('view-options-btn'));
    fireEvent.click(screen.getByTestId('toggle-show-subagents'));
    fireEvent.click(screen.getByRole('button', { name: 'Tree view' }));

    const parentRow = screen.getByTestId('chat-tree-row-chat-parent');
    const subRow = screen.getByTestId('chat-tree-row-chat-sub');
    expect(
      parentRow.compareDocumentPosition(subRow) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(parseInt(subRow.style.paddingLeft, 10)).toBeGreaterThan(
      parseInt(parentRow.style.paddingLeft, 10),
    );

    fireEvent.click(screen.getByTestId('chat-tree-toggle-chat-parent'));
    expect(screen.queryByTestId('chat-tree-row-chat-sub')).toBeNull();
    expect(screen.getByTestId('chat-tree-row-chat-parent')).toBeTruthy();
  });
});
