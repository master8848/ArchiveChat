import { AlertTriangle, Loader2 } from 'lucide-react';
import { useNavigate, useParams, useSearch } from '@tanstack/react-router';
import { ChatsWorkspaceScreen } from '../components/screens/ChatsWorkspaceScreen';
import { ListsScreen } from '../components/screens/ListsScreen';
import { ImportScreen } from '../components/screens/ImportScreen';
import { StorageScreen } from '../components/screens/StorageScreen';
import { SettingsScreen } from '../components/screens/SettingsScreen';
import { ControlScreen } from '../components/screens/ControlScreen';
import { AnalyticsPanel } from '../components/screens/AnalyticsPanel';
import { EmptyState } from '../components/ui/Primitives';
import { useAppController } from '../state/app-controller';

export function ChatsPage() {
  const c = useAppController();

  return (
    <>
      {c.vault.loading && c.chats.length === 0 && (
        <div className="mx-auto max-w-[1220px] p-6">
          <EmptyState
            icon={<Loader2 className="h-5 w-5 animate-spin" />}
            title="Loading conversations…"
            description="Reading sessions and metadata from the selected source."
          />
        </div>
      )}

      {!c.vault.loading && c.vault.error && c.chats.length === 0 && (
        <div className="mx-auto max-w-[1220px] p-6">
          <EmptyState
            icon={<AlertTriangle className="h-5 w-5" />}
            title="Could not load conversations"
            description={c.vault.error}
            actionLabel="Retry"
            onAction={c.vault.refresh}
          />
        </div>
      )}

      {(c.chats.length > 0 || (!c.vault.loading && !c.vault.error)) && (
        <ChatsWorkspaceScreen
          chats={c.chats}
          selectedChatId={c.selectedChatId}
          highlightMessageId={c.highlightMessageId}
          openInspectorToken={c.openInspectorToken}
          chatLayout={c.chatLayout}
          savedLists={c.savedLists}
          smartLists={c.smartLists}
          tokens={c.filterTokens}
          freeText={c.filterFreeText}
          tagMatchMode={c.filterTagMatchMode}
          searchScope={c.searchScope}
          searchRole={c.searchRole}
          focusSearchToken={c.focusSearchToken}
          onChangeTokens={c.setFilterTokens}
          onChangeFreeText={c.setFilterFreeText}
          onChangeTagMatchMode={c.setFilterTagMatchMode}
          onChangeSearchScope={c.setSearchScope}
          onChangeSearchRole={c.setSearchRole}
          onSaveSmartList={c.handleSaveSmartList}
          onApplySmartList={c.handleApplySmartList}
          onTogglePinSmartList={c.handleTogglePinSmartList}
          onDeleteSmartList={c.handleDeleteSmartList}
          onAddToList={c.handleAddToList}
          onCreateListAndAdd={c.handleCreateListAndAdd}
          onAddChatsToList={(listId, chatIds) => {
            void c.handleAddChatsToList(listId, chatIds);
          }}
          onCreateListWithChats={(name, chatIds) => {
            void c.handleCreateListWithChats(name, chatIds);
          }}
          onAddTagToChats={(chatIds, tag) => {
            void c.handleAddTagToChats(chatIds, tag);
          }}
          onSelectChat={(id, msgId) => c.openChatInReader(id, msgId)}
          onOpenChatWithDetails={c.handleOpenChatWithDetails}
          onBackToList={() => c.openAllChats(false)}
          onToggleHidden={(id) => {
            void c.handleToggleHidden(id);
          }}
          onMoveChatsToProject={(ids, proj, projectId) =>
            c.handleMoveChatsToProject(ids, proj, undefined, projectId)
          }
          projects={c.vault.projects}
          onCreateProject={c.handleCreateProject}
          onDeleteFolder={c.handleDeleteFolder}
          onRenameProject={c.handleRenameProject}
          onPrunePart={c.confirmPrunePart}
          onPurgePart={c.confirmPrunePart}
          onPruneChatByClass={c.handlePruneChatByClass}
          onRenameChat={c.handleRenameChat}
          onUpdateChatTags={(id, tags) => {
            void c.handleUpdateChatTags(id, tags);
          }}
          onUpdateChatNote={(id, note) => {
            void c.handleUpdateChatNote(id, note);
          }}
          onEditPartContent={c.handleEditPartContent}
          onExportChat={(chat, format) => {
            void c.handleExportChat(chat, format);
          }}
          onCopyMessage={() => c.showSnackbar('Message copied')}
          onCopyText={c.handleCopyText}
          onCopyLabel={(label) => c.showSnackbar(label)}
          onOpenImport={() => c.handleSelectScreen('import')}
          onDeleteMessage={c.handleDeleteMessage}
          onDeleteChat={c.handleDeleteChat}
          onPruneChatsByClass={(ids, targetClass) =>
            c.handlePruneChatsByClass(ids, targetClass)
          }
          remoteSearch={{
            query: c.librarySearch.query,
            requestKey: c.librarySearch.requestKey,
            active: c.librarySearch.active,
            ids: c.librarySearch.ids,
            hitByChatId: c.librarySearch.hitByChatId,
            loading: c.librarySearch.loading,
            error: c.librarySearch.error,
            total: c.librarySearch.total,
          }}
          detailLoading={c.detailQuery.isLoading}
          detailError={c.detailError}
        />
      )}
    </>
  );
}

export function ListsPage() {
  const c = useAppController();

  return (
    <ListsScreen
      chats={c.chats}
      lists={c.savedLists}
      onCreateList={c.handleCreateList}
      onTogglePinList={c.handleTogglePinList}
      onDeleteList={c.handleDeleteList}
      onOpenItem={(chatId, msgId) => c.openChatInReader(chatId, msgId)}
      onRemoveItem={c.handleRemoveListItem}
      onDeleteThinkingInList={(list) =>
        c.handlePruneChatsByClass(
          Array.from(new Set(list.items.map((i) => i.chat_id))),
          'thinking',
          list.name
        )
      }
      onDeleteToolsInList={(list) =>
        c.handlePruneChatsByClass(
          Array.from(new Set(list.items.map((i) => i.chat_id))),
          'all_tools',
          list.name
        )
      }
    />
  );
}

export function ImportPage() {
  const c = useAppController();
  const navigate = useNavigate();
  const { sidebarTab } = useParams({ from: '/app/$sidebarTab/viewer/import' });
  const search = useSearch({ from: '/app/$sidebarTab/viewer/import' });
  return (
    <ImportScreen
      tab={search.tab ?? 'import'}
      onTabChange={(tab) =>
        void navigate({
          to: '/app/$sidebarTab/viewer/import',
          params: { sidebarTab },
          search: tab === 'import' ? {} : { tab },
          replace: true,
        })
      }
    />
  );
}

export function StoragePage() {
  return (
    <div className="min-h-full bg-[var(--cv-canvas)] px-6 py-8">
      <div className="mx-auto w-full max-w-3xl">
        <StorageScreen />
      </div>
    </div>
  );
}

export function SettingsPage() {
  const c = useAppController();

  return (
    <SettingsScreen
      activeTab={c.settingsTab}
      onSelectTab={c.setSettingsTab}
      theme={c.theme}
      onChangeTheme={c.setTheme}
      themePreset={c.themePreset}
      onChangeThemePreset={c.setThemePreset}
      accent={c.accent}
      onChangeAccent={c.setAccent}
      themeRadius={c.themeRadius}
      onChangeThemeRadius={c.setThemeRadius}
      railSide={c.railSide}
      onChangeRailSide={c.setRailSide}
      chatLayout={c.chatLayout}
      onChangeChatLayout={c.setChatLayout}
      chats={c.chats}
      onTriggerExport={(summary) => c.showSnackbar(summary)}
    />
  );
}

export function ControlPage() {
  const c = useAppController();

  return (
    <ControlScreen
      chats={c.chats}
      projects={c.vault.projects}
      archiveList={c.archiveList}
      archiveListLoading={c.archiveListLoading}
      onUnarchiveItem={c.handleUnarchiveArchiveItem}
      onUnarchiveChat={c.handleToggleHidden}
      onOpenChat={(chatId, messageId) => c.openChatInReader(chatId, messageId)}
    />
  );
}

export function AnalyticsPage() {
  return (
    <div className="min-h-full bg-[var(--cv-canvas)] px-6 py-8">
      <div className="mx-auto w-full max-w-6xl">
        <AnalyticsPanel />
      </div>
    </div>
  );
}
