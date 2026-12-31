import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from 'react';
import {
  ArrowUpDown,
  Check,
  ChevronRight,
  FolderTree,
  Grid3X3,
  GripVertical,
  List,
  MoreHorizontal,
  Plus,
  Table2,
  X,
} from 'lucide-react';
import type { SortKey, SortRule } from '../../types/vault';
import { Button } from '../ui/button';
import { Checkbox } from '../ui/checkbox';
import { Popover, PopoverContent, PopoverTrigger } from '../ui/popover';
import { Tooltip, TooltipContent, TooltipHint, TooltipProvider, TooltipTrigger } from '../ui/tooltip';
import Folder from '../ui/folder/Folder';
import { FolderIcon, useAccentColor, useFolderPrefs } from '../layout/folder-icons';

export type BrowserViewMode = 'grid' | 'list' | 'table' | 'tree';

export const VIEW_MODES: { id: BrowserViewMode; label: string; icon: typeof Grid3X3 }[] = [
  { id: 'grid', label: 'Grid', icon: Grid3X3 },
  { id: 'list', label: 'List', icon: List },
  { id: 'table', label: 'Table', icon: Table2 },
  { id: 'tree', label: 'Tree', icon: FolderTree },
];

export const SORT_KEY_OPTIONS: { key: SortKey; label: string }[] = [
  { key: 'updated_at', label: 'Last modified' },
  { key: 'created_at', label: 'Date created' },
  { key: 'title', label: 'Title' },
  { key: 'size', label: 'Size' },
  { key: 'messages', label: 'Messages' },
  { key: 'project', label: 'Project' },
  { key: 'source', label: 'Source' },
];

export const SORT_KEY_LABEL: Record<SortKey, string> = {
  updated_at: 'Last modified',
  created_at: 'Date created',
  title: 'Title',
  size: 'Size',
  messages: 'Messages',
  project: 'Project',
  source: 'Source',
};

export const DEFAULT_SORT_RULES: SortRule[] = [
  { key: 'created_at', direction: 'desc' },
];

export function readStoredJson<T>(key: string, fallback: T, validate?: (value: unknown) => value is T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed: unknown = JSON.parse(raw);
    return validate && !validate(parsed) ? fallback : (parsed as T);
  } catch {
    return fallback;
  }
}

export function writeStoredJson(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* localStorage unavailable */
  }
}

export function usePersistentState<T>(
  key: string,
  fallback: T,
  validate?: (value: unknown) => value is T,
): [T, (next: T) => void] {
  const [value, setValue] = useState<T>(() => readStoredJson(key, fallback, validate));
  const update = (next: T) => {
    setValue(next);
    writeStoredJson(key, next);
  };
  return [value, update];
}

export interface BrowserCrumb {
  label: string;
  icon?: ReactNode;
  onClick?: () => void;
  title?: string;
}

export function BrowserBreadcrumbs({ crumbs }: { crumbs: BrowserCrumb[] }) {
  return (
    <nav
      aria-label="Folder path"
      className="flex min-w-0 flex-nowrap items-center gap-0.5 overflow-x-auto text-xs text-[var(--cv-ink-muted)] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
    >
      {crumbs.map((crumb, index) => {
        const last = index === crumbs.length - 1;
        return (
          <span key={`${crumb.label}-${index}`} className="inline-flex shrink-0 items-center gap-0.5">
            {index > 0 && (
              <ChevronRight aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-[var(--cv-ink-subtle)]/70" />
            )}
            {crumb.onClick && !last ? (
              <TooltipHint content={crumb.title ?? crumb.label}>
              <button
                type="button"
                onClick={crumb.onClick}
                className="inline-flex min-w-0 max-w-[220px] items-center gap-1 rounded px-1 py-0.5 text-left text-[var(--cv-ink-muted)] transition-colors hover:bg-[var(--cv-surface-tonal)] hover:text-[var(--cv-ink)] cursor-pointer"
              >
                {crumb.icon}
                <span className="truncate">{crumb.label}</span>
              </button>
              </TooltipHint>
            ) : (
              <TooltipHint content={crumb.title ?? crumb.label}>
              <span
                className="inline-flex min-w-0 max-w-[260px] items-center gap-1 px-1 py-0.5 font-medium text-[var(--cv-ink)]"
              >
                {crumb.icon}
                <span className="truncate">{crumb.label}</span>
              </span>
              </TooltipHint>
            )}
          </span>
        );
      })}
    </nav>
  );
}

export function SortMenu({
  rules,
  onChange,
}: {
  rules: SortRule[];
  onChange: (next: SortRule[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const [draggingIndex, setDraggingIndex] = useState<number | null>(null);
  const draggingIndexRef = useRef<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);
  const activeRules = rules.length > 0 ? rules : DEFAULT_SORT_RULES;
  const usedKeys = new Set(activeRules.map((rule) => rule.key));
  const availableKeys = SORT_KEY_OPTIONS.filter((option) => !usedKeys.has(option.key));

  const addRule = (key: SortKey) => {
    onChange([...activeRules, { key, direction: key === 'title' ? 'asc' : 'desc' }]);
  };

  const moveRule = (fromIndex: number, toIndex: number) => {
    if (
      fromIndex === toIndex ||
      fromIndex < 0 ||
      toIndex < 0 ||
      fromIndex >= activeRules.length ||
      toIndex >= activeRules.length
    ) {
      return;
    }
    const next = [...activeRules];
    const [moved] = next.splice(fromIndex, 1);
    next.splice(toIndex, 0, moved);
    onChange(next);
  };

  const toggleDirection = (index: number) => {
    onChange(
      activeRules.map((item, itemIndex) =>
        itemIndex === index
          ? {
              ...item,
              direction: item.direction === 'asc' ? ('desc' as const) : ('asc' as const),
            }
          : item,
      ),
    );
  };

  const beginDrag = (index: number, event: React.DragEvent<HTMLDivElement>) => {
    draggingIndexRef.current = index;
    setDraggingIndex(index);
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', String(index));
  };

  const endDrag = () => {
    draggingIndexRef.current = null;
    setDraggingIndex(null);
    setDragOverIndex(null);
  };

  const dropAt = (index: number, event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    const raw = Number(event.dataTransfer.getData('text/plain'));
    const fromIndex =
      draggingIndexRef.current ?? (Number.isFinite(raw) ? raw : null);
    if (fromIndex !== null) moveRule(fromIndex, index);
    endDrag();
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <TooltipHint content="Sort order">
      <PopoverTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            data-testid="sort-menu-btn"
            aria-label="Sort order"
            className={`rounded-lg border text-[var(--cv-ink-muted)] hover:bg-[var(--cv-surface-tonal)] hover:text-[var(--cv-ink)] cursor-pointer ${
              open
                ? 'border-[var(--cv-accent)] bg-[var(--cv-accent-container)] text-[var(--cv-accent-ink)]'
                : 'border-[var(--cv-border)] bg-[var(--cv-surface)]'
            }`}
          />
        }
      >
        <ArrowUpDown className="h-3.5 w-3.5" />
      </PopoverTrigger>
      </TooltipHint>
      <PopoverContent
        align="end"
        sideOffset={6}
        data-testid="sort-menu"
        className="w-[300px] gap-0 overflow-hidden rounded-xl border border-[var(--cv-border)] bg-[var(--cv-surface)] p-0 shadow-xl"
      >
        <div className="flex items-center justify-between border-b border-[var(--cv-border)] px-3 py-2.5">
          <div>
            <div className="text-xs font-semibold text-[var(--cv-ink)]">Order by</div>
            <div className="text-[10px] text-[var(--cv-ink-subtle)]">
              Add multiple keys to break ties
            </div>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={() => onChange(DEFAULT_SORT_RULES)}
            className="h-auto rounded px-1.5 py-0.5 text-[10px] font-normal text-[var(--cv-ink-subtle)] hover:bg-[var(--cv-surface-tonal)] hover:text-[var(--cv-ink)]"
          >
            Reset
          </Button>
        </div>

        <div className="space-y-1 p-2">
          {activeRules.map((rule, index) => (
            <div
              key={rule.key}
              data-testid={`sort-rule-${rule.key}`}
              draggable
              onDragStart={(event) => beginDrag(index, event)}
              onDragEnd={endDrag}
              onDragOver={(event) => {
                if (draggingIndexRef.current === null) return;
                event.preventDefault();
                event.dataTransfer.dropEffect = 'move';
                if (dragOverIndex !== index) setDragOverIndex(index);
              }}
              onDragLeave={(event) => {
                if (
                  event.relatedTarget instanceof Node &&
                  event.currentTarget.contains(event.relatedTarget)
                ) {
                  return;
                }
                if (dragOverIndex === index) setDragOverIndex(null);
              }}
              onDrop={(event) => dropAt(index, event)}
              className={`flex items-center gap-1 rounded-lg border bg-[var(--cv-surface-tonal)]/45 px-1.5 py-1.5 transition-colors ${
                dragOverIndex === index
                  ? 'border-[var(--cv-accent)] bg-[var(--cv-accent-container)]/40'
                  : 'border-[var(--cv-border)]'
              } ${draggingIndex === index ? 'opacity-55' : ''} cursor-grab active:cursor-grabbing`}
            >
              <TooltipHint content="Drag to reorder">
              <span
                role="button"
                tabIndex={-1}
                aria-label={`Drag ${SORT_KEY_LABEL[rule.key]} to reorder`}
                className="flex h-6 w-4 shrink-0 items-center justify-center rounded text-[var(--cv-ink-subtle)] hover:text-[var(--cv-ink-muted)]"
              >
                <GripVertical className="h-3 w-3" />
              </span>
              </TooltipHint>
              <span className="w-4 shrink-0 font-mono text-[10px] tabular-nums text-[var(--cv-ink-subtle)]">
                {index + 1}
              </span>
              <span className="min-w-0 flex-1 truncate text-xs font-medium text-[var(--cv-ink)]">
                {SORT_KEY_LABEL[rule.key]}
              </span>
              <TooltipHint content={rule.direction === 'asc' ? 'Ascending' : 'Descending'}>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label={`Toggle ${SORT_KEY_LABEL[rule.key]} direction (currently ${rule.direction === 'asc' ? 'ascending' : 'descending'})`}
                onClick={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  toggleDirection(index);
                }}
                className="h-6 w-6 rounded p-0 text-[var(--cv-ink-muted)] hover:bg-[var(--cv-surface)] hover:text-[var(--cv-ink)]"
              >
                <span className="text-[10px] font-medium uppercase">
                  {rule.direction === 'asc' ? 'Asc' : 'Desc'}
                </span>
              </Button>
              </TooltipHint>
              <TooltipHint content="Remove sort key">
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label={`Remove ${SORT_KEY_LABEL[rule.key]} from sort`}
                disabled={activeRules.length <= 1}
                onClick={() =>
                  onChange(activeRules.filter((_, itemIndex) => itemIndex !== index))
                }
                className="h-6 w-6 rounded p-0 text-[var(--cv-ink-subtle)] hover:bg-[var(--cv-danger-bg)] hover:text-[var(--cv-danger)] disabled:opacity-30"
              >
                <X className="h-3 w-3" />
              </Button>
              </TooltipHint>
            </div>
          ))}
        </div>

        {availableKeys.length > 0 && (
          <div className="border-t border-[var(--cv-border)] p-2">
            <div className="px-1 pb-1.5 text-[10px] font-semibold uppercase tracking-wide text-[var(--cv-ink-subtle)]">
              Add key
            </div>
            <div className="grid grid-cols-2 gap-1">
              {availableKeys.map((option) => (
                <button
                  key={option.key}
                  type="button"
                  onClick={() => addRule(option.key)}
                  className="flex items-center gap-1.5 rounded-md px-2 py-1.5 text-left text-xs text-[var(--cv-ink-muted)] transition-colors hover:bg-[var(--cv-surface-tonal)] hover:text-[var(--cv-ink)] cursor-pointer"
                >
                  <Plus className="h-3 w-3 shrink-0 text-[var(--cv-ink-subtle)]" />
                  <span className="truncate">{option.label}</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}

export function ViewOptionsMenu({
  viewMode,
  onChangeViewMode,
  foldersFirst,
  onChangeFoldersFirst,
  groupByFolder,
  onChangeGroupByFolder,
  groupByFolderDisabled,
  showSubagents,
  onChangeShowSubagents,
  thisFolderOnly,
  onChangeThisFolderOnly,
  extraOptions,
}: {
  viewMode: BrowserViewMode;
  onChangeViewMode: (mode: BrowserViewMode) => void;
  foldersFirst: boolean;
  onChangeFoldersFirst: (next: boolean) => void;
  groupByFolder?: boolean;
  onChangeGroupByFolder?: (next: boolean) => void;
  groupByFolderDisabled?: boolean;
  showSubagents?: boolean;
  onChangeShowSubagents?: (next: boolean) => void;
  thisFolderOnly: boolean;
  onChangeThisFolderOnly: (next: boolean) => void;
  extraOptions?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const MenuToggle = ({
    checked,
    onChange,
    label,
    testId,
    disabled,
    title,
  }: {
    checked: boolean;
    onChange: (next: boolean) => void;
    label: string;
    testId?: string;
    disabled?: boolean;
    title?: string;
  }) => (
    <TooltipHint content={title}>
    <button
      type="button"
      role="menuitemcheckbox"
      aria-checked={checked}
      aria-disabled={disabled}
      disabled={disabled}
      data-testid={testId}
      onClick={() => onChange(!checked)}
      className="flex w-full items-center justify-between gap-3 rounded-lg px-2.5 py-2 text-left text-xs text-[var(--cv-ink)] transition-colors hover:bg-[var(--cv-surface-tonal)] cursor-pointer disabled:cursor-not-allowed disabled:opacity-45 disabled:hover:bg-transparent"
    >
      <span>{label}</span>
      {checked && <Check className="h-3.5 w-3.5 shrink-0 text-[var(--cv-accent)]" />}
    </button>
    </TooltipHint>
  );

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <TooltipHint content="View options">
      <PopoverTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="View options"
            data-testid="view-options-btn"
            className={`rounded-lg border text-[var(--cv-ink-muted)] hover:bg-[var(--cv-surface-tonal)] hover:text-[var(--cv-ink)] cursor-pointer ${
              open
                ? 'border-[var(--cv-accent)] bg-[var(--cv-accent-container)] text-[var(--cv-accent-ink)]'
                : 'border-[var(--cv-border)] bg-[var(--cv-surface)]'
            }`}
          />
        }
      >
        <MoreHorizontal className="h-4 w-4" />
      </PopoverTrigger>
      </TooltipHint>
      <PopoverContent
        align="end"
        sideOffset={6}
        className="w-60 gap-0 rounded-xl border border-[var(--cv-border)] bg-[var(--cv-surface)] p-1.5 shadow-xl"
      >
        <div className="px-2 pb-1 pt-1 text-[10px] font-semibold uppercase tracking-wide text-[var(--cv-ink-subtle)]">
          View
        </div>
        {VIEW_MODES.map((mode) => {
          const Icon = mode.icon;
          const active = viewMode === mode.id;
          return (
            <button
              key={mode.id}
              type="button"
              role="menuitemradio"
              aria-checked={active}
              onClick={() => onChangeViewMode(mode.id)}
              className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-[var(--cv-ink)] transition-colors hover:bg-[var(--cv-surface-tonal)] cursor-pointer"
            >
              <span className="inline-flex items-center gap-2">
                <Icon className="h-3.5 w-3.5 text-[var(--cv-ink-muted)]" />
                <span>{mode.label}</span>
              </span>
              {active && <Check className="h-3.5 w-3.5 shrink-0 text-[var(--cv-accent)]" />}
            </button>
          );
        })}
        <div className="my-1.5 border-t border-[var(--cv-border)]" />
        <MenuToggle
          checked={foldersFirst}
          onChange={onChangeFoldersFirst}
          label="Folders first"
          testId="toggle-folders-first"
        />
        {viewMode === 'table' && onChangeGroupByFolder && (
          <MenuToggle
            checked={Boolean(groupByFolder)}
            onChange={onChangeGroupByFolder}
            label="Group by folder"
            testId="toggle-group-by-folder"
            disabled={groupByFolderDisabled}
            title={
              groupByFolderDisabled
                ? 'Grouping is disabled while filters or search are active'
                : 'Show chats grouped inside provider and project folders'
            }
          />
        )}
        {onChangeShowSubagents && (
          <MenuToggle
            checked={Boolean(showSubagents)}
            onChange={onChangeShowSubagents}
            label="Show subagents"
            testId="toggle-show-subagents"
          />
        )}
        <MenuToggle
          checked={thisFolderOnly}
          onChange={onChangeThisFolderOnly}
          label="This folder only"
          testId="toggle-this-folder-only"
        />
        {extraOptions}
      </PopoverContent>
    </Popover>
  );
}

export function BrowserViewSwitcher({
  viewMode,
  onChange,
}: {
  viewMode: BrowserViewMode;
  onChange: (mode: BrowserViewMode) => void;
}) {
  return (
    <TooltipProvider delay={200}>
      <div
        role="group"
        aria-label="View mode"
        className="inline-flex h-8 items-center rounded-lg border border-[var(--cv-border)] bg-[var(--cv-surface)] p-0.5"
      >
        {VIEW_MODES.map((mode) => {
          const Icon = mode.icon;
          const active = viewMode === mode.id;
          return (
            <Tooltip key={mode.id}>
              <TooltipTrigger
                render={
                  <button
                    type="button"
                    aria-label={`${mode.label} view`}
                    aria-pressed={active}
                    onClick={() => onChange(mode.id)}
                    className={`flex h-7 w-7 items-center justify-center rounded-md transition-colors cursor-pointer ${
                      active
                        ? 'bg-[var(--cv-surface-tonal)] text-[var(--cv-ink)]'
                        : 'text-[var(--cv-ink-subtle)] hover:bg-[var(--cv-surface-tonal)]/60 hover:text-[var(--cv-ink)]'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                  </button>
                }
              />
              <TooltipContent side="bottom" sideOffset={6}>
                {mode.id === 'tree' ? `${mode.label} view (nested folders)` : `${mode.label} view`}
              </TooltipContent>
            </Tooltip>
          );
        })}
      </div>
    </TooltipProvider>
  );
}

export function BrowserStatusBar({
  left,
  middle,
  right,
}: {
  left: ReactNode;
  middle?: ReactNode;
  right?: ReactNode;
}) {
  return (
    <div className="flex min-h-8 shrink-0 items-center justify-between gap-3 rounded-b-xl border-t border-[var(--cv-border)] bg-[var(--cv-surface-tonal)]/45 px-4 py-1.5 text-[11px] text-[var(--cv-ink-muted)]">
      <div className="min-w-0 truncate">{left}</div>
      {middle && <div className="hidden min-w-0 truncate md:block">{middle}</div>}
      <div className="min-w-0 shrink-0 truncate text-right">{right}</div>
    </div>
  );
}

export interface BrowserMenuItem {
  label: string;
  icon?: ReactNode;
  onClick: () => void;
  danger?: boolean;
  disabled?: boolean;
  separatorBefore?: boolean;
}

export interface ContextMenuState {
  x: number;
  y: number;
  items: BrowserMenuItem[];
}

export function BrowserContextMenu({
  menu,
  onClose,
}: {
  menu: ContextMenuState | null;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menu) return;
    const close = () => onClose();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    const onDown = (event: MouseEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) onClose();
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, [menu, onClose]);

  if (!menu) return null;
  const left = Math.min(menu.x, typeof window !== 'undefined' ? window.innerWidth - 220 : menu.x);
  const top = Math.min(menu.y, typeof window !== 'undefined' ? window.innerHeight - 260 : menu.y);

  return (
    <div
      ref={ref}
      role="menu"
      data-testid="browser-context-menu"
      style={{ left: Math.max(8, left), top: Math.max(8, top) }}
      className="fixed z-[70] w-52 rounded-xl border border-[var(--cv-border)] bg-[var(--cv-surface)] p-1 text-xs text-[var(--cv-ink)] shadow-xl"
    >
      {menu.items.map((item, index) => (
        <div key={`${item.label}-${index}`}>
          {item.separatorBefore && <div className="my-1 border-t border-[var(--cv-border)]" />}
          <button
            type="button"
            role="menuitem"
            disabled={item.disabled}
            onClick={() => {
              if (item.disabled) return;
              onClose();
              item.onClick();
            }}
            className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left transition-colors cursor-pointer disabled:opacity-40 ${
              item.danger
                ? 'text-[var(--cv-danger)] hover:bg-[var(--cv-danger-bg)]'
                : 'text-[var(--cv-ink)] hover:bg-[var(--cv-surface-tonal)]'
            }`}
          >
            {item.icon}
            <span className="truncate">{item.label}</span>
          </button>
        </div>
      ))}
    </div>
  );
}

export function FolderCard({
  name,
  itemCount,
  sizeLabel,
  subtitle,
  selected,
  indeterminate,
  selectionActive = true,
  onSelect,
  onOpen,
  onContextMenu,
  icon,
  accentColor,
  prefKey,
  previewItems,
  testId,
  showCheckbox = true,
}: {
  name: string;
  itemCount: number;
  sizeLabel?: string;
  subtitle?: string;
  selected: boolean;
  indeterminate?: boolean;
  selectionActive?: boolean;
  onSelect: (shiftKey?: boolean) => void;
  onOpen: () => void;
  onContextMenu?: (event: ReactMouseEvent) => void;
  icon?: ReactNode;
  accentColor?: string;
  prefKey?: string;
  previewItems?: string[];
  testId?: string;
  showCheckbox?: boolean;
}) {
  const shiftKeyRef = useRef(false);
  const checkboxVisible = selectionActive || selected || Boolean(indeterminate);
  const folderPrefs = useFolderPrefs();
  const accent = useAccentColor();
  const pref = prefKey ? folderPrefs[prefKey] : undefined;
  const folderColor = pref?.color || accentColor || accent;
  const logo = pref?.icon ? (
    <FolderIcon name={pref.icon} className="h-6 w-6" />
  ) : (
    icon ?? <FolderIcon name="folder-open" className="h-6 w-6" />
  );
  const previewCount = Math.max(1, Math.min(6, previewItems?.length ?? 3));
  const items = useMemo(
    () =>
      Array.from({ length: previewCount }, (_, index) => (
        <div key={index} className="folder-doc" aria-hidden="true">
          <span className="folder-doc-heading" />
          <span className="folder-doc-line" style={{ width: '92%' }} />
          <span className="folder-doc-line" style={{ width: '84%' }} />
          <span className="folder-doc-line" style={{ width: '88%' }} />
          <span className="folder-doc-block" />
          <span className="folder-doc-line" style={{ width: '80%' }} />
          <span className="folder-doc-line" style={{ width: '62%' }} />
        </div>
      )),
    [previewCount],
  );
  return (
    <div
      role="listitem"
      data-testid={testId}
      onContextMenu={
        onContextMenu
          ? (event) => {
              event.preventDefault();
              onContextMenu(event);
            }
          : undefined
      }
      className={`group relative flex h-[206px] flex-col rounded-xl border bg-[var(--cv-surface)] transition-colors ${
        selected
          ? 'border-[var(--cv-accent)]/55 bg-[var(--cv-accent-container)]/30'
          : 'border-[var(--cv-border)] hover:border-[var(--cv-border-strong)] hover:bg-[var(--cv-surface-tonal)]/35'
      }`}
    >
      {showCheckbox && (
        <TooltipHint content={selected ? 'Deselect folder' : 'Select all in folder'}>
        <div
          className={`absolute right-2 top-2 z-20 flex h-5 w-5 cursor-pointer items-center justify-center transition-opacity ${
            checkboxVisible
              ? 'opacity-100'
              : 'pointer-events-none opacity-0 group-hover:pointer-events-auto group-hover:opacity-100 focus-within:pointer-events-auto focus-within:opacity-100'
          }`}
          onClickCapture={(event) => {
            shiftKeyRef.current = event.shiftKey;
          }}
          onKeyDownCapture={(event) => {
            shiftKeyRef.current = event.shiftKey;
          }}
          onClick={(event) => event.stopPropagation()}
        >
          <Checkbox
            checked={selected}
            indeterminate={Boolean(indeterminate)}
            onCheckedChange={() => onSelect(shiftKeyRef.current)}
            aria-label={`Select folder ${name}`}
            className="h-[18px] w-[18px] rounded-md border border-[var(--cv-border-strong)] bg-[var(--cv-surface)] shadow-sm data-checked:border-[var(--cv-accent)] data-checked:bg-[var(--cv-accent)] data-indeterminate:border-[var(--cv-accent)] data-indeterminate:bg-[var(--cv-accent)] [&_svg]:h-3 [&_svg]:w-3"
          />
        </div>
        </TooltipHint>
      )}
      <div
        className="flex min-h-0 flex-1 cursor-pointer items-center justify-center px-2 pt-5"
        onClick={(event) => {
          if ((event.target as HTMLElement).closest('[role="button"]')) return;
          onOpen();
        }}
      >
        <Folder
          items={items}
          color={folderColor}
          logo={logo}
          ariaLabel={`Open folder ${name}`}
          mode="flap"
          variant="solid"
          layout="spread"
          size={0.64}
          openOn="hover"
          draggable={false}
          zoomOnClick={false}
          peek
          intro
          tilt={0.35}
          bounce={0.35}
          speed={1}
          closeOnOutsideClick={false}
          onActivate={onOpen}
        />
      </div>
      <button
        type="button"
        onClick={onOpen}
        className="flex min-w-0 flex-col px-3.5 pb-3 pt-1 text-left cursor-pointer"
      >
        <TooltipHint content={name}>
        <div className="truncate text-[13px] font-semibold text-[var(--cv-ink)]">
          {name}
        </div>
        </TooltipHint>
        <div className="mt-0.5 flex items-center gap-1.5 truncate text-[11px] tabular-nums text-[var(--cv-ink-subtle)]">
          <span>
            {itemCount} {itemCount === 1 ? 'item' : 'items'}
          </span>
          {sizeLabel && (
            <>
              <span aria-hidden="true">·</span>
              <span className="font-mono">{sizeLabel}</span>
            </>
          )}
        </div>
        {subtitle && (
          <TooltipHint content={subtitle}>
          <div className="mt-0.5 truncate text-[10px] text-[var(--cv-ink-subtle)]">
            {subtitle}
          </div>
          </TooltipHint>
        )}
      </button>
    </div>
  );
}

export function BrowserHeader({
  crumbs,
  viewMode,
  onChangeViewMode,
  sortRules,
  onChangeSortRules,
  foldersFirst,
  onChangeFoldersFirst,
  groupByFolder,
  onChangeGroupByFolder,
  groupByFolderDisabled,
  showSubagents,
  onChangeShowSubagents,
  thisFolderOnly,
  onChangeThisFolderOnly,
  extraActions,
  extraMenuOptions,
}: {
  crumbs: BrowserCrumb[];
  viewMode: BrowserViewMode;
  onChangeViewMode: (mode: BrowserViewMode) => void;
  sortRules: SortRule[];
  onChangeSortRules: (rules: SortRule[]) => void;
  foldersFirst: boolean;
  onChangeFoldersFirst: (next: boolean) => void;
  groupByFolder?: boolean;
  onChangeGroupByFolder?: (next: boolean) => void;
  groupByFolderDisabled?: boolean;
  showSubagents?: boolean;
  onChangeShowSubagents?: (next: boolean) => void;
  thisFolderOnly: boolean;
  onChangeThisFolderOnly: (next: boolean) => void;
  extraActions?: ReactNode;
  extraMenuOptions?: ReactNode;
}) {
  return (
    <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-2 gap-y-2 border-b border-[var(--cv-border)] bg-[var(--cv-surface)]/60 px-3 py-2.5 sm:px-4">
      {extraActions ? (
        <div className="order-2 flex shrink-0 items-center sm:order-1">{extraActions}</div>
      ) : null}
      <div className="order-1 flex min-w-0 basis-full items-center sm:order-2 sm:basis-0 sm:flex-1">
        <BrowserBreadcrumbs crumbs={crumbs} />
      </div>
      <div className="order-3 ml-auto flex shrink-0 items-center gap-1.5">
        <BrowserViewSwitcher viewMode={viewMode} onChange={onChangeViewMode} />
        <SortMenu rules={sortRules} onChange={onChangeSortRules} />
        <ViewOptionsMenu
          viewMode={viewMode}
          onChangeViewMode={onChangeViewMode}
          foldersFirst={foldersFirst}
          onChangeFoldersFirst={onChangeFoldersFirst}
          groupByFolder={groupByFolder}
          onChangeGroupByFolder={onChangeGroupByFolder}
          groupByFolderDisabled={groupByFolderDisabled}
          showSubagents={showSubagents}
          onChangeShowSubagents={onChangeShowSubagents}
          thisFolderOnly={thisFolderOnly}
          onChangeThisFolderOnly={onChangeThisFolderOnly}
          extraOptions={extraMenuOptions}
        />
      </div>
    </div>
  );
}
