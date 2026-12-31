import { describe, expect, test } from 'bun:test';
import {
  buildChartSeries,
  buildHeatmap,
  daysBetween,
  fillActivityDays,
  formatCompactNumber,
  formatFullNumber,
  intensityLevel,
  movingAverage,
  niceMax,
  selectRangeActivity,
  shiftDay,
  type ChartRange,
} from '@/components/screens/analytics-model';
import { emptyActivityDay } from '@/components/screens/analytics-model';
import type { AnalyticsActivityDay } from '@/api/analytics';

function day(date: string, messages: number, tokens = messages * 10): AnalyticsActivityDay {
  return {
    ...emptyActivityDay(date),
    messages,
    tokens,
    prompts: messages > 0 ? 1 : 0,
    words: messages * 5,
  };
}

describe('analytics model helpers', () => {
  test('shifts and compares UTC day keys', () => {
    expect(shiftDay('2026-03-01', -1)).toBe('2026-02-28');
    expect(shiftDay('2024-12-31', 1)).toBe('2025-01-01');
    expect(daysBetween('2026-01-01', '2026-01-31')).toBe(30);
  });

  test('fills missing days with zeroed activity and merges duplicates', () => {
    const filled = fillActivityDays(
      [day('2026-01-02', 4), day('2026-01-02', 3)],
      '2026-01-01',
      '2026-01-04',
    );
    expect(filled.map((entry) => entry.date)).toEqual([
      '2026-01-01',
      '2026-01-02',
      '2026-01-03',
      '2026-01-04',
    ]);
    expect(filled[0].messages).toBe(0);
    expect(filled[1].messages).toBe(7);
    expect(filled[1].tokens).toBe(70);
    expect(filled[2].messages).toBe(0);
  });

  test('selectRangeActivity covers the requested window ending today', () => {
    const activity = [day('2026-01-01', 2)];
    const result = selectRangeActivity(activity, '30d', '2026-01-31');
    expect(result).toHaveLength(30);
    expect(result[0].date).toBe('2026-01-02');
    expect(result[result.length - 1].date).toBe('2026-01-31');
    expect(result.find((entry) => entry.date === '2026-01-02')?.messages).toBe(0);
  });

  test('builds daily series for 30d and weekly buckets for 1y', () => {
    const activity = [day('2026-01-15', 5), day('2026-01-16', 7)];
    const daily = buildChartSeries(activity, { range: '30d', today: '2026-01-31' });
    expect(daily.bucket).toBe('day');
    expect(daily.points).toHaveLength(30);
    expect(daily.points[0].date).toBe('2026-01-02');
    expect(daily.maxMessages).toBe(7);
    expect(daily.points.find((point) => point.date === '2026-01-15')?.messages).toBe(5);

    const weekly = buildChartSeries(activity, { range: '1y', today: '2026-01-31' });
    expect(weekly.bucket).toBe('week');
    expect(weekly.points.length).toBe(Math.ceil(365 / 7));
    const totalMessages = weekly.points.reduce((sum, point) => sum + point.messages, 0);
    expect(totalMessages).toBe(12);
  });

  test('all range uses earliest to latest activity and weekly buckets when large', () => {
    const activity = [day('2025-06-01', 4), day('2026-01-10', 6)];
    const series = buildChartSeries(activity, { range: 'all', today: '2026-01-31' });
    expect(series.startDay).toBe('2025-06-01');
    expect(series.endDay).toBe('2026-01-10');
    expect(series.bucket).toBe('week');
    expect(series.points.reduce((sum, point) => sum + point.messages, 0)).toBe(10);

    const shortActivity = [day('2026-01-01', 4), day('2026-01-10', 6)];
    const shortSeries = buildChartSeries(shortActivity, { range: 'all', today: '2026-01-31' });
    expect(shortSeries.bucket).toBe('day');
    expect(shortSeries.points).toHaveLength(10);
  });

  test('computes trailing moving average', () => {
    expect(movingAverage([1, 2, 3, 4], 2)).toEqual([1, 1.5, 2.5, 3.5]);
    expect(movingAverage([5, 5, 5], 3)).toEqual([5, 5, 5]);
    expect(movingAverage([10], 7)).toEqual([10]);
  });

  test('maps intensity levels and nice axis maximums', () => {
    expect(intensityLevel(0, 100)).toBe(0);
    expect(intensityLevel(10, 100)).toBe(1);
    expect(intensityLevel(25, 100)).toBe(1);
    expect(intensityLevel(26, 100)).toBe(2);
    expect(intensityLevel(100, 100)).toBe(4);
    expect(intensityLevel(50, 0)).toBe(0);
    expect(niceMax(0)).toBe(1);
    expect(niceMax(3)).toBe(5);
    expect(niceMax(12)).toBe(20);
    expect(niceMax(120)).toBe(200);
  });

  test('builds a 7-row heatmap with month labels and active days', () => {
    const today = '2026-12-31';
    const activity = [day(today, 10, 100), day(shiftDay(today, -1), 4, 40)];
    const heatmap = buildHeatmap(activity, { days: 365, today });
    expect(heatmap.weeks.length).toBeGreaterThanOrEqual(52);
    for (const week of heatmap.weeks) expect(week).toHaveLength(7);
    expect(heatmap.activeDays).toBe(2);
    expect(heatmap.maxMessages).toBe(10);
    expect(heatmap.monthLabels.length).toBeGreaterThan(0);
    const cells = heatmap.weeks.flat().filter((cell): cell is NonNullable<typeof cell> => Boolean(cell));
    const todayCell = cells.find((cell) => cell.date === today);
    expect(todayCell?.messages).toBe(10);
    expect(todayCell?.tokens).toBe(100);
    expect(todayCell?.level).toBe(4);
    expect(cells.every((cell) => cell.date >= heatmap.startDay && cell.date <= heatmap.endDay)).toBe(true);
  });

  test('formats compact and full numbers', () => {
    expect(formatCompactNumber(0)).toBe('0');
    expect(formatCompactNumber(999)).toBe('999');
    expect(formatCompactNumber(1500)).toBe('1.5K');
    expect(formatCompactNumber(2_400_000)).toBe('2.4M');
    expect(formatCompactNumber(1_000_000_000)).toBe('1.0B'.replace('.0', ''));
    expect(formatFullNumber(1234567)).toBe('1,234,567');
    expect(formatFullNumber(-1000)).toBe('-1,000');
  });

  test('range chart supports all selectors', () => {
    const ranges: ChartRange[] = ['30d', '90d', '1y', 'all'];
    for (const range of ranges) {
      const series = buildChartSeries([day('2026-01-15', 2)], { range, today: '2026-01-31' });
      expect(series.points.length).toBeGreaterThan(0);
    }
  });
});
