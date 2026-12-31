import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  BarChart3,
  Brain,
  CalendarDays,
  Cpu,
  Flame,
  Hash,
  Layers,
  Link2,
  MessageSquare,
  Unlink,
  Wrench,
  X,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Line,
  XAxis,
  YAxis,
} from 'recharts';
import type {
  AnalyticsActivityDay,
  AnalyticsModel,
  AnalyticsProvider,
  AnalyticsVendorBreakdown,
  LibraryAnalytics,
} from '../../api/analytics';
import {
  fetchAnalytics,
  mergeAnalyticsProviders,
  unmergeAnalyticsProviders,
} from '../../api/analytics';
import { errorMessage, Notice, SectionCard } from '../library/shared';
import { SegmentedControl } from '../ui/Primitives';
import { Button } from '../ui/button';
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from '../ui/chart';
import { Input } from '../ui/input';
import {
  buildChartSeries,
  buildHeatmap,
  formatCompactNumber,
  formatFullNumber,
  movingAverage,
  type ChartRange,
  type HeatmapModel,
} from './analytics-model';

const HEATMAP_COLORS: Record<number, string> = {
  0: 'var(--cv-surface-tonal)',
  1: 'color-mix(in srgb, var(--cv-accent) 25%, var(--cv-surface-tonal))',
  2: 'color-mix(in srgb, var(--cv-accent) 50%, var(--cv-surface-tonal))',
  3: 'color-mix(in srgb, var(--cv-accent) 75%, var(--cv-surface-tonal))',
  4: 'var(--cv-accent)',
};

const ACTIVITY_CHART_CONFIG: ChartConfig = {
  messages: { label: 'Messages', color: 'var(--cv-accent)' },
  average: { label: 'Moving average', color: 'var(--cv-ink-muted)' },
};

const PROVIDER_CHART_CONFIG: ChartConfig = {
  tokens: { label: 'Tokens', color: 'var(--cv-accent)' },
};

interface SummaryCard {
  id: string;
  label: string;
  value: number;
  icon: typeof Activity;
}

function SummaryCards({ analytics }: { analytics: LibraryAnalytics }) {
  const { totals } = analytics;
  const cards: SummaryCard[] = [
    { id: 'total-chats', label: 'Total chats', value: totals.totalChats, icon: MessageSquare },
    { id: 'active-days', label: 'Active days', value: totals.activeDays, icon: CalendarDays },
    { id: 'current-streak', label: 'Current streak', value: totals.currentStreak, icon: Flame },
    { id: 'longest-streak', label: 'Longest streak', value: totals.longestStreak, icon: Flame },
    { id: 'prompts', label: 'Prompts', value: totals.prompts, icon: MessageSquare },
    { id: 'messages', label: 'Messages', value: totals.messages, icon: Layers },
    { id: 'words', label: 'Words', value: totals.words, icon: Hash },
    { id: 'estimated-tokens', label: 'Estimated tokens', value: totals.estimatedTokens, icon: Cpu },
    { id: 'thinking-words', label: 'Thinking words', value: totals.thinkingWords, icon: Brain },
    { id: 'thinking-tokens', label: 'Thinking tokens', value: totals.thinkingTokens, icon: Brain },
    { id: 'thinking-events', label: 'Thinking events', value: totals.thinkingEvents, icon: Brain },
    { id: 'tool-calls', label: 'Tool calls', value: totals.toolCallCount, icon: Wrench },
    { id: 'tool-words', label: 'Tool words', value: totals.toolWords, icon: Wrench },
    { id: 'tool-tokens', label: 'Tool tokens', value: totals.toolTokens, icon: Wrench },
    { id: 'loop-count', label: 'Loop count', value: totals.loopCount, icon: Activity },
  ];
  return (
    <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-5">
      {cards.map((card) => {
        const Icon = card.icon;
        return (
          <div
            key={card.id}
            data-testid={`analytics-stat-${card.id}`}
            title={formatFullNumber(card.value)}
            className="rounded-xl border border-[var(--cv-border)] bg-[var(--cv-surface)] px-3.5 py-3"
          >
            <div className="flex items-center gap-1.5 text-[10px] font-medium uppercase tracking-[0.1em] text-[var(--cv-ink-subtle)]">
              <Icon className="h-3 w-3 text-[var(--cv-accent)]" />
              <span className="truncate">{card.label}</span>
            </div>
            <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-[var(--cv-ink)]">
              {formatCompactNumber(card.value)}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function HeatmapLegend() {
  return (
    <div className="flex items-center gap-1.5 text-[10px] text-[var(--cv-ink-subtle)]">
      <span>Less</span>
      {[0, 1, 2, 3, 4].map((level) => (
        <span
          key={level}
          className="h-[10px] w-[10px] rounded-[2px] border border-black/5"
          style={{ backgroundColor: HEATMAP_COLORS[level] }}
        />
      ))}
      <span>More</span>
    </div>
  );
}

function ActivityHeatmap({ activity }: { activity: AnalyticsActivityDay[] }) {
  const heatmap: HeatmapModel = useMemo(
    () => buildHeatmap(activity, { days: 365 }),
    [activity],
  );
  const monthByWeek = useMemo(() => {
    const map = new Map<number, string>();
    for (const entry of heatmap.monthLabels) map.set(entry.weekIndex, entry.label);
    return map;
  }, [heatmap.monthLabels]);

  return (
    <SectionCard
      title="Daily activity"
      description="Messages per day over the last year. Hover a cell for messages and token estimates."
    >
      <div className="overflow-x-auto pb-1">
        <div className="inline-flex flex-col gap-1">
          <div className="flex gap-1">
            {heatmap.weeks.map((_, weekIndex) => (
              <div key={weekIndex} className="relative h-3 w-[11px] shrink-0">
                {monthByWeek.has(weekIndex) && (
                  <span className="absolute left-0 top-0 whitespace-nowrap text-[9px] font-medium text-[var(--cv-ink-subtle)]">
                    {monthByWeek.get(weekIndex)}
                  </span>
                )}
              </div>
            ))}
          </div>
          <div className="flex gap-1" data-testid="analytics-heatmap">
            {heatmap.weeks.map((column, weekIndex) => (
              <div key={weekIndex} className="flex flex-col gap-1">
                {column.map((cell, rowIndex) =>
                  cell ? (
                    <div
                      key={cell.date}
                      data-testid={`analytics-heatmap-cell-${cell.date}`}
                      data-level={cell.level}
                      title={`${cell.date}: ${formatFullNumber(cell.messages)} messages, ${formatFullNumber(cell.tokens)} tokens`}
                      className="h-[11px] w-[11px] rounded-[2px] border border-black/5"
                      style={{ backgroundColor: HEATMAP_COLORS[cell.level] ?? HEATMAP_COLORS[0] }}
                    />
                  ) : (
                    <div
                      key={`empty-${weekIndex}-${rowIndex}`}
                      className="h-[11px] w-[11px]"
                    />
                  ),
                )}
              </div>
            ))}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <span className="text-[10px] text-[var(--cv-ink-subtle)]">
              {formatCompactNumber(heatmap.activeDays)} active days
            </span>
            <HeatmapLegend />
          </div>
        </div>
      </div>
    </SectionCard>
  );
}

function ActivityChart({ activity }: { activity: AnalyticsActivityDay[] }) {
  const [range, setRange] = useState<ChartRange>('90d');
  const series = useMemo(() => buildChartSeries(activity, { range }), [activity, range]);
  const averages = useMemo(
    () =>
      movingAverage(
        series.points.map((point) => point.messages),
        series.bucket === 'week' ? 4 : 7,
      ),
    [series],
  );
  const chartData = useMemo(
    () =>
      series.points.map((point, index) => ({
        label: point.label,
        date: point.date,
        startDate: point.startDate,
        messages: point.messages,
        average: Math.round((averages[index] ?? 0) * 100) / 100,
        prompts: point.prompts,
        tokens: point.tokens,
      })),
    [series.points, averages],
  );
  const hasActivity = series.points.some((point) => point.messages > 0);

  return (
    <SectionCard
      title="Activity over time"
      description="Messages per day (or week for long ranges) with a moving-average trend line."
      actions={
        <SegmentedControl<ChartRange>
          ariaLabel="Activity chart range"
          testId="analytics-range-tabs"
          value={range}
          onChange={setRange}
          options={[
            { value: '30d', label: '30d' },
            { value: '90d', label: '90d' },
            { value: '1y', label: '1y' },
            { value: 'all', label: 'All' },
          ]}
        />
      }
    >
      {hasActivity ? (
        <div className="w-full space-y-1">
          <ChartContainer
            config={ACTIVITY_CHART_CONFIG}
            data-testid="analytics-activity-chart"
            className="h-64 w-full aspect-auto"
          >
            <ComposedChart data={chartData} margin={{ left: 4, right: 8, top: 8, bottom: 0 }}>
              <CartesianGrid
                vertical={false}
                strokeDasharray="3 4"
                stroke="var(--cv-border)"
              />
              <XAxis
                dataKey="label"
                tickLine={false}
                axisLine={false}
                tickMargin={8}
                minTickGap={24}
                tick={{ fontSize: 10, fill: 'var(--cv-ink-subtle)' }}
              />
              <YAxis
                tickLine={false}
                axisLine={false}
                width={44}
                tickFormatter={(value) => formatCompactNumber(Number(value))}
                tick={{ fontSize: 10, fill: 'var(--cv-ink-subtle)' }}
              />
              <ChartTooltip
                cursor={{ fill: 'var(--cv-surface-tonal)', opacity: 0.45 }}
                content={
                  <ChartTooltipContent
                    labelFormatter={(_, payload) => {
                      const point = payload?.[0]?.payload as
                        | { label?: string; date?: string; startDate?: string }
                        | undefined;
                      if (!point) return '';
                      return series.bucket === 'week'
                        ? `${point.label} (week of ${point.startDate})`
                        : `${point.label} (${point.date})`;
                    }}
                    formatter={(value, name) => {
                      const key = String(name);
                      const label = key === 'average' ? 'Moving average' : 'Messages';
                      return (
                        <div className="flex w-full items-center justify-between gap-4">
                          <span className="text-muted-foreground">{label}</span>
                          <span className="font-mono font-medium tabular-nums">
                            {formatFullNumber(Number(value))}
                          </span>
                        </div>
                      );
                    }}
                  />
                }
              />
              <Bar
                dataKey="messages"
                fill="var(--color-messages)"
                opacity={0.65}
                radius={[3, 3, 0, 0]}
                maxBarSize={22}
              />
              <Line
                type="monotone"
                dataKey="average"
                stroke="var(--color-average)"
                strokeWidth={2}
                dot={false}
                activeDot={{ r: 3 }}
              />
            </ComposedChart>
          </ChartContainer>
          <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-[var(--cv-ink-subtle)]">
            <span>
              {series.bucket === 'week' ? 'Weekly buckets' : 'Daily buckets'} ·{' '}
              {series.startDay} to {series.endDay}
            </span>
            <span className="inline-flex items-center gap-3">
              <span className="inline-flex items-center gap-1">
                <span className="inline-block h-2.5 w-2.5 rounded-[2px] bg-[var(--cv-accent)] opacity-65" />
                Messages
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="inline-block h-0.5 w-4 bg-[var(--cv-ink-muted)]" />
                <span data-testid="analytics-avg-line">Moving average</span>
              </span>
            </span>
          </div>
        </div>
      ) : (
        <Notice kind="info">No activity recorded for this range.</Notice>
      )}
    </SectionCard>
  );
}

function StatBar({ value, max }: { value: number; max: number }) {
  const width = max > 0 ? Math.max(2, Math.min(100, (value / max) * 100)) : 0;
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--cv-surface-tonal)]">
      <div
        className="h-full rounded-full bg-[var(--cv-accent)]/70"
        style={{ width: `${width}%` }}
      />
    </div>
  );
}

function ProviderChips({ providers }: { providers: AnalyticsModel['providers'] }) {
  if (providers.length === 0) {
    return <span className="text-[var(--cv-ink-subtle)]">—</span>;
  }
  return (
    <div className="flex flex-wrap gap-1.5">
      {providers.map((provider) => (
        <span
          key={provider.provider}
          title={`${provider.provider}: ${formatFullNumber(provider.messages)} messages, ${formatFullNumber(provider.words)} words, ${formatFullNumber(provider.tokens)} tokens`}
          className="inline-flex items-center gap-1 rounded-full border border-[var(--cv-border)] bg-[var(--cv-surface-tonal)] px-2 py-0.5 text-[11px] text-[var(--cv-ink-muted)]"
        >
          <span className="font-medium text-[var(--cv-ink)]">{provider.provider}</span>
          <span className="font-mono text-[10px] tabular-nums">
            {formatCompactNumber(provider.tokens)} tok
          </span>
        </span>
      ))}
    </div>
  );
}

function ModelRow({
  model,
  maxTokens,
  testId,
}: {
  model: AnalyticsModel;
  maxTokens: number;
  testId: string;
}) {
  return (
    <div
      data-testid={testId}
      className="rounded-xl border border-[var(--cv-border)] bg-[var(--cv-surface)] p-3.5 transition-colors hover:border-[var(--cv-border-strong)]"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-semibold text-[var(--cv-ink)]">{model.model}</div>
          {model.key !== model.model && (
            <div className="mt-0.5 truncate font-mono text-[10px] text-[var(--cv-ink-subtle)]">
              {model.key}
            </div>
          )}
          {model.rawModels.length > 0 && (
            <div className="mt-1 truncate font-mono text-[10px] text-[var(--cv-ink-subtle)]">
              {model.rawModels.join(', ')}
            </div>
          )}
        </div>
        <div className="grid shrink-0 grid-cols-3 gap-4 text-right">
          <div>
            <div className="text-[10px] uppercase tracking-[0.08em] text-[var(--cv-ink-subtle)]">
              Messages
            </div>
            <div className="font-mono text-sm tabular-nums text-[var(--cv-ink)]">
              {formatFullNumber(model.messages)}
            </div>
          </div>
          <div>
            <div className="text-[10px] uppercase tracking-[0.08em] text-[var(--cv-ink-subtle)]">
              Words
            </div>
            <div className="font-mono text-sm tabular-nums text-[var(--cv-ink)]">
              {formatFullNumber(model.words)}
            </div>
          </div>
          <div>
            <div className="text-[10px] uppercase tracking-[0.08em] text-[var(--cv-ink-subtle)]">
              Tokens
            </div>
            <div className="font-mono text-sm tabular-nums text-[var(--cv-ink)]">
              {formatFullNumber(model.tokens)}
            </div>
          </div>
        </div>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <span className="text-[10px] uppercase tracking-[0.08em] text-[var(--cv-ink-subtle)]">
          Providers
        </span>
        <ProviderChips providers={model.providers} />
      </div>
      <div className="mt-2.5">
        <StatBar value={model.tokens} max={maxTokens} />
      </div>
    </div>
  );
}

function ModelsSection({
  models,
  vendors,
}: {
  models: AnalyticsModel[];
  vendors: AnalyticsVendorBreakdown[];
}) {
  const [groupBy, setGroupBy] = useState<'model' | 'vendor'>('model');
  const multipleVendors = vendors.length > 1;
  const effectiveGroup = multipleVendors ? groupBy : 'model';
  const maxTokens = useMemo(
    () => models.reduce((max, model) => Math.max(max, model.tokens), 0),
    [models],
  );

  const vendorGroups = useMemo(() => {
    if (effectiveGroup !== 'vendor') return [];
    return vendors
      .map((vendor) => {
        const vendorModels = models
          .map((model) => {
            const breakdown = model.vendors.find((entry) => entry.vendor === vendor.vendor);
            if (!breakdown || breakdown.messages === 0) return null;
            const providers = model.providers
              .map((provider) => {
                const providerVendor = provider.vendors.find(
                  (entry) => entry.vendor === vendor.vendor,
                );
                if (!providerVendor || providerVendor.messages === 0) return null;
                return {
                  provider: provider.provider,
                  messages: providerVendor.messages,
                  words: providerVendor.words,
                  tokens: providerVendor.tokens,
                  rawProviders: provider.rawProviders,
                  vendors: [providerVendor],
                };
              })
              .filter((entry): entry is NonNullable<typeof entry> => Boolean(entry));
            return {
              ...model,
              messages: breakdown.messages,
              words: breakdown.words,
              tokens: breakdown.tokens,
              providers,
            };
          })
          .filter((model): model is AnalyticsModel => Boolean(model));
        return { vendor, models: vendorModels };
      })
      .filter((entry) => entry.models.length > 0);
  }, [effectiveGroup, vendors, models]);

  return (
    <SectionCard
      title="Models"
      description="Normalized model usage captured from pre-clean metadata."
      actions={
        multipleVendors ? (
          <SegmentedControl<'model' | 'vendor'>
            ariaLabel="Group models by"
            testId="analytics-models-group-tabs"
            value={groupBy}
            onChange={setGroupBy}
            options={[
              { value: 'model', label: 'By model' },
              { value: 'vendor', label: 'By vendor' },
            ]}
          />
        ) : undefined
      }
    >
      {models.length === 0 ? (
        <p className="text-xs text-[var(--cv-ink-muted)]">No model usage recorded yet.</p>
      ) : effectiveGroup === 'vendor' ? (
        <div className="space-y-5">
          {vendorGroups.map(({ vendor, models: vendorModels }) => {
            const vendorMax = vendorModels.reduce((max, model) => Math.max(max, model.tokens), 0);
            return (
              <div key={vendor.vendor} className="space-y-2">
                <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[var(--cv-border)] pb-1.5">
                  <h3 className="text-xs font-semibold uppercase tracking-[0.08em] text-[var(--cv-ink-muted)]">
                    {vendor.vendor}
                  </h3>
                  <span className="font-mono text-[10px] tabular-nums text-[var(--cv-ink-subtle)]">
                    {formatCompactNumber(vendor.messages)} msg ·{' '}
                    {formatCompactNumber(vendor.tokens)} tok
                  </span>
                </div>
                <div className="space-y-2">
                  {vendorModels.map((model) => (
                    <ModelRow
                      key={`${vendor.vendor}-${model.key}`}
                      model={model}
                      maxTokens={vendorMax}
                      testId={`analytics-model-row-${model.key}-${vendor.vendor}`}
                    />
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="space-y-2.5">
          {models.map((model) => (
            <ModelRow
              key={model.key}
              model={model}
              maxTokens={maxTokens}
              testId={`analytics-model-row-${model.key}`}
            />
          ))}
        </div>
      )}
    </SectionCard>
  );
}

function ProviderUsageChart({ providers }: { providers: AnalyticsProvider[] }) {
  const data = useMemo(
    () =>
      providers.slice(0, 8).map((provider) => ({
        name: provider.provider,
        tokens: provider.tokens,
        messages: provider.messages,
      })),
    [providers],
  );
  if (data.length < 2) return null;
  return (
    <ChartContainer
      config={PROVIDER_CHART_CONFIG}
      data-testid="analytics-provider-chart"
      className="h-52 w-full aspect-auto"
    >
      <BarChart data={data} layout="vertical" margin={{ left: 4, right: 16, top: 4, bottom: 4 }}>
        <XAxis type="number" hide />
        <YAxis
          type="category"
          dataKey="name"
          width={118}
          tickLine={false}
          axisLine={false}
          tick={{ fontSize: 10, fill: 'var(--cv-ink-muted)' }}
        />
        <ChartTooltip
          cursor={{ fill: 'var(--cv-surface-tonal)', opacity: 0.45 }}
          content={
            <ChartTooltipContent
              formatter={(value) => (
                <div className="flex w-full items-center justify-between gap-4">
                  <span className="text-muted-foreground">Tokens</span>
                  <span className="font-mono font-medium tabular-nums">
                    {formatFullNumber(Number(value))}
                  </span>
                </div>
              )}
            />
          }
        />
        <Bar dataKey="tokens" fill="var(--color-tokens)" radius={[0, 4, 4, 0]} maxBarSize={18} />
      </BarChart>
    </ChartContainer>
  );
}

function CombineProvidersPanel({
  providers,
  onDone,
}: {
  providers: AnalyticsProvider[];
  onDone: () => void;
}) {
  const queryClient = useQueryClient();
  const [selected, setSelected] = useState<string[]>([]);
  const [groupName, setGroupName] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const toggle = (name: string) => {
    setSelected((prev) =>
      prev.includes(name) ? prev.filter((item) => item !== name) : [...prev, name],
    );
  };

  const submit = async () => {
    if (selected.length === 0) return;
    setSaving(true);
    setError(null);
    try {
      await mergeAnalyticsProviders(selected, groupName.trim() || undefined);
      await queryClient.invalidateQueries({ queryKey: ['library-analytics'] });
      onDone();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      data-testid="analytics-combine-panel"
      className="space-y-3 rounded-xl border border-[var(--cv-border)] bg-[var(--cv-surface-tonal)]/60 p-3.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-xs font-semibold text-[var(--cv-ink)]">Combine providers</h3>
          <p className="text-[11px] text-[var(--cv-ink-muted)]">
            Merge provider labels that are really the same provider. Original provider names are
            preserved inside the group.
          </p>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label="Close combine panel"
          onClick={onDone}
          className="rounded-md text-[var(--cv-ink-subtle)]"
        >
          <X className="h-3.5 w-3.5" />
        </Button>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {providers.map((provider) => {
          const isSelected = selected.includes(provider.provider);
          return (
            <button
              key={provider.provider}
              type="button"
              data-testid={`analytics-combine-option-${provider.provider}`}
              aria-pressed={isSelected}
              onClick={() => toggle(provider.provider)}
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] transition-colors ${
                isSelected
                  ? 'border-[var(--cv-accent)] bg-[var(--cv-accent-container)] text-[var(--cv-accent-ink)]'
                  : 'border-[var(--cv-border)] bg-[var(--cv-surface)] text-[var(--cv-ink-muted)] hover:border-[var(--cv-border-strong)]'
              }`}
            >
              <span className="font-medium text-[var(--cv-ink)]">{provider.provider}</span>
              <span className="font-mono text-[10px] tabular-nums">
                {formatCompactNumber(provider.tokens)} tok
              </span>
            </button>
          );
        })}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Input
          type="text"
          value={groupName}
          onChange={(event) => setGroupName(event.target.value)}
          placeholder="Group name (optional, defaults to first selected)"
          data-testid="analytics-combine-name"
          className="h-8 min-w-[220px] flex-1 rounded-lg border-[var(--cv-border)] bg-[var(--cv-surface)] px-2 text-xs"
        />
        <Button
          type="button"
          size="xs"
          data-testid="analytics-combine-submit"
          disabled={selected.length === 0 || saving}
          onClick={() => void submit()}
          className="h-8 gap-1.5 rounded-lg px-3 text-[11px]"
        >
          <Link2 className="h-3 w-3" />
          {saving ? 'Combining…' : `Combine ${selected.length || ''}`.trim()}
        </Button>
      </div>
      {error && <Notice kind="error">{error}</Notice>}
    </div>
  );
}

function ProviderRow({
  provider,
  maxTokens,
  onSplit,
}: {
  provider: AnalyticsProvider;
  maxTokens: number;
  onSplit?: () => void;
}) {
  const combined = provider.rawProviders.length > 1;
  return (
    <div
      data-testid={`analytics-provider-${provider.provider}`}
      className="rounded-xl border border-[var(--cv-border)] bg-[var(--cv-surface)] p-3.5 transition-colors hover:border-[var(--cv-border-strong)]"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="truncate text-sm font-semibold text-[var(--cv-ink)]">
              {provider.provider}
            </span>
            {combined && (
              <span className="rounded-full border border-[var(--cv-accent)]/40 bg-[var(--cv-accent-container)] px-2 py-0.5 text-[10px] font-medium text-[var(--cv-accent-ink)]">
                Combined · {provider.rawProviders.length}
              </span>
            )}
          </div>
          {combined && (
            <div className="mt-1 flex flex-wrap items-center gap-1.5">
              {provider.rawProviders.map((raw) => (
                <span
                  key={raw}
                  className="rounded bg-[var(--cv-surface-tonal)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--cv-ink-subtle)]"
                >
                  {raw}
                </span>
              ))}
            </div>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-4">
          <div className="text-right">
            <div className="text-[10px] uppercase tracking-[0.08em] text-[var(--cv-ink-subtle)]">
              Messages
            </div>
            <div className="font-mono text-sm tabular-nums text-[var(--cv-ink)]">
              {formatFullNumber(provider.messages)}
            </div>
          </div>
          <div className="text-right">
            <div className="text-[10px] uppercase tracking-[0.08em] text-[var(--cv-ink-subtle)]">
              Tokens
            </div>
            <div className="font-mono text-sm tabular-nums text-[var(--cv-ink)]">
              {formatFullNumber(provider.tokens)}
            </div>
          </div>
          {combined && onSplit && (
            <Button
              type="button"
              variant="outline"
              size="xs"
              data-testid={`analytics-provider-split-${provider.provider}`}
              onClick={onSplit}
              className="h-7 gap-1 rounded-md px-2 text-[11px]"
            >
              <Unlink className="h-3 w-3" />
              Split
            </Button>
          )}
        </div>
      </div>
      <div className="mt-2.5">
        <StatBar value={provider.tokens} max={maxTokens} />
      </div>
    </div>
  );
}

function ProvidersSection({
  providers,
  vendors,
}: {
  providers: AnalyticsProvider[];
  vendors: AnalyticsVendorBreakdown[];
}) {
  const queryClient = useQueryClient();
  const [view, setView] = useState<'provider' | 'vendor'>('provider');
  const [combineOpen, setCombineOpen] = useState(false);
  const multipleVendors = vendors.length > 1;
  const maxTokens = useMemo(
    () => providers.reduce((max, provider) => Math.max(max, provider.tokens), 0),
    [providers],
  );
  const vendorMaxTokens = useMemo(
    () => vendors.reduce((max, vendor) => Math.max(max, vendor.tokens), 0),
    [vendors],
  );

  const handleSplit = async (name: string) => {
    await unmergeAnalyticsProviders({ name });
    await queryClient.invalidateQueries({ queryKey: ['library-analytics'] });
  };

  return (
    <SectionCard
      title="Providers"
      description="Usage grouped by model provider. Combine labels that refer to the same provider."
      actions={
        <>
          {multipleVendors && (
            <SegmentedControl<'provider' | 'vendor'>
              ariaLabel="Group providers by"
              testId="analytics-providers-group-tabs"
              value={view}
              onChange={setView}
              options={[
                { value: 'provider', label: 'By provider' },
                { value: 'vendor', label: 'By vendor' },
              ]}
            />
          )}
          <Button
            type="button"
            variant="outline"
            size="xs"
            data-testid="analytics-combine-open"
            onClick={() => setCombineOpen((open) => !open)}
            className="h-8 gap-1.5 rounded-lg px-2.5 text-[11px]"
          >
            <Link2 className="h-3 w-3" />
            Combine providers
          </Button>
        </>
      }
    >
      {providers.length === 0 ? (
        <p className="text-xs text-[var(--cv-ink-muted)]">No provider usage recorded yet.</p>
      ) : (
        <div className="space-y-4">
          {combineOpen && (
            <CombineProvidersPanel
              providers={providers}
              onDone={() => setCombineOpen(false)}
            />
          )}
          {view === 'vendor' && multipleVendors ? (
            <div className="space-y-2.5">
              {vendors.map((vendor) => (
                <div
                  key={vendor.vendor}
                  data-testid={`analytics-vendor-${vendor.vendor}`}
                  className="rounded-xl border border-[var(--cv-border)] bg-[var(--cv-surface)] p-3.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <span className="truncate text-sm font-semibold text-[var(--cv-ink)]">
                      {vendor.vendor}
                    </span>
                    <span className="flex items-center gap-4 font-mono text-[11px] tabular-nums text-[var(--cv-ink-muted)]">
                      <span>{formatCompactNumber(vendor.messages)} msg</span>
                      <span>{formatFullNumber(vendor.tokens)} tok</span>
                    </span>
                  </div>
                  <div className="mt-2.5">
                    <StatBar value={vendor.tokens} max={vendorMaxTokens} />
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="space-y-2.5">
              <ProviderUsageChart providers={providers} />
              {providers.map((provider) => (
                <ProviderRow
                  key={provider.provider}
                  provider={provider}
                  maxTokens={maxTokens}
                  onSplit={
                    provider.rawProviders.length > 1
                      ? () => void handleSplit(provider.provider)
                      : undefined
                  }
                />
              ))}
            </div>
          )}
        </div>
      )}
    </SectionCard>
  );
}

function AnalyticsContent({ analytics }: { analytics: LibraryAnalytics }) {
  return (
    <div className="space-y-6">
      <Notice kind="info">
        Totals are pre-clean metadata captured at import, so pruning thinking or tool content does
        not reduce them. Deleting chats removes their stats.
      </Notice>
      <SummaryCards analytics={analytics} />
      <ActivityHeatmap activity={analytics.activity} />
      <ActivityChart activity={analytics.activity} />
      <ModelsSection models={analytics.models} vendors={analytics.vendors} />
      <ProvidersSection providers={analytics.providers} vendors={analytics.vendors} />
    </div>
  );
}

export function AnalyticsPanel({ className = '' }: { className?: string }) {
  const query = useQuery({
    queryKey: ['library-analytics'],
    queryFn: () => fetchAnalytics(),
    retry: false,
    staleTime: 30_000,
  });

  return (
    <div className={`space-y-6 ${className}`} data-testid="analytics-panel">
      <header>
        <div className="flex items-center gap-2">
          <BarChart3 className="h-4 w-4 text-[var(--cv-accent)]" />
          <h2 className="font-display text-lg font-semibold text-[var(--cv-ink)]">
            Library analytics
          </h2>
        </div>
        <p className="mt-1 text-xs text-[var(--cv-ink-muted)]">
          Pre-clean usage statistics across your chats, models, providers, thinking, and tools.
        </p>
      </header>
      {query.isPending && (
        <div
          className="rounded-xl border border-[var(--cv-border)] bg-[var(--cv-surface)] px-4 py-8 text-center text-xs text-[var(--cv-ink-muted)]"
          data-testid="analytics-loading"
        >
          Loading analytics…
        </div>
      )}
      {query.isError && (
        <div className="space-y-2">
          <Notice kind="error">
            Failed to load analytics: {errorMessage(query.error)}
          </Notice>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void query.refetch()}
            data-testid="analytics-retry-btn"
          >
            Retry
          </Button>
        </div>
      )}
      {query.data && <AnalyticsContent analytics={query.data} />}
    </div>
  );
}

export default AnalyticsPanel;
