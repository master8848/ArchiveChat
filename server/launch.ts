import { writeFileSync } from "node:fs";

import { normalizeVendorName } from "./adapters/index";
import { startServer } from "./app";
import { StoreError } from "./core/registry";
import { ensurePortAvailable, isPortInUse } from "./port-conflict";
import { createStartupSources } from "./startup";

if (["1", "true"].includes(String(process.env.OCV_WRITE ?? "").toLowerCase())) {
  console.warn("Ignoring OCV_WRITE: live vendor sources are always read-only.");
}

async function resolveDevPort(preferred: number): Promise<number> {
  for (let candidate = preferred; candidate < preferred + 200; candidate += 1) {
    if (!(await isPortInUse(candidate))) return candidate;
  }
  throw new Error(`No free backend port found from ${preferred}`);
}

async function resolvePort(): Promise<number> {
  const preferred = Number(process.env.OCV_PORT) || 3456;
  if (process.env.OCV_DEV_PORT_FILE) {
    const port = await resolveDevPort(preferred);
    writeFileSync(process.env.OCV_DEV_PORT_FILE, String(port), "utf8");
    return port;
  }
  await ensurePortAvailable(preferred);
  return preferred;
}

const port = await resolvePort();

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

startServer({
  store: startup.primaryStore,
  port,
  library: startup.library,
  sourceHub: startup.hub,
  fullMode: true,
});
