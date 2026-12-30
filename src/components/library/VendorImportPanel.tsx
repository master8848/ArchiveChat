import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useDropzone } from 'react-dropzone';
import { ArrowLeft, Bot, CheckCircle2, Code2, Database, Sparkles, Terminal, Upload } from 'lucide-react';
import { getCleanupPresets, getConfig } from '../../api/client';
import { previewVendorImport, startVendorImport } from '../../api/library';
import type { ImportMode, ImportSelectionBody, ImportSelectionMode, ImportUnit } from '../../types/library';
import type { MovePreflight, SourceRegistration } from '../../types';
import {
  btnPrimary,
  btnSecondary,
  errorMessage,
  inputClass,
  JsonBlock,
  Notice,
  SectionCard,
  selectClass,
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
  if (vendor.includes('claude')) return <Sparkles className="h-4 w-4 text-[var(--cv-ink-muted)]" />;
  return <Database className="h-4 w-4 text-[var(--cv-ink-muted)]" />;
}

const SELECTION_MODES: { id: ImportSelectionMode; label: string; hint: string }[] = [
  { id: 'all', label: 'All chats', hint: 'Every chat in the source' },
  { id: 'last', label: 'Recent', hint: 'Last N hours or days' },
  { id: 'before', label: 'Older', hint: 'Older than N hours or days' },
  { id: 'chats', label: 'Select chats', hint: 'Pick from preview' },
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
    return source.available !== false;
  });

  const selectedSource = vendorSources.find((source) => source.id === selectedId) ?? null;
  const evictCapable = selectedSource?.capabilities?.evict === true;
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
    } else if (effectiveMode === 'before') {
      selection.before = { value: windowValue(beforeValue, 7), unit: beforeUnit };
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
  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    accept: ARCHIVE_ACCEPT,
    multiple: false,
    onDrop: (acceptedFiles) => setPendingFile(acceptedFiles[0] ?? null),
  });

  if (pendingFile) {
    return (
      <div className="space-y-3">
        <button
          type="button"
          onClick={() => setPendingFile(null)}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--cv-ink-muted)] hover:text-[var(--cv-ink)] cursor-pointer"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>Back to sources</span>
        </button>
        <ArchiveImportPanel
          initialFile={pendingFile}
          onClearInitial={() => setPendingFile(null)}
        />
      </div>
    );
  }

  if (!selectedSource) {
    return (
      <div className="mx-auto w-full max-w-lg space-y-6 py-4">
        <div className="text-center space-y-1.5">
          <h2 className="font-display text-xl font-semibold text-[var(--cv-ink)]">
            Import chats
          </h2>
          <p className="text-sm text-[var(--cv-ink-muted)]">
            Nothing is imported automatically. Pick a source to choose chats manually or by time window, or drop an archive file.
          </p>
        </div>

        {configQuery.isLoading && <Notice kind="info">Loading sources…</Notice>}
        {configQuery.error && <Notice>{errorMessage(configQuery.error)}</Notice>}

        {configQuery.data && vendorSources.length === 0 && (
          <Notice kind="info">
            No live vendor sources are available. Register a source or import an archive file.
          </Notice>
        )}

        {vendorSources.length > 0 && (
          <div className="space-y-2.5">
            {vendorSources.map((source) => {
              const vendor = sourceVendor(source);
              return (
                <button
                  key={source.id}
                  type="button"
                  data-testid={`import-desktop-${vendor || source.id}`}
                  onClick={() => pickSource(source)}
                  className="flex w-full items-center justify-between gap-3 rounded-xl border border-[var(--cv-border)] bg-[var(--cv-surface)] px-4 py-3 text-sm font-medium text-[var(--cv-ink)] transition-colors hover:border-[var(--cv-border-strong)] hover:bg-[var(--cv-surface-tonal)] cursor-pointer"
                >
                  <span className="flex items-center gap-2.5">
                    <SourceIcon vendor={vendor} />
                    <span>Import from {sourceLabel(source)}</span>
                  </span>
                  <span className="flex items-center gap-2 text-[11px] text-[var(--cv-ink-subtle)]">
                    {source.capabilities?.evict === true && (
                      <span className="rounded bg-[var(--cv-accent-container)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--cv-accent-ink)]">
                        evict
                      </span>
                    )}
                    <span className="font-mono">manual</span>
                  </span>
                </button>
              );
            })}
          </div>
        )}

        <div className="flex items-center gap-3">
          <div className="h-px flex-1 bg-[var(--cv-border)]" />
          <span className="text-xs text-[var(--cv-ink-subtle)]">or</span>
          <div className="h-px flex-1 bg-[var(--cv-border)]" />
        </div>

        <div
          {...getRootProps()}
          data-testid="import-dropzone"
          className={`flex cursor-pointer flex-col items-center justify-center rounded-2xl border border-dashed border-[var(--cv-border-strong)] bg-[var(--cv-surface)] px-8 py-10 text-center transition-colors hover:border-[var(--cv-accent)] hover:bg-[var(--cv-accent-container)]/15 ${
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
      </div>
    );
  }

  const preflight = (preview?.preflight ?? null) as MovePreflight | null;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-4">
        <button
          type="button"
          onClick={resetSelection}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--cv-ink-muted)] hover:text-[var(--cv-ink)] cursor-pointer"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>Back</span>
        </button>
        <span className="truncate text-xs font-medium text-[var(--cv-ink-subtle)]">
          {sourceLabel(selectedSource)}
          {selectedSource.path ? ` · ${selectedSource.path}` : ''}
        </span>
      </div>

      <SectionCard
        title={`Import from ${sourceLabel(selectedSource)}`}
        description="Choose which chats to import. Nothing loads until you preview and import."
      >
        <div className="space-y-1.5">
          <span className="text-xs font-medium text-[var(--cv-ink-muted)]">Which chats</span>
          <div className="flex flex-wrap gap-1.5 rounded-lg border border-[var(--cv-border)] bg-[var(--cv-surface-tonal)]/40 p-1">
            {SELECTION_MODES.map((item) => (
              <button
                key={item.id}
                type="button"
                title={item.hint}
                onClick={() => {
                  setSelectionMode(item.id);
                  setPreview(null);
                  setResult(null);
                  setCheckedIds([]);
                }}
                className={`rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                  selectionMode === item.id
                    ? 'bg-[var(--cv-accent-container)] text-[var(--cv-accent-ink)]'
                    : 'text-[var(--cv-ink-muted)] hover:bg-[var(--cv-surface-tonal)] hover:text-[var(--cv-ink)]'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>

        {selectionMode === 'last' && (
          <WindowInputs
            label="Imported chats newer than"
            value={lastValue}
            unit={lastUnit}
            onValue={setLastValue}
            onUnit={setLastUnit}
          />
        )}
        {selectionMode === 'before' && (
          <WindowInputs
            label="Imported chats older than"
            value={beforeValue}
            unit={beforeUnit}
            onValue={setBeforeValue}
            onUnit={setBeforeUnit}
          />
        )}
        {selectionMode === 'chats' && (
          <Notice kind="info">
            Run Preview to list chats from this source, then tick the ones to import.
          </Notice>
        )}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="space-y-1 text-xs">
            <span className="block font-medium text-[var(--cv-ink-muted)]">Cleanup preset</span>
            <select
              value={presetId}
              onChange={(e) => setPresetId(e.target.value)}
              className={`${selectClass} w-full`}
            >
              <option value="">No preset (keep everything)</option>
              {presets.map((preset) => (
                <option key={preset.id} value={preset.id}>
                  {preset.name}
                </option>
              ))}
            </select>
          </label>
          <div className="flex flex-col justify-end gap-1.5 text-xs">
            <label className="flex items-center gap-2 text-[var(--cv-ink)]">
              <input
                type="checkbox"
                checked={includeSubagents}
                onChange={(e) => setIncludeSubagents(e.target.checked)}
                className="h-3.5 w-3.5 rounded accent-[var(--cv-accent)]"
              />
              <span>Include subagent transcripts</span>
            </label>
            <label className="flex items-center gap-2 text-[var(--cv-ink)]">
              <input
                type="checkbox"
                checked={asyncMode}
                onChange={(e) => setAsyncMode(e.target.checked)}
                className="h-3.5 w-3.5 rounded accent-[var(--cv-accent)]"
              />
              <span>Run as a background job</span>
            </label>
          </div>
        </div>

        <div className="space-y-1.5">
          <label
            className={`flex items-start gap-2 rounded-lg border border-[var(--cv-border)] px-3 py-2.5 text-xs ${
              evictCapable ? 'cursor-pointer' : 'opacity-60'
            }`}
          >
            <input
              type="checkbox"
              checked={clearSource && evictCapable}
              disabled={!evictCapable}
              onChange={(e) => setClearSource(e.target.checked)}
              className="mt-0.5 h-3.5 w-3.5 rounded accent-[var(--cv-danger)]"
            />
            <span className="space-y-0.5">
              <span className="block font-medium text-[var(--cv-ink)]">
                Import + remove from source
              </span>
              <span className="block text-[11px] text-[var(--cv-ink-muted)]">
                {evictCapable
                  ? 'Off = Copy only (vendor source untouched). On = permanently removes imported chats from source after import. Irreversible, no backup.'
                  : 'Copy only: this source does not support safe removal of chats.'}
              </span>
            </span>
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={previewMutation.isPending}
            onClick={() => previewMutation.mutate()}
            className={btnSecondary}
            data-testid="vendor-preview-btn"
          >
            {previewMutation.isPending ? 'Preparing preview…' : 'Preview'}
          </button>
          <button
            type="button"
            disabled={
              runMutation.isPending ||
              (selectionMode === 'chats' && checkedIds.length === 0)
            }
            onClick={() => {
              const body = buildBody(false);
              if (selectionMode === 'chats' && checkedIds.length === 0) return;
              if (mode === 'clear') {
                const ok = window.confirm(
                  'Import + remove from source?\n\nThis permanently removes the imported chats from the vendor source after import. It is irreversible and no backup is kept.'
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
            className={btnPrimary}
            data-testid="vendor-import-btn"
          >
            {runMutation.isPending
              ? 'Importing…'
              : mode === 'clear'
                ? 'Import + remove from source'
                : 'Import into library'}
          </button>
        </div>

        {error && <Notice>{error}</Notice>}
        {runMutation.isPending && <Notice kind="info">Starting vendor import…</Notice>}

        {preview && (
          <div className="space-y-3 border-t border-[var(--cv-border)] pt-4">
            <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--cv-ink)]">
              <span className="rounded-md bg-[var(--cv-surface-tonal)] px-2 py-1 font-mono">
                mode: {mode === 'clear' ? 'Import + remove from source' : 'Copy only'}
              </span>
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
                    <button
                      type="button"
                      onClick={() =>
                        setCheckedIds(
                          (preflight.entries ?? [])
                            .filter((entry) => entry.eligible)
                            .map((entry) => entry.rootId),
                        )
                      }
                      className="rounded-md border border-[var(--cv-border)] px-2 py-1 text-[11px] text-[var(--cv-ink)] hover:bg-[var(--cv-surface-tonal)] cursor-pointer"
                    >
                      Select all
                    </button>
                    <button
                      type="button"
                      onClick={() => setCheckedIds([])}
                      className="rounded-md border border-[var(--cv-border)] px-2 py-1 text-[11px] text-[var(--cv-ink)] hover:bg-[var(--cv-surface-tonal)] cursor-pointer"
                    >
                      Clear
                    </button>
                  </div>
                </div>
                <div className="max-h-64 divide-y divide-[var(--cv-border)] overflow-auto rounded-lg border border-[var(--cv-border)] bg-[var(--cv-surface-tonal)]/30">
                  {(preflight.entries ?? []).slice(0, 200).map((entry) => {
                    const checked = checkedIds.includes(entry.rootId);
                    const title = (entry as { title?: string | null }).title || entry.rootId;
                    return (
                      <label
                        key={entry.rootId}
                        className={`flex items-center justify-between gap-3 px-3 py-2 text-xs ${
                          entry.eligible ? 'cursor-pointer hover:bg-[var(--cv-surface-tonal)]' : 'opacity-60'
                        }`}
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <input
                            type="checkbox"
                            disabled={!entry.eligible}
                            checked={entry.eligible && checked}
                            onChange={(e) =>
                              setCheckedIds((prev) =>
                                e.target.checked
                                  ? Array.from(new Set([...prev, entry.rootId]))
                                  : prev.filter((id) => id !== entry.rootId),
                              )
                            }
                            className="h-3.5 w-3.5 rounded accent-[var(--cv-accent)]"
                          />
                          <span className="min-w-0 truncate font-medium text-[var(--cv-ink)]">
                            {title}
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
            <div className="flex items-start gap-2 rounded-lg border border-[var(--cv-live)]/40 bg-[var(--cv-live)]/10 px-3.5 py-2.5 text-xs text-[var(--cv-live)]">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                {result?.job?.id
                  ? `Import queued as job ${result.job.id}. Track progress in Jobs or Import history.`
                  : 'Import completed.'}
              </span>
            </div>
            <JsonBlock value={result} label="Import result" />
          </div>
        )}
      </SectionCard>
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
        <input
          type="number"
          min={1}
          value={value}
          onChange={(e) => onValue(e.target.value)}
          className={`${inputClass} w-24`}
        />
        <select
          value={unit}
          onChange={(e) => onUnit(e.target.value === 'days' ? 'days' : 'hours')}
          className={selectClass}
        >
          <option value="hours">hours</option>
          <option value="days">days</option>
        </select>
      </div>
    </div>
  );
}
