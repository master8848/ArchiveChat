import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  BarChart3,
  Brain,
  CalendarDays,
  Cpu,
  Flame,
  Hash,
  Layers,
  MessageSquare,
  Wrench,
} from 'lucide-react';
import type {
  AnalyticsActivityDay,
  AnalyticsModel,
  AnalyticsProvider,
  LibraryAnalytics,
} from '../../api/analytics';
import { fetchAnalytics } from '../../api/analytics';
import { errorMessage, Notice, SectionCard } from '../library/shared';
import { SegmentedControl } from '../ui/Primitives';
import { Button } from '../ui/button';
import {
  buildChartSeries,
  buildHeatmap,
  formatCompactNumber,
  formatFullNumber,
  movingAverage,
  niceMax,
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
  const hasActivity = series.points.some((point) => point.messages > 0);

  const width = 720;
  const height = 240;
  const padding = { left: 44, right: 12, top: 12, bottom: 28 };
  const plotWidth = width - padding.left - padding.right;
  const plotHeight = height - padding.top - padding.bottom;
  const maxValue = niceMax(Math.max(1, series.maxMessages));
  const step = series.points.length > 0 ? plotWidth / series.points.length : plotWidth;
  const barWidth = Math.max(1, Math.min(18, step * 0.72));
  const yFor = (value: number) => padding.top + plotHeight - (value / maxValue) * plotHeight;
  const linePoints = averages
    .map((value, index) => {
      const x = padding.left + step * (index + 0.5);
      return `${x.toFixed(2)},${yFor(value).toFixed(2)}`;
    })
    .join(' ');
  const gridFractions = [0, 0.5, 1];
  const labelIndexes = useMemo(() => {
    const count = series.points.length;
    if (count <= 0) return [];
    if (count <= 8) return series.points.map((_, index) => index);
    const indexes = [0, Math.floor((count - 1) / 3), Math.floor(((count - 1) * 2) / 3), count - 1];
    return Array.from(new Set(indexes));
  }, [series.points]);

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
        <div className="w-full">
          <svg
            viewBox={`0 0 ${width} ${height}`}
            className="h-56 w-full"
            role="img"
            aria-label="Message activity chart"
            data-testid="analytics-activity-chart"
          >
            {gridFractions.map((fraction) => {
              const value = maxValue * fraction;
              const y = yFor(value);
              return (
                <g key={fraction}>
                  <line
                    x1={padding.left}
                    x2={width - padding.right}
                    y1={y}
                    y2={y}
                    stroke="var(--cv-border)"
                    strokeWidth="1"
                    strokeDasharray={fraction === 0 ? undefined : '3 4'}
                  />
                  <text
                    x={padding.left - 6}
                    y={y + 3}
                    textAnchor="end"
                    fontSize="9"
                    fill="var(--cv-ink-subtle)"
                  >
                    {formatCompactNumber(value)}
                  </text>
                </g>
              );
            })}
            {series.points.map((point, index) => {
              const x = padding.left + step * index + (step - barWidth) / 2;
              const y = yFor(point.messages);
              const barHeight = Math.max(0, padding.top + plotHeight - y);
              return (
                <rect
                  key={`${point.startDate}-${index}`}
                  x={x}
                  y={y}
                  width={barWidth}
                  height={barHeight}
                  rx={1.5}
                  fill="var(--cv-accent)"
                  opacity={0.55}
                >
                  <title>
                    {`${point.label}${series.bucket === 'week' ? ` (week of ${point.startDate})` : ` (${point.date})`}: ${formatFullNumber(point.messages)} messages, ${formatFullNumber(point.prompts)} prompts, ${formatFullNumber(point.tokens)} tokens`}
                  </title>
                </rect>
              );
            })}
            {linePoints && (
              <polyline
                points={linePoints}
                fill="none"
                stroke="var(--cv-accent)"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                data-testid="analytics-avg-line"
              />
            )}
            {labelIndexes.map((index) => {
              const point = series.points[index];
              if (!point) return null;
              const x = padding.left + step * (index + 0.5);
              return (
                <text
                  key={`label-${index}`}
                  x={x}
                  y={height - 8}
                  textAnchor="middle"
                  fontSize="9"
                  fill="var(--cv-ink-subtle)"
                >
                  {point.label}
                </text>
              );
            })}
          </svg>
          <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-[10px] text-[var(--cv-ink-subtle)]">
            <span>
              {series.bucket === 'week' ? 'Weekly buckets' : 'Daily buckets'} ·{' '}
              {series.startDay} to {series.endDay}
            </span>
            <span className="inline-flex items-center gap-3">
              <span className="inline-flex items-center gap-1">
                <span className="inline-block h-2.5 w-2.5 rounded-[2px] bg-[var(--cv-accent)] opacity-60" />
                Messages
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="inline-block h-0.5 w-4 bg-[var(--cv-accent)]" />
                Moving average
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

function ModelsTable({ models }: { models: AnalyticsModel[] }) {
  return (
    <SectionCard
      title="Models"
      description="Normalized model usage captured from pre-clean metadata."
    >
      {models.length === 0 ? (
        <p className="text-xs text-[var(--cv-ink-muted)]">No model usage recorded yet.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs" data-testid="analytics-models-table">
            <thead>
              <tr className="border-b border-[var(--cv-border)] text-[10px] uppercase tracking-[0.08em] text-[var(--cv-ink-subtle)]">
                <th className="py-2 pr-3 font-medium">Model</th>
                <th className="py-2 pr-3 text-right font-medium">Messages</th>
                <th className="py-2 pr-3 text-right font-medium">Words</th>
                <th className="py-2 pr-3 text-right font-medium">Tokens</th>
                <th className="py-2 font-medium">Providers</th>
              </tr>
            </thead>
            <tbody>
              {models.map((model) => (
                <tr
                  key={model.key}
                  data-testid={`analytics-model-row-${model.key}`}
                  className="border-b border-[var(--cv-border)] last:border-0"
                >
                  <td className="py-2 pr-3 align-top">
                    <div className="font-medium text-[var(--cv-ink)]">{model.model}</div>
                    {model.key !== model.model && (
                      <div className="font-mono text-[10px] text-[var(--cv-ink-subtle)]">
                        {model.key}
                      </div>
                    )}
                  </td>
                  <td className="py-2 pr-3 text-right font-mono tabular-nums">
                    {formatFullNumber(model.messages)}
                  </td>
                  <td className="py-2 pr-3 text-right font-mono tabular-nums">
                    {formatFullNumber(model.words)}
                  </td>
                  <td className="py-2 pr-3 text-right font-mono tabular-nums">
                    {formatFullNumber(model.tokens)}
                  </td>
                  <td className="py-2 align-top">
                    {model.providers.length === 0 ? (
                      <span className="text-[var(--cv-ink-subtle)]">—</span>
                    ) : (
                      <div className="flex flex-wrap gap-1">
                        {model.providers.map((provider) => (
                          <span
                            key={provider.provider}
                            title={`${provider.provider}: ${formatFullNumber(provider.messages)} messages, ${formatFullNumber(provider.words)} words, ${formatFullNumber(provider.tokens)} tokens`}
                            className="inline-flex items-center rounded-full border border-[var(--cv-border)] bg-[var(--cv-surface-tonal)] px-2 py-0.5 text-[10px] text-[var(--cv-ink-muted)]"
                          >
                            {provider.provider} · {formatCompactNumber(provider.tokens)} tok
                          </span>
                        ))}
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </SectionCard>
  );
}

function ProvidersTable({ providers }: { providers: AnalyticsProvider[] }) {
  return (
    <SectionCard title="Providers" description="Usage grouped by provider.">
      {providers.length === 0 ? (
        <p className="text-xs text-[var(--cv-ink-muted)]">No provider usage recorded yet.</p>
      ) : (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {providers.map((provider) => (
            <div
              key={provider.provider}
              data-testid={`analytics-provider-${provider.provider}`}
              className="flex items-center justify-between gap-3 rounded-lg border border-[var(--cv-border)] bg-[var(--cv-surface-tonal)] px-3 py-2 text-xs"
            >
              <span className="min-w-0 truncate font-medium text-[var(--cv-ink)]">
                {provider.provider}
              </span>
              <span className="flex shrink-0 items-center gap-3 font-mono text-[10px] tabular-nums text-[var(--cv-ink-muted)]">
                <span>{formatCompactNumber(provider.messages)} msg</span>
                <span>{formatCompactNumber(provider.tokens)} tok</span>
              </span>
            </div>
          ))}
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
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <ModelsTable models={analytics.models} />
        <ProvidersTable providers={analytics.providers} />
      </div>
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
