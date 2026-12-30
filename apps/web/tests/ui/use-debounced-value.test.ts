import { describe, expect, test } from 'bun:test';
import { renderHook, waitFor } from '@testing-library/react';
import { useDebouncedValue } from '@/utils/debounce';

describe('useDebouncedValue', () => {
  test('delays rapid value changes until typing settles', async () => {
    const { result, rerender } = renderHook(
      ({ value }) => useDebouncedValue(value, 25),
      { initialProps: { value: 'a' } },
    );
    expect(result.current).toBe('a');

    rerender({ value: 'ab' });
    expect(result.current).toBe('a');
    rerender({ value: 'abc' });
    expect(result.current).toBe('a');

    await waitFor(() => expect(result.current).toBe('abc'), { timeout: 250 });
  });
});
