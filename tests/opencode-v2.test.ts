import { describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { join } from "node:path";

import { createDefaultRegistry, normalizeVendorName, openStore } from "../server/adapters/index";
import { createHandler } from "../server/app";
import { createV1Db, makeTempDir } from "./helpers";

function setupMixed() {
  const dir = makeTempDir();
  const path = join(dir, "mixed.db");
  const db = createV1Db(path, true);
  db.close();
  return path;
}

describe("OpenCode v2 adapter and selection", () => {
  test("auto prefers v2, explicit selection chooses v1/v2, unknown schema errors", async () => {
    const path = setupMixed();
    const auto = await openStore({ vendor: "opencode", source: { kind: "sqlite", path } });
    expect(auto.id).toBe("opencode-v2");
    auto.close?.();

    const autoDetected = await openStore({ source: { kind: "sqlite", path } });
    expect(autoDetected.id).toBe("opencode-v2");
    autoDetected.close?.();

    const v1 = await openStore({ vendor: "opencode-v1", source: { kind: "sqlite", path } });
    expect(v1.id).toBe("opencode-v1");
    v1.close?.();

    const v2 = await openStore({
      vendor: normalizeVendorName("v2"),
      source: { kind: "sqlite", path },
    });
    expect(v2.id).toBe("opencode-v2");
    v2.close?.();

    const dir = makeTempDir();
    const v1OnlyPath = join(dir, "v1only.db");
    const db = createV1Db(v1OnlyPath);
    db.close();
    const v1OnlyAuto = await openStore({
      vendor: "opencode",
      source: { kind: "sqlite", path: v1OnlyPath },
    });
    expect(v1OnlyAuto.id).toBe("opencode-v1");
    v1OnlyAuto.close?.();

    await expect(
      openStore({ vendor: "opencode-v2", source: { kind: "sqlite", path: v1OnlyPath } }),
    ).rejects.toThrow(/v2 schema/);
    await expect(
      openStore({ vendor: "does-not-exist", source: { kind: "sqlite", path } }),
    ).rejects.toThrow(/Unknown vendor/);
  });

  test("reads v2 projects, sessions, parts, user text, subagents, search", async () => {
    const path = setupMixed();
    const store = await openStore({ vendor: "opencode-v2", source: { kind: "sqlite", path } });

    const sessions = await store.listProjectSessions("proj_1", { page: 1, limit: 50, offset: 0 });
    expect(sessions.total).toBe(1);
    expect(sessions.sessions[0].id).toBe("ses_v2");
    expect(sessions.sessions[0].title).toBe("V2 Alpha");

    const session = await store.getSession("ses_v2");
    expect(session?.parentId).toBeNull();
    expect((session?.vendorMeta as Record<string, any>)?.cost).toBe(0.5);

    const messages = await store.getTranscript("ses_v2");
    expect(messages.length).toBe(2);
    expect(messages[0].role).toBe("user");
    expect(messages[0].parts[0].type).toBe("text");
    expect((messages[0].parts[0] as any).text).toBe("v2 user needle");
    expect(messages[1].role).toBe("assistant");
    expect(messages[1].modelId).toBe("model-v2");
    expect(messages[1].providerId).toBe("prov-v2");
    expect(messages[1].agent).toBe("plan");
    expect(messages[1].parts.map((p) => p.type)).toEqual(["reasoning", "text", "tool"]);
    const tool = messages[1].parts[2] as Record<string, unknown>;
    expect(tool.name).toBe("shell");
    expect(tool.callId).toBe("call_v2");
    expect(tool.output).toBe("v2 tool output");
    expect((messages[1].raw as Record<string, unknown> | undefined)?.content).toBeUndefined();

    const subagents = await store.listSubagents("ses_v2");
    expect(subagents.map((s) => s.id)).toEqual(["ses_v2_sub"]);
    expect(subagents[0].parentId).toBe("ses_v2");

    const all = await store.searchSessions({
      page: 1,
      limit: 10,
      offset: 0,
      q: "needle",
      scope: "all",
    });
    expect(all.total).toBeGreaterThanOrEqual(1);
    expect(all.sessions.map((s) => s.id)).toContain("ses_v2");

    const userSearch = await store.searchSessions({
      page: 1,
      limit: 10,
      offset: 0,
      q: "needle",
      scope: "user",
    });
    expect(userSearch.sessions.map((s) => s.id)).toContain("ses_v2");

    const assistantSearch = await store.searchSessions({
      page: 1,
      limit: 10,
      offset: 0,
      q: "needle",
      scope: "assistant",
    });
    expect(assistantSearch.sessions.map((s) => s.id)).toContain("ses_v2");

    const controlSearch = await store.searchSessions({
      page: 1,
      limit: 10,
      offset: 0,
      q: "succeeded",
      scope: "all",
    });
    expect(controlSearch.total).toBe(0);
    store.close?.();
  });

  test("evicts only the v2 chat tree and leaves v1 tables intact", async () => {
    const path = setupMixed();
    const store = await openStore({ vendor: "opencode-v2", source: { kind: "sqlite", path } });
    expect(store.capabilities.evict).toBe(true);

    const result = await store.evictSessions!(["ses_v2"], { includeSubagents: true });
    expect(result.evicted).toEqual(["ses_v2"]);
    expect(result.failed).toEqual([]);
    expect(await store.getSession("ses_v2")).toBeNull();
    expect(await store.listSubagents("ses_v2")).toEqual([]);

    const db = new Database(path, { readonly: true });
    expect(db.query("SELECT COUNT(*) as c FROM session_v2").get()).toEqual({ c: 0 });
    expect(db.query("SELECT COUNT(*) as c FROM session_message").get()).toEqual({ c: 0 });
    expect(db.query("SELECT COUNT(*) as c FROM session_part").get()).toEqual({ c: 0 });
    expect(
      db.query("SELECT COUNT(*) as c FROM session WHERE id = ?").get("ses_1"),
    ).toEqual({ c: 1 });
    db.close();
    store.close?.();
  });

  test("v2 is read-only and exports canonical document", async () => {
    const path = setupMixed();
    const store = await openStore({ vendor: "opencode-v2", source: { kind: "sqlite", path } });
    const handler = createHandler({ store, write: true });
    const config = (await (
      await handler(new Request("http://localhost/api/config"))
    ).json()) as Record<string, any>;
    expect(config.vendor).toBe("opencode-v2");
    expect(config.write).toBe(false);
    expect(config.capabilities.write).toBe(false);
    expect(config.capabilities.events).toBe(false);

    const denied = await handler(
      new Request("http://localhost/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ worktree: "/tmp/x" }),
      }),
    );
    expect(denied.status).toBe(403);

    const maintenance = await handler(
      new Request("http://localhost/api/vacuum", { method: "POST" }),
    );
    expect(maintenance.status).toBe(403);

    const eventsResponse = await handler(new Request("http://localhost/api/events"));
    const events = (await eventsResponse.json()) as Record<string, unknown>;
    expect(events.available).toBe(false);

    const exportResponse = await handler(
      new Request("http://localhost/api/sessions/ses_v2/export?format=json"),
    );
    const doc = (await exportResponse.json()) as Record<string, any>;
    expect(doc.schemaVersion).toBe(1);
    expect(doc.vendor).toBe("opencode-v2");
    expect(doc.messages.length).toBe(2);
    expect(doc.subagents[0].session.id).toBe("ses_v2_sub");
    store.close?.();
    expect(createDefaultRegistry().list().length).toBeGreaterThanOrEqual(5);
  });
});
