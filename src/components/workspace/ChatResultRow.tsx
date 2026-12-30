import type { RefObject } from 'react';
import {
  Download,
  Eye,
  EyeOff,
  FileCode2,
  Info,
  MoreHorizontal,
  Terminal,
  Trash2,
} from 'lucide-react';
import type { Chat, ParsedFilterToken } from '../../types/vault';
import {
  buildResumeCommand,
  formatBytes,
  formatShortDate,
  getChatByteTotals,
  SOURCE_LABELS,
} from '../../utils/format';
import type { SnippetLabel } from './types';

export interface ChatResultRowProps {
  chat: Chat;
  snippet?: string;
  snippetLabel?: SnippetLabel;
  matchedMessageId?: string;
  isLast: boolean;
  selected: boolean;
  exportMenuOpen: boolean;
  rowMenuOpen: boolean;
  exportMenuRef: RefObject<HTMLDivElement | null>;
  rowMenuRef: RefObject<HTMLDivElement | null>;
  onToggleSelect: () => void;
  onSelectChat: (chatId: string, messageId?: string) => void;
  onAddToken: (token: ParsedFilterToken) => void;
  onCopyText: (text: string, label: string) => void;
  onToggleExportMenu: () => void;
  onExport: (format: 'bin' | 'markdown_zip') => void;
  onToggleRowMenu: () => void;
  onOpenChatWithDetails: (chatId: string) => void;
  onToggleHidden: (chatId: string) => void;
  onDeleteChat?: (chatId: string) => void;
}

export function ChatResultRow({
  chat,
  snippet,
  snippetLabel,
  matchedMessageId,
  isLast,
  selected,
  exportMenuOpen,
  rowMenuOpen,
  exportMenuRef,
  rowMenuRef,
  onToggleSelect,
  onSelectChat,
  onAddToken,
  onCopyText,
  onToggleExportMenu,
  onExport,
  onToggleRowMenu,
  onOpenChatWithDetails,
  onToggleHidden,
  onDeleteChat,
}: ChatResultRowProps) {
  const totals = getChatByteTotals(chat);

  return (
    <div
      role="listitem"
      className={`group px-4 py-3 transition-colors ${
        isLast ? 'rounded-b-xl' : ''
      } ${
        selected
          ? 'bg-[var(--cv-accent-container)]/45'
          : 'hover:bg-[var(--cv-surface-tonal)]/45'
      }`}
    >
      <div className="flex items-start gap-3">
        <input
          type="checkbox"
          checked={selected}
          onChange={onToggleSelect}
          aria-label={`Select ${chat.title}`}
          className="mt-1 h-3.5 w-3.5 shrink-0 rounded accent-[var(--cv-accent)] cursor-pointer"
        />

        <div className="min-w-0 flex-1 space-y-1.5">
          {/* Line 1: Full title + right-aligned date & size */}
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5">
            <button
              type="button"
              onClick={() => onSelectChat(chat.chat_id, matchedMessageId)}
              className="min-w-0 flex-1 text-left text-[14px] font-medium leading-snug text-[var(--cv-ink)] hover:text-[var(--cv-accent)] transition-colors cursor-pointer"
            >
              {chat.title}
            </button>
            <div className="flex shrink-0 items-center gap-2 text-[11px] text-[var(--cv-ink-subtle)] tabular-nums">
              <span>{formatShortDate(chat.created_at)}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono text-[var(--cv-ink-muted)]">
                {formatBytes(totals.compressed)}
              </span>
            </div>
          </div>

          {/* Line 2: Quiet source · project · #tags + right-aligned actions */}
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
            <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-[var(--cv-ink-muted)]">
              <span>{SOURCE_LABELS[chat.source]}</span>
              <span className="text-[var(--cv-ink-subtle)]" aria-hidden="true">
                ·
              </span>
              <span className="truncate">{chat.project_name}</span>
              {chat.hidden && (
                <>
                  <span className="text-[var(--cv-ink-subtle)]" aria-hidden="true">
                    ·
                  </span>
                  <span className="inline-flex items-center gap-1 text-[var(--cv-ink-subtle)]">
                    <EyeOff className="h-3 w-3" />
                    Hidden
                  </span>
                </>
              )}
              {chat.has_ascii && (
                <>
                  <span className="text-[var(--cv-ink-subtle)]" aria-hidden="true">
                    ·
                  </span>
                  <span className="tabular-nums text-[var(--cv-ink-subtle)]">
                    ASCII {Math.round(chat.ascii_ratio * 100)}%
                  </span>
                </>
              )}
              {chat.import_tags.length > 0 && (
                <>
                  <span className="text-[var(--cv-ink-subtle)]" aria-hidden="true">
                    ·
                  </span>
                  <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    {chat.import_tags.map((tag) => (
                      <button
                        key={tag}
                        type="button"
                        onClick={() => onAddToken({ key: 'tag', value: tag })}
                        className="font-mono text-[11px] text-[var(--cv-ink-subtle)] hover:text-[var(--cv-accent)] transition-colors cursor-pointer"
                        title={`Filter by #${tag}`}
                      >
                        #{tag}
                      </button>
                    ))}
                  </span>
                </>
              )}
            </div>

            <div className="flex shrink-0 items-center gap-0.5">
              <button
                type="button"
                onClick={() =>
                  onCopyText(buildResumeCommand(chat), 'Copied resume command')
                }
                title="Copy resume command"
                aria-label={`Copy resume command for ${chat.title}`}
                className="rounded-md p-1.5 text-[var(--cv-ink-subtle)] hover:bg-[var(--cv-surface-hover)] hover:text-[var(--cv-accent)] cursor-pointer"
              >
                <Terminal className="h-3.5 w-3.5" />
              </button>

              <div
                className="relative"
                ref={exportMenuOpen ? exportMenuRef : undefined}
              >
                <button
                  type="button"
                  onClick={onToggleExportMenu}
                  title="Export chat"
                  aria-label={`Export ${chat.title}`}
                  data-testid={`chat-export-btn-${chat.chat_id}`}
                  className="rounded-md p-1.5 text-[var(--cv-ink-subtle)] hover:bg-[var(--cv-surface-hover)] hover:text-[var(--cv-accent)] cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5" />
                </button>

                {exportMenuOpen && (
                  <div
                    role="menu"
                    className="absolute right-0 top-7 z-30 w-44 rounded-xl border border-[var(--cv-border)] bg-[var(--cv-surface)] p-1 text-left shadow-lg"
                  >
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => onExport('bin')}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs text-[var(--cv-ink)] hover:bg-[var(--cv-surface-tonal)] cursor-pointer"
                    >
                      <Download className="h-3 w-3 text-[var(--cv-ink-muted)]" />
                      <span>Export .bin</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => onExport('markdown_zip')}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs text-[var(--cv-ink)] hover:bg-[var(--cv-surface-tonal)] cursor-pointer"
                    >
                      <Download className="h-3 w-3 text-[var(--cv-ink-muted)]" />
                      <span>Markdown (.zip)</span>
                    </button>
                  </div>
                )}
              </div>

              <div className="relative" ref={rowMenuOpen ? rowMenuRef : undefined}>
                <button
                  type="button"
                  onClick={onToggleRowMenu}
                  aria-label={`More actions for ${chat.title}`}
                  className="rounded-md p-1.5 text-[var(--cv-ink-subtle)] hover:bg-[var(--cv-surface-hover)] hover:text-[var(--cv-ink)] cursor-pointer"
                >
                  <MoreHorizontal className="h-3.5 w-3.5" />
                </button>

                {rowMenuOpen && (
                  <div
                    role="menu"
                    className="absolute right-0 top-7 z-30 w-44 rounded-xl border border-[var(--cv-border)] bg-[var(--cv-surface)] p-1 text-left shadow-lg"
                  >
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => onOpenChatWithDetails(chat.chat_id)}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs text-[var(--cv-ink)] hover:bg-[var(--cv-surface-tonal)] cursor-pointer"
                    >
                      <Info className="h-3 w-3 text-[var(--cv-ink-muted)]" />
                      <span>Details & edit</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => onToggleHidden(chat.chat_id)}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs text-[var(--cv-ink)] hover:bg-[var(--cv-surface-tonal)] cursor-pointer"
                    >
                      {chat.hidden ? (
                        <Eye className="h-3 w-3 text-[var(--cv-ink-muted)]" />
                      ) : (
                        <EyeOff className="h-3 w-3 text-[var(--cv-ink-muted)]" />
                      )}
                      <span>{chat.hidden ? 'Unhide' : 'Hide chat'}</span>
                    </button>
                    {onDeleteChat && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => onDeleteChat(chat.chat_id)}
                        className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs text-[var(--cv-danger)] hover:bg-[var(--cv-danger-bg)] cursor-pointer"
                      >
                        <Trash2 className="h-3 w-3" />
                        <span>Delete permanently…</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Line 3: Match snippet (with role label) or touched files preview */}
          {snippet ? (
            <button
              type="button"
              onClick={() => onSelectChat(chat.chat_id, matchedMessageId)}
              className="flex w-full items-baseline gap-2 rounded-md bg-[var(--cv-surface-tonal)]/65 px-2.5 py-1.5 text-left hover:bg-[var(--cv-surface-tonal)] transition-colors cursor-pointer"
            >
              {snippetLabel && (
                <span className="shrink-0 text-[11px] font-medium text-[var(--cv-accent-ink)]">
                  {snippetLabel}:
                </span>
              )}
              <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-[var(--cv-ink-muted)]">
                {snippet}
              </span>
            </button>
          ) : chat.files_touched && chat.files_touched.length > 0 ? (
            <div className="flex items-center gap-1.5 truncate font-mono text-[11px] text-[var(--cv-ink-subtle)]">
              <FileCode2 className="h-3 w-3 shrink-0 opacity-70" />
              <span className="truncate">
                {chat.files_touched.slice(0, 3).join(', ')}
                {chat.files_touched.length > 3
                  ? ` +${chat.files_touched.length - 3}`
                  : ''}
              </span>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
