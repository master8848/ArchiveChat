import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, ChevronRight, Inbox, RotateCcw, Trash2 } from 'lucide-react';
import { deleteImport, getImports, retryImport } from '../../api/library';
import type { ImportRecord, ImportStatus } from '../../types/library';
import { formatShortDate } from '../../utils/format';
import { Button } from '@/components/ui/button';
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

export function ImportHistoryPanel() {
  const queryClient = useQueryClient();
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
    mutationFn: (item: ImportRecord) => {
      if (item.mode === 'clear') {
        const ok = window.confirm(
          `Retry failed chats for import ${item.id}?\n\nThis import is set to remove imported chats from the vendor source. Retried chats that import successfully will also be permanently removed from the source. No backup is kept.`,
        );
        if (!ok) return Promise.resolve(null);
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
        <Button variant="outline" size="sm" onClick={() => importsQuery.refetch()}>
          Refresh
        </Button>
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
                    <span className="truncate font-mono text-xs font-semibold text-[var(--cv-ink)]">
                      {item.vendor || item.sourceId || 'vendor'}
                    </span>
                    <span
                      className={`rounded px-1.5 py-0.5 font-mono text-[10px] uppercase ${statusStyle(item.status)}`}
                    >
                      {item.status}
                    </span>
                    <span className="rounded bg-[var(--cv-surface-tonal)] px-1.5 py-0.5 text-[10px] text-[var(--cv-ink-muted)]">
                      {modeLabel(item.mode)}
                    </span>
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
                    onClick={() => {
                      const ok = window.confirm(
                        `Delete import ${item.id}?\n\nThis removes the local library copy of these imported chats. Source chats that were removed cannot be restored.`
                      );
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
