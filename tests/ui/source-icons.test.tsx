import { describe, expect, test } from 'bun:test';
import { render } from '@testing-library/react';

import { SourceIcon } from '@/components/ui/source-icon';

describe('SourceIcon brand marks', () => {
  test('renders the official Claude Code SVG mark for claude-code vendors', () => {
    const { container } = render(<SourceIcon source="claude-code" />);
    const icon = container.querySelector('[data-source-icon="claude_code"]');
    expect(icon).toBeTruthy();
    expect(icon?.tagName.toLowerCase()).toBe('svg');
    expect(icon?.getAttribute('viewBox')).toBe('0 0 24 24');
    const path = icon?.querySelector('path');
    expect(path?.getAttribute('fill')).toBe('#D97757');
    expect(path?.getAttribute('d')).toContain('M20.998 10.949');
  });

  test('renders the official Codex SVG mark for codex vendors', () => {
    const { container } = render(<SourceIcon source="codex" />);
    const icon = container.querySelector('[data-source-icon="codex"]');
    expect(icon).toBeTruthy();
    expect(icon?.tagName.toLowerCase()).toBe('svg');
    expect(icon?.getAttribute('viewBox')).toBe('0 0 24 24');
    const path = icon?.querySelector('path');
    expect(path?.getAttribute('fill')).toBe('currentColor');
    expect(path?.getAttribute('d')).toContain('M8.086.457');

    const alias = render(<SourceIcon source="openai-codex" />);
    expect(alias.container.querySelector('[data-source-icon="codex"]')).toBeTruthy();
  });

  test('maps every registered source to a dedicated mark instead of the terminal fallback', () => {
    const cases: Array<[string, string]> = [
      ['opencode', 'opencode'],
      ['opencode-v2', 'opencode'],
      ['pi', 'pi'],
      ['jcode', 'jcode'],
      ['antigravity', 'antigravity'],
      ['claude_code', 'claude_code'],
      ['claude', 'claude'],
      ['chatgpt', 'chatgpt'],
      ['gemini', 'gemini'],
    ];
    for (const [vendor, expected] of cases) {
      const { container } = render(<SourceIcon source={vendor} />);
      const icon = container.querySelector(`[data-source-icon="${expected}"]`);
      expect(icon).toBeTruthy();
    }
    const fallback = render(<SourceIcon source="unknown-vendor" />);
    expect(fallback.container.querySelector('[data-source-icon="terminal"]')).toBeTruthy();
  });
});
