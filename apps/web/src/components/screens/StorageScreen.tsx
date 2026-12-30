import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Database, Scissors } from 'lucide-react';
import { getLibraryStats, pruneLibraryParts, waitForJobResult } from '../../api/library';
import { useAppController } from '../../state/app-controller';
import type { LibraryPruneClass, LibraryPruneResult } from '../../types/library';
import { formatBytes } from '../../utils/format';
import { errorMessage, Notice } from '../library/shared';
import { Button } from '../ui/button';
import { SettingsGroup, SettingsPageHeader, SettingsRow } from './SettingsLayout';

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
  const { confirm } = useAppController();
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

  const prune = async (classes: LibraryPruneClass[], label: string) => {
    const confirmed = await confirm({
      title: `Irreversibly prune all ${label}?`,
      description:
        'The original part content will be deleted from the Library and replaced with a size stub. This cannot be undone.',
      confirmLabel: 'Prune permanently',
      destructive: true,
    });
    if (!confirmed) return;
    pruneMutation.mutate(classes);
  };

  const pendingClasses = pruneMutation.isPending ? pruneMutation.variables : null;
  const isPruningThinking = pendingClasses?.includes('thinking') ?? false;
  const isPruningToolOutput = pendingClasses?.includes('tool_output') ?? false;

  return (
    <div className="space-y-8">
      <SettingsPageHeader
        title="Storage"
        description="Local database usage and Library cleanup controls."
      />

      <SettingsGroup title="Library database" icon={Database}>
        <div className="space-y-4 py-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <p className="text-xs text-[var(--cv-ink-muted)]">
              SQLite storage for conversations, packs, sessions, and assets.
            </p>
            <span className="font-mono text-xs tabular-nums text-[var(--cv-ink-muted)]">
              SQLite
            </span>
          </div>

          {statsQuery.error && <Notice>{errorMessage(statsQuery.error)}</Notice>}
          {statsQuery.isLoading && <Notice kind="info">Loading library stats…</Notice>}

          {stats && (
            <div className="space-y-4">
              <div>
                <div className="text-xs font-medium text-[var(--cv-ink-muted)]">
                  Database size
                </div>
                <div className="mt-1 font-mono text-3xl font-semibold tabular-nums text-[var(--cv-ink)]">
                  {formatBytes(stats.dbSizeBytes)}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-x-4 gap-y-3 border-t border-[var(--cv-border)] pt-4 sm:grid-cols-3 lg:grid-cols-5">
                {[
                  { label: 'Packs', value: stats.packs },
                  { label: 'Projects', value: stats.projects },
                  { label: 'Sessions', value: stats.sessions },
                  { label: 'Messages', value: stats.messages },
                  { label: 'Assets', value: stats.assets },
                ].map((item) => (
                  <div key={item.label}>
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
                <div className="border-t border-[var(--cv-border)] pt-3 font-mono text-[11px] break-all text-[var(--cv-ink-subtle)]">
                  {stats.dbPath}
                </div>
              )}
            </div>
          )}
        </div>
      </SettingsGroup>

      <SettingsGroup title="Prune library parts" icon={Scissors}>
        <p className="py-3.5 text-xs text-[var(--cv-ink-muted)]">
          Permanently delete bulky part content across the whole Library, leaving size stubs
          behind. These actions cannot be undone.
        </p>

        <SettingsRow
          title="Prune thinking blocks"
          description="Delete all reasoning/thinking content across every Library chat."
        >
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={pruneMutation.isPending}
            onClick={() => void prune(['thinking'], 'thinking blocks')}
            data-testid="cleanup-thinking-btn"
            className="px-3 py-1.5"
          >
            {isPruningThinking ? 'Pruning…' : 'Prune thinking blocks'}
          </Button>
        </SettingsRow>

        <SettingsRow
          title="Prune tool output"
          description="Delete tool calls and their outputs across every Library chat."
        >
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={pruneMutation.isPending}
            onClick={() => void prune(['tool_call', 'tool_output'], 'tool output')}
            data-testid="cleanup-tools-btn"
            className="px-3 py-1.5"
          >
            {isPruningToolOutput ? 'Pruning…' : 'Prune tool output'}
          </Button>
        </SettingsRow>
      </SettingsGroup>

      {notice && (
        <Notice kind={notice.kind}>{notice.text}</Notice>
      )}
    </div>
  );
}
