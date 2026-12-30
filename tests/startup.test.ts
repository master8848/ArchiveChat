import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { createHandler } from "../server/app";
import { createStartupSources } from "../server/startup";
import {
  createAgyFixture,
  createClaudeFixture,
  createCodexFixture,
  createJcodeFixture,
  createPiFixture,
  createV1Db,
  makeTempDir,
} from "./helpers";

function closeStartup(startup: Awaited<ReturnType<typeof createStartupSources>>): void {
  for (const source of startup.hub.list()) {
    if (!source.available) continue;
    try {
      startup.hub.getStore(source.id).close?.();
    } catch {
      /* ignore */
    }
  }
  startup.library.close?.();
}

function useStartup(startup: Awaited<ReturnType<typeof createStartupSources>>) {
  return createHandler({
    store: startup.primaryStore,
    library: startup.library,
    sourceHub: startup.hub,
    fullMode: true,
  });
}

describe("startup default sources and read-only enforcement", () => {
  test("discovers and opens all default vendor sources read-only alongside the library", async () => {
    const root = makeTempDir("ocv-startup-");
    const opencodeDb = join(root, "opencode.db");
    const db = createV1Db(opencodeDb);
    db.close();
    const piDir = join(root, "pi-sessions");
    createPiFixture(piDir);
    const antigravityDir = join(root, "antigravity-cli");
    createAgyFixture(antigravityDir);
    const jcodeDir = join(root, "jcode-sessions");
    createJcodeFixture(jcodeDir);
    const claudeDir = join(root, "claude-projects");
    createClaudeFixture(claudeDir);
    const codexDir = join(root, "codex-sessions");
    createCodexFixture(codexDir);
    const libraryDir = join(root, "library");

    const startup = await createStartupSources({
      defaultOverrides: { opencodeDb, piDir, antigravityDir, jcodeDir, claudeDir, codexDir },
      libraryDir,
    });

    try {
      const sources = startup.hub.list();
      const byPath = new Map(sources.map((source) => [source.path, source]));
      expect(byPath.has(opencodeDb)).toBe(true);
      expect(byPath.has(piDir)).toBe(true);
      expect(byPath.has(antigravityDir)).toBe(true);
      expect(byPath.has(jcodeDir)).toBe(true);
      expect(byPath.has(claudeDir)).toBe(true);
      expect(byPath.has(codexDir)).toBe(true);
      expect(sources.some((source) => source.vendor === "library")).toBe(true);

      for (const source of sources) {
        expect(source.readOnly).toBe(true);
        expect(source.capabilities.write).toBe(false);
        expect(source.capabilities.delete).toBe(false);
        expect(source.capabilities.vacuum).toBe(false);
        expect(source.capabilities.checkpoint).toBe(false);
      }

      const opencodeSource = byPath.get(opencodeDb)!;
      const piSource = byPath.get(piDir)!;
      const agySource = byPath.get(antigravityDir)!;
      const jcodeSource = byPath.get(jcodeDir)!;
      const claudeSource = byPath.get(claudeDir)!;
      const codexSource = byPath.get(codexDir)!;
      expect(opencodeSource.available).toBe(true);
      expect(opencodeSource.vendor).toBe("opencode-v1");
      expect(piSource.available).toBe(true);
      expect(piSource.vendor).toBe("pi");
      expect(agySource.available).toBe(true);
      expect(agySource.vendor).toBe("antigravity");
      expect(jcodeSource.available).toBe(true);
      expect(jcodeSource.vendor).toBe("jcode");
      expect(claudeSource.available).toBe(true);
      expect(claudeSource.vendor).toBe("claude-code");
      expect(codexSource.available).toBe(true);
      expect(codexSource.vendor).toBe("codex");

      const handler = useStartup(startup);
      const config = (await (
        await handler(new Request("http://localhost/api/config"))
      ).json()) as Record<string, any>;
      expect(config.write).toBe(false);
      expect(config.capabilities.write).toBe(false);
      expect(config.capabilities.delete).toBe(false);
      expect(config.sources.length).toBeGreaterThanOrEqual(6);

      const projectsResponse = await handler(
        new Request(
          `http://localhost/api/projects?source=${encodeURIComponent(opencodeSource.id)}`,
        ),
      );
      expect(projectsResponse.status).toBe(200);
      const projects = (await projectsResponse.json()) as Record<string, any>;
      expect(projects.projects.length).toBe(2);

      const writeAttempts = [
        new Request("http://localhost/api/projects", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ worktree: "/tmp/should-not-write" }),
        }),
        new Request(
          `http://localhost/api/projects?source=${encodeURIComponent(opencodeSource.id)}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ worktree: "/tmp/should-not-write" }),
          },
        ),
        new Request("http://localhost/api/vacuum", { method: "POST" }),
        new Request("http://localhost/api/checkpoint", { method: "POST" }),
        new Request("http://localhost/api/purge-events", { method: "POST" }),
        new Request("http://localhost/api/bulk-delete", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ projectIds: ["proj_1"], sessionIds: ["ses_1"] }),
        }),
      ];
      for (const request of writeAttempts) {
        const response = await handler(request);
        expect(response.status).toBe(403);
      }
    } finally {
      closeStartup(startup);
    }
  });

  test("missing default sources are reported unavailable without failing startup", async () => {
    const root = makeTempDir("ocv-startup-missing-");
    const missingOpencode = join(root, "no-opencode.db");
    const missingPi = join(root, "no-pi");
    const missingAgy = join(root, "no-agy");
    const missingJcode = join(root, "no-jcode");
    const missingClaude = join(root, "no-claude");
    const missingCodex = join(root, "no-codex");
    const libraryDir = join(root, "library");

    const startup = await createStartupSources({
      defaultOverrides: {
        opencodeDb: missingOpencode,
        piDir: missingPi,
        antigravityDir: missingAgy,
        jcodeDir: missingJcode,
        claudeDir: missingClaude,
        codexDir: missingCodex,
      },
      libraryDir,
    });

    try {
      const sources = startup.hub.list();
      const defaults = sources.filter((source) => source.isDefault && source.vendor !== "library");
      expect(defaults.length).toBe(6);
      for (const source of defaults) {
        expect(source.available).toBe(false);
        expect(source.readOnly).toBe(true);
        expect(source.capabilities.write).toBe(false);
      }
      expect(sources.some((source) => source.vendor === "library" && source.available)).toBe(true);
      expect(startup.activeSourceId).toBe("library");

      const handler = useStartup(startup);
      const config = (await (
        await handler(new Request("http://localhost/api/config"))
      ).json()) as Record<string, any>;
      expect(config.vendor).toBe("library");
      expect(config.write).toBe(false);
      expect(config.library.available).toBe(true);
      expect(config.sources.length).toBeGreaterThanOrEqual(6);

      const projects = await handler(new Request("http://localhost/api/projects"));
      expect(projects.status).toBe(200);
    } finally {
      closeStartup(startup);
    }
  });

  test("explicit source takes precedence without mutating the database", async () => {
    const root = makeTempDir("ocv-startup-explicit-");
    const defaultOpencodeDb = join(root, "default-opencode.db");
    const defaultDb = createV1Db(defaultOpencodeDb);
    defaultDb.close();
    const explicitDb = join(root, "explicit-opencode.db");
    const explicitSeed = createV1Db(explicitDb);
    explicitSeed.close();
    const explicitBefore = readFileSync(explicitDb);
    const defaultBefore = readFileSync(defaultOpencodeDb);

    const piDir = join(root, "pi-sessions");
    createPiFixture(piDir);
    const antigravityDir = join(root, "antigravity-cli");
    createAgyFixture(antigravityDir);
    const jcodeDir = join(root, "jcode-sessions");
    createJcodeFixture(jcodeDir);
    const claudeDir = join(root, "claude-projects");
    createClaudeFixture(claudeDir);
    const codexDir = join(root, "codex-sessions");
    createCodexFixture(codexDir);
    const libraryDir = join(root, "library");

    const startup = await createStartupSources({
      sourceString: `sqlite:${explicitDb}`,
      defaultOverrides: {
        opencodeDb: defaultOpencodeDb,
        piDir,
        antigravityDir,
        jcodeDir,
        claudeDir,
        codexDir,
      },
      libraryDir,
    });

    try {
      const active = startup.hub.getRegistration(startup.activeSourceId);
      expect(active?.path).toBe(explicitDb);
      const sources = startup.hub.list();
      expect(sources.some((source) => source.path === defaultOpencodeDb)).toBe(true);
      expect(sources.some((source) => source.path === piDir)).toBe(true);
      expect(sources.some((source) => source.path === antigravityDir)).toBe(true);
      expect(sources.some((source) => source.path === jcodeDir)).toBe(true);
      expect(sources.some((source) => source.path === claudeDir)).toBe(true);
      expect(sources.some((source) => source.path === codexDir)).toBe(true);

      const handler = useStartup(startup);
      const config = (await (
        await handler(new Request("http://localhost/api/config"))
      ).json()) as Record<string, any>;
      expect(config.sourceId).toBe(startup.activeSourceId);
      expect(config.write).toBe(false);
      expect(config.capabilities.evict).toBe(true);
      expect(config.capabilities.delete).toBe(false);

      const denied = await handler(
        new Request("http://localhost/api/projects", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ worktree: "/tmp/should-not-write" }),
        }),
      );
      expect(denied.status).toBe(403);

      expect(readFileSync(explicitDb).equals(explicitBefore)).toBe(true);
      expect(readFileSync(defaultOpencodeDb).equals(defaultBefore)).toBe(true);
    } finally {
      closeStartup(startup);
    }
  });
});
