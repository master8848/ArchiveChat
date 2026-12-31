/**
 * useAppFeedback.ts
 *
 * What is in this file:
 * - `useAppFeedback`: shared confirmation dialog and snackbar state for the
 *   app controller.
 * - `confirm`/`cancelConfirm` drive a promise-based confirmation dialog
 *   (`confirmConfig`); `showSnackbar` queues a transient snackbar message
 *   (`snackbar`) with optional action and clears it after a timeout.
 * - Cleans up the snackbar timeout on unmount.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ConfirmDialogConfig, ConfirmOptions, SnackbarItem } from '../types/vault';

export function useAppFeedback() {
  const [confirmConfig, setConfirmConfig] = useState<ConfirmDialogConfig | null>(null);
  const confirmResolverRef = useRef<((confirmed: boolean) => void) | null>(null);
  const [snackbar, setSnackbar] = useState<SnackbarItem | null>(null);
  const snackTimerRef = useRef<number | null>(null);

  const cancelConfirm = useCallback(() => {
    const resolve = confirmResolverRef.current;
    confirmResolverRef.current = null;
    setConfirmConfig(null);
    resolve?.(false);
  }, []);

  const confirm = useCallback((options: ConfirmOptions): Promise<boolean> => {
    return new Promise((resolve) => {
      confirmResolverRef.current?.(false);
      confirmResolverRef.current = resolve;
      setConfirmConfig({
        title: options.title,
        description: options.description,
        detailNote: options.detailNote,
        confirmLabel: options.confirmLabel ?? 'Confirm',
        destructive: options.destructive,
        onConfirm: () => {
          const pending = confirmResolverRef.current;
          confirmResolverRef.current = null;
          pending?.(true);
        },
      });
    });
  }, []);

  const showSnackbar = useCallback(
    (message: string, actionLabel?: string, onAction?: () => void) => {
      if (snackTimerRef.current) {
        window.clearTimeout(snackTimerRef.current);
      }
      setSnackbar({
        id: String(Date.now()),
        message,
        actionLabel,
        onAction,
      });
      snackTimerRef.current = window.setTimeout(() => {
        setSnackbar(null);
      }, 4500);
    },
    []
  );

  useEffect(() => {
    return () => {
      if (snackTimerRef.current) {
        window.clearTimeout(snackTimerRef.current);
      }
    };
  }, []);

  return {
    confirmConfig,
    setConfirmConfig,
    snackbar,
    setSnackbar,
    cancelConfirm,
    confirm,
    showSnackbar,
  };
}
