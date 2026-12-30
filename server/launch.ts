import { randomInt } from "node:crypto";
import { existsSync } from "node:fs";

import {
  defaultOpenCodeDb,
  normalizeVendorName,
  openStore,
  parseSourceString,
} from "./adapters/index";
import { startServer } from "./app";

const write = process.env.OCV_WRITE === "1";
const vendor = normalizeVendorName(process.env.OCV_VENDOR);
const source = parseSourceString(process.env.OCV_SOURCE, vendor) ??
  parseSourceString(undefined, vendor) ?? {
    kind: "sqlite" as const,
    path: process.env.OCV_DB_PATH || defaultOpenCodeDb(),
  };

if (source.kind === "sqlite" && !existsSync(source.path) && !vendor) {
  console.error(`OpenCode database not found at: ${source.path}`);
  process.exit(1);
}

let store;
try {
  store = await openStore({
    vendor,
    source,
    write,
    adaptersDir: process.env.OCV_ADAPTERS_DIR,
  });
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}

const port = Number(process.env.OCV_PORT) || randomInt(3000, 4500);
startServer({ store, write, port });
