import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Activity, Upload } from 'lucide-react';
import type { BatchSummary } from '../../types/vault';
import { getJobs } from '../../api/client';
import { Button } from '../ui/button';
import { TooltipHint } from '../ui/tooltip';
import { ImportHistoryPanel } from '../library/ImportHistoryPanel';
import { JobsTab } from '../library/JobsTab';
import { VendorImportPanel } from '../library/VendorImportPanel';

type LibraryTab = 'import' | 'jobs';

const TABS: {
  id: LibraryTab;
  label: string;
  icon: typeof Upload;
}[] = [
  { id: 'import', label: 'Import', icon: Upload },
  { id: 'jobs', label: 'Jobs', icon: Activity },
];

export function ImportScreen({
  tab = 'import',
  onTabChange,
  onFilterImport,
}: {
  tab?: LibraryTab;
  onTabChange?: (tab: LibraryTab) => void;
  batchesCount?: number;
  onRunMockImport?: (batch: BatchSummary) => void;
  onFilterImport?: (importId: string) => void;
}) {
  const [showHistory, setShowHistory] = useState(false);
  const jobsQuery = useQuery({ queryKey: ['jobs'], queryFn: getJobs });
  const unsettledCount = (jobsQuery.data ?? []).filter(
    (job) => (job.status === 'failed' || job.status === 'stalled') && !job.settledAt
  ).length;

  return (
    <div className="mx-auto w-full max-w-[980px] space-y-5 p-6">
      <div className="space-y-1">
        <h2 className="font-display text-lg font-semibold text-[var(--cv-ink)]">
          Library &amp; Import
        </h2>
      </div>

      <div
        role="tablist"
        aria-label="Library sections"
        data-testid="library-tabs"
        className="flex flex-wrap items-center gap-1 border-b border-[var(--cv-border)] pb-2"
      >
        {TABS.map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <Button
              key={item.id}
              type="button"
              role="tab"
              id={`library-tab-${item.id}`}
              aria-selected={active}
              aria-controls={`library-panel-${item.id}`}
              data-testid={`library-tab-${item.id}`}
              onClick={() => onTabChange?.(item.id)}
              variant="ghost"
              size="sm"
              className={`gap-1.5 px-3 py-1.5 ${
                active
                  ? 'bg-[var(--cv-accent-container)] text-[var(--cv-accent-ink)]'
                  : 'text-[var(--cv-ink-muted)] hover:bg-[var(--cv-surface-tonal)] hover:text-[var(--cv-ink)]'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{item.label}</span>
              {item.id === 'jobs' && unsettledCount > 0 && (
                <TooltipHint
                  content={`${unsettledCount} unsettled ${unsettledCount === 1 ? 'job' : 'jobs'}`}
                >
                <span
                  data-testid="jobs-unsettled-badge"
                  className="ml-0.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-[var(--cv-danger)] px-1 text-[10px] font-semibold tabular-nums text-white"
                >
                  {unsettledCount}
                </span>
                </TooltipHint>
              )}
            </Button>
          );
        })}
      </div>

      <div
        role="tabpanel"
        id={`library-panel-${tab}`}
        aria-labelledby={`library-tab-${tab}`}
      >
        {tab === 'import' &&
          (showHistory ? (
            <ImportHistoryPanel
              onFilterImport={onFilterImport}
              onBack={() => setShowHistory(false)}
            />
          ) : (
            <VendorImportPanel onOpenHistory={() => setShowHistory(true)} />
          ))}
        {tab === 'jobs' && <JobsTab />}
      </div>
    </div>
  );
}
