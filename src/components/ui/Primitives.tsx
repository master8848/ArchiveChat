import { useEffect, useRef, type ReactNode } from 'react';
import { AlertTriangle, X } from 'lucide-react';
import type { ConfirmDialogConfig, SnackbarItem } from '../../types/vault';
import { Button } from './button';

interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  count?: number;
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  testId,
}: {
  options: SegmentedOption<T>[];
  value: T;
  onChange: (next: T) => void;
  ariaLabel: string;
  testId?: string;
}) {
  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      data-testid={testId}
      className="inline-flex items-center gap-0.5 rounded-lg border border-[var(--cv-border)] bg-[var(--cv-surface-tonal)] p-0.5"
    >
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(opt.value)}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              active
                ? 'bg-[var(--cv-surface)] text-[var(--cv-ink)] shadow-xs'
                : 'text-[var(--cv-ink-muted)] hover:text-[var(--cv-ink)]'
            }`}
          >
            <span>{opt.label}</span>
            {typeof opt.count === 'number' && (
              <span
                className={`font-mono text-[11px] tabular-nums ${
                  active ? 'text-[var(--cv-accent)]' : 'text-[var(--cv-ink-subtle)]'
                }`}
              >
                {opt.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

export function ToggleSwitch({
  checked,
  onChange,
  label,
  description,
  testId,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  description?: string;
  testId?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      data-testid={testId}
      onClick={() => onChange(!checked)}
      className="flex w-full items-center justify-between gap-4 py-2 text-left cursor-pointer group"
    >
      <div className="min-w-0">
        <div className="text-sm font-medium text-[var(--cv-ink)] group-hover:text-[var(--cv-accent)] transition-colors">
          {label}
        </div>
        {description && (
          <div className="text-xs text-[var(--cv-ink-subtle)] mt-0.5">
            {description}
          </div>
        )}
      </div>
      <span
        className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
          checked ? 'bg-[var(--cv-accent)]' : 'bg-[var(--cv-border-strong)]'
        }`}
      >
        <span
          className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
            checked ? 'translate-x-4.5' : 'translate-x-1'
          }`}
        />
      </span>
    </button>
  );
}

export function InlineMetaRow({
  items,
  className = '',
}: {
  items: (string | ReactNode)[];
  className?: string;
}) {
  const visible = items.filter((item) => item !== null && item !== undefined && item !== '');
  return (
    <div
      className={`flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[var(--cv-ink-muted)] ${className}`}
    >
      {visible.map((item, idx) => (
        <span key={idx} className="inline-flex items-center gap-2">
          {idx > 0 && (
            <span aria-hidden="true" className="text-[var(--cv-border-strong)]">
              ·
            </span>
          )}
          <span>{item}</span>
        </span>
      ))}
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  actionLabel,
  onAction,
}: {
  icon: ReactNode;
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-[var(--cv-border-strong)] bg-[var(--cv-surface)] px-6 py-16 text-center">
      <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-xl bg-[var(--cv-surface-tonal)] text-[var(--cv-ink-muted)]">
        {icon}
      </div>
      <h3 className="font-display text-base font-semibold text-[var(--cv-ink)]">
        {title}
      </h3>
      <p className="mt-1.5 max-w-md text-sm text-[var(--cv-ink-muted)]">
        {description}
      </p>
      {actionLabel && onAction && (
        <button
          type="button"
          onClick={onAction}
          className="mt-5 rounded-lg bg-[var(--cv-accent)] px-4 py-2 text-xs font-medium text-white hover:bg-[var(--cv-accent-hover)] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          {actionLabel}
        </button>
      )}
    </div>
  );
}

export function ConfirmDialog({
  config,
  onCancel,
}: {
  config: ConfirmDialogConfig | null;
  onCancel: () => void;
}) {
  const confirmedRef = useRef(false);
  const configRef = useRef(config);
  const onCancelRef = useRef(onCancel);
  configRef.current = config;
  onCancelRef.current = onCancel;

  useEffect(() => {
    if (!config) return;
    confirmedRef.current = false;
    const focusTimer = window.setTimeout(() => {
      const accept = document.querySelector(
        '[data-testid="confirm-dialog-accept"]',
      ) as HTMLButtonElement | null;
      accept?.focus();
    }, 0);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onCancelRef.current();
        return;
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        if (confirmedRef.current) return;
        confirmedRef.current = true;
        configRef.current?.onConfirm();
        onCancelRef.current();
      }
    };
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.clearTimeout(focusTimer);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [config]);

  if (!config) return null;
  const accept = () => {
    if (confirmedRef.current) return;
    confirmedRef.current = true;
    config.onConfirm();
    onCancel();
  };
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="cv-confirm-title"
      data-testid="confirm-dialog"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-[1px]"
    >
      <div className="w-full max-w-md rounded-xl border border-[var(--cv-border)] bg-[var(--cv-surface)] p-6 shadow-xl">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            {config.destructive && (
              <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[var(--cv-danger-bg)] text-[var(--cv-danger)]">
                <AlertTriangle className="h-4 w-4" />
              </div>
            )}
            <div>
              <h2
                id="cv-confirm-title"
                className="font-display text-base font-semibold text-[var(--cv-ink)]"
              >
                {config.title}
              </h2>
              <p className="mt-1.5 text-sm leading-relaxed text-[var(--cv-ink-muted)]">
                {config.description}
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Close dialog"
            onClick={onCancel}
            className="rounded-md p-1 text-[var(--cv-ink-subtle)] hover:bg-[var(--cv-surface-tonal)] hover:text-[var(--cv-ink)] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {config.detailNote && (
          <div className="mt-4 rounded-lg border border-[var(--cv-border)] bg-[var(--cv-surface-tonal)] px-3.5 py-2.5 text-xs text-[var(--cv-ink-muted)]">
            {config.detailNote}
          </div>
        )}

        <div className="mt-6 flex items-center justify-end gap-2">
          <Button
            variant="outline"
            onClick={onCancel}
            data-testid="confirm-dialog-cancel"
          >
            Cancel
          </Button>
          <Button
            variant={config.destructive ? 'destructive' : 'default'}
            data-testid="confirm-dialog-accept"
            onClick={accept}
          >
            {config.confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}

export function SnackbarHost({
  item,
  onDismiss,
}: {
  item: SnackbarItem | null;
  onDismiss: () => void;
}) {
  if (!item) return null;
  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="snackbar"
      className="fixed bottom-5 left-1/2 z-40 -translate-x-1/2 flex items-center gap-4 rounded-lg border border-[var(--cv-border-strong)] bg-[#1c2128] px-4 py-2.5 text-sm text-[#eef1f5] shadow-lg dark:bg-[#eef1f5] dark:text-[#161b22]"
    >
      <span className="whitespace-nowrap">{item.message}</span>
      {item.actionLabel && item.onAction && (
        <button
          type="button"
          onClick={() => {
            item.onAction?.();
            onDismiss();
          }}
          className="font-medium text-[#7dd3fc] hover:underline whitespace-nowrap shrink-0 cursor-pointer dark:text-[#1d5b79]"
        >
          {item.actionLabel}
        </button>
      )}
      <button
        type="button"
        aria-label="Dismiss notification"
        onClick={onDismiss}
        className="opacity-70 hover:opacity-100 cursor-pointer"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}
