import { useRef, type MouseEvent as ReactMouseEvent, type RefObject } from 'react';
import {
  Download,
  Eye,
  EyeOff,
  FileCode2,
  Info,
  MoreHorizontal,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type { Chat, ParsedFilterToken } from '../../types/vault';
import {
  formatBytes,
  formatShortDate,
  SOURCE_LABELS,
} from '../../utils/format';
import type { SnippetLabel } from './types';
import { getChatSizeValue } from './helpers';
import { Button } from '../ui/button';
import { Checkbox } from '../ui/checkbox';
import { SourceIcon } from '../ui/source-icon';
import { TooltipHint } from '../ui/tooltip';

export interface ChatResultRowProps {
  chat: Chat;
  snippet?: string;
  snippetLabel?: SnippetLabel;
  matchedMessageId?: string;
  selected: boolean;
  selectionActive?: boolean;
  exportMenuOpen: boolean;
  rowMenuOpen: boolean;
  exportMenuRef: RefObject<HTMLDivElement | null>;
  rowMenuRef: RefObject<HTMLDivElement | null>;
  onToggleSelect: (shiftKey?: boolean) => void;
  onSelectChat: (chatId: string, messageId?: string) => void;
  onAddToken: (token: ParsedFilterToken) => void;
  onToggleExportMenu: () => void;
  onExport: (format: 'bin' | 'markdown_zip') => void;
  onToggleRowMenu: () => void;
  onOpenChatWithDetails: (chatId: string) => void;
  onToggleHidden: (chatId: string) => void;
  onDeleteChat?: (chatId: string) => void;
  onContextMenu?: (event: ReactMouseEvent) => void;
  compact?: boolean;
}

export function ChatResultRow({
  chat,
  snippet,
  snippetLabel,
  matchedMessageId,
  selected,
  selectionActive = true,
  exportMenuOpen,
  rowMenuOpen,
  exportMenuRef,
  rowMenuRef,
  onToggleSelect,
  onSelectChat,
  onAddToken,
  onToggleExportMenu,
  onExport,
  onToggleRowMenu,
  onOpenChatWithDetails,
  onToggleHidden,
  onDeleteChat,
  onContextMenu,
  compact = false,
}: ChatResultRowProps) {
  const sizeBytes = getChatSizeValue(chat);
  const shiftKeyRef = useRef(false);
  const checkboxVisible = selectionActive || selected;

  return (
    <div
      role="listitem"
      onContextMenu={
        onContextMenu
          ? (event) => {
              event.preventDefault();
              onContextMenu(event);
            }
          : undefined
      }
      className={`group relative flex flex-col rounded-xl border border-[var(--cv-border)] bg-[var(--cv-surface)] transition-colors ${
        compact ? 'p-3' : 'p-3.5 pt-4'
      } ${
        exportMenuOpen || rowMenuOpen ? 'z-20' : ''
      } ${
        selected
          ? 'border-[var(--cv-accent)]/55 bg-[var(--cv-accent-container)]/30'
          : 'hover:border-[var(--cv-border-strong)] hover:bg-[var(--cv-surface-tonal)]/30'
      }`}
    >
      <TooltipHint content={selected ? 'Deselect chat' : 'Select chat'}>
      <div
        className={`absolute right-2 top-2 z-10 flex h-5 w-5 cursor-pointer items-center justify-center transition-opacity ${
          checkboxVisible
            ? 'opacity-100'
            : 'pointer-events-none opacity-0 group-hover:pointer-events-auto group-hover:opacity-100 focus-within:pointer-events-auto focus-within:opacity-100'
        }`}
        onClickCapture={(event) => {
          shiftKeyRef.current = event.shiftKey;
        }}
        onKeyDownCapture={(event) => {
          shiftKeyRef.current = event.shiftKey;
        }}
        onClick={(event) => event.stopPropagation()}
      >
        <Checkbox
          checked={selected}
          onCheckedChange={() => onToggleSelect(shiftKeyRef.current)}
          aria-label={`Select ${chat.title}`}
          className="h-[18px] w-[18px] rounded-md border border-[var(--cv-border-strong)] bg-[var(--cv-surface)] shadow-sm data-checked:border-[var(--cv-accent)] data-checked:bg-[var(--cv-accent)] [&_svg]:h-3 [&_svg]:w-3"
        />
      </div>
      </TooltipHint>

      <div className="flex min-w-0 items-start gap-2 pr-5">
        <span className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-[var(--cv-surface-tonal)] text-[var(--cv-ink-muted)]">
          <SourceIcon source={chat.source} className="h-3 w-3" />
        </span>
        <div className="min-w-0 flex-1">
          <Button
            type="button"
            onClick={() => onSelectChat(chat.chat_id, matchedMessageId)}
            variant="ghost"
            className="h-auto w-full min-w-0 justify-start whitespace-normal p-0 text-left text-[13px] font-medium leading-snug text-[var(--cv-ink)] transition-colors hover:bg-transparent hover:text-[var(--cv-accent)] cursor-pointer"
          >
            <span className="line-clamp-2">{chat.title}</span>
          </Button>
          {chat.parent_id && (
            <span className="mt-1 inline-flex items-center gap-1 rounded bg-[var(--cv-surface-tonal)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--cv-ink-subtle)]">
              <Sparkles className="h-2.5 w-2.5" />
              Subagent
            </span>
          )}
        </div>
      </div>

      <div className="mt-2 flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-[var(--cv-ink-subtle)] tabular-nums">
        <span>{formatShortDate(chat.created_at)}</span>
        <span aria-hidden="true">·</span>
        <span>{SOURCE_LABELS[chat.source]}</span>
        <span aria-hidden="true">·</span>
        <span className="truncate text-[var(--cv-ink-muted)]">{chat.project_name}</span>
        {sizeBytes > 0 && (
          <>
            <span aria-hidden="true">·</span>
            <span className="font-mono text-[var(--cv-ink-muted)]">{formatBytes(sizeBytes)}</span>
          </>
        )}
        {chat.hidden && (
          <>
            <span aria-hidden="true">·</span>
            <span className="inline-flex items-center gap-1">
              <EyeOff className="h-3 w-3" />
              Archived
            </span>
          </>
        )}
        {chat.has_ascii && (
          <>
            <span aria-hidden="true">·</span>
            <span>ASCII {Math.round(chat.ascii_ratio * 100)}%</span>
          </>
        )}
      </div>

      {snippet ? (
        <Button
          type="button"
          onClick={() => onSelectChat(chat.chat_id, matchedMessageId)}
          variant="ghost"
          className="mt-2 flex h-auto w-full min-w-0 items-start justify-start gap-1 whitespace-normal rounded-none bg-transparent p-0 text-left hover:bg-transparent cursor-pointer"
        >
          {snippetLabel && (
            <span className="shrink-0 text-[11px] font-medium text-[var(--cv-accent-ink)]">
              {snippetLabel}:
            </span>
          )}
          <span className="min-w-0 flex-1 break-words font-mono text-[11px] leading-relaxed text-[var(--cv-ink-muted)]">
            {snippet}
          </span>
        </Button>
      ) : chat.files_touched && chat.files_touched.length > 0 ? (
        <div className="mt-1.5 flex items-start gap-1.5 font-mono text-[10px] text-[var(--cv-ink-subtle)]">
          <FileCode2 className="mt-0.5 h-3 w-3 shrink-0 opacity-70" />
          <span className="truncate">
            {chat.files_touched.slice(0, 2).join(', ')}
            {chat.files_touched.length > 2 ? ` +${chat.files_touched.length - 2}` : ''}
          </span>
        </div>
      ) : null}

      <div className="mt-2.5 flex min-w-0 items-center gap-1.5">
        {chat.import_tags.length > 0 && (
          <div className="cv-scroll flex min-w-0 flex-1 flex-wrap items-center gap-1 overflow-hidden">
            {chat.import_tags.slice(0, 4).map((tag) => (
              <TooltipHint key={tag} content={`Filter by #${tag}`}>
              <Button
                key={tag}
                type="button"
                onClick={() => onAddToken({ key: 'tag', value: tag })}
                variant="ghost"
                size="xs"
                className="h-[20px] shrink-0 justify-start rounded bg-[var(--cv-surface-tonal)] px-1.5 font-mono text-[10px] text-[var(--cv-ink-subtle)] transition-colors hover:bg-[var(--cv-accent-container)] hover:text-[var(--cv-accent-ink)] cursor-pointer"
              >
                #{tag}
              </Button>
              </TooltipHint>
            ))}
            {chat.import_tags.length > 4 && (
              <span className="text-[10px] text-[var(--cv-ink-subtle)]">
                +{chat.import_tags.length - 4}
              </span>
            )}
          </div>
        )}

        <div className={`flex shrink-0 items-center gap-0.5 ${chat.import_tags.length ? 'ml-auto' : 'ml-auto'}`}>
          <div className="relative" ref={exportMenuOpen ? exportMenuRef : undefined}>
            <TooltipHint content="Export chat">
            <Button
              type="button"
              onClick={onToggleExportMenu}
              aria-label={`Export ${chat.title}`}
              data-testid={`chat-export-btn-${chat.chat_id}`}
              variant="ghost"
              size="icon-xs"
              className="rounded-md p-1.5 text-[var(--cv-ink-subtle)] hover:bg-[var(--cv-surface-tonal)] hover:text-[var(--cv-accent)] cursor-pointer"
            >
              <Download className="h-3 w-3" />
            </Button>
            </TooltipHint>

            {exportMenuOpen && (
              <div
                role="menu"
                className="absolute bottom-7 right-0 z-50 w-44 rounded-xl border border-[var(--cv-border)] bg-[var(--cv-surface)] p-1 text-left text-[var(--cv-ink)] shadow-lg"
              >
                <Button
                  type="button"
                  role="menuitem"
                  onClick={() => onExport('bin')}
                  variant="ghost"
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs text-[var(--cv-ink)] hover:bg-[var(--cv-surface-tonal)] cursor-pointer"
                >
                  <Download className="h-3 w-3 text-[var(--cv-ink-muted)]" />
                  <span>Export .mbsksacc</span>
                </Button>
                <Button
                  type="button"
                  role="menuitem"
                  onClick={() => onExport('markdown_zip')}
                  variant="ghost"
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs text-[var(--cv-ink)] hover:bg-[var(--cv-surface-tonal)] cursor-pointer"
                >
                  <Download className="h-3 w-3 text-[var(--cv-ink-muted)]" />
                  <span>Markdown (.md)</span>
                </Button>
              </div>
            )}
          </div>

          <div className="relative" ref={rowMenuOpen ? rowMenuRef : undefined}>
            <Button
              type="button"
              onClick={onToggleRowMenu}
              aria-label={`More actions for ${chat.title}`}
              variant="ghost"
              size="icon-xs"
              className="rounded-md p-1.5 text-[var(--cv-ink-subtle)] hover:bg-[var(--cv-surface-tonal)] hover:text-[var(--cv-ink)] cursor-pointer"
            >
              <MoreHorizontal className="h-3 w-3" />
            </Button>

            {rowMenuOpen && (
              <div
                role="menu"
                className="absolute bottom-7 right-0 z-50 w-44 rounded-xl border border-[var(--cv-border)] bg-[var(--cv-surface)] p-1 text-left text-[var(--cv-ink)] shadow-lg"
              >
                <Button
                  type="button"
                  role="menuitem"
                  onClick={() => onOpenChatWithDetails(chat.chat_id)}
                  variant="ghost"
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs text-[var(--cv-ink)] hover:bg-[var(--cv-surface-tonal)] cursor-pointer"
                >
                  <Info className="h-3 w-3 text-[var(--cv-ink-muted)]" />
                  <span>Details & edit</span>
                </Button>
                <Button
                  type="button"
                  role="menuitem"
                  onClick={() => onToggleHidden(chat.chat_id)}
                  variant="ghost"
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs text-[var(--cv-ink)] hover:bg-[var(--cv-surface-tonal)] cursor-pointer"
                >
                  {chat.hidden ? (
                    <Eye className="h-3 w-3 text-[var(--cv-ink-muted)]" />
                  ) : (
                    <EyeOff className="h-3 w-3 text-[var(--cv-ink-muted)]" />
                  )}
                  <span>{chat.hidden ? 'Unarchive' : 'Archive chat'}</span>
                </Button>
                {onDeleteChat && (
                  <Button
                    type="button"
                    role="menuitem"
                    onClick={() => onDeleteChat(chat.chat_id)}
                    variant="destructive"
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs text-[var(--cv-danger)] hover:bg-[var(--cv-danger-bg)] cursor-pointer"
                  >
                    <Trash2 className="h-3 w-3" />
                    <span>Delete permanently…</span>
                  </Button>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
