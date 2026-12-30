import type { CSSProperties, ReactNode } from 'react';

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

export function loadFolderPrefs(): Record<string, FolderPref> {
  try {
    if (typeof window === 'undefined') return {};
    const raw = window.localStorage.getItem(FOLDER_PREF_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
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
    return {};
  }
}

export function saveFolderPrefs(prefs: Record<string, FolderPref>) {
  try {
    if (typeof window === 'undefined') return;
    window.localStorage.setItem(FOLDER_PREF_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage failures (private mode, quota, etc.)
  }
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
      className={className}
      style={style}
    >
      {body}
    </svg>
  );
}
