import { useState } from 'react';
import {
  Activity,
  ArrowRightLeft,
  Clock,
  ListChecks,
  Package,
  ShieldCheck,
  Upload,
  Wand2,
} from 'lucide-react';
import type { BatchSummary, SourcePlatform } from '../../types/vault';
import type { SourceRegistration } from '../../types';
import { AuditsTab } from '../library/AuditsTab';
import { CleanupTab } from '../library/CleanupTab';
import { JobsTab } from '../library/JobsTab';
import { MoveTab } from '../library/MoveTab';
import { PacksTab } from '../library/PacksTab';
import { PoliciesTab } from '../library/PoliciesTab';
import { RetentionTab } from '../library/RetentionTab';
import { VendorImportPanel } from '../library/VendorImportPanel';

type LibraryTab =
  | 'import'
  | 'packs'
  | 'cleanup'
  | 'move'
  | 'policies'
  | 'jobs'
  | 'retention'
  | 'audits';

const TABS: {
  id: LibraryTab;
  label: string;
  icon: typeof Upload;
}[] = [
  { id: 'import', label: 'Import', icon: Upload },
  { id: 'packs', label: 'Packs', icon: Package },
  { id: 'cleanup', label: 'Cleanup', icon: Wand2 },
  { id: 'move', label: 'Move / Evict', icon: ArrowRightLeft },
  { id: 'policies', label: 'Policies', icon: ListChecks },
  { id: 'jobs', label: 'Jobs', icon: Activity },
  { id: 'retention', label: 'Retention', icon: Clock },
  { id: 'audits', label: 'Audits', icon: ShieldCheck },
];

function platformFromVendor(vendor: string): SourcePlatform {
  const value = vendor.toLowerCase();
  if (value.includes('opencode')) return 'opencode';
  if (value.includes('codex')) return 'codex';
  if (value.includes('pi')) return 'pi';
  if (value.includes('claude')) return 'claude_code';
  return 'claude';
}

export function ImportScreen({
  batchesCount = 0,
  onRunMockImport,
}: {
  batchesCount?: number;
  onRunMockImport?: (batch: BatchSummary) => void;
}) {
  const [tab, setTab] = useState<LibraryTab>('import');

  const handleVendorImported = ({
    source,
    mode,
    preview,
  }: {
    source: SourceRegistration;
    mode: string;
    preview: any;
    result: any;
  }) => {
    if (!onRunMockImport) return;
    const preflight = preview?.preflight ?? {};
    const eligible = Array.isArray(preflight?.eligibleRoots)
      ? preflight.eligibleRoots.length
      : 0;
    const sessionCount = Number(preflight?.counts?.sessions ?? 0);
    const vendor = String(source.vendor || source.kind || source.id || '');
    onRunMockImport({
      batch_id: `batch_${new Date().toISOString().slice(0, 10).replace(/-/g, '_')}_${batchesCount + 1}`,
      label:
        mode === 'clear'
          ? `${source.label || vendor} (imported & cleared)`
          : `${source.label || vendor} (copied)`,
      source: platformFromVendor(vendor),
      imported_at: new Date().toISOString(),
      tags: ['imported'],
      drop_policy: {
        thinking: 'keep',
        tool_call: 'keep',
        tool_output: 'keep',
        attachment: 'keep',
      },
      new_chats: sessionCount || eligible,
      merged_chats: 0,
      tombstone_skipped: Array.isArray(preflight?.skipped) ? preflight.skipped.length : 0,
      dedup_saved_bytes: 0,
      compression_preset: 'standard',
    });
  };

  return (
    <div className="mx-auto w-full max-w-[980px] space-y-5 p-6">
      <div className="space-y-1">
        <h2 className="font-display text-lg font-semibold text-[var(--cv-ink)]">
          Library &amp; Import
        </h2>
        <p className="text-xs text-[var(--cv-ink-muted)]">
          Import archives and vendor sessions into the library, then preview cleanup, run Move/Evict, and manage jobs, retention, and audits.
        </p>
      </div>

      <div
        role="tablist"
        aria-label="Library sections"
        data-testid="library-tabs"
        className="flex flex-wrap items-center gap-1 border-b border-[var(--cv-border)] pb-2"
      >
        {TABS.map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              id={`library-tab-${item.id}`}
              aria-selected={active}
              aria-controls={`library-panel-${item.id}`}
              data-testid={`library-tab-${item.id}`}
              onClick={() => setTab(item.id)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                active
                  ? 'bg-[var(--cv-accent-container)] text-[var(--cv-accent-ink)]'
                  : 'text-[var(--cv-ink-muted)] hover:bg-[var(--cv-surface-tonal)] hover:text-[var(--cv-ink)]'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </div>

      <div
        role="tabpanel"
        id={`library-panel-${tab}`}
        aria-labelledby={`library-tab-${tab}`}
      >
        {tab === 'import' && <VendorImportPanel onImported={handleVendorImported} />}
        {tab === 'packs' && <PacksTab />}
        {tab === 'cleanup' && <CleanupTab />}
        {tab === 'move' && <MoveTab />}
        {tab === 'policies' && <PoliciesTab />}
        {tab === 'jobs' && <JobsTab />}
        {tab === 'retention' && <RetentionTab />}
        {tab === 'audits' && <AuditsTab />}
      </div>
    </div>
  );
}
