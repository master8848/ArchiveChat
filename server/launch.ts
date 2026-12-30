import { randomInt } from "node:crypto";

import { normalizeVendorName } from "./adapters/index";
import { startServer } from "./app";
import { StoreError } from "./core/registry";
import { createStartupSources } from "./startup";

if (["1", "true"].includes(String(process.env.OCV_WRITE ?? "").toLowerCase())) {
  console.warn("Ignoring OCV_WRITE: live vendor sources are always read-only.");
}

let startup;
try {
  startup = await createStartupSources({
    vendor: normalizeVendorName(process.env.OCV_VENDOR),
    sourceString: process.env.OCV_SOURCE,
    adaptersDir: process.env.OCV_ADAPTERS_DIR,
    defaultOverrides: process.env.OCV_DB_PATH
      ? { opencodeDb: process.env.OCV_DB_PATH }
      : undefined,
  });
} catch (error) {
  console.error(error instanceof StoreError || error instanceof Error ? error.message : String(error));
  process.exit(1);
}

const port = Number(process.env.OCV_PORT) || randomInt(3000, 4500);
startServer({
  store: startup.primaryStore,
  port,
  library: startup.library,
  sourceHub: startup.hub,
  fullMode: true,
});
