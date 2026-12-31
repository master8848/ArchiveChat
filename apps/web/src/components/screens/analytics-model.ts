import type { AnalyticsActivityDay } from '../../api/analytics';

export const DAY_MS = 86_400_000;
export const MONTH_LABELS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

export type ChartRange = '30d' | '90d' | '1y' | 'all';
export type ChartBucket = 'day' | 'week';

export interface ChartPoint {
  date: string;
  startDate: string;
  label: string;
  messages: number;
  prompts: number;
  tokens: number;
  words: number;
}

export interface ChartSeries {
  range: ChartRange;
  bucket: ChartBucket;
  startDay: string;
  endDay: string;
  points: ChartPoint[];
  maxMessages: number;
}

export interface HeatmapCell {
  date: string;
  messages: number;
  prompts: number;
  tokens: number;
  words: number;
  level: number;
}

export interface HeatmapMonthLabel {
  weekIndex: number;
  label: string;
}

export interface HeatmapModel {
  weeks: (HeatmapCell | null)[][];
  monthLabels: HeatmapMonthLabel[];
  maxMessages: number;
  activeDays: number;
  startDay: string;
  endDay: string;
}

export function emptyActivityDay(date: string): AnalyticsActivityDay {
  return {
    date,
    messages: 0,
    prompts: 0,
    words: 0,
    tokens: 0,
    thinkingWords: 0,
    thinkingTokens: 0,
    thinkingEvents: 0,
    toolCalls: 0,
    toolCallCount: 0,
    toolCallWords: 0,
    toolCallTokens: 0,
    toolResultWords: 0,
    toolResultTokens: 0,
    toolWords: 0,
    toolTokens: 0,
    loopCount: 0,
  };
}

function normalizeDay(day: AnalyticsActivityDay): AnalyticsActivityDay {
  const base = emptyActivityDay(day.date);
  return {
    ...base,
    ...day,
  };
}

export function toDayKey(date: Date | string | number): string {
  const parsed = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(parsed.getTime())) return '';
  return parsed.toISOString().slice(0, 10);
}

export function parseDayKey(day: string): Date {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!match) return new Date(Date.UTC(1970, 0, 1));
  return new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
}

export function shiftDay(day: string, delta: number): string {
  const date = parseDayKey(day);
  date.setUTCDate(date.getUTCDate() + delta);
  return date.toISOString().slice(0, 10);
}

export function daysBetween(startDay: string, endDay: string): number {
  const start = parseDayKey(startDay).getTime();
  const end = parseDayKey(endDay).getTime();
  if (!Number.isFinite(start) || !Number.isFinite(end)) return 0;
  return Math.round((end - start) / DAY_MS);
}

export function fillActivityDays(
  activity: AnalyticsActivityDay[],
  startDay: string,
  endDay: string,
  maxDays = 5000,
): AnalyticsActivityDay[] {
  if (!startDay || !endDay || startDay > endDay) return [];
  const byDate = new Map<string, AnalyticsActivityDay>();
  for (const entry of activity) {
    if (!entry?.date) continue;
    const existing = byDate.get(entry.date);
    if (!existing) {
      byDate.set(entry.date, normalizeDay(entry));
      continue;
    }
    const merged = normalizeDay(existing);
    merged.messages += Number(entry.messages ?? 0);
    merged.prompts += Number(entry.prompts ?? 0);
    merged.words += Number(entry.words ?? 0);
    merged.tokens += Number(entry.tokens ?? 0);
    merged.thinkingWords += Number(entry.thinkingWords ?? 0);
    merged.thinkingTokens += Number(entry.thinkingTokens ?? 0);
    merged.thinkingEvents += Number(entry.thinkingEvents ?? 0);
    merged.toolCalls += Number(entry.toolCalls ?? 0);
    merged.toolCallCount += Number(entry.toolCallCount ?? 0);
    merged.toolCallWords += Number(entry.toolCallWords ?? 0);
    merged.toolCallTokens += Number(entry.toolCallTokens ?? 0);
    merged.toolResultWords += Number(entry.toolResultWords ?? 0);
    merged.toolResultTokens += Number(entry.toolResultTokens ?? 0);
    merged.toolWords += Number(entry.toolWords ?? 0);
    merged.toolTokens += Number(entry.toolTokens ?? 0);
    merged.loopCount += Number(entry.loopCount ?? 0);
    byDate.set(entry.date, merged);
  }
  const days: AnalyticsActivityDay[] = [];
  let cursor = startDay;
  let guard = 0;
  while (cursor <= endDay && guard < maxDays) {
    const entry = byDate.get(cursor);
    days.push(entry ? normalizeDay(entry) : emptyActivityDay(cursor));
    cursor = shiftDay(cursor, 1);
    guard += 1;
  }
  return days;
}

export function rangeDayCount(range: ChartRange): number | null {
  if (range === '30d') return 30;
  if (range === '90d') return 90;
  if (range === '1y') return 365;
  return null;
}

export function selectRangeActivity(
  activity: AnalyticsActivityDay[],
  range: ChartRange,
  today?: string | Date,
): AnalyticsActivityDay[] {
  const todayKey = toDayKey(today ?? new Date());
  if (range === 'all') {
    const dates = activity.map((entry) => entry.date).filter(Boolean).sort();
    if (dates.length === 0) return fillActivityDays([], todayKey, todayKey);
    return fillActivityDays(activity, dates[0], todayKey);
  }
  const count = rangeDayCount(range) ?? 30;
  const startDay = shiftDay(todayKey, -(count - 1));
  return fillActivityDays(activity, startDay, todayKey);
}

export function shortDayLabel(day: string): string {
  const date = parseDayKey(day);
  return `${MONTH_LABELS[date.getUTCMonth()]} ${date.getUTCDate()}`;
}

function sumBucket(bucket: AnalyticsActivityDay[]): Omit<ChartPoint, 'label' | 'date' | 'startDate'> {
  const totals = { messages: 0, prompts: 0, tokens: 0, words: 0 };
  for (const entry of bucket) {
    totals.messages += entry.messages;
    totals.prompts += entry.prompts;
    totals.tokens += entry.tokens;
    totals.words += entry.words;
  }
  return totals;
}

export function buildChartSeries(
  activity: AnalyticsActivityDay[],
  options: { range?: ChartRange; today?: string | Date } = {},
): ChartSeries {
  const range = options.range ?? '90d';
  const todayKey = toDayKey(options.today ?? new Date());

  let startDay: string;
  let endDay: string;
  if (range === 'all') {
    const dates = activity.map((entry) => entry.date).filter(Boolean).sort();
    startDay = dates[0] ?? todayKey;
    endDay = dates.length > 0 ? dates[dates.length - 1] : todayKey;
    if (endDay > todayKey) endDay = todayKey;
    if (startDay > endDay) startDay = endDay;
  } else {
    const count = rangeDayCount(range) ?? 90;
    startDay = shiftDay(todayKey, -(count - 1));
    endDay = todayKey;
  }

  const days = fillActivityDays(activity, startDay, endDay);
  const spanDays = days.length;
  const bucket: ChartBucket =
    range === '1y' || (range === 'all' && spanDays > 120) ? 'week' : 'day';

  const points: ChartPoint[] = [];
  if (bucket === 'day') {
    for (const day of days) {
      const totals = sumBucket([day]);
      points.push({
        date: day.date,
        startDate: day.date,
        label: shortDayLabel(day.date),
        ...totals,
      });
    }
  } else {
    for (let index = 0; index < days.length; index += 7) {
      const chunk = days.slice(index, index + 7);
      if (chunk.length === 0) continue;
      const last = chunk[chunk.length - 1];
      const totals = sumBucket(chunk);
      points.push({
        date: last.date,
        startDate: chunk[0].date,
        label: shortDayLabel(chunk[0].date),
        ...totals,
      });
    }
  }

  const maxMessages = points.reduce((max, point) => Math.max(max, point.messages), 0);
  return { range, bucket, startDay, endDay, points, maxMessages };
}

export function movingAverage(values: number[], window: number): number[] {
  const size = Math.max(1, Math.floor(window));
  const result: number[] = [];
  let sum = 0;
  for (let index = 0; index < values.length; index += 1) {
    sum += values[index] ?? 0;
    if (index >= size) sum -= values[index - size] ?? 0;
    const divisor = Math.min(index + 1, size);
    result.push(divisor > 0 ? sum / divisor : 0);
  }
  return result;
}

export function intensityLevel(value: number, max: number, levels = 4): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  if (!Number.isFinite(max) || max <= 0) return 0;
  const ratio = Math.min(1, value / max);
  return Math.max(1, Math.min(levels, Math.ceil(ratio * levels)));
}

export function niceMax(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 1;
  const exponent = Math.floor(Math.log10(value));
  const power = 10 ** exponent;
  const fraction = value / power;
  let nice: number;
  if (fraction <= 1) nice = 1;
  else if (fraction <= 2) nice = 2;
  else if (fraction <= 2.5) nice = 2.5;
  else if (fraction <= 5) nice = 5;
  else nice = 10;
  return nice * power;
}

export function buildHeatmap(
  activity: AnalyticsActivityDay[],
  options: { days?: number; today?: string | Date } = {},
): HeatmapModel {
  const days = Math.max(1, Math.floor(options.days ?? 365));
  const endDay = toDayKey(options.today ?? new Date());
  const rawStart = shiftDay(endDay, -(days - 1));
  const gridStart = shiftDay(rawStart, -parseDayKey(rawStart).getUTCDay());
  const gridEnd = shiftDay(endDay, 6 - parseDayKey(endDay).getUTCDay());
  const filled = fillActivityDays(activity, gridStart, gridEnd);
  const byDate = new Map(filled.map((entry) => [entry.date, entry]));

  const inRangeDays: string[] = [];
  let cursor = rawStart;
  while (cursor <= endDay) {
    inRangeDays.push(cursor);
    cursor = shiftDay(cursor, 1);
  }
  let maxMessages = 0;
  for (const day of inRangeDays) {
    maxMessages = Math.max(maxMessages, byDate.get(day)?.messages ?? 0);
  }

  const weekCount = Math.max(1, Math.round((daysBetween(gridStart, gridEnd) + 1) / 7));
  const weeks: (HeatmapCell | null)[][] = [];
  let activeDays = 0;
  for (let weekIndex = 0; weekIndex < weekCount; weekIndex += 1) {
    const column: (HeatmapCell | null)[] = [];
    for (let row = 0; row < 7; row += 1) {
      const date = shiftDay(gridStart, weekIndex * 7 + row);
      if (date < rawStart || date > endDay) {
        column.push(null);
        continue;
      }
      const entry = byDate.get(date) ?? emptyActivityDay(date);
      if (entry.messages > 0) activeDays += 1;
      column.push({
        date,
        messages: entry.messages,
        prompts: entry.prompts,
        tokens: entry.tokens,
        words: entry.words,
        level: intensityLevel(entry.messages, maxMessages),
      });
    }
    weeks.push(column);
  }

  const monthLabels: HeatmapMonthLabel[] = [];
  let lastMonth = -1;
  weeks.forEach((column, weekIndex) => {
    const first = column.find((cell): cell is HeatmapCell => cell !== null);
    if (!first) return;
    const month = parseDayKey(first.date).getUTCMonth();
    if (month !== lastMonth) {
      monthLabels.push({ weekIndex, label: MONTH_LABELS[month] });
      lastMonth = month;
    }
  });

  return {
    weeks,
    monthLabels,
    maxMessages,
    activeDays,
    startDay: rawStart,
    endDay,
  };
}

export function formatFullNumber(value: number): string {
  if (!Number.isFinite(value)) return '0';
  const rounded = Math.round(value);
  const sign = rounded < 0 ? '-' : '';
  const digits = String(Math.abs(rounded));
  let out = '';
  for (let index = 0; index < digits.length; index += 1) {
    if (index > 0 && (digits.length - index) % 3 === 0) out += ',';
    out += digits[index];
  }
  return `${sign}${out}`;
}

export function formatCompactNumber(value: number): string {
  if (!Number.isFinite(value)) return '0';
  const sign = value < 0 ? '-' : '';
  const abs = Math.abs(value);
  if (abs < 1000) return `${sign}${Math.round(abs)}`;
  const units = [
    { threshold: 1_000_000_000_000, suffix: 'T' },
    { threshold: 1_000_000_000, suffix: 'B' },
    { threshold: 1_000_000, suffix: 'M' },
    { threshold: 1_000, suffix: 'K' },
  ];
  for (const unit of units) {
    if (abs >= unit.threshold) {
      const scaled = abs / unit.threshold;
      const digits = scaled >= 100 ? 0 : scaled >= 10 ? 1 : 1;
      const formatted = scaled.toFixed(digits).replace(/\.0$/, '');
      return `${sign}${formatted}${unit.suffix}`;
    }
  }
  return `${sign}${Math.round(abs)}`;
}
