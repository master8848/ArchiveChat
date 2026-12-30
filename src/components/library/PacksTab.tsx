import { useMemo } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Database, Package, Trash2 } from 'lucide-react';
import { deleteArchive, getArchives } from '../../api/client';
import type { ArchivePack } from '../../types';
import { formatBytes, formatShortDate, sourceDisplayLabel } from '../../utils/format';
import { Button } from '@/components/ui/button';
import { SourceIcon } from '@/components/ui/source-icon';
import { TooltipHint } from '@/components/ui/tooltip';
import { useAppController } from '../../state/app-controller';
import { errorMessage, Notice, SectionCard } from './shared';

export function PacksTab() {
  const queryClient = useQueryClient();
  const { confirm } = useAppController();
  const archivesQuery = useQuery({ queryKey: ['archives'], queryFn: getArchives });
  const packs = archivesQuery.data?.packs ?? [];
  const stats = archivesQuery.data?.stats ?? null;

  const totals = useMemo(() => {
    const sum = (key: 'sessionCount' | 'messageCount' | 'byteSize') =>
      packs.reduce((total, pack) => total + (Number(pack[key]) || 0), 0);
    return {
      sessions: Number(stats?.sessions ?? sum('sessionCount')),
      messages: Number(stats?.messages ?? sum('messageCount')),
      bytes: Number(stats?.bytes ?? sum('byteSize')),
      diskBytes: stats?.diskBytes,
      packs: Number(stats?.packs ?? stats?.packCount ?? packs.length),
    };
  }, [packs, stats]);

  const deleteMutation = useMutation({
    mutationFn: (packId: string) => deleteArchive(packId),
    onSuccess: async () => {
      await queryClient.invalidateQueries();
    },
  });

  const removePack = async (pack: ArchivePack) => {
    const label = pack.filename || pack.id;
    const sessions = Number(pack.sessionCount) || 0;
    const ok = await confirm({
      title: `Delete batch "${label}"?`,
      description: `This removes the batch record and its ${sessions} session(s) from the Library. Raw backup batches referenced by eviction audits are protected. Vendor sources are not modified.`,
      detailNote: `Batch: ${label}`,
      confirmLabel: 'Delete batch',
      destructive: true,
    });
    if (!ok) return;
    deleteMutation.mutate(pack.id);
  };

  return (
    <div className="space-y-4">
      <SectionCard
        title="Library batches"
        description="Sessions are stored directly in the app-owned SQLite library. A batch groups the sessions together, for example a stream import, backup, or archive import. No archive file is kept on disk behind a batch."
        actions={
          <Button variant="outline" size="sm" onClick={() => archivesQuery.refetch()}>
            Refresh
          </Button>
        }
      >
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[
            { label: 'Batches', value: String(totals.packs) },
            { label: 'Sessions', value: String(totals.sessions) },
            { label: 'Messages', value: String(totals.messages) },
            {
              label: totals.diskBytes !== undefined ? 'On disk (SQLite + assets)' : 'Content size',
              value: formatBytes(Number(totals.diskBytes ?? totals.bytes)),
            },
          ].map((item) => (
            <div
              key={item.label}
              className="rounded-lg border border-[var(--cv-border)] bg-[var(--cv-surface-tonal)]/40 px-3.5 py-3"
            >
              <div className="text-[11px] font-medium text-[var(--cv-ink-muted)]">
                {item.label}
              </div>
              <div className="mt-0.5 font-mono text-lg font-semibold tabular-nums text-[var(--cv-ink)]">
                {item.value}
              </div>
            </div>
          ))}
        </div>

        {archivesQuery.isLoading && <Notice kind="info">Loading library batches…</Notice>}
        {archivesQuery.error && (
          <Notice>{errorMessage(archivesQuery.error)}</Notice>
        )}
        {deleteMutation.error && <Notice>{errorMessage(deleteMutation.error)}</Notice>}

        {!archivesQuery.isLoading && packs.length === 0 && (
          <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-[var(--cv-border-strong)] px-6 py-10 text-center">
            <Package className="mb-2 h-5 w-5 text-[var(--cv-ink-muted)]" />
            <div className="text-sm font-medium text-[var(--cv-ink)]">
              No batches in the library yet
            </div>
            <div className="mt-1 text-xs text-[var(--cv-ink-muted)]">
              Import sessions from the Import tab to create the first batch.
            </div>
          </div>
        )}

        {packs.length > 0 && (
          <div className="overflow-x-auto rounded-xl border border-[var(--cv-border)]">
            <table className="w-full min-w-[720px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-[var(--cv-border)] bg-[var(--cv-surface-tonal)]/60 font-medium text-[var(--cv-ink-muted)]">
                  <th className="px-4 py-2.5">Batch</th>
                  <th className="w-28 px-3 py-2.5">Origin</th>
                  <th className="w-24 px-3 py-2.5 text-right">Sessions</th>
                  <th className="w-24 px-3 py-2.5 text-right">Messages</th>
                  <th className="w-28 px-3 py-2.5 text-right">Content</th>
                  <th className="w-32 px-3 py-2.5">Imported</th>
                  <th className="w-20 px-4 py-2.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--cv-border)]">
                {packs.map((pack) => (
                  <tr key={pack.id} className="hover:bg-[var(--cv-surface-tonal)]/40">
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2 font-medium text-[var(--cv-ink)]">
                        <Database className="h-3.5 w-3.5 shrink-0 text-[var(--cv-accent)]" />
                        <span className="truncate">{pack.filename || pack.id}</span>
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1 font-mono text-[10px] text-[var(--cv-ink-subtle)]">
                        <span>{pack.id}</span>
                        {pack.vendors?.map((vendor) => (
                          <span
                            key={vendor}
                            className="inline-flex items-center gap-1"
                          >
                            <span aria-hidden="true">·</span>
                            <SourceIcon source={vendor} className="h-3 w-3 shrink-0" />
                            <span>{sourceDisplayLabel(vendor)}</span>
                          </span>
                        ))}
                      </div>
                    </td>
                    <td className="px-3 py-3 font-mono text-[11px] text-[var(--cv-ink-muted)]">
                      {pack.origin || 'import'}
                    </td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums text-[var(--cv-ink)]">
                      {pack.sessionCount ?? 0}
                    </td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums text-[var(--cv-ink)]">
                      {pack.messageCount ?? 0}
                    </td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums text-[var(--cv-ink)]">
                      {formatBytes(Number(pack.byteSize) || 0)}
                    </td>
                    <td className="px-3 py-3 font-mono text-[11px] tabular-nums text-[var(--cv-ink-muted)]">
                      {pack.importedAt ? formatShortDate(pack.importedAt) : '—'}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <TooltipHint content="Delete batch">
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        disabled={deleteMutation.isPending}
                        onClick={() => void removePack(pack)}
                        aria-label={`Delete batch ${pack.filename || pack.id}`}
                        className="text-[var(--cv-ink-subtle)] hover:bg-[var(--cv-danger-bg)] hover:text-[var(--cv-danger)]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                      </TooltipHint>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SectionCard>
    </div>
  );
}
