import { describe, expect, test } from "bun:test";
import { Validator } from "elysia";

import { StoreError } from "../server/core/registry";
import {
  buildManifest,
  getManifestJsonSchema,
  ManifestSchema,
  validateManifest,
  type BuildManifestInput,
} from "../server/export/manifest";

function baseInput(overrides: Partial<BuildManifestInput> = {}): BuildManifestInput {
  return {
    profile: "readable",
    container: "zip",
    scope: "session",
    vendors: ["opencode-v1", "pi"],
    sourceKind: "sqlite",
    projects: [{ id: "p1", name: "Project", worktree: "/tmp/project", sessionCount: 1 }],
    sessions: [
      {
        id: "s1",
        projectId: "p1",
        parentId: null,
        title: "Session",
        vendor: "opencode-v1",
        path: "sessions/s1.jsonl",
        messageCount: 3,
        eventCount: 2,
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-02T00:00:00.000Z",
      },
    ],
    assets: [],
    ...overrides,
  };
}

function expectStoreError(fn: () => unknown, pattern: RegExp): void {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(StoreError);
    const storeError = error as StoreError;
    expect(storeError.status).toBe(400);
    expect(storeError.message).toMatch(pattern);
    return;
  }
  throw new Error("Expected StoreError to be thrown");
}

describe("manifest build and validation", () => {
  test("buildManifest produces a manifest accepted by validateManifest", () => {
    const built = buildManifest(baseInput());
    const validated = validateManifest(built);

    expect(validated).toEqual(built);
    expect(validated.format).toBe("mbsksacc");
    expect(validated.formatVersion).toBe(1);
    expect(validated.schemaVersion).toBe(1);
    expect(validated.counts).toEqual({
      projects: 1,
      sessions: 1,
      messages: 3,
      events: 2,
      assets: 0,
    });
    expect(validated.source.vendors).toEqual(["opencode-v1", "pi"]);
  });

  test("buildManifest derives counts and compression from input", () => {
    const compact = buildManifest(
      baseInput({
        profile: "compact",
        container: "tar.xz",
        vendors: ["pi", "pi", "opencode-v1"],
      }),
    );
    expect(compact.compression).toEqual({ codec: "xz", preset: "9e" });
    expect(compact.source.vendors).toEqual(["opencode-v1", "pi"]);
    expect(validateManifest(compact)).toEqual(compact);
  });

  test("validateManifest accepts optional cleanup and provenance", () => {
    const built = buildManifest(
      baseInput({
        cleanup: {
          presetId: "preset-1",
          presetName: "Trim tools",
          presetVersion: 2,
          appliedAt: "2026-01-03T00:00:00.000Z",
          operations: ["toolCalls"],
          counts: {
            toolCalls: 1,
            reasoning: 0,
            messages: 0,
            events: 0,
            assets: 0,
            subagentMessages: 0,
          },
          beforeBytes: 100,
          afterBytes: 80,
          removedBytes: 20,
          sourceSnapshotHash: "abc123",
        },
        provenance: { origin: "test", nested: { ok: true } },
      }),
    );

    const validated = validateManifest(built);
    expect(validated.cleanup?.presetId).toBe("preset-1");
    expect(validated.cleanup?.operations).toEqual(["toolCalls"]);
    expect(validated.provenance).toEqual({ origin: "test", nested: { ok: true } });
  });

  test("validateManifest normalizes asset hashes and defaults missing event counts", () => {
    const sha = "ABCDEF0123456789ABCDEF0123456789ABCDEF0123456789ABCDEF0123456789";
    const raw = buildManifest(
      baseInput({
        assets: [
          {
            sha256: sha,
            path: "assets/shot.png",
            mime: "image/png",
            size: 12,
            name: "shot.png",
          },
        ],
      }),
    ) as Record<string, any>;
    delete raw.index.sessions[0].eventCount;

    const validated = validateManifest(raw);
    expect(validated.index.assets[0].sha256).toBe(sha.toLowerCase());
    expect(validated.index.sessions[0].eventCount).toBe(0);
  });
});

describe("manifest validation rejects malformed input safely", () => {
  const valid = buildManifest(baseInput());
  const clone = (): Record<string, any> => JSON.parse(JSON.stringify(valid));

  test("rejects non-object roots", () => {
    for (const value of [null, undefined, "manifest", 42, []]) {
      expectStoreError(() => validateManifest(value), /must be an object/);
    }
  });

  test("rejects wrong format, formatVersion, and schemaVersion", () => {
    const badFormat = clone();
    badFormat.format = "zip";
    expectStoreError(() => validateManifest(badFormat), /expected format "mbsksacc"/);

    const missingFormat = clone();
    delete missingFormat.format;
    expectStoreError(() => validateManifest(missingFormat), /expected format "mbsksacc"/);

    const badFormatVersion = clone();
    badFormatVersion.formatVersion = 2;
    expectStoreError(() => validateManifest(badFormatVersion), /formatVersion: 2/);

    const badSchemaVersion = clone();
    badSchemaVersion.schemaVersion = "1";
    expectStoreError(() => validateManifest(badSchemaVersion), /schemaVersion/);
  });

  test("rejects invalid profile, container, scope, and compression", () => {
    const badProfile = clone();
    badProfile.profile = "huge";
    expectStoreError(() => validateManifest(badProfile), /profile must be/);

    const badContainer = clone();
    badContainer.container = "rar";
    expectStoreError(() => validateManifest(badContainer), /container must be/);

    const badScope = clone();
    badScope.scope = "everything";
    expectStoreError(() => validateManifest(badScope), /scope must be/);

    const badCodec = clone();
    badCodec.compression.codec = "gzip";
    expectStoreError(() => validateManifest(badCodec), /compression\.codec must be/);

    const badExporter = clone();
    badExporter.exporter.name = "";
    expectStoreError(() => validateManifest(badExporter), /exporter\.name/);
  });

  test("rejects missing or malformed counts", () => {
    const missingCounts = clone();
    delete missingCounts.counts;
    expectStoreError(() => validateManifest(missingCounts), /counts must be an object/);

    const negative = clone();
    negative.counts.sessions = -1;
    expectStoreError(() => validateManifest(negative), /counts\.sessions must be a non-negative integer/);

    const fractional = clone();
    fractional.counts.messages = 1.5;
    expectStoreError(() => validateManifest(fractional), /counts\.messages must be a non-negative integer/);

    const badEvents = clone();
    badEvents.counts.events = "two";
    expectStoreError(() => validateManifest(badEvents), /counts\.events must be a non-negative integer/);
  });

  test("rejects malformed index entries and unsafe paths", () => {
    const unsafePath = clone();
    unsafePath.index.sessions[0].path = "../escape.jsonl";
    expectStoreError(() => validateManifest(unsafePath), /Unsafe archive entry path/);

    const missingPath = clone();
    delete missingPath.index.sessions[0].path;
    expectStoreError(() => validateManifest(missingPath), /index\.sessions\[0\]\.path/);

    const badSessionCount = clone();
    badSessionCount.index.sessions[0].messageCount = -3;
    expectStoreError(() => validateManifest(badSessionCount), /messageCount must be a non-negative integer/);

    const badSha = clone();
    badSha.index.assets = [
      { sha256: "not-a-sha", path: "assets/a.png", mime: "image/png", size: 1 },
    ];
    expectStoreError(() => validateManifest(badSha), /not a SHA-256 hex/);

    const badProjects = clone();
    badProjects.index.projects = "none";
    expectStoreError(() => validateManifest(badProjects), /index\.projects must be an array/);
  });

  test("rejects invalid exportedAt and cleanup summaries", () => {
    const badTimestamp = clone();
    badTimestamp.exportedAt = "not-a-date";
    expectStoreError(() => validateManifest(badTimestamp), /exportedAt must be a valid ISO-8601/);

    const badCleanup = clone();
    badCleanup.cleanup = {
      presetId: "p",
      presetVersion: 1,
      appliedAt: "2026-01-01T00:00:00.000Z",
      operations: "drop",
      counts: {},
      beforeBytes: 0,
      afterBytes: 0,
      removedBytes: 0,
      sourceSnapshotHash: "hash",
    };
    expectStoreError(() => validateManifest(badCleanup), /cleanup\.operations must be an array of strings/);
  });
});

describe("Elysia manifest schema contract", () => {
  const validator = Validator.create(ManifestSchema);

  test("Elysia schema accepts a built manifest and rejects malformed ones", () => {
    const built = buildManifest(baseInput());
    expect(validator.Check(built)).toBe(true);

    const badFormat: any = { ...built, format: "other" };
    const badFormatVersion: any = { ...built, formatVersion: 2 };
    const badCounts: any = { ...built, counts: { ...built.counts, sessions: -1 } };
    expect(validator.Check(badFormat)).toBe(false);
    expect(validator.Check(badFormatVersion)).toBe(false);
    expect(validator.Check(badCounts)).toBe(false);

    const missingCounts: any = { ...built };
    delete missingCounts.counts;
    expect(validator.Check(missingCounts)).toBe(false);

    const errors = validator.Errors(badFormat);
    expect(errors.some((issue) => issue.instancePath === "/format")).toBe(true);
  });

  test("getManifestJsonSchema exposes the Elysia-declared manifest constraints", () => {
    const schema = getManifestJsonSchema() as Record<string, any>;
    expect(schema.type).toBe("object");
    expect(schema.properties.format).toEqual({ const: "mbsksacc", type: "string" });
    expect(schema.properties.formatVersion).toEqual({ const: 1, type: "number" });
    expect(schema.required).toContain("counts");
    expect(schema.required).toContain("index");
  });
});
