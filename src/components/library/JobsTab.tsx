import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CheckCircle2,
  Info,
  RotateCcw,
  Square,
  XCircle,
} from 'lucide-react';
import { cancelJob, getJobs, jobsEventsUrl, retryJob, settleJob } from '../../api/client';
import type { JobRecord } from '../../types';
import { formatShortDate } from '../../utils/format';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { useAppController } from '../../state/app-controller';
import { errorMessage, Notice, SectionCard } from './shared';

type JobsTabId = 'active' | 'completed' | 'issues';

function isActiveJob(job: JobRecord): boolean {
  return job.status === 'queued' || job.status === 'running';
}

function isIssueJob(job: JobRecord): boolean {
  return job.status === 'failed' || job.status === 'stalled';
}

function isUnsettledJob(job: JobRecord): boolean {
  return isIssueJob(job) && !job.settledAt;
}

function isFinishedJob(job: JobRecord): boolean {
  return job.status === 'completed' || job.status === 'canceled';
}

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
  onSettle,
  busy,
}: {
  job: JobRecord;
  onCancel: (job: JobRecord) => void;
  onRetry: (job: JobRecord) => void;
  onSettle: (job: JobRecord) => void;
  busy: boolean;
}) {
  const active = job.status === 'queued' || job.status === 'running';
  const completed = job.status === 'completed';
  const total = Number(job.total) || 0;
  const progress = Number(job.progress) || 0;
  const pct = completed
    ? 100
    : total > 0
      ? Math.min(100, Math.round((progress / total) * 100))
      : active
        ? 5
        : 0;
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
  const issue = job.status === 'failed' || job.status === 'stalled';
  const unsettled = issue && !job.settledAt;
  return (
    <div className="rounded-xl border border-[var(--cv-border)] bg-[var(--cv-surface-tonal)]/30 p-4 space-y-2.5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className={`font-mono text-xs font-semibold ${statusColor(job.status)}`}>
              {job.status}
            </span>
            {issue && job.settledAt && (
              <span className="rounded bg-[var(--cv-surface-tonal)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--cv-ink-muted)]">
                settled
              </span>
            )}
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
          {unsettled && (
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => onSettle(job)}
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              <span>Settle</span>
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
            {completed
              ? total > 0
                ? `${total} / ${total}`
                : 'Completed'
              : `${progress} / ${total || '?'}`}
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
  const [tab, setTab] = useState<JobsTabId | null>(null);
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

  const settleMutation = useMutation({
    mutationFn: (id: string) => settleJob(id),
    onSuccess: async () => {
      await queryClient.invalidateQueries();
    },
  });

  const jobs = jobsQuery.data ?? [];
  const busy =
    cancelMutation.isPending || retryMutation.isPending || settleMutation.isPending;
  const activeJobs = jobs.filter(isActiveJob);
  const finishedJobs = jobs.filter(isFinishedJob);
  const issueJobs = jobs.filter(isIssueJob);
  const unsettledJobs = jobs.filter(isUnsettledJob);
  const effectiveTab: JobsTabId = tab ?? (unsettledJobs.length > 0 ? 'issues' : 'active');
  const visibleJobs =
    effectiveTab === 'active'
      ? activeJobs
      : effectiveTab === 'completed'
        ? finishedJobs
        : issueJobs;
  const tabs: { id: JobsTabId; label: string; count: number }[] = [
    { id: 'active', label: 'In progress', count: activeJobs.length },
    { id: 'completed', label: 'Completed', count: finishedJobs.length },
    { id: 'issues', label: 'Stalled / Errors', count: issueJobs.length },
  ];

  return (
    <div className="space-y-4">
      <SectionCard
        title={
          <span className="inline-flex items-center gap-1.5">
            <span>Jobs</span>
            <TooltipProvider>
              <Tooltip>
                <TooltipTrigger
                  type="button"
                  aria-label="About jobs"
                  className="inline-flex cursor-help items-center text-[var(--cv-ink-muted)]"
                >
                  <Info className="h-3.5 w-3.5" />
                </TooltipTrigger>
                <TooltipContent>
                  Imports, exports, cleanup/pruning, deletes and move/evict run one at a time
                  from the SQLite background queue with live progress.
                </TooltipContent>
              </Tooltip>
            </TooltipProvider>
          </span>
        }
        actions={
          <Button variant="outline" size="sm" onClick={() => jobsQuery.refetch()}>
            Refresh
          </Button>
        }
      >
        {jobsQuery.isLoading && <Notice kind="info">Loading jobs…</Notice>}
        {jobsQuery.error && <Notice>{errorMessage(jobsQuery.error)}</Notice>}
        {cancelMutation.error && <Notice>{errorMessage(cancelMutation.error)}</Notice>}
        {retryMutation.error && <Notice>{errorMessage(retryMutation.error)}</Notice>}
        {settleMutation.error && <Notice>{errorMessage(settleMutation.error)}</Notice>}

        {!jobsQuery.isLoading && jobs.length === 0 && (
          <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-[var(--cv-border-strong)] px-6 py-10 text-center">
            <XCircle className="mb-2 h-5 w-5 text-[var(--cv-ink-muted)]" />
            <div className="text-sm font-medium text-[var(--cv-ink)]">No jobs yet</div>
            <div className="mt-1 text-xs text-[var(--cv-ink-muted)]">
              Background imports and Move/Evict runs will appear here.
            </div>
          </div>
        )}

        {jobs.length > 0 && (
          <div
            role="tablist"
            aria-label="Job filters"
            data-testid="jobs-tabs"
            className="flex flex-wrap items-center gap-1 border-b border-[var(--cv-border)] pb-2"
          >
            {tabs.map((item) => {
              const active = effectiveTab === item.id;
              const hasIssues = item.id === 'issues' && unsettledJobs.length > 0;
              return (
                <Button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  data-testid={`jobs-tab-${item.id}`}
                  variant="ghost"
                  size="sm"
                  onClick={() => setTab(item.id)}
                  className={`gap-1.5 px-3 py-1.5 ${
                    active
                      ? hasIssues
                        ? 'bg-[var(--cv-danger-bg)] text-[var(--cv-danger)]'
                        : 'bg-[var(--cv-accent-container)] text-[var(--cv-accent-ink)]'
                      : hasIssues
                        ? 'text-[var(--cv-danger)] hover:bg-[var(--cv-danger-bg)]'
                        : 'text-[var(--cv-ink-muted)] hover:bg-[var(--cv-surface-tonal)] hover:text-[var(--cv-ink)]'
                  }`}
                >
                  <span>{item.label}</span>
                  <span className="tabular-nums">{item.count}</span>
                </Button>
              );
            })}
          </div>
        )}

        {jobs.length > 0 && visibleJobs.length === 0 && (
          <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-[var(--cv-border-strong)] px-6 py-10 text-center">
            <CheckCircle2 className="mb-2 h-5 w-5 text-[var(--cv-ink-muted)]" />
            <div className="text-sm font-medium text-[var(--cv-ink)]">
              {effectiveTab === 'active'
                ? 'No jobs in progress'
                : effectiveTab === 'completed'
                  ? 'No completed jobs'
                  : 'No stalled or failed jobs'}
            </div>
          </div>
        )}

        <div className="space-y-3">
          {visibleJobs.map((job) => (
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
              onSettle={(target) => settleMutation.mutate(target.id)}
            />
          ))}
        </div>
      </SectionCard>
    </div>
  );
}
