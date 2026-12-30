#!/usr/bin/env bun

import { existsSync } from "node:fs";
import { parseArgs } from "node:util";

import {
  createDefaultRegistry,
  defaultAntigravityDir,
  defaultOpenCodeDb,
  defaultPiDir,
  normalizeVendorName,
  openStore,
  parseSourceString,
} from "../server/adapters/index";
import { startServer } from "../server/app";
import { AdapterRegistry, StoreError } from "../server/core/registry";

const { values } = parseArgs({
  options: {
    port: { type: "string", short: "p" },
    "no-open": { type: "boolean", default: false },
    write: { type: "boolean", default: false },
    help: { type: "boolean", short: "h", default: false },
    db: { type: "string" },
    vendor: { type: "string" },
    schema: { type: "string" },
    source: { type: "string" },
    "adapters-dir": { type: "string" },
  },
  strict: false,
});

if (values.help) {
  console.log(`
  opencode-viewer — Browse local AI coding sessions across vendors

  Usage:
    bunx opencode-viewer [options]

  Options:
    -p, --port <port>      Port to listen on (default: 3456)
    --vendor <vendor>      Adapter/vendor: opencode (auto), opencode-v1, opencode-v2,
                           pi, antigravity (or a custom adapter name)
    --schema <v1|v2>       Shorthand for --vendor opencode-v1 / opencode-v2
    --source <path>        Source path, or kind:path (sqlite:, directory:, jsonl-dir:, custom:)
    --db <path>            Shorthand for --source sqlite:<path> (OpenCode database)
    --adapters-dir <dir>   Directory of extra adapter modules (or OCV_ADAPTERS_DIR)
    --write                Enable edit mode where supported. Off by default.
    --no-open              Don't auto-open browser
    -h, --help             Show this help

  Environment:
    OCV_VENDOR, OCV_SOURCE, OCV_DB_PATH, OCV_PORT, OCV_WRITE, OCV_ADAPTERS_DIR

  Requires Bun runtime (uses bun:sqlite).
`);
  process.exit(0);
}

const port = Number(values.port ?? process.env.OCV_PORT) || 3456;
const rawVendor =
  (values.vendor as string | undefined) ??
  (values.schema ? `v${String(values.schema).replace(/^v/i, "")}` : undefined) ??
  process.env.OCV_VENDOR;
const vendor = normalizeVendorName(rawVendor);
const write = Boolean(values.write) || process.env.OCV_WRITE === "1";
const adaptersDir = (values["adapters-dir"] as string | undefined) ?? process.env.OCV_ADAPTERS_DIR;

function defaultSource() {
  if (vendor === "pi" || vendor === "pi-agent") {
    return `jsonl-dir:${defaultPiDir()}`;
  }
  if (vendor === "antigravity" || vendor === "agy") {
    return `directory:${defaultAntigravityDir()}`;
  }
  const dbPath = process.env.OCV_DB_PATH || defaultOpenCodeDb();
  return `sqlite:${dbPath}`;
}

const sourceString =
  (values.source as string | undefined) ??
  (values.db ? `sqlite:${String(values.db)}` : undefined) ??
  process.env.OCV_SOURCE ??
  (vendor ? defaultSource() : `sqlite:${process.env.OCV_DB_PATH || defaultOpenCodeDb()}`);

const source = parseSourceString(sourceString, vendor);
if (!source) {
  console.error("No source resolved.");
  process.exit(1);
}

if (source.kind === "sqlite" && !existsSync(source.path) && !vendor) {
  console.error(`\n  ✗ OpenCode database not found at: ${source.path}\n`);
  console.error("  Make sure OpenCode is installed and has been run at least once,");
  console.error(
    "  or specify a vendor/source: --vendor pi | antigravity | opencode-v1 | opencode-v2",
  );
  console.error("  or a custom path: bunx opencode-viewer --db /path/to/opencode.db\n");
  process.exit(1);
}

// Validate custom adapter directory early for clearer errors.
if (adaptersDir) {
  const registry = createDefaultRegistry();
  const { loadExternalAdapters } = await import("../server/core/registry");
  await loadExternalAdapters(registry, adaptersDir);
  if (vendor && !registry.find(vendor)) {
    console.error(
      `Unknown vendor "${vendor}". Available vendors: ${registry.vendors().join(", ")}`,
    );
    process.exit(1);
  }
} else if (vendor) {
  const registry: AdapterRegistry = createDefaultRegistry();
  if (!registry.find(vendor)) {
    console.error(
      `Unknown vendor "${vendor}". Available vendors: ${registry.vendors().join(", ")}`,
    );
    process.exit(1);
  }
}

let store;
try {
  store = await openStore({ vendor, source, write, adaptersDir });
} catch (error) {
  const message =
    error instanceof StoreError || error instanceof Error ? error.message : String(error);
  console.error(`\n  ✗ ${message}\n`);
  process.exit(1);
}

startServer({ store, write, port });

if (!values["no-open"]) {
  const url = `http://localhost:${port}`;
  const { platform } = process;
  const cmd =
    platform === "darwin"
      ? ["open", url]
      : platform === "win32"
        ? ["cmd", "/c", "start", url]
        : ["xdg-open", url];

  Bun.spawn(cmd, { stdout: "ignore", stderr: "ignore" });
}
