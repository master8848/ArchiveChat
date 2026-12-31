import { useSyncExternalStore, type CSSProperties, type ReactNode } from 'react';
import { Bookmark, Folder as FolderLucide, FolderOpen } from 'lucide-react';
import { SourceIcon } from '../ui/source-icon';

export type FolderIconDef = {
  id: string;
  label: string;
  body: ReactNode;
};

export const FOLDER_ICON_DEFS: FolderIconDef[] = [
  {
    id: 'folder',
    label: 'Folder',
    body: <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />,
  },
  {
    id: 'folder-open',
    label: 'Open folder',
    body: (
      <>
        <path d="M3 7a2 2 0 0 1 2-2h4l2 2h6a2 2 0 0 1 2 2v1" />
        <path d="M3 11h18l-2 7a2 2 0 0 1-2 1.5H5A2 2 0 0 1 3 18z" />
      </>
    ),
  },
  {
    id: 'star',
    label: 'Star',
    body: <path d="m12 3 2.7 5.5 6 .9-4.4 4.3 1 6-5.3-2.8L6.7 19.7l1-6L3.3 9.4l6-.9z" />,
  },
  {
    id: 'code',
    label: 'Code',
    body: (
      <>
        <path d="m9 8-5 4 5 4" />
        <path d="m15 8 5 4-5 4" />
      </>
    ),
  },
  {
    id: 'terminal',
    label: 'Terminal',
    body: (
      <>
        <path d="m4 17 6-6-6-6" />
        <path d="M12 19h8" />
      </>
    ),
  },
  {
    id: 'book',
    label: 'Book',
    body: <path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2z M6 3v14" />,
  },
  {
    id: 'rocket',
    label: 'Rocket',
    body: (
      <>
        <path d="M5 15c-1 2-1 5-1 5s3 0 5-1" />
        <path d="M9 15l-3-3c1-5 5-9 12-9 0 7-4 11-9 12z" />
        <path d="M14.5 8.5a1 1 0 1 0 2 0 1 1 0 0 0-2 0z" />
      </>
    ),
  },
  {
    id: 'heart',
    label: 'Heart',
    body: <path d="M12 20s-7-4.4-7-9.5A4 4 0 0 1 12 7a4 4 0 0 1 7 3.5C19 15.6 12 20 12 20z" />,
  },
  {
    id: 'bolt',
    label: 'Bolt',
    body: <path d="m13 3-8 11h6l-1 7 8-11h-6z" />,
  },
  {
    id: 'layers',
    label: 'Layers',
    body: (
      <>
        <path d="m12 3 9 5-9 5-9-5z" />
        <path d="m3 13 9 5 9-5" />
        <path d="m3 17 9 5 9-5" />
      </>
    ),
  },
  {
    id: 'globe',
    label: 'Globe',
    body: (
      <>
        <path d="M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z" />
        <path d="M3 12h18" />
        <path d="M12 3c3 3 3 15 0 18" />
        <path d="M12 3c-3 3-3 15 0 18" />
      </>
    ),
  },
  {
    id: 'database',
    label: 'Database',
    body: (
      <>
        <path d="M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3z" />
        <path d="M4 6v6c0 1.7 3.6 3 8 3s8-1.3 8-3V6" />
        <path d="M4 12v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6" />
      </>
    ),
  },
  {
    id: 'box',
    label: 'Box',
    body: (
      <>
        <path d="m12 3 8 4.5v9L12 21l-8-4.5v-9z" />
        <path d="M4 7.5 12 12l8-4.5" />
        <path d="M12 12v9" />
      </>
    ),
  },
  {
    id: 'flag',
    label: 'Flag',
    body: (
      <>
        <path d="M5 21V4" />
        <path d="M5 4h11l-2 4 2 4H5" />
      </>
    ),
  },
];

export const FOLDER_COLORS: { id: string; label: string; value: string }[] = [
  { id: 'default', label: 'Default', value: '' },
  { id: 'red', label: 'Red', value: '#ef4444' },
  { id: 'orange', label: 'Orange', value: '#f97316' },
  { id: 'amber', label: 'Amber', value: '#f59e0b' },
  { id: 'green', label: 'Green', value: '#22c55e' },
  { id: 'teal', label: 'Teal', value: '#14b8a6' },
  { id: 'blue', label: 'Blue', value: '#3b82f6' },
  { id: 'indigo', label: 'Indigo', value: '#6366f1' },
  { id: 'violet', label: 'Violet', value: '#8b5cf6' },
  { id: 'pink', label: 'Pink', value: '#ec4899' },
];

export type FolderPref = { icon?: string; color?: string };

export const FOLDER_PREF_STORAGE_KEY = 'ocv.sidebar.folderPrefs.v1';
const FOLDER_PREFS_EVENT = 'ocv:folder-prefs-changed';
const EMPTY_FOLDER_PREFS: Record<string, FolderPref> = {};

function parseFolderPrefs(raw: string | null): Record<string, FolderPref> {
  if (!raw) return EMPTY_FOLDER_PREFS;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return EMPTY_FOLDER_PREFS;
    }
    const out: Record<string, FolderPref> = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (!value || typeof value !== 'object') continue;
      const v = value as FolderPref;
      const pref: FolderPref = {};
      if (typeof v.icon === 'string' && v.icon) pref.icon = v.icon;
      if (typeof v.color === 'string' && v.color) pref.color = v.color;
      if (pref.icon || pref.color) out[key] = pref;
    }
    return out;
  } catch {
    return EMPTY_FOLDER_PREFS;
  }
}

let folderPrefsRaw: string | null | undefined;
let folderPrefsCache: Record<string, FolderPref> = EMPTY_FOLDER_PREFS;

export function loadFolderPrefs(): Record<string, FolderPref> {
  if (typeof window === 'undefined') return EMPTY_FOLDER_PREFS;
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(FOLDER_PREF_STORAGE_KEY);
  } catch {
    return EMPTY_FOLDER_PREFS;
  }
  if (raw === folderPrefsRaw) return folderPrefsCache;
  folderPrefsRaw = raw;
  folderPrefsCache = parseFolderPrefs(raw);
  return folderPrefsCache;
}

export function saveFolderPrefs(prefs: Record<string, FolderPref>) {
  if (typeof window === 'undefined') return;
  const raw = JSON.stringify(prefs);
  try {
    window.localStorage.setItem(FOLDER_PREF_STORAGE_KEY, raw);
  } catch {
    // Ignore storage failures (private mode, quota, etc.)
  }
  folderPrefsRaw = raw;
  folderPrefsCache = prefs;
  window.dispatchEvent(new Event(FOLDER_PREFS_EVENT));
}

function subscribeFolderPrefs(onChange: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  window.addEventListener(FOLDER_PREFS_EVENT, onChange);
  window.addEventListener('storage', onChange);
  return () => {
    window.removeEventListener(FOLDER_PREFS_EVENT, onChange);
    window.removeEventListener('storage', onChange);
  };
}

export function useFolderPrefs(): Record<string, FolderPref> {
  return useSyncExternalStore(subscribeFolderPrefs, loadFolderPrefs, () => EMPTY_FOLDER_PREFS);
}

const ACCENT_FALLBACK = '#3d8bff';
const accentListeners = new Set<() => void>();
let accentObserver: MutationObserver | null = null;
let accentCacheKey: string | null = null;
let accentCacheValue = ACCENT_FALLBACK;

function notifyAccentChange() {
  for (const listener of accentListeners) listener();
}

function ensureAccentObserver() {
  if (accentObserver || typeof MutationObserver === 'undefined' || typeof document === 'undefined') {
    return;
  }
  accentObserver = new MutationObserver(notifyAccentChange);
  accentObserver.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-accent', 'data-theme-preset', 'class', 'style'],
  });
}

function subscribeAccent(onChange: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  ensureAccentObserver();
  accentListeners.add(onChange);
  return () => {
    accentListeners.delete(onChange);
    if (accentListeners.size === 0) {
      accentObserver?.disconnect();
      accentObserver = null;
    }
  };
}

export function readAccentColor(): string {
  if (typeof document === 'undefined') return ACCENT_FALLBACK;
  const root = document.documentElement;
  const key = `${root.dataset.accent ?? ''}|${root.dataset.themePreset ?? ''}|${root.className}`;
  if (key === accentCacheKey) return accentCacheValue;
  accentCacheKey = key;
  let value = ACCENT_FALLBACK;
  try {
    const probe = document.createElement('span');
    probe.setAttribute('aria-hidden', 'true');
    probe.style.cssText =
      'position:fixed;width:0;height:0;overflow:hidden;visibility:hidden;pointer-events:none;color:var(--cv-accent)';
    document.body.appendChild(probe);
    const computed = getComputedStyle(probe).color;
    probe.remove();
    if (computed && computed !== 'rgba(0, 0, 0, 0)' && computed !== 'transparent') {
      value = computed;
    }
  } catch {
    // fall back to the default accent
  }
  accentCacheValue = value;
  return value;
}

export function useAccentColor(): string {
  return useSyncExternalStore(subscribeAccent, readAccentColor, () => ACCENT_FALLBACK);
}

export function projectFolderPrefKey(input: {
  projectId?: string | null;
  source: string;
  path?: string | null;
  name: string;
}): string {
  if (input.projectId) return `project:${input.projectId}`;
  return `folder:${input.source}:${input.path ?? input.name}`;
}

export function listFolderPrefKey(listId: string): string {
  return `list:${listId}`;
}

export function folderBasename(name: string): string {
  const trimmed = String(name ?? '').trim();
  if (!trimmed) return '';
  const withoutTrailing = trimmed.replace(/[\\/]+$/, '');
  if (!withoutTrailing) return trimmed;
  const parts = withoutTrailing.split(/[\\/]/);
  const last = parts[parts.length - 1];
  return last || withoutTrailing;
}

export function FolderIcon({
  name,
  className,
  style,
}: {
  name?: string;
  className?: string;
  style?: CSSProperties;
}) {
  const def = FOLDER_ICON_DEFS.find((d) => d.id === name);
  const body = def ? def.body : FOLDER_ICON_DEFS[0].body;
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      data-folder-icon={def?.id ?? 'folder'}
      className={className}
      style={style}
    >
      {body}
    </svg>
  );
}

export function FolderGlyph({
  source,
  prefKey,
  prefs,
  fallback = 'folder-open',
  className = 'h-4 w-4 shrink-0',
  style,
}: {
  source?: string | null;
  prefKey?: string;
  prefs?: Record<string, FolderPref>;
  fallback?: 'folder' | 'folder-open' | 'bookmark';
  className?: string;
  style?: CSSProperties;
}) {
  const storedPrefs = useFolderPrefs();
  const resolvedPrefs = prefs ?? storedPrefs;
  const pref = prefKey ? resolvedPrefs[prefKey] : undefined;
  if (source) {
    return <SourceIcon source={source} className={className} />;
  }
  if (pref?.icon) {
    return <FolderIcon name={pref.icon} className={className} style={style} />;
  }
  const iconStyle: CSSProperties = {
    color: pref?.color || 'var(--cv-accent)',
    ...style,
  };
  if (fallback === 'bookmark') {
    return <Bookmark className={className} style={iconStyle} aria-hidden="true" />;
  }
  if (fallback === 'folder') {
    return <FolderLucide className={className} style={iconStyle} aria-hidden="true" />;
  }
  return <FolderOpen className={className} style={iconStyle} aria-hidden="true" />;
}
