import { useQuery } from '@tanstack/react-query';
import { ArrowUpRight, Minimize2, Scissors, Snowflake, Trash2 } from 'lucide-react';
import { getArchives, getConfig, getDbInfo } from '../../api/client';
import type { Chat, PartClass, StorageStats } from '../../types/vault';
import {
  compressionRatio,
  formatBytes,
  getChatByteTotals,
  PART_CLASS_LABELS,
  SOURCE_LABELS,
} from '../../utils/format';
import { InlineMetaRow } from '../ui/Primitives';
import { errorMessage, JsonBlock, Notice } from '../library/shared';

const CLASS_ORDER: PartClass[] = [
  'text',
  'thinking',
  'tool_output',
  'tool_call',
  'attachment',
];

export function StorageScreen({
  stats,
  onOpenChat,
  onToggleTier,
  onCompactReclaimable,
  onPruneAllThinking,
  onPruneAllToolOutputs,
  onOpenTrash,
}: {
  stats: StorageStats;
  onOpenChat: (chatId: string) => void;
  onToggleTier: (chatId: string) => void;
  onCompactReclaimable: () => void;
  onPruneAllThinking: () => void;
  onPruneAllToolOutputs: () => void;
  onOpenTrash: () => void;
}) {
  const configQuery = useQuery({ queryKey: ['config'], queryFn: getConfig });
  const archivesQuery = useQuery({ queryKey: ['archives'], queryFn: getArchives });
  const dbQuery = useQuery({ queryKey: ['db-info'], queryFn: () => getDbInfo() });

  const archivePacks = archivesQuery.data?.packs ?? [];
  const archiveStats = archivesQuery.data?.stats ?? null;
  const libraryInfo = configQuery.data?.library ?? null;
  const dbInfo = dbQuery.data ?? null;
  const maxRaw = Math.max(
    1,
    ...CLASS_ORDER.map((cls) => stats.bytesByClass[cls].raw)
  );

  return (
    <div className="mx-auto max-w-[1280px] space-y-6 p-6">
      <section
        aria-label="Vault storage summary"
        className="grid grid-cols-1 divide-y divide-[var(--cv-border)] rounded-xl border border-[var(--cv-border)] bg-[var(--cv-surface)] sm:grid-cols-2 sm:divide-y-0 sm:divide-x lg:grid-cols-4"
      >
        <div className="p-5">
          <div className="text-xs font-medium text-[var(--cv-ink-muted)]">
            Packed on-disk
          </div>
          <div className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-[var(--cv-ink)]">
            {formatBytes(stats.totalCompressedBytes)}
          </div>
          <div className="mt-1 text-xs text-[var(--cv-ink-subtle)] tabular-nums">
            {stats.liveChats} active · {stats.coldChats} cold
          </div>
        </div>

        <div className="p-5">
          <div className="text-xs font-medium text-[var(--cv-ink-muted)]">
            Raw logical bytes
          </div>
          <div className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-[var(--cv-ink)]">
            {formatBytes(stats.totalRawBytes)}
          </div>
          <div className="mt-1 text-xs text-[var(--cv-live)] tabular-nums">
            {compressionRatio(stats.totalRawBytes, stats.totalCompressedBytes)} overall
          </div>
        </div>

        <div className="p-5">
          <div className="text-xs font-medium text-[var(--cv-ink-muted)]">
            Dedup-saved bytes
          </div>
          <div className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-[var(--cv-ink)]">
            {formatBytes(stats.dedupSavedBytes)}
          </div>
          <div className="mt-1 text-xs text-[var(--cv-ink-subtle)] tabular-nums">
            {formatBytes(stats.sharedBytes)} shared
          </div>
        </div>

        <div className="p-5">
          <div className="text-xs font-medium text-[var(--cv-ink-muted)]">
            Reclaimable bytes
          </div>
          <div className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-[var(--cv-warn)]">
            {formatBytes(stats.reclaimableBytes)}
          </div>
          <div className="mt-1 text-xs text-[var(--cv-ink-subtle)]">
            Trash & fragmented packs
          </div>
        </div>
      </section>

      <section className="rounded-xl border border-[var(--cv-border)] bg-[var(--cv-surface)] p-5 space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-3">
          <h2 className="font-display text-base font-semibold text-[var(--cv-ink)]">
            Server storage
          </h2>
          <span className="font-mono text-xs tabular-nums text-[var(--cv-ink-muted)]">
            {libraryInfo?.available === false
              ? 'library unavailable'
              : libraryInfo
                ? 'library open'
                : 'live source'}
          </span>
        </div>

        {configQuery.error && <Notice>{errorMessage(configQuery.error)}</Notice>}
        {archivesQuery.error && <Notice>{errorMessage(archivesQuery.error)}</Notice>}
        {dbQuery.error && <Notice>{errorMessage(dbQuery.error)}</Notice>}

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-lg border border-[var(--cv-border)] bg-[var(--cv-surface-tonal)]/40 px-3.5 py-3">
            <div className="text-[11px] font-medium text-[var(--cv-ink-muted)]">
              Library packs
            </div>
            <div className="mt-0.5 font-mono text-lg font-semibold tabular-nums text-[var(--cv-ink)]">
              {archiveStats?.packs ?? archiveStats?.packCount ?? archivePacks.length}
            </div>
          </div>
          <div className="rounded-lg border border-[var(--cv-border)] bg-[var(--cv-surface-tonal)]/40 px-3.5 py-3">
            <div className="text-[11px] font-medium text-[var(--cv-ink-muted)]">
              Library sessions
            </div>
            <div className="mt-0.5 font-mono text-lg font-semibold tabular-nums text-[var(--cv-ink)]">
              {archiveStats?.sessions ??
                archivePacks.reduce((sum, pack) => sum + (Number(pack.sessionCount) || 0), 0)}
            </div>
          </div>
          <div className="rounded-lg border border-[var(--cv-border)] bg-[var(--cv-surface-tonal)]/40 px-3.5 py-3">
            <div className="text-[11px] font-medium text-[var(--cv-ink-muted)]">
              Library bytes
            </div>
            <div className="mt-0.5 font-mono text-lg font-semibold tabular-nums text-[var(--cv-ink)]">
              {formatBytes(
                Number(
                  archiveStats?.bytes ??
                    archivePacks.reduce((sum, pack) => sum + (Number(pack.byteSize) || 0), 0)
                )
              )}
            </div>
          </div>
          <div className="rounded-lg border border-[var(--cv-border)] bg-[var(--cv-surface-tonal)]/40 px-3.5 py-3">
            <div className="text-[11px] font-medium text-[var(--cv-ink-muted)]">
              Library assets
            </div>
            <div className="mt-0.5 font-mono text-lg font-semibold tabular-nums text-[var(--cv-ink)]">
              {archiveStats?.assets ?? libraryInfo?.assets ?? 0}
            </div>
          </div>
        </div>

        {libraryInfo?.dbPath && (
          <div className="font-mono text-[11px] text-[var(--cv-ink-subtle)] break-all">
            Library DB: {libraryInfo.dbPath}
          </div>
        )}

        {archivesQuery.isLoading && <Notice kind="info">Loading library stats…</Notice>}

        {dbInfo && (
          <details className="text-xs text-[var(--cv-ink-muted)]">
            <summary className="cursor-pointer select-none hover:text-[var(--cv-ink)]">
              Live database info
            </summary>
            <div className="mt-2">
              <JsonBlock value={dbInfo} />
            </div>
          </details>
        )}
      </section>

      <section className="rounded-xl border border-[var(--cv-border)] bg-[var(--cv-surface)] overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--cv-border)] px-5 py-4">
          <div>
            <h2 className="font-display text-base font-semibold text-[var(--cv-ink)]">
              Storage cleanup
            </h2>
            <p className="mt-0.5 text-xs text-[var(--cv-ink-subtle)]">
              Delete bulky thinking traces or tool outputs across all chats (leaving byte-count stubs) or compact packs.
            </p>
          </div>
          <button
            type="button"
            disabled={stats.reclaimableBytes <= 0}
            onClick={onCompactReclaimable}
            data-testid="storage-compact-btn"
            className="inline-flex items-center gap-2 rounded-lg bg-[var(--cv-accent)] px-3.5 py-2 text-xs font-medium text-white hover:bg-[var(--cv-accent-hover)] disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
          >
            <Minimize2 className="h-3.5 w-3.5" />
            <span>Compact packs</span>
          </button>
        </div>

        <div className="divide-y divide-[var(--cv-border)]">
          <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-3.5">
            <div className="flex items-center gap-3">
              <Scissors className="h-4 w-4 shrink-0 text-[var(--cv-ink-muted)]" />
              <div>
                <div className="text-sm font-medium text-[var(--cv-ink)]">
                  Delete thinking traces
                </div>
                <div className="text-xs text-[var(--cv-ink-subtle)] tabular-nums">
                  {stats.liveThinkingCount} parts · {formatBytes(stats.liveThinkingBytes)} raw
                </div>
              </div>
            </div>
            <button
              type="button"
              disabled={stats.liveThinkingCount === 0}
              onClick={onPruneAllThinking}
              data-testid="cleanup-thinking-btn"
              className="rounded-lg border border-[var(--cv-border)] bg-[var(--cv-surface)] px-3 py-1.5 text-xs font-medium text-[var(--cv-ink)] hover:bg-[var(--cv-surface-tonal)] disabled:opacity-45 cursor-pointer"
            >
              Delete thinking
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-3.5">
            <div className="flex items-center gap-3">
              <Scissors className="h-4 w-4 shrink-0 text-[var(--cv-ink-muted)]" />
              <div>
                <div className="text-sm font-medium text-[var(--cv-ink)]">
                  Delete tool outputs
                </div>
                <div className="text-xs text-[var(--cv-ink-subtle)] tabular-nums">
                  {stats.liveToolOutputCount} parts · {formatBytes(stats.liveToolOutputBytes)} raw
                </div>
              </div>
            </div>
            <button
              type="button"
              disabled={stats.liveToolOutputCount === 0}
              onClick={onPruneAllToolOutputs}
              data-testid="cleanup-tools-btn"
              className="rounded-lg border border-[var(--cv-border)] bg-[var(--cv-surface)] px-3 py-1.5 text-xs font-medium text-[var(--cv-ink)] hover:bg-[var(--cv-surface-tonal)] disabled:opacity-45 cursor-pointer"
            >
              Delete tool outputs
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-3.5">
            <div className="flex items-center gap-3">
              <Trash2 className="h-4 w-4 shrink-0 text-[var(--cv-ink-muted)]" />
              <div>
                <div className="text-sm font-medium text-[var(--cv-ink)]">
                  Review Trash & retention
                </div>
                <div className="text-xs text-[var(--cv-ink-subtle)] tabular-nums">
                  {stats.trashedChats} chats · {formatBytes(stats.trashBytes)} reclaimable
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={onOpenTrash}
              className="rounded-lg border border-[var(--cv-border)] bg-[var(--cv-surface)] px-3 py-1.5 text-xs font-medium text-[var(--cv-ink)] hover:bg-[var(--cv-surface-tonal)] cursor-pointer"
            >
              Open Trash
            </button>
          </div>
        </div>
      </section>

      <section className="rounded-xl border border-[var(--cv-border)] bg-[var(--cv-surface)] p-5 space-y-5">
        <div className="flex flex-wrap items-baseline justify-between gap-3">
          <h2 className="font-display text-base font-semibold text-[var(--cv-ink)]">
            Bytes by content class
          </h2>
          <span className="font-mono text-xs tabular-nums text-[var(--cv-ink-muted)]">
            {stats.stubParts + stats.prunedParts} dropped · {stats.purgedParts} purged
          </span>
        </div>

        <div className="space-y-4">
          {CLASS_ORDER.map((cls) => {
            const row = stats.bytesByClass[cls];
            const rawPct = Math.max(2, Math.round((row.raw / maxRaw) * 100));
            const packedPct =
              row.raw > 0 ? Math.max(1, Math.round((row.compressed / maxRaw) * 100)) : 0;

            return (
              <div key={cls} className="space-y-1.5">
                <div className="flex items-baseline justify-between gap-4 text-xs">
                  <span className="font-medium text-[var(--cv-ink)]">
                    {PART_CLASS_LABELS[cls]}
                  </span>
                  <span className="font-mono tabular-nums text-[var(--cv-ink-muted)]">
                    {formatBytes(row.compressed)} packed / {formatBytes(row.raw)} raw
                  </span>
                </div>
                <div className="relative h-2.5 w-full overflow-hidden rounded-full bg-[var(--cv-surface-tonal)]">
                  <div
                    className="absolute inset-y-0 left-0 rounded-full bg-[var(--cv-border-strong)]"
                    style={{ width: `${row.raw > 0 ? rawPct : 0}%` }}
                  />
                  <div
                    className="absolute inset-y-0 left-0 rounded-full bg-[var(--cv-accent)]"
                    style={{ width: `${packedPct}%` }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="font-display text-base font-semibold text-[var(--cv-ink)]">
          ASCII-heavy compression candidates
        </h2>
        <div className="overflow-x-auto rounded-xl border border-[var(--cv-border)] bg-[var(--cv-surface)]">
          <table className="w-full min-w-[700px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[var(--cv-border)] bg-[var(--cv-surface-tonal)]/60 font-medium text-[var(--cv-ink-muted)]">
                <th className="px-4 py-2.5">Conversation</th>
                <th className="w-24 px-3 py-2.5 text-right">ASCII share</th>
                <th className="w-28 px-3 py-2.5 text-right">Packed size</th>
                <th className="w-40 px-4 py-2.5 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--cv-border)]">
              {stats.asciiCandidateChats.map((chat: Chat) => {
                const totals = getChatByteTotals(chat);
                return (
                  <tr key={chat.chat_id} className="hover:bg-[var(--cv-surface-tonal)]/40">
                    <td className="px-4 py-3">
                      <button
                        type="button"
                        onClick={() => onOpenChat(chat.chat_id)}
                        className="font-medium text-sm text-[var(--cv-ink)] hover:text-[var(--cv-accent)] cursor-pointer"
                      >
                        {chat.title}
                      </button>
                      <InlineMetaRow
                        className="mt-0.5"
                        items={[
                          SOURCE_LABELS[chat.source],
                          chat.project_name,
                          ...chat.import_tags,
                        ]}
                      />
                    </td>
                    <td className="px-3 py-3 text-right font-mono font-medium tabular-nums text-[var(--cv-accent)]">
                      {Math.round(chat.ascii_ratio * 100)}%
                    </td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums text-[var(--cv-ink)]">
                      {formatBytes(totals.compressed)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => onToggleTier(chat.chat_id)}
                          className="inline-flex items-center gap-1 rounded-md border border-[var(--cv-border)] px-2.5 py-1 text-[11px] font-medium text-[var(--cv-ink)] hover:bg-[var(--cv-surface-tonal)] whitespace-nowrap cursor-pointer"
                        >
                          <Snowflake className="h-3 w-3" />
                          <span>{chat.tier === 'cold' ? 'Set Active' : 'Archive Cold'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onOpenChat(chat.chat_id)}
                          aria-label={`Open ${chat.title}`}
                          className="rounded-md p-1 text-[var(--cv-ink-subtle)] hover:bg-[var(--cv-surface-tonal)] hover:text-[var(--cv-ink)] cursor-pointer"
                        >
                          <ArrowUpRight className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
