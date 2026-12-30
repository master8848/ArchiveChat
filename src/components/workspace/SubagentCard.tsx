import { ChevronRight, GitBranch } from 'lucide-react';
import { formatShortDate } from '../../utils/format';
import type { SubagentTarget } from './types';
import { TooltipHint } from '../ui/tooltip';

interface SubagentCardProps {
  target: SubagentTarget;
  timestamp?: string;
  onOpen?: (target: SubagentTarget) => void;
  highlighted?: boolean;
  testIdPrefix?: string;
  className?: string;
}

export function SubagentCard({
  target,
  timestamp,
  onOpen,
  highlighted = false,
  testIdPrefix = 'subagent-card',
  className = '',
}: SubagentCardProps) {
  const title = target.title?.trim() || 'Subagent';
  const summary = target.summary?.trim();

  return (
    <TooltipHint content={`Open subagent: ${title}`}>
    <button
      type="button"
      onClick={() => onOpen?.(target)}
      data-testid={`${testIdPrefix}-${target.sessionId}`}
      aria-label={`Open subagent ${title}`}
      className={`group/subagent flex w-full items-center gap-3 rounded-xl border border-[var(--cv-border)] bg-[var(--cv-surface-tonal)] px-3.5 py-3 text-left transition-colors hover:border-[var(--cv-accent-border)] hover:bg-[var(--cv-surface-hover)] ${
        highlighted ? 'ring-2 ring-[var(--cv-accent)] ring-offset-2 ring-offset-[var(--cv-surface)]' : ''
      } ${className}`}
    >
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--cv-border)] bg-[var(--cv-surface)] text-[var(--cv-accent-ink)]">
        <GitBranch className="h-4 w-4" aria-hidden="true" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-display text-sm font-semibold text-[var(--cv-ink)] group-hover/subagent:text-[var(--cv-accent-ink)]">
          {title}
        </span>
        {summary ? (
          <span className="mt-0.5 block truncate text-xs text-[var(--cv-ink-muted)]">
            {summary}
          </span>
        ) : null}
        <span className="mt-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[11px] text-[var(--cv-ink-subtle)]">
          <span>Subagent run</span>
          {timestamp ? <span>· {formatShortDate(timestamp)}</span> : null}
          <span className="truncate">· {target.sessionId}</span>
        </span>
      </span>
      <span className="flex shrink-0 items-center gap-1 text-[11px] font-medium text-[var(--cv-ink-muted)] group-hover/subagent:text-[var(--cv-accent-ink)]">
        <span>Open</span>
        <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
      </span>
    </button>
    </TooltipHint>
  );
}
