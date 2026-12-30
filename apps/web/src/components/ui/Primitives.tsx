import { useEffect, useRef, useState, type ReactNode } from 'react';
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
      value={[value]}
      onValueChange={(next) => {
        const first = next[0];
        if (typeof first === 'string') onChange(first as T);
      }}
      role="tablist"
      aria-label={ariaLabel}
      data-testid={testId}
      spacing={0.5}
      className="inline-flex w-fit flex-wrap items-center rounded-[11px] border border-[var(--cv-border)] bg-[color-mix(in_srgb,var(--cv-accent)_8%,var(--cv-surface-tonal))] p-[3px]"
    >
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <ToggleGroupItem
            key={opt.value}
            value={opt.value}
            role="tab"
            aria-selected={active}
            className={`inline-flex h-auto min-w-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs whitespace-nowrap shrink-0 transition-colors cursor-pointer shadow-none ${
              active
                ? 'bg-[var(--cv-accent)] font-semibold text-[var(--cv-on-accent)] shadow-[0_3px_8px_-2px_color-mix(in_srgb,var(--cv-accent)_55%,transparent)] hover:bg-[var(--cv-accent-hover)] hover:text-[var(--cv-on-accent)]'
                : 'font-medium text-[var(--cv-ink-muted)] hover:bg-transparent hover:text-[var(--cv-ink)]'
            }`}
          >
            <span>{opt.label}</span>
            {typeof opt.count === 'number' && (
              <span
                className={`font-mono text-[11px] tabular-nums ${
                  active ? 'text-[var(--cv-on-accent)]/80' : 'text-[var(--cv-ink-subtle)]'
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
        <Button size="sm" onClick={onAction} className="mt-5">
          {actionLabel}
        </Button>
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
  const [selectedOptionId, setSelectedOptionId] = useState<string | null>(
    config?.defaultOptionId ?? config?.options?.[0]?.id ?? null,
  );
  const selectedOptionRef = useRef<string | null>(selectedOptionId);
  configRef.current = config;
  onCancelRef.current = onCancel;
  selectedOptionRef.current = selectedOptionId;

  useEffect(() => {
    if (!config) return;
    setSelectedOptionId(
      config.defaultOptionId ?? config.options?.[0]?.id ?? null,
    );
  }, [config]);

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
        configRef.current?.onConfirm(selectedOptionRef.current ?? undefined);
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
    config.onConfirm(selectedOptionId ?? undefined);
    onCancel();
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
        className="max-w-[400px] gap-0 rounded-xl border-[var(--cv-border)] bg-[var(--cv-surface)] p-4 shadow-xl sm:max-w-[400px]"
      >
        <div className="flex items-start gap-3 pr-7">
          {config.destructive && (
            <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--cv-danger-bg)] text-[var(--cv-danger)]">
              <AlertTriangle className="h-4 w-4" />
            </div>
          )}
          <div className="min-w-0 flex-1">
            <AlertDialogTitle
              id="cv-confirm-title"
              className="font-display text-[15px] font-semibold leading-tight text-[var(--cv-ink)]"
            >
              {config.title}
            </AlertDialogTitle>
            <AlertDialogDescription className="mt-1 text-[13px] leading-snug text-[var(--cv-ink-muted)]">
              {config.description}
            </AlertDialogDescription>
          </div>
        </div>
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label="Close dialog"
          onClick={onCancel}
          className="absolute right-3 top-3 text-[var(--cv-ink-subtle)] hover:bg-[var(--cv-surface-tonal)] hover:text-[var(--cv-ink)]"
        >
          <X className="h-3.5 w-3.5" />
        </Button>

        {config.detailNote && (
          <div className="mt-3 min-w-0 rounded-lg border border-[var(--cv-border)] bg-[var(--cv-surface-tonal)] px-3 py-2 text-xs text-[var(--cv-ink-muted)] [overflow-wrap:anywhere]">
            {config.detailNote}
          </div>
        )}

        {config.options && config.options.length > 0 && (
          <div
            role="radiogroup"
            aria-label="Choose how to handle chats"
            data-testid="confirm-dialog-options"
            className="mt-3 space-y-1.5"
          >
            {config.options.map((option) => {
              const selected = selectedOptionId === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  data-testid={`confirm-option-${option.id}`}
                  onClick={() => setSelectedOptionId(option.id)}
                  className={`flex w-full items-start gap-2.5 rounded-lg border px-3 py-2 text-left transition-colors ${
                    selected
                      ? 'border-[var(--cv-accent)] bg-[var(--cv-accent-container)]/35'
                      : 'border-[var(--cv-border)] hover:bg-[var(--cv-surface-tonal)]/45'
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className={`mt-0.5 flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full border ${
                      selected
                        ? 'border-[var(--cv-accent)]'
                        : 'border-[var(--cv-border-strong)]'
                    }`}
                  >
                    {selected && (
                      <span className="h-1.5 w-1.5 rounded-full bg-[var(--cv-accent)]" />
                    )}
                  </span>
                  <span className="min-w-0">
                    <span className="block text-xs font-medium text-[var(--cv-ink)]">
                      {option.label}
                    </span>
                    {option.description && (
                      <span className="mt-0.5 block text-[11px] leading-snug text-[var(--cv-ink-muted)]">
                        {option.description}
                      </span>
                    )}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        <AlertDialogFooter className="mt-4 flex-row items-center justify-end gap-2">
          <AlertDialogCancel
            size="sm"
            data-testid="confirm-dialog-cancel"
          >
            Cancel
          </AlertDialogCancel>
          <AlertDialogAction
            size="sm"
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
