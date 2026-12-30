import type { Chat, Message, MessageComment } from '../../types/vault';

const COMMENTS_KEY = 'legacy-chats:message-comments:v1';
const AUTHOR_KEY = 'legacy-chats:comment-author:v1';

function storage(): Storage | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    return window.localStorage;
  } catch {
    return null;
  }
}

function isComment(value: unknown): value is MessageComment {
  if (!value || typeof value !== 'object') return false;
  const item = value as Record<string, unknown>;
  return (
    typeof item.id === 'string' &&
    typeof item.chat_id === 'string' &&
    typeof item.message_id === 'string' &&
    typeof item.text === 'string' &&
    typeof item.created_at === 'string'
  );
}

export function loadComments(): MessageComment[] {
  const store = storage();
  if (!store) return [];
  try {
    const raw = store.getItem(COMMENTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isComment).map((comment) => ({
      ...comment,
      chat_title: typeof comment.chat_title === 'string' ? comment.chat_title : '',
      snippet: typeof comment.snippet === 'string' ? comment.snippet : '',
      author: typeof comment.author === 'string' ? comment.author : '',
    }));
  } catch {
    return [];
  }
}

export function saveComments(comments: MessageComment[]): void {
  const store = storage();
  if (!store) return;
  try {
    store.setItem(COMMENTS_KEY, JSON.stringify(comments));
  } catch {
    // Storage can be unavailable or full; keep the in-memory state.
  }
}

export function loadCommentAuthor(): string {
  const store = storage();
  if (!store) return '';
  try {
    return store.getItem(AUTHOR_KEY) ?? '';
  } catch {
    return '';
  }
}

export function saveCommentAuthor(author: string): void {
  const store = storage();
  if (!store) return;
  try {
    store.setItem(AUTHOR_KEY, author.trim());
  } catch {
    // ignore
  }
}

export function messageCommentSnippet(message: Message): string {
  const text = message.parts.find(
    (part) => part.state === 'live' && part.class === 'text' && part.content?.trim()
  )?.content;
  const fallback = message.parts.find(
    (part) => part.state === 'live' && part.content?.trim()
  )?.content;
  return (text ?? fallback ?? '').trim().replace(/\s+/g, ' ').slice(0, 140);
}

export function createComment(input: {
  chat: Chat;
  message: Message;
  text: string;
  author: string;
}): MessageComment {
  const now = new Date().toISOString();
  return {
    id: `cmt-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    chat_id: input.chat.chat_id,
    chat_title: input.chat.title,
    message_id: input.message.message_id,
    snippet: messageCommentSnippet(input.message),
    author: input.author.trim(),
    text: input.text.trim(),
    created_at: now,
    updated_at: now,
  };
}
