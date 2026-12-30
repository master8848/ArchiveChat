import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';

function settingSlug(value: string) {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function settingRowId(title: string) {
  return `setting-row-${settingSlug(title)}`;
}

export function settingGroupId(title: string) {
  return `setting-group-${settingSlug(title)}`;
}

export function SettingsPageHeader({
  title,
  description,
}: {
  title: string;
  description: string;
}) {
  return (
    <header>
      <h1 className="font-display text-xl font-semibold text-[var(--cv-ink)]">
        {title}
      </h1>
      <p className="mt-1 text-xs text-[var(--cv-ink-muted)]">{description}</p>
    </header>
  );
}

export function SettingsGroup({
  title,
  icon: Icon,
  id,
  children,
}: {
  title: string;
  icon?: LucideIcon;
  id?: string;
  children: ReactNode;
}) {
  return (
    <section id={id ?? settingGroupId(title)}>
      <div className="flex items-center gap-2 border-b border-[var(--cv-border)] pb-2.5">
        {Icon && <Icon className="h-3.5 w-3.5 text-[var(--cv-accent)]" />}
        <h2 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[var(--cv-ink-muted)]">
          {title}
        </h2>
      </div>
      <div className="divide-y divide-[var(--cv-border)]">{children}</div>
    </section>
  );
}

export function SettingsRow({
  title,
  description,
  id,
  children,
}: {
  title: string;
  description?: string;
  id?: string;
  children?: ReactNode;
}) {
  return (
    <div
      id={id ?? settingRowId(title)}
      className="flex flex-wrap items-center justify-between gap-4 py-4"
    >
      <div className="min-w-0">
        <div className="text-sm font-medium text-[var(--cv-ink)]">{title}</div>
        {description && (
          <div className="mt-0.5 text-xs text-[var(--cv-ink-subtle)]">{description}</div>
        )}
      </div>
      {children && (
        <div className="flex flex-wrap items-center gap-2">{children}</div>
      )}
    </div>
  );
}
