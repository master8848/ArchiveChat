import { execFileSync } from "node:child_process";
import { connect } from "node:net";
import { createInterface } from "node:readline/promises";

export function isPortInUse(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ port, host: "127.0.0.1" });
    socket.once("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.once("error", () => resolve(false));
  });
}

function run(command: string, args: string[]): string {
  try {
    return execFileSync(command, args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    return "";
  }
}

function findListeningPids(port: number): number[] {
  if (process.platform === "win32") {
    const out = run("netstat", ["-ano", "-p", "TCP"]);
    const pids = new Set<number>();
    for (const line of out.split(/\r?\n/)) {
      if (!/\bLISTENING\b/i.test(line)) continue;
      const match = line.match(new RegExp(`[:.]${port}\\s+\\S+\\s+LISTENING\\s+(\\d+)`, "i"));
      if (match?.[1]) pids.add(Number(match[1]));
    }
    return [...pids];
  }
  const out = run("lsof", ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-t"]);
  const pids = new Set<number>();
  for (const line of out.split(/\s+/)) {
    const pid = Number(line.trim());
    if (Number.isInteger(pid) && pid > 0) pids.add(pid);
  }
  return [...pids];
}

function describeProcess(pid: number): string {
  const command = run("ps", ["-o", "command=", "-p", String(pid)]).trim();
  if (!command) return `PID ${pid}`;
  const short = command.length > 80 ? `${command.slice(0, 77)}...` : command;
  return `PID ${pid} (${short})`;
}

async function waitForPortFree(port: number, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!(await isPortInUse(port))) return true;
    await Bun.sleep(100);
  }
  return !(await isPortInUse(port));
}

async function promptToClose(port: number, pids: number[]): Promise<boolean> {
  const details = pids.length > 0 ? pids.map(describeProcess).join(", ") : "another process";
  console.log(`\n  Port ${port} already has a server running: ${details}`);
  if (!process.stdin.isTTY) {
    console.error(
      "  Cannot ask to close it from a non-interactive shell. Stop the existing server or set OCV_PORT.\n",
    );
    return false;
  }
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = (await rl.question("  Close existing server and continue? [y/N] ")).trim();
  rl.close();
  return /^y(es)?$/i.test(answer);
}

export async function ensurePortAvailable(port: number): Promise<void> {
  if (!(await isPortInUse(port))) return;
  const pids = findListeningPids(port);
  const confirmed = await promptToClose(port, pids);
  if (!confirmed) {
    console.error("  Aborted. Existing server left running.\n");
    process.exit(1);
  }
  if (pids.length === 0) {
    console.error(`  Could not find the process listening on port ${port}.\n`);
    process.exit(1);
  }
  for (const pid of pids) {
    try {
      process.kill(pid, "SIGTERM");
    } catch {
      /* already gone */
    }
  }
  if (!(await waitForPortFree(port, 4000))) {
    for (const pid of pids) {
      try {
        process.kill(pid, "SIGKILL");
      } catch {
        /* already gone */
      }
    }
    if (!(await waitForPortFree(port, 2000))) {
      console.error(`  Port ${port} is still in use after closing PID ${pids.join(", ")}.\n`);
      process.exit(1);
    }
  }
  console.log("  Closed existing server. Starting a new one...\n");
}
