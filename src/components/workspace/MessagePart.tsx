import { lazy, Suspense } from 'react';
import {
  Brain,
  CircleCheck,
  Paperclip,
  Terminal,
  Wrench,
} from 'lucide-react';
import type { Part } from '../../types/vault';
import { formatBytes, PART_CLASS_LABELS } from '../../utils/format';
import { Button } from '../ui/button';
import { Marker, MarkerContent, MarkerIcon } from '../ui/marker';
import { Textarea } from '../ui/textarea';
import { TooltipHint } from '../ui/tooltip';
import {
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
} from '../ui/trace';

const MarkdownContent = lazy(() => import('./MarkdownContent'));

export interface MessagePartProps {
  part: Part;
  showAsciiHint?: boolean;
  readOnly?: boolean;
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

function TracePartIcon({ part }: { part: Part }) {
  if (part.class === 'tool_output') return <Terminal />;
  if (part.class === 'tool_call') return <Wrench />;
  if (part.class === 'attachment') return <Paperclip />;
  if (part.class === 'thinking') return <Brain />;
  return <CircleCheck />;
}

export function MessagePart({
  part,
  readOnly = false,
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
    const contentClass =
      part.class === 'tool_call' || part.class === 'tool_output'
        ? 'max-w-full overflow-x-auto whitespace-pre-wrap rounded-lg border border-border bg-muted/50 px-3.5 py-2.5 font-mono text-xs leading-relaxed text-foreground'
        : 'whitespace-pre-wrap text-sm leading-relaxed';

    return (
      <div className="group/part min-w-0" data-part-id={part.part_id}>
        <TraceCollapsible
          open={expanded}
          onOpenChange={(next) => {
            if (next !== expanded) onToggleExpanded();
          }}
        >
          <div className="flex max-w-full items-center justify-between gap-2">
            <TraceCollapsibleTrigger>
              <Marker render={<span />} className="w-auto min-w-0 gap-1.5 text-[13px] font-medium text-muted-foreground/85">
                <MarkerIcon className="size-3.5 [&_svg:not([class*='size-'])]:size-3.5">
                  <TracePartIcon part={part} />
                </MarkerIcon>
                <MarkerContent className="flex min-w-0 items-center gap-1.5">
                  <span className="shrink-0">
                    {PART_CLASS_LABELS[part.class]}
                  </span>
                  {part.tool_name && (
                    <span className="min-w-0 truncate font-mono text-[11px] text-muted-foreground/70">
                      {part.tool_name}
                    </span>
                  )}
                  {part.attachment_name && (
                    <span className="min-w-0 truncate font-mono text-[11px] text-muted-foreground/70">
                      {part.attachment_name}
                    </span>
                  )}
                  <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground/70">
                    · {formatBytes(part.raw_bytes)}
                  </span>
                </MarkerContent>
              </Marker>
            </TraceCollapsibleTrigger>

            {!readOnly && (
              <div className="flex shrink-0 items-center gap-0.5 opacity-70 transition-opacity group-hover/part:opacity-100 group-focus-within/part:opacity-100">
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
            )}
          </div>

          <TraceCollapsibleContent>
            {isEditing && !readOnly ? (
              <div className="space-y-2 rounded-lg bg-muted p-2.5">
                <Textarea
                  autoFocus
                  rows={6}
                  value={draft}
                  onChange={(e) => onDraftChange(e.target.value)}
                  aria-label={`Edit ${PART_CLASS_LABELS[part.class]}`}
                  className="resize-y border-border bg-background font-mono text-xs leading-relaxed"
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
              <div className={contentClass}>{part.content}</div>
            )}
          </TraceCollapsibleContent>
        </TraceCollapsible>
      </div>
    );
  }

  if (isEditing && !readOnly) {
    return (
      <div className="w-full space-y-2 rounded-xl bg-muted p-3">
        <Textarea
          autoFocus
          rows={Math.max(3, (draft.match(/\n/g)?.length ?? 0) + 2)}
          value={draft}
          onChange={(e) => onDraftChange(e.target.value)}
          aria-label="Edit message text"
          data-testid={`part-edit-textarea-${part.part_id}`}
          className="resize-y border-border bg-background text-[14.5px] leading-relaxed"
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
    <TooltipHint content={readOnly ? undefined : 'Double-click to edit'}>
    <div
      onDoubleClick={readOnly ? undefined : onEditText}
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
    </div>
    </TooltipHint>
  );
}
