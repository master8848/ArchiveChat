import { describe, expect, test } from 'bun:test';
import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SortMenu } from '@/components/browser/BrowserChrome';
import type { SortRule } from '@/types/vault';

function Harness() {
  const [rules, setRules] = useState<SortRule[]>([
    { key: 'created_at', direction: 'desc' },
    { key: 'title', direction: 'asc' },
  ]);
  return (
    <div>
      <SortMenu rules={rules} onChange={setRules} />
      <output data-testid="rules">
        {rules.map((r) => `${r.key}:${r.direction}`).join(',')}
      </output>
    </div>
  );
}

describe('SortMenu', () => {
  test('toggles direction with a text control instead of arrow icons', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByTestId('sort-menu-btn'));
    expect(screen.getByTestId('rules').textContent).toBe('created_at:desc,title:asc');
    const directionBtn = screen.getByRole('button', {
      name: /Toggle Date created direction/,
    });
    expect(directionBtn.textContent).toBe('Desc');
    expect(directionBtn.querySelector('svg')).toBeNull();
    await user.click(directionBtn);
    expect(screen.getByTestId('rules').textContent).toBe('created_at:asc,title:asc');
    expect(
      screen.getByRole('button', { name: /Toggle Date created direction/ }).textContent,
    ).toBe('Asc');
  });

  test('reorders rules by drag and drop', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByTestId('sort-menu-btn'));
    const dataTransfer = {
      effectAllowed: '',
      dropEffect: '',
      setData: () => {},
      getData: () => '1',
    };
    fireEvent.dragStart(
      screen.getByRole('button', { name: 'Drag Title to reorder' }),
      { dataTransfer },
    );
    fireEvent.dragOver(screen.getByTestId('sort-rule-created_at'), { dataTransfer });
    fireEvent.drop(screen.getByTestId('sort-rule-created_at'), { dataTransfer });
    expect(screen.getByTestId('rules').textContent).toBe('title:asc,created_at:desc');
  });

  test('rules are draggable rows', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByTestId('sort-menu-btn'));
    expect(screen.getByTestId('sort-rule-created_at').getAttribute('draggable')).toBe('true');
    expect(screen.getByTestId('sort-rule-title').getAttribute('draggable')).toBe('true');
  });
});
