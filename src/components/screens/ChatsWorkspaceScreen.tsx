import { useEffect, useMemo, useRef, useState } from 'react';
import type { SortOption } from '../../types/vault';
import { ChatReader } from '../workspace/ChatReader';
import { ChatResultsList } from '../workspace/ChatResultsList';
import { buildWorkspaceResults } from '../workspace/helpers';
import type { WorkspaceProps } from '../workspace/types';
import { useReaderState } from '../workspace/useReaderState';

export function ChatsWorkspaceScreen({
  chats,
  selectedChatId,
  highlightMessageId,
  openInspectorToken,
  chatLayout,
  savedLists,
  tokens,
  freeText,
  tagMatchMode,
  searchScope,
  searchRole,
  focusSearchToken,
  onChangeTokens,
  onChangeFreeText,
  onChangeTagMatchMode,
  onChangeSearchScope,
  onChangeSearchRole,
  onSaveSmartList,
  onAddToList,
  onCreateListAndAdd,
  onSelectChat,
  onOpenChatWithDetails,
  onBackToList,
  onToggleHidden,
  onMoveChatsToProject,
  onRenameProject,
  onPrunePart,
  onPurgePart,
  onPruneChatByClass,
  onRenameChat,
  onUpdateChatTags,
  onUpdateChatNote,
  onEditPartContent,
  onExportChat,
  onCopyMessage,
  onCopyText,
  onOpenImport,
  onDeleteMessage,
  onDeleteChat,
  onPruneChatsByClass,
  remoteSearch,
  detailLoading,
  detailError,
}: WorkspaceProps) {
  const [sortBy, setSortBy] = useState<SortOption>('newest');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [moveTarget, setMoveTarget] = useState('');
  const [openRowMenuId, setOpenRowMenuId] = useState<string | null>(null);
  const [openExportRowId, setOpenExportRowId] = useState<string | null>(null);
  const rowMenuRef = useRef<HTMLDivElement>(null);
  const exportMenuRef = useRef<HTMLDivElement>(null);
  const reader = useReaderState();

  useEffect(() => {
    const onOutside = (e: MouseEvent) => {
      if (
        exportMenuRef.current &&
        !exportMenuRef.current.contains(e.target as Node)
      ) {
        setOpenExportRowId(null);
      }
      if (rowMenuRef.current && !rowMenuRef.current.contains(e.target as Node)) {
        setOpenRowMenuId(null);
      }
    };
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, []);

  const nonTrashed = useMemo(() => chats.filter((c) => !c.trashed), [chats]);

  const results = useMemo(
    () =>
      buildWorkspaceResults({
        nonTrashed,
        tokens,
        freeText,
        tagMatchMode,
        searchScope,
        searchRole,
        sortBy,
        remoteSearch,
      }),
    [
      nonTrashed,
      tokens,
      freeText,
      tagMatchMode,
      searchScope,
      searchRole,
      sortBy,
      remoteSearch,
    ]
  );

  const selectedChat = useMemo(
    () =>
      selectedChatId
        ? chats.find((c) => c.chat_id === selectedChatId && !c.trashed) ?? null
        : null,
    [chats, selectedChatId]
  );

  // --- FLAT CLAUDE-CODE-STYLE READER SUB-VIEW ---
  if (selectedChat) {
    return (
      <ChatReader
        selectedChat={selectedChat}
        chats={chats}
        reader={reader}
        chatLayout={chatLayout}
        savedLists={savedLists}
        highlightMessageId={highlightMessageId}
        openInspectorToken={openInspectorToken}
        detailLoading={detailLoading}
        detailError={detailError}
        onBackToList={onBackToList}
        onChangeTokens={onChangeTokens}
        onToggleHidden={onToggleHidden}
        onMoveChatsToProject={onMoveChatsToProject}
        onRenameProject={onRenameProject}
        onPrunePart={onPrunePart}
        onPurgePart={onPurgePart}
        onPruneChatByClass={onPruneChatByClass}
        onRenameChat={onRenameChat}
        onUpdateChatTags={onUpdateChatTags}
        onUpdateChatNote={onUpdateChatNote}
        onEditPartContent={onEditPartContent}
        onExportChat={onExportChat}
        onCopyMessage={onCopyMessage}
        onCopyText={onCopyText}
        onAddToList={onAddToList}
        onCreateListAndAdd={onCreateListAndAdd}
        onDeleteMessage={onDeleteMessage}
        onDeleteChat={onDeleteChat}
      />
    );
  }

  // --- CHATS LIST / SEARCH VIEW ---
  return (
    <ChatResultsList
      chats={nonTrashed}
      results={results}
      tokens={tokens}
      freeText={freeText}
      tagMatchMode={tagMatchMode}
      searchScope={searchScope}
      searchRole={searchRole}
      sortBy={sortBy}
      focusSearchToken={focusSearchToken}
      onChangeTokens={onChangeTokens}
      onChangeFreeText={onChangeFreeText}
      onChangeTagMatchMode={onChangeTagMatchMode}
      onChangeSearchScope={onChangeSearchScope}
      onChangeSearchRole={onChangeSearchRole}
      onChangeSortBy={setSortBy}
      onSaveSmartList={onSaveSmartList}
      selectedIds={selectedIds}
      moveTarget={moveTarget}
      onChangeSelectedIds={setSelectedIds}
      onChangeMoveTarget={setMoveTarget}
      openRowMenuId={openRowMenuId}
      onChangeOpenRowMenuId={setOpenRowMenuId}
      openExportRowId={openExportRowId}
      onChangeOpenExportRowId={setOpenExportRowId}
      rowMenuRef={rowMenuRef}
      exportMenuRef={exportMenuRef}
      remoteSearch={remoteSearch}
      onSelectChat={onSelectChat}
      onOpenChatWithDetails={onOpenChatWithDetails}
      onToggleHidden={onToggleHidden}
      onMoveChatsToProject={onMoveChatsToProject}
      onPruneChatsByClass={onPruneChatsByClass}
      onExportChat={onExportChat}
      onCopyText={onCopyText}
      onOpenImport={onOpenImport}
      onDeleteChat={onDeleteChat}
    />
  );
}
