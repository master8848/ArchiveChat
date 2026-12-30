import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Clock, Trash2 } from 'lucide-react';
import {
  cleanupRetention,
  getRetention,
  saveRetention,
} from '../../api/client';
import { formatBytes, formatShortDate } from '../../utils/format';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useAppController } from '../../state/app-controller';
import {
  errorMessage,
  JsonBlock,
  Notice,
  SectionCard,
} from './shared';

export function RetentionTab() {
  const queryClient = useQueryClient();
  const { confirm } = useAppController();
  const retentionQuery = useQuery({ queryKey: ['retention'], queryFn: getRetention });
  const [days, setDays] = useState('7');
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (retentionQuery.data?.settings?.days) {
      setDays(String(retentionQuery.data.settings.days));
    }
  }, [retentionQuery.data?.settings?.days]);

  const saveMutation = useMutation({
    mutationFn: () => saveRetention(Number(days)),
    onMutate: () => {
      setError(null);
      setMessage(null);
    },
    onSuccess: async () => {
      setMessage(`Backup retention set to ${Math.floor(Number(days))} day(s).`);
      await queryClient.invalidateQueries();
    },
    onError: (err) => setError(errorMessage(err)),
  });

  const cleanupMutation = useMutation({
    mutationFn: () => cleanupRetention(),
    onMutate: () => {
      setError(null);
      setMessage(null);
    },
    onSuccess: async (payload) => {
      const removed = Array.isArray(payload?.removed) ? payload.removed.length : 0;
      setMessage(`Purged ${removed} expired backup pack(s).`);
      await queryClient.invalidateQueries();
    },
    onError: (err) => setError(errorMessage(err)),
  });

  const data = retentionQuery.data;
  const packs = data?.packs ?? [];
  const records = data?.records ?? [];
  const numericDays = Number(days);
  const daysValid = Number.isFinite(numericDays) && numericDays > 0;

  return (
    <div className="space-y-4">
      <SectionCard
        title="Backup pack retention"
        description="Expired raw backup packs created by Move/Evict are purged after the retention window. Target packs referenced by eviction audits are always kept."
      >
        {retentionQuery.isLoading && <Notice kind="info">Loading retention settings…</Notice>}
        {retentionQuery.error && <Notice>{errorMessage(retentionQuery.error)}</Notice>}

        <div className="flex flex-wrap items-end gap-3">
          <label className="space-y-1 text-xs">
            <span className="block font-medium text-[var(--cv-ink-muted)]">
              Retain backups (days)
            </span>
            <Input
              type="number"
              min={1}
              value={days}
              onChange={(e) => setDays(e.target.value)}
              className="h-8 w-24 text-xs"
            />
          </label>
          <Button
            variant="default"
            size="sm"
            disabled={!daysValid || saveMutation.isPending}
            onClick={() => saveMutation.mutate()}
          >
            Save retention
          </Button>
          <Button
            variant="destructive"
            size="sm"
            disabled={cleanupMutation.isPending}
            onClick={async () => {
              const ok = await confirm({
                title: 'Purge expired backup packs?',
                description:
                  'This removes expired backup packs from the library. Target packs referenced by eviction audits are kept.',
                confirmLabel: 'Purge packs',
                destructive: true,
              });
              if (ok) cleanupMutation.mutate();
            }}
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span>{cleanupMutation.isPending ? 'Purging…' : 'Purge expired backups'}</span>
          </Button>
        </div>

        {error && <Notice>{error}</Notice>}
        {message && <Notice kind="success">{message}</Notice>}

        <div className="space-y-2">
          <div className="text-xs font-medium text-[var(--cv-ink-muted)]">
            Retention-eligible packs ({packs.length})
          </div>
          {packs.length === 0 ? (
            <div className="rounded-lg border border-dashed border-[var(--cv-border)] px-4 py-5 text-center text-xs text-[var(--cv-ink-subtle)]">
              No backup or retention-tracked packs.
            </div>
          ) : (
            <div className="divide-y divide-[var(--cv-border)] rounded-xl border border-[var(--cv-border)]">
              {packs.map((pack) => (
                <div
                  key={pack.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-xs"
                >
                  <div className="min-w-0">
                    <div className="truncate font-medium text-[var(--cv-ink)]">
                      {pack.filename || pack.id}
                    </div>
                    <div className="font-mono text-[10px] text-[var(--cv-ink-subtle)]">
                      {pack.id}
                      {pack.origin ? ` · ${pack.origin}` : ''}
                      {pack.byteSize ? ` · ${formatBytes(Number(pack.byteSize) || 0)}` : ''}
                    </div>
                  </div>
                  <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-[var(--cv-ink-muted)]">
                    <Clock className="h-3.5 w-3.5" />
                    {pack.retentionUntil ? formatShortDate(pack.retentionUntil) : 'no expiry'}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        {records.length > 0 && (
          <details className="text-xs text-[var(--cv-ink-muted)]">
            <summary className="cursor-pointer select-none hover:text-[var(--cv-ink)]">
              Retention records ({records.length})
            </summary>
            <div className="mt-2">
              <JsonBlock value={records} />
            </div>
          </details>
        )}
      </SectionCard>
    </div>
  );
}
