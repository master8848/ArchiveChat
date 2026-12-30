import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ChevronDown, ChevronRight, Filter, Inbox, RotateCcw, Trash2 } from 'lucide-react';
import { deleteImport, getImports, retryImport } from '../../api/library';
import type { ImportRecord, ImportStatus } from '../../types/library';
import { formatShortDate, importTagFromId, sourceDisplayLabel } from '../../utils/format';
import { useAppController } from '../../state/app-controller';
import { Button } from '@/components/ui/button';
import { SourceIcon } from '@/components/ui/source-icon';
import { TooltipHint } from '@/components/ui/tooltip';
import { errorMessage, JsonBlock, Notice, SectionCard } from './shared';

const INVALIDATE_KEYS = ['imports', 'jobs', 'archives', 'projects', 'sessions', 'chats', 'config'];

function statusStyle(status: ImportStatus): string {
  switch (status) {
    case 'completed':
      return 'bg-[var(--cv-live)]/10 text-[var(--cv-live)]';
    case 'partial':
      return 'bg-[var(--cv-warn)]/10 text-[var(--cv-warn)]';
    case 'failed':
      return 'bg-[var(--cv-danger-bg)] text-[var(--cv-danger)]';
    case 'stalled':
      return 'bg-[var(--cv-warn-bg)] text-[var(--cv-warn)]';
    case 'canceled':
      return 'bg-[var(--cv-surface-tonal)] text-[var(--cv-ink-muted)]';
    case 'running':
    default:
      return 'bg-[var(--cv-accent-container)] text-[var(--cv-accent-ink)]';
  }
}

function modeLabel(mode: ImportRecord['mode']): string {
  return mode === 'clear' ? 'Import + remove from source' : 'Copy only';
}

export function ImportHistoryPanel({
  onFilterImport,
  onBack,
}: {
  onFilterImport?: (importId: string) => void;
  onBack?: () => void;
}) {
  const queryClient = useQueryClient();
  const { confirm } = useAppController();
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const importsQuery = useQuery({
    queryKey: ['imports'],
    queryFn: getImports,
    refetchInterval: (query) => {
      const data = query.state.data;
      const active = Array.isArray(data) ? data.some((item) => item.status === 'running') : false;
      return active ? 2000 : false;
    },
  });

  const invalidate = () =>
    Promise.all(
      INVALIDATE_KEYS.map((key) => queryClient.invalidateQueries({ queryKey: [key] })),
    );

  const retryMutation = useMutation({
    mutationFn: async (item: ImportRecord) => {
      if (item.mode === 'clear') {
        const ok = await confirm({
          title: `Retry failed chats for import ${item.id}?`,
          description:
            'This import is set to remove imported chats from the vendor source. Retried chats that import successfully will also be permanently removed from the source. No backup is kept.',
          confirmLabel: 'Retry and remove from source',
          destructive: true,
        });
        if (!ok) return null;
        return retryImport(item.id, { confirmIrreversible: true, async: true });
      }
      return retryImport(item.id, { async: true });
    },
    onSuccess: async () => {
      await invalidate();
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteImport(id),
    onSuccess: async () => {
      await invalidate();
    },
  });

  const imports = importsQuery.data ?? [];
  const busy = retryMutation.isPending || deleteMutation.isPending;

  return (
    <SectionCard
      title="Import history"
      description="Every vendor import with counts, status, and retry/delete controls."
      actions={
        <>
          {onBack && (
            <TooltipHint content="Back to import">
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="Back to import"
              onClick={onBack}
            >
              <ArrowLeft className="h-4 w-4" />
            </Button>
            </TooltipHint>
          )}
          <Button variant="outline" size="sm" onClick={() => importsQuery.refetch()}>
            Refresh
          </Button>
        </>
      }
    >
      {importsQuery.isLoading && <Notice kind="info">Loading imports…</Notice>}
      {importsQuery.error && <Notice>{errorMessage(importsQuery.error)}</Notice>}
      {retryMutation.error && <Notice>{errorMessage(retryMutation.error)}</Notice>}
      {deleteMutation.error && <Notice>{errorMessage(deleteMutation.error)}</Notice>}

      {!importsQuery.isLoading && imports.length === 0 && (
        <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-[var(--cv-border-strong)] px-6 py-10 text-center">
          <Inbox className="mb-2 h-5 w-5 text-[var(--cv-ink-muted)]" />
          <div className="text-sm font-medium text-[var(--cv-ink)]">No imports yet</div>
          <div className="mt-1 text-xs text-[var(--cv-ink-muted)]">
            Vendor imports you start will appear here.
          </div>
        </div>
      )}

      <div className="space-y-2.5">
        {imports.map((item) => {
          const expanded = expandedId === item.id;
          const resultRecord =
            item.result && typeof item.result === 'object' && !Array.isArray(item.result)
              ? (item.result as Record<string, unknown>)
              : {};
          const sourceKey = item.vendor || item.sourceId || 'vendor';
          const importTag =
            typeof resultRecord.importTag === 'string' && resultRecord.importTag
              ? resultRecord.importTag
              : importTagFromId(item.id, item.vendor);
          const importedFiles = Array.isArray(resultRecord.importedFiles)
            ? (resultRecord.importedFiles as Array<Record<string, unknown>>).map((file) => ({
                sessionId: String(file.sessionId ?? ''),
                title: typeof file.title === 'string' ? file.title : null,
                sourcePath: typeof file.sourcePath === 'string' ? file.sourcePath : null,
              }))
            : [];
          const importedRoots = Array.isArray(resultRecord.importedRoots)
            ? (resultRecord.importedRoots as unknown[]).map(String)
            : [];
          const fileEntries =
            importedFiles.length > 0
              ? importedFiles
              : importedRoots.map((sessionId) => ({ sessionId, title: null, sourcePath: null }));
          const canRetry =
            item.status === 'failed' ||
            item.status === 'partial' ||
            item.status === 'stalled' ||
            (item.status === 'canceled' && item.failedCount > 0);
          return (
            <div
              key={item.id}
              className="rounded-xl border border-[var(--cv-border)] bg-[var(--cv-surface-tonal)]/30 p-3.5 space-y-2"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      onClick={() => setExpandedId(expanded ? null : item.id)}
                      aria-label={expanded ? 'Collapse details' : 'Expand details'}
                      className="text-[var(--cv-ink-muted)] hover:text-[var(--cv-ink)]"
                    >
                      {expanded ? (
                        <ChevronDown className="h-3.5 w-3.5" />
                      ) : (
                        <ChevronRight className="h-3.5 w-3.5" />
                      )}
                    </Button>
                    <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-[var(--cv-surface-tonal)] text-[var(--cv-ink-muted)]">
                      <SourceIcon source={sourceKey} className="h-3 w-3" />
                    </span>
                    <span className="truncate font-mono text-xs font-semibold text-[var(--cv-ink)]">
                      {sourceDisplayLabel(sourceKey)}
                    </span>
                    <span
                      className={`rounded px-1.5 py-0.5 font-mono text-[10px] uppercase ${statusStyle(item.status)}`}
                    >
                      {item.status}
                    </span>
                    <span className="rounded bg-[var(--cv-surface-tonal)] px-1.5 py-0.5 text-[10px] text-[var(--cv-ink-muted)]">
                      {modeLabel(item.mode)}
                    </span>
                    <TooltipHint content={`Filter chats imported by ${item.id}`}>
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      onClick={() => onFilterImport?.(item.id)}
                      className="rounded bg-[var(--cv-accent-container)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--cv-accent-ink)] hover:bg-[var(--cv-accent-container)] hover:underline"
                    >
                      #{importTag}
                    </Button>
                    </TooltipHint>
                  </div>
                  <div className="truncate font-mono text-[10px] text-[var(--cv-ink-subtle)]">
                    {item.id}
                    {item.sourceId ? ` · source ${item.sourceId}` : ''}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 font-mono text-[10px] tabular-nums text-[var(--cv-ink-subtle)]">
                    <span>total {item.totalCount}</span>
                    <span className="text-[var(--cv-live)]">imported {item.importedCount}</span>
                    <span className={item.failedCount > 0 ? 'text-[var(--cv-danger)]' : ''}>
                      failed {item.failedCount}
                    </span>
                    <span>skipped {item.skippedCount}</span>
                    <span>attempts {item.attemptCount}</span>
                  </div>
                  <div className="text-[10px] tabular-nums text-[var(--cv-ink-subtle)]">
                    {item.createdAt ? `created ${formatShortDate(item.createdAt)}` : ''}
                    {item.startedAt ? ` · started ${formatShortDate(item.startedAt)}` : ''}
                    {item.completedAt ? ` · completed ${formatShortDate(item.completedAt)}` : ''}
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  {onFilterImport && (
                    <TooltipHint content="Show only chats imported in this iteration">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => onFilterImport(item.id)}
                    >
                      <Filter className="h-3.5 w-3.5" />
                      <span>Filter chats</span>
                    </Button>
                    </TooltipHint>
                  )}
                  {canRetry && (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={busy}
                      onClick={() => retryMutation.mutate(item)}
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      <span>Retry failed</span>
                    </Button>
                  )}
                  <Button
                    variant="destructive"
                    size="sm"
                    disabled={busy || item.status === 'running'}
                    onClick={async () => {
                      const ok = await confirm({
                        title: `Delete import ${item.id}?`,
                        description:
                          'This removes the local library copy of these imported chats. Source chats that were removed cannot be restored.',
                        detailNote: `Import: ${item.id}`,
                        confirmLabel: 'Delete import',
                        destructive: true,
                      });
                      if (ok) deleteMutation.mutate(item.id);
                    }}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>Delete</span>
                  </Button>
                </div>
              </div>

              {expanded && (
                <div className="space-y-2 border-t border-[var(--cv-border)] pt-2.5">
                  {fileEntries.length > 0 && (
                    <div className="space-y-1">
                      <div className="text-[11px] font-medium text-[var(--cv-ink-muted)]">
                        Imported files ({fileEntries.length})
                      </div>
                      <div className="max-h-56 divide-y divide-[var(--cv-border)] overflow-auto rounded-lg border border-[var(--cv-border)] bg-[var(--cv-surface-tonal)]/30">
                        {fileEntries.map((entry, index) => (
                          <div key={`${entry.sessionId}-${index}`} className="px-3 py-2 text-xs">
                            <div className="truncate font-medium text-[var(--cv-ink)]">
                              {entry.title || entry.sessionId || 'session'}
                            </div>
                            {entry.sourcePath && (
                              <div className="truncate font-mono text-[10px] text-[var(--cv-ink-muted)]">
                                {entry.sourcePath}
                              </div>
                            )}
                            {entry.title && entry.sessionId && (
                              <div className="truncate font-mono text-[10px] text-[var(--cv-ink-subtle)]">
                                {entry.sessionId}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                  {item.error != null && (
                    <div className="space-y-1">
                      <div className="text-[11px] font-medium text-[var(--cv-danger)]">Error</div>
                      {typeof item.error === 'string' ? (
                        <div className="whitespace-pre-wrap break-words rounded-lg border border-[var(--cv-danger)]/40 bg-[var(--cv-danger-bg)] px-3 py-2 text-xs text-[var(--cv-danger)]">
                          {item.error}
                        </div>
                      ) : (
                        <JsonBlock value={item.error} />
                      )}
                    </div>
                  )}
                  {item.options != null && <JsonBlock value={item.options} label="Options" />}
                  {item.result != null && <JsonBlock value={item.result} label="Result" />}
                  {item.error == null && item.result == null && item.options == null && (
                    <div className="text-xs text-[var(--cv-ink-muted)]">No details recorded.</div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </SectionCard>
  );
}
