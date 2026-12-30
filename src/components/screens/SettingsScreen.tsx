import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, HardDrive, Sliders, Trash2 } from 'lucide-react';
import { getRetention, saveRetention } from '../../api/client';
import type {
  Chat,
  ChatLayoutMode,
  RailSide,
  SettingsTabId,
  StorageStats,
  ThemeMode,
} from '../../types/vault';
import { formatBytes } from '../../utils/format';
import { SegmentedControl } from '../ui/Primitives';
import { btnPrimary, errorMessage, inputClass, Notice } from '../library/shared';
import { ExportScreen } from './ExportScreen';
import { StorageScreen } from './StorageScreen';
import { TrashScreen } from './TrashScreen';

export function SettingsScreen({
  activeTab,
  onSelectTab,
  theme,
  onChangeTheme,
  railSide,
  onChangeRailSide,
  chatLayout,
  onChangeChatLayout,
  trashAutoCleanDays,
  onChangeTrashAutoCleanDays,
  chats,
  storageStats,
  onOpenChat,
  onToggleTier,
  onCompactReclaimable,
  onPruneAllThinking,
  onPruneAllToolOutputs,
  onRestoreChat,
  onPurgeChat,
  onEmptyTrash,
  onTriggerExport,
}: {
  activeTab: SettingsTabId;
  onSelectTab: (tab: SettingsTabId) => void;
  theme: ThemeMode;
  onChangeTheme: (next: ThemeMode) => void;
  railSide: RailSide;
  onChangeRailSide: (next: RailSide) => void;
  chatLayout: ChatLayoutMode;
  onChangeChatLayout: (next: ChatLayoutMode) => void;
  trashAutoCleanDays: number | null;
  onChangeTrashAutoCleanDays: (days: number | null) => void;
  chats: Chat[];
  storageStats: StorageStats;
  onOpenChat: (chatId: string) => void;
  onToggleTier: (chatId: string) => void;
  onCompactReclaimable: () => void;
  onPruneAllThinking: () => void;
  onPruneAllToolOutputs: () => void;
  onRestoreChat: (chatId: string) => void;
  onPurgeChat: (chat: Chat) => void;
  onEmptyTrash: () => void;
  onTriggerExport: (summary: string) => void;
}) {
  const queryClient = useQueryClient();
  const retentionQuery = useQuery({ queryKey: ['retention'], queryFn: getRetention });
  const [backupDays, setBackupDays] = useState('7');
  const [retentionMessage, setRetentionMessage] = useState<string | null>(null);
  const [retentionError, setRetentionError] = useState<string | null>(null);

  useEffect(() => {
    if (retentionQuery.data?.settings?.days) {
      setBackupDays(String(retentionQuery.data.settings.days));
    }
  }, [retentionQuery.data?.settings?.days]);

  const saveRetentionMutation = useMutation({
    mutationFn: () => saveRetention(Number(backupDays)),
    onMutate: () => {
      setRetentionError(null);
      setRetentionMessage(null);
    },
    onSuccess: async () => {
      setRetentionMessage(`Backup retention set to ${Math.floor(Number(backupDays))} day(s).`);
      await queryClient.invalidateQueries({ queryKey: ['retention'] });
    },
    onError: (err) => setRetentionError(errorMessage(err)),
  });

  const backupDaysValid = Number.isFinite(Number(backupDays)) && Number(backupDays) > 0;

  const trashedCount = chats.filter((c) => c.trashed).length;

  const tabs: {
    id: SettingsTabId;
    label: string;
    icon: typeof Sliders;
    meta?: string;
  }[] = [
    { id: 'general', label: 'General', icon: Sliders },
    {
      id: 'storage',
      label: 'Storage',
      icon: HardDrive,
      meta: formatBytes(storageStats.totalCompressedBytes),
    },
    {
      id: 'trash',
      label: 'Trash',
      icon: Trash2,
      meta: trashedCount > 0 ? String(trashedCount) : undefined,
    },
    { id: 'export', label: 'Export', icon: Download },
  ];

  return (
    <div className="mx-auto max-w-[1280px] p-6">
      <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
        <nav
          aria-label="Settings sections"
          className="flex shrink-0 flex-row gap-1 overflow-x-auto lg:w-48 lg:flex-col"
        >
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                data-testid={`settings-tab-${tab.id}`}
                onClick={() => onSelectTab(tab.id)}
                className={`flex items-center justify-between gap-3 rounded-lg px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'bg-[var(--cv-accent-container)] text-[var(--cv-accent-ink)]'
                    : 'text-[var(--cv-ink-muted)] hover:bg-[var(--cv-surface-tonal)] hover:text-[var(--cv-ink)]'
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Icon className="h-4 w-4" />
                  <span>{tab.label}</span>
                </span>
                {tab.meta && (
                  <span className="font-mono text-[10px] tabular-nums opacity-75">
                    {tab.meta}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="min-w-0 flex-1">
          {activeTab === 'general' && (
            <div className="max-w-2xl space-y-6 rounded-xl border border-[var(--cv-border)] bg-[var(--cv-surface)] p-6">
              <div>
                <h2 className="font-display text-base font-semibold text-[var(--cv-ink)]">
                  Appearance & Layout
                </h2>
                <p className="mt-1 text-xs text-[var(--cv-ink-muted)]">
                  Customize theme, sidebar side, chat alignment, and Trash retention.
                </p>
              </div>

              <div className="divide-y divide-[var(--cv-border)] border-t border-[var(--cv-border)]">
                <div className="flex flex-wrap items-center justify-between gap-4 py-4">
                  <div>
                    <div className="text-sm font-medium text-[var(--cv-ink)]">
                      Theme
                    </div>
                    <div className="text-xs text-[var(--cv-ink-subtle)]">
                      Switch between dark and light appearance
                    </div>
                  </div>
                  <SegmentedControl<ThemeMode>
                    ariaLabel="Theme mode"
                    testId="settings-theme-toggle"
                    value={theme}
                    onChange={onChangeTheme}
                    options={[
                      { value: 'dark', label: 'Dark' },
                      { value: 'light', label: 'Light' },
                    ]}
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-4 py-4">
                  <div>
                    <div className="text-sm font-medium text-[var(--cv-ink)]">
                      Chat alignment
                    </div>
                    <div className="text-xs text-[var(--cv-ink-subtle)]">
                      Stack all turns on the same side or place user messages on the right
                    </div>
                  </div>
                  <SegmentedControl<ChatLayoutMode>
                    ariaLabel="Chat alignment"
                    testId="settings-chat-layout-toggle"
                    value={chatLayout}
                    onChange={onChangeChatLayout}
                    options={[
                      { value: 'stacked', label: 'Same side' },
                      { value: 'aligned', label: 'User right' },
                    ]}
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-4 py-4">
                  <div>
                    <div className="text-sm font-medium text-[var(--cv-ink)]">
                      Sidebar dock position
                    </div>
                    <div className="text-xs text-[var(--cv-ink-subtle)]">
                      Place the collapsible file-browser rail on the left or right edge
                    </div>
                  </div>
                  <SegmentedControl<RailSide>
                    ariaLabel="Sidebar dock position"
                    testId="settings-dock-toggle"
                    value={railSide}
                    onChange={onChangeRailSide}
                    options={[
                      { value: 'left', label: 'Left' },
                      { value: 'right', label: 'Right' },
                    ]}
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-4 py-4">
                  <div>
                    <div className="text-sm font-medium text-[var(--cv-ink)]">
                      Auto-clean Trash
                    </div>
                    <div className="text-xs text-[var(--cv-ink-subtle)]">
                      Automatically purge deleted chats after a retention window
                    </div>
                  </div>
                  <select
                    value={trashAutoCleanDays === null ? 'off' : String(trashAutoCleanDays)}
                    onChange={(e) =>
                      onChangeTrashAutoCleanDays(
                        e.target.value === 'off' ? null : Number(e.target.value)
                      )
                    }
                    aria-label="Auto-clean trash retention days"
                    data-testid="settings-trash-autoclean-select"
                    className="h-9 rounded-lg border border-[var(--cv-border)] bg-[var(--cv-surface-tonal)] px-3 text-xs font-medium text-[var(--cv-ink)] focus:border-[var(--cv-accent)] focus:outline-none"
                  >
                    <option value="off">Never (manual only)</option>
                    <option value="7">After 7 days</option>
                    <option value="14">After 14 days</option>
                    <option value="30">After 30 days</option>
                    <option value="60">After 60 days</option>
                    <option value="90">After 90 days</option>
                  </select>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-4 py-4">
                  <div>
                    <div className="text-sm font-medium text-[var(--cv-ink)]">
                      Backup pack retention
                    </div>
                    <div className="text-xs text-[var(--cv-ink-subtle)]">
                      Server-side retention for raw backup packs created by Move/Evict
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min={1}
                      value={backupDays}
                      onChange={(e) => setBackupDays(e.target.value)}
                      aria-label="Backup pack retention days"
                      data-testid="settings-backup-retention-input"
                      className={`${inputClass} w-20`}
                    />
                    <button
                      type="button"
                      disabled={!backupDaysValid || saveRetentionMutation.isPending}
                      onClick={() => saveRetentionMutation.mutate()}
                      className={btnPrimary}
                      data-testid="settings-backup-retention-save"
                    >
                      {saveRetentionMutation.isPending ? 'Saving…' : 'Save'}
                    </button>
                  </div>
                </div>
              </div>

              {retentionError && <Notice>{retentionError}</Notice>}
              {retentionMessage && <Notice kind="success">{retentionMessage}</Notice>}
            </div>
          )}

          {activeTab === 'storage' && (
            <StorageScreen
              stats={storageStats}
              onOpenChat={onOpenChat}
              onToggleTier={onToggleTier}
              onCompactReclaimable={onCompactReclaimable}
              onPruneAllThinking={onPruneAllThinking}
              onPruneAllToolOutputs={onPruneAllToolOutputs}
              onOpenTrash={() => onSelectTab('trash')}
            />
          )}

          {activeTab === 'trash' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[var(--cv-border)] bg-[var(--cv-surface)] px-5 py-3.5">
                <div className="text-xs text-[var(--cv-ink-muted)]">
                  <span className="font-medium text-[var(--cv-ink)]">
                    Auto-clean:
                  </span>{' '}
                  {trashAutoCleanDays === null
                    ? 'Manual cleanup only'
                    : `Remove chats after ${trashAutoCleanDays} days in Trash`}
                </div>
                <select
                  value={trashAutoCleanDays === null ? 'off' : String(trashAutoCleanDays)}
                  onChange={(e) =>
                    onChangeTrashAutoCleanDays(
                      e.target.value === 'off' ? null : Number(e.target.value)
                    )
                  }
                  aria-label="Trash auto-clean schedule"
                  className="h-8 rounded-md border border-[var(--cv-border)] bg-[var(--cv-surface-tonal)] px-2.5 text-xs text-[var(--cv-ink)]"
                >
                  <option value="off">Never</option>
                  <option value="7">7 days</option>
                  <option value="14">14 days</option>
                  <option value="30">30 days</option>
                  <option value="60">60 days</option>
                  <option value="90">90 days</option>
                </select>
              </div>
              <TrashScreen
                chats={chats}
                onRestoreChat={onRestoreChat}
                onPurgeChat={onPurgeChat}
                onEmptyTrash={onEmptyTrash}
              />
            </div>
          )}

          {activeTab === 'export' && (
            <ExportScreen
              chats={chats}
              onTriggerExport={onTriggerExport}
            />
          )}
        </div>
      </div>
    </div>
  );
}
