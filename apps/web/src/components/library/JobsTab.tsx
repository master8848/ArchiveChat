import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronRight,
  Info,
  Loader2,
  X,
  XCircle,
} from 'lucide-react';
import { cancelJob, getJobs, jobsEventsUrl, retryJob, settleJob } from '../../api/client';
import type { JobRecord } from '../../types';
import { formatShortDate } from '../../utils/format';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { useAppController } from '../../state/app-controller';
import { errorMessage, Notice, SectionCard } from './shared';

type JobsTabId = 'all' | 'active' | 'completed' | 'issues';

const RETRYABLE_JOB_TYPES = new Set([
  'import-vendor',
  'prune-parts',
  'delete-session',
  'delete-sessions',
  'delete-message',
  'delete-provider',
  'delete-list',
  'import-archive',
  'export-library',
  'export-session',
]);

const GENERIC_JOB_MESSAGES = new Set(['Completed', 'Running', 'Queued']);

const JOB_TYPE_LABELS: Record<string, string> = {
  'prune-parts': 'Prune parts',
  'import-vendor': 'Import chats',
  'import-archive': 'Import archive',
  'export-library': 'Export library',
  'export-session': 'Export chat',
  'delete-session': 'Delete chat',
  'delete-sessions': 'Delete chats',
  'delete-message': 'Delete message',
  'delete-provider': 'Delete provider data',
  'delete-list': 'Delete list',
};

type JobTone = 'run' | 'done' | 'fail' | 'warn' | 'idle';

function isActiveJob(job: JobRecord): boolean {
  return job.status === 'queued' || job.status === 'running';
}

function isIssueJob(job: JobRecord): boolean {
  return job.status === 'failed' || job.status === 'stalled';
}

function isUnsettledJob(job: JobRecord): boolean {
  return isIssueJob(job) && !job.settledAt;
}

function jobTone(status: string): JobTone {
  switch (status) {
    case 'running':
    case 'queued':
      return 'run';
    case 'completed':
      return 'done';
    case 'failed':
      return 'fail';
    case 'stalled':
      return 'warn';
    default:
      return 'idle';
  }
}

function jobTypeLabel(type: string): string {
  const known = JOB_TYPE_LABELS[type];
  if (known) return known;
  return type.replace(/[-_]+/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
}

function formatCount(value: number): string {
  return value.toLocaleString('en-US');
}

function jobTimestamp(job: JobRecord): number {
  const iso = job.createdAt ?? job.startedAt ?? job.updatedAt;
  if (!iso) return 0;
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : 0;
}

function dayLabelFor(day: Date): string {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  if (day.getTime() === today.getTime()) return 'Today';
  if (day.getTime() === yesterday.getTime()) return 'Yesterday';
  if (day.getFullYear() === today.getFullYear()) {
    return day.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  }
  return formatShortDate(day.toISOString());
}

interface JobDayGroup {
  key: string;
  label: string;
  isToday: boolean;
  jobs: JobRecord[];
}

function groupJobsByDay(jobs: JobRecord[]): JobDayGroup[] {
  const sorted = [...jobs].sort((a, b) => jobTimestamp(b) - jobTimestamp(a));
  const groups: JobDayGroup[] = [];
  const byKey = new Map<string, JobDayGroup>();
  for (const job of sorted) {
    const timestamp = jobTimestamp(job);
    let key: string;
    let label: string;
    let isToday = false;
    if (!timestamp) {
      key = 'undated';
      label = 'Undated';
    } else {
      const date = new Date(timestamp);
      const day = new Date(date.getFullYear(), date.getMonth(), date.getDate());
      key = `${day.getFullYear()}-${day.getMonth() + 1}-${day.getDate()}`;
      label = dayLabelFor(day);
      isToday = label === 'Today';
    }
    let group = byKey.get(key);
    if (!group) {
      group = { key, label, isToday, jobs: [] };
      byKey.set(key, group);
      groups.push(group);
    }
    group.jobs.push(job);
  }
  return groups;
}

function statusTileClasses(tone: JobTone): string {
  switch (tone) {
    case 'run':
      return 'bg-[var(--cv-accent-container)] text-[var(--cv-accent-ink)]';
    case 'done':
      return 'bg-[var(--cv-live-bg)] text-[var(--cv-live)]';
    case 'fail':
      return 'bg-[var(--cv-danger-bg)] text-[var(--cv-danger)]';
    case 'warn':
      return 'bg-[var(--cv-warn-bg)] text-[var(--cv-warn)]';
    default:
      return 'bg-[var(--cv-surface-tonal)] text-[var(--cv-ink-subtle)]';
  }
}

function progressFillClasses(status: string): string {
  switch (status) {
    case 'completed':
      return 'bg-[var(--cv-live)]';
    case 'failed':
      return 'bg-[var(--cv-danger)]';
    case 'stalled':
      return 'bg-[var(--cv-warn)]';
    case 'canceled':
      return 'bg-[var(--cv-ink-subtle)]';
    default:
      return 'bg-[var(--cv-accent)]';
  }
}

function StatusTile({ status }: { status: string }) {
  const tone = jobTone(status);
  return (
    <div
      className={`flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-md ${statusTileClasses(tone)}`}
    >
      {tone === 'run' ? (
        <Loader2 className="h-3 w-3 animate-spin" />
      ) : tone === 'done' ? (
        <Check className="h-3 w-3" />
      ) : tone === 'warn' ? (
        <AlertTriangle className="h-3 w-3" />
      ) : (
        <X className="h-3 w-3" />
      )}
    </div>
  );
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
  const active = isActiveJob(job);
  const completed = job.status === 'completed';
  const canRetry =
    !active && (isIssueJob(job) || job.status === 'canceled') && RETRYABLE_JOB_TYPES.has(job.type);
  const unsettled = isUnsettledJob(job);
  const total = Number(job.total) || 0;
  const progress = Number(job.progress) || 0;
  const pct = completed
    ? 100
    : total > 0
      ? Math.min(100, Math.round((progress / total) * 100))
      : active
        ? 5
        : 0;
  const countText = completed
    ? total > 0
      ? `${formatCount(total)} / ${formatCount(total)}`
      : 'Completed'
    : total > 0 || progress > 0
      ? `${formatCount(progress)} / ${total > 0 ? formatCount(total) : '?'}`
      : '';
  const title = jobTypeLabel(job.type);
  const errorText = job.error?.trim();
  const messageText = job.message?.trim() ?? '';
  const detail = errorText || (GENERIC_JOB_MESSAGES.has(messageText) ? '' : messageText);
  const timeline = [
    job.id,
    job.createdAt ? `created ${formatShortDate(job.createdAt)}` : '',
    job.completedAt ? `completed ${formatShortDate(job.completedAt)}` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <div
      data-testid={`jobs-row-${job.id}`}
      title={timeline}
      className="grid grid-cols-[22px_minmax(0,1fr)_auto] items-center gap-x-2.5 px-3 py-1.5 sm:grid-cols-[22px_minmax(0,1fr)_minmax(56px,auto)_58px_82px]"
    >
      <StatusTile status={job.status} />
      <div className="flex min-w-0 items-baseline gap-1.5">
        <span className="truncate font-display text-[13px] font-semibold text-[var(--cv-ink)]">
          {title}
        </span>
        {detail && (
          <>
            <span className="shrink-0 text-[10.5px] text-[var(--cv-ink-subtle)]">·</span>
            <span
              className={`min-w-0 flex-1 truncate text-[11.5px] ${
                errorText ? 'text-[var(--cv-danger)]' : 'text-[var(--cv-ink-muted)]'
              }`}
            >
              {detail}
            </span>
          </>
        )}
      </div>
      <div className="flex items-center justify-end gap-1">
        {active && (
          <Button
            variant="ghost"
            size="xs"
            disabled={busy}
            onClick={() => onCancel(job)}
            className="h-6 px-2 text-[10.5px] text-[var(--cv-danger)] hover:bg-[var(--cv-danger-bg)] hover:text-[var(--cv-danger)]"
          >
            Stop
          </Button>
        )}
        {unsettled && (
          <Button
            variant="ghost"
            size="xs"
            disabled={busy}
            onClick={() => onSettle(job)}
            className="h-6 px-2 text-[10.5px] text-[var(--cv-ink-muted)] hover:bg-[var(--cv-surface-tonal)] hover:text-[var(--cv-ink)]"
          >
            Settle
          </Button>
        )}
        {canRetry && (
          <Button
            variant="ghost"
            size="xs"
            disabled={busy}
            onClick={() => onRetry(job)}
            className="h-6 px-2 text-[10.5px] text-[var(--cv-ink-muted)] hover:bg-[var(--cv-surface-tonal)] hover:text-[var(--cv-ink)]"
          >
            Retry
          </Button>
        )}
      </div>
      <div className="hidden h-1 w-full overflow-hidden rounded-full bg-[var(--cv-surface-tonal)] sm:block">
        <div
          className={`h-full rounded-full ${progressFillClasses(job.status)}`}
          style={{ width: `${pct}%` }}
        />
      </div>
      <span className="hidden text-right font-mono text-[10.5px] tabular-nums whitespace-nowrap text-[var(--cv-ink-subtle)] sm:block">
        {countText}
      </span>
    </div>
  );
}

export function JobsTab() {
  const queryClient = useQueryClient();
  const { confirm } = useAppController();
  const [tab, setTab] = useState<JobsTabId | null>(null);
  const [dayOverrides, setDayOverrides] = useState<Record<string, boolean>>({});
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
  const finishedJobs = jobs.filter(
    (job) => job.status === 'completed' || job.status === 'canceled'
  );
  const issueJobs = jobs.filter(isIssueJob);
  const unsettledJobs = jobs.filter(isUnsettledJob);
  const effectiveTab: JobsTabId =
    tab ?? (unsettledJobs.length > 0 ? 'issues' : 'all');
  const visibleJobs =
    effectiveTab === 'all'
      ? jobs
      : effectiveTab === 'active'
        ? activeJobs
        : effectiveTab === 'completed'
          ? finishedJobs
          : issueJobs;
  const tabs: { id: JobsTabId; label: string; count: number }[] = [
    { id: 'all', label: 'All', count: jobs.length },
    { id: 'active', label: 'In progress', count: activeJobs.length },
    { id: 'completed', label: 'Completed', count: finishedJobs.length },
    { id: 'issues', label: 'Stalled / Errors', count: issueJobs.length },
  ];
  const groups = groupJobsByDay(visibleJobs);
  const defaultOpenDays = new Set<string>();
  if (groups[0]) defaultOpenDays.add(groups[0].key);
  for (const group of groups) {
    if (group.jobs.some((job) => isActiveJob(job) || isUnsettledJob(job))) {
      defaultOpenDays.add(group.key);
    }
  }
  const isDayOpen = (key: string) => dayOverrides[key] ?? defaultOpenDays.has(key);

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
                  Imports, exports, pruning and deletes run one at a time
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
              Background imports, exports, pruning and deletes will appear here.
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
                  : effectiveTab === 'issues'
                    ? 'No stalled or failed jobs'
                    : 'No jobs yet'}
            </div>
          </div>
        )}

        {groups.length > 0 && (
          <div className="overflow-hidden">
            {groups.map((group) => {
              const open = isDayOpen(group.key);
              return (
                <details
                  key={group.key}
                  open={open}
                  data-testid={`jobs-day-${group.key}`}
                  onToggle={(event) => {
                    const next = event.currentTarget.open;
                    if (next !== open) {
                      setDayOverrides((prev) => ({ ...prev, [group.key]: next }));
                    }
                  }}
                  className="group/day border-t border-t-[color-mix(in_srgb,var(--cv-border)_60%,transparent)] first:border-t-0"
                >
                  <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2 select-none [&::-webkit-details-marker]:hidden">
                    <ChevronRight className="h-3 w-3 shrink-0 text-[var(--cv-ink-subtle)] transition-transform duration-150 group-open/day:rotate-90" />
                    <span
                      className={`font-mono text-[10px] tracking-[0.07em] uppercase ${
                        group.isToday
                          ? 'font-semibold text-[var(--cv-ink-muted)]'
                          : 'text-[var(--cv-ink-subtle)]'
                      }`}
                    >
                      {group.label}
                    </span>
                    <span className="ml-auto font-mono text-[10px] whitespace-nowrap text-[var(--cv-ink-subtle)] opacity-75">
                      {group.jobs.length} {group.jobs.length === 1 ? 'job' : 'jobs'}
                    </span>
                  </summary>
                  <div className="divide-y divide-[color-mix(in_srgb,var(--cv-border)_55%,transparent)]">
                    {group.jobs.map((job) => (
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
                </details>
              );
            })}
          </div>
        )}
      </SectionCard>
    </div>
  );
}
