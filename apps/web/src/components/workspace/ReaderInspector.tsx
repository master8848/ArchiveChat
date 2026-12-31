import { useMemo, useState } from 'react';
import {
  ChevronDown,
  Copy,
  Download,
  Eye,
  EyeOff,
  FileCode2,
  FileText,
  MessageSquare,
  Pencil,
  Scissors,
  Trash2,
} from 'lucide-react';
import type { Chat, MessageComment } from '../../types/vault';
import { getChatMarkdown, getChatPlainText } from '../../utils/clipboard';
import { formatBytes } from '../../utils/format';
import { ToggleSwitch } from '../ui/Primitives';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { TooltipHint } from '../ui/tooltip';
import type { LivePartCounts } from './helpers';
import type { PruneClass } from './types';
import type { ReaderState } from './useReaderState';

export interface ReaderInspectorProps {
  chat: Chat;
  reader: ReaderState;
  totals: { raw: number; compressed: number };
  liveCounts: LivePartCounts;
  showThinking: boolean;
  onToggleThinking: (value: boolean) => void;
  showTools: boolean;
  onToggleTools: (value: boolean) => void;
  onPruneChatByClass: (targetClass: PruneClass) => void;
  onRenameProject: (oldName: string, newName: string) => void;
  onCopyText: (text: string, label: string) => void;
  onToggleHidden: () => void;
  onDeleteChat?: () => void;
  onExportChat: (format: 'bin' | 'markdown_zip') => void;
  comments: MessageComment[];
  onDeleteComment: (commentId: string) => void;
  onJumpToComment: (comment: MessageComment) => void;
}

function formatCommentDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

export function ReaderInspector({
  chat,
  reader,
  totals,
  liveCounts,
  showThinking,
  onToggleThinking,
  showTools,
  onToggleTools,
  onPruneChatByClass,
  onRenameProject,
  onCopyText,
  onToggleHidden,
  onDeleteChat,
  onExportChat,
  comments,
  onDeleteComment,
  onJumpToComment,
}: ReaderInspectorProps) {
  const {
    editingProject,
    setEditingProject,
    projectDraft,
    setProjectDraft,
  } = reader;
  const [copyMenuOpen, setCopyMenuOpen] = useState(false);

  const copyTexts = useMemo(() => {
    const options = { showThinking, showTools };
    const text = getChatPlainText(chat, options);
    const markdown = getChatMarkdown(chat, options);
    const compactText = getChatPlainText(chat, { compact: true });
    const compactMarkdown = getChatMarkdown(chat, { compact: true });
    return {
      text,
      markdown,
      compactText,
      compactMarkdown,
    };
  }, [chat, showThinking, showTools]);

  const sortedComments = useMemo(
    () =>
      [...comments].sort(
        (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
      ),
    [comments]
  );

  const copyItem = (value: string, label: string) => {
    onCopyText(value, label);
    setCopyMenuOpen(false);
  };

  return (
    <aside className="no-scrollbar flex w-80 shrink-0 flex-col overflow-y-auto border-l border-[var(--cv-border)] bg-[var(--cv-surface)] p-5 space-y-5">
      <div>
        <h3 className="font-display text-sm font-semibold text-[var(--cv-ink)]">
          Thinking & Tools
        </h3>

        <div className="mt-2 divide-y divide-[var(--cv-border)] border-b border-[var(--cv-border)] pb-1">
          <ToggleSwitch
            checked={showThinking}
            onChange={onToggleThinking}
            label="Show thinking"
            description="Press H to toggle"
          />
          <ToggleSwitch
            checked={showTools}
            onChange={onToggleTools}
            label="Show tools"
            description="Press T to toggle"
          />
        </div>

        <p className="mt-3 text-xs text-[var(--cv-ink-subtle)]">
          Delete bytes below permanently (keeps readable stub size).
          Tool clearing also applies to subagent runs in this chat.
        </p>
        <div className="mt-2.5 space-y-1.5">
          <Button
            type="button"
            disabled={liveCounts.thinking === 0}
            onClick={() => onPruneChatByClass('thinking')}
            variant="outline"
            size="sm"
            className="flex h-auto w-full items-center justify-between rounded-lg px-3 py-2 text-xs text-[var(--cv-ink)] hover:bg-[var(--cv-surface-tonal)] disabled:opacity-40 cursor-pointer"
          >
            <span className="inline-flex items-center gap-2">
              <Scissors className="h-3.5 w-3.5 text-[var(--cv-ink-muted)]" />
              Delete thinking
            </span>
            <span className="font-mono text-[11px] tabular-nums text-[var(--cv-ink-subtle)]">
              {liveCounts.thinking}
            </span>
          </Button>
          <Button
            type="button"
            disabled={liveCounts.tool_call === 0}
            onClick={() => onPruneChatByClass('tool_call')}
            variant="outline"
            size="sm"
            className="flex h-auto w-full items-center justify-between rounded-lg px-3 py-2 text-xs text-[var(--cv-ink)] hover:bg-[var(--cv-surface-tonal)] disabled:opacity-40 cursor-pointer"
          >
            <span className="inline-flex items-center gap-2">
              <Scissors className="h-3.5 w-3.5 text-[var(--cv-ink-muted)]" />
              Delete tool calls
            </span>
            <span className="font-mono text-[11px] tabular-nums text-[var(--cv-ink-subtle)]">
              {liveCounts.tool_call}
            </span>
          </Button>
          <Button
            type="button"
            disabled={liveCounts.tool_output === 0}
            onClick={() => onPruneChatByClass('tool_output')}
            variant="outline"
            size="sm"
            className="flex h-auto w-full items-center justify-between rounded-lg px-3 py-2 text-xs text-[var(--cv-ink)] hover:bg-[var(--cv-surface-tonal)] disabled:opacity-40 cursor-pointer"
          >
            <span className="inline-flex items-center gap-2">
              <Scissors className="h-3.5 w-3.5 text-[var(--cv-ink-muted)]" />
              Delete tool outputs
            </span>
            <span className="font-mono text-[11px] tabular-nums text-[var(--cv-ink-subtle)]">
              {liveCounts.tool_output}
            </span>
          </Button>
          <TooltipHint content="Deletes tool calls and outputs in this chat and its subagent runs">
          <Button
            type="button"
            disabled={
              liveCounts.tool_call === 0 && liveCounts.tool_output === 0
            }
            onClick={() => onPruneChatByClass('all_tools')}
            variant="outline"
            size="sm"
            className="flex h-auto w-full items-center justify-between rounded-lg px-3 py-2 text-xs font-medium text-[var(--cv-ink)] hover:bg-[var(--cv-surface-tonal)] disabled:opacity-40 cursor-pointer"
          >
            <span>Delete all tools</span>
            <span className="font-mono text-[11px] tabular-nums text-[var(--cv-ink-subtle)]">
              {liveCounts.tool_call + liveCounts.tool_output}
            </span>
          </Button>
          </TooltipHint>
        </div>

        <div className="mt-3 border-t border-[var(--cv-border)] pt-3">
          <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wide text-[var(--cv-ink-subtle)]">
            <span>Subagents</span>
            <span className="font-mono font-normal tabular-nums">
              {liveCounts.subagents}
            </span>
          </div>
          <div className="mt-2 space-y-1.5">
            <TooltipHint content="Clears thinking, tool calls, and tool outputs inside subagent runs (keeps prompts and responses)">
            <Button
              type="button"
              disabled={liveCounts.subagents === 0}
              onClick={() => onPruneChatByClass('subagent_detail')}
              data-testid="prune-subagent-detail-btn"
              variant="outline"
              size="sm"
              className="flex h-auto w-full min-w-0 items-center justify-between whitespace-normal rounded-lg px-3 py-2 text-left text-xs text-[var(--cv-ink)] hover:bg-[var(--cv-surface-tonal)] disabled:opacity-40 cursor-pointer"
            >
              <span className="inline-flex min-w-0 items-center gap-2">
                <Scissors className="h-3.5 w-3.5 shrink-0 text-[var(--cv-ink-muted)]" />
                Clear subagent tools &amp; thinking
              </span>
            </Button>
            </TooltipHint>
            <TooltipHint content="Removes everything inside subagent runs except prompts and responses: all tool calls, outputs, thinking, and events">
            <Button
              type="button"
              disabled={liveCounts.subagents === 0}
              onClick={() => onPruneChatByClass('subagent_clear')}
              data-testid="prune-subagent-clear-btn"
              variant="outline"
              size="sm"
              className="flex h-auto w-full min-w-0 items-center justify-between whitespace-normal rounded-lg px-3 py-2 text-left text-xs text-[var(--cv-ink)] hover:bg-[var(--cv-surface-tonal)] disabled:opacity-40 cursor-pointer"
            >
              <span className="inline-flex min-w-0 items-center gap-2">
                <Scissors className="h-3.5 w-3.5 shrink-0 text-[var(--cv-ink-muted)]" />
                Clear subagents
              </span>
            </Button>
            </TooltipHint>
          </div>
        </div>
      </div>

      <div className="border-t border-[var(--cv-border)] pt-4">
        <h3 className="flex items-center gap-1.5 font-display text-sm font-semibold text-[var(--cv-ink)]">
          <MessageSquare className="h-3.5 w-3.5 text-[var(--cv-ink-subtle)]" />
          <span>Comments</span>
          <span className="font-mono text-[11px] font-normal tabular-nums text-[var(--cv-ink-subtle)]">
            {sortedComments.length}
          </span>
        </h3>
        <p className="mt-1 text-[11px] text-[var(--cv-ink-subtle)]">
          Add a comment from any message&apos;s actions menu.
        </p>
        {sortedComments.length === 0 ? (
          <p className="mt-2 text-xs text-[var(--cv-ink-muted)]">No comments yet.</p>
        ) : (
          <ul className="mt-2.5 space-y-2" data-testid="comments-list">
            {sortedComments.map((comment) => (
              <li
                key={comment.id}
                className="rounded-lg border border-[var(--cv-border)] bg-[var(--cv-surface-tonal)] p-2.5"
              >
                <TooltipHint content="Jump to message">
                <button
                  type="button"
                  onClick={() => onJumpToComment(comment)}
                  className="w-full text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
                >
                  <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--cv-ink-subtle)]">
                    <span className="truncate font-medium text-[var(--cv-ink)]">
                      {comment.chat_title || 'Chat'}
                    </span>
                    <span className="shrink-0 font-mono text-[10px] tabular-nums">
                      {formatCommentDate(comment.created_at)}
                    </span>
                  </div>
                  {comment.snippet && (
                    <div className="mt-1 truncate text-[11px] italic text-[var(--cv-ink-muted)]">
                      “{comment.snippet}”
                    </div>
                  )}
                  <div className="mt-1 whitespace-pre-wrap text-xs text-[var(--cv-ink)]">
                    {comment.text}
                  </div>
                  {comment.author && (
                    <div className="mt-1 text-[10px] text-[var(--cv-ink-subtle)]">
                      — {comment.author}
                    </div>
                  )}
                </button>
                </TooltipHint>
                <div className="mt-1.5 flex justify-end">
                  <TooltipHint content="Delete comment">
                  <Button
                    type="button"
                    aria-label="Delete comment"
                    data-testid={`comment-delete-${comment.id}`}
                    onClick={() => onDeleteComment(comment.id)}
                    variant="ghost"
                    size="icon-xs"
                    className="text-[var(--cv-ink-subtle)] hover:text-destructive"
                  >
                    <Trash2 className="h-3 w-3" />
                  </Button>
                  </TooltipHint>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="border-t border-[var(--cv-border)] pt-4">
        <h3 className="font-display text-sm font-semibold text-[var(--cv-ink)]">
          Project & Metadata
        </h3>
        <dl className="mt-3 space-y-2.5 text-xs">
          <div className="space-y-1">
            <dt className="text-[var(--cv-ink-subtle)]">Archived folder</dt>
            <dd>
              {editingProject ? (
                <Input
                  type="text"
                  autoFocus
                  value={projectDraft}
                  onChange={(e) => setProjectDraft(e.target.value)}
                  onBlur={() => {
                    const next = projectDraft.trim();
                    if (next && next !== chat.project_name) {
                      onRenameProject(chat.project_name, next);
                    }
                    setEditingProject(false);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      const next = projectDraft.trim();
                      if (next && next !== chat.project_name) {
                        onRenameProject(chat.project_name, next);
                      }
                      setEditingProject(false);
                    }
                    if (e.key === 'Escape') setEditingProject(false);
                  }}
                  className="h-8 w-full rounded border-[var(--cv-accent)] bg-[var(--cv-surface-tonal)] px-2 py-1 text-xs text-[var(--cv-ink)] focus:outline-none"
                />
              ) : (
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-[var(--cv-ink)]">
                    {chat.project_name}
                  </span>
                  <Button
                    type="button"
                    onClick={() => {
                      setProjectDraft(chat.project_name);
                      setEditingProject(true);
                    }}
                    aria-label="Rename project folder"
                    variant="ghost"
                    size="icon-xs"
                    className="text-[var(--cv-ink-subtle)] hover:text-[var(--cv-accent)] cursor-pointer"
                  >
                    <Pencil className="h-3 w-3" />
                  </Button>
                </div>
              )}
            </dd>
          </div>

          {chat.workspace_path && (
            <div className="space-y-0.5">
              <dt className="text-[var(--cv-ink-subtle)]">Original workspace</dt>
              <dd className="truncate font-mono text-[11px] text-[var(--cv-ink-muted)]">
                {chat.workspace_path}
              </dd>
            </div>
          )}

          <div className="flex justify-between gap-3">
            <dt className="text-[var(--cv-ink-subtle)]">Raw / Packed</dt>
            <dd className="font-mono tabular-nums text-[var(--cv-ink)]">
              {formatBytes(totals.raw)} / {formatBytes(totals.compressed)}
            </dd>
          </div>
        </dl>
      </div>

      {chat.files_touched && chat.files_touched.length > 0 && (
        <div className="border-t border-[var(--cv-border)] pt-4 space-y-2">
          <h3 className="flex items-center gap-1.5 font-display text-sm font-semibold text-[var(--cv-ink)]">
            <FileCode2 className="h-3.5 w-3.5 text-[var(--cv-ink-subtle)]" />
            <span>Files touched</span>
          </h3>
          <ul className="space-y-1 font-mono text-[11px] text-[var(--cv-ink-muted)]">
            {chat.files_touched.map((file) => (
              <li key={file} className="truncate">
                {file}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="border-t border-[var(--cv-border)] pt-4 space-y-2">
        <h3 className="font-display text-sm font-semibold text-[var(--cv-ink)]">
          Copy chat
        </h3>
        <div className="relative">
          <Button
            type="button"
            onClick={() => setCopyMenuOpen((open) => !open)}
            data-testid="reader-copy-chat-btn"
            variant="outline"
            size="sm"
            aria-expanded={copyMenuOpen}
            className="flex w-full items-center justify-between gap-2 rounded-lg border border-[var(--cv-border)] px-3 py-2 text-xs font-medium text-[var(--cv-ink)] hover:bg-[var(--cv-surface-tonal)] cursor-pointer"
          >
            <span className="inline-flex items-center gap-2">
              <Copy className="h-3.5 w-3.5 text-[var(--cv-accent)]" />
              <span>Copy chat</span>
            </span>
            <span className="inline-flex items-center gap-1 font-mono text-[10px] tabular-nums text-[var(--cv-ink-subtle)]">
              {copyTexts.text.length.toLocaleString()} chars
              <ChevronDown className="h-3 w-3" />
            </span>
          </Button>
          {copyMenuOpen && (
            <div
              role="menu"
              className="absolute left-0 right-0 z-30 mt-1 rounded-lg border border-[var(--cv-border)] bg-[var(--cv-surface)] p-1 shadow-lg"
            >
              <Button
                type="button"
                role="menuitem"
                data-testid="reader-copy-text-btn"
                onClick={() => copyItem(copyTexts.text, 'Copied chat as text')}
                variant="ghost"
                className="flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-xs font-normal"
              >
                <span className="inline-flex items-center gap-1.5">
                  <FileText className="h-3.5 w-3.5 text-[var(--cv-ink-subtle)]" />
                  Text
                </span>
                <span className="font-mono text-[10px] tabular-nums text-[var(--cv-ink-subtle)]">
                  {copyTexts.text.length.toLocaleString()}
                </span>
              </Button>
              <Button
                type="button"
                role="menuitem"
                data-testid="reader-copy-markdown-btn"
                onClick={() =>
                  copyItem(copyTexts.markdown, 'Copied chat as Markdown')
                }
                variant="ghost"
                className="flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-xs font-normal"
              >
                <span className="inline-flex items-center gap-1.5">
                  <FileCode2 className="h-3.5 w-3.5 text-[var(--cv-ink-subtle)]" />
                  Markdown
                </span>
                <span className="font-mono text-[10px] tabular-nums text-[var(--cv-ink-subtle)]">
                  {copyTexts.markdown.length.toLocaleString()}
                </span>
              </Button>
              <div className="my-1 border-t border-[var(--cv-border)]" />
              <Button
                type="button"
                role="menuitem"
                data-testid="reader-copy-compact-text-btn"
                onClick={() =>
                  copyItem(copyTexts.compactText, 'Copied compact chat as text')
                }
                variant="ghost"
                className="flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-xs font-normal"
              >
                <span className="inline-flex items-center gap-1.5">
                  <FileText className="h-3.5 w-3.5 text-[var(--cv-ink-subtle)]" />
                  Simple text (text only)
                </span>
                <span className="font-mono text-[10px] tabular-nums text-[var(--cv-ink-subtle)]">
                  {copyTexts.compactText.length.toLocaleString()}
                </span>
              </Button>
              <Button
                type="button"
                role="menuitem"
                data-testid="reader-copy-compact-markdown-btn"
                onClick={() =>
                  copyItem(
                    copyTexts.compactMarkdown,
                    'Copied compact chat as Markdown'
                  )
                }
                variant="ghost"
                className="flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-xs font-normal"
              >
                <span className="inline-flex items-center gap-1.5">
                  <FileCode2 className="h-3.5 w-3.5 text-[var(--cv-ink-subtle)]" />
                  Simple Markdown (text only)
                </span>
                <span className="font-mono text-[10px] tabular-nums text-[var(--cv-ink-subtle)]">
                  {copyTexts.compactMarkdown.length.toLocaleString()}
                </span>
              </Button>
            </div>
          )}
        </div>

        <Button
          type="button"
          onClick={onToggleHidden}
          variant="outline"
          size="sm"
          className="flex w-full items-center gap-2 rounded-lg border border-[var(--cv-border)] px-3 py-2 text-xs font-medium text-[var(--cv-ink)] hover:bg-[var(--cv-surface-tonal)] cursor-pointer"
        >
          {chat.hidden ? (
            <Eye className="h-3.5 w-3.5" />
          ) : (
            <EyeOff className="h-3.5 w-3.5" />
          )}
          <span>{chat.hidden ? 'Unarchive chat' : 'Archive chat'}</span>
        </Button>
        {onDeleteChat && (
          <Button
            type="button"
            onClick={onDeleteChat}
            variant="destructive"
            size="sm"
            className="flex w-full items-center gap-2 rounded-lg border border-[var(--cv-border)] px-3 py-2 text-xs font-medium text-[var(--cv-danger)] hover:bg-[var(--cv-danger-bg)] cursor-pointer"
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span>Delete chat permanently…</span>
          </Button>
        )}

        <div className="grid grid-cols-2 gap-1.5 pt-1">
          <Button
            type="button"
            data-testid="reader-export-archive-btn"
            onClick={() => onExportChat('bin')}
            variant="outline"
            size="sm"
            className="flex items-center justify-center gap-1.5 rounded-lg border border-[var(--cv-border)] px-2.5 py-2 text-xs font-medium text-[var(--cv-ink)] hover:bg-[var(--cv-surface-tonal)] cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" />
            <span>.mbsksacc</span>
          </Button>
          <Button
            type="button"
            data-testid="reader-export-markdown-btn"
            onClick={() => onExportChat('markdown_zip')}
            variant="outline"
            size="sm"
            className="flex items-center justify-center gap-1.5 rounded-lg border border-[var(--cv-border)] px-2.5 py-2 text-xs font-medium text-[var(--cv-ink)] hover:bg-[var(--cv-surface-tonal)] cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" />
            <span>.md</span>
          </Button>
        </div>
      </div>
    </aside>
  );
}
