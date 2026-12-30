import { useQuery } from '@tanstack/react-query';
import { ShieldCheck } from 'lucide-react';
import { getAudits } from '../../api/client';
import { formatShortDate } from '../../utils/format';
import { btnSecondary, errorMessage, JsonBlock, Notice, SectionCard } from './shared';

export function AuditsTab() {
  const auditsQuery = useQuery({ queryKey: ['audits'], queryFn: getAudits });
  const audits = auditsQuery.data ?? [];

  return (
    <div className="space-y-4">
      <SectionCard
        title="Eviction audits"
        description="Verified Move/Evict runs record their backup packs, evicted session trees, and verification status here."
        actions={
          <button
            type="button"
            onClick={() => auditsQuery.refetch()}
            className={btnSecondary}
          >
            Refresh
          </button>
        }
      >
        {auditsQuery.isLoading && <Notice kind="info">Loading audits…</Notice>}
        {auditsQuery.error && <Notice>{errorMessage(auditsQuery.error)}</Notice>}

        {!auditsQuery.isLoading && audits.length === 0 && (
          <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-[var(--cv-border-strong)] px-6 py-10 text-center">
            <ShieldCheck className="mb-2 h-5 w-5 text-[var(--cv-ink-muted)]" />
            <div className="text-sm font-medium text-[var(--cv-ink)]">No audits yet</div>
            <div className="mt-1 text-xs text-[var(--cv-ink-muted)]">
              Moving or evicting sessions from a compatible vendor source creates an audit record.
            </div>
          </div>
        )}

        <div className="space-y-3">
          {audits.map((audit, index) => (
            <div
              key={audit.id || `${audit.createdAt || 'audit'}-${index}`}
              className="rounded-xl border border-[var(--cv-border)] bg-[var(--cv-surface-tonal)]/30 p-4 space-y-2"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs font-semibold text-[var(--cv-ink)]">
                    {audit.action || 'evict'}
                  </span>
                  {audit.status && (
                    <span className="rounded bg-[var(--cv-accent-container)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--cv-accent-ink)]">
                      {audit.status}
                    </span>
                  )}
                  {audit.targetPackId && (
                    <span className="font-mono text-[10px] text-[var(--cv-ink-subtle)]">
                      target pack: {audit.targetPackId}
                    </span>
                  )}
                </div>
                <span className="font-mono text-[11px] tabular-nums text-[var(--cv-ink-muted)]">
                  {audit.createdAt ? formatShortDate(audit.createdAt) : ''}
                </span>
              </div>
              <div className="font-mono text-[10px] text-[var(--cv-ink-subtle)]">
                {audit.id ? `${audit.id}` : ''}
                {audit.sourceId ? ` · source ${audit.sourceId}` : ''}
                {audit.sessionId ? ` · session ${audit.sessionId}` : ''}
              </div>
              <details className="text-xs text-[var(--cv-ink-muted)]">
                <summary className="cursor-pointer select-none hover:text-[var(--cv-ink)]">
                  Raw audit record
                </summary>
                <div className="mt-2">
                  <JsonBlock value={audit} />
                </div>
              </details>
            </div>
          ))}
        </div>
      </SectionCard>
    </div>
  );
}
