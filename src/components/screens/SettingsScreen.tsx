import { useEffect, useState } from 'react';
import { useForm } from '@tanstack/react-form';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Archive,
  Download,
  HardDrive,
  LayoutGrid,
  Palette,
  Sliders,
} from 'lucide-react';
import { getRetention, saveRetention } from '../../api/client';
import { getLibraryStats } from '../../api/library';
import type {
  Chat,
  ChatLayoutMode,
  RailSide,
  SettingsTabId,
  ThemeMode,
  ThemePreset,
  ThemeRadius,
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
import { SettingsGroup, SettingsPageHeader, SettingsRow } from './SettingsLayout';

export function SettingsScreen({
  activeTab,
  onSelectTab,
  theme,
  onChangeTheme,
  themePreset,
  onChangeThemePreset,
  themeRadius,
  onChangeThemeRadius,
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
  themePreset: ThemePreset;
  onChangeThemePreset: (next: ThemePreset) => void;
  themeRadius: ThemeRadius;
  onChangeThemeRadius: (next: ThemeRadius) => void;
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
    <div className="flex min-h-full w-full flex-col bg-[var(--cv-canvas)] lg:flex-row">
      <nav
        aria-label="Settings sections"
        className="flex shrink-0 flex-row gap-1 overflow-x-auto px-6 pt-4 lg:w-60 lg:flex-col lg:overflow-visible lg:border-r lg:border-[var(--cv-accent)] lg:py-8 lg:pl-6 lg:pr-0"
      >
        <div className="hidden px-3 pb-2 pt-1 text-[10px] font-semibold uppercase tracking-[0.18em] text-[var(--cv-ink-subtle)] lg:block">
          Settings
        </div>
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <Button
              key={tab.id}
              type="button"
              variant="ghost"
              size="sm"
              data-testid={`settings-tab-${tab.id}`}
              onClick={() => onSelectTab(tab.id)}
              className={`relative h-auto justify-between gap-3 rounded-xl px-3 py-2.5 ${
                active
                  ? 'z-10 border-[var(--cv-accent)] bg-[color-mix(in_srgb,var(--cv-canvas)_88%,black)] text-[var(--cv-ink)] hover:bg-[color-mix(in_srgb,var(--cv-canvas)_88%,black)]! hover:text-[var(--cv-ink)] dark:bg-[color-mix(in_srgb,var(--cv-canvas)_70%,black)] dark:hover:bg-[color-mix(in_srgb,var(--cv-canvas)_70%,black)]! lg:-mr-px lg:rounded-l-xl lg:rounded-r-none lg:border-r-0'
                  : 'border-transparent bg-transparent text-[var(--cv-ink-muted)] hover:bg-[color-mix(in_srgb,var(--cv-accent)_8%,transparent)]! hover:text-[var(--cv-ink)] dark:hover:bg-[color-mix(in_srgb,var(--cv-accent)_8%,transparent)]!'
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
            </Button>
          );
        })}
      </nav>

      <div className="min-w-0 flex-1 bg-[color-mix(in_srgb,var(--cv-canvas)_88%,black)] px-6 pb-8 pt-4 dark:bg-[color-mix(in_srgb,var(--cv-canvas)_70%,black)] lg:pb-8 lg:pl-10 lg:pr-8 lg:pt-8">
        <div className="mx-auto w-full max-w-3xl space-y-8">
          {activeTab === 'general' && (
            <div className="space-y-8">
              <SettingsPageHeader
                title="General"
                description="Appearance, layout, and backup preferences for the workspace."
              />

              <SettingsGroup title="Theme" icon={Palette}>
                <SettingsRow
                  title="Theme"
                  description="Pick a color palette for the app"
                >
                  <SegmentedControl<ThemePreset>
                    ariaLabel="Theme preset"
                    testId="settings-theme-preset-toggle"
                    value={themePreset}
                    onChange={onChangeThemePreset}
                    options={[
                      { value: 'luma', label: 'Luma' },
                      { value: 'github', label: 'GitHub VS Code' },
                      { value: 'chatgpt', label: 'ChatGPT' },
                      { value: 'claude', label: 'Claude' },
                      { value: 'classic', label: 'Archive Chat' },
                    ]}
                  />
                </SettingsRow>

                <SettingsRow
                  title="Corner radius"
                  description="Control how rounded buttons, cards, and dialogs are"
                >
                  <SegmentedControl<ThemeRadius>
                    ariaLabel="Corner radius"
                    testId="settings-theme-radius-toggle"
                    value={themeRadius}
                    onChange={onChangeThemeRadius}
                    options={[
                      { value: 'sharp', label: 'Sharp' },
                      { value: 'small', label: 'Small' },
                      { value: 'medium', label: 'Medium' },
                      { value: 'large', label: 'Large' },
                    ]}
                  />
                </SettingsRow>

                <SettingsRow
                  title="Appearance"
                  description="Switch between dark and light appearance"
                >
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
                </SettingsRow>
              </SettingsGroup>

              <SettingsGroup title="Layout" icon={LayoutGrid}>
                <SettingsRow
                  title="Chat alignment"
                  description="Stack all turns on the same side or place user messages on the right"
                >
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
                </SettingsRow>

                <SettingsRow
                  title="Sidebar dock position"
                  description="Place the collapsible file-browser rail on the left or right edge"
                >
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
                </SettingsRow>
              </SettingsGroup>

              <SettingsGroup title="Backup" icon={Archive}>
                <SettingsRow
                  title="Backup pack retention"
                  description="Server-side retention for raw backup packs created by Move/Evict"
                >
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
                </SettingsRow>
              </SettingsGroup>

              {retentionError && <Notice>{retentionError}</Notice>}
              {retentionMessage && <Notice kind="success">{retentionMessage}</Notice>}
            </div>
          )}

          {activeTab === 'storage' && <StorageScreen />}

          {activeTab === 'export' && (
            <ExportScreen chats={chats} onTriggerExport={onTriggerExport} />
          )}
        </div>
      </div>
    </div>
  );
}
