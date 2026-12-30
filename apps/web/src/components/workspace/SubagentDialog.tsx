import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, GitBranch, LoaderCircle } from 'lucide-react';
import {
  mapSessionDetailToMessages,
  encodeChatId,
  useSessionDetail,
} from '../../state/vault';
import { SOURCE_LABELS } from '../../utils/format';
import type { Part, SourcePlatform } from '../../types/vault';
import { Button } from '../ui/button';
import { SourceIcon } from '../ui/source-icon';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '../ui/dialog';
import { getMessageClipboardText } from './helpers';
import { MessageRow } from './MessageRow';
import type { SubagentTarget } from './types';

export interface SubagentDialogProps {
  target: SubagentTarget;
  sourceId: string | null;
  source?: SourcePlatform;
  history: SubagentTarget[];
  onOpenNested: (target: SubagentTarget) => void;
  onBack: () => void;
  onClose: () => void;
}

const noop = () => {};
const NO_LISTS: never[] = [];

export function SubagentDialog({
  target,
  sourceId,
  source,
  history,
  onOpenNested,
  onBack,
  onClose,
}: SubagentDialogProps) {
  const chatId = encodeChatId(sourceId, target.sessionId);
  const detailQuery = useSessionDetail(chatId);
  const mapped = useMemo(
    () => mapSessionDetailToMessages(detailQuery.data),
    [detailQuery.data]
  );
  const [expandedBlocks, setExpandedBlocks] = useState<Record<string, boolean>>({});
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setExpandedBlocks({});
    setCopiedMsgId(null);
  }, [target.sessionId]);

  const displayTitle = target.title?.trim() || detailQuery.data?.title || 'Subagent';
  const summary =
    target.summary?.trim() ||
    (typeof detailQuery.data?.session?.summary === 'string'
      ? detailQuery.data.session.summary.trim()
      : '');
  const errorText = detailQuery.error
    ? detailQuery.error instanceof Error
      ? detailQuery.error.message
      : String(detailQuery.error)
    : null;
  const sourceLabel = source ? SOURCE_LABELS[source] : 'Assistant';

  const toggleBlock = (partId: string) => {
    setExpandedBlocks((prev) => ({ ...prev, [partId]: !prev[partId] }));
  };

  const handleCopyMessage = (msgId: string, parts: Part[]) => {
    const text = getMessageClipboardText(parts);
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text).catch(() => {});
    }
    setCopiedMsgId(msgId);
    window.setTimeout(() => {
      setCopiedMsgId((prev) => (prev === msgId ? null : prev));
    }, 1500);
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        showCloseButton
        data-testid="subagent-dialog"
        className="flex max-h-[85vh] w-full flex-col gap-0 overflow-hidden rounded-2xl border border-[var(--cv-border)] bg-[var(--cv-surface)] p-0 text-[var(--cv-ink)] sm:max-w-5xl"
      >
        <DialogHeader className="flex-row items-start gap-3 border-b border-[var(--cv-border)] bg-[var(--cv-surface)] px-5 py-4 pr-12 text-left">
          {history.length > 1 ? (
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label="Back to parent subagent"
              data-testid="subagent-dialog-back"
              onClick={onBack}
              className="mt-0.5 shrink-0 text-muted-foreground hover:text-foreground"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
            </Button>
          ) : null}
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
              {source ? (
                <SourceIcon source={source} className="h-3.5 w-3.5 shrink-0" />
              ) : (
                <GitBranch className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>Subagent</span>
            </div>
            <DialogTitle className="mt-1 truncate font-display text-base font-semibold text-[var(--cv-ink)]">
              {displayTitle}
            </DialogTitle>
            <DialogDescription className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[11px] text-[var(--cv-ink-muted)]">
              <span className="truncate">{target.sessionId}</span>
              {summary ? <span className="min-w-0 break-words">· {summary}</span> : null}
            </DialogDescription>
          </div>
        </DialogHeader>

        <div
          className="min-h-0 flex-1 overflow-y-auto bg-[var(--cv-surface)] px-6 py-5"
          data-testid="subagent-dialog-body"
        >
          {detailQuery.isLoading && mapped.messages.length === 0 ? (
            <div className="flex items-center justify-center gap-2 py-12 text-xs text-muted-foreground">
              <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />
              <span>Loading subagent conversation…</span>
            </div>
          ) : errorText && mapped.messages.length === 0 ? (
            <div
              className="rounded-lg border border-destructive/30 bg-destructive/10 p-4 text-xs text-destructive"
              data-testid="subagent-dialog-error"
            >
              Failed to load subagent: {errorText}
            </div>
          ) : mapped.messages.length === 0 ? (
            <div className="py-12 text-center text-xs text-muted-foreground">
              No messages in this subagent run.
            </div>
          ) : (
            <div
              className="flex flex-col gap-6"
              data-testid="subagent-dialog-transcript"
            >
              {mapped.messages.map((msg) => (
                <MessageRow
                  key={msg.message_id}
                  msg={msg}
                  chatId={chatId}
                  chatTitle={displayTitle}
                  sourceLabel={sourceLabel}
                  source={source}
                  alignRight={msg.role === 'user'}
                  highlightMessageId={null}
                  findQuery=""
                  showThinking
                  showTools
                  readOnly
                  subagentTestIdPrefix="subagent-dialog-nested"
                  savedLists={NO_LISTS}
                  expandedBlocks={expandedBlocks}
                  editingPartId={null}
                  partDraft=""
                  copiedMsgId={copiedMsgId}
                  menuOpen={false}
                  listPickerMode={null}
                  newListName=""
                  menuRef={menuRef}
                  onToggleMenu={noop}
                  onCloseMenu={noop}
                  onSetListPickerMode={noop}
                  onChangeNewListName={noop}
                  onCopyMessage={handleCopyMessage}
                  onStartEditPart={noop}
                  onCancelEditPart={noop}
                  onSaveEditPart={noop}
                  onChangePartDraft={noop}
                  onToggleBlock={toggleBlock}
                  onPrunePart={noop}
                  onPurgePart={noop}
                  onAddToList={noop}
                  onCreateListAndAdd={noop}
                  onOpenSubagent={onOpenNested}
                />
              ))}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
