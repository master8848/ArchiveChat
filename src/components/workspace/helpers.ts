import type {
  Chat,
  ParsedFilterToken,
  Part,
  SearchRole,
  SearchScope,
  SortOption,
  TagMatchMode,
} from '../../types/vault';
import { chatMatchesFilters, getChatByteTotals } from '../../utils/format';
import type {
  RemoteSearch,
  SnippetLabel,
  WorkspaceResultRow,
} from './types';

export interface LivePartCounts {
  thinking: number;
  tool_call: number;
  tool_output: number;
}

export function getLivePartCounts(chat: Chat): LivePartCounts {
  const counts: LivePartCounts = {
    thinking: 0,
    tool_call: 0,
    tool_output: 0,
  };
  for (const m of chat.messages) {
    for (const p of m.parts) {
      if (p.state !== 'live') continue;
      if (p.class === 'thinking') counts.thinking += 1;
      if (p.class === 'tool_call') counts.tool_call += 1;
      if (p.class === 'tool_output') counts.tool_output += 1;
    }
  }
  return counts;
}

export function getMessageClipboardText(parts: Part[]): string {
  const text = parts
    .filter((p) => p.state === 'live' && p.class === 'text' && p.content)
    .map((p) => p.content)
    .join('\n\n')
    .trim();
  return (
    text ||
    parts
      .filter((p) => p.state === 'live' && p.content)
      .map((p) => p.content)
      .join('\n\n')
      .trim()
  );
}

export function getFirstTextSnippet(parts: Part[], role: string): string {
  return (
    parts.find((p) => p.class === 'text' && p.content)?.content?.slice(0, 56) ??
    `${role} message`
  );
}

export function getSearchScopeLabel(
  searchScope: SearchScope,
  searchRole: SearchRole
): string {
  if (searchScope === 'title') return 'Searching titles only';
  if (searchRole === 'all') return 'Searching titles & all messages';
  if (searchRole === 'user') return 'Searching your prompts';
  if (searchRole === 'assistant') return 'Searching AI replies';
  return 'Searching tools & thinking';
}

export function buildWorkspaceResults(args: {
  nonTrashed: Chat[];
  tokens: ParsedFilterToken[];
  freeText: string;
  tagMatchMode: TagMatchMode;
  searchScope: SearchScope;
  searchRole: SearchRole;
  sortBy: SortOption;
  remoteSearch?: RemoteSearch | null;
}): WorkspaceResultRow[] {
  const {
    nonTrashed,
    tokens,
    freeText,
    tagMatchMode,
    searchScope,
    searchRole,
    sortBy,
    remoteSearch,
  } = args;
  const list: WorkspaceResultRow[] = [];
  const remoteActive = Boolean(remoteSearch?.active);

  for (const chat of nonTrashed) {
    if (remoteActive && remoteSearch) {
      if (!remoteSearch.ids.has(chat.chat_id)) continue;
      const hit = remoteSearch.hitByChatId?.get(chat.chat_id);
      let snippet: string | undefined;
      let snippetLabel: SnippetLabel | undefined;
      let matchedMessageId: string | undefined;
      if (hit) {
        snippet = hit.snippet.replace(/<\/?mark>/gi, '').trim() || undefined;
        matchedMessageId = hit.messageId;
        const partTypes = hit.partTypes ?? [];
        const kind = String(hit.kind ?? '').toLowerCase();
        if (hit.role === 'user') snippetLabel = 'You';
        else if (
          kind.includes('reason') ||
          partTypes.includes('reasoning') ||
          partTypes.includes('thinking')
        ) {
          snippetLabel = 'Thinking';
        } else if (
          kind.startsWith('tool') ||
          partTypes.some((type) => type.startsWith('tool'))
        ) {
          snippetLabel = 'Tool';
        } else {
          snippetLabel = 'AI';
        }
      }
      list.push({
        chat,
        snippet,
        snippetLabel,
        matchedMessageId,
      });
      continue;
    }

    const m = chatMatchesFilters(
      chat,
      tokens,
      freeText,
      false,
      tagMatchMode,
      searchScope,
      searchRole
    );
    if (m.matched) {
      list.push({
        chat,
        snippet: m.snippet,
        snippetLabel: m.snippetLabel,
        matchedMessageId: m.matchedMessageId,
      });
    }
  }
  list.sort((a, b) => {
    if (sortBy === 'newest') {
      return new Date(b.chat.created_at).getTime() - new Date(a.chat.created_at).getTime();
    }
    if (sortBy === 'oldest') {
      return new Date(a.chat.created_at).getTime() - new Date(b.chat.created_at).getTime();
    }
    if (sortBy === 'largest') {
      return getChatByteTotals(b.chat).compressed - getChatByteTotals(a.chat).compressed;
    }
    return b.chat.messages.length - a.chat.messages.length;
  });
  return list;
}
