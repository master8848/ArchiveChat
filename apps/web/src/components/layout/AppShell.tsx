import type { CSSProperties } from 'react';
import { Outlet } from '@tanstack/react-router';
import { SidebarBrowser } from './SidebarBrowser';
import { CommandPalette } from '../ui/CommandPalette';
import { ConfirmDialog, SnackbarHost } from '../ui/Primitives';
import { Toaster } from '../ui/sonner';
import { SidebarInset, SidebarProvider, SidebarTrigger } from '../ui/sidebar';
import { WorkspaceTabBar } from '../workspace/WorkspaceTabBar';
import { useAppController } from '../../state/app-controller';

const sidebarStyle = {
  '--sidebar-width': '268px',
  '--sidebar-width-icon': '56px',
} as CSSProperties;

export function AppShell() {
  const c = useAppController();

  return (
    <SidebarProvider
      open={c.drawerExpanded}
      onOpenChange={c.setDrawerExpanded}
      style={sidebarStyle}
      className={`h-screen min-h-0 w-screen overflow-hidden bg-background text-foreground ${
        c.railSide === 'right' ? 'flex-row-reverse' : 'flex-row'
      }`}
    >
      <SidebarBrowser
        chats={c.chats}
        savedLists={c.savedLists}
        smartLists={c.smartLists}
        activeScreen={c.activeScreen}
        selectedChatId={c.selectedChatId}
        sidebarTab={c.sidebarTab}
        onChangeSidebarTab={c.handleChangeSidebarTab}
        drawerExpanded={c.drawerExpanded}
        onToggleDrawer={() => c.setDrawerExpanded((v: boolean) => !v)}
        railSide={c.railSide}
        onSelectScreen={c.handleSelectScreen}
        onOpenChat={c.openChatInReader}
        onOpenAllChats={() => c.openAllChats(true)}
        onOpenCommandPalette={() => c.setCommandOpen(true)}
        sources={c.vault.sources}
        projects={c.vault.projects}
        archiveMarks={c.archiveMarks}
        onToggleHidden={(chatId) => {
          void c.handleToggleHidden(chatId);
        }}
        activeSourceId={c.vault.activeSourceId}
        switchingSource={c.vault.loading}
        onSwitchSource={c.handleSwitchSource}
        onApplySmartList={c.handleApplySmartList}
        onFilterByTag={c.handleFilterByTag}
        onRenameProject={c.handleRenameProject}
        onMoveChatToProject={(id, proj, src, projectId, worktree) =>
          c.handleMoveChatsToProject([id], proj, src, projectId, worktree)
        }
        onMoveChatToTag={c.handleMoveChatToTag}
        onPruneFolderByClass={c.handlePruneFolderByClass}
        onDeleteProviderChats={c.handleDeleteProviderChats}
        onDeleteFolderChats={c.handleDeleteFolderChats}
        onDeleteFolder={c.handleDeleteFolder}
        onCreateProject={c.handleCreateProject}
        onDeleteChat={c.handleDeleteChat}
        onOpenChatWithDetails={c.handleOpenChatWithDetails}
        onRenameChat={(chatId, title) => {
          void c.handleRenameChat(chatId, title);
        }}
        onUpdateChatTags={(chatId, tags) => {
          void c.handleUpdateChatTags(chatId, tags);
        }}
        onAddChatToList={(listId, chat) => {
          void c.handleAddToList(listId, {
            kind: 'chat',
            chat_id: chat.chat_id,
            label: chat.title,
          });
        }}
        onCreateListAndAddChat={(name, chat) => {
          void c.handleCreateListAndAdd(name, {
            kind: 'chat',
            chat_id: chat.chat_id,
            label: chat.title,
          });
        }}
      />

      <SidebarInset className="min-h-0 min-w-0 overflow-hidden bg-background text-foreground">
        <div className="flex h-11 shrink-0 items-center gap-2 border-b border-border bg-card px-3 md:hidden">
          <SidebarTrigger className="text-muted-foreground" />
          <span className="font-display text-sm font-semibold text-foreground">Archive Chat</span>
        </div>

        {(c.activeScreen === 'chats' ||
          c.activeScreen === 'lists' ||
          c.activeScreen === 'import') && (
          <WorkspaceTabBar
            tabs={c.openTabs}
            activeChatId={c.activeTabId}
            onActivate={c.handleActivateTab}
            onClose={c.handleCloseTab}
            onCloseToRight={c.handleCloseTabsToRight}
            onCloseToLeft={c.handleCloseTabsToLeft}
            onCloseOthers={c.handleCloseOtherTabs}
            onDuplicateTab={c.handleDuplicateTab}
          />
        )}

        {c.showSlimPageTitle && (
          <header className="flex h-12 shrink-0 items-center border-b border-border bg-card px-6">
            <h1 className="font-display text-sm font-semibold text-foreground capitalize">
              {c.activeScreen === 'import'
                ? 'Library & Import'
                : c.activeScreen === 'control'
                  ? 'Control'
                  : c.activeScreen === 'analytics'
                    ? 'Analytics'
                    : c.activeScreen}
            </h1>
          </header>
        )}

        <div className="cv-scroll min-h-0 flex-1 overflow-y-auto">
          <Outlet />
        </div>
      </SidebarInset>

      <CommandPalette
        open={c.commandOpen}
        chats={c.chats}
        savedLists={c.savedLists}
        smartLists={c.smartLists}
        selectedChat={c.selectedChat}
        onClose={() => c.setCommandOpen(false)}
        onOpenChat={(id) => c.openChatInReader(id)}
        onOpenAllChats={() => c.openAllChats(true)}
        onApplySmartList={c.handleApplySmartList}
        onOpenImport={() => c.handleSelectScreen('import')}
        onOpenLists={() => c.handleSelectScreen('lists')}
        onOpenStorageSettings={() => c.handleSelectScreen('storage')}
        onOpenSettingsTab={(tab) => c.setSettingsTab(tab)}
        theme={c.theme}
        onToggleTheme={() => c.setTheme((t: 'dark' | 'light') => (t === 'dark' ? 'light' : 'dark'))}
        onFilterByTag={c.handleFilterByTag}
      />

      <ConfirmDialog
        config={c.confirmConfig}
        onCancel={c.cancelConfirm}
      />

      <SnackbarHost item={c.snackbar} onDismiss={() => c.setSnackbar(null)} />
      <Toaster
        theme={c.theme}
        position="top-right"
        offset={16}
        mobileOffset={12}
        toastOptions={{ closeButtonAriaLabel: 'Dismiss notification' }}
      />
    </SidebarProvider>
  );
}
