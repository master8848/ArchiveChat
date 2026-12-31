import { useEffect, useMemo, useRef, useState } from 'react';
import type { SortRule } from '../../types/vault';
import { ChatReader } from '../workspace/ChatReader';
import { ChatResultsList } from '../workspace/ChatResultsList';
import { buildWorkspaceResults } from '../workspace/helpers';
import type { WorkspaceProps } from '../workspace/types';
import { useReaderState } from '../workspace/useReaderState';
import { SEARCH_DEBOUNCE_MS, useDebouncedValue } from '../../utils/debounce';
import { isFilterDraftText } from '../../utils/format';

export function ChatsWorkspaceScreen({
  chats,
  selectedChatId,
  highlightMessageId,
  openInspectorToken,
  chatLayout,
  savedLists,
  smartLists,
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
  onApplySmartList,
  onTogglePinSmartList,
  onDeleteSmartList,
  onAddToList,
  onCreateListAndAdd,
  onAddChatsToList,
  onCreateListWithChats,
  onAddTagToChats,
  onSelectChat,
  onOpenChatWithDetails,
  onBackToList,
  onToggleHidden,
  onMoveChatsToProject,
  projects,
  onCreateProject,
  onDeleteFolder,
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
  onCopyLabel,
  onOpenImport,
  onDeleteMessage,
  onDeleteChat,
  onPruneChatsByClass,
  remoteSearch,
  detailLoading,
  detailError,
}: WorkspaceProps) {
  const [sortRules, setSortRules] = useState<SortRule[]>(() => {
    try {
      const raw = localStorage.getItem('cv-browser-sort-rules');
      if (raw) {
        const parsed = JSON.parse(raw) as unknown;
        if (Array.isArray(parsed) && parsed.length > 0) return parsed as SortRule[];
      }
    } catch {}
    return [{ key: 'created_at', direction: 'desc' }];
  });
  const updateSortRules = (next: SortRule[]) => {
    const rules = next.length > 0 ? next : [{ key: 'created_at' as const, direction: 'desc' as const }];
    setSortRules(rules);
    try {
      localStorage.setItem('cv-browser-sort-rules', JSON.stringify(rules));
    } catch {}
  };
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
  const debouncedFreeTextValue = useDebouncedValue(freeText, SEARCH_DEBOUNCE_MS);
  const filterFreeText = isFilterDraftText(freeText)
    ? ''
    : freeText.trim()
      ? debouncedFreeTextValue
      : '';

  const results = useMemo(
    () =>
      buildWorkspaceResults({
        nonTrashed,
        tokens,
        freeText: filterFreeText,
        tagMatchMode,
        searchScope,
        searchRole,
        sortRules,
        remoteSearch,
      }),
    [
      nonTrashed,
      tokens,
      filterFreeText,
      tagMatchMode,
      searchScope,
      searchRole,
      sortRules,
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

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex min-h-0 flex-1 flex-col">
        {selectedChat ? (
          // --- FLAT CLAUDE-CODE-STYLE READER SUB-VIEW ---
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
            onCopyLabel={onCopyLabel}
            onAddToList={onAddToList}
            onCreateListAndAdd={onCreateListAndAdd}
            onDeleteMessage={onDeleteMessage}
            onDeleteChat={onDeleteChat}
            onSelectChat={onSelectChat}
          />
        ) : (
          // --- CHATS LIST / SEARCH VIEW ---
          <ChatResultsList
            chats={nonTrashed}
            results={results}
            tokens={tokens}
            freeText={freeText}
            tagMatchMode={tagMatchMode}
            searchScope={searchScope}
            searchRole={searchRole}
            sortRules={sortRules}
            focusSearchToken={focusSearchToken}
            onChangeTokens={onChangeTokens}
            onChangeFreeText={onChangeFreeText}
            onChangeTagMatchMode={onChangeTagMatchMode}
            onChangeSearchScope={onChangeSearchScope}
            onChangeSearchRole={onChangeSearchRole}
            onChangeSortRules={updateSortRules}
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
            savedLists={savedLists}
            smartLists={smartLists}
            onApplySmartList={onApplySmartList}
            onTogglePinSmartList={onTogglePinSmartList}
            onDeleteSmartList={onDeleteSmartList}
            onAddChatsToList={onAddChatsToList}
            onCreateListWithChats={onCreateListWithChats}
            onAddTagToChats={onAddTagToChats}
            onSelectChat={onSelectChat}
            onOpenChatWithDetails={onOpenChatWithDetails}
            onToggleHidden={onToggleHidden}
            onMoveChatsToProject={onMoveChatsToProject}
            projects={projects}
            onCreateProject={onCreateProject}
            onDeleteFolder={onDeleteFolder}
            onPruneChatsByClass={onPruneChatsByClass}
            onExportChat={onExportChat}
            onCopyText={onCopyText}
            onOpenImport={onOpenImport}
            onDeleteChat={onDeleteChat}
          />
        )}
      </div>
    </div>
  );
}
