/**
 * shortcuts.tsx
 *
 * Central keyboard-shortcut registry/hook wrapping TanStack Hotkeys.
 * - `ShortcutsProvider`: mounts the library `HotkeysProvider` with the app
 *   shortcut catalog, persists bindings through the caller's preference
 *   callbacks, and exposes effective bindings + conflict helpers.
 * - `useShortcut`: registers a handler for a catalog shortcut id, honoring the
 *   user's rebinding/disable state, active scope, input protection, and
 *   `ignoreDefaultPrevented` so modals/menus win when they own the key.
 * - `ShortcutScope`: activates the chat/search scope while a screen mounts.
 */

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import {
  HotkeysProvider,
  detectPlatform,
  formatHotkey,
  parseHotkey,
  useHotkey,
  type Hotkey,
  type HotkeyCallback,
  type HotkeyMeta,
  type HotkeyPlatform,
  type Target,
  type UseHotkeyOptions,
} from '@tanstack/react-hotkeys';
import type { ShortcutPreferences } from '../types/vault';
import {
  shortcutCatalog,
  shortcutDefinitions,
  getShortcutDefinition,
  type ShortcutId,
  type ShortcutScope as ShortcutScopeName,
} from './shortcut-definitions';
import {
  bindingsEqual,
  findExistingShortcutConflicts,
  findShortcutConflicts,
  getConfiguredBinding,
  getEffectiveBinding,
  isShortcutCustomized,
  isShortcutDisabled,
  toCustomHotkeys,
  type ShortcutConflict,
} from './shortcut-preferences';

export interface ShortcutsContextValue {
  preferences: ShortcutPreferences;
  platform: HotkeyPlatform;
  getEffectiveBinding: (id: ShortcutId) => Hotkey | null;
  getConfiguredBinding: (id: ShortcutId) => Hotkey | null;
  isEnabled: (id: ShortcutId) => boolean;
  isCustomized: (id: ShortcutId) => boolean;
  conflictsFor: (id: ShortcutId) => ShortcutConflict[];
  findConflicts: (id: ShortcutId, hotkey: Hotkey | null) => ShortcutConflict[];
  setBinding: (id: ShortcutId, hotkey: Hotkey) => ShortcutConflict[];
  resetShortcut: (id: ShortcutId) => void;
  resetAllShortcuts: () => void;
  setEnabled: (id: ShortcutId, enabled: boolean) => void;
}

const ShortcutsContextReal = createContext<ShortcutsContextValue | null>(null);

export function useShortcutsContext(): ShortcutsContextValue | null {
  return useContext(ShortcutsContextReal);
}

export function useShortcuts(): ShortcutsContextValue {
  const context = useShortcutsContext();
  if (!context) {
    throw new Error('useShortcuts must be used within ShortcutsProvider');
  }
  return context;
}

export interface ShortcutsProviderProps {
  children: ReactNode;
  /** Controlled preferences; omit to let the provider keep its own state. */
  preferences?: ShortcutPreferences;
  onChangePreferences?: (next: ShortcutPreferences) => void;
  platform?: HotkeyPlatform;
}

export function ShortcutsProvider({
  children,
  preferences: controlledPreferences,
  onChangePreferences,
  platform: platformProp,
}: ShortcutsProviderProps) {
  const [internalPreferences, setInternalPreferences] = useState<ShortcutPreferences>({});
  const preferences = controlledPreferences ?? internalPreferences;
  const platform = useMemo(
    () => platformProp ?? detectPlatform(),
    [platformProp]
  );

  const updatePreferences = useCallback(
    (next: ShortcutPreferences) => {
      const normalized: ShortcutPreferences = {};
      if (next.bindings && Object.keys(next.bindings).length > 0) {
        normalized.bindings = next.bindings;
      }
      if (next.disabled && next.disabled.length > 0) {
        normalized.disabled = next.disabled;
      }
      if (onChangePreferences) onChangePreferences(normalized);
      else setInternalPreferences(normalized);
    },
    [onChangePreferences]
  );

  const setBinding = useCallback(
    (id: ShortcutId, hotkey: Hotkey): ShortcutConflict[] => {
      const conflicts = findShortcutConflicts(id, hotkey, preferences);
      if (conflicts.length > 0) return conflicts;
      const definition = getShortcutDefinition(id);
      const bindings = { ...(preferences.bindings ?? {}) };
      if (bindingsEqual(hotkey, definition.defaultHotkey)) {
        delete bindings[id];
      } else {
        bindings[id] = Array.isArray(hotkey) ? [...hotkey] : hotkey;
      }
      updatePreferences({ ...preferences, bindings: bindings as ShortcutPreferences['bindings'] });
      return [];
    },
    [preferences, updatePreferences]
  );

  const resetShortcut = useCallback(
    (id: ShortcutId) => {
      const bindings = { ...(preferences.bindings ?? {}) };
      delete bindings[id];
      const disabled = (preferences.disabled ?? []).filter((item) => item !== id);
      updatePreferences({ ...preferences, bindings, disabled });
    },
    [preferences, updatePreferences]
  );

  const resetAllShortcuts = useCallback(() => {
    updatePreferences({});
  }, [updatePreferences]);

  const setEnabled = useCallback(
    (id: ShortcutId, enabled: boolean) => {
      const disabled = new Set(preferences.disabled ?? []);
      if (enabled) disabled.delete(id);
      else disabled.add(id);
      updatePreferences({ ...preferences, disabled: Array.from(disabled) });
    },
    [preferences, updatePreferences]
  );

  const existingConflicts = useMemo(
    () => findExistingShortcutConflicts(preferences),
    [preferences]
  );

  const customHotkeys = useMemo(
    () => toCustomHotkeys(preferences),
    [preferences]
  );

  const defaultOptions = useMemo(() => ({ platform }), [platform]);

  const value = useMemo<ShortcutsContextValue>(
    () => ({
      preferences,
      platform,
      getEffectiveBinding: (id) => getEffectiveBinding(id, preferences),
      getConfiguredBinding: (id) => getConfiguredBinding(id, preferences),
      isEnabled: (id) => !isShortcutDisabled(id, preferences),
      isCustomized: (id) => isShortcutCustomized(id, preferences),
      conflictsFor: (id) => existingConflicts.filter((conflict) => conflict.id === id),
      findConflicts: (id, hotkey) =>
        findShortcutConflicts(id, hotkey, preferences),
      setBinding,
      resetShortcut,
      resetAllShortcuts,
      setEnabled,
    }),
    [
      preferences,
      platform,
      existingConflicts,
      setBinding,
      resetShortcut,
      resetAllShortcuts,
      setEnabled,
    ]
  );

  return (
    <ShortcutsContextReal.Provider value={value}>
      <HotkeysProvider
        appHotkeys={shortcutCatalog}
        customHotkeys={customHotkeys}
        defaultOptions={defaultOptions}
      >
        {children}
      </HotkeysProvider>
    </ShortcutsContextReal.Provider>
  );
}

/** Activates a non-global library scope while mounted (chat/search screens). */
export function ShortcutScope({
  scope,
  children,
}: {
  scope: Exclude<ShortcutScopeName, 'global'>;
  children: ReactNode;
}) {
  return <HotkeysProvider scope={scope}>{children}</HotkeysProvider>;
}

export interface UseShortcutOptions {
  enabled?: boolean;
  preventDefault?: boolean | 'always';
  ignoreInputs?: boolean | 'auto';
  ignoreDefaultPrevented?: boolean;
  requireReset?: boolean;
  timeout?: number;
  capture?: boolean;
  stopPropagation?: boolean;
  eventType?: 'keydown' | 'keyup';
  target?: Target;
  scope?: string;
  conflictBehavior?: 'warn' | 'error' | 'allow';
  meta?: HotkeyMeta;
  platform?: HotkeyPlatform;
}

export type ShortcutHandler = (
  event: KeyboardEvent,
  context?: unknown
) => void;

/**
 * Registers a shortcut from the catalog. Outside a `ShortcutsProvider` the
 * catalog default is used (useful for isolated component tests), while inside
 * a provider the user's rebinding and enable state apply immediately.
 */
export function useShortcut(
  id: ShortcutId,
  handler: ShortcutHandler,
  options: UseShortcutOptions = {}
): void {
  const context = useShortcutsContext();
  const definition = getShortcutDefinition(id);
  const platform = context?.platform ?? options.platform ?? detectPlatform();
  const hotkey = context
    ? context.getEffectiveBinding(id)
    : definition.defaultHotkey;
  const enabled =
    (context ? context.isEnabled(id) : true) && (options.enabled ?? true);

  const resolvedOptions = {
    ...options,
    platform,
    enabled,
    scope: options.scope ?? definition.scope,
    ignoreDefaultPrevented: options.ignoreDefaultPrevented ?? true,
    target:
      options.target ??
      (typeof window !== 'undefined' ? window : undefined),
  } as UseHotkeyOptions;

  // Historically these listeners accepted both Cmd and Ctrl. Register the
  // opposite-platform Mod spelling as an alternate so shortcut behavior stays
  // consistent across keyboards (and while a user syncs bindings between Mac
  // and Windows/Linux).
  const alternateHotkey = getAlternateModHotkey(hotkey, platform);

  useHotkey(
    hotkey as Hotkey | null | undefined,
    handler as unknown as HotkeyCallback,
    resolvedOptions
  );
  useHotkey(
    alternateHotkey as Hotkey | null,
    handler as unknown as HotkeyCallback,
    { ...resolvedOptions, conflictBehavior: 'allow' } as UseHotkeyOptions
  );
}

function resolveExplicitStep(step: Hotkey, platform: HotkeyPlatform): string {
  const parsed = parseHotkey(step, platform);
  if (Array.isArray(parsed)) return step as string;
  return formatHotkey(parsed) as string;
}

function getAlternateModHotkey(
  hotkey: Hotkey | null,
  platform: HotkeyPlatform
): Hotkey | null {
  if (!hotkey) return null;
  const otherPlatform: HotkeyPlatform = platform === 'mac' ? 'windows' : 'mac';
  if (Array.isArray(hotkey)) {
    let changed = false;
    const steps = hotkey.map((step) => {
      const primary = resolveExplicitStep(step as Hotkey, platform);
      const other = resolveExplicitStep(step as Hotkey, otherPlatform);
      if (other !== primary) changed = true;
      return other;
    });
    if (!changed) return null;
    return steps as Hotkey;
  }
  const primary = resolveExplicitStep(hotkey, platform);
  const other = resolveExplicitStep(hotkey, otherPlatform);
  if (primary === other) return null;
  return other as Hotkey;
}

export { shortcutDefinitions };
