import { useMemo, useState } from 'react';
import { Keyboard, RotateCcw, Search } from 'lucide-react';
import {
  useFormatForDisplay,
  useHotkeyRecorder,
  validateHotkey,
} from '@tanstack/react-hotkeys';
import {
  ShortcutsProvider,
  useShortcuts,
  useShortcutsContext,
} from '../../state/shortcuts';
import {
  shortcutDefinitions,
  shortcutDefinitionById,
  type ShortcutDefinition,
} from '../../state/shortcut-definitions';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Switch } from '../ui/switch';
import {
  SettingsGroup,
  SettingsPageHeader,
  settingGroupId,
} from './SettingsLayout';

function ShortcutBindingLabel({
  definition,
}: {
  definition: ShortcutDefinition;
}) {
  const shortcuts = useShortcuts();
  const formatForDisplay = useFormatForDisplay();
  const configured = shortcuts.getConfiguredBinding(definition.id);
  const disabled = !shortcuts.isEnabled(definition.id);

  if (!configured) return <span>Unassigned</span>;

  let label: string;
  try {
    label = formatForDisplay(configured);
  } catch {
    label = Array.isArray(configured) ? configured.join(' ') : String(configured);
  }

  return (
    <span className={disabled ? 'text-[var(--cv-ink-subtle)] line-through' : undefined}>
      {label}
    </span>
  );
}

function ShortcutRow({ definition }: { definition: ShortcutDefinition }) {
  const shortcuts = useShortcuts();
  const formatForDisplay = useFormatForDisplay();
  const [warning, setWarning] = useState<string | null>(null);
  const configured = shortcuts.getConfiguredBinding(definition.id);
  const enabled = shortcuts.isEnabled(definition.id);
  const customized = shortcuts.isCustomized(definition.id);
  const conflicts = shortcuts.conflictsFor(definition.id);

  let defaultLabel = '';
  if (definition.defaultHotkey) {
    try {
      defaultLabel = formatForDisplay(definition.defaultHotkey);
    } catch {
      defaultLabel = Array.isArray(definition.defaultHotkey)
        ? definition.defaultHotkey.join(' ')
        : String(definition.defaultHotkey);
    }
  }

  const recorder = useHotkeyRecorder({
    detectConflicts: false,
    validate: (hotkey) => {
      const validation = validateHotkey(hotkey);
      if (!validation.valid) {
        const message = validation.errors[0]?.reason ?? 'invalid';
        setWarning(`Invalid shortcut: ${message}`);
        return `Invalid shortcut: ${message}`;
      }
      const found = shortcuts.findConflicts(definition.id, hotkey);
      if (found.length > 0) {
        const names = found
          .map((conflict) => shortcutDefinitionById[conflict.otherId]?.label ?? conflict.otherId)
          .join(', ');
        const message = `Already in use by ${names}`;
        setWarning(message);
        return message;
      }
      return true;
    },
    onRecord: (hotkey) => {
      setWarning(null);
      const conflictsOnSet = shortcuts.setBinding(definition.id, hotkey);
      if (conflictsOnSet.length > 0) {
        const names = conflictsOnSet
          .map((conflict) => shortcutDefinitionById[conflict.otherId]?.label ?? conflict.otherId)
          .join(', ');
        setWarning(`Already in use by ${names}`);
      }
    },
    onReject: (rejection) => {
      if (rejection.message) setWarning(rejection.message);
      else if (rejection.reason === 'conflict') setWarning('Conflicts with another shortcut');
      else if (rejection.reason === 'validation') setWarning('Shortcut was rejected');
    },
    onCancel: () => {
      setWarning(null);
    },
  });

  const conflictText =
    warning ??
    (conflicts.length > 0
      ? `Conflicts with ${conflicts
          .map((conflict) => shortcutDefinitionById[conflict.otherId]?.label ?? conflict.otherId)
          .join(', ')}`
      : null);

  return (
    <div
      data-testid={`shortcut-row-${definition.id}`}
      className="flex flex-wrap items-start justify-between gap-4 py-4"
    >
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2 text-sm font-medium text-[var(--cv-ink)]">
          <span>{definition.label}</span>
          <span className="rounded-md bg-[var(--cv-surface-tonal)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--cv-ink-subtle)]">
            {definition.scope}
          </span>
          {customized && (
            <span className="rounded-md bg-[color-mix(in_srgb,var(--cv-accent)_14%,transparent)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--cv-accent)]">
              Custom
            </span>
          )}
          {!enabled && (
            <span className="rounded-md bg-[var(--cv-surface-tonal)] px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-[var(--cv-ink-subtle)]">
              Disabled
            </span>
          )}
        </div>
        {definition.description && (
          <div className="mt-0.5 text-xs text-[var(--cv-ink-subtle)]">
            {definition.description}
          </div>
        )}
        <div className="mt-0.5 font-mono text-[10px] text-[var(--cv-ink-subtle)]">
          {definition.id} · default {defaultLabel || 'Unassigned'}
        </div>
        {conflictText && (
          <div
            role="alert"
            data-testid={`shortcut-conflict-${definition.id}`}
            className="mt-1 text-xs font-medium text-destructive"
          >
            {conflictText}
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          data-testid={`shortcut-record-${definition.id}`}
          onClick={() => {
            setWarning(null);
            if (recorder.isRecording) recorder.cancelRecording();
            else recorder.startRecording();
          }}
          aria-label={
            recorder.isRecording
              ? `Recording shortcut for ${definition.label}`
              : `Rebind ${definition.label}`
          }
          className="h-8 min-w-[120px] justify-center rounded-lg font-mono text-xs"
        >
          {recorder.isRecording ? (
            <span data-testid={`shortcut-recording-${definition.id}`}>Press keys…</span>
          ) : (
            <ShortcutBindingLabel definition={definition} />
          )}
        </Button>

        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          data-testid={`shortcut-reset-${definition.id}`}
          onClick={() => {
            setWarning(null);
            shortcuts.resetShortcut(definition.id);
          }}
          disabled={!customized}
          aria-label={`Reset ${definition.label} to default`}
          title="Reset to default"
          className="text-[var(--cv-ink-muted)]"
        >
          <RotateCcw className="h-3.5 w-3.5" />
        </Button>

        <Switch
          checked={enabled}
          onCheckedChange={(checked) => {
            setWarning(null);
            shortcuts.setEnabled(definition.id, checked);
          }}
          aria-label={`Enable ${definition.label}`}
          data-testid={`shortcut-toggle-${definition.id}`}
        />
      </div>
      {recorder.isRecording && (
        <div className="w-full text-[11px] text-[var(--cv-ink-subtle)]">
          Press a key combination to bind. Escape cancels.
        </div>
      )}
    </div>
  );
}

function ShortcutsSettingsContent() {
  const shortcuts = useShortcuts();
  const formatForDisplay = useFormatForDisplay();
  const [query, setQuery] = useState('');

  const normalizedQuery = query.trim().toLowerCase();
  const filteredDefinitions = useMemo(() => {
    const terms = normalizedQuery.split(/\s+/).filter(Boolean);
    if (terms.length === 0) return shortcutDefinitions;
    return shortcutDefinitions.filter((definition) => {
      const configured = shortcuts.getConfiguredBinding(definition.id);
      let label = '';
      if (configured) {
        try {
          label = formatForDisplay(configured);
        } catch {
          label = Array.isArray(configured) ? configured.join(' ') : String(configured);
        }
      }
      const haystack = [
        definition.id,
        definition.label,
        definition.description ?? '',
        definition.group,
        definition.scope,
        label,
      ]
        .join(' ')
        .toLowerCase();
      return terms.every((term) => haystack.includes(term));
    });
  }, [normalizedQuery, shortcuts, formatForDisplay]);

  const grouped = useMemo(() => {
    const map = new Map<string, ShortcutDefinition[]>();
    for (const definition of filteredDefinitions) {
      const list = map.get(definition.group) ?? [];
      list.push(definition);
      map.set(definition.group, list);
    }
    return Array.from(map.entries());
  }, [filteredDefinitions]);

  const canResetAll =
    Object.keys(shortcuts.preferences.bindings ?? {}).length > 0 ||
    (shortcuts.preferences.disabled ?? []).length > 0;

  return (
    <div className="space-y-8" id={settingGroupId('Keyboard shortcuts')}>
      <SettingsPageHeader
        title="Keyboard shortcuts"
        description="Rebind, disable, or reset keyboard shortcuts. Changes apply immediately and are saved with your preferences."
      />

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[220px] flex-1">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--cv-ink-subtle)]"
          />
          <Input
            type="text"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search shortcuts"
            aria-label="Search shortcuts"
            data-testid="shortcuts-search-input"
            className="h-8 w-full rounded-lg border-[var(--cv-border)] bg-[var(--cv-surface)] pl-8 pr-2 text-xs"
          />
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          data-testid="shortcuts-reset-all"
          disabled={!canResetAll}
          onClick={() => shortcuts.resetAllShortcuts()}
          className="h-8 rounded-lg text-xs"
        >
          <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
          Reset all
        </Button>
      </div>

      {grouped.length === 0 ? (
        <p className="text-xs text-[var(--cv-ink-subtle)]">No matching shortcuts</p>
      ) : (
        grouped.map(([group, definitions]) => (
          <SettingsGroup key={group} title={group} icon={Keyboard}>
            {definitions.map((definition) => (
              <ShortcutRow key={definition.id} definition={definition} />
            ))}
          </SettingsGroup>
        ))
      )}
    </div>
  );
}

export function ShortcutsSettingsScreen() {
  const context = useShortcutsContext();
  if (!context) {
    return (
      <ShortcutsProvider>
        <ShortcutsSettingsContent />
      </ShortcutsProvider>
    );
  }
  return <ShortcutsSettingsContent />;
}
