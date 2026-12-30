import {
  For,
  Show,
  createEffect,
  createMemo,
  createSignal,
  onCleanup,
  type JSX,
} from "solid-js";
import {
  Virtualizer,
  elementScroll,
  observeElementOffset,
  observeElementRect,
  measureElement,
} from "@tanstack/virtual-core";

export interface VirtualListProps<T> {
  items: T[];
  key: (item: T, index: number) => string | number;
  estimateSize?: (item: T, index: number) => number;
  renderItem: (item: T, index: number) => JSX.Element;
  class?: string;
  innerStyle?: JSX.CSSProperties;
  empty?: JSX.Element;
  onEndReached?: () => void;
  endThreshold?: number;
  overscan?: number;
  scrollRequest?: { index: number; nonce: number } | null;
}

export default function VirtualList<T>(props: VirtualListProps<T>) {
  let scrollParent: HTMLDivElement | undefined;
  const [scrollEl, setScrollEl] = createSignal<HTMLDivElement | null>(null);
  const [tick, setTick] = createSignal(0);

  const items = () => props.items;
  const count = () => items().length;

  const virtualizer = createMemo(() => {
    const list = items();
    return new Virtualizer<HTMLDivElement, HTMLDivElement>({
      count: list.length,
      getScrollElement: () => scrollEl(),
      estimateSize: (index) => props.estimateSize?.(list[index], index) ?? 72,
      getItemKey: (index) => props.key(list[index], index),
      overscan: props.overscan ?? 6,
      scrollToFn: elementScroll,
      observeElementRect,
      observeElementOffset,
      measureElement,
      onChange: (instance) => {
        setTick((value) => value + 1);
        const virtualItems = instance.getVirtualItems();
        const last = virtualItems[virtualItems.length - 1];
        const threshold = props.endThreshold ?? 3;
        if (props.onEndReached && last && last.index >= list.length - threshold) {
          props.onEndReached();
        }
      },
    });
  });

  createEffect(() => {
    const instance = virtualizer();
    const cleanup = instance._didMount();
    onCleanup(cleanup);
  });

  createEffect(() => {
    // Read tick so the view re-renders when the virtualizer recalculates.
    tick();
    virtualizer();
  });

  createEffect(() => {
    const request = props.scrollRequest;
    if (!request) return;
    request.nonce;
    const instance = virtualizer();
    if (request.index >= 0 && request.index < count()) {
      instance.scrollToIndex(request.index, { align: "start" });
    }
  });

  const virtualItems = () => {
    tick();
    virtualizer()._willUpdate();
    return virtualizer().getVirtualItems();
  };

  const totalSize = () => {
    tick();
    return virtualizer().getTotalSize();
  };

  return (
    <div
      ref={(el) => {
        scrollParent = el;
        setScrollEl(el);
      }}
      class={props.class ?? "panel-body"}
    >
      <Show
        when={count() > 0}
        fallback={props.empty ?? <div class="state">No items.</div>}
      >
        <div
          class="virtual-inner"
          style={{
            height: `${totalSize()}px`,
            width: "100%",
            position: "relative",
            ...props.innerStyle,
          }}
        >
          <For each={virtualItems()}>
            {(vi) => {
              const item = () => items()[vi.index];
              const instance = virtualizer();
              return (
                <div
                  data-index={vi.index}
                  ref={(el) => {
                    if (el) instance.measureElement(el);
                  }}
                  style={{
                    position: "absolute",
                    top: "0",
                    left: "0",
                    width: "100%",
                    transform: `translateY(${vi.start}px)`,
                  }}
                >
                  {item() !== undefined ? props.renderItem(item(), vi.index) : null}
                </div>
              );
            }}
          </For>
        </div>
      </Show>
    </div>
  );
}
