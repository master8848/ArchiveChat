/**
 * chat-scroll-memory.ts
 *
 * Remembers where the reader was scrolled in each chat so switching tabs (or
 * reloading the page within the same browser session) restores the view.
 *
 * Two coordinates are stored:
 * - `scrollTop`: fast fallback when the DOM has changed too much.
 * - `anchorId` / `anchorOffset`: the message at the top edge of the viewport
 *   and its offset from the viewport top. Restoring against that anchor keeps
 *   the same line in view even when rows above were re-measured (virtualized
 *   lists) or content height changed.
 */

export interface ChatScrollSnapshot {
  scrollTop: number;
  anchorId: string | null;
  anchorOffset: number;
}

const STORAGE_KEY = 'cv.chatScrollPositions.v1';
const MAX_STORED_CHATS = 200;
const PERSIST_DEBOUNCE_MS = 150;

const snapshots = new Map<string, ChatScrollSnapshot>();
let hydrated = false;
let persistTimer: number | null = null;

function isSnapshot(value: unknown): value is ChatScrollSnapshot {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.scrollTop === 'number' &&
    Number.isFinite(candidate.scrollTop) &&
    (candidate.anchorId === null || typeof candidate.anchorId === 'string') &&
    typeof candidate.anchorOffset === 'number' &&
    Number.isFinite(candidate.anchorOffset)
  );
}

function storage(): Storage | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

function hydrate(): void {
  if (hydrated) return;
  hydrated = true;
  const store = storage();
  if (!store) return;
  try {
    const raw = store.getItem(STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return;
    for (const [chatId, value] of Object.entries(parsed)) {
      if (isSnapshot(value)) snapshots.set(chatId, value);
    }
  } catch {
    /* corrupted or unavailable storage */
  }
}

function persist(): void {
  const store = storage();
  if (!store) return;
  try {
    store.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(snapshots)));
  } catch {
    /* quota or private-mode failure */
  }
}

function schedulePersist(): void {
  if (typeof window === 'undefined' || persistTimer !== null) return;
  persistTimer = window.setTimeout(() => {
    persistTimer = null;
    persist();
  }, PERSIST_DEBOUNCE_MS);
}

export function readChatScrollSnapshot(chatId: string): ChatScrollSnapshot | null {
  if (!chatId) return null;
  hydrate();
  const snapshot = snapshots.get(chatId);
  return snapshot ? { ...snapshot } : null;
}

export function writeChatScrollSnapshot(
  chatId: string,
  snapshot: ChatScrollSnapshot,
): void {
  if (!chatId) return;
  hydrate();
  snapshots.delete(chatId);
  snapshots.set(chatId, snapshot);
  while (snapshots.size > MAX_STORED_CHATS) {
    const oldest = snapshots.keys().next();
    if (oldest.done) break;
    snapshots.delete(oldest.value);
  }
  schedulePersist();
}

export function findMessageElement(
  viewport: HTMLElement,
  messageId: string,
): HTMLElement | null {
  const nodes = viewport.querySelectorAll<HTMLElement>('[data-message-id]');
  for (const node of nodes) {
    if (node.dataset.messageId === messageId) return node;
  }
  return null;
}

/**
 * Captures the current viewport as a snapshot. The anchor is the message
 * closest to (or just above) the top edge, so small height shifts do not move
 * the restored view far from where the user left it.
 */
export function captureChatScrollSnapshot(
  viewport: HTMLElement,
): ChatScrollSnapshot {
  const scrollTop = viewport.scrollTop;
  const viewportRect = viewport.getBoundingClientRect();
  const nodes = viewport.querySelectorAll<HTMLElement>('[data-message-id]');

  let aboveId: string | null = null;
  let aboveOffset = 0;
  let aboveTop = Number.NEGATIVE_INFINITY;
  let belowId: string | null = null;
  let belowOffset = 0;

  for (const node of nodes) {
    const id = node.dataset.messageId;
    if (!id) continue;
    const rect = node.getBoundingClientRect();
    if (rect.height <= 0) continue;
    const offset = rect.top - viewportRect.top;
    if (offset <= 1) {
      if (offset > aboveTop) {
        aboveTop = offset;
        aboveId = id;
        aboveOffset = offset;
      }
    } else if (belowId === null) {
      belowId = id;
      belowOffset = offset;
    }
  }

  if (aboveId) return { scrollTop, anchorId: aboveId, anchorOffset: aboveOffset };
  if (belowId) return { scrollTop, anchorId: belowId, anchorOffset: belowOffset };
  return { scrollTop, anchorId: null, anchorOffset: 0 };
}

export function rememberChatScrollPosition(
  chatId: string,
  viewport: HTMLElement,
): void {
  if (!chatId) return;
  writeChatScrollSnapshot(chatId, captureChatScrollSnapshot(viewport));
}

/** Test helper: clears in-memory and persisted positions. */
export function resetChatScrollMemory(): void {
  snapshots.clear();
  hydrated = true;
  if (persistTimer !== null && typeof window !== 'undefined') {
    window.clearTimeout(persistTimer);
    persistTimer = null;
  }
  const store = storage();
  if (!store) return;
  try {
    store.removeItem(STORAGE_KEY);
  } catch {
    /* ignore */
  }
}
