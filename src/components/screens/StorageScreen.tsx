import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Database, Scissors } from 'lucide-react';
import { getLibraryStats, pruneLibraryParts, waitForJobResult } from '../../api/library';
import type { LibraryPruneClass, LibraryPruneResult } from '../../types/library';
import { formatBytes } from '../../utils/format';
import { errorMessage, Notice } from '../library/shared';
import { Button } from '../ui/button';

export interface StorageScreenProps {
  stats?: unknown;
  onOpenChat?: (chatId: string) => void;
  onToggleTier?: unknown;
  onCompactReclaimable?: () => void;
  onPruneAllThinking?: () => void;
  onPruneAllToolOutputs?: () => void;
  onOpenTrash?: () => void;
}

const STAT_KEYS = [
  'library-stats',
  'projects',
  'sessions',
  'chats',
  'archives',
] as const;

export function StorageScreen(_props: StorageScreenProps = {}) {
  const queryClient = useQueryClient();
  const [notice, setNotice] = useState<{ kind: 'success' | 'error'; text: string } | null>(
    null,
  );

  const statsQuery = useQuery({
    queryKey: ['library-stats'],
    queryFn: getLibraryStats,
  });

  const pruneMutation = useMutation({
    mutationFn: async (classes: LibraryPruneClass[]): Promise<LibraryPruneResult> => {
      const response = await pruneLibraryParts({ classes, scope: {}, preview: false });
      if (response.job) {
        const result = await waitForJobResult<LibraryPruneResult>(response.job.id);
        return {
          classes,
          preview: false,
          matchedParts: Number(result.matchedParts ?? 0),
          prunedParts: Number(result.prunedParts ?? 0),
          affectedMessages: Number(result.affectedMessages ?? 0),
          affectedSessions: Number(result.affectedSessions ?? 0),
        };
      }
      const result = response.result;
      return (
        result ?? {
          classes,
          preview: false,
          matchedParts: 0,
          prunedParts: 0,
          affectedMessages: 0,
          affectedSessions: 0,
        }
      );
    },
    onMutate: () => {
      setNotice(null);
    },
    onSuccess: (result: LibraryPruneResult, classes) => {
      for (const key of STAT_KEYS) {
        void queryClient.invalidateQueries({ queryKey: [key] });
      }
      const label = classes.includes('thinking') ? 'thinking blocks' : 'tool output';
      setNotice({
        kind: 'success',
        text: `Pruned ${result.prunedParts} ${label} across ${result.affectedSessions} sessions.`,
      });
    },
    onError: (error) => {
      setNotice({ kind: 'error', text: errorMessage(error) });
    },
  });

  const stats = statsQuery.data ?? null;

  const prune = (classes: LibraryPruneClass[], label: string) => {
    const confirmed = window.confirm(
      `Irreversibly prune all ${label} from the Library? The original part content will be deleted and replaced with a size stub. This cannot be undone.`,
    );
    if (!confirmed) return;
    pruneMutation.mutate(classes);
  };

  const pendingClasses = pruneMutation.isPending ? pruneMutation.variables : null;
  const isPruningThinking = pendingClasses?.includes('thinking') ?? false;
  const isPruningToolOutput = pendingClasses?.includes('tool_output') ?? false;

  return (
    <div className="mx-auto max-w-[1280px] space-y-6 p-6">
      <section className="rounded-xl border border-[var(--cv-border)] bg-[var(--cv-surface)] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Database className="h-4 w-4 text-[var(--cv-accent)]" />
            <h2 className="font-display text-base font-semibold text-[var(--cv-ink)]">
              Library database
            </h2>
          </div>
          <span className="font-mono text-xs tabular-nums text-[var(--cv-ink-muted)]">
            SQLite
          </span>
        </div>

        {statsQuery.error && <Notice>{errorMessage(statsQuery.error)}</Notice>}
        {statsQuery.isLoading && <Notice kind="info">Loading library stats…</Notice>}

        {stats && (
          <>
            <div className="rounded-lg bg-[var(--cv-surface-tonal)] px-4 py-3.5">
              <div className="text-xs font-medium text-[var(--cv-ink-muted)]">
                Database size
              </div>
              <div className="mt-1 font-mono text-3xl font-semibold tabular-nums text-[var(--cv-ink)]">
                {formatBytes(stats.dbSizeBytes)}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
              {[
                { label: 'Packs', value: stats.packs },
                { label: 'Projects', value: stats.projects },
                { label: 'Sessions', value: stats.sessions },
                { label: 'Messages', value: stats.messages },
                { label: 'Assets', value: stats.assets },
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

            {stats.dbPath && (
              <div className="font-mono text-[11px] break-all text-[var(--cv-ink-subtle)]">
                {stats.dbPath}
              </div>
            )}
          </>
        )}
      </section>

      <section className="overflow-hidden rounded-xl border border-[var(--cv-border)] bg-[var(--cv-surface)]">
        <div className="border-b border-[var(--cv-border)] px-5 py-4">
          <h2 className="font-display text-base font-semibold text-[var(--cv-ink)]">
            Prune library parts
          </h2>
          <p className="mt-0.5 text-xs text-[var(--cv-ink-subtle)]">
            Permanently delete bulky part content across the whole Library, leaving size stubs
            behind. These actions cannot be undone.
          </p>
        </div>

        <div className="divide-y divide-[var(--cv-border)]">
          <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-3.5">
            <div className="flex items-center gap-3">
              <Scissors className="h-4 w-4 shrink-0 text-[var(--cv-ink-muted)]" />
              <div>
                <div className="text-sm font-medium text-[var(--cv-ink)]">
                  Prune thinking blocks
                </div>
                <div className="text-xs text-[var(--cv-ink-subtle)]">
                  Delete all reasoning/thinking content across every Library chat.
                </div>
              </div>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={pruneMutation.isPending}
              onClick={() => prune(['thinking'], 'thinking blocks')}
              data-testid="cleanup-thinking-btn"
              className="px-3 py-1.5"
            >
              {isPruningThinking ? 'Pruning…' : 'Prune thinking blocks'}
            </Button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-3.5">
            <div className="flex items-center gap-3">
              <Scissors className="h-4 w-4 shrink-0 text-[var(--cv-ink-muted)]" />
              <div>
                <div className="text-sm font-medium text-[var(--cv-ink)]">
                  Prune tool output
                </div>
                <div className="text-xs text-[var(--cv-ink-subtle)]">
                  Delete tool calls and their outputs across every Library chat.
                </div>
              </div>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={pruneMutation.isPending}
              onClick={() => prune(['tool_call', 'tool_output'], 'tool output')}
              data-testid="cleanup-tools-btn"
              className="px-3 py-1.5"
            >
              {isPruningToolOutput ? 'Pruning…' : 'Prune tool output'}
            </Button>
          </div>
        </div>
      </section>

      {notice && (
        <Notice kind={notice.kind}>{notice.text}</Notice>
      )}
    </div>
  );
}
