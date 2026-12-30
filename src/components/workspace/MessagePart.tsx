import { lazy, Suspense } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import type { Part } from '../../types/vault';
import { formatBytes, PART_CLASS_LABELS } from '../../utils/format';
import { Button } from '../ui/button';
import { Textarea } from '../ui/textarea';

const MarkdownContent = lazy(() => import('./MarkdownContent'));

export interface MessagePartProps {
  part: Part;
  isUser: boolean;
  showAsciiHint: boolean;
  expanded: boolean;
  isEditing: boolean;
  draft: string;
  onToggleExpanded: () => void;
  onEditBlock: () => void;
  onEditText: () => void;
  onDraftChange: (value: string) => void;
  onCancelEdit: () => void;
  onSaveEdit: () => void;
  onPrune: () => void;
  onPurge: () => void;
}

export function MessagePart({
  part,
  isUser,
  showAsciiHint,
  expanded,
  isEditing,
  draft,
  onToggleExpanded,
  onEditBlock,
  onEditText,
  onDraftChange,
  onCancelEdit,
  onSaveEdit,
  onPrune,
  onPurge,
}: MessagePartProps) {
  const isStubbed = part.state !== 'live';
  if (isStubbed) {
    return (
      <div className="py-1 font-mono text-xs text-[var(--cv-ink-subtle)]">
        {part.stub_note ??
          `[dropped ${part.class}: ${formatBytes(part.raw_bytes)}]`}
      </div>
    );
  }

  // Collapsible flat inline rows for thinking / tool calls / tool outputs (Claude Code style)
  if (
    part.class === 'thinking' ||
    part.class === 'tool_call' ||
    part.class === 'tool_output' ||
    part.class === 'attachment'
  ) {
    const isOpen = expanded;
    return (
      <div className="space-y-1">
        <div className="flex flex-wrap items-center justify-between gap-2 py-0.5 text-xs text-[var(--cv-ink-muted)]">
          <Button
            type="button"
            onClick={onToggleExpanded}
            variant="ghost"
            size="xs"
            className="inline-flex items-center gap-1.5 text-left hover:text-[var(--cv-ink)] cursor-pointer"
          >
            {isOpen ? (
              <ChevronDown className="h-3.5 w-3.5 shrink-0" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5 shrink-0" />
            )}
            <span className="font-medium">
              {PART_CLASS_LABELS[part.class]}
            </span>
            {part.tool_name && (
              <span className="font-mono text-[11px] text-[var(--cv-ink-subtle)]">
                {part.tool_name}
              </span>
            )}
            {part.attachment_name && (
              <span className="font-mono text-[11px] text-[var(--cv-ink-subtle)]">
                {part.attachment_name}
              </span>
            )}
            <span className="font-mono text-[11px] tabular-nums text-[var(--cv-ink-subtle)]">
              · {formatBytes(part.raw_bytes)}
            </span>
          </Button>

          <div className="flex items-center gap-2.5">
            <Button
              type="button"
              onClick={onEditBlock}
              variant="ghost"
              size="xs"
              className="text-[11px] text-[var(--cv-ink-muted)] hover:text-[var(--cv-accent)] cursor-pointer"
            >
              Edit
            </Button>
            <Button
              type="button"
              onClick={onPrune}
              variant="ghost"
              size="xs"
              className="text-[11px] text-[var(--cv-ink-subtle)] hover:text-[var(--cv-warn)] cursor-pointer"
            >
              Drop
            </Button>
            <Button
              type="button"
              onClick={onPurge}
              variant="ghost"
              size="xs"
              className="text-[11px] text-[var(--cv-ink-subtle)] hover:text-[var(--cv-danger)] cursor-pointer"
            >
              Purge
            </Button>
          </div>
        </div>

        {isOpen &&
          (isEditing ? (
            <div className="space-y-2 rounded-lg border border-[var(--cv-accent)]/50 bg-[var(--cv-surface-tonal)] p-2.5">
              <Textarea
                autoFocus
                rows={6}
                value={draft}
                onChange={(e) => onDraftChange(e.target.value)}
                aria-label={`Edit ${PART_CLASS_LABELS[part.class]}`}
                className="w-full resize-y rounded bg-[var(--cv-surface)] px-2.5 py-2 font-mono text-xs leading-relaxed text-[var(--cv-ink)] focus:outline-none"
              />
              <div className="flex justify-end gap-2">
                <Button
                  type="button"
                  onClick={onCancelEdit}
                  variant="ghost"
                  size="xs"
                  className="rounded px-2.5 py-1 text-xs text-[var(--cv-ink-muted)] hover:bg-[var(--cv-surface-hover)] cursor-pointer"
                >
                  Cancel
                </Button>
                <Button
                  type="button"
                  onClick={onSaveEdit}
                  size="xs"
                  className="rounded bg-[var(--cv-accent)] px-3 py-1 text-xs font-medium text-white hover:bg-[var(--cv-accent-hover)] cursor-pointer"
                >
                  Save
                </Button>
              </div>
            </div>
          ) : (
            <pre className="cv-scroll overflow-x-auto whitespace-pre-wrap rounded-lg bg-[var(--cv-surface-tonal)]/70 px-3.5 py-2.5 font-mono text-xs leading-relaxed text-[var(--cv-ink-muted)]">
              {part.content}
            </pre>
          ))}
      </div>
    );
  }

  // Inline edit mode for user/assistant text turns
  if (isEditing) {
    return (
      <div className="w-full space-y-2 rounded-xl border border-[var(--cv-accent)]/50 bg-[var(--cv-surface-tonal)] p-3">
        <Textarea
          autoFocus
          rows={Math.max(3, (draft.match(/\n/g)?.length ?? 0) + 2)}
          value={draft}
          onChange={(e) => onDraftChange(e.target.value)}
          aria-label="Edit message text"
          data-testid={`part-edit-textarea-${part.part_id}`}
          className="w-full resize-y rounded-lg bg-[var(--cv-surface)] px-3 py-2 text-[14.5px] leading-relaxed text-[var(--cv-ink)] focus:outline-none"
        />
        <div className="flex justify-end gap-2">
          <Button
            type="button"
            onClick={onCancelEdit}
            variant="ghost"
            size="xs"
            className="rounded-md px-3 py-1 text-xs text-[var(--cv-ink-muted)] hover:bg-[var(--cv-surface-hover)] cursor-pointer"
          >
            Cancel
          </Button>
          <Button
            type="button"
            data-testid={`part-edit-save-${part.part_id}`}
            onClick={onSaveEdit}
            size="xs"
            className="rounded-md bg-[var(--cv-accent)] px-3.5 py-1 text-xs font-medium text-white hover:bg-[var(--cv-accent-hover)] cursor-pointer"
          >
            Save
          </Button>
        </div>
      </div>
    );
  }

  // Plain open text — no box/card! Subtle tonal tint for user turns only.
  return (
    <div
      onDoubleClick={onEditText}
      title="Double-click to edit"
      className={`text-[15px] leading-relaxed text-[var(--cv-ink)] ${
        isUser
          ? 'rounded-xl bg-[var(--cv-surface-tonal)] px-4 py-2.5'
          : part.has_ascii
            ? 'font-mono text-[12.5px] leading-snug overflow-x-auto'
            : ''
      }`}
    >
      {part.has_ascii ? (
        <div className="whitespace-pre-wrap">{part.content}</div>
      ) : (
        <Suspense fallback={<div className="whitespace-pre-wrap">{part.content}</div>}>
          <MarkdownContent content={part.content ?? ''} />
        </Suspense>
      )}
      {showAsciiHint && part.has_ascii && (
        <div className="mt-1.5 font-mono text-[10px] text-[var(--cv-accent)]">
          ASCII diagram / table detected
        </div>
      )}
    </div>
  );
}
