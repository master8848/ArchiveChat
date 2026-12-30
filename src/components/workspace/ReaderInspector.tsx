import {
  Copy,
  Download,
  Eye,
  EyeOff,
  FileCode2,
  Pencil,
  Scissors,
  Trash2,
} from 'lucide-react';
import type { Chat } from '../../types/vault';
import { buildCompactContextMarkdown, formatBytes } from '../../utils/format';
import { ToggleSwitch } from '../ui/Primitives';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select';
import { Textarea } from '../ui/textarea';
import type { LivePartCounts } from './helpers';
import type { PruneClass } from './types';
import type { ReaderState } from './useReaderState';

export interface ReaderInspectorProps {
  chat: Chat;
  reader: ReaderState;
  totals: { raw: number; compressed: number };
  availableProjects: string[];
  liveCounts: LivePartCounts;
  showThinking: boolean;
  onToggleThinking: (value: boolean) => void;
  showTools: boolean;
  onToggleTools: (value: boolean) => void;
  showAsciiHint: boolean;
  onToggleAsciiHint: (value: boolean) => void;
  onPruneChatByClass: (targetClass: PruneClass) => void;
  onRenameProject: (oldName: string, newName: string) => void;
  onMoveChatsToProject: (projectName: string) => void;
  onUpdateChatNote: (nextNote: string) => void;
  onCopyText: (text: string, label: string) => void;
  onToggleHidden: () => void;
  onDeleteChat?: () => void;
  onExportChat: (format: 'bin' | 'markdown_zip') => void;
}

const SHORTCUTS = [
  { keys: '/ or ⌘F', label: 'Search in chat' },
  { keys: 'H', label: 'Show / hide thinking' },
  { keys: 'T', label: 'Show / hide tools' },
  { keys: 'Shift + H', label: 'Delete thinking' },
  { keys: 'Shift + T', label: 'Delete all tools' },
  { keys: 'I', label: 'Toggle this panel' },
  { keys: 'Esc', label: 'Close panel / find / edit' },
];

export function ReaderInspector({
  chat,
  reader,
  totals,
  availableProjects,
  liveCounts,
  showThinking,
  onToggleThinking,
  showTools,
  onToggleTools,
  showAsciiHint,
  onToggleAsciiHint,
  onPruneChatByClass,
  onRenameProject,
  onMoveChatsToProject,
  onUpdateChatNote,
  onCopyText,
  onToggleHidden,
  onDeleteChat,
  onExportChat,
}: ReaderInspectorProps) {
  const {
    editingProject,
    setEditingProject,
    projectDraft,
    setProjectDraft,
    editingNote,
    setEditingNote,
    noteDraft,
    setNoteDraft,
  } = reader;

  return (
    <aside className="cv-scroll flex w-80 shrink-0 flex-col overflow-y-auto border-l border-[var(--cv-border)] bg-[var(--cv-surface)] p-5 space-y-5">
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
        </div>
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

          <div className="flex justify-between gap-3 pt-1">
            <dt className="text-[var(--cv-ink-subtle)]">Move to folder</dt>
            <dd>
              <Select
                value={chat.project_name}
                onValueChange={(value) => onMoveChatsToProject(value)}
              >
                <SelectTrigger
                  aria-label="Move chat to folder"
                  className="h-8 w-full text-xs"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {availableProjects.map((p) => (
                    <SelectItem key={p} value={p}>
                      {p}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </dd>
          </div>

          <div className="flex justify-between gap-3">
            <dt className="text-[var(--cv-ink-subtle)]">Raw / Packed</dt>
            <dd className="font-mono tabular-nums text-[var(--cv-ink)]">
              {formatBytes(totals.raw)} / {formatBytes(totals.compressed)}
            </dd>
          </div>
        </dl>
      </div>

      {/* Quick Note / Decision Summary */}
      <div className="border-t border-[var(--cv-border)] pt-4 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-display text-sm font-semibold text-[var(--cv-ink)]">
            Quick note
          </h3>
          {!editingNote && (
            <Button
              type="button"
              onClick={() => {
                setNoteDraft(chat.note ?? '');
                setEditingNote(true);
              }}
              variant="ghost"
              size="xs"
              className="text-[11px] text-[var(--cv-accent)] hover:underline cursor-pointer"
            >
              {chat.note ? 'Edit' : 'Add'}
            </Button>
          )}
        </div>
        {editingNote ? (
          <div className="space-y-1.5">
            <Textarea
              autoFocus
              rows={3}
              value={noteDraft}
              onChange={(e) => setNoteDraft(e.target.value)}
              placeholder="Short decision summary or context…"
              className="w-full rounded-lg border-[var(--cv-accent)] bg-[var(--cv-surface-tonal)] p-2 text-xs text-[var(--cv-ink)] focus:outline-none"
            />
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                onClick={() => setEditingNote(false)}
                variant="ghost"
                size="xs"
                className="px-2 py-1 text-[11px] text-[var(--cv-ink-subtle)] hover:text-[var(--cv-ink)] cursor-pointer"
              >
                Cancel
              </Button>
              <Button
                type="button"
                onClick={() => {
                  onUpdateChatNote(noteDraft.trim());
                  setEditingNote(false);
                }}
                size="xs"
                className="rounded bg-[var(--cv-accent)] px-2.5 py-1 text-[11px] font-medium text-white hover:bg-[var(--cv-accent-hover)] cursor-pointer"
              >
                Save
              </Button>
            </div>
          </div>
        ) : (
          <p className="text-xs text-[var(--cv-ink-muted)]">
            {chat.note || 'No note yet.'}
          </p>
        )}
      </div>

      {/* Files Touched (Coding Agents) */}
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

      <div className="border-t border-[var(--cv-border)] pt-3">
        <ToggleSwitch
          checked={showAsciiHint}
          onChange={onToggleAsciiHint}
          label="Label ASCII blocks"
        />
      </div>

      <div className="border-t border-[var(--cv-border)] pt-4 space-y-2">
        <Button
          type="button"
          onClick={() =>
            onCopyText(
              buildCompactContextMarkdown(chat),
              'Copied compact Markdown context'
            )
          }
          data-testid="reader-copy-context-btn"
          variant="outline"
          size="sm"
          className="flex w-full items-center gap-2 rounded-lg border border-[var(--cv-border)] px-3 py-2 text-xs font-medium text-[var(--cv-ink)] hover:bg-[var(--cv-surface-tonal)] cursor-pointer"
        >
          <Copy className="h-3.5 w-3.5 text-[var(--cv-accent)]" />
          <span>Copy compact context</span>
        </Button>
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
          <span>{chat.hidden ? 'Unhide chat' : 'Hide chat'}</span>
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
            onClick={() => onExportChat('bin')}
            variant="outline"
            size="sm"
            className="flex items-center justify-center gap-1.5 rounded-lg border border-[var(--cv-border)] px-2.5 py-2 text-xs font-medium text-[var(--cv-ink)] hover:bg-[var(--cv-surface-tonal)] cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Export .bin</span>
          </Button>
          <Button
            type="button"
            onClick={() => onExportChat('markdown_zip')}
            variant="outline"
            size="sm"
            className="flex items-center justify-center gap-1.5 rounded-lg border border-[var(--cv-border)] px-2.5 py-2 text-xs font-medium text-[var(--cv-ink)] hover:bg-[var(--cv-surface-tonal)] cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" />
            <span>.md (.zip)</span>
          </Button>
        </div>
      </div>

      <div className="border-t border-[var(--cv-border)] pt-4 space-y-2">
        <h3 className="font-display text-xs font-semibold text-[var(--cv-ink-muted)]">
          Keyboard shortcuts
        </h3>
        <dl className="space-y-1.5 text-[11px] text-[var(--cv-ink-subtle)]">
          {SHORTCUTS.map((s) => (
            <div key={s.keys} className="flex items-center justify-between gap-2">
              <span>{s.label}</span>
              <kbd className="rounded border border-[var(--cv-border)] bg-[var(--cv-surface-tonal)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--cv-ink-muted)]">
                {s.keys}
              </kbd>
            </div>
          ))}
        </dl>
      </div>
    </aside>
  );
}
