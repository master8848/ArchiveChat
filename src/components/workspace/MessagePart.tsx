import { lazy, Suspense } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import type { Part } from '../../types/vault';
import { formatBytes, PART_CLASS_LABELS } from '../../utils/format';
import { Button } from '../ui/button';
import { Textarea } from '../ui/textarea';

const MarkdownContent = lazy(() => import('./MarkdownContent'));

export interface MessagePartProps {
  part: Part;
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
  if (part.state !== 'live') {
    return (
      <div className="py-1 font-mono text-xs text-muted-foreground">
        {part.stub_note ??
          `[dropped ${part.class}: ${formatBytes(part.raw_bytes)}]`}
      </div>
    );
  }

  if (
    part.class === 'thinking' ||
    part.class === 'tool_call' ||
    part.class === 'tool_output' ||
    part.class === 'attachment'
  ) {
    const isOpen = expanded;
    return (
      <div className="space-y-1">
        <div className="flex flex-wrap items-center justify-between gap-2 py-0.5 text-xs text-muted-foreground">
          <Button
            type="button"
            onClick={onToggleExpanded}
            variant="ghost"
            size="xs"
            className="justify-start gap-1.5 text-left font-normal text-muted-foreground hover:text-foreground"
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
              <span className="font-mono text-[11px] text-muted-foreground/70">
                {part.tool_name}
              </span>
            )}
            {part.attachment_name && (
              <span className="font-mono text-[11px] text-muted-foreground/70">
                {part.attachment_name}
              </span>
            )}
            <span className="font-mono text-[11px] tabular-nums text-muted-foreground/70">
              · {formatBytes(part.raw_bytes)}
            </span>
          </Button>

          <div className="flex items-center gap-1">
            <Button
              type="button"
              onClick={onEditBlock}
              variant="ghost"
              size="xs"
              className="text-[11px] font-normal text-muted-foreground hover:text-primary"
            >
              Edit
            </Button>
            <Button
              type="button"
              onClick={onPrune}
              variant="ghost"
              size="xs"
              className="text-[11px] font-normal text-muted-foreground hover:text-[var(--cv-warn)]"
            >
              Drop
            </Button>
            <Button
              type="button"
              onClick={onPurge}
              variant="ghost"
              size="xs"
              className="text-[11px] font-normal text-muted-foreground hover:text-destructive"
            >
              Purge
            </Button>
          </div>
        </div>

        {isOpen &&
          (isEditing ? (
            <div className="space-y-2 rounded-lg border border-primary/50 bg-muted p-2.5">
              <Textarea
                autoFocus
                rows={6}
                value={draft}
                onChange={(e) => onDraftChange(e.target.value)}
                aria-label={`Edit ${PART_CLASS_LABELS[part.class]}`}
                className="resize-y bg-background font-mono text-xs leading-relaxed"
              />
              <div className="flex justify-end gap-2">
                <Button
                  type="button"
                  onClick={onCancelEdit}
                  variant="ghost"
                  size="xs"
                >
                  Cancel
                </Button>
                <Button type="button" onClick={onSaveEdit} size="xs">
                  Save
                </Button>
              </div>
            </div>
          ) : (
            <pre className="overflow-x-auto whitespace-pre-wrap rounded-lg bg-muted/70 px-3.5 py-2.5 font-mono text-xs leading-relaxed text-muted-foreground">
              {part.content}
            </pre>
          ))}
      </div>
    );
  }

  if (isEditing) {
    return (
      <div className="w-full space-y-2 rounded-xl border border-primary/50 bg-muted p-3">
        <Textarea
          autoFocus
          rows={Math.max(3, (draft.match(/\n/g)?.length ?? 0) + 2)}
          value={draft}
          onChange={(e) => onDraftChange(e.target.value)}
          aria-label="Edit message text"
          data-testid={`part-edit-textarea-${part.part_id}`}
          className="resize-y bg-background text-[14.5px] leading-relaxed"
        />
        <div className="flex justify-end gap-2">
          <Button
            type="button"
            onClick={onCancelEdit}
            variant="ghost"
            size="xs"
          >
            Cancel
          </Button>
          <Button
            type="button"
            data-testid={`part-edit-save-${part.part_id}`}
            onClick={onSaveEdit}
            size="xs"
          >
            Save
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div
      onDoubleClick={onEditText}
      title="Double-click to edit"
      className={`text-[15px] leading-relaxed text-foreground ${
        part.has_ascii
          ? 'overflow-x-auto font-mono text-[12.5px] leading-snug'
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
        <div className="mt-1.5 font-mono text-[10px] text-primary">
          ASCII diagram / table detected
        </div>
      )}
    </div>
  );
}
