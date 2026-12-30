import type { ReactNode } from 'react';
import type { CleanupRules } from '../../types';

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function warningText(warning: unknown): string {
  if (!warning) return '';
  if (typeof warning === 'string') return warning;
  if (typeof warning === 'object') {
    const record = warning as Record<string, unknown>;
    const severity = record.severity ? `${String(record.severity)}: ` : '';
    const message = record.message ?? record.code ?? JSON.stringify(record);
    return `${severity}${String(message)}`;
  }
  return String(warning);
}

export interface RuleState {
  toolCalls: string;
  reasoning: string;
  collapseTranscript: boolean;
  dropEvents: boolean;
  gcUnreferenced: boolean;
}

export const DEFAULT_RULE_STATE: RuleState = {
  toolCalls: 'keep_full',
  reasoning: 'keep',
  collapseTranscript: true,
  dropEvents: true,
  gcUnreferenced: true,
};

export function toCleanupRules(state: RuleState): CleanupRules {
  return {
    toolCalls: state.toolCalls,
    reasoning: state.reasoning === 'drop' ? 'drop' : 'keep',
    subagents: {
      collapseTranscript: state.collapseTranscript,
      dropEvents: state.dropEvents,
      reasoning: state.reasoning === 'drop' ? 'drop' : 'keep',
    },
    assets: { gcUnreferenced: state.gcUnreferenced },
  };
}

export const inputClass =
  'h-8 rounded-lg border border-[var(--cv-border)] bg-[var(--cv-surface-tonal)] px-2.5 text-xs text-[var(--cv-ink)] focus:border-[var(--cv-accent)] focus:outline-none';

export const selectClass =
  'h-8 rounded-lg border border-[var(--cv-border)] bg-[var(--cv-surface-tonal)] px-2.5 text-xs text-[var(--cv-ink)] focus:border-[var(--cv-accent)] focus:outline-none';

export const btnPrimary =
  'inline-flex items-center justify-center gap-2 rounded-lg bg-[var(--cv-accent)] px-3.5 py-2 text-xs font-medium text-white hover:bg-[var(--cv-accent-hover)] disabled:opacity-45 disabled:cursor-not-allowed transition-colors cursor-pointer';

export const btnSecondary =
  'inline-flex items-center justify-center gap-2 rounded-lg border border-[var(--cv-border)] bg-[var(--cv-surface)] px-3 py-2 text-xs font-medium text-[var(--cv-ink)] hover:bg-[var(--cv-surface-tonal)] disabled:opacity-45 disabled:cursor-not-allowed transition-colors cursor-pointer';

export const btnDanger =
  'inline-flex items-center justify-center gap-2 rounded-lg bg-[var(--cv-danger)] px-3.5 py-2 text-xs font-medium text-white hover:opacity-90 disabled:opacity-45 disabled:cursor-not-allowed transition-colors cursor-pointer';

export function SectionCard({
  title,
  description,
  actions,
  children,
  className = '',
}: {
  title?: string;
  description?: string;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      className={`rounded-xl border border-[var(--cv-border)] bg-[var(--cv-surface)] p-5 space-y-4 ${className}`}
    >
      {(title || actions) && (
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            {title && (
              <h2 className="font-display text-base font-semibold text-[var(--cv-ink)]">
                {title}
              </h2>
            )}
            {description && (
              <p className="mt-0.5 text-xs text-[var(--cv-ink-muted)]">{description}</p>
            )}
          </div>
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </div>
      )}
      {children}
    </section>
  );
}

export function Notice({
  kind = 'error',
  children,
}: {
  kind?: 'error' | 'success' | 'info';
  children: ReactNode;
}) {
  const styles =
    kind === 'error'
      ? 'border-[var(--cv-danger)]/40 bg-[var(--cv-danger-bg)] text-[var(--cv-danger)]'
      : kind === 'success'
        ? 'border-[var(--cv-live)]/40 bg-[var(--cv-live)]/10 text-[var(--cv-live)]'
        : 'border-[var(--cv-border)] bg-[var(--cv-surface-tonal)] text-[var(--cv-ink-muted)]';
  return (
    <div
      role={kind === 'error' ? 'alert' : 'status'}
      className={`rounded-lg border px-3.5 py-2.5 text-xs whitespace-pre-wrap break-words ${styles}`}
    >
      {children}
    </div>
  );
}

export function JsonBlock({ value, label }: { value: unknown; label?: string }) {
  return (
    <div className="space-y-1">
      {label && (
        <div className="text-[11px] font-medium text-[var(--cv-ink-muted)]">{label}</div>
      )}
      <pre className="max-h-64 overflow-auto rounded-lg border border-[var(--cv-border)] bg-[var(--cv-surface-tonal)]/70 p-3 font-mono text-[11px] leading-relaxed text-[var(--cv-ink)]">
        {JSON.stringify(value, null, 2)}
      </pre>
    </div>
  );
}

export function RuleFields({
  state,
  patch,
}: {
  state: RuleState;
  patch: (patch: Partial<RuleState>) => void;
}) {
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <label className="space-y-1 text-xs">
        <span className="block font-medium text-[var(--cv-ink-muted)]">Tool calls</span>
        <select
          value={state.toolCalls}
          onChange={(e) => patch({ toolCalls: e.target.value })}
          className={`${selectClass} w-full`}
        >
          <option value="keep_full">Keep full</option>
          <option value="drop_output">Drop output</option>
          <option value="summary_only">Summary only</option>
          <option value="drop">Drop with placeholder</option>
        </select>
      </label>
      <label className="space-y-1 text-xs">
        <span className="block font-medium text-[var(--cv-ink-muted)]">Reasoning</span>
        <select
          value={state.reasoning}
          onChange={(e) => patch({ reasoning: e.target.value })}
          className={`${selectClass} w-full`}
        >
          <option value="keep">Keep</option>
          <option value="drop">Drop</option>
        </select>
      </label>
      <label className="flex items-center gap-2 text-xs text-[var(--cv-ink)]">
        <input
          type="checkbox"
          checked={state.collapseTranscript}
          onChange={(e) => patch({ collapseTranscript: e.target.checked })}
          className="h-3.5 w-3.5 rounded accent-[var(--cv-accent)]"
        />
        <span>Collapse subagent transcript</span>
      </label>
      <label className="flex items-center gap-2 text-xs text-[var(--cv-ink)]">
        <input
          type="checkbox"
          checked={state.dropEvents}
          onChange={(e) => patch({ dropEvents: e.target.checked })}
          className="h-3.5 w-3.5 rounded accent-[var(--cv-accent)]"
        />
        <span>Drop subagent events</span>
      </label>
      <label className="flex items-center gap-2 text-xs text-[var(--cv-ink)]">
        <input
          type="checkbox"
          checked={state.gcUnreferenced}
          onChange={(e) => patch({ gcUnreferenced: e.target.checked })}
          className="h-3.5 w-3.5 rounded accent-[var(--cv-accent)]"
        />
        <span>GC unreferenced assets</span>
      </label>
    </div>
  );
}
