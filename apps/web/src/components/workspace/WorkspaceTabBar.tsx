import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowLeftToLine,
  ArrowRightToLine,
  Bookmark,
  Copy,
  Ellipsis,
  ListX,
  Search,
  Upload,
  X,
} from 'lucide-react';
import type { WorkspaceTab } from '../../types/vault';
import { Button } from '../ui/button';
import { SourceIcon } from '../ui/source-icon';
import { TooltipHint } from '../ui/tooltip';

export function workspaceTabId(tab: WorkspaceTab): string {
  return tab.id ?? tab.chatId;
}

export type WorkspaceTabShortcut =
  | { type: 'activate'; tabId: string }
  | { type: 'close'; tabId: string };

export interface WorkspaceTabShortcutEvent {
  key: string;
  metaKey?: boolean;
  ctrlKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
}

export function resolveWorkspaceTabShortcut(
  event: WorkspaceTabShortcutEvent,
  tabs: WorkspaceTab[],
  activeTabId: string | null
): WorkspaceTabShortcut | null {
  const mod = Boolean(event.metaKey || event.ctrlKey);
  if (!mod || event.altKey) return null;

  if (event.shiftKey) {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return null;
    if (tabs.length < 2) return null;
    const currentIndex = tabs.findIndex((tab) => workspaceTabId(tab) === activeTabId);
    const base = currentIndex === -1 ? 0 : currentIndex;
    const delta = event.key === 'ArrowRight' ? 1 : -1;
    const next = tabs[(base + delta + tabs.length) % tabs.length];
    return next ? { type: 'activate', tabId: workspaceTabId(next) } : null;
  }

  if (/^[1-9]$/.test(event.key)) {
    const target = tabs[Number(event.key) - 1];
    return target ? { type: 'activate', tabId: workspaceTabId(target) } : null;
  }

  if (event.key === '0') {
    const target = tabs[tabs.length - 1];
    return target ? { type: 'activate', tabId: workspaceTabId(target) } : null;
  }

  if (event.key.toLowerCase() === 'w') {
    if (!activeTabId) return null;
    if (tabs.length < 2) return null;
    if (!tabs.some((tab) => workspaceTabId(tab) === activeTabId)) return null;
    return { type: 'close', tabId: activeTabId };
  }

  return null;
}

function TabIcon({ tab }: { tab: WorkspaceTab }) {
  if (tab.kind === 'search') {
    return <Search className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />;
  }
  if (tab.kind === 'lists') {
    return <Bookmark className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />;
  }
  if (tab.kind === 'import') {
    return <Upload className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />;
  }
  return <SourceIcon source={tab.source} className="h-3.5 w-3.5 shrink-0" />;
}

const MENU_WIDTH = 224;
const MENU_MAX_HEIGHT = 220;

export interface WorkspaceTabScrollTargetInput {
  scrollLeft: number;
  clientWidth: number;
  scrollWidth: number;
  tabLeft: number;
  tabWidth: number;
  edgePadding?: number;
}

/**
 * Returns the scrollLeft that centers the tab in the strip, or null when it is
 * already centered (or there is nothing to scroll). Centering every active tab
 * keeps repeated tab switches reading as one continuous camera pan instead of
 * a sequence of abrupt edge jumps.
 */
export function resolveWorkspaceTabScrollTarget({
  scrollLeft,
  clientWidth,
  scrollWidth,
  tabLeft,
  tabWidth,
}: WorkspaceTabScrollTargetInput): number | null {
  const maxScroll = Math.max(0, scrollWidth - clientWidth);
  if (maxScroll <= 0 || clientWidth <= 0) return null;

  const centered = tabLeft - (clientWidth - tabWidth) / 2;
  const target = Math.min(maxScroll, Math.max(0, centered));
  return Math.abs(target - scrollLeft) < 1 ? null : target;
}

/**
 * Longer jumps take proportionally longer, but stay quick: short hops finish
 * around 200ms, full-width jumps top out around 420ms.
 */
export function resolveWorkspaceTabScrollDuration(distance: number): number {
  const absDistance = Math.abs(distance);
  if (absDistance < 1) return 0;
  return Math.min(420, Math.max(200, 170 + absDistance * 0.3));
}

function easeInOutCubic(progress: number): number {
  return progress < 0.5
    ? 4 * progress * progress * progress
    : 1 - Math.pow(-2 * progress + 2, 3) / 2;
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

type TabMenuState =
  | { source: 'toolbar'; x: number; y: number }
  | { source: 'tab'; tabId: string; x: number; y: number };

function TabMenuItem({
  icon,
  label,
  disabled,
  testId,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  disabled?: boolean;
  testId?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      disabled={disabled}
      data-testid={testId}
      onClick={onClick}
      className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors ${
        disabled
          ? 'cursor-not-allowed text-muted-foreground/50'
          : 'cursor-pointer text-popover-foreground hover:bg-accent hover:text-accent-foreground'
      }`}
    >
      {icon}
      <span>{label}</span>
    </button>
  );
}

function TabActionMenu({
  x,
  y,
  anchorTab,
  tabs,
  testId,
  ariaLabel,
  showDuplicate,
  onCloseMenu,
  onCloseToRight,
  onCloseToLeft,
  onCloseOthers,
  onDuplicate,
}: {
  x: number;
  y: number;
  anchorTab: WorkspaceTab;
  tabs: WorkspaceTab[];
  testId: string;
  ariaLabel: string;
  showDuplicate: boolean;
  onCloseMenu: () => void;
  onCloseToRight: (tabId: string) => void;
  onCloseToLeft: (tabId: string) => void;
  onCloseOthers: (tabId: string) => void;
  onDuplicate?: (tabId: string) => void;
}) {
  const menuRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onCloseMenu);
  onCloseRef.current = onCloseMenu;

  useEffect(() => {
    const onDown = (event: MouseEvent) => {
      const target = event.target as Element | null;
      if (target && typeof target.closest === 'function') {
        if (target.closest('[data-workspace-tab-menu-button]')) return;
      }
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        onCloseRef.current();
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onCloseRef.current();
      }
    };
    const onViewportChange = (event: Event) => {
      const target = event.target;
      if (menuRef.current && target instanceof Node && menuRef.current.contains(target)) {
        return;
      }
      onCloseRef.current();
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', onViewportChange);
    window.addEventListener('scroll', onViewportChange, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('resize', onViewportChange);
      window.removeEventListener('scroll', onViewportChange, true);
    };
  }, []);

  const anchorTabId = workspaceTabId(anchorTab);
  const index = tabs.findIndex((tab) => workspaceTabId(tab) === anchorTabId);
  const hasRight = index !== -1 && index < tabs.length - 1;
  const hasLeft = index > 0;
  const hasOthers = tabs.length > 1;

  const clampX = (value: number) => {
    if (typeof window === 'undefined') return value;
    return Math.max(8, Math.min(value, window.innerWidth - MENU_WIDTH - 8));
  };
  const clampY = (value: number) => {
    if (typeof window === 'undefined') return value;
    return Math.max(8, Math.min(value, window.innerHeight - MENU_MAX_HEIGHT - 8));
  };

  const run = (action: () => void) => {
    action();
    onCloseMenu();
  };

  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      aria-label={ariaLabel}
      data-testid={testId}
      style={{ left: clampX(x), top: clampY(y), width: MENU_WIDTH }}
      className="fixed z-[70] max-h-[min(60vh,360px)] overflow-y-auto overscroll-contain rounded-xl border border-border bg-popover p-1 text-xs text-popover-foreground shadow-xl"
    >
      <TooltipHint content={anchorTab.title}>
      <div
        className="truncate border-b border-border px-2.5 pb-1.5 pt-1 text-[10px] text-muted-foreground"
      >
        {anchorTab.title}
      </div>
      </TooltipHint>
      <div className="pt-1">
        <TabMenuItem
          icon={<ArrowRightToLine className="h-3.5 w-3.5 text-muted-foreground" />}
          label="Close tabs to the right"
          disabled={!hasRight}
          testId={`${testId}-close-right`}
          onClick={() => run(() => onCloseToRight(anchorTabId))}
        />
        <TabMenuItem
          icon={<ArrowLeftToLine className="h-3.5 w-3.5 text-muted-foreground" />}
          label="Close tabs to the left"
          disabled={!hasLeft}
          testId={`${testId}-close-left`}
          onClick={() => run(() => onCloseToLeft(anchorTabId))}
        />
        <TabMenuItem
          icon={<ListX className="h-3.5 w-3.5 text-muted-foreground" />}
          label="Close other tabs"
          disabled={!hasOthers}
          testId={`${testId}-close-others`}
          onClick={() => run(() => onCloseOthers(anchorTabId))}
        />
        {showDuplicate && onDuplicate && anchorTab.kind === 'search' && (
          <>
            <div className="my-1 border-t border-border" />
            <TabMenuItem
              icon={<Copy className="h-3.5 w-3.5 text-muted-foreground" />}
              label="Duplicate search tab"
              testId="workspace-tab-duplicate"
              onClick={() => run(() => onDuplicate(anchorTabId))}
            />
          </>
        )}
      </div>
    </div>,
    document.body
  );
}

export function WorkspaceTabBar({
  tabs,
  activeChatId,
  activeTabId,
  onActivate,
  onClose,
  onCloseToRight,
  onCloseToLeft,
  onCloseOthers,
  onDuplicateTab,
}: {
  tabs: WorkspaceTab[];
  activeChatId: string | null;
  activeTabId?: string | null;
  onActivate: (tabId: string) => void;
  onClose: (tabId: string) => void;
  onCloseToRight?: (tabId: string) => void;
  onCloseToLeft?: (tabId: string) => void;
  onCloseOthers?: (tabId: string) => void;
  onDuplicateTab?: (tabId: string) => void;
}) {
  const [menu, setMenu] = useState<TabMenuState | null>(null);
  const tabListRef = useRef<HTMLDivElement>(null);
  const tabItemRefs = useRef(new Map<string, HTMLDivElement>());
  const scrollAnimationRef = useRef<number | null>(null);
  const hasCenteredInitialTabRef = useRef(false);
  const currentActiveTabId = activeTabId ?? activeChatId;

  const cancelScrollAnimation = () => {
    if (scrollAnimationRef.current !== null) {
      window.cancelAnimationFrame(scrollAnimationRef.current);
      scrollAnimationRef.current = null;
    }
  };

  useEffect(() => cancelScrollAnimation, []);

  useEffect(() => {
    const container = tabListRef.current;
    if (!container || !currentActiveTabId) return;
    const tabEl = tabItemRefs.current.get(currentActiveTabId);
    if (!tabEl) return;

    cancelScrollAnimation();
    const containerRect = container.getBoundingClientRect();
    const tabRect = tabEl.getBoundingClientRect();
    const tabLeft = tabRect.left - containerRect.left + container.scrollLeft;
    const target = resolveWorkspaceTabScrollTarget({
      scrollLeft: container.scrollLeft,
      clientWidth: container.clientWidth,
      scrollWidth: container.scrollWidth,
      tabLeft,
      tabWidth: tabRect.width,
    });
    if (target === null) return;

    const start = container.scrollLeft;
    const isInitialPosition = !hasCenteredInitialTabRef.current;
    hasCenteredInitialTabRef.current = true;
    if (isInitialPosition || prefersReducedMotion()) {
      container.scrollLeft = target;
      return;
    }

    const distance = target - start;
    const duration = resolveWorkspaceTabScrollDuration(distance);
    const startedAt = performance.now();
    const step = (now: number) => {
      const progress = duration === 0 ? 1 : Math.min(1, (now - startedAt) / duration);
      const eased = easeInOutCubic(progress);
      container.scrollLeft = start + distance * eased;
      if (progress < 1) {
        scrollAnimationRef.current = window.requestAnimationFrame(step);
      } else {
        scrollAnimationRef.current = null;
        container.scrollLeft = target;
      }
    };
    scrollAnimationRef.current = window.requestAnimationFrame(step);
    return cancelScrollAnimation;
  }, [currentActiveTabId, tabs.length]);

  if (tabs.length === 0) return null;
  const closeToRight = onCloseToRight ?? (() => {});
  const closeToLeft = onCloseToLeft ?? (() => {});
  const closeOthers = onCloseOthers ?? (() => {});
  const hasTabActions = Boolean(onCloseToRight || onCloseToLeft || onCloseOthers);
  const activeTab =
    tabs.find((tab) => workspaceTabId(tab) === currentActiveTabId) ?? tabs[0];
  const contextTab =
    menu?.source === 'tab'
      ? tabs.find((tab) => workspaceTabId(tab) === menu.tabId) ?? null
      : null;
  const menuTab = menu ? (menu.source === 'toolbar' ? activeTab : contextTab) : null;

  return (
    <div
      data-testid="workspace-tabs"
      className="flex h-12 shrink-0 items-stretch border-b border-border bg-muted/40 pr-1.5"
    >
      <div
        ref={tabListRef}
        role="tablist"
        aria-label="Workspace tabs"
        onWheel={cancelScrollAnimation}
        onTouchStart={cancelScrollAnimation}
        className="flex min-w-0 flex-1 items-stretch overflow-x-auto overflow-y-hidden [scrollbar-width:thin] [&::-webkit-scrollbar]:h-1 [&::-webkit-scrollbar]:w-0 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-border [&::-webkit-scrollbar-track]:bg-transparent"
      >
        {tabs.map((tab) => {
          const tabId = workspaceTabId(tab);
          const active = tabId === currentActiveTabId;
          const kind = tab.kind ?? 'chat';
          return (
            <div
              key={tabId}
              data-kind={kind}
              data-workspace-tab-id={tabId}
              ref={(el) => {
                if (el) tabItemRefs.current.set(tabId, el);
                else tabItemRefs.current.delete(tabId);
              }}
              onContextMenu={(event) => {
                event.preventDefault();
                setMenu({
                  source: 'tab',
                  tabId,
                  x: event.clientX,
                  y: event.clientY,
                });
              }}
              className={`group/tab relative flex min-w-0 max-w-[240px] shrink-0 items-center gap-1 border-r border-border/60 px-2.5 transition-colors ${
                active
                  ? 'bg-card text-foreground'
                  : 'bg-transparent text-muted-foreground hover:bg-accent/50 hover:text-foreground'
              }`}
            >
              {active && (
                <span
                  aria-hidden="true"
                  className="absolute inset-x-0 bottom-0 h-0.5 bg-primary"
                />
              )}
              <TooltipHint content={tab.title}>
              <button
                type="button"
                role="tab"
                aria-selected={active}
                tabIndex={active ? 0 : -1}
                onClick={() => onActivate(tabId)}
                onAuxClick={(event) => {
                  if (event.button === 1) {
                    event.preventDefault();
                    onClose(tabId);
                  }
                }}
                data-testid="workspace-tab"
                className="flex min-w-0 flex-1 items-center gap-1.5 py-1.5 text-left text-xs font-medium cursor-pointer"
              >
                <TabIcon tab={tab} />
                <span className="truncate">{tab.title}</span>
              </button>
              </TooltipHint>
              <TooltipHint content="Close tab">
              <button
                type="button"
                aria-label={`Close ${tab.title}`}
                data-testid="workspace-tab-close"
                onClick={(event) => {
                  event.stopPropagation();
                  onClose(tabId);
                }}
                className={`flex h-4 w-4 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer ${
                  active
                    ? 'opacity-70 hover:opacity-100'
                    : 'opacity-0 group-hover/tab:opacity-100 focus-visible:opacity-100'
                }`}
              >
                <X className="h-3 w-3" />
              </button>
              </TooltipHint>
            </div>
          );
        })}
      </div>

      {hasTabActions && (
        <div className="flex shrink-0 items-center self-center">
          <TooltipHint content="Tab actions">
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            data-workspace-tab-menu-button="true"
            onClick={(event) => {
              if (menu?.source === 'toolbar') {
                setMenu(null);
                return;
              }
              const rect = event.currentTarget.getBoundingClientRect();
              setMenu({
                source: 'toolbar',
                x: rect.right - MENU_WIDTH,
                y: rect.bottom + 4,
              });
            }}
            aria-label="Tab actions"
            aria-haspopup="menu"
            aria-expanded={menu?.source === 'toolbar'}
            data-testid="workspace-tab-menu-button"
            className="text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <Ellipsis className="h-3.5 w-3.5" />
          </Button>
          </TooltipHint>
        </div>
      )}

      {menu && menuTab && (
        <TabActionMenu
          key={menu.source === 'tab' ? `tab-${menu.tabId}` : 'toolbar'}
          x={menu.x}
          y={menu.y}
          anchorTab={menuTab}
          tabs={tabs}
          testId={menu.source === 'tab' ? 'workspace-tab-context-menu' : 'workspace-tab-menu'}
          ariaLabel={
            menu.source === 'tab'
              ? `Tab actions for ${menuTab.title}`
              : 'Active tab actions'
          }
          showDuplicate={menu.source === 'tab'}
          onCloseMenu={() => setMenu(null)}
          onCloseToRight={closeToRight}
          onCloseToLeft={closeToLeft}
          onCloseOthers={closeOthers}
          onDuplicate={onDuplicateTab}
        />
      )}
    </div>
  );
}
