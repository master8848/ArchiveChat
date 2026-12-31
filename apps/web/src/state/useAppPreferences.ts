/**
 * useAppPreferences.ts
 *
 * What is in this file:
 * - `useAppPreferences`: UI theme/preference state for the app controller.
 * - Initializes theme mode, theme preset, accent color, theme radius, rail
 *   side and chat layout from localStorage readers.
 * - Hydrates preferences from the server (`getUiPreferences`) once on mount,
 *   applies theme classes/dataset/CSS variables to the document root and
 *   mirrors changes back to localStorage, then persists hydrated changes via
 *   `saveUiPreferences`.
 */

import { useEffect, useState } from 'react';
import { getUiPreferences, saveUiPreferences } from '../api/client';
import type {
  AccentColor,
  ChatLayoutMode,
  RailSide,
  ShortcutPreferences,
  ThemeMode,
  ThemePreset,
  ThemeRadius,
} from '../types/vault';
import {
  ACCENT_COLOR_VALUES,
  THEME_PRESET_VALUES,
} from '@archive-chat/shared/appearance';
import {
  ACCENT_STORAGE_KEY,
  CHAT_LAYOUT_STORAGE_KEY,
  RAIL_SIDE_STORAGE_KEY,
  THEME_MODE_STORAGE_KEY,
  THEME_PRESET_STORAGE_KEY,
  THEME_RADIUS_STORAGE_KEY,
  THEME_RADIUS_VALUES,
  flippedChatLayoutOnRead,
  readStoredAccent,
  readStoredChatLayout,
  readStoredRailSide,
  readStoredThemeMode,
  readStoredThemePreset,
  readStoredThemeRadius,
} from './app-controller-helpers';
import {
  normalizeShortcutPreferences,
  readStoredShortcutPreferences,
  writeStoredShortcutPreferences,
} from './shortcut-preferences';

export function useAppPreferences() {
  const [theme, setTheme] = useState<ThemeMode>(readStoredThemeMode);
  const [themePreset, setThemePreset] = useState<ThemePreset>(readStoredThemePreset);
  const [accent, setAccent] = useState<AccentColor>(readStoredAccent);
  const [themeRadius, setThemeRadius] = useState<ThemeRadius>(readStoredThemeRadius);
  const [railSide, setRailSide] = useState<RailSide>(readStoredRailSide);
  const [chatLayout, setChatLayout] = useState<ChatLayoutMode>(readStoredChatLayout);
  const [shortcutPreferences, setShortcutPreferences] = useState<ShortcutPreferences>(
    readStoredShortcutPreferences
  );
  const [prefsHydrated, setPrefsHydrated] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void getUiPreferences()
      .then((prefs) => {
        if (cancelled || !prefs) return;
        if (prefs.theme === 'light' || prefs.theme === 'dark') {
          setTheme(prefs.theme);
        }
        if (
          typeof prefs.themePreset === 'string' &&
          (THEME_PRESET_VALUES as readonly string[]).includes(prefs.themePreset)
        ) {
          setThemePreset(prefs.themePreset);
        }
        if (
          typeof prefs.accent === 'string' &&
          (ACCENT_COLOR_VALUES as readonly string[]).includes(prefs.accent)
        ) {
          setAccent(prefs.accent);
        }
        if (
          typeof prefs.themeRadius === 'string' &&
          prefs.themeRadius in THEME_RADIUS_VALUES
        ) {
          setThemeRadius(prefs.themeRadius);
        }
        if (prefs.railSide === 'left' || prefs.railSide === 'right') {
          setRailSide(prefs.railSide);
        }
        if (prefs.chatLayout === 'stacked' || prefs.chatLayout === 'aligned') {
          if (!(flippedChatLayoutOnRead && prefs.chatLayout === 'stacked')) {
            setChatLayout(prefs.chatLayout);
          }
        }
        if (prefs.shortcuts) {
          setShortcutPreferences(normalizeShortcutPreferences(prefs.shortcuts));
        }
      })
      .catch(() => {
        /* preferences endpoint unavailable; fall back to local storage */
      })
      .finally(() => {
        if (!cancelled) setPrefsHydrated(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('dark', theme === 'dark');
    root.dataset.themePreset = themePreset;
    root.dataset.accent = accent;
    root.style.colorScheme = theme;
    root.style.setProperty('--radius', THEME_RADIUS_VALUES[themeRadius]);
    try {
      window.localStorage.setItem(THEME_MODE_STORAGE_KEY, theme);
      window.localStorage.setItem(THEME_PRESET_STORAGE_KEY, themePreset);
      window.localStorage.setItem(ACCENT_STORAGE_KEY, accent);
      window.localStorage.setItem(THEME_RADIUS_STORAGE_KEY, themeRadius);
      window.localStorage.setItem(RAIL_SIDE_STORAGE_KEY, railSide);
      window.localStorage.setItem(CHAT_LAYOUT_STORAGE_KEY, chatLayout);
    } catch {
      /* localStorage unavailable */
    }
    writeStoredShortcutPreferences(shortcutPreferences);
  }, [theme, themePreset, accent, themeRadius, railSide, chatLayout, shortcutPreferences]);

  useEffect(() => {
    if (!prefsHydrated) return;
    void saveUiPreferences({
      theme,
      themePreset,
      accent,
      themeRadius,
      railSide,
      chatLayout,
      shortcuts: shortcutPreferences,
    }).catch(() => {
      /* keep local storage already updated */
    });
  }, [
    prefsHydrated,
    theme,
    themePreset,
    accent,
    themeRadius,
    railSide,
    chatLayout,
    shortcutPreferences,
  ]);

  return {
    theme,
    setTheme,
    themePreset,
    setThemePreset,
    accent,
    setAccent,
    themeRadius,
    setThemeRadius,
    railSide,
    setRailSide,
    chatLayout,
    setChatLayout,
    shortcutPreferences,
    setShortcutPreferences,
  };
}

