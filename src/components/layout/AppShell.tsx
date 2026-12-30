import { Outlet } from '@tanstack/react-router';
import { SidebarBrowser } from './SidebarBrowser';
import { CommandPalette } from '../ui/CommandPalette';
import { ConfirmDialog, SnackbarHost } from '../ui/Primitives';
import { Toaster } from '../ui/sonner';
import { useAppController } from '../../state/app-controller';

export function AppShell() {
  const c = useAppController();

  return (
    <div
      className={`flex h-screen w-screen overflow-hidden bg-[var(--cv-canvas)] text-[var(--cv-ink)] ${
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
        onChangeSidebarTab={c.setSidebarTab}
        drawerExpanded={c.drawerExpanded}
        onToggleDrawer={() => c.setDrawerExpanded((v: boolean) => !v)}
        railSide={c.railSide}
        onSelectScreen={c.handleSelectScreen}
        onOpenChat={c.openChatInReader}
        onOpenAllChats={() => c.openAllChats(true)}
        onOpenCommandPalette={() => c.setCommandOpen(true)}
        sources={c.vault.sources}
        projects={c.vault.projects}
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
        onExportFolderMarkdown={c.handleExportFolderMarkdown}
        onDeleteChat={c.handleDeleteChat}
      />

      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {c.showSlimPageTitle && (
          <header className="flex h-12 shrink-0 items-center border-b border-[var(--cv-border)] bg-[var(--cv-surface)] px-6">
            <h1 className="font-display text-sm font-semibold text-[var(--cv-ink)] capitalize">
              {c.activeScreen}
            </h1>
          </header>
        )}

        <main className="cv-scroll min-h-0 flex-1 overflow-y-auto">
          <Outlet />
        </main>
      </div>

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
        onCopyResume={(cmd) => c.handleCopyText(cmd, 'Copied resume command')}
      />

      <ConfirmDialog
        config={c.confirmConfig}
        onCancel={() => c.setConfirmConfig(null)}
      />

      <SnackbarHost item={c.snackbar} onDismiss={() => c.setSnackbar(null)} />
      <Toaster
        theme={c.theme}
        position="bottom-center"
        toastOptions={{ closeButtonAriaLabel: 'Dismiss notification' }}
      />
    </div>
  );
}
