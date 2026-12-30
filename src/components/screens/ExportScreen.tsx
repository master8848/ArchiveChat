import { useMemo, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Download, FolderTree, FileArchive } from 'lucide-react';
import {
  downloadBlob,
  exportLibraryArchive,
  exportSessionFile,
} from '../../api/client';
import type { Chat } from '../../types/vault';
import { formatBytes, getChatByteTotals } from '../../utils/format';
import { SegmentedControl, ToggleSwitch } from '../ui/Primitives';
import { errorMessage, Notice } from '../library/shared';

type ExportFormat = 'bin' | 'markdown_zip';

export function ExportScreen({
  chats,
  onTriggerExport,
}: {
  chats: Chat[];
  onTriggerExport: (summary: string) => void;
}) {
  const activeChats = useMemo(() => chats.filter((c) => !c.trashed), [chats]);

  const [format, setFormat] = useState<ExportFormat>('bin');
  const [includeThinking, setIncludeThinking] = useState(false);
  const [includeTools, setIncludeTools] = useState(true);
  const [keepStubs, setKeepStubs] = useState(true);
  const [includeHidden, setIncludeHidden] = useState(false);
  const [redactSecrets, setRedactSecrets] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const includedChats = useMemo(
    () => activeChats.filter((c) => includeHidden || !c.hidden),
    [activeChats, includeHidden]
  );

  const estimatedBytes = useMemo(() => {
    let bytes = 0;
    for (const c of includedChats) {
      const t = getChatByteTotals(c);
      bytes +=
        format === 'bin'
          ? Math.round(
              t.compressed *
                (includeThinking ? 1 : 0.72) *
                (includeTools ? 1 : 0.78)
            )
          : Math.round(
              t.raw *
                (includeThinking ? 1 : 0.65) *
                (includeTools ? 1 : 0.72) *
                0.42
            );
    }
    return bytes;
  }, [includedChats, format, includeThinking, includeTools]);

  const exportMutation = useMutation({
    mutationFn: async () => {
      const serverFormat = format === 'bin' ? 'mbsksacc' : 'md';
      const rules: Record<string, unknown> = {};
      if (!includeThinking) rules.reasoning = 'drop';
      if (!includeTools) rules.toolCalls = 'drop';
      const hasRules = Object.keys(rules).length > 0;

      if (includedChats.length === 1) {
        const chat = includedChats[0];
        return exportSessionFile(chat.source_session_id || chat.chat_id, {
          format: serverFormat,
          profile: 'readable',
          includeSubagents: true,
        });
      }
      return exportLibraryArchive({
        format: serverFormat,
        profile: 'readable',
        includeSubagents: true,
        sessionIds: includedChats.map((c) => c.source_session_id || c.chat_id),
        ...(hasRules ? { rules } : {}),
      });
    },
    onMutate: () => {
      setError(null);
    },
    onSuccess: (result) => {
      downloadBlob(result.blob, result.filename, result.blob.type);
      onTriggerExport(
        `Exported ${includedChats.length} ${
          includedChats.length === 1 ? 'chat' : 'chats'
        } to ${result.filename} (${formatBytes(result.blob.size)})`
      );
    },
    onError: (err) => setError(errorMessage(err)),
  });

  return (
    <div className="max-w-xl">
      <section className="rounded-xl border border-[var(--cv-border)] bg-[var(--cv-surface)] p-6 space-y-6">
        <div>
          <h2 className="font-display text-base font-semibold text-[var(--cv-ink)]">
            Export all chats
          </h2>
          <p className="mt-1 text-xs text-[var(--cv-ink-muted)]">
            Exports your vault archive ({includedChats.length}{' '}
            {includedChats.length === 1 ? 'chat' : 'chats'}). To export a single
            folder or list, use its export button.
          </p>
        </div>

        <div className="space-y-3 border-t border-[var(--cv-border)] pt-5">
          <h3 className="font-display text-sm font-semibold text-[var(--cv-ink)]">
            Format
          </h3>
          <SegmentedControl<ExportFormat>
            ariaLabel="Export output format"
            testId="export-format-tabs"
            value={format}
            onChange={setFormat}
            options={[
              { value: 'bin', label: 'Archive (.mbsksacc)' },
              { value: 'markdown_zip', label: 'Markdown (.md)' },
            ]}
          />
          <div className="flex items-start gap-2.5 rounded-lg bg-[var(--cv-surface-tonal)]/70 px-3.5 py-2.5 text-xs text-[var(--cv-ink-muted)]">
            {format === 'bin' ? (
              <>
                <FileArchive className="mt-0.5 h-4 w-4 shrink-0 text-[var(--cv-accent)]" />
                <span>
                  ChatVault .mbsksacc archive preserving metadata, folders, tags,
                  and message parts. Reopenable inside ChatVault or the standalone
                  viewer.
                </span>
              </>
            ) : (
              <>
                <FolderTree className="mt-0.5 h-4 w-4 shrink-0 text-[var(--cv-accent)]" />
                <span>
                  Generates a Markdown document of the selected conversations and
                  downloads it directly.
                </span>
              </>
            )}
          </div>
        </div>

        <div className="divide-y divide-[var(--cv-border)] border-t border-[var(--cv-border)] pt-2">
          <ToggleSwitch
            checked={includeThinking}
            onChange={setIncludeThinking}
            label="Include thinking traces"
          />
          <ToggleSwitch
            checked={includeTools}
            onChange={setIncludeTools}
            label="Include tool calls & outputs"
          />
          <ToggleSwitch
            checked={keepStubs}
            onChange={setKeepStubs}
            label="Keep stub markers"
            description="Show [dropped class: N bytes] for omitted parts"
          />
          <ToggleSwitch
            checked={redactSecrets}
            onChange={setRedactSecrets}
            label="Redact detected secrets"
            description="Mask API keys, bearer tokens, and .env values before writing files"
          />
          <ToggleSwitch
            checked={includeHidden}
            onChange={setIncludeHidden}
            label="Include hidden chats"
          />
        </div>

        <div className="flex items-center justify-between gap-4 rounded-lg bg-[var(--cv-surface-tonal)] px-4 py-3.5">
          <div>
            <div className="text-xs text-[var(--cv-ink-muted)]">
              Estimated compressed size
            </div>
            <div className="font-mono text-lg font-semibold tabular-nums text-[var(--cv-ink)]">
              {formatBytes(estimatedBytes)}
            </div>
          </div>
          <div className="text-right font-mono text-xs text-[var(--cv-ink-subtle)] tabular-nums">
            {format === 'bin' ? '.mbsksacc archive' : '.md document'}
          </div>
        </div>

        {error && <Notice>{error}</Notice>}

        <button
          type="button"
          disabled={includedChats.length === 0 || exportMutation.isPending}
          onClick={() => exportMutation.mutate()}
          data-testid="export-run-btn"
          className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[var(--cv-accent)] px-4 py-2.5 text-sm font-medium text-white hover:bg-[var(--cv-accent-hover)] disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer"
        >
          <Download className="h-4 w-4" />
          <span>
            {exportMutation.isPending
              ? 'Exporting…'
              : format === 'bin'
                ? 'Export all as .mbsksacc'
                : 'Export all as Markdown (.md)'}
          </span>
        </button>
      </section>
    </div>
  );
}
