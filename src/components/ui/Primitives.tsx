import { useEffect, useRef, type ReactNode } from 'react';
import { AlertTriangle, X } from 'lucide-react';
import { toast } from 'sonner';
import type { ConfirmDialogConfig, SnackbarItem } from '../../types/vault';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
} from './alert-dialog';
import { Button } from './button';
import { Switch } from './switch';
import { ToggleGroup, ToggleGroupItem } from './toggle-group';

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
    <ToggleGroup
      type="single"
      value={value}
      onValueChange={(next) => onChange((next || value) as T)}
      role="tablist"
      aria-label={ariaLabel}
      data-testid={testId}
      spacing={0}
      className="inline-flex w-fit items-center gap-0.5 rounded-lg border border-[var(--cv-border)] bg-[var(--cv-surface-tonal)] p-0.5"
    >
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <ToggleGroupItem
            key={opt.value}
            value={opt.value}
            role="tab"
            aria-selected={active}
            className={`inline-flex h-auto min-w-0 items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer shadow-none ${
              active
                ? 'bg-[var(--cv-surface)] text-[var(--cv-ink)] shadow-xs data-[state=on]:bg-[var(--cv-surface)] data-[state=on]:text-[var(--cv-ink)] hover:bg-[var(--cv-surface)]'
                : 'text-[var(--cv-ink-muted)] hover:bg-transparent hover:text-[var(--cv-ink)]'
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
          </ToggleGroupItem>
        );
      })}
    </ToggleGroup>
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
    <label className="flex w-full items-center justify-between gap-4 py-2 text-left cursor-pointer group">
      <span className="min-w-0 block">
        <span className="block text-sm font-medium text-[var(--cv-ink)] group-hover:text-[var(--cv-accent)] transition-colors">
          {label}
        </span>
        {description && (
          <span className="block text-xs text-[var(--cv-ink-subtle)] mt-0.5">
            {description}
          </span>
        )}
      </span>
      <Switch
        checked={checked}
        onCheckedChange={onChange}
        data-testid={testId}
      />
    </label>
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
  };
  return (
    <AlertDialog
      open
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
    >
      <AlertDialogContent
        data-testid="confirm-dialog"
        aria-labelledby="cv-confirm-title"
        className="max-w-md gap-0 rounded-xl border-[var(--cv-border)] bg-[var(--cv-surface)] p-6 shadow-xl sm:max-w-md"
      >
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            {config.destructive && (
              <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[var(--cv-danger-bg)] text-[var(--cv-danger)]">
                <AlertTriangle className="h-4 w-4" />
              </div>
            )}
            <div>
              <AlertDialogTitle
                id="cv-confirm-title"
                className="font-display text-base font-semibold text-[var(--cv-ink)]"
              >
                {config.title}
              </AlertDialogTitle>
              <AlertDialogDescription className="mt-1.5 text-sm leading-relaxed text-[var(--cv-ink-muted)]">
                {config.description}
              </AlertDialogDescription>
            </div>
          </div>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Close dialog"
            onClick={onCancel}
            className="text-[var(--cv-ink-subtle)] hover:bg-[var(--cv-surface-tonal)] hover:text-[var(--cv-ink)]"
          >
            <X className="h-4 w-4" />
          </Button>
        </div>

        {config.detailNote && (
          <div className="mt-4 rounded-lg border border-[var(--cv-border)] bg-[var(--cv-surface-tonal)] px-3.5 py-2.5 text-xs text-[var(--cv-ink-muted)]">
            {config.detailNote}
          </div>
        )}

        <AlertDialogFooter className="mt-6 flex-row items-center justify-end gap-2">
          <AlertDialogCancel
            data-testid="confirm-dialog-cancel"
          >
            Cancel
          </AlertDialogCancel>
          <AlertDialogAction
            variant={config.destructive ? 'destructive' : 'default'}
            data-testid="confirm-dialog-accept"
            onClick={accept}
          >
            {config.confirmLabel}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export function SnackbarHost({
  item,
  onDismiss,
}: {
  item: SnackbarItem | null;
  onDismiss: () => void;
}) {
  const onDismissRef = useRef(onDismiss);
  const lastIdRef = useRef<string | null>(null);
  onDismissRef.current = onDismiss;

  useEffect(() => {
    if (!item) {
      if (lastIdRef.current !== null) {
        toast.dismiss(lastIdRef.current);
        lastIdRef.current = null;
      }
      return;
    }
    if (lastIdRef.current !== null && lastIdRef.current !== item.id) {
      toast.dismiss(lastIdRef.current);
    }
    lastIdRef.current = item.id;
    toast(item.message, {
      id: item.id,
      testId: 'snackbar',
      duration: 4500,
      closeButton: true,
      action:
        item.actionLabel && item.onAction
          ? {
              label: item.actionLabel,
              onClick: () => {
                item.onAction?.();
                onDismissRef.current();
                toast.dismiss(item.id);
              },
            }
          : undefined,
      onDismiss: () => onDismissRef.current(),
      onAutoClose: () => onDismissRef.current(),
    });
  }, [item]);

  useEffect(
    () => () => {
      if (lastIdRef.current !== null) {
        toast.dismiss(lastIdRef.current);
      }
    },
    [],
  );

  return null;
}
