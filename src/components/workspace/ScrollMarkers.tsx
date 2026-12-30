import { useCallback, useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import { cn } from 'cn';
import type { Message, MessageRole } from '../../types/vault';
import { useMessageScroller } from '../ui/message-scroller';
import { getFirstTextSnippet, isSubstantiveMarkerMessage } from './helpers';
import { TooltipHint } from '../ui/tooltip';

export interface ScrollMarkerEntry {
  id: string;
  role: MessageRole;
  label: string;
  top: number;
  pct: number;
}

interface Marker {
  id: string;
  role: MessageRole;
  top: number;
  pct: number;
  label: string;
}

export interface ScrollMarkersProps {
  messages: Message[];
  hostRef: RefObject<HTMLDivElement | null>;
  entries?: ScrollMarkerEntry[];
  onNavigate?: (messageId: string) => void;
}

export function ScrollMarkers({
  messages,
  hostRef,
  entries,
  onNavigate,
}: ScrollMarkersProps) {
  const { scrollToMessage } = useMessageScroller();
  const [measured, setMeasured] = useState<Marker[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const markers = (entries ?? measured).filter(
    (marker) => marker.role === 'user'
  );
  const markersRef = useRef<Marker[]>(markers);
  markersRef.current = markers;

  const getViewport = useCallback(() => {
    return (
      hostRef.current?.querySelector<HTMLElement>(
        '[data-slot="message-scroller-viewport"]'
      ) ?? null
    );
  }, [hostRef]);

  const updateActive = useCallback(() => {
    const viewport = getViewport();
    const list = markersRef.current;
    if (!viewport || list.length === 0) {
      setActiveId(null);
      return;
    }
    const probe =
      viewport.scrollTop + Math.min(viewport.clientHeight * 0.25, 96);
    let index = 0;
    for (let i = 0; i < list.length; i++) {
      if (list[i].top <= probe) index = i;
    }
    setActiveId(list[index].id);
  }, [getViewport]);

  const measure = useCallback(() => {
    if (!hostRef.current || entries) return;
    const viewport = getViewport();
    const content =
      hostRef.current.querySelector<HTMLElement>(
        '[data-slot="message-scroller-content"]'
      ) ?? null;
    if (!viewport || !content) return;

    const byId = new Map(messages.map((message) => [message.message_id, message]));
    const items = Array.from(
      content.querySelectorAll<HTMLElement>('[data-message-id]')
    );
    const scrollHeight = Math.max(viewport.scrollHeight, 1);
    const viewportRect = viewport.getBoundingClientRect();
    const next: Marker[] = [];

    for (const item of items) {
      const id = item.getAttribute('data-message-id');
      if (!id) continue;
      const message = byId.get(id);
      if (!message || !isSubstantiveMarkerMessage(message)) continue;
      const rect = item.getBoundingClientRect();
      const top = rect.top - viewportRect.top + viewport.scrollTop;
      const pct = Math.min(99, Math.max(1, (top / scrollHeight) * 100));
      next.push({
        id,
        role: message.role,
        top,
        pct,
        label: getFirstTextSnippet(message.parts, message.role),
      });
    }

    setMeasured(next);
    markersRef.current = next;
    updateActive();
  }, [entries, getViewport, hostRef, messages, updateActive]);

  useEffect(() => {
    let frame = 0;
    let scrollTimer = 0;
    const scheduleMeasure = () => {
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(measure);
    };
    const onScroll = () => {
      updateActive();
      if (entries) return;
      window.clearTimeout(scrollTimer);
      scrollTimer = window.setTimeout(scheduleMeasure, 120);
    };

    scheduleMeasure();
    const viewport = getViewport();
    const content =
      hostRef.current?.querySelector<HTMLElement>(
        '[data-slot="message-scroller-content"]'
      ) ?? null;
    viewport?.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', scheduleMeasure);

    const resizeObserver =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(scheduleMeasure)
        : null;
    if (viewport) resizeObserver?.observe(viewport);
    if (content) resizeObserver?.observe(content);

    const mutationObserver =
      typeof MutationObserver !== 'undefined' && content && !entries
        ? new MutationObserver(scheduleMeasure)
        : null;
    if (content && mutationObserver) {
      mutationObserver.observe(content, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['style', 'class', 'hidden'],
      });
    }

    return () => {
      window.cancelAnimationFrame(frame);
      window.clearTimeout(scrollTimer);
      viewport?.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', scheduleMeasure);
      resizeObserver?.disconnect();
      mutationObserver?.disconnect();
    };
  }, [entries, getViewport, hostRef, measure, updateActive]);

  useEffect(() => {
    updateActive();
  }, [markers.length, updateActive]);

  if (markers.length === 0) return null;

  return (
    <div
      data-slot="scroll-markers"
      className="pointer-events-none absolute top-1/2 right-3 z-20 flex max-h-[55%] -translate-y-1/2 flex-col items-center justify-center gap-0.5 overflow-hidden"
    >
      {markers.map((marker) => {
        const active = marker.id === activeId;
        const roleLabel = marker.role === 'user' ? 'You' : 'Assistant';
        return (
          <TooltipHint key={marker.id} content={`${roleLabel}: ${marker.label}`}>
          <button
            key={marker.id}
            type="button"
            aria-label={`Scroll to ${roleLabel.toLowerCase()} message: ${marker.label}`}
            onClick={() => {
              if (onNavigate) {
                onNavigate(marker.id);
              } else {
                scrollToMessage(marker.id, {
                  align: 'start',
                  behavior: 'smooth',
                });
              }
            }}
            className="group/marker pointer-events-auto flex h-2 w-4 shrink-0 items-center justify-center focus-visible:outline-none"
          >
            <span
              className={cn(
                'block origin-center rounded-full transition-all duration-150',
                marker.role === 'user'
                  ? 'h-1 w-1 bg-primary/70 group-hover/marker:scale-x-150 group-hover/marker:bg-primary'
                  : 'h-1 w-1 bg-muted-foreground/40 group-hover/marker:scale-125 group-hover/marker:bg-muted-foreground',
                active &&
                  (marker.role === 'user'
                    ? 'w-2.5 bg-primary ring-1 ring-primary/25'
                    : 'w-2 bg-foreground/70 ring-1 ring-foreground/15')
              )}
            />
          </button>
          </TooltipHint>
        );
      })}
    </div>
  );
}
