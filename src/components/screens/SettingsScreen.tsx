import { useEffect, useState } from 'react';
import { useForm } from '@tanstack/react-form';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, HardDrive, Sliders } from 'lucide-react';
import { getRetention, saveRetention } from '../../api/client';
import { getLibraryStats } from '../../api/library';
import type {
  Chat,
  ChatLayoutMode,
  RailSide,
  SettingsTabId,
  ThemeMode,
} from '../../types/vault';
import { formatBytes } from '../../utils/format';
import { SegmentedControl } from '../ui/Primitives';
import { Button } from '../ui/button';
import { Field, FieldError } from '../ui/field';
import { Input } from '../ui/input';
import { validateRetentionDays } from '../../../shared/validation';
import { errorMessage, Notice } from '../library/shared';
import { ExportScreen } from './ExportScreen';
import { StorageScreen } from './StorageScreen';

export function SettingsScreen({
  activeTab,
  onSelectTab,
  theme,
  onChangeTheme,
  railSide,
  onChangeRailSide,
  chatLayout,
  onChangeChatLayout,
  chats,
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
  chats: Chat[];
  onTriggerExport: (summary: string) => void;
}) {
  const queryClient = useQueryClient();
  const retentionQuery = useQuery({ queryKey: ['retention'], queryFn: getRetention });
  const libraryStatsQuery = useQuery({
    queryKey: ['library-stats'],
    queryFn: getLibraryStats,
  });
  const [retentionMessage, setRetentionMessage] = useState<string | null>(null);
  const [retentionError, setRetentionError] = useState<string | null>(null);

  const saveRetentionMutation = useMutation({
    mutationFn: (days: number) => saveRetention(days),
    onMutate: () => {
      setRetentionError(null);
      setRetentionMessage(null);
    },
    onSuccess: async (_data, days) => {
      setRetentionMessage(`Backup retention set to ${Math.floor(days)} day(s).`);
      await queryClient.invalidateQueries({ queryKey: ['retention'] });
    },
    onError: (err) => setRetentionError(errorMessage(err)),
  });

  const retentionForm = useForm({
    defaultValues: { backupDays: '7' },
    onSubmit: ({ value }) => {
      const parsed = validateRetentionDays(value.backupDays);
      if (!parsed.ok) return;
      saveRetentionMutation.mutate(parsed.value);
    },
  });

  useEffect(() => {
    if (retentionQuery.data?.settings?.days) {
      retentionForm.setFieldValue('backupDays', String(retentionQuery.data.settings.days));
    }
  }, [retentionQuery.data?.settings?.days, retentionForm]);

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
      meta: formatBytes(libraryStatsQuery.data?.dbSizeBytes ?? 0),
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
                  Customize theme, sidebar side, and chat alignment.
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
                      Backup pack retention
                    </div>
                    <div className="text-xs text-[var(--cv-ink-subtle)]">
                      Server-side retention for raw backup packs created by Move/Evict
                    </div>
                  </div>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      retentionForm.handleSubmit();
                    }}
                    className="flex items-start gap-2"
                  >
                    <retentionForm.Field
                      name="backupDays"
                      validators={{
                        onChange: ({ value }) => {
                          const parsed = validateRetentionDays(value);
                          return parsed.ok ? undefined : parsed.error;
                        },
                      }}
                    >
                      {(field) => (
                        <Field
                          data-invalid={field.state.meta.errors.length > 0}
                          className="w-24 gap-1"
                        >
                          <Input
                            id="settings-backup-retention-input"
                            type="number"
                            min={1}
                            value={field.state.value}
                            onChange={(e) => field.handleChange(e.target.value)}
                            onBlur={field.handleBlur}
                            aria-label="Backup pack retention days"
                            aria-invalid={field.state.meta.errors.length > 0}
                            data-testid="settings-backup-retention-input"
                            className="w-20"
                          />
                          <FieldError
                            errors={field.state.meta.errors.map((error) => ({
                              message:
                                typeof error === 'string'
                                  ? error
                                  : error
                                    ? String(error)
                                    : undefined,
                            }))}
                          />
                        </Field>
                      )}
                    </retentionForm.Field>
                    <retentionForm.Subscribe
                      selector={(state) => state.values.backupDays}
                    >
                      {(backupDays) => {
                        const parsed = validateRetentionDays(backupDays);
                        return (
                          <Button
                            type="submit"
                            size="sm"
                            disabled={!parsed.ok || saveRetentionMutation.isPending}
                            data-testid="settings-backup-retention-save"
                          >
                            {saveRetentionMutation.isPending ? 'Saving…' : 'Save'}
                          </Button>
                        );
                      }}
                    </retentionForm.Subscribe>
                  </form>
                </div>
              </div>

              {retentionError && <Notice>{retentionError}</Notice>}
              {retentionMessage && <Notice kind="success">{retentionMessage}</Notice>}
            </div>
          )}

          {activeTab === 'storage' && (
            <StorageScreen />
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
