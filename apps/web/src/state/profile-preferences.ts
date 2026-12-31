import { useEffect, useState } from 'react';
import {
  PROFILE_PREFERENCES_EVENT,
  fetchProfilePreferences,
  normalizeProfilePreferences,
  type ProfilePreferences,
} from '../api/profile';

let cached: ProfilePreferences | null = null;
let inflight: Promise<ProfilePreferences> | null = null;
let windowBound = false;
const listeners = new Set<() => void>();

function notifyListeners(): void {
  for (const listener of listeners) listener();
}

function ensureWindowListener(): void {
  if (windowBound || typeof window === 'undefined') return;
  windowBound = true;
  window.addEventListener(PROFILE_PREFERENCES_EVENT, (event) => {
    const detail = (event as CustomEvent<unknown>).detail;
    if (detail && typeof detail === 'object') {
      cached = normalizeProfilePreferences(detail);
      notifyListeners();
    }
  });
}

export function getCachedProfilePreferences(): ProfilePreferences {
  return cached ?? {};
}

export function setCachedProfilePreferences(preferences: ProfilePreferences): void {
  cached = normalizeProfilePreferences(preferences);
  notifyListeners();
}

export async function refreshProfilePreferences(force = false): Promise<ProfilePreferences> {
  ensureWindowListener();
  if (cached && !force) return cached;
  if (!inflight) {
    inflight = fetchProfilePreferences()
      .then((preferences) => {
        cached = preferences;
        inflight = null;
        notifyListeners();
        return preferences;
      })
      .catch(() => {
        // Cache an empty profile so message rows do not refetch on every render.
        cached = {};
        inflight = null;
        notifyListeners();
        return cached;
      });
  }
  return inflight;
}

export function useProfilePreferences(): ProfilePreferences {
  ensureWindowListener();
  const [preferences, setPreferences] = useState<ProfilePreferences>(
    () => cached ?? {},
  );

  useEffect(() => {
    ensureWindowListener();
    let active = true;
    const onChange = () => {
      if (active) setPreferences(cached ?? {});
    };
    listeners.add(onChange);
    if (!cached) {
      void refreshProfilePreferences().then((next) => {
        if (active) setPreferences(next);
      });
    }
    return () => {
      active = false;
      listeners.delete(onChange);
    };
  }, []);

  return preferences;
}

export function resetProfilePreferencesCacheForTests(): void {
  cached = null;
  inflight = null;
  listeners.clear();
}
