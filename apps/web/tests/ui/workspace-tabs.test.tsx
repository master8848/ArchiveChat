import { describe, expect, mock, test } from 'bun:test';
import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  WorkspaceTabBar,
  resolveWorkspaceTabScrollDuration,
  resolveWorkspaceTabScrollTarget,
  resolveWorkspaceTabShortcut,
} from '@/components/workspace/WorkspaceTabBar';
import type { WorkspaceTab } from '@/types/vault';

const tabs: WorkspaceTab[] = [
  { chatId: 'c1', title: 'First chat', source: 'claude_code' },
  { chatId: 'c2', title: 'Second chat', source: 'opencode' },
];

describe('WorkspaceTabBar', () => {
  test('renders open tabs with the active one selected', () => {
    render(
      <WorkspaceTabBar
        tabs={tabs}
        activeChatId="c2"
        onActivate={() => {}}
        onClose={() => {}}
      />,
    );

    const rendered = screen.getAllByRole('tab');
    expect(rendered).toHaveLength(2);
    expect(rendered[0]?.getAttribute('aria-selected')).toBe('false');
    expect(rendered[1]?.getAttribute('aria-selected')).toBe('true');
    expect(screen.getByText('Second chat')).toBeTruthy();
  });

  test('activates, closes, and offers tab cleanup actions from the three-dots menu', async () => {
    const onActivate = mock((_chatId: string) => {});
    const onClose = mock((_chatId: string) => {});
    const onCloseToRight = mock((_tabId: string) => {});
    const onCloseToLeft = mock((_tabId: string) => {});
    const onCloseOthers = mock((_tabId: string) => {});
    const user = userEvent.setup();
    render(
      <WorkspaceTabBar
        tabs={tabs}
        activeChatId="c1"
        onActivate={onActivate}
        onClose={onClose}
        onCloseToRight={onCloseToRight}
        onCloseToLeft={onCloseToLeft}
        onCloseOthers={onCloseOthers}
      />,
    );

    expect(screen.queryByTestId('workspace-open-search')).toBeNull();
    expect(screen.queryByTestId('workspace-open-lists')).toBeNull();
    expect(screen.queryByTestId('workspace-open-import')).toBeNull();
    expect(screen.queryByTestId('workspace-close-all-tabs')).toBeNull();
    expect(screen.queryByTestId('workspace-new-tab')).toBeNull();

    await user.click(screen.getByRole('tab', { name: 'Second chat' }));
    expect(onActivate).toHaveBeenCalledWith('c2');

    await user.click(screen.getByRole('button', { name: 'Close Second chat' }));
    expect(onClose).toHaveBeenCalledWith('c2');

    await user.click(screen.getByTestId('workspace-tab-menu-button'));
    expect(screen.getByTestId('workspace-tab-menu')).toBeTruthy();

    await user.click(screen.getByTestId('workspace-tab-menu-close-right'));
    expect(onCloseToRight).toHaveBeenCalledWith('c1');
    expect(screen.queryByTestId('workspace-tab-menu')).toBeNull();

    await user.click(screen.getByTestId('workspace-tab-menu-button'));
    expect(
      (screen.getByTestId('workspace-tab-menu-close-left') as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(onCloseToLeft).not.toHaveBeenCalled();
    await user.click(screen.getByTestId('workspace-tab-menu-button'));

    await user.click(screen.getByTestId('workspace-tab-menu-button'));
    await user.click(screen.getByTestId('workspace-tab-menu-close-others'));
    expect(onCloseOthers).toHaveBeenCalledWith('c1');
  });

  test('renders Search, Lists, and Import page tabs and activates them', async () => {
    const pageTabs: WorkspaceTab[] = [
      { chatId: 'page:search', id: 'page:search', kind: 'search', title: 'Search' },
      { chatId: 'page:lists', id: 'page:lists', kind: 'lists', title: 'Lists' },
      { chatId: 'page:import', id: 'page:import', kind: 'import', title: 'Import' },
    ];
    const onActivate = mock((_tabId: string) => {});
    const onClose = mock((_tabId: string) => {});
    const user = userEvent.setup();
    render(
      <WorkspaceTabBar
        tabs={pageTabs}
        activeChatId="page:lists"
        onActivate={onActivate}
        onClose={onClose}
      />,
    );

    expect(screen.getByRole('tab', { name: 'Lists' }).getAttribute('aria-selected')).toBe(
      'true',
    );
    expect(screen.getByRole('tab', { name: 'Search' }).getAttribute('aria-selected')).toBe(
      'false',
    );

    await user.click(screen.getByRole('tab', { name: 'Import' }));
    expect(onActivate).toHaveBeenCalledWith('page:import');

    await user.click(screen.getByRole('button', { name: 'Close Search' }));
    expect(onClose).toHaveBeenCalledWith('page:search');
  });

  test('right-click tab menu offers close actions and duplicates search tabs', async () => {
    const searchTabs: WorkspaceTab[] = [
      { chatId: 'page:search', id: 'page:search', kind: 'search', title: 'Search' },
      { chatId: 'c1', title: 'First chat', source: 'claude_code' },
    ];
    const onDuplicateTab = mock((_tabId: string) => {});
    const onCloseToRight = mock((_tabId: string) => {});
    const onCloseToLeft = mock((_tabId: string) => {});
    const onCloseOthers = mock((_tabId: string) => {});
    const user = userEvent.setup();
    render(
      <WorkspaceTabBar
        tabs={searchTabs}
        activeChatId="page:search"
        onActivate={() => {}}
        onClose={() => {}}
        onCloseToRight={onCloseToRight}
        onCloseToLeft={onCloseToLeft}
        onCloseOthers={onCloseOthers}
        onDuplicateTab={onDuplicateTab}
      />,
    );

    // Duplicate is no longer rendered inline on the search tab itself.
    expect(screen.queryByTestId('workspace-tab-duplicate')).toBeNull();

    fireEvent.contextMenu(screen.getByRole('tab', { name: 'Search' }));
    expect(screen.getByTestId('workspace-tab-context-menu')).toBeTruthy();
    await user.click(screen.getByTestId('workspace-tab-duplicate'));
    expect(onDuplicateTab).toHaveBeenCalledWith('page:search');

    fireEvent.contextMenu(screen.getByRole('tab', { name: 'Search' }));
    await user.click(screen.getByTestId('workspace-tab-context-menu-close-right'));
    expect(onCloseToRight).toHaveBeenCalledWith('page:search');

    fireEvent.contextMenu(screen.getByRole('tab', { name: 'First chat' }));
    await user.click(screen.getByTestId('workspace-tab-context-menu-close-left'));
    expect(onCloseToLeft).toHaveBeenCalledWith('c1');

    fireEvent.contextMenu(screen.getByRole('tab', { name: 'First chat' }));
    await user.click(screen.getByTestId('workspace-tab-context-menu-close-others'));
    expect(onCloseOthers).toHaveBeenCalledWith('c1');
  });

});

describe('resolveWorkspaceTabShortcut', () => {
  const tabs: WorkspaceTab[] = [
    { chatId: 'page:search', id: 'page:search', kind: 'search', title: 'Search' },
    { chatId: 'page:lists', id: 'page:lists', kind: 'lists', title: 'Lists' },
    { chatId: 'c1', title: 'First chat', source: 'claude_code' },
    { chatId: 'c2', title: 'Second chat', source: 'opencode' },
  ];

  test('selects numbered tabs and the last tab with Cmd/Ctrl+0', () => {
    expect(
      resolveWorkspaceTabShortcut({ key: '1', metaKey: true }, tabs, 'c1'),
    ).toEqual({ type: 'activate', tabId: 'page:search' });
    expect(
      resolveWorkspaceTabShortcut({ key: '3', ctrlKey: true }, tabs, 'c1'),
    ).toEqual({ type: 'activate', tabId: 'c1' });
    expect(
      resolveWorkspaceTabShortcut({ key: '9', metaKey: true }, tabs, 'c1'),
    ).toBeNull();
    expect(
      resolveWorkspaceTabShortcut({ key: '0', metaKey: true }, tabs, 'c1'),
    ).toEqual({ type: 'activate', tabId: 'c2' });
  });

  test('closes the active tab with Cmd/Ctrl+W and ignores when no active tab', () => {
    expect(
      resolveWorkspaceTabShortcut({ key: 'w', metaKey: true }, tabs, 'c2'),
    ).toEqual({ type: 'close', tabId: 'c2' });
    expect(
      resolveWorkspaceTabShortcut({ key: 'w', ctrlKey: true }, tabs, null),
    ).toBeNull();
    expect(
      resolveWorkspaceTabShortcut({ key: 'w', metaKey: true }, tabs, 'missing'),
    ).toBeNull();
    expect(
      resolveWorkspaceTabShortcut(
        { key: 'w', metaKey: true },
        [{ chatId: 'page:search', id: 'page:search', kind: 'search', title: 'Search' }],
        'page:search',
      ),
    ).toBeNull();
  });

  test('cycles previous/next tabs with Cmd/Ctrl+Shift+Arrow keys', () => {
    expect(
      resolveWorkspaceTabShortcut(
        { key: 'ArrowRight', metaKey: true, shiftKey: true },
        tabs,
        'c1',
      ),
    ).toEqual({ type: 'activate', tabId: 'c2' });
    expect(
      resolveWorkspaceTabShortcut(
        { key: 'ArrowRight', metaKey: true, shiftKey: true },
        tabs,
        'c2',
      ),
    ).toEqual({ type: 'activate', tabId: 'page:search' });
    expect(
      resolveWorkspaceTabShortcut(
        { key: 'ArrowLeft', metaKey: true, shiftKey: true },
        tabs,
        'page:search',
      ),
    ).toEqual({ type: 'activate', tabId: 'c2' });
  });

  test('ignores plain keys and unrelated modified shortcuts', () => {
    expect(resolveWorkspaceTabShortcut({ key: '1' }, tabs, 'c1')).toBeNull();
    expect(
      resolveWorkspaceTabShortcut({ key: '1', metaKey: true, altKey: true }, tabs, 'c1'),
    ).toBeNull();
    expect(
      resolveWorkspaceTabShortcut({ key: 'w', metaKey: true, shiftKey: true }, tabs, 'c1'),
    ).toBeNull();
    expect(
      resolveWorkspaceTabShortcut({ key: 'k', metaKey: true }, tabs, 'c1'),
    ).toBeNull();
  });
});

describe('workspace tab scroll animation math', () => {
  test('returns null when the active tab is already centered', () => {
    expect(
      resolveWorkspaceTabScrollTarget({
        scrollLeft: 0,
        clientWidth: 600,
        scrollWidth: 1400,
        tabLeft: 200,
        tabWidth: 180,
      }),
    ).toBeNull();
  });

  test('pans a visible but off-center tab to the middle', () => {
    expect(
      resolveWorkspaceTabScrollTarget({
        scrollLeft: 0,
        clientWidth: 600,
        scrollWidth: 1400,
        tabLeft: 300,
        tabWidth: 180,
      }),
    ).toBe(90);
  });

  test('centers an off-screen tab and clamps to the scroll range', () => {
    expect(
      resolveWorkspaceTabScrollTarget({
        scrollLeft: 0,
        clientWidth: 600,
        scrollWidth: 1400,
        tabLeft: 820,
        tabWidth: 180,
      }),
    ).toBe(610);
    expect(
      resolveWorkspaceTabScrollTarget({
        scrollLeft: 800,
        clientWidth: 600,
        scrollWidth: 1400,
        tabLeft: 100,
        tabWidth: 180,
      }),
    ).toBe(0);
  });

  test('returns null when there is nothing to scroll', () => {
    expect(
      resolveWorkspaceTabScrollTarget({
        scrollLeft: 0,
        clientWidth: 600,
        scrollWidth: 600,
        tabLeft: 500,
        tabWidth: 180,
      }),
    ).toBeNull();
  });

  test('duration grows with distance but stays quick', () => {
    expect(resolveWorkspaceTabScrollDuration(0)).toBe(0);
    expect(resolveWorkspaceTabScrollDuration(100)).toBe(200);
    expect(resolveWorkspaceTabScrollDuration(2000)).toBe(420);
    expect(resolveWorkspaceTabScrollDuration(-100)).toBe(200);
  });

  test('animates the tab strip over multiple frames', async () => {
    const manyTabs: WorkspaceTab[] = Array.from({ length: 8 }, (_, index) => ({
      chatId: `c${index + 1}`,
      title: `Chat ${index + 1}`,
      source: 'claude_code',
    }));
    const tabWidth = 200;
    const viewportWidth = 600;
    const originalRaf = window.requestAnimationFrame;
    const originalCancelRaf = window.cancelAnimationFrame;
    const originalNow = performance.now;
    const frames = new Map<number, FrameRequestCallback>();
    let nextFrameId = 1;
    let now = 1000;
    let scrollLeft = 0;

    window.requestAnimationFrame = (callback) => {
      const id = nextFrameId++;
      frames.set(id, callback);
      return id;
    };
    window.cancelAnimationFrame = (id) => {
      frames.delete(id);
    };
    Object.defineProperty(performance, 'now', {
      configurable: true,
      value: () => now,
    });

    try {
      const view = render(
        <WorkspaceTabBar
          tabs={manyTabs}
          activeChatId="c1"
          onActivate={() => {}}
          onClose={() => {}}
        />,
      );
      const list = screen.getByRole('tablist', { name: 'Workspace tabs' });
      Object.defineProperty(list, 'clientWidth', {
        configurable: true,
        get: () => viewportWidth,
      });
      Object.defineProperty(list, 'scrollWidth', {
        configurable: true,
        get: () => manyTabs.length * tabWidth,
      });
      Object.defineProperty(list, 'scrollLeft', {
        configurable: true,
        get: () => scrollLeft,
        set: (value: number) => {
          scrollLeft = value;
        },
      });
      Object.defineProperty(list, 'getBoundingClientRect', {
        configurable: true,
        value: () => ({
          top: 0,
          left: 0,
          right: viewportWidth,
          bottom: 48,
          width: viewportWidth,
          height: 48,
          x: 0,
          y: 0,
          toJSON: () => ({}),
        }),
      });
      const tabElements = Array.from(
        list.querySelectorAll<HTMLElement>('[data-workspace-tab-id]'),
      );
      tabElements.forEach((element, index) => {
        Object.defineProperty(element, 'getBoundingClientRect', {
          configurable: true,
          value: () => {
            const left = index * tabWidth - scrollLeft;
            return {
              top: 0,
              left,
              right: left + tabWidth,
              bottom: 48,
              width: tabWidth,
              height: 48,
              x: left,
              y: 0,
              toJSON: () => ({}),
            };
          },
        });
      });

      view.rerender(
        <WorkspaceTabBar
          tabs={manyTabs}
          activeChatId="c4"
          onActivate={() => {}}
          onClose={() => {}}
        />,
      );

      expect(scrollLeft).toBe(0);
      expect(frames.size).toBe(1);

      await act(async () => {
        now += 90;
        const callbacks = [...frames.values()];
        frames.clear();
        for (const callback of callbacks) callback(now);
      });
      expect(scrollLeft).toBeGreaterThan(0);
      expect(scrollLeft).toBeLessThan(400);
      expect(frames.size).toBe(1);

      await act(async () => {
        now += 500;
        const callbacks = [...frames.values()];
        frames.clear();
        for (const callback of callbacks) callback(now);
      });
      expect(scrollLeft).toBe(400);
      expect(frames.size).toBe(0);
    } finally {
      window.requestAnimationFrame = originalRaf;
      window.cancelAnimationFrame = originalCancelRaf;
      Object.defineProperty(performance, 'now', {
        configurable: true,
        value: originalNow,
      });
    }
  });
});
