#!/usr/bin/env bun

import { parseArgs } from "node:util";

import { normalizeVendorName } from "../server/adapters/index";
import { startServer } from "../server/app";
import { StoreError } from "../server/core/registry";
import { ensurePortAvailable } from "../server/port-conflict";
import { createStartupSources } from "../server/startup";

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
    "library-dir": { type: "string" },
    "adapters-dir": { type: "string" },
  },
  strict: false,
});

if (values.help) {
  console.log(`
  archive-chat — Browse local AI coding sessions across vendors

  Usage:
    bunx archive-chat [options]

  Options:
    -p, --port <port>      Port to listen on (default: 3456)
    --vendor <vendor>      Adapter/vendor: opencode (auto), opencode-v1, opencode-v2,
                           pi, antigravity, jcode, claude-code, codex
                           (or a custom adapter name)
    --schema <v1|v2>       Shorthand for --vendor opencode-v1 / opencode-v2
    --source <path>        Explicit source path, or kind:path (sqlite:, directory:, jsonl-dir:, custom:)
    --db <path>            Shorthand for --source sqlite:<path> (OpenCode database)
    --library-dir <dir>    App Library directory (default: XDG_DATA_HOME/legacy-chats)
    --adapters-dir <dir>   Directory of extra adapter modules (or OCV_ADAPTERS_DIR)
    --no-open              Don't auto-open browser
    -h, --help             Show this help

  Environment:
    OCV_VENDOR, OCV_SOURCE, OCV_DB_PATH, OCV_PORT, OCV_ADAPTERS_DIR, OCV_LIBRARY_PATH

  Live vendor sources are always read-only. Default OpenCode, Pi, Antigravity, Jcode,
  Claude Code, and Codex sources are discovered at startup alongside the App Library;
  explicit source flags take precedence as the active source.

  Requires Bun runtime (uses bun:sqlite).
`);
  process.exit(0);
}

const port = Number(values.port ?? process.env.OCV_PORT) || 3456;
await ensurePortAvailable(port);
const rawVendor =
  (values.vendor as string | undefined) ??
  (values.schema ? `v${String(values.schema).replace(/^v/i, "")}` : undefined) ??
  process.env.OCV_VENDOR;
const vendor = normalizeVendorName(rawVendor);
const adaptersDir = (values["adapters-dir"] as string | undefined) ?? process.env.OCV_ADAPTERS_DIR;
const libraryDir = values["library-dir"] as string | undefined;
const legacyWrite =
  Boolean(values.write) ||
  ["1", "true"].includes(String(process.env.OCV_WRITE ?? "").toLowerCase());
if (legacyWrite) {
  console.warn("Ignoring --write/OCV_WRITE: live vendor sources are always read-only.");
}

const sourceString =
  (values.source as string | undefined) ??
  (values.db ? `sqlite:${String(values.db)}` : undefined) ??
  process.env.OCV_SOURCE ??
  undefined;

let startup;
try {
  startup = await createStartupSources({
    vendor,
    sourceString,
    adaptersDir,
    defaultOverrides: process.env.OCV_DB_PATH ? { opencodeDb: process.env.OCV_DB_PATH } : undefined,
    libraryDir,
  });
} catch (error) {
  const message =
    error instanceof StoreError || error instanceof Error ? error.message : String(error);
  console.error(`\n  ✗ ${message}\n`);
  process.exit(1);
}

startServer({
  store: startup.primaryStore,
  port,
  library: startup.library,
  sourceHub: startup.hub,
  fullMode: true,
});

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
