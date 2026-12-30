import type {
  Chat,
  Message,
  ParsedFilterToken,
  PartClass,
  QuarantineEntry,
  SearchRole,
  SearchScope,
  SourcePlatform,
  StorageStats,
  TagMatchMode,
} from '../types/vault';

const PLACEHOLDER_TITLES = new Set([
  '',
  'untitled',
  'untitled session',
  'untitled conversation',
  'new session',
  'new chat',
]);

export function isPlaceholderTitle(title: string | null | undefined): boolean {
  return PLACEHOLDER_TITLES.has(String(title ?? '').trim().toLowerCase());
}

const FILTER_KEYS = [
  'provider',
  'tag',
  'project',
  'import',
  'is',
  'has',
  'before',
  'after',
  'chatTitle',
] as const;

/**
 * True while the search box contains an uncommitted filter expression such as
 * `has:subagent` or `pro` (a filter-key prefix that opens the suggestions box).
 * Search should wait until the user commits the filter with Enter or picks a
 * suggestion, instead of treating the draft as free text.
 */
export function isFilterDraftText(value: string): boolean {
  const trimmed = value.trimStart();
  if (!trimmed) return false;
  const lower = trimmed.toLowerCase();
  if (trimmed.startsWith('#') || trimmed.startsWith('-#') || lower.startsWith('-tag:')) {
    return true;
  }
  const colonIdx = lower.indexOf(':');
  if (colonIdx > 0) {
    return (FILTER_KEYS as readonly string[]).includes(lower.slice(0, colonIdx));
  }
  if (/\s/.test(trimmed)) return false;
  return FILTER_KEYS.some(
    (key) => lower.length <= key.length && key.toLowerCase().startsWith(lower),
  );
}

export function titleFromText(text: string | null | undefined, maxLength = 90): string | null {
  const line =
    String(text ?? '')
      .split(/\r?\n/)
      .map((part) => part.trim())
      .find((part) => part.length > 0) ?? '';
  if (!line) return null;
  if (line.length <= maxLength) return line;
  return `${line.slice(0, maxLength - 1).trimEnd()}…`;
}

export function titleFromMessages(messages: Message[]): string | null {
  for (const message of messages) {
    if (message.role !== 'user') continue;
    for (const part of message.parts) {
      if (part.state !== 'live' || part.class !== 'text') continue;
      const candidate = titleFromText(part.content);
      if (candidate) return candidate;
    }
  }
  return null;
}

export function importTagFromId(importId: string, vendor?: string | null): string {
  const vendorSlug =
    String(vendor ?? 'import')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 24) || 'import';
  const suffix =
    importId
      .replace(/^import[_-]?/i, '')
      .replace(/[^a-zA-Z0-9]/g, '')
      .slice(0, 8)
      .toLowerCase() || 'batch';
  return `import-${vendorSlug}-${suffix}`;
}

export const SOURCE_LABELS: Record<SourcePlatform, string> = {
  claude_code: 'Claude Code',
  opencode: 'OpenCode',
  codex: 'Codex',
  pi: 'Pi',
  jcode: 'Jcode',
  antigravity: 'Antigravity',
  claude: 'Claude',
  chatgpt: 'ChatGPT',
  gemini: 'Gemini',
};

export function sourcePlatformFor(value: string | null | undefined): SourcePlatform | null {
  const candidate = String(value ?? '').trim().toLowerCase();
  if (!candidate) return null;
  if (candidate.includes('opencode')) return 'opencode';
  if (candidate.includes('antigravity') || candidate === 'agy') return 'antigravity';
  if (candidate.includes('jcode') || candidate.includes('j-code')) return 'jcode';
  if (
    candidate.includes('claude-code') ||
    candidate.includes('claude_code') ||
    candidate.includes('claudecode')
  ) {
    return 'claude_code';
  }
  if (candidate.includes('codex')) return 'codex';
  if (candidate.includes('claude')) return 'claude';
  if (candidate.includes('chatgpt') || candidate.includes('openai')) return 'chatgpt';
  if (candidate.includes('gemini')) return 'gemini';
  if (/^pi($|[-_: ])/.test(candidate) || candidate.includes('pi-coding')) return 'pi';
  return null;
}

export function sourceDisplayLabel(
  value: string | null | undefined,
  fallback?: string | null
): string {
  const platform = sourcePlatformFor(value);
  if (platform) return SOURCE_LABELS[platform];
  const clean = String(fallback ?? value ?? '').trim();
  return clean || 'Source';
}

export const SOURCE_KEYS: Record<string, SourcePlatform> = {
  'claude-code': 'claude_code',
  claudecode: 'claude_code',
  claude_code: 'claude_code',
  opencode: 'opencode',
  codex: 'codex',
  pi: 'pi',
  jcode: 'jcode',
  antigravity: 'antigravity',
  agy: 'antigravity',
  claude: 'claude',
  chatgpt: 'chatgpt',
  gemini: 'gemini',
};

export const SOURCE_SLUG: Record<SourcePlatform, string> = {
  claude_code: 'claude-code',
  opencode: 'opencode',
  codex: 'codex',
  pi: 'pi',
  jcode: 'jcode',
  antigravity: 'antigravity',
  claude: 'claude',
  chatgpt: 'chatgpt',
  gemini: 'gemini',
};

export const PART_CLASS_LABELS: Record<PartClass, string> = {
  text: 'Text',
  thinking: 'Thinking',
  tool_call: 'Tool call',
  tool_output: 'Tool output',
  attachment: 'Attachment',
};

export const CODING_PROVIDERS = new Set<SourcePlatform>([
  'claude_code',
  'opencode',
  'codex',
  'pi',
  'jcode',
  'antigravity',
]);

export function formatBytes(bytes: number): string {
  if (bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(kb >= 100 ? 0 : 1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(mb >= 100 ? 0 : 1)} MB`;
  const gb = mb / 1024;
  return `${gb.toFixed(2)} GB`;
}

export function formatShortDate(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export function formatTime(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

export function getChatByteTotals(chat: Chat): {
  raw: number;
  compressed: number;
  liveRaw: number;
  partCount: number;
  classes: Set<PartClass>;
  stubCount: number;
  prunedCount: number;
} {
  let raw = 0;
  let compressed = 0;
  let liveRaw = 0;
  let partCount = 0;
  let stubCount = 0;
  let prunedCount = 0;
  const classes = new Set<PartClass>();

  for (const msg of chat.messages) {
    for (const part of msg.parts) {
      partCount += 1;
      classes.add(part.class);
      if (part.state === 'live') {
        raw += part.raw_bytes;
        compressed += part.compressed_bytes;
        liveRaw += part.raw_bytes;
      } else if (part.state === 'stub') {
        stubCount += 1;
      } else if (part.state === 'pruned') {
        prunedCount += 1;
      }
    }
  }

  return { raw, compressed, liveRaw, partCount, classes, stubCount, prunedCount };
}

export function getChatSizeBytes(chat: Chat): number {
  return chat.size_bytes ?? getChatByteTotals(chat).compressed;
}

export function compressionRatio(raw: number, compressed: number): string {
  if (raw <= 0 || compressed <= 0) return '—';
  const saved = Math.max(0, Math.round((1 - compressed / raw) * 100));
  return `${saved}% smaller`;
}

export function chatMatchesFilters(
  chat: Chat,
  tokens: ParsedFilterToken[],
  freeText: string,
  includeCold: boolean,
  tagMatchMode: TagMatchMode = 'all',
  searchScope: SearchScope = 'all',
  searchRole: SearchRole = 'all',
  allChats?: Chat[]
): {
  matched: boolean;
  snippet?: string;
  snippetLabel?: 'You' | 'AI' | 'Tool' | 'Thinking';
  matchedMessageId?: string;
  partClass?: PartClass;
  skippedCold?: boolean;
} {
  const explicitHidden = tokens.some(
    (t) => t.key === 'is' && t.value.toLowerCase() === 'hidden'
  );
  if (explicitHidden) {
    if (!chat.hidden) return { matched: false };
  } else if (chat.hidden) {
    return { matched: false };
  }

  const explicitCold = tokens.some(
    (t) =>
      (t.key === 'tier' && t.value.toLowerCase() === 'cold') ||
      (t.key === 'is' && t.value.toLowerCase() === 'cold')
  );

  // Handle tag inclusion tokens with AND/OR toggle
  const includeTags = tokens
    .filter((t) => t.key === 'tag')
    .map((t) => t.value.toLowerCase());
  if (includeTags.length > 0) {
    const chatTags = chat.import_tags.map((t) => t.toLowerCase());
    if (tagMatchMode === 'all') {
      if (!includeTags.every((t) => chatTags.includes(t))) {
        return { matched: false };
      }
    } else {
      if (!includeTags.some((t) => chatTags.includes(t))) {
        return { matched: false };
      }
    }
  }

  // Handle provider tokens as OR when multiple providers are selected
  const providerTokens = tokens.filter((t) => t.key === 'provider');
  if (providerTokens.length > 0) {
    const allowed = providerTokens
      .map((t) => SOURCE_KEYS[t.value.toLowerCase()])
      .filter(Boolean);
    if (!allowed.includes(chat.source)) {
      return { matched: false };
    }
  }

  // Repeated project / import tokens are ORed so multi-select matches any value
  const projectTokens = tokens.filter((t) => t.key === 'project');
  if (projectTokens.length > 0) {
    const proj = chat.project_name.toLowerCase();
    const ws = (chat.workspace_path ?? '').toLowerCase();
    const matchedProject = projectTokens.some((t) => {
      const val = t.value.toLowerCase();
      return proj.includes(val) || ws.includes(val);
    });
    if (!matchedProject) return { matched: false };
  }

  const importTokens = tokens.filter((t) => t.key === 'import');
  if (importTokens.length > 0) {
    const chatImport = (chat.import_id ?? '').toLowerCase();
    const matchedImport = importTokens.some(
      (t) => chatImport.length > 0 && chatImport.includes(t.value.toLowerCase()),
    );
    if (!matchedImport) return { matched: false };
  }

  const chatDateMs = new Date(chat.created_at).getTime();

  for (const tok of tokens) {
    const val = tok.value.toLowerCase();
    if (tok.key === 'provider' || tok.key === 'tag') continue;
    if (tok.key === 'import' || tok.key === 'project') continue;
    if (tok.key === 'excludeTag') {
      if (chat.import_tags.some((t) => t.toLowerCase() === val)) {
        return { matched: false };
      }
    } else if (tok.key === 'before') {
      const cutoff = new Date(`${val}T23:59:59Z`).getTime();
      if (!Number.isNaN(cutoff) && chatDateMs > cutoff) {
        return { matched: false };
      }
    } else if (tok.key === 'after') {
      const cutoff = new Date(`${val}T00:00:00Z`).getTime();
      if (!Number.isNaN(cutoff) && chatDateMs < cutoff) {
        return { matched: false };
      }
    } else if (tok.key === 'chatTitle') {
      if (!chat.title.toLowerCase().includes(val)) return { matched: false };
    } else if (tok.key === 'tier') {
      if (chat.tier !== val) return { matched: false };
    } else if (tok.key === 'is') {
      if (val === 'pinned' && !chat.pinned) return { matched: false };
      if (val === 'cold' && chat.tier !== 'cold') return { matched: false };
      if (val === 'live' && chat.tier !== 'live') return { matched: false };
      if (val === 'ascii' && !chat.has_ascii) return { matched: false };
      if (val === 'non-ascii' && chat.has_ascii) return { matched: false };
      if (val === 'stub') {
        const hasStub = chat.messages.some((m) =>
          m.parts.some((p) => p.state === 'stub')
        );
        if (!hasStub) return { matched: false };
      }
    } else if (tok.key === 'has') {
      const classes = new Set<PartClass>();
      for (const m of chat.messages) {
        for (const p of m.parts) classes.add(p.class);
      }
      if (val === 'thinking' && !classes.has('thinking')) return { matched: false };
      if (
        val === 'tools' &&
        !classes.has('tool_call') &&
        !classes.has('tool_output')
      ) {
        return { matched: false };
      }
      if (val === 'attachment' && !classes.has('attachment')) return { matched: false };
      if (
        (val === 'subagent' || val === 'subagents') &&
        !chat.messages.some((m) => m.subagent) &&
        !(allChats ?? []).some(
          (child) =>
            Boolean(child.parent_id?.trim()) &&
            child.parent_id?.trim() === chat.source_session_id,
        )
      ) {
        return { matched: false };
      }
      if (val === 'ascii' && !chat.has_ascii) return { matched: false };
    }
  }

  const q = freeText.trim().toLowerCase();
  if (!q) {
    if (!includeCold && !explicitCold && chat.tier === 'cold') {
      return { matched: false, skippedCold: true };
    }
    return { matched: true };
  }

  const matchesTitle = chat.title.toLowerCase().includes(q);
  const metaHaystack = [
    chat.title,
    chat.chat_id,
    chat.import_id ?? '',
    chat.project_name,
    chat.workspace_path ?? '',
    chat.note ?? '',
    ...(chat.files_touched ?? []),
    SOURCE_LABELS[chat.source],
    ...chat.import_tags,
  ]
    .join(' ')
    .toLowerCase();

  // Title-only mode skips scanning message bodies completely
  if (searchScope === 'title') {
    if (!matchesTitle) return { matched: false };
    if (!includeCold && !explicitCold && chat.tier === 'cold') {
      return { matched: false, skippedCold: true };
    }
    return { matched: true };
  }

  // Title + Chat mode with role filtering (All / User / AI / Tools)
  let snippet: string | undefined;
  let snippetLabel: 'You' | 'AI' | 'Tool' | 'Thinking' | undefined;
  let matchedMessageId: string | undefined;
  let partClass: PartClass | undefined;

  for (const msg of chat.messages) {
    for (const part of msg.parts) {
      if (part.state !== 'live' || !part.content) continue;

      if (searchRole === 'user' && msg.role !== 'user') continue;
      if (searchRole === 'assistant' && !(msg.role === 'assistant' && part.class === 'text')) continue;
      if (
        searchRole === 'tools' &&
        part.class !== 'tool_call' &&
        part.class !== 'tool_output' &&
        part.class !== 'thinking'
      ) {
        continue;
      }

      const idx = part.content.toLowerCase().indexOf(q);
      if (idx !== -1) {
        const start = Math.max(0, idx - 32);
        const end = Math.min(part.content.length, start + 140);
        snippet =
          (start > 0 ? '…' : '') +
          part.content.slice(start, end) +
          (end < part.content.length ? '…' : '');
        snippetLabel =
          msg.role === 'user'
            ? 'You'
            : part.class === 'thinking'
              ? 'Thinking'
              : part.class === 'tool_call' || part.class === 'tool_output'
                ? 'Tool'
                : 'AI';
        matchedMessageId = msg.message_id;
        partClass = part.class;
        break;
      }
    }
    if (snippet) break;
  }

  const matchesText =
    searchRole === 'all'
      ? Boolean(snippet) || metaHaystack.includes(q)
      : Boolean(snippet);

  if (!matchesText) return { matched: false };

  if (!includeCold && !explicitCold && chat.tier === 'cold') {
    return { matched: false, skippedCold: true };
  }

  return { matched: true, snippet, snippetLabel, matchedMessageId, partClass };
}

export function buildResumeCommand(chat: Chat): string {
  const cdPrefix = chat.workspace_path ? `cd ${chat.workspace_path} && ` : '';
  switch (chat.source) {
    case 'claude_code':
      return `${cdPrefix}claude --resume ${chat.source_session_id}`;
    case 'opencode':
      return `${cdPrefix}opencode -s ${chat.source_session_id}`;
    case 'codex':
      return `${cdPrefix}codex resume ${chat.source_session_id}`;
    case 'pi':
      return `${cdPrefix}pi --session ${chat.source_session_id}`;
    case 'jcode':
      return `${cdPrefix}jcode replay ${chat.source_session_id}`;
    default:
      return `# ${SOURCE_LABELS[chat.source]} session ${chat.source_session_id}`;
  }
}

export function buildCompactContextMarkdown(chat: Chat): string {
  const lines: string[] = [
    `# ${chat.title}`,
    `Source: ${SOURCE_LABELS[chat.source]} · Project: ${chat.project_name} · ${formatShortDate(chat.created_at)}`,
  ];
  if (chat.note?.trim()) {
    lines.push('', `> Note: ${chat.note.trim()}`);
  }
  if (chat.files_touched && chat.files_touched.length > 0) {
    lines.push('', `Files touched: ${chat.files_touched.join(', ')}`);
  }
  lines.push('');
  for (const msg of chat.messages) {
    const textParts = msg.parts
      .filter((p) => p.state === 'live' && p.class === 'text' && p.content)
      .map((p) => p.content!.trim());
    if (textParts.length === 0) continue;
    lines.push(`## ${msg.role === 'user' ? 'User' : 'Assistant'}`);
    lines.push(textParts.join('\n\n'));
    lines.push('');
  }
  return lines.join('\n');
}

export function formatFilterQuerySummary(
  tokens: ParsedFilterToken[],
  freeText: string,
  tagMatchMode: TagMatchMode = 'all'
): string {
  const parts = tokens.map((t) =>
    t.key === 'excludeTag' ? `-tag:${t.value}` : `${t.key}:${t.value}`
  );
  const tagCount = tokens.filter((t) => t.key === 'tag').length;
  if (tagCount > 1 && tagMatchMode === 'any') {
    parts.push('(tags:any)');
  }
  if (freeText.trim()) parts.push(`"${freeText.trim()}"`);
  return parts.join(' ') || 'All active chats';
}

export function computeStorageStats(
  chats: Chat[],
  quarantine: QuarantineEntry[],
  dedupSavedBytes: number,
  sharedBytes: number,
  compactedOffset: number
): StorageStats {
  const bytesByClass: Record<PartClass, { raw: number; compressed: number }> = {
    text: { raw: 0, compressed: 0 },
    thinking: { raw: 0, compressed: 0 },
    tool_call: { raw: 0, compressed: 0 },
    tool_output: { raw: 0, compressed: 0 },
    attachment: { raw: 0, compressed: 0 },
  };

  let liveChats = 0;
  let coldChats = 0;
  let hiddenChats = 0;
  let trashedChats = 0;
  let totalMessages = 0;
  let totalParts = 0;
  let stubParts = 0;
  let prunedParts = 0;
  let purgedParts = 0;
  let totalRawBytes = 0;
  let totalCompressedBytes = 0;
  let trashBytes = 0;
  let liveThinkingCount = 0;
  let liveThinkingBytes = 0;
  let liveToolOutputCount = 0;
  let liveToolOutputBytes = 0;

  for (const chat of chats) {
    if (chat.trashed) {
      trashedChats += 1;
      const totals = getChatByteTotals(chat);
      trashBytes += totals.compressed;
    } else {
      if (chat.tier === 'cold') coldChats += 1;
      else liveChats += 1;
      if (chat.hidden) hiddenChats += 1;
    }

    totalMessages += chat.messages.length;
    for (const msg of chat.messages) {
      for (const part of msg.parts) {
        totalParts += 1;
        if (part.state === 'live') {
          bytesByClass[part.class].raw += part.raw_bytes;
          bytesByClass[part.class].compressed += part.compressed_bytes;
          totalRawBytes += part.raw_bytes;
          totalCompressedBytes += part.compressed_bytes;
          if (!chat.trashed && part.class === 'thinking') {
            liveThinkingCount += 1;
            liveThinkingBytes += part.raw_bytes;
          }
          if (!chat.trashed && part.class === 'tool_output') {
            liveToolOutputCount += 1;
            liveToolOutputBytes += part.raw_bytes;
          }
        } else if (part.state === 'stub') {
          stubParts += 1;
        } else if (part.state === 'pruned') {
          prunedParts += 1;
        } else if (part.state === 'purged') {
          purgedParts += 1;
        }
      }
    }
  }

  const quarantineBytes = quarantine.reduce((sum, q) => sum + q.bytes, 0);
  const reclaimableBytes = Math.max(
    0,
    quarantineBytes + trashBytes + 148200 - compactedOffset
  );

  const asciiCandidateChats = chats
    .filter((c) => !c.trashed && c.has_ascii)
    .sort((a, b) => b.ascii_ratio - a.ascii_ratio);

  return {
    totalChats: chats.length,
    liveChats,
    coldChats,
    hiddenChats,
    trashedChats,
    totalMessages,
    totalParts,
    stubParts,
    prunedParts,
    purgedParts,
    totalRawBytes,
    totalCompressedBytes,
    bytesByClass,
    sharedBytes,
    dedupSavedBytes,
    quarantineBytes,
    trashBytes,
    reclaimableBytes,
    asciiCandidateChats,
    liveThinkingCount,
    liveThinkingBytes,
    liveToolOutputCount,
    liveToolOutputBytes,
  };
}
