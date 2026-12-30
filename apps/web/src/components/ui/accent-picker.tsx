import { cn } from 'cn';
import {
  ACCENT_COLOR_OPTIONS,
  type AccentColor,
} from '@archive-chat/shared/appearance';

export function AccentPicker({
  value,
  onChange,
  ariaLabel = 'Accent color',
  testId,
}: {
  value: AccentColor;
  onChange: (next: AccentColor) => void;
  ariaLabel?: string;
  testId?: string;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      data-testid={testId}
      className="flex flex-wrap gap-2"
    >
      {ACCENT_COLOR_OPTIONS.map((option) => {
        const active = option.id === value;
        return (
          <button
            key={option.id}
            type="button"
            role="radio"
            aria-checked={active}
            aria-label={option.label}
            onClick={() => onChange(option.id)}
            className={cn(
              'inline-flex h-8 cursor-pointer items-center gap-2 rounded-lg border px-2.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cv-accent)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--cv-canvas)]',
              active
                ? 'border-[var(--cv-accent)] bg-[var(--cv-accent-container)] text-[var(--cv-accent-ink)]'
                : 'border-[var(--cv-border)] bg-[var(--cv-surface)] text-[var(--cv-ink-muted)] hover:border-[var(--cv-border-strong)] hover:text-[var(--cv-ink)]'
            )}
          >
            <span
              aria-hidden="true"
              className="h-3.5 w-3.5 rounded-full ring-1 ring-black/15 ring-inset dark:ring-white/20"
              style={{ backgroundColor: `var(--accent-${option.id})` }}
            />
            <span>{option.label}</span>
            {active && (
              <span
                aria-hidden="true"
                className="h-1.5 w-1.5 rounded-full bg-[var(--cv-accent)]"
              />
            )}
          </button>
        );
      })}
    </div>
  );
}
