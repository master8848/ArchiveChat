import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useDropzone } from 'react-dropzone';
import {
  AlertTriangle,
  ArrowLeft,
  Bot,
  Box,
  CheckCircle2,
  ChevronRight,
  Code2,
  Database,
  FolderOpen,
  Sparkles,
  Terminal,
  Upload,
} from 'lucide-react';
import { getCleanupPresets, getConfig, revealSourceFolder } from '../../api/client';
import { previewVendorImport, startVendorImport } from '../../api/library';
import type {
  ImportMode,
  ImportSelectionBody,
  ImportSelectionMode,
  ImportTimeBasis,
  ImportUnit,
} from '../../types/library';
import type { MovePreflight, SourceRegistration } from '../../types';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  errorMessage,
  JsonBlock,
  NONE_VALUE,
  Notice,
  SectionCard,
} from './shared';
import { ArchiveImportPanel } from './ArchiveImportPanel';

function sourceVendor(source: SourceRegistration): string {
  return String(source.vendor || source.kind || '').toLowerCase();
}

function sourceLabel(source: SourceRegistration): string {
  return source.label || source.vendor || source.id;
}

function SourceIcon({ vendor }: { vendor: string }) {
  if (vendor.includes('opencode')) return <Terminal className="h-4 w-4 text-[var(--cv-ink-muted)]" />;
  if (vendor.includes('codex')) return <Code2 className="h-4 w-4 text-[var(--cv-ink-muted)]" />;
  if (vendor.includes('pi')) return <Bot className="h-4 w-4 text-[var(--cv-ink-muted)]" />;
  if (vendor.includes('jcode') || vendor.includes('j-code')) {
    return <Box className="h-4 w-4 text-[var(--cv-ink-muted)]" />;
  }
  if (vendor.includes('claude')) return <Sparkles className="h-4 w-4 text-[var(--cv-ink-muted)]" />;
  return <Database className="h-4 w-4 text-[var(--cv-ink-muted)]" />;
}

const SELECTION_MODES: { id: ImportSelectionMode; label: string; hint: string }[] = [
  { id: 'all', label: 'All chats', hint: 'Every chat in the source' },
  { id: 'last', label: 'Newer than', hint: 'Chats newer than N hours or days' },
  { id: 'before', label: 'Older than', hint: 'Chats older than N hours or days' },
  { id: 'chats', label: 'Pick chats', hint: 'Pick chats from preview' },
];

const ARCHIVE_ACCEPT = {
  'application/vnd.mbsksacc': ['.mbsksacc'],
  'application/zip': ['.zip'],
  'application/x-tar': ['.tar'],
  'application/x-xz': ['.xz'],
  'application/json': ['.json'],
};
const ARCHIVE_ACCEPT_ATTR = '.mbsksacc,.zip,.tar,.xz,.json';

export function VendorImportPanel({
  onImported,
}: {
  onImported?: (input: {
    source: SourceRegistration;
    mode: string;
    preview: any;
    result: any;
  }) => void;
}) {
  const queryClient = useQueryClient();
  const configQuery = useQuery({ queryKey: ['config'], queryFn: getConfig });
  const presetsQuery = useQuery({ queryKey: ['cleanup-presets'], queryFn: getCleanupPresets });
  const presets = (presetsQuery.data ?? []).filter((preset) => !preset.builtin);

  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectionMode, setSelectionMode] = useState<ImportSelectionMode>('chats');
  const [lastValue, setLastValue] = useState('24');
  const [lastUnit, setLastUnit] = useState<ImportUnit>('hours');
  const [beforeValue, setBeforeValue] = useState('7');
  const [beforeUnit, setBeforeUnit] = useState<ImportUnit>('days');
  const [timeBasis, setTimeBasis] = useState<ImportTimeBasis>('updated');
  const [clearSource, setClearSource] = useState(false);
  const [presetId, setPresetId] = useState('');
  const [includeSubagents, setIncludeSubagents] = useState(true);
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

  const windowValue = (raw: string, fallback: number) => {
    const n = Number(raw);
    return Number.isFinite(n) && n > 0 ? n : fallback;
  };

  const buildBody = (forPreview: boolean): ImportSelectionBody => {
    const body: ImportSelectionBody = {};
    if (selectedId) body.sourceId = selectedId;
    body.mode = mode;
    if (presetId) body.presetId = presetId;
    body.includeSubagents = includeSubagents;

    const effectiveMode: ImportSelectionMode = forPreview && selectionMode === 'chats' ? 'all' : selectionMode;
    const selection: NonNullable<ImportSelectionBody['selection']> = { mode: effectiveMode };
    if (effectiveMode === 'last') {
      selection.last = { value: windowValue(lastValue, 24), unit: lastUnit };
      selection.timeBasis = timeBasis;
    } else if (effectiveMode === 'before') {
      selection.before = { value: windowValue(beforeValue, 7), unit: beforeUnit };
      selection.timeBasis = timeBasis;
    }
    if (!forPreview && checkedIds.length > 0) {
      selection.sessionIds = checkedIds;
      body.sessionIds = checkedIds;
    }
    if (selectionMode === 'chats' && forPreview && checkedIds.length > 0) {
      selection.sessionIds = checkedIds;
    }
    body.selection = selection;
    if (selection.last) body.newerThan = selection.last;
    if (selection.before) body.olderThan = selection.before;
    body.timeBasis = timeBasis;
    return body;
  };

  const previewMutation = useMutation({
    mutationFn: () => previewVendorImport({ ...buildBody(true), dryRun: true, async: false }),
    onMutate: () => {
      setError(null);
      setPreview(null);
      setResult(null);
    },
    onSuccess: (payload) => {
      setPreview(payload);
      const entries = Array.isArray(payload?.preflight?.entries) ? payload.preflight.entries : [];
      setCheckedIds(
        entries
          .filter((entry: { eligible?: boolean; rootId?: string }) => entry.eligible && entry.rootId)
          .map((entry: { rootId: string }) => entry.rootId),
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
    setSelectionMode('chats');
    setTimeBasis('updated');
    setClearSource(false);
    setPreview(null);
    setResult(null);
    setError(null);
    setCheckedIds([]);
  };

  const resetSelection = () => {
    setSelectedId(null);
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

  if (!selectedSource) {
    return (
      <div className="space-y-5">
        <div className="space-y-1.5">
          <h2 className="font-display text-xl font-semibold text-[var(--cv-ink)]">
            Import chats
          </h2>
          <p className="text-sm text-[var(--cv-ink-muted)]">
            Nothing is imported automatically. Pick a local agent to choose chats individually or by time, or import an archive file.
          </p>
        </div>

        <SectionCard
          title="Local AI agents"
          description="Supported local agents. Missing agents stay visible so you can see what is supported."
        >
          {configQuery.isLoading && <Notice kind="info">Loading sources…</Notice>}
          {configQuery.error && <Notice>{errorMessage(configQuery.error)}</Notice>}
          {error && <Notice>{error}</Notice>}

          {configQuery.data && vendorSources.length === 0 && (
            <Notice kind="info">
              No local AI agent sources are registered. Import an archive file below.
            </Notice>
          )}

          {orderedSources.length > 0 && (
            <div className="grid gap-2.5 sm:grid-cols-2">
              {orderedSources.map((source) => {
                const vendor = sourceVendor(source);
                const available = source.available !== false;
                const alphaEvict =
                  source.capabilities?.evict === true && source.capabilities?.evictAlpha === true;
                const standardEvict = source.capabilities?.evict === true && !alphaEvict;
                return (
                  <button
                    key={source.id}
                    type="button"
                    disabled={!available}
                    data-testid={`import-desktop-${vendor || source.id}`}
                    onClick={() => pickSource(source)}
                    className={`flex w-full items-center justify-between gap-3 rounded-xl border px-3.5 py-3 text-left transition-colors ${
                      available
                        ? 'cursor-pointer border-[var(--cv-border)] bg-[var(--cv-surface)] hover:border-[var(--cv-border-strong)] hover:bg-[var(--cv-surface-tonal)]'
                        : 'cursor-not-allowed border-[var(--cv-border)] bg-[var(--cv-surface)] opacity-60'
                    }`}
                  >
                    <span className="flex min-w-0 items-start gap-3">
                      <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--cv-surface-tonal)]">
                        <SourceIcon vendor={vendor} />
                      </span>
                      <span className="min-w-0 space-y-1">
                        <span className="flex flex-wrap items-center gap-1.5">
                          <span className="text-sm font-medium text-[var(--cv-ink)]">
                            {sourceLabel(source)}
                          </span>
                          {!available && (
                            <span className="rounded bg-[var(--cv-surface-tonal)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--cv-ink-subtle)]">
                              not detected
                            </span>
                          )}
                          {alphaEvict && (
                            <span className="rounded bg-[var(--cv-warn)]/15 px-1.5 py-0.5 font-mono text-[10px] text-[var(--cv-warn)]">
                              evict alpha
                            </span>
                          )}
                          {standardEvict && (
                            <span className="rounded bg-[var(--cv-accent-container)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--cv-accent-ink)]">
                              evict
                            </span>
                          )}
                        </span>
                        <span className="block truncate font-mono text-[10px] text-[var(--cv-ink-subtle)]">
                          {source.path || source.kind || source.id}
                        </span>
                        {!available && (
                          <span className="block truncate text-[11px] text-[var(--cv-ink-muted)]">
                            {source.error || 'No data found at the default location.'}
                          </span>
                        )}
                      </span>
                    </span>
                    {available && (
                      <ChevronRight className="h-4 w-4 shrink-0 text-[var(--cv-ink-subtle)]" />
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </SectionCard>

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
      </div>
    );
  }

  const preflight = (preview?.preflight ?? null) as MovePreflight | null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button
          variant="ghost"
          size="xs"
          onClick={resetSelection}
          className="px-0 text-[var(--cv-ink-muted)] hover:text-[var(--cv-ink)]"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>All agents</span>
        </Button>
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate font-mono text-[10px] text-[var(--cv-ink-subtle)]">
            {selectedSource.path}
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
              <span>Open folder</span>
            </Button>
          )}
        </div>
      </div>

      <SectionCard
        title={`Import from ${sourceLabel(selectedSource)}`}
        description="Choose specific chats or filter by time. Nothing is imported until you preview and import."
      >
        <div className="space-y-1.5">
          <span className="text-xs font-medium text-[var(--cv-ink-muted)]">Which chats</span>
          <div className="flex flex-wrap gap-1.5 rounded-lg border border-[var(--cv-border)] bg-[var(--cv-surface-tonal)]/40 p-1">
            {SELECTION_MODES.map((item) => (
              <Button
                key={item.id}
                variant={selectionMode === item.id ? 'default' : 'ghost'}
                size="xs"
                title={item.hint}
                onClick={() => {
                  setSelectionMode(item.id);
                  setPreview(null);
                  setResult(null);
                  setCheckedIds([]);
                }}
              >
                {item.label}
              </Button>
            ))}
          </div>
        </div>

        {selectionMode === 'last' && (
          <>
            <WindowInputs
              label="Include chats newer than"
              value={lastValue}
              unit={lastUnit}
              onValue={setLastValue}
              onUnit={setLastUnit}
            />
            <TimeBasisToggle
              value={timeBasis}
              onChange={(next) => {
                setTimeBasis(next);
                setPreview(null);
                setResult(null);
                setCheckedIds([]);
              }}
            />
          </>
        )}
        {selectionMode === 'before' && (
          <>
            <WindowInputs
              label="Include chats older than"
              value={beforeValue}
              unit={beforeUnit}
              onValue={setBeforeValue}
              onUnit={setBeforeUnit}
            />
            <TimeBasisToggle
              value={timeBasis}
              onChange={(next) => {
                setTimeBasis(next);
                setPreview(null);
                setResult(null);
                setCheckedIds([]);
              }}
            />
          </>
        )}
        {selectionMode === 'chats' && (
          <Notice kind="info">
            Run Load chats to list chats from this agent, then tick the ones to import.
          </Notice>
        )}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1 text-xs">
            <span className="block font-medium text-[var(--cv-ink-muted)]">Cleanup preset</span>
            <Select
              value={presetId || NONE_VALUE}
              onValueChange={(value) => setPresetId(value === NONE_VALUE ? '' : value)}
            >
              <SelectTrigger aria-label="Cleanup preset" className="h-8 w-full text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE_VALUE}>No preset (keep everything)</SelectItem>
                {presets.map((preset) => (
                  <SelectItem key={preset.id} value={preset.id}>
                    {preset.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex flex-col justify-end gap-1.5 text-xs">
            <label className="flex items-center gap-2 text-[var(--cv-ink)]">
              <Checkbox
                checked={includeSubagents}
                onCheckedChange={(checked) => setIncludeSubagents(checked === true)}
                className="h-3.5 w-3.5"
              />
              <span>Include subagent transcripts</span>
            </label>
            <label className="flex items-center gap-2 text-[var(--cv-ink)]">
              <Checkbox
                checked={asyncMode}
                onCheckedChange={(checked) => setAsyncMode(checked === true)}
                className="h-3.5 w-3.5"
              />
              <span>Run as a background job</span>
            </label>
          </div>
        </div>

        <div className="space-y-1.5">
          <label
            className={`flex items-start gap-2 rounded-lg border px-3 py-2.5 text-xs ${
              !evictCapable
                ? 'border-[var(--cv-border)] opacity-60'
                : evictAlpha
                  ? 'cursor-pointer border-[var(--cv-warn)]/50 bg-[var(--cv-warn)]/5'
                  : 'cursor-pointer border-[var(--cv-border)]'
            }`}
          >
            <Checkbox
              checked={clearSource && evictCapable}
              disabled={!evictCapable}
              onCheckedChange={(checked) => setClearSource(checked === true)}
              className="mt-0.5 h-3.5 w-3.5"
            />
            <span className="space-y-0.5">
              <span className="flex flex-wrap items-center gap-1.5 font-medium text-[var(--cv-ink)]">
                <span>Import + remove from source</span>
                {evictAlpha && (
                  <span className="inline-flex items-center gap-1 rounded bg-[var(--cv-warn)]/15 px-1.5 py-0.5 font-mono text-[10px] text-[var(--cv-warn)]">
                    <AlertTriangle className="h-3 w-3" />
                    alpha
                  </span>
                )}
              </span>
              <span className="block text-[11px] text-[var(--cv-ink-muted)]">
                {!evictCapable
                  ? 'Copy only: this source does not support safe removal of chats.'
                  : evictAlpha
                    ? 'Off = Copy only. On = experimental alpha removal: deletes imported chats, summaries, search entries, conversation files, and related agent folders. May delete related data or confuse a running agent. Close the agent first. Irreversible, no backup.'
                    : 'Off = Copy only (vendor source untouched). On = permanently removes imported chats from source after import. Irreversible, no backup.'}
              </span>
            </span>
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={previewMutation.isPending}
            onClick={() => previewMutation.mutate()}
            data-testid="vendor-preview-btn"
          >
            {previewMutation.isPending
              ? 'Preparing preview…'
              : selectionMode === 'chats'
                ? 'Load chats'
                : 'Preview'}
          </Button>
          <Button
            variant="default"
            size="sm"
            disabled={
              runMutation.isPending ||
              (selectionMode === 'chats' && checkedIds.length === 0)
            }
            onClick={() => {
              const body = buildBody(false);
              if (selectionMode === 'chats' && checkedIds.length === 0) return;
              if (mode === 'clear') {
                const ok = window.confirm(
                  `Import + remove from source?\n\nThis permanently removes the imported chats from the vendor source after import. It is irreversible and no backup is kept.${
                    evictAlpha
                      ? '\n\nALPHA: Removal for this agent is experimental. It may delete related data and could confuse a running agent. Close the agent before continuing.'
                      : ''
                  }`
                );
                if (!ok) return;
                body.confirmIrreversible = true;
              } else if (!preview) {
                const ok = window.confirm(
                  'Import the selected chats into the library? Use Preview first to review what will be copied.'
                );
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

        {error && <Notice>{error}</Notice>}
        {runMutation.isPending && <Notice kind="info">Starting vendor import…</Notice>}

        {preview && (
          <div className="space-y-3 border-t border-[var(--cv-border)] pt-4">
            <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--cv-ink)]">
              <span className="rounded-md bg-[var(--cv-surface-tonal)] px-2 py-1 font-mono">
                mode: {mode === 'clear' ? 'Import + remove from source' : 'Copy only'}
              </span>
              {(selectionMode === 'last' || selectionMode === 'before') && (
                <span className="rounded-md bg-[var(--cv-surface-tonal)] px-2 py-1 font-mono">
                  time: {timeBasis === 'created' ? 'created' : 'last modified'}
                </span>
              )}
              {preflight && (
                <>
                  <span className="rounded-md bg-[var(--cv-surface-tonal)] px-2 py-1 font-mono">
                    eligible: {preflight.eligibleRoots?.length ?? 0}
                  </span>
                  <span className="rounded-md bg-[var(--cv-surface-tonal)] px-2 py-1 font-mono">
                    sessions: {preflight.counts?.sessions ?? 0}
                  </span>
                  <span className="rounded-md bg-[var(--cv-surface-tonal)] px-2 py-1 font-mono">
                    messages: {preflight.counts?.messages ?? 0}
                  </span>
                  {preflight.skipped?.length ? (
                    <span className="rounded-md bg-[var(--cv-warn)]/10 px-2 py-1 font-mono text-[var(--cv-warn)]">
                      skipped: {preflight.skipped.length}
                    </span>
                  ) : null}
                </>
              )}
            </div>

            {preflight?.entries?.length ? (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-medium text-[var(--cv-ink)]">
                    Chats ({checkedIds.length} selected)
                  </span>
                  <div className="flex items-center gap-2">
                    <Button
                      variant="outline"
                      size="xs"
                      onClick={() =>
                        setCheckedIds(
                          (preflight.entries ?? [])
                            .filter((entry) => entry.eligible)
                            .map((entry) => entry.rootId),
                        )
                      }
                    >
                      Select all
                    </Button>
                    <Button
                      variant="outline"
                      size="xs"
                      onClick={() => setCheckedIds([])}
                    >
                      Clear
                    </Button>
                  </div>
                </div>
                <div className="max-h-64 divide-y divide-[var(--cv-border)] overflow-auto rounded-lg border border-[var(--cv-border)] bg-[var(--cv-surface-tonal)]/30">
                  {(preflight.entries ?? []).slice(0, 200).map((entry) => {
                    const checked = checkedIds.includes(entry.rootId);
                    const title = entry.title || entry.rootId;
                    const basisTime = timeBasis === 'created' ? entry.createdAt : entry.updatedAt;
                    const dateLabel =
                      typeof basisTime === 'number' && Number.isFinite(basisTime)
                        ? new Date(basisTime).toLocaleString()
                        : null;
                    return (
                      <label
                        key={entry.rootId}
                        className={`flex items-center justify-between gap-3 px-3 py-2 text-xs ${
                          entry.eligible ? 'cursor-pointer hover:bg-[var(--cv-surface-tonal)]' : 'opacity-60'
                        }`}
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <Checkbox
                            disabled={!entry.eligible}
                            checked={entry.eligible && checked}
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
                        {entry.eligible ? (
                          <span className="shrink-0 font-mono text-[10px] text-[var(--cv-live)]">
                            eligible
                          </span>
                        ) : (
                          <span className="shrink-0 font-mono text-[10px] text-[var(--cv-ink-subtle)]">
                            {entry.reason ?? 'skipped'}
                          </span>
                        )}
                      </label>
                    );
                  })}
                </div>
              </div>
            ) : (
              <Notice kind="info">No chats matched this selection.</Notice>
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
      </SectionCard>
    </div>
  );
}

function TimeBasisToggle({
  value,
  onChange,
}: {
  value: ImportTimeBasis;
  onChange: (value: ImportTimeBasis) => void;
}) {
  return (
    <div className="space-y-1 text-xs">
      <span className="block font-medium text-[var(--cv-ink-muted)]">Compare time against</span>
      <div className="inline-flex rounded-lg border border-[var(--cv-border)] bg-[var(--cv-surface-tonal)]/40 p-1">
        {(
          [
            { id: 'updated', label: 'Last modified' },
            { id: 'created', label: 'Created time' },
          ] as const
        ).map((item) => (
          <Button
            key={item.id}
            variant={value === item.id ? 'default' : 'ghost'}
            size="xs"
            onClick={() => onChange(item.id)}
          >
            {item.label}
          </Button>
        ))}
      </div>
      <span className="block text-[11px] text-[var(--cv-ink-muted)]">
        Last modified uses recent activity in the chat tree. Created time uses the chat's creation timestamp.
      </span>
    </div>
  );
}

function WindowInputs({
  label,
  value,
  unit,
  onValue,
  onUnit,
}: {
  label: string;
  value: string;
  unit: ImportUnit;
  onValue: (v: string) => void;
  onUnit: (u: ImportUnit) => void;
}) {
  return (
    <div className="space-y-1 text-xs">
      <span className="block font-medium text-[var(--cv-ink-muted)]">{label}</span>
      <div className="flex items-center gap-2">
        <Input
          type="number"
          min={1}
          value={value}
          onChange={(e) => onValue(e.target.value)}
          className="h-8 w-24 text-xs"
        />
        <Select
          value={unit}
          onValueChange={(next) => onUnit(next === 'days' ? 'days' : 'hours')}
        >
          <SelectTrigger aria-label={`${label} unit`} className="h-8 text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="hours">hours</SelectItem>
            <SelectItem value="days">days</SelectItem>
          </SelectContent>
        </Select>
      </div>
    </div>
  );
}
