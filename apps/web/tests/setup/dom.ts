import { afterEach } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";

const BUN_RUNTIME_GLOBALS = [
  "setTimeout",
  "clearTimeout",
  "setInterval",
  "clearInterval",
  "queueMicrotask",
  "fetch",
  "Request",
  "Response",
  "Headers",
  "FormData",
  "WebSocket",
  "AbortController",
  "AbortSignal",
  "URL",
  "Blob",
  "File",
  "TransformStream",
  "WritableStream",
  "MessagePort",
  "PerformanceObserver",
  "PerformanceObserverEntryList",
];

const bunRuntimeDescriptors = new Map(
  BUN_RUNTIME_GLOBALS.flatMap((name) => {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, name);
    return descriptor ? ([[name, descriptor]] as const) : [];
  }),
);

if (typeof document === "undefined") {
  GlobalRegistrator.register({ url: "http://localhost/" });
  for (const [name, descriptor] of bunRuntimeDescriptors) {
    Object.defineProperty(globalThis, name, descriptor);
  }
}

const { cleanup } = await import("@testing-library/react");

if (typeof Element !== "undefined" && !Element.prototype.scrollIntoView) {
  Element.prototype.scrollIntoView = () => {};
}

if (typeof globalThis.PointerEvent === "undefined" && typeof MouseEvent !== "undefined") {
  class PointerEvent extends MouseEvent {
    pointerId: number;
    pointerType: string;
    isPrimary: boolean;
    constructor(type: string, init: PointerEventInit = {}) {
      super(type, init);
      this.pointerId = init.pointerId ?? 0;
      this.pointerType = init.pointerType ?? "mouse";
      this.isPrimary = init.isPrimary ?? true;
    }
  }
  (globalThis as unknown as { PointerEvent: typeof PointerEvent }).PointerEvent = PointerEvent;
}

if (typeof globalThis.ResizeObserver === "undefined") {
  class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  (globalThis as unknown as { ResizeObserver: typeof ResizeObserver }).ResizeObserver =
    ResizeObserver;
}

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});
