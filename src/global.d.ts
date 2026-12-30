import type { PluginAction, PluginFormat, PluginInfo } from "./types";

declare global {
  interface Window {
    OCV?: {
      version?: string;
      define?: (def: {
        id: string;
        name?: string;
        description?: string;
        setup: (api: any) => void | (() => void)[];
        teardown?: (api: any) => void;
      }) => void;
      setEnabled?: (id: string, value: boolean) => void;
      isEnabled?: (id: string) => boolean;
      list?: () => PluginInfo[];
      ready?: () => Promise<void>;
      host?: Record<string, any>;
      getPartRenderer?: (
        type: string,
      ) => ((part: Record<string, unknown>, helpers: Record<string, unknown>) => string) | null;
      listExportFormats?: () => PluginFormat[];
      listSessionActions?: () => PluginAction[];
      listBulkActions?: () => PluginAction[];
      helpers?: {
        createZip: (entries: { name: string; data: string | Uint8Array }[]) => Blob;
      };
      _registerHost?: (impl: Record<string, unknown>) => void;
      _activateAll?: () => void;
      _markReady?: () => void;
    };
    __OCV_APP__?: unknown;
  }
}

export {};
