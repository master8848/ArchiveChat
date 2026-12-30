import { useCallback, useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import { cn } from 'cn';
import type { Message, MessageRole } from '../../types/vault';
import { useMessageScroller } from '../ui/message-scroller';
import { getFirstTextSnippet, isSubstantiveMarkerMessage } from './helpers';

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
  const markers = entries ?? measured;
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
      className="pointer-events-none absolute inset-y-0 right-3 z-20 flex w-5 flex-col items-end py-2"
    >
      <div className="pointer-events-none relative my-2 w-5 flex-1">
        <div className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-border/70" />
        {markers.map((marker) => {
          const active = marker.id === activeId;
          const roleLabel = marker.role === 'user' ? 'You' : 'Assistant';
          return (
            <button
              key={marker.id}
              type="button"
              title={`${roleLabel}: ${marker.label}`}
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
              className="group/marker pointer-events-auto absolute left-1/2 flex h-3.5 w-5 -translate-x-1/2 -translate-y-1/2 items-center justify-center focus-visible:outline-none"
              style={{ top: `${marker.pct}%` }}
            >
              <span
                className={cn(
                  'block rounded-full transition-all',
                  marker.role === 'user'
                    ? 'h-1 w-3 bg-primary/70 group-hover/marker:w-4 group-hover/marker:bg-primary'
                    : 'h-1 w-2 bg-muted-foreground/40 group-hover/marker:w-3 group-hover/marker:bg-muted-foreground',
                  active &&
                    (marker.role === 'user'
                      ? 'w-4 bg-primary ring-2 ring-primary/25'
                      : 'w-3 bg-foreground/70 ring-2 ring-foreground/15')
                )}
              />
            </button>
          );
        })}
      </div>
    </div>
  );
}
