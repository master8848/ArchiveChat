import { useEffect, useMemo, useRef, useState } from 'react';
import { useForm } from '@tanstack/react-form';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Archive,
  Download,
  HardDrive,
  LayoutGrid,
  Paintbrush,
  Palette,
  Search,
  Sliders,
  X,
} from 'lucide-react';
import { getRetention, saveRetention } from '../../api/client';
import { getLibraryStats } from '../../api/library';
import type {
  Chat,
  ChatLayoutMode,
  AccentColor,
  RailSide,
  SettingsTabId,
  ThemeMode,
  ThemePreset,
  ThemeRadius,
} from '../../types/vault';
import { formatBytes } from '../../utils/format';
import { SegmentedControl } from '../ui/Primitives';
import { AccentPicker } from '../ui/accent-picker';
import { Button } from '../ui/button';
import { Field, FieldError } from '../ui/field';
import { Input } from '../ui/input';
import { validateRetentionDays } from '../../../shared/validation';
import { errorMessage, Notice } from '../library/shared';
import { ExportScreen } from './ExportScreen';
import { StorageScreen } from './StorageScreen';
import {
  SettingsGroup,
  SettingsPageHeader,
  SettingsRow,
  settingGroupId,
  settingRowId,
} from './SettingsLayout';
import {
  ACCENT_COLOR_OPTIONS,
  THEME_PRESET_OPTIONS,
} from '../../../shared/appearance';

interface SettingsSearchEntry {
  tab: SettingsTabId;
  section: string;
  title: string;
  description?: string;
  targetId: string;
  keywords?: string;
}

const SETTINGS_SEARCH_ENTRIES: readonly SettingsSearchEntry[] = [
  {
    tab: 'general',
    section: 'Theme',
    title: 'Surface theme',
    description: 'Neutral backgrounds, surfaces, and text.',
    targetId: settingRowId('Surface theme'),
    keywords: `theme preset palette surface ${THEME_PRESET_OPTIONS.map((option) => option.label).join(' ')}`,
  },
  {
    tab: 'general',
    section: 'Theme',
    title: 'Appearance',
    description: 'Switch between dark and light appearance.',
    targetId: settingRowId('Appearance'),
    keywords: 'theme mode dark light appearance',
  },
  {
    tab: 'general',
    section: 'Theme',
    title: 'Corner radius',
    description: 'Control how rounded buttons, cards, and dialogs are.',
    targetId: settingRowId('Corner radius'),
    keywords: 'rounded corners radius buttons cards dialogs shape',
  },
  {
    tab: 'general',
    section: 'Accent',
    title: 'Accent color',
    description: 'A poppy, low-glare highlight for selections and focus rings.',
    targetId: settingRowId('Accent color'),
    keywords: `accent highlight color ${ACCENT_COLOR_OPTIONS.map((option) => option.label).join(' ')}`,
  },
  {
    tab: 'general',
    section: 'Layout',
    title: 'Chat alignment',
    description: 'Stack all turns on the same side or place user messages on the right.',
    targetId: settingRowId('Chat alignment'),
    keywords: 'layout chat messages user right same side alignment',
  },
  {
    tab: 'general',
    section: 'Layout',
    title: 'Sidebar dock position',
    description: 'Place the collapsible file-browser rail on the left or right edge.',
    targetId: settingRowId('Sidebar dock position'),
    keywords: 'layout sidebar dock rail left right position file browser',
  },
  {
    tab: 'general',
    section: 'Backup',
    title: 'Backup pack retention',
    description: 'Server-side retention for raw backup packs created by Move/Evict.',
    targetId: settingRowId('Backup pack retention'),
    keywords: 'backup retention days packs cleanup evict move',
  },
  {
    tab: 'storage',
    section: 'Library database',
    title: 'Library database',
    description: 'SQLite storage for conversations, packs, sessions, and assets.',
    targetId: settingGroupId('Library database'),
    keywords: 'storage sqlite database size library stats disk usage',
  },
  {
    tab: 'storage',
    section: 'Prune library parts',
    title: 'Prune thinking blocks',
    description: 'Delete reasoning/thinking content across every Library chat.',
    targetId: settingRowId('Prune thinking blocks'),
    keywords: 'storage prune delete cleanup thinking reasoning blocks',
  },
  {
    tab: 'storage',
    section: 'Prune library parts',
    title: 'Prune tool output',
    description: 'Delete tool calls and their outputs across every Library chat.',
    targetId: settingRowId('Prune tool output'),
    keywords: 'storage prune delete cleanup tool output calls',
  },
  {
    tab: 'export',
    section: 'Scope',
    title: 'Export scope',
    description: 'Choose between the entire Library or one conversation.',
    targetId: settingRowId('Export scope'),
    keywords: 'export library entire single chat archive scope',
  },
  {
    tab: 'export',
    section: 'Scope',
    title: 'Export chat',
    description: 'Select the conversation to export.',
    targetId: settingRowId('Chat'),
    keywords: 'export chat conversation single',
  },
  {
    tab: 'export',
    section: 'Scope',
    title: 'Export format',
    description: 'Choose the output document type.',
    targetId: settingRowId('Format'),
    keywords: 'export format html markdown md document',
  },
];

export function SettingsScreen({
  activeTab,
  onSelectTab,
  theme,
  onChangeTheme,
  themePreset,
  onChangeThemePreset,
  accent,
  onChangeAccent,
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
  accent: AccentColor;
  onChangeAccent: (next: AccentColor) => void;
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
  const [searchQuery, setSearchQuery] = useState('');
  const [pendingTarget, setPendingTarget] = useState<string | null>(null);
  const contentRef = useRef<HTMLDivElement>(null);

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const searchResults = useMemo(() => {
    const searchTerms = normalizedQuery.split(/\s+/).filter(Boolean);
    if (searchTerms.length === 0) return [];
    return SETTINGS_SEARCH_ENTRIES.filter((entry) => {
      const haystack = [
        entry.title,
        entry.description ?? '',
        entry.section,
        entry.keywords ?? '',
      ]
        .join(' ')
        .toLowerCase();
      return searchTerms.every((term) => haystack.includes(term));
    });
  }, [normalizedQuery]);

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

  useEffect(() => {
    if (!pendingTarget) return;
    const target = document.getElementById(pendingTarget);
    if (target) {
      target.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
      if (typeof target.animate === 'function') {
        target.animate(
          [
            { boxShadow: '0 0 0 2px color-mix(in srgb, var(--cv-accent) 75%, transparent)' },
            { boxShadow: '0 0 0 2px transparent' },
          ],
          { duration: 1400, easing: 'ease-out' },
        );
      }
    } else {
      contentRef.current?.scrollTo?.({ top: 0, behavior: 'smooth' });
    }
    setPendingTarget(null);
  }, [pendingTarget, activeTab]);

  const jumpToEntry = (entry: SettingsSearchEntry) => {
    onSelectTab(entry.tab);
    setPendingTarget(entry.targetId);
    setSearchQuery('');
  };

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

  const tabLabel = (tabId: SettingsTabId) =>
    tabs.find((tab) => tab.id === tabId)?.label ?? tabId;

  return (
    <div className="flex h-full min-h-0 w-full flex-col overflow-hidden bg-[var(--cv-canvas)] lg:flex-row">
      <nav
        aria-label="Settings sections"
        className="flex shrink-0 flex-col gap-1 px-6 pt-4 lg:w-60 lg:border-r lg:border-[var(--cv-accent)] lg:py-8 lg:pl-6 lg:pr-0"
      >
        <div className="hidden px-3 pb-2 pt-1 text-[10px] font-semibold uppercase tracking-[0.18em] text-[var(--cv-ink-subtle)] lg:block">
          Settings
        </div>
        <div className="relative mr-3 mb-2">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--cv-ink-subtle)]"
          />
          <input
            type="text"
            value={searchQuery}
            onChange={(event) => setSearchQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                setSearchQuery('');
              } else if (event.key === 'Enter' && searchResults[0]) {
                event.preventDefault();
                jumpToEntry(searchResults[0]);
              }
            }}
            placeholder="Search settings"
            aria-label="Search settings"
            data-testid="settings-search-input"
            className="h-8 w-full rounded-lg border border-[var(--cv-border)] bg-[var(--cv-surface)] pl-8 pr-8 text-xs text-[var(--cv-ink)] outline-none transition-colors placeholder:text-[var(--cv-ink-subtle)] focus:border-[var(--cv-accent)] focus-visible:ring-2 focus-visible:ring-[color-mix(in_srgb,var(--cv-accent)_25%,transparent)]"
          />
          {searchQuery && (
            <button
              type="button"
              aria-label="Clear settings search"
              onClick={() => setSearchQuery('')}
              className="absolute right-1.5 top-1/2 flex h-5 w-5 -translate-y-1/2 cursor-pointer items-center justify-center rounded-md text-[var(--cv-ink-subtle)] transition-colors hover:bg-[var(--cv-surface-tonal)] hover:text-[var(--cv-ink)]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
        {normalizedQuery ? (
          <div
            className="flex flex-col gap-0.5"
            aria-label="Settings search results"
            data-testid="settings-search-results"
          >
            {searchResults.map((entry) => (
              <button
                key={`${entry.tab}-${entry.targetId}-${entry.title}`}
                type="button"
                onClick={() => jumpToEntry(entry)}
                data-testid={`settings-search-result-${entry.targetId}`}
                className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-xs text-[var(--cv-ink-muted)] transition-colors hover:bg-[color-mix(in_srgb,var(--cv-accent)_8%,transparent)] hover:text-[var(--cv-ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cv-accent)]"
              >
                <span className="truncate">{entry.title}</span>
                <span className="shrink-0 text-[10px] uppercase tracking-[0.12em] text-[var(--cv-ink-subtle)]">
                  {tabLabel(entry.tab)}
                </span>
              </button>
            ))}
            {searchResults.length === 0 && (
              <p className="px-3 py-2 text-xs text-[var(--cv-ink-subtle)]">
                No matching settings
              </p>
            )}
          </div>
        ) : (
          <div className="flex flex-row gap-1 overflow-x-auto lg:flex-col lg:overflow-visible">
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
          </div>
        )}
      </nav>

      <div
        ref={contentRef}
        data-testid="settings-content-scroll"
        className="cv-scroll min-h-0 min-w-0 flex-1 overflow-y-auto bg-[color-mix(in_srgb,var(--cv-canvas)_88%,black)] px-6 pb-8 pt-4 dark:bg-[color-mix(in_srgb,var(--cv-canvas)_70%,black)] lg:pb-8 lg:pl-10 lg:pr-8 lg:pt-8"
      >
        <div className="mx-auto w-full max-w-3xl space-y-8">
          {activeTab === 'general' && (
            <div className="space-y-8">
              <SettingsPageHeader
                title="General"
                description="Appearance, layout, and backup preferences for the workspace."
              />

              <SettingsGroup title="Theme" icon={Palette}>
                <SettingsRow
                  title="Surface theme"
                  description="Neutral backgrounds, surfaces, and text. Accent color is chosen independently."
                >
                  <SegmentedControl<ThemePreset>
                    ariaLabel="Theme preset"
                    testId="settings-theme-preset-toggle"
                    value={themePreset}
                    onChange={onChangeThemePreset}
                    options={THEME_PRESET_OPTIONS.map((option) => ({
                      value: option.id,
                      label: option.label,
                    }))}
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
              </SettingsGroup>

              <SettingsGroup title="Accent" icon={Paintbrush}>
                <SettingsRow
                  title="Accent color"
                  description="A poppy, low-glare highlight for selections, focus rings, and primary actions."
                >
                  <AccentPicker
                    value={accent}
                    onChange={onChangeAccent}
                    testId="settings-accent-picker"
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
