import { useEffect } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Play, RotateCcw, Square, XCircle } from 'lucide-react';
import { cancelJob, getJobs, jobsEventsUrl, retryJob } from '../../api/client';
import type { JobRecord } from '../../types';
import { formatShortDate } from '../../utils/format';
import { Button } from '@/components/ui/button';
import { useAppController } from '../../state/app-controller';
import { errorMessage, Notice, SectionCard } from './shared';

function statusColor(status: string): string {
  switch (status) {
    case 'completed':
      return 'text-[var(--cv-live)]';
    case 'failed':
      return 'text-[var(--cv-danger)]';
    case 'stalled':
      return 'text-[var(--cv-warn)]';
    case 'running':
    case 'queued':
      return 'text-[var(--cv-accent)]';
    default:
      return 'text-[var(--cv-ink-muted)]';
  }
}

function JobRow({
  job,
  onCancel,
  onRetry,
  busy,
}: {
  job: JobRecord;
  onCancel: (job: JobRecord) => void;
  onRetry: (job: JobRecord) => void;
  busy: boolean;
}) {
  const active = job.status === 'queued' || job.status === 'running';
  const total = Number(job.total) || 0;
  const progress = Number(job.progress) || 0;
  const pct = total > 0 ? Math.min(100, Math.round((progress / total) * 100)) : active ? 5 : 0;
  const canRetry =
    !active &&
    (job.status === 'failed' || job.status === 'canceled' || job.status === 'stalled') &&
    [
      'move-evict',
      'collection-policy',
      'import-vendor',
      'prune-parts',
      'cleanup-apply',
      'delete-session',
      'delete-sessions',
      'delete-message',
      'delete-provider',
      'delete-list',
      'delete-pack',
      'delete-import',
      'import-archive',
      'export-library',
      'export-session',
    ].includes(job.type);
  return (
    <div className="rounded-xl border border-[var(--cv-border)] bg-[var(--cv-surface-tonal)]/30 p-4 space-y-2.5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className={`font-mono text-xs font-semibold ${statusColor(job.status)}`}>
              {job.status}
            </span>
            <span className="rounded bg-[var(--cv-surface-tonal)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--cv-ink-muted)]">
              {job.type}
            </span>
            <span className="truncate font-mono text-[10px] text-[var(--cv-ink-subtle)]">
              {job.id}
            </span>
          </div>
          <div className="mt-1 text-xs text-[var(--cv-ink)] break-words">
            {job.message || job.error || job.type}
          </div>
          {job.error && job.message && (
            <div className="mt-1 text-xs text-[var(--cv-danger)] break-words">{job.error}</div>
          )}
          <div className="mt-1 text-[10px] text-[var(--cv-ink-subtle)] tabular-nums">
            {job.createdAt ? `created ${formatShortDate(job.createdAt)}` : ''}
            {job.completedAt ? ` · completed ${formatShortDate(job.completedAt)}` : ''}
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          {active && (
            <Button
              variant="destructive"
              size="sm"
              disabled={busy}
              onClick={() => onCancel(job)}
            >
              <Square className="h-3 w-3" />
              <span>Cancel</span>
            </Button>
          )}
          {canRetry && (
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => onRetry(job)}
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Retry</span>
            </Button>
          )}
        </div>
      </div>
      <div className="space-y-1">
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--cv-surface-tonal)]">
          <div
            className={`h-full rounded-full ${
              job.status === 'failed'
                ? 'bg-[var(--cv-danger)]'
                : job.status === 'stalled'
                  ? 'bg-[var(--cv-warn)]'
                : job.status === 'completed'
                  ? 'bg-[var(--cv-live)]'
                  : 'bg-[var(--cv-accent)]'
            }`}
            style={{ width: `${pct}%` }}
          />
        </div>
        <div className="flex items-center justify-between font-mono text-[10px] tabular-nums text-[var(--cv-ink-subtle)]">
          <span>
            {progress} / {total || '?'}
          </span>
          <span>{pct}%</span>
        </div>
      </div>
    </div>
  );
}

export function JobsTab() {
  const queryClient = useQueryClient();
  const { confirm } = useAppController();
  const jobsQuery = useQuery({
    queryKey: ['jobs'],
    queryFn: getJobs,
    refetchInterval: (query) => {
      const data = query.state.data;
      const active = Array.isArray(data)
        ? data.some((job) => job.status === 'queued' || job.status === 'running')
        : false;
      return active ? 1500 : false;
    },
  });

  useEffect(() => {
    if (typeof EventSource === 'undefined') return;
    let source: EventSource | null = null;
    try {
      source = new EventSource(jobsEventsUrl());
      source.onmessage = () => {
        void queryClient.invalidateQueries({ queryKey: ['jobs'] });
      };
      source.addEventListener('job', () => {
        void queryClient.invalidateQueries({ queryKey: ['jobs'] });
      });
      source.onerror = () => {
        /* polling remains active for running jobs */
      };
    } catch {
      source = null;
    }
    return () => {
      source?.close();
    };
  }, [queryClient]);

  const cancelMutation = useMutation({
    mutationFn: (id: string) => cancelJob(id),
    onSuccess: async () => {
      await queryClient.invalidateQueries();
    },
  });

  const retryMutation = useMutation({
    mutationFn: (id: string) => retryJob(id),
    onSuccess: async () => {
      await queryClient.invalidateQueries();
    },
  });

  const jobs = jobsQuery.data ?? [];
  const busy = cancelMutation.isPending || retryMutation.isPending;
  const activeCount = jobs.filter(
    (job) => job.status === 'queued' || job.status === 'running'
  ).length;

  return (
    <div className="space-y-4">
      <SectionCard
        title="Jobs"
        description="Imports, exports, cleanup/pruning, deletes and move/evict run one at a time from the SQLite background queue with live progress."
        actions={
          <Button variant="outline" size="sm" onClick={() => jobsQuery.refetch()}>
            Refresh
          </Button>
        }
      >
        <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--cv-ink-muted)]">
          <span className="inline-flex items-center gap-1.5">
            <Play className="h-3.5 w-3.5 text-[var(--cv-accent)]" />
            <span className="tabular-nums">{activeCount} active</span>
          </span>
          <span>·</span>
          <span className="tabular-nums">{jobs.length} total</span>
        </div>

        {jobsQuery.isLoading && <Notice kind="info">Loading jobs…</Notice>}
        {jobsQuery.error && <Notice>{errorMessage(jobsQuery.error)}</Notice>}
        {cancelMutation.error && <Notice>{errorMessage(cancelMutation.error)}</Notice>}
        {retryMutation.error && <Notice>{errorMessage(retryMutation.error)}</Notice>}

        {!jobsQuery.isLoading && jobs.length === 0 && (
          <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-[var(--cv-border-strong)] px-6 py-10 text-center">
            <XCircle className="mb-2 h-5 w-5 text-[var(--cv-ink-muted)]" />
            <div className="text-sm font-medium text-[var(--cv-ink)]">No jobs yet</div>
            <div className="mt-1 text-xs text-[var(--cv-ink-muted)]">
              Background imports and Move/Evict runs will appear here.
            </div>
          </div>
        )}

        <div className="space-y-3">
          {jobs.map((job) => (
            <JobRow
              key={job.id}
              job={job}
              busy={busy}
              onCancel={async (target) => {
                const ok = await confirm({
                  title: 'Cancel job?',
                  description: `Cancel job ${target.id}? Any work already completed is kept.`,
                  detailNote: `Job: ${target.id}`,
                  confirmLabel: 'Cancel job',
                  destructive: true,
                });
                if (ok) cancelMutation.mutate(target.id);
              }}
              onRetry={(target) => retryMutation.mutate(target.id)}
            />
          ))}
        </div>
      </SectionCard>
    </div>
  );
}
