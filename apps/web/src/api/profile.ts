import { fetchJson } from './client';

export interface ProfilePreferences {
  displayName?: string;
  avatarDataUrl?: string;
  assistantAvatarDataUrl?: string;
  providerLogos?: Record<string, string>;
}

export interface ProfilePreferencesPatch {
  displayName?: string;
  avatarDataUrl?: string | null;
  assistantAvatarDataUrl?: string | null;
  providerLogos?: Record<string, string> | null;
}

export const PROFILE_PREFERENCES_EVENT = 'archive-chat:profile-preferences-changed';

export function normalizeProfilePreferences(raw: unknown): ProfilePreferences {
  const value = (raw ?? {}) as Record<string, unknown>;
  const preferences: ProfilePreferences = {};
  if (typeof value.displayName === 'string' && value.displayName.trim()) {
    preferences.displayName = value.displayName.trim();
  }
  if (typeof value.avatarDataUrl === 'string' && value.avatarDataUrl) {
    preferences.avatarDataUrl = value.avatarDataUrl;
  }
  if (typeof value.assistantAvatarDataUrl === 'string' && value.assistantAvatarDataUrl) {
    preferences.assistantAvatarDataUrl = value.assistantAvatarDataUrl;
  }
  if (value.providerLogos && typeof value.providerLogos === 'object' && !Array.isArray(value.providerLogos)) {
    const logos: Record<string, string> = {};
    for (const [key, logo] of Object.entries(value.providerLogos as Record<string, unknown>)) {
      if (typeof logo === 'string' && logo) logos[key] = logo;
    }
    if (Object.keys(logos).length > 0) preferences.providerLogos = logos;
  }
  return preferences;
}

export function emitProfilePreferences(preferences: ProfilePreferences): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent<ProfilePreferences>(PROFILE_PREFERENCES_EVENT, {
      detail: preferences,
    }),
  );
}

export async function fetchProfilePreferences(): Promise<ProfilePreferences> {
  const payload = await fetchJson<{ preferences?: unknown }>('/api/preferences');
  return normalizeProfilePreferences(payload?.preferences);
}

export async function saveProfilePreferences(
  patch: ProfilePreferencesPatch,
): Promise<ProfilePreferences> {
  const payload = await fetchJson<{ preferences?: unknown }>('/api/preferences', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  const saved = normalizeProfilePreferences(payload?.preferences ?? patch);
  emitProfilePreferences(saved);
  return saved;
}
