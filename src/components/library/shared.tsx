import type { ReactNode } from 'react';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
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

export const NONE_VALUE = '__none__';

export function SectionCard({
  title,
  description,
  actions,
  children,
  className = '',
}: {
  title?: ReactNode;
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
      <div className="space-y-1 text-xs">
        <span className="block font-medium text-[var(--cv-ink-muted)]">Tool calls</span>
        <Select
          value={state.toolCalls}
          items={{
            keep_full: 'Keep full',
            drop_output: 'Drop output',
            summary_only: 'Summary only',
            drop: 'Drop with placeholder',
          }}
          onValueChange={(value) => {
            if (value) patch({ toolCalls: value });
          }}
        >
          <SelectTrigger aria-label="Tool calls" className="h-8 w-full text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="keep_full">Keep full</SelectItem>
            <SelectItem value="drop_output">Drop output</SelectItem>
            <SelectItem value="summary_only">Summary only</SelectItem>
            <SelectItem value="drop">Drop with placeholder</SelectItem>
          </SelectContent>
        </Select>
      </div>
      <div className="space-y-1 text-xs">
        <span className="block font-medium text-[var(--cv-ink-muted)]">Reasoning</span>
        <Select
          value={state.reasoning}
          items={{ keep: 'Keep', drop: 'Drop' }}
          onValueChange={(value) => {
            if (value) patch({ reasoning: value });
          }}
        >
          <SelectTrigger aria-label="Reasoning" className="h-8 w-full text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="keep">Keep</SelectItem>
            <SelectItem value="drop">Drop</SelectItem>
          </SelectContent>
        </Select>
      </div>
      <label className="flex items-center gap-2 text-xs text-[var(--cv-ink)]">
        <Checkbox
          checked={state.collapseTranscript}
          onCheckedChange={(checked) => patch({ collapseTranscript: checked === true })}
          className="h-3.5 w-3.5"
        />
        <span>Collapse subagent transcript</span>
      </label>
      <label className="flex items-center gap-2 text-xs text-[var(--cv-ink)]">
        <Checkbox
          checked={state.dropEvents}
          onCheckedChange={(checked) => patch({ dropEvents: checked === true })}
          className="h-3.5 w-3.5"
        />
        <span>Drop subagent events</span>
      </label>
      <label className="flex items-center gap-2 text-xs text-[var(--cv-ink)]">
        <Checkbox
          checked={state.gcUnreferenced}
          onCheckedChange={(checked) => patch({ gcUnreferenced: checked === true })}
          className="h-3.5 w-3.5"
        />
        <span>GC unreferenced assets</span>
      </label>
    </div>
  );
}
