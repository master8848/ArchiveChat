import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowLeft,
  Bot,
  CheckCircle2,
  Code2,
  Database,
  Sparkles,
  Terminal,
  Upload,
} from 'lucide-react';
import {
  getCleanupPresets,
  getConfig,
  importFromVendor,
  previewImportFromVendor,
} from '../../api/client';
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
  const presets = useMemo(
    () => (presetsQuery.data ?? []).filter((preset) => !preset.builtin),
    [presetsQuery.data]
  );

  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [ageDays, setAgeDays] = useState('0');
  const [mode, setMode] = useState<'copy' | 'clear'>('copy');
  const [presetId, setPresetId] = useState('');
  const [asyncMode, setAsyncMode] = useState(true);
  const [preview, setPreview] = useState<any | null>(null);
  const [result, setResult] = useState<any | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selectedSessionIds, setSelectedSessionIds] = useState<string[]>([]);

  const vendorSources = useMemo(() => {
    const sources = configQuery.data?.sources ?? [];
    return sources.filter((source) => {
      const vendor = sourceVendor(source);
      if (vendor === 'library' || source.kind === 'library') return false;
      return source.available !== false;
    });
  }, [configQuery.data]);

  const selectedSource = vendorSources.find((source) => source.id === selectedId) ?? null;
  const evictCapable = selectedSource?.capabilities?.evict === true;

  const importBody = () => {
    const body: Record<string, unknown> = {};
    if (selectedId) body.sourceId = selectedId;
    const age = Number(ageDays);
    if (Number.isFinite(age) && age > 0) body.olderThanDays = age;
    else body.includeAll = true;
    if (presetId) body.presetId = presetId;
    body.mode = mode;
    if (selectedSessionIds.length > 0) body.sessionIds = selectedSessionIds;
    return body;
  };

  const previewMutation = useMutation({
    mutationFn: () => previewImportFromVendor(importBody()),
    onMutate: () => {
      setError(null);
      setPreview(null);
      setResult(null);
    },
    onSuccess: (payload) => {
      setPreview(payload);
      const entries = Array.isArray(payload?.preflight?.entries)
        ? payload.preflight.entries
        : [];
      setSelectedSessionIds(
        entries
          .filter((entry: { eligible?: boolean; rootId?: string }) => entry.eligible && entry.rootId)
          .map((entry: { rootId: string }) => entry.rootId),
      );
    },
    onError: (err) => setError(errorMessage(err)),
  });

  const runMutation = useMutation({
    mutationFn: () => importFromVendor({ ...importBody(), async: asyncMode }),
    onMutate: () => {
      setError(null);
      setResult(null);
    },
    onSuccess: async (payload) => {
      setResult(payload);
      if (selectedSource) {
        onImported?.({ source: selectedSource, mode, preview, result: payload });
      }
      await queryClient.invalidateQueries();
    },
    onError: (err) => setError(errorMessage(err)),
  });

  const pickSource = (source: SourceRegistration) => {
    setSelectedId(source.id);
    setMode('copy');
    setPreview(null);
    setResult(null);
    setError(null);
    setSelectedSessionIds([]);
  };

  const resetSelection = () => {
    setSelectedId(null);
    setPreview(null);
    setResult(null);
    setError(null);
    setSelectedSessionIds([]);
  };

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
            Choose an available local source to preview a copy into the library, or drop an archive file.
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
                    <span className="font-mono">read-only</span>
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

        <label
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            setPendingFile(e.dataTransfer.files?.[0] ?? null);
          }}
          data-testid="import-dropzone"
          className="flex cursor-pointer flex-col items-center justify-center rounded-2xl border border-dashed border-[var(--cv-border-strong)] bg-[var(--cv-surface)] px-8 py-10 text-center transition-colors hover:border-[var(--cv-accent)] hover:bg-[var(--cv-accent-container)]/15"
        >
          <input
            type="file"
            accept=".mbsksacc,.zip,.tar,.xz,.json"
            className="hidden"
            onChange={(e) => setPendingFile(e.target.files?.[0] ?? null)}
          />
          <div className="mb-2.5 flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--cv-surface-tonal)] text-[var(--cv-ink-muted)]">
            <Upload className="h-5 w-5" />
          </div>
          <div className="text-sm font-medium text-[var(--cv-ink)]">
            Drop .mbsksacc archive here, or click to browse
          </div>
        </label>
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
        description="Preview the matching sessions, then copy them into the library. The live source is always opened read-only unless Move/Evict is enabled."
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="space-y-1 text-xs">
            <span className="block font-medium text-[var(--cv-ink-muted)]">
              Older than (days, 0 = all)
            </span>
            <input
              type="number"
              min={0}
              value={ageDays}
              onChange={(e) => setAgeDays(e.target.value)}
              className={`${inputClass} w-full`}
            />
          </label>
          <label className="space-y-1 text-xs">
            <span className="block font-medium text-[var(--cv-ink-muted)]">
              Cleanup preset
            </span>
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
        </div>

        <div className="space-y-1.5">
          <span className="text-xs font-medium text-[var(--cv-ink-muted)]">
            Source handling
          </span>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => setMode('copy')}
              className={`rounded-lg border px-3 py-2 text-left text-xs transition-colors cursor-pointer ${
                mode === 'copy'
                  ? 'border-[var(--cv-accent)] bg-[var(--cv-accent-container)]/50 text-[var(--cv-accent-ink)]'
                  : 'border-[var(--cv-border)] text-[var(--cv-ink)] hover:bg-[var(--cv-surface-tonal)]'
              }`}
            >
              <div className="font-medium">Copy to library</div>
              <div className="mt-0.5 text-[11px] opacity-75">
                Leave the vendor source untouched
              </div>
            </button>
            <button
              type="button"
              disabled={!evictCapable}
              onClick={() => setMode('clear')}
              className={`rounded-lg border px-3 py-2 text-left text-xs transition-colors disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer ${
                mode === 'clear'
                  ? 'border-[var(--cv-accent)] bg-[var(--cv-accent-container)]/50 text-[var(--cv-accent-ink)]'
                  : 'border-[var(--cv-border)] text-[var(--cv-ink)] hover:bg-[var(--cv-surface-tonal)]'
              }`}
            >
              <div className="font-medium">Import &amp; clear source</div>
              <div className="mt-0.5 text-[11px] opacity-75">
                {evictCapable
                  ? 'Verify a backup copy, then evict imported sessions'
                  : 'Requires an adapter with safe-eviction capability'}
              </div>
            </button>
          </div>
        </div>

        <label className="flex items-center gap-2 text-xs text-[var(--cv-ink)]">
          <input
            type="checkbox"
            checked={asyncMode}
            onChange={(e) => setAsyncMode(e.target.checked)}
            className="h-3.5 w-3.5 rounded accent-[var(--cv-accent)]"
          />
          <span>Run as a background job</span>
        </label>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={previewMutation.isPending}
            onClick={() => previewMutation.mutate()}
            className={btnSecondary}
            data-testid="vendor-preview-btn"
          >
            {previewMutation.isPending ? 'Preparing preview…' : 'Preview import'}
          </button>
          <button
            type="button"
            disabled={
              runMutation.isPending ||
              (Boolean(preview) &&
                Array.isArray(preflight?.entries) &&
                preflight!.entries.length > 0 &&
                selectedSessionIds.length === 0)
            }
            onClick={() => {
              if (mode === 'clear') {
                const ok = window.confirm(
                  'Import from the vendor and clear the selected sessions from the source?\n\nA verified library copy and backup are committed before any vendor rows are deleted. Projects are never deleted.'
                );
                if (!ok) return;
              } else if (!preview) {
                const ok = window.confirm(
                  'Import the matching sessions into the library? Use Preview first to review what will be copied.'
                );
                if (!ok) return;
              }
              runMutation.mutate();
            }}
            className={btnPrimary}
            data-testid="vendor-import-btn"
          >
            {runMutation.isPending
              ? 'Importing…'
              : mode === 'clear'
                ? 'Import & clear source'
                : 'Import into library'}
          </button>
        </div>

        {!evictCapable && (
          <Notice kind="info">
            This source does not support safe eviction. Import copies sessions into the library only.
          </Notice>
        )}
        {error && <Notice>{error}</Notice>}
        {runMutation.isPending && <Notice kind="info">Starting vendor import…</Notice>}

        {preview && (
          <div className="space-y-3 border-t border-[var(--cv-border)] pt-4">
            <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--cv-ink)]">
              <span className="rounded-md bg-[var(--cv-surface-tonal)] px-2 py-1 font-mono">
                mode: {String(preview?.mode ?? mode)}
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
                    <span className="inline-flex items-center gap-1 rounded-md bg-[var(--cv-warn)]/10 px-2 py-1 font-mono text-[var(--cv-warn)]">
                      <AlertTriangle className="h-3 w-3" />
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
                    Select chats to import ({selectedSessionIds.length} selected)
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedSessionIds(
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
                      onClick={() => setSelectedSessionIds([])}
                      className="rounded-md border border-[var(--cv-border)] px-2 py-1 text-[11px] text-[var(--cv-ink)] hover:bg-[var(--cv-surface-tonal)] cursor-pointer"
                    >
                      Clear
                    </button>
                  </div>
                </div>
                <div className="max-h-64 divide-y divide-[var(--cv-border)] overflow-auto rounded-lg border border-[var(--cv-border)] bg-[var(--cv-surface-tonal)]/30">
                  {(preflight.entries ?? []).slice(0, 200).map((entry) => {
                    const checked = selectedSessionIds.includes(entry.rootId);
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
                              setSelectedSessionIds((prev) =>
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
            ) : null}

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
                  ? `Import queued as job ${result.job.id}. Track progress in the Jobs tab.`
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
