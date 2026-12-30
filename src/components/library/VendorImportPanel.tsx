import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useDropzone } from 'react-dropzone';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronsUpDown,
  FolderOpen,
  History,
  Upload,
} from 'lucide-react';
import { getConfig, revealSourceFolder } from '../../api/client';
import { previewVendorImport, startVendorImport } from '../../api/library';
import { sourceDisplayLabel } from '../../utils/format';
import { SourceIcon } from '@/components/ui/source-icon';
import type {
  ImportMode,
  ImportSelection,
  ImportSelectionBody,
  ImportTimeBasis,
} from '../../types/library';
import type { CleanupRules, SourceRegistration } from '../../types';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { DateTimePicker } from '@/components/ui/date-time-picker';
import { useAppController } from '../../state/app-controller';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import { Switch } from '@/components/ui/switch';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { TooltipHint } from '@/components/ui/tooltip';
import {
  errorMessage,
  JsonBlock,
  Notice,
  SectionCard,
} from './shared';
import { ArchiveImportPanel } from './ArchiveImportPanel';

type PreflightEntry = {
  rootId: string;
  title?: string | null;
  createdAt?: number | null;
  updatedAt?: number | null;
  eligible?: boolean;
  reason?: string;
};

type SkipOption = 'thinking' | 'tools' | 'subagents';

const SKIP_OPTIONS: Array<{ value: SkipOption; label: string; description: string }> = [
  { value: 'thinking', label: 'Thinking', description: 'Drop reasoning blocks' },
  { value: 'tools', label: 'Tools', description: 'Drop tool calls and outputs' },
  { value: 'subagents', label: 'Subagents', description: 'Skip subagent transcripts' },
];

function sourceVendor(source: SourceRegistration): string {
  return String(source.vendor || source.kind || '').toLowerCase();
}

function sourceLabel(source: SourceRegistration): string {
  return sourceDisplayLabel(source.vendor || source.kind || source.id, source.label);
}

const ARCHIVE_ACCEPT = {
  'application/vnd.mbsksacc': ['.mbsksacc'],
  'application/zip': ['.zip'],
  'application/x-tar': ['.tar'],
  'application/x-xz': ['.xz'],
  'application/json': ['.json'],
};
const ARCHIVE_ACCEPT_ATTR = '.mbsksacc,.zip,.tar,.xz,.json';

function entryTimestamp(entry: PreflightEntry, basis: ImportTimeBasis): number | null {
  const value = basis === 'created' ? entry.createdAt : entry.updatedAt;
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function isBaseEligible(entry: PreflightEntry): boolean {
  return (
    entry.eligible === true ||
    entry.reason === 'too_old' ||
    entry.reason === 'too_recent'
  );
}

function dateMatches(
  entry: PreflightEntry,
  basis: ImportTimeBasis,
  afterMs: number | null,
  beforeMs: number | null,
): boolean {
  if (afterMs === null && beforeMs === null) return true;
  const timestamp = entryTimestamp(entry, basis);
  if (timestamp === null) return false;
  if (afterMs !== null && timestamp < afterMs) return false;
  if (beforeMs !== null && timestamp > beforeMs) return false;
  return true;
}

function isEntrySelectable(
  entry: PreflightEntry,
  basis: ImportTimeBasis,
  afterMs: number | null,
  beforeMs: number | null,
): boolean {
  return isBaseEligible(entry) && dateMatches(entry, basis, afterMs, beforeMs);
}

function eligibleIdsFor(
  entries: PreflightEntry[],
  basis: ImportTimeBasis,
  afterMs: number | null,
  beforeMs: number | null,
): string[] {
  return entries
    .filter((entry) => isEntrySelectable(entry, basis, afterMs, beforeMs))
    .map((entry) => entry.rootId);
}

export function VendorImportPanel({
  onImported,
  onOpenHistory,
}: {
  onImported?: (input: {
    source: SourceRegistration;
    mode: string;
    preview: any;
    result: any;
  }) => void;
  onOpenHistory?: () => void;
}) {
  const queryClient = useQueryClient();
  const { confirm } = useAppController();
  const configQuery = useQuery({ queryKey: ['config'], queryFn: getConfig });

  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [afterValue, setAfterValue] = useState<number | null>(null);
  const [beforeValue, setBeforeValue] = useState<number | null>(null);
  const [timeBasis, setTimeBasis] = useState<ImportTimeBasis>('updated');
  const [clearSource, setClearSource] = useState(false);
  const [skipOptions, setSkipOptions] = useState<SkipOption[]>([]);
  const [skipOpen, setSkipOpen] = useState(false);
  const [asyncMode, setAsyncMode] = useState(true);
  const [preview, setPreview] = useState<any | null>(null);
  const [result, setResult] = useState<any | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [checkedIds, setCheckedIds] = useState<string[]>([]);

  const vendorSources = (configQuery.data?.sources ?? []).filter((source) => {
    const vendor = sourceVendor(source);
    if (vendor === 'library' || source.kind === 'library') return false;
    return true;
  });
  const orderedSources = [...vendorSources].sort(
    (a, b) => Number(b.available !== false) - Number(a.available !== false),
  );

  const selectedSource = vendorSources.find((source) => source.id === selectedId) ?? null;
  const evictCapable = selectedSource?.capabilities?.evict === true;
  const evictAlpha = evictCapable && selectedSource?.capabilities?.evictAlpha === true;
  const mode: ImportMode = clearSource && evictCapable ? 'clear' : 'copy';
  const includeSubagents = !skipOptions.includes('subagents');
  const selectedSkipLabels = SKIP_OPTIONS.filter((option) =>
    skipOptions.includes(option.value),
  ).map((option) => option.label);
  const basisLabel = timeBasis === 'created' ? 'Created' : 'Modified';
  const rangeLabel = (() => {
    if (afterValue === null && beforeValue === null) return 'Any time';
    const formatDate = (value: number | null) =>
      value !== null ? new Date(value).toLocaleDateString() : null;
    const afterLabel = formatDate(afterValue);
    const beforeLabel = formatDate(beforeValue);
    if (afterLabel && beforeLabel) return `${afterLabel} – ${beforeLabel}`;
    if (afterLabel) return `After ${afterLabel}`;
    return `Before ${beforeLabel}`;
  })();

  const afterMs = afterValue;
  const beforeMs = beforeValue;
  const allEntries: PreflightEntry[] = Array.isArray(preview?.preflight?.entries)
    ? preview.preflight.entries
    : [];
  const hasDateRange = afterMs !== null || beforeMs !== null;
  const displayEntries = hasDateRange
    ? allEntries.filter((entry) => dateMatches(entry, timeBasis, afterMs, beforeMs))
    : allEntries;
  const eligibleCount = displayEntries.filter((entry) =>
    isEntrySelectable(entry, timeBasis, afterMs, beforeMs),
  ).length;

  const applyRange = (next: {
    afterValue?: number | null;
    beforeValue?: number | null;
    timeBasis?: ImportTimeBasis;
  }) => {
    const nextAfter = next.afterValue !== undefined ? next.afterValue : afterValue;
    const nextBefore = next.beforeValue !== undefined ? next.beforeValue : beforeValue;
    const nextBasis = next.timeBasis !== undefined ? next.timeBasis : timeBasis;
    if (next.afterValue !== undefined) setAfterValue(next.afterValue);
    if (next.beforeValue !== undefined) setBeforeValue(next.beforeValue);
    if (next.timeBasis !== undefined) setTimeBasis(next.timeBasis);
    setResult(null);
    setError(null);
    if (preview) {
      setCheckedIds(eligibleIdsFor(allEntries, nextBasis, nextAfter, nextBefore));
    }
  };

  const buildBody = (forPreview: boolean): ImportSelectionBody => {
    const useIds = !forPreview && preview !== null && checkedIds.length > 0;
    const selection: ImportSelection = {
      mode: useIds ? 'chats' : 'all',
      timeBasis,
      ...(afterMs !== null ? { after: afterMs } : {}),
      ...(beforeMs !== null ? { beforeAt: beforeMs } : {}),
      ...(useIds ? { sessionIds: checkedIds } : {}),
    };
    const body: ImportSelectionBody = {};
    if (selectedId) body.sourceId = selectedId;
    body.mode = mode;
    body.includeSubagents = includeSubagents;
    const rules: CleanupRules = {};
    if (skipOptions.includes('thinking')) rules.reasoning = 'drop';
    if (skipOptions.includes('tools')) rules.toolCalls = 'drop';
    if (Object.keys(rules).length > 0) body.rules = rules;
    body.timeBasis = timeBasis;
    if (afterMs !== null) body.after = afterMs;
    if (beforeMs !== null) body.before = beforeMs;
    if (useIds) body.sessionIds = checkedIds;
    body.selection = selection;
    return body;
  };

  const previewMutation = useMutation({
    mutationFn: () => previewVendorImport({ ...buildBody(true), dryRun: true, async: false }),
    onMutate: () => {
      setError(null);
      setPreview(null);
      setResult(null);
      setCheckedIds([]);
    },
    onSuccess: (payload) => {
      setPreview(payload);
      const entries: PreflightEntry[] = Array.isArray(payload?.preflight?.entries)
        ? payload.preflight.entries
        : [];
      setCheckedIds(
        eligibleIdsFor(entries, timeBasis, afterMs, beforeMs),
      );
    },
    onError: (err) => setError(errorMessage(err)),
  });

  const runMutation = useMutation({
    mutationFn: (body: ImportSelectionBody) => startVendorImport(body),
    onMutate: () => {
      setError(null);
      setResult(null);
    },
    onSuccess: async (payload) => {
      setResult(payload);
      if (selectedSource) {
        onImported?.({ source: selectedSource, mode, preview, result: payload });
      }
      await Promise.all(
        ['imports', 'jobs', 'archives', 'projects', 'sessions', 'chats', 'config'].map((key) =>
          queryClient.invalidateQueries({ queryKey: [key] }),
        ),
      );
    },
    onError: (err) => setError(errorMessage(err)),
  });

  const pickSource = (source: SourceRegistration) => {
    setSelectedId(source.id);
    setAfterValue(null);
    setBeforeValue(null);
    setTimeBasis('updated');
    setClearSource(false);
    setSkipOptions([]);
    setSkipOpen(false);
    setPreview(null);
    setResult(null);
    setError(null);
    setCheckedIds([]);
  };

  const resetSelection = () => {
    setSelectedId(null);
    setAfterValue(null);
    setBeforeValue(null);
    setTimeBasis('updated');
    setClearSource(false);
    setSkipOptions([]);
    setSkipOpen(false);
    setPreview(null);
    setResult(null);
    setError(null);
    setCheckedIds([]);
  };

  const openSourceFolder = async () => {
    if (!selectedSource?.path) return;
    setError(null);
    try {
      await revealSourceFolder(selectedSource.id);
    } catch (err) {
      setError(errorMessage(err));
    }
  };
  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    accept: ARCHIVE_ACCEPT,
    multiple: false,
    onDrop: (acceptedFiles) => setPendingFile(acceptedFiles[0] ?? null),
  });

  if (pendingFile) {
    return (
      <div className="space-y-3">
        <Button
          variant="ghost"
          size="xs"
          onClick={() => setPendingFile(null)}
          className="px-0 text-[var(--cv-ink-muted)] hover:text-[var(--cv-ink)]"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>Back to sources</span>
        </Button>
        <ArchiveImportPanel
          initialFile={pendingFile}
          onClearInitial={() => setPendingFile(null)}
        />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-3">
        <h2 className="font-display text-xl font-semibold text-[var(--cv-ink)]">
          Import chats
        </h2>
        {onOpenHistory && (
          <TooltipHint content="Import history">
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="Import history"
            data-testid="import-history-button"
            onClick={onOpenHistory}
          >
            <History className="h-4 w-4" />
          </Button>
          </TooltipHint>
        )}
      </div>

      {configQuery.isLoading && <Notice kind="info">Loading sources…</Notice>}
      {configQuery.error && <Notice>{errorMessage(configQuery.error)}</Notice>}
      {error && <Notice>{error}</Notice>}

      {configQuery.data && vendorSources.length === 0 && (
        <Notice kind="info">
          No local AI agent sources are registered. Import an archive file below.
        </Notice>
      )}

      {orderedSources.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-2">
          {orderedSources.map((source) => {
            const vendor = sourceVendor(source);
            const available = source.available !== false;
            const selected = selectedId === source.id;
            return (
              <TooltipHint
                key={source.id}
                content={[source.path, !available ? source.error : null].filter(Boolean).join('\n')}
              >
              <button
                key={source.id}
                type="button"
                disabled={!available}
                data-testid={`import-desktop-${vendor || source.id}`}
                onClick={() => pickSource(source)}
                className={`flex w-full items-center gap-3 rounded-xl border px-4 py-3.5 text-left transition-colors ${
                  selected
                    ? 'border-[var(--cv-accent)] bg-[var(--cv-accent-container)]/45 shadow-[inset_0_0_0_1px_var(--cv-accent)]'
                    : available
                      ? 'cursor-pointer border-[var(--cv-border)] bg-[var(--cv-surface)] hover:border-[var(--cv-border-strong)] hover:bg-[var(--cv-surface-tonal)]'
                      : 'cursor-not-allowed border-[var(--cv-border)] bg-[var(--cv-surface)] opacity-55'
                }`}
              >
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[var(--cv-surface-tonal)] text-[var(--cv-ink)]">
                  <SourceIcon source={vendor} className="h-5 w-5 shrink-0" />
                </span>
                <span className="min-w-0 flex-1 truncate text-sm font-medium text-[var(--cv-ink)]">
                  {sourceLabel(source)}
                </span>
                {selected ? (
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--cv-accent)] text-[var(--cv-on-accent)]">
                    <Check className="h-3.5 w-3.5" />
                  </span>
                ) : !available ? (
                  <span className="shrink-0 text-xs text-[var(--cv-ink-muted)]">
                    Not detected
                  </span>
                ) : null}
              </button>
              </TooltipHint>
            );
          })}
        </div>
      )}

      <SectionCard
        title="Import archive"
        description="Drop a .mbsksacc archive here, or click to browse."
      >
        <div
          {...getRootProps()}
          data-testid="import-dropzone"
          className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed border-[var(--cv-border-strong)] bg-[var(--cv-surface)] px-8 py-8 text-center transition-colors hover:border-[var(--cv-accent)] hover:bg-[var(--cv-accent-container)]/15 ${
            isDragActive ? 'border-[var(--cv-accent)] bg-[var(--cv-accent-container)]/15' : ''
          }`}
        >
          <input {...getInputProps({ accept: ARCHIVE_ACCEPT_ATTR, className: 'hidden' })} />
          <div className="mb-2.5 flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--cv-surface-tonal)] text-[var(--cv-ink-muted)]">
            <Upload className="h-5 w-5" />
          </div>
          <div className="text-sm font-medium text-[var(--cv-ink)]">
            Drop .mbsksacc archive here, or click to browse
          </div>
        </div>
      </SectionCard>

      <Dialog
        open={selectedSource !== null}
        onOpenChange={(open) => {
          if (!open) resetSelection();
        }}
      >
        <DialogContent className="max-h-[90vh] min-h-[280px] gap-0 overflow-y-auto p-5 sm:max-w-2xl">
          {selectedSource && (
            <div className="space-y-4">
              <DialogHeader className="flex-row items-start justify-between gap-3 space-y-0 pr-8">
                <div className="flex min-w-0 items-start gap-2.5">
                  <span className="mt-0.5 shrink-0">
                    <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-[var(--cv-surface-tonal)] text-[var(--cv-ink)]">
                      <SourceIcon
                        source={sourceVendor(selectedSource)}
                        className="h-5 w-5 shrink-0"
                      />
                    </span>
                  </span>
                  <div className="min-w-0 space-y-0.5">
                    <DialogTitle className="truncate font-display text-base font-semibold leading-tight text-[var(--cv-ink)]">
                      {sourceLabel(selectedSource)}
                    </DialogTitle>
                    <DialogDescription className="sr-only">
                      Import chats from {sourceLabel(selectedSource)}
                    </DialogDescription>
                    {selectedSource.path && (
                        <div className="truncate font-mono text-[10px] text-[var(--cv-ink-muted)]">
                        {selectedSource.path}
                      </div>
                    )}
                  </div>
                </div>
                {selectedSource.path && (
                  <TooltipHint content="Open folder">
                  <Button
                    variant="outline"
                    size="icon-sm"
                    aria-label="Open folder"
                    className="rounded-lg"
                    onClick={() => {
                      void openSourceFolder();
                    }}
                  >
                    <FolderOpen className="h-4 w-4" />
                  </Button>
                  </TooltipHint>
                )}
              </DialogHeader>

          <details className="group rounded-xl border border-[var(--cv-border)] bg-[var(--cv-surface-tonal)]/30">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-3.5 py-2.5 text-xs [&::-webkit-details-marker]:hidden">
              <span className="min-w-0 truncate font-semibold text-[var(--cv-ink)]">
                Date range
              </span>
              <span className="flex min-w-0 items-center gap-2 text-[11px] text-[var(--cv-ink-muted)]">
                <span className="truncate">
                  {basisLabel} · {rangeLabel}
                </span>
                <ChevronDown className="h-3.5 w-3.5 shrink-0 transition-transform group-open:rotate-180" />
              </span>
            </summary>
            <div className="space-y-3 border-t border-[var(--cv-border)] px-3.5 py-3">
              <div className="space-y-1.5 text-xs">
                <span className="block text-[11px] font-semibold uppercase tracking-wide text-[var(--cv-ink)] opacity-80">
                  Basis
                </span>
                <ToggleGroup
                  value={[timeBasis]}
                  onValueChange={(values) => {
                    const value = values[0];
                    if (value === 'updated' || value === 'created') {
                      applyRange({ timeBasis: value });
                    }
                  }}
                  variant="outline"
                  size="sm"
                  spacing={1}
                  className="flex w-full rounded-lg border border-[var(--cv-border)] bg-[var(--cv-surface-tonal)]/40 p-1 shadow-none"
                >
                  <TooltipHint content="Compare using last modified date">
                  <ToggleGroupItem
                    value="updated"
                    className={`h-7 flex-1 rounded-md border-0 px-2.5 text-xs shadow-none ${
                      timeBasis === 'updated'
                        ? 'bg-[var(--cv-accent)] text-[var(--cv-on-accent)] hover:bg-[var(--cv-accent)] hover:text-[var(--cv-on-accent)]'
                        : 'hover:bg-transparent'
                    }`}
                  >
                    Modified
                  </ToggleGroupItem>
                  </TooltipHint>
                  <TooltipHint content="Compare using created date">
                  <ToggleGroupItem
                    value="created"
                    className={`h-7 flex-1 rounded-md border-0 px-2.5 text-xs shadow-none ${
                      timeBasis === 'created'
                        ? 'bg-[var(--cv-accent)] text-[var(--cv-on-accent)] hover:bg-[var(--cv-accent)] hover:text-[var(--cv-on-accent)]'
                        : 'hover:bg-transparent'
                    }`}
                  >
                    Created
                  </ToggleGroupItem>
                  </TooltipHint>
                </ToggleGroup>
              </div>
              <div className="space-y-1.5 text-xs">
                <span className="block text-[11px] font-semibold uppercase tracking-wide text-[var(--cv-ink)] opacity-80">
                  After
                </span>
                <DateTimePicker
                  value={afterValue}
                  onChange={(value) => applyRange({ afterValue: value })}
                  placeholder="Pick after date"
                  defaultTime="00:00"
                  ariaLabel="After minimum date"
                />
              </div>
              <div className="space-y-1.5 text-xs">
                <span className="block text-[11px] font-semibold uppercase tracking-wide text-[var(--cv-ink)] opacity-80">
                  Before
                </span>
                <DateTimePicker
                  value={beforeValue}
                  onChange={(value) => applyRange({ beforeValue: value })}
                  placeholder="Pick before date"
                  defaultTime="23:59"
                  ariaLabel="Before maximum date"
                />
              </div>
            </div>
          </details>

          <div className="space-y-2">
            <Popover open={skipOpen} onOpenChange={setSkipOpen}>
              <TooltipHint content="Choose what to leave out when importing">
              <PopoverTrigger
                render={
                  <button
                    type="button"
                    aria-label="What to not import"
                    className="flex w-full items-center justify-start gap-3 rounded-xl border border-[var(--cv-border)] bg-[var(--cv-surface)] px-3.5 py-2.5 text-left text-xs font-medium text-[var(--cv-ink)] transition-colors hover:border-[var(--cv-border-strong)] hover:bg-[var(--cv-surface-tonal)]"
                  />
                }
              >
                <span
                  aria-hidden="true"
                  className={`inline-flex h-[1.15rem] w-8 shrink-0 items-center rounded-full border border-transparent transition-colors ${
                    skipOptions.length > 0
                      ? 'bg-[var(--cv-accent)]'
                      : 'bg-[var(--cv-border-strong)]'
                  }`}
                >
                  <span
                    className={`block size-4 rounded-full bg-white transition-transform ${
                      skipOptions.length > 0
                        ? 'translate-x-[calc(100%-2px)]'
                        : 'translate-x-0'
                    }`}
                  />
                </span>
                <span className="min-w-0 flex-1 truncate">
                  {selectedSkipLabels.length > 0
                    ? `Skip: ${selectedSkipLabels.join(', ')}`
                    : 'Nothing skipped'}
                </span>
                <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 opacity-60" />
              </PopoverTrigger>
              </TooltipHint>
              <PopoverContent align="start" className="w-60 p-0">
                <Command>
                  <CommandInput placeholder="Skip what?" className="h-9 text-xs" />
                  <CommandList>
                    <CommandEmpty>No options</CommandEmpty>
                    <CommandGroup>
                      {SKIP_OPTIONS.map((option) => {
                        const selected = skipOptions.includes(option.value);
                        return (
                          <CommandItem
                            key={option.value}
                            value={`${option.label} ${option.description}`}
                            onSelect={() =>
                              setSkipOptions((prev) =>
                                selected
                                  ? prev.filter((value) => value !== option.value)
                                  : [...prev, option.value],
                              )
                            }
                            className="gap-2 text-xs"
                          >
                            <Checkbox
                              checked={selected}
                              tabIndex={-1}
                              className="pointer-events-none h-3.5 w-3.5"
                            />
                            <span className="flex-1">{option.label}</span>
                            {selected && <Check className="h-3.5 w-3.5 opacity-70" />}
                          </CommandItem>
                        );
                      })}
                    </CommandGroup>
                  </CommandList>
                </Command>
              </PopoverContent>
            </Popover>
            <TooltipHint content="Run as a background job">
            <label
              className="flex w-full cursor-pointer items-center justify-start gap-3 rounded-xl border border-[var(--cv-border)] bg-[var(--cv-surface)] px-3.5 py-2.5 text-left transition-colors hover:border-[var(--cv-border-strong)] hover:bg-[var(--cv-surface-tonal)]"
            >
              <Switch checked={asyncMode} onCheckedChange={setAsyncMode} />
              <span className="text-xs font-medium text-[var(--cv-ink)]">Background job</span>
            </label>
            </TooltipHint>
            <TooltipHint
              content={
                !evictCapable
                  ? 'Copy only: this source does not support safe removal of chats.'
                  : evictAlpha
                    ? 'Experimental alpha removal: permanently deletes imported chats from the source after import. Irreversible, no backup.'
                    : 'Permanently removes imported chats from the source after import. Irreversible, no backup.'
              }
            >
            <label
              className={`flex w-full items-center justify-start gap-3 rounded-xl border border-[var(--cv-border)] bg-[var(--cv-surface)] px-3.5 py-2.5 text-left transition-colors ${
                evictCapable
                  ? 'cursor-pointer hover:border-[var(--cv-border-strong)] hover:bg-[var(--cv-surface-tonal)]'
                  : 'cursor-not-allowed opacity-75'
              }`}
            >
              <Switch
                checked={clearSource && evictCapable}
                disabled={!evictCapable}
                onCheckedChange={setClearSource}
              />
              <span className="flex min-w-0 items-center gap-1.5 text-xs font-medium text-[var(--cv-ink)]">
                {evictAlpha && <AlertTriangle className="h-3 w-3 shrink-0" />}
                <span>Remove from source</span>
              </span>
            </label>
            </TooltipHint>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-3 border-t border-[var(--cv-border)] pt-4">
            {(preview || hasDateRange) && (
              <span className="mr-auto flex items-center gap-2 text-[11px] text-[var(--cv-ink-muted)]">
                {preview
                  ? checkedIds.length > 0
                    ? `${checkedIds.length} selected`
                    : 'Select at least one chat'
                  : null}
                {hasDateRange && (
                  <button
                    type="button"
                    className="underline underline-offset-2 hover:text-[var(--cv-ink)]"
                    onClick={() => applyRange({ afterValue: null, beforeValue: null })}
                  >
                    Clear dates
                  </button>
                )}
              </span>
            )}
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={previewMutation.isPending}
                onClick={() => previewMutation.mutate()}
                data-testid="vendor-preview-btn"
              >
                {previewMutation.isPending
                  ? 'Loading chats…'
                  : preview
                    ? 'Refresh chats'
                    : 'Load chats'}
              </Button>
              <Button
                variant="default"
                size="sm"
                disabled={
                  runMutation.isPending || (preview !== null && checkedIds.length === 0)
                }
                onClick={async () => {
                  const body = buildBody(false);
                  if (preview !== null && checkedIds.length === 0) return;
                  if (mode === 'clear') {
                    const ok = await confirm({
                      title: 'Import + remove from source?',
                      description:
                        'This permanently removes the imported chats from the vendor source after import. It is irreversible and no backup is kept.',
                      detailNote: evictAlpha
                        ? 'ALPHA: Removal for this agent is experimental. It may delete related data and could confuse a running agent. Close the agent before continuing.'
                        : undefined,
                      confirmLabel: 'Import + remove',
                      destructive: true,
                    });
                    if (!ok) return;
                    body.confirmIrreversible = true;
                  } else if (!preview) {
                    const ok = await confirm({
                      title: 'Import chats?',
                      description:
                        'Import chats matching the current selection into the library? Load chats first to review or pick individual chats.',
                      confirmLabel: 'Import',
                    });
                    if (!ok) return;
                  }
                  body.async = asyncMode;
                  runMutation.mutate(body);
                }}
                data-testid="vendor-import-btn"
              >
                {runMutation.isPending
                  ? 'Importing…'
                  : mode === 'clear'
                    ? 'Import + remove from source'
                    : 'Import into library'}
              </Button>
            </div>
          </div>

          {runMutation.isPending && <Notice kind="info">Starting vendor import…</Notice>}

          {preview && (
            <div className="space-y-3 border-t border-[var(--cv-border)] pt-4">
              {allEntries.length ? (
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-medium text-[var(--cv-ink)]">
                      Chats ({checkedIds.length} selected · {eligibleCount} eligible)
                      {hasDateRange && displayEntries.length !== allEntries.length ? (
                        <span className="ml-1 font-normal text-[var(--cv-ink-muted)]">
                          · {displayEntries.length} match date range
                        </span>
                      ) : null}
                    </span>
                    <div className="flex items-center gap-2">
                      <Button
                        variant="outline"
                        size="xs"
                        onClick={() =>
                          setCheckedIds(
                            displayEntries
                              .filter((entry) =>
                                isEntrySelectable(entry, timeBasis, afterMs, beforeMs),
                              )
                              .map((entry) => entry.rootId),
                          )
                        }
                      >
                        Select all
                      </Button>
                      <Button variant="outline" size="xs" onClick={() => setCheckedIds([])}>
                        Clear
                      </Button>
                    </div>
                  </div>

                  {displayEntries.length ? (
                    <div className="max-h-72 divide-y divide-[var(--cv-border)] overflow-auto rounded-lg border border-[var(--cv-border)] bg-[var(--cv-surface-tonal)]/30">
                      {displayEntries.slice(0, 300).map((entry) => {
                        const checked = checkedIds.includes(entry.rootId);
                        const selectable = isEntrySelectable(
                          entry,
                          timeBasis,
                          afterMs,
                          beforeMs,
                        );
                        const title = entry.title || entry.rootId;
                        const basisTime = entryTimestamp(entry, timeBasis);
                        const dateLabel =
                          basisTime !== null
                            ? new Date(basisTime).toLocaleString()
                            : null;
                        const reason =
                          entry.reason && entry.reason !== 'too_old' && entry.reason !== 'too_recent'
                            ? entry.reason
                            : 'skipped';
                        return (
                          <label
                            key={entry.rootId}
                            className={`flex items-center justify-between gap-3 px-3 py-2 text-xs ${
                              selectable
                                ? 'cursor-pointer hover:bg-[var(--cv-surface-tonal)]'
                                : 'opacity-60'
                            }`}
                          >
                            <span className="flex min-w-0 items-center gap-2">
                              <Checkbox
                                disabled={!selectable}
                                checked={selectable && checked}
                                onCheckedChange={(value) =>
                                  setCheckedIds((prev) =>
                                    value === true
                                      ? Array.from(new Set([...prev, entry.rootId]))
                                      : prev.filter((id) => id !== entry.rootId),
                                  )
                                }
                                className="h-3.5 w-3.5"
                              />
                              <span className="min-w-0 space-y-0.5">
                                <span className="block truncate font-medium text-[var(--cv-ink)]">
                                  {title}
                                </span>
                                {dateLabel && (
                                  <span className="block truncate font-mono text-[10px] text-[var(--cv-ink-subtle)]">
                                    {timeBasis === 'created' ? 'created' : 'modified'} {dateLabel}
                                  </span>
                                )}
                              </span>
                            </span>
                            {selectable ? (
                              <span className="shrink-0 font-mono text-[10px] text-[var(--cv-live)]">
                                eligible
                              </span>
                            ) : (
                              <span className="shrink-0 font-mono text-[10px] text-[var(--cv-ink-subtle)]">
                                {reason}
                              </span>
                            )}
                          </label>
                        );
                      })}
                    </div>
                  ) : (
                    <Notice kind="info">No chats match this date range.</Notice>
                  )}
                </div>
              ) : (
                <Notice kind="info">No chats found in this source.</Notice>
              )}

              <details className="text-xs text-[var(--cv-ink-muted)]">
                <summary className="cursor-pointer select-none hover:text-[var(--cv-ink)]">
                  Raw preview response
                </summary>
                <div className="mt-2">
                  <JsonBlock value={preview} />
                </div>
              </details>
            </div>
          )}

          {result && (
            <div className="space-y-3 border-t border-[var(--cv-border)] pt-4">
              <div className="flex flex-wrap items-start justify-between gap-2 rounded-lg border border-[var(--cv-live)]/40 bg-[var(--cv-live)]/10 px-3.5 py-2.5 text-xs text-[var(--cv-live)]">
                <span className="flex items-start gap-2">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>
                    {result?.job?.id
                      ? `Import queued as job ${result.job.id}. Track progress in Jobs or Import history.`
                      : 'Import completed.'}
                  </span>
                </span>
                {selectedSource.path && (
                  <Button
                    variant="outline"
                    size="xs"
                    onClick={() => {
                      void openSourceFolder();
                    }}
                  >
                    <FolderOpen className="h-3.5 w-3.5" />
                    <span>Open source folder</span>
                  </Button>
                )}
              </div>
              <JsonBlock value={result} label="Import result" />
            </div>
          )}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
