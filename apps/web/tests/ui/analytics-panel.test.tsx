import { afterEach, describe, expect, test } from 'bun:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AnalyticsPanel } from '@/components/screens/AnalyticsPanel';
import { emptyActivityDay, shiftDay, toDayKey } from '@/components/screens/analytics-model';

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

function buildPayload() {
  const today = toDayKey(new Date());
  const yesterday = shiftDay(today, -1);
  const activity = [
    {
      ...emptyActivityDay(yesterday),
      messages: 2,
      prompts: 1,
      words: 20,
      tokens: 40,
      thinkingWords: 4,
      thinkingTokens: 6,
      thinkingEvents: 1,
      toolCallCount: 1,
      toolCalls: 1,
      toolCallWords: 8,
      toolCallTokens: 12,
      toolResultWords: 4,
      toolResultTokens: 6,
      toolWords: 12,
      toolTokens: 18,
      loopCount: 1,
    },
    {
      ...emptyActivityDay(today),
      messages: 5,
      prompts: 2,
      words: 50,
      tokens: 100,
      thinkingWords: 8,
      thinkingTokens: 10,
      thinkingEvents: 1,
      toolCallCount: 2,
      toolCalls: 2,
      toolCallWords: 8,
      toolCallTokens: 12,
      toolResultWords: 4,
      toolResultTokens: 6,
      toolWords: 12,
      toolTokens: 18,
      loopCount: 0,
    },
  ];
  return {
    ok: true,
    from: null,
    to: null,
    totals: {
      totalChats: 4,
      activeDays: 2,
      currentStreak: 2,
      longestStreak: 5,
      prompts: 3,
      messages: 7,
      words: 70,
      estimatedTokens: 140,
      thinkingWords: 12,
      thinkingTokens: 16,
      thinkingEvents: 2,
      toolCallCount: 3,
      toolCallWords: 16,
      toolCallTokens: 24,
      toolResultWords: 8,
      toolResultTokens: 12,
      toolWords: 24,
      toolTokens: 36,
      loopCount: 1,
    },
    models: [
      {
        key: 'claude-sonnet-4',
        model: 'claude-sonnet-4',
        messages: 5,
        words: 50,
        tokens: 100,
        rawModels: ['claude-sonnet-4-20250514'],
        providers: [{ provider: 'anthropic', messages: 5, words: 50, tokens: 100 }],
      },
      {
        key: 'gpt-4o',
        model: 'gpt-4o',
        messages: 2,
        words: 20,
        tokens: 40,
        rawModels: [],
        providers: [{ provider: 'openai', messages: 2, words: 20, tokens: 40 }],
      },
    ],
    providers: [
      { provider: 'anthropic', messages: 5, words: 50, tokens: 100 },
      { provider: 'openai', messages: 2, words: 20, tokens: 40 },
    ],
    activity,
    generatedAt: new Date().toISOString(),
  };
}

function renderPanel() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <AnalyticsPanel className="test-panel" />
    </QueryClientProvider>,
  );
}

describe('AnalyticsPanel', () => {
  test('renders summary cards, heatmap, chart, models and providers', async () => {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith('/api/library/analytics')) {
        return new Response(JSON.stringify(buildPayload()), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ error: 'unexpected' }), { status: 500 });
    }) as typeof fetch;

    renderPanel();

    const totalChats = await screen.findByTestId('analytics-stat-total-chats');
    expect(totalChats.textContent).toContain('4');
    expect(screen.getByTestId('analytics-stat-messages').textContent).toContain('7');
    expect(screen.getByTestId('analytics-stat-estimated-tokens').textContent).toContain('140');
    expect(screen.getByTestId('analytics-stat-longest-streak').textContent).toContain('5');
    expect(screen.getByTestId('analytics-stat-tool-tokens').textContent).toContain('36');
    expect(screen.getByText(/pre-clean metadata captured at import/i)).toBeTruthy();

    const today = toDayKey(new Date());
    const todayCell = screen.getByTestId(`analytics-heatmap-cell-${today}`);
    expect(todayCell.getAttribute('data-level')).toBe('4');
    expect(todayCell.getAttribute('title')).toContain('5 messages');
    expect(todayCell.getAttribute('title')).toContain('100 tokens');

    expect(screen.getByTestId('analytics-activity-chart')).toBeTruthy();
    expect(screen.getByTestId('analytics-avg-line')).toBeTruthy();

    expect(screen.getByTestId('analytics-model-row-claude-sonnet-4').textContent).toContain(
      'claude-sonnet-4',
    );
    expect(screen.getByTestId('analytics-model-row-claude-sonnet-4').textContent).toContain(
      'anthropic',
    );
    expect(screen.getByTestId('analytics-provider-openai').textContent).toContain('openai');

    const user = userEvent.setup();
    await user.click(screen.getByRole('tab', { name: '1y' }));
    await waitFor(() => expect(screen.getByText(/Weekly buckets/)).toBeTruthy());
  });

  test('renders empty states when there is no usage', async () => {
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          ok: true,
          from: null,
          to: null,
          totals: {},
          models: [],
          providers: [],
          activity: [],
          generatedAt: new Date().toISOString(),
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )) as unknown as typeof fetch;

    renderPanel();

    await screen.findByTestId('analytics-stat-total-chats');
    expect(screen.getByText('No activity recorded for this range.')).toBeTruthy();
    expect(screen.getByText('No model usage recorded yet.')).toBeTruthy();
    expect(screen.getByText('No provider usage recorded yet.')).toBeTruthy();
    expect(screen.queryByTestId('analytics-activity-chart')).toBeNull();
  });
});
