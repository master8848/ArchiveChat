/**
 * Shortcut preference persistence/helpers.
 *
 * User bindings live in the existing UI preferences store (localStorage as a
 * fast fallback + `/api/preferences`). Defaults always come from the central
 * catalog, so a missing or invalid saved entry falls back safely.
 */

import {
  areHotkeysEqual,
  findAppHotkeyConflicts,
  validateHotkey,
  type Hotkey,
} from '@tanstack/react-hotkeys';
import type { ShortcutBinding, ShortcutPreferences } from '../types/vault';
import {
  shortcutDefinitions,
  shortcutDefinitionById,
  shortcutCatalog,
  type ShortcutId,
} from './shortcut-definitions';

export const SHORTCUTS_STORAGE_KEY = 'ocv.shortcuts';

const knownIds = new Set<string>(shortcutDefinitions.map((definition) => definition.id));

function normalizeBinding(value: unknown): ShortcutBinding | null | undefined {
  if (value === null) return null;
  if (typeof value === 'string') {
    return validateHotkey(value).valid ? value : undefined;
  }
  if (Array.isArray(value) && value.length > 0 && value.every((step) => typeof step === 'string')) {
    const steps = value as string[];
    return validateHotkey(steps).valid ? steps : undefined;
  }
  return undefined;
}

export function normalizeShortcutPreferences(raw: unknown): ShortcutPreferences {
  if (!raw || typeof raw !== 'object') return {};
  const source = raw as Record<string, unknown>;
  const bindings: Record<string, ShortcutBinding | null> = {};
  if (source.bindings && typeof source.bindings === 'object') {
    for (const [id, rawBinding] of Object.entries(source.bindings as Record<string, unknown>)) {
      if (!knownIds.has(id)) continue;
      const normalized = normalizeBinding(rawBinding);
      if (normalized !== undefined) bindings[id] = normalized;
    }
  }
  const disabled = Array.isArray(source.disabled)
    ? Array.from(
        new Set(
          source.disabled.filter(
            (id): id is string => typeof id === 'string' && knownIds.has(id)
          )
        )
      )
    : [];
  const next: ShortcutPreferences = {};
  if (Object.keys(bindings).length > 0) next.bindings = bindings;
  if (disabled.length > 0) next.disabled = disabled;
  return next;
}

export function readStoredShortcutPreferences(): ShortcutPreferences {
  try {
    const raw = window.localStorage.getItem(SHORTCUTS_STORAGE_KEY);
    if (!raw) return {};
    return normalizeShortcutPreferences(JSON.parse(raw));
  } catch {
    return {};
  }
}

export function writeStoredShortcutPreferences(preferences: ShortcutPreferences): void {
  try {
    window.localStorage.setItem(SHORTCUTS_STORAGE_KEY, JSON.stringify(preferences));
  } catch {
    /* localStorage unavailable */
  }
}

export function isShortcutDisabled(id: ShortcutId, preferences: ShortcutPreferences): boolean {
  return Boolean(preferences.disabled?.includes(id));
}

export function getConfiguredBinding(
  id: ShortcutId,
  preferences: ShortcutPreferences
): Hotkey | null {
  const bindings = preferences.bindings;
  if (bindings && Object.prototype.hasOwnProperty.call(bindings, id)) {
    const value = bindings[id];
    if (value === null) return null;
    if (typeof value === 'string') return value as Hotkey;
    return [...value] as Hotkey;
  }
  return shortcutDefinitionById[id].defaultHotkey;
}

export function getEffectiveBinding(
  id: ShortcutId,
  preferences: ShortcutPreferences
): Hotkey | null {
  if (isShortcutDisabled(id, preferences)) return null;
  return getConfiguredBinding(id, preferences);
}

export function isShortcutCustomized(
  id: ShortcutId,
  preferences: ShortcutPreferences
): boolean {
  const hasBinding = Boolean(
    preferences.bindings &&
      Object.prototype.hasOwnProperty.call(preferences.bindings, id) &&
      !bindingsEqual(preferences.bindings[id], shortcutDefinitionById[id].defaultHotkey)
  );
  return hasBinding || isShortcutDisabled(id, preferences);
}

export function bindingsEqual(
  left: ShortcutBinding | null | undefined,
  right: Hotkey | null | undefined
): boolean {
  if (left == null || right == null) return left == null && right == null;
  if (typeof left === 'string' && typeof right === 'string') {
    return areHotkeysEqual(left as Hotkey, right as Hotkey);
  }
  if (Array.isArray(left) && Array.isArray(right)) {
    return areHotkeysEqual(left as Hotkey, right as Hotkey);
  }
  return JSON.stringify(left) === JSON.stringify(right);
}

export function getEffectiveHotkeyMap(
  preferences: ShortcutPreferences
): Record<string, Hotkey | null> {
  const map: Record<string, Hotkey | null> = {};
  for (const definition of shortcutDefinitions) {
    map[definition.id] = getEffectiveBinding(definition.id, preferences);
  }
  return map;
}

/**
 * Library-compatible custom hotkey overrides for HotkeysProvider.
 * Disabled shortcuts are passed as `null` (unbound) so the provider mirrors
 * the same effective state our hooks register.
 */
export function toCustomHotkeys(
  preferences: ShortcutPreferences
): Record<string, Hotkey | null> {
  const custom: Record<string, Hotkey | null> = {};
  const disabled = new Set(preferences.disabled ?? []);
  for (const definition of shortcutDefinitions) {
    if (disabled.has(definition.id)) {
      custom[definition.id] = null;
      continue;
    }
    const bindings = preferences.bindings;
    if (bindings && Object.prototype.hasOwnProperty.call(bindings, definition.id)) {
      const value = bindings[definition.id];
      if (value === null) custom[definition.id] = null;
      else if (typeof value === 'string') custom[definition.id] = value as Hotkey;
      else custom[definition.id] = [...value] as Hotkey;
    }
  }
  return custom;
}

export interface ShortcutConflict {
  id: ShortcutId;
  otherId: ShortcutId;
  platform: string;
}

/** Existing collisions among the effective bindings (for warning badges). */
export function findExistingShortcutConflicts(
  preferences: ShortcutPreferences
): ShortcutConflict[] {
  const effective: Record<string, { hotkey: Hotkey | null; scope: string }> = {};
  for (const definition of shortcutDefinitions) {
    effective[definition.id] = {
      hotkey: getEffectiveBinding(definition.id, preferences),
      scope: definition.scope,
    };
  }
  const conflicts = findAppHotkeyConflicts(effective);
  const result: ShortcutConflict[] = [];
  for (const conflict of conflicts) {
    const [first, second] = conflict.ids;
    if (!first || !second) continue;
    result.push({
      id: first as ShortcutId,
      otherId: second as ShortcutId,
      platform: conflict.platform,
    });
  }
  return result;
}

/** Other shortcuts that would collide if `id` used `candidate`. */
export function findShortcutConflicts(
  id: ShortcutId,
  candidate: Hotkey | null,
  preferences: ShortcutPreferences
): ShortcutConflict[] {
  if (!candidate) return [];
  const effective: Record<string, { hotkey: Hotkey | null; scope: string }> = {};
  for (const definition of shortcutDefinitions) {
    effective[definition.id] =
      definition.id === id
        ? { hotkey: candidate, scope: definition.scope }
        : {
            hotkey: getEffectiveBinding(definition.id, preferences),
            scope: definition.scope,
          };
  }
  const conflicts = findAppHotkeyConflicts(effective);
  const result: ShortcutConflict[] = [];
  for (const conflict of conflicts) {
    const [first, second] = conflict.ids;
    if (first !== id && second !== id) continue;
    const other = first === id ? second : first;
    if (!other) continue;
    result.push({ id, otherId: other as ShortcutId, platform: conflict.platform });
  }
  return result;
}

/** Default bindings as a record, useful for tests and settings. */
export function getDefaultShortcutBindings(): Record<ShortcutId, Hotkey | null> {
  return Object.fromEntries(
    shortcutDefinitions.map((definition) => [definition.id, definition.defaultHotkey])
  ) as Record<ShortcutId, Hotkey | null>;
}

export { shortcutCatalog };
