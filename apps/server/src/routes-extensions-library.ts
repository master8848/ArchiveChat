/**
 * routes-extensions-library.ts
 *
 * What is in this file:
 * - Session metadata route handler (`handleMetadata`): GET/PATCH session
 *   metadata, tags, trash/restore/purge actions.
 * - Preference and tag route handler (`handleTagRoutes`): GET/PUT UI
 *   preferences plus tag create/update/delete endpoints.
 * - Library route handler (`handleLibraryRoutes`): library stats/search,
 *   prune preview/run, project management, session/project mutations and
 *   asset/import/library helper endpoints.
 * - Saved list and smart list route handler (`handleListRoutes`).
 *
 * Each handler returns a Response for matching requests or null to let the
 * next route group try. Shared parsing/job helpers live in
 * routes-extensions-shared.ts.
 */

import {
  closeSync,
  existsSync,
  mkdtempSync,
  openSync,
  rmSync,
  statSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

import type { LibraryStore, SessionStore } from "./core/ports";
import { StoreError } from "./core/registry";
import type {
  ArchiveMark,
  ArchiveMarkKind,
  LibraryAnalytics,
  CleanupRules,
  JobRecord,
  LibraryPruneClass,
  LibraryPruneRequest,
  LibraryPruneScope,
  LibrarySearchRequest,
  LibrarySearchScope,
  LibrarySessionMetadata,
  LibraryTaskHooks,
  JsonObject,
  MbsksaccProfile,
  SessionLifecycle,
} from "./core/types";
import { badRequest, forbidden, json, notFound, slugify } from "./core/util";
import { createExporter } from "./core/export";
import type { JobContext, JobManager } from "./jobs/service";
import type { ArchiveManager } from "./library/archive-service";
import { VendorImportService } from "./library/vendor-import-service";
import type { SourceHub } from "./library/source-hub";
import { openApiHandler } from "./docs/openapi";
import { buildStandaloneHtml } from "./standalone";
import { exportStoreStreaming, streamExportedFile } from "./export/streaming-export";
import { validateListName } from "@archive-chat/shared/validation";
import {
  isArchiveListId,
  normalizeSavedListItemKind,
} from "@archive-chat/shared/archive";
import {
  ACCENT_COLOR_VALUES,
  THEME_PRESET_VALUES,
} from "@archive-chat/shared/appearance";
import type {
  ExtensionContext,
  JsonBody,
} from "./routes-extensions-shared";
import {
  PRUNE_CLASSES,
  enqueueKnownJob,
  findActiveJob,
  metadataFallback,
  normalizeTokens,
  parsePruneClasses,
  parsePruneScope,
  readJson,
  resolveLogicalId,
  stringList,
} from "./routes-extensions-shared";

type ArchiveAndAnalyticsLibrary = LibraryStore & {
  listArchiveMarks?: () => Promise<ArchiveMark[]>;
  setArchiveMark?: (
    kind: ArchiveMarkKind,
    ref: string,
    archived: boolean,
  ) => Promise<ArchiveMark[]>;
  getAnalytics?: (range?: { from?: string; to?: string }) => Promise<LibraryAnalytics>;
  mergeAnalyticsProviders?: (
    providers: string[],
    name?: string,
  ) => Promise<import("./core/types").LibraryAnalyticsProviderGroup[]>;
  unmergeAnalyticsProviders?: (options?: {
    providers?: string[];
    name?: string;
  }) => Promise<import("./core/types").LibraryAnalyticsProviderGroup[]>;
};

export async function handleMetadata(
  req: Request,
  url: URL,
  pathname: string,
  ctx: ExtensionContext,
): Promise<Response | null> {
  const match = pathname.match(/^\/api\/sessions\/([^/]+)\/(metadata|tags|trash|restore|purge)$/);
  if (!match) return null;
  const library = ctx.library;
  if (!library) return forbidden("Library is not available");
  const sessionId = decodeURIComponent(match[1]);
  const action = match[2];
  const method = req.method.toUpperCase();
  const logicalId = await resolveLogicalId(ctx.sourceHub, url, sessionId);
  if (action === "metadata") {
    if (method === "GET") {
      const meta = library.getSessionMetadata
        ? await library.getSessionMetadata(logicalId)
        : null;
      return json({ metadata: meta ?? metadataFallback(logicalId), logicalSessionId: logicalId });
    }
    if (method === "PATCH" || method === "PUT" || method === "POST") {
      const body = (await readJson(req)) ?? {};
      if (!library.updateSessionFlags) return forbidden("Library metadata updates not supported");
      const flags: Parameters<NonNullable<LibraryStore["updateSessionFlags"]>>[1] = {};
      if (typeof body.starred === "boolean") flags.starred = body.starred;
      if (typeof body.pinned === "boolean") flags.pinned = body.pinned;
      if (typeof body.hidden === "boolean") flags.hidden = body.hidden;
      if (typeof body.archived === "boolean") {
        (flags as Record<string, unknown>).archived = body.archived;
      }
      if (typeof body.trashed === "boolean") flags.trashed = body.trashed;
      if (typeof body.lifecycle === "string") flags.lifecycle = body.lifecycle as SessionLifecycle;
      if (typeof body.note === "string" || body.note === null) flags.note = body.note as string | null;
      if (body.provenance && typeof body.provenance === "object" && !Array.isArray(body.provenance)) {
        flags.provenance = body.provenance as Record<string, never>;
      }
      let metadata = await library.updateSessionFlags(logicalId, flags);
      if (Array.isArray(body.tags) && library.setSessionTags) {
        await library.setSessionTags(
          logicalId,
          body.tags.filter((tag): tag is string => typeof tag === "string"),
        );
        metadata = (await library.getSessionMetadata?.(logicalId)) ?? metadata;
      }
      return json({ metadata, logicalSessionId: logicalId });
    }
    return null;
  }
  if (action === "tags") {
    if (method === "GET") {
      const meta = library.getSessionMetadata ? await library.getSessionMetadata(logicalId) : null;
      return json({ tags: meta?.tags ?? [], logicalSessionId: logicalId });
    }
    if (method === "POST" || method === "PUT" || method === "PATCH") {
      if (!library.setSessionTags) return forbidden("Library tags not supported");
      const body = (await readJson(req)) ?? {};
      const tagNames = Array.isArray(body.tags)
        ? body.tags.filter((tag): tag is string => typeof tag === "string")
        : typeof body.tag === "string"
          ? [body.tag]
          : [];
      const tags = await library.setSessionTags(logicalId, tagNames);
      return json({ tags, logicalSessionId: logicalId });
    }
    return null;
  }
  if (method !== "POST") return null;
  if (!library.updateSessionFlags) return forbidden("Library metadata updates not supported");
  if (action === "trash") {
    const metadata = await library.updateSessionFlags(logicalId, { trashed: true });
    return json({ metadata, logicalSessionId: logicalId });
  }
  if (action === "restore") {
    const existing = library.getSessionMetadata ? await library.getSessionMetadata(logicalId) : null;
    if (existing?.lifecycle === "purged") {
      return json({ error: "Purged sessions cannot be restored" }, 410);
    }
    const metadata = await library.updateSessionFlags(logicalId, {
      trashed: false,
      hidden: false,
      lifecycle: "imported",
    });
    return json({ metadata, logicalSessionId: logicalId });
  }
  if (action === "purge") {
    const metadata = await library.updateSessionFlags(logicalId, { lifecycle: "purged" });
    return json({ metadata, logicalSessionId: logicalId, purged: true });
  }
  return null;
}

export async function handleTagRoutes(
  req: Request,
  pathname: string,
  ctx: ExtensionContext,
): Promise<Response | null> {
  if (pathname === "/api/preferences") {
    if (!ctx.library) return forbidden("Library is not available");
    if (req.method === "GET") {
      let preferences: Record<string, unknown> = {};
      const raw = await ctx.library.getSetting("ui.preferences");
      if (raw) {
        try {
          const parsed = JSON.parse(raw) as unknown;
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            preferences = parsed as Record<string, unknown>;
          }
        } catch {
          preferences = {};
        }
      }
      return json({ preferences });
    }
    if (req.method === "PUT" || req.method === "POST" || req.method === "PATCH") {
      const body = (await readJson(req)) ?? {};
      const preferences: Record<string, unknown> = {};
      const existingRaw = await ctx.library.getSetting("ui.preferences");
      if (existingRaw) {
        try {
          const parsed = JSON.parse(existingRaw) as unknown;
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            Object.assign(preferences, parsed as Record<string, unknown>);
          }
        } catch {
          /* ignore corrupt stored preferences */
        }
      }
      if (body.theme === "light" || body.theme === "dark") {
        preferences.theme = body.theme;
      }
      if (
        typeof body.themePreset === "string" &&
        (THEME_PRESET_VALUES as readonly string[]).includes(body.themePreset)
      ) {
        preferences.themePreset = body.themePreset;
      }
      if (
        typeof body.accent === "string" &&
        (ACCENT_COLOR_VALUES as readonly string[]).includes(body.accent)
      ) {
        preferences.accent = body.accent;
      }
      if (
        typeof body.themeRadius === "string" &&
        ["sharp", "small", "medium", "large"].includes(body.themeRadius)
      ) {
        preferences.themeRadius = body.themeRadius;
      }
      if (body.railSide === "left" || body.railSide === "right") {
        preferences.railSide = body.railSide;
      }
      if (body.chatLayout === "stacked" || body.chatLayout === "aligned") {
        preferences.chatLayout = body.chatLayout;
      }
      if (
        body.shortcuts &&
        typeof body.shortcuts === "object" &&
        !Array.isArray(body.shortcuts) &&
        JSON.stringify(body.shortcuts).length <= 100_000
      ) {
        preferences.shortcuts = body.shortcuts;
      }
      if (typeof body.displayName === "string") {
        const name = body.displayName.trim().slice(0, 80);
        if (name) preferences.displayName = name;
        else delete preferences.displayName;
      }
      const isAvatarDataUrl = (value: unknown): value is string =>
        typeof value === "string" &&
        value.length <= 400_000 &&
        /^data:image\/(png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(value);
      if (body.avatarDataUrl === null || body.avatarDataUrl === "") {
        delete preferences.avatarDataUrl;
      } else if (isAvatarDataUrl(body.avatarDataUrl)) {
        preferences.avatarDataUrl = body.avatarDataUrl;
      }
      if (body.assistantAvatarDataUrl === null || body.assistantAvatarDataUrl === "") {
        delete preferences.assistantAvatarDataUrl;
      } else if (isAvatarDataUrl(body.assistantAvatarDataUrl)) {
        preferences.assistantAvatarDataUrl = body.assistantAvatarDataUrl;
      }
      if (body.providerLogos === null) {
        delete preferences.providerLogos;
      }
      if (
        body.providerLogos &&
        typeof body.providerLogos === "object" &&
        !Array.isArray(body.providerLogos)
      ) {
        const logos: Record<string, string> = {};
        for (const [key, value] of Object.entries(body.providerLogos as Record<string, unknown>)) {
          if (Object.keys(logos).length >= 20) break;
          if (key.length > 40 || !isAvatarDataUrl(value) || value.length > 200_000) continue;
          logos[key] = value;
        }
        if (Object.keys(logos).length > 0) preferences.providerLogos = logos;
      }
      await ctx.library.setSetting("ui.preferences", JSON.stringify(preferences));
      return json({ ok: true, preferences });
    }
  }
  if (pathname === "/api/tags") {
    if (!ctx.library?.listTags) return json({ tags: [] });
    if (req.method === "GET") return json({ tags: await ctx.library.listTags() });
    if (req.method === "POST") {
      if (!ctx.library.createTag) return forbidden("Tags not supported");
      const body = (await readJson(req)) ?? {};
      const name = typeof body.name === "string" ? body.name : "";
      if (!name.trim()) return badRequest("Tag name is required");
      const tag = await ctx.library.createTag(
        name,
        typeof body.color === "string" ? body.color : null,
      );
      return json({ ok: true, tag }, 201);
    }
  }
  const tagMatch = pathname.match(/^\/api\/tags\/([^/]+)$/);
  if (tagMatch && (req.method === "PATCH" || req.method === "PUT")) {
    if (!ctx.library?.updateTag) return forbidden("Tags not supported");
    const idOrName = decodeURIComponent(tagMatch[1]);
    const body = (await readJson(req)) ?? {};
    const patch: { name?: string; color?: string | null } = {};
    if (typeof body.name === "string") patch.name = body.name;
    if (typeof body.color === "string" || body.color === null) patch.color = body.color;
    try {
      const tag = await ctx.library.updateTag(idOrName, patch);
      if (!tag) return notFound("Tag not found");
      return json({ ok: true, tag });
    } catch (error) {
      return badRequest(error instanceof Error ? error.message : "Invalid tag update");
    }
  }
  if (tagMatch && req.method === "DELETE") {
    if (!ctx.library?.deleteTag) return forbidden("Tags not supported");
    const idOrName = decodeURIComponent(tagMatch[1]);
    const deleted = await ctx.library.deleteTag(idOrName);
    if (!deleted) return notFound("Tag not found");
    return json({ ok: true, idOrName });
  }
  return null;
}

export async function handleLibraryRoutes(
  req: Request,
  url: URL,
  pathname: string,
  ctx: ExtensionContext,
): Promise<Response | null> {
  const isLibrary = pathname.startsWith("/api/library/");
  if (!isLibrary) return null;
  const library = ctx.library;
  if (!library) return forbidden("Library is not available");
  const method = req.method.toUpperCase();

  if (isLibrary) {
    if (pathname === "/api/library/delete" && method === "POST") {
      const body = (await readJson(req)) ?? {};
      const rawScope =
        body.scope && typeof body.scope === "object" && !Array.isArray(body.scope)
          ? (body.scope as JsonBody)
          : body;
      const providers =
        stringList(rawScope.providers) ??
        stringList(rawScope.vendors) ??
        (typeof rawScope.provider === "string"
          ? [rawScope.provider]
          : typeof rawScope.vendor === "string"
            ? [rawScope.vendor]
            : []);
      const sessionIds =
        stringList(rawScope.sessionIds) ?? stringList(rawScope.logicalSessionIds) ?? [];
      const listId = typeof rawScope.listId === "string" ? rawScope.listId.trim() : "";
      const deleteChats = body.deleteChats !== false;
      if (providers.length) {
        const key = providers.join(",");
        const active = await findActiveJob(
          ctx,
          "delete-provider",
          (payload) =>
            (String(payload.provider ?? "") === providers[0] && providers.length === 1) ||
            (Array.isArray(payload.providers) &&
              (payload.providers as unknown[]).map(String).join(",") === key),
        );
        if (active) return json({ ok: true, job: active }, 202);
        const job = await enqueueKnownJob(
          ctx,
          "delete-provider",
          providers.length === 1 ? { provider: providers[0] } : { providers },
          { message: `Deleting provider data (${providers.join(", ")})` },
        );
        return json({ ok: true, job }, 202);
      }
      if (sessionIds.length) {
        const job = await enqueueKnownJob(
          ctx,
          "delete-sessions",
          { sessionIds },
          { message: `Deleting ${sessionIds.length} sessions` },
        );
        return json({ ok: true, job }, 202);
      }
      if (listId) {
        const job = await enqueueKnownJob(
          ctx,
          "delete-list",
          { listId, deleteChats },
          { message: deleteChats ? "Deleting list and its chats" : "Deleting list" },
        );
        return json({ ok: true, job }, 202);
      }
      return badRequest("Select a provider, listId, or sessionIds to delete");
    }
    if (pathname === "/api/library/providers/delete" && method === "POST") {
      const body = (await readJson(req)) ?? {};
      const providers =
        stringList(body.providers) ??
        stringList(body.vendors) ??
        (typeof body.provider === "string"
          ? [body.provider]
          : typeof body.vendor === "string"
            ? [body.vendor]
            : []);
      if (!providers.length) return badRequest("provider is required");
      const job = await enqueueKnownJob(
        ctx,
        "delete-provider",
        providers.length === 1 ? { provider: providers[0] } : { providers },
        { message: `Deleting provider data (${providers.join(", ")})` },
      );
      return json({ ok: true, job }, 202);
    }
    const providerDeleteMatch = pathname.match(/^\/api\/library\/providers\/([^/]+)(?:\/delete)?$/);
    if (providerDeleteMatch && (method === "POST" || method === "DELETE")) {
      const provider = decodeURIComponent(providerDeleteMatch[1]);
      const active = await findActiveJob(
        ctx,
        "delete-provider",
        (payload) =>
          String(payload.provider ?? "") === provider ||
          (Array.isArray(payload.providers) &&
            (payload.providers as unknown[]).map(String).includes(provider)),
      );
      if (active) return json({ ok: true, job: active }, 202);
      const job = await enqueueKnownJob(
        ctx,
        "delete-provider",
        { provider },
        { message: `Deleting provider data (${provider})` },
      );
      return json({ ok: true, job }, 202);
    }
    if (pathname === "/api/library/stats" && method === "GET") {
      const stats = await library.getStats();
      return json({ ok: true, stats });
    }

    if (pathname === "/api/library/archive" && method === "GET") {
      const lib = library as ArchiveAndAnalyticsLibrary;
      if (!lib.listArchiveMarks) return forbidden("Library archive marks are not supported");
      const marks = await lib.listArchiveMarks();
      const list = library.getArchiveList ? await library.getArchiveList() : null;
      return json({ marks, list });
    }
    if (pathname === "/api/library/archive" && method === "POST") {
      const lib = library as ArchiveAndAnalyticsLibrary;
      if (!lib.setArchiveMark) return forbidden("Library archive marks are not supported");
      const body = (await readJson(req)) ?? {};
      const kind = typeof body.kind === "string" ? body.kind.trim().toLowerCase() : "";
      const ref = typeof body.ref === "string" ? body.ref.trim() : "";
      if (kind !== "provider" && kind !== "folder" && kind !== "project") {
        return badRequest("kind must be one of provider, folder, project");
      }
      if (!ref) return badRequest("ref is required");
      const archived = typeof body.archived === "boolean" ? body.archived : true;
      try {
        const marks = await lib.setArchiveMark(kind as ArchiveMarkKind, ref, archived);
        const list = library.getArchiveList ? await library.getArchiveList() : null;
        return json({ marks, list });
      } catch (error) {
        return badRequest(error instanceof Error ? error.message : "Invalid archive mark");
      }
    }
    if (pathname === "/api/library/analytics" && method === "GET") {
      const lib = library as ArchiveAndAnalyticsLibrary;
      if (!lib.getAnalytics) return forbidden("Library analytics are not supported");
      const from = url.searchParams.get("from") ?? undefined;
      const to = url.searchParams.get("to") ?? undefined;
      const analytics = await lib.getAnalytics({ from, to });
      return json({ ok: true, ...analytics });
    }
    if (pathname === "/api/library/analytics/providers/merge" && method === "POST") {
      const lib = library as ArchiveAndAnalyticsLibrary;
      if (!lib.mergeAnalyticsProviders) {
        return forbidden("Library analytics provider grouping is not supported");
      }
      const body = (await readJson(req)) ?? {};
      const providers = stringList(body.providers) ?? [];
      if (providers.length === 0) return badRequest("providers is required");
      const name = typeof body.name === "string" ? body.name : undefined;
      try {
        const providerGroups = await lib.mergeAnalyticsProviders(providers, name);
        return json({ ok: true, providerGroups });
      } catch (error) {
        return badRequest(error instanceof Error ? error.message : "Invalid provider group");
      }
    }
    if (pathname === "/api/library/analytics/providers/unmerge" && method === "POST") {
      const lib = library as ArchiveAndAnalyticsLibrary;
      if (!lib.unmergeAnalyticsProviders) {
        return forbidden("Library analytics provider grouping is not supported");
      }
      const body = (await readJson(req)) ?? {};
      const providers = stringList(body.providers) ?? undefined;
      const name = typeof body.name === "string" ? body.name : undefined;
      const providerGroups = await lib.unmergeAnalyticsProviders({ providers, name });
      return json({ ok: true, providerGroups });
    }

    if (pathname === "/api/library/search" && method === "POST") {
      if (!library.searchLibrary) return forbidden("Library search is not supported");
      const body = (await readJson(req)) ?? {};
      const roleRaw = String(body.role ?? "").toLowerCase();
      const scopeRaw = String(body.scope ?? "").toLowerCase();
      const scopes = [
        ...(Array.isArray(body.scopes) ? body.scopes : []),
        ...(Array.isArray(body.roles) ? body.roles : []),
      ]
        .map((value) => String(value ?? "").toLowerCase())
        .filter((value): value is LibrarySearchScope =>
          ["user", "assistant", "tools", "thinking"].includes(value),
        );
      const roleScope =
        roleRaw === "user" ||
        roleRaw === "assistant" ||
        roleRaw === "tools" ||
        roleRaw === "thinking"
          ? (roleRaw as LibrarySearchScope)
          : scopeRaw === "user" ||
              scopeRaw === "assistant" ||
              scopeRaw === "tools" ||
              scopeRaw === "thinking"
            ? (scopeRaw as LibrarySearchScope)
            : undefined;
      const finalScopes = Array.from(new Set([...scopes, ...(roleScope ? [roleScope] : [])]));
      const pageRaw = Number(body.page ?? 1);
      const limitRaw = Number(body.limit ?? 50);
      const page = Number.isFinite(pageRaw) && pageRaw > 0 ? Math.floor(pageRaw) : 1;
      const limit =
        Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(200, Math.floor(limitRaw)) : 50;
      const request: LibrarySearchRequest = {
        q:
          typeof body.q === "string"
            ? body.q
            : typeof body.query === "string"
              ? body.query
              : typeof body.freeText === "string"
                ? body.freeText
                : "",
        ...(finalScopes.length ? { scopes: finalScopes } : {}),
        ...(scopeRaw === "all" || scopeRaw === "title" ? { scope: scopeRaw } : {}),
        ...(typeof body.provider === "string"
          ? { provider: body.provider }
          : Array.isArray(body.provider)
            ? { provider: body.provider.map(String) }
            : {}),
        ...(typeof body.vendor === "string"
          ? { vendor: body.vendor }
          : Array.isArray(body.vendor)
            ? { vendor: body.vendor.map(String) }
            : {}),
        ...(typeof body.projectId === "string" ? { projectId: body.projectId } : {}),
        ...(stringList(body.projectIds) ? { projectIds: stringList(body.projectIds) } : {}),
        ...(stringList(body.tags) ? { tags: stringList(body.tags) } : {}),
        ...(stringList(body.excludeTags) ? { excludeTags: stringList(body.excludeTags) } : {}),
        ...(stringList(body.lists) ? { lists: stringList(body.lists) } : {}),
        ...(stringList(body.listIds) ? { listIds: stringList(body.listIds) } : {}),
        ...(body.tagMatchMode === "all" || body.tagMatchMode === "any"
          ? { tagMatchMode: body.tagMatchMode }
          : {}),
        ...(body.before !== undefined ? { before: body.before as string | number } : {}),
        ...(body.after !== undefined ? { after: body.after as string | number } : {}),
        ...(typeof body.pinned === "boolean" ? { pinned: body.pinned } : {}),
        ...(typeof body.hasAssets === "boolean" ? { hasAssets: body.hasAssets } : {}),
        ...(typeof body.hasSubagent === "boolean" ? { hasSubagent: body.hasSubagent } : {}),
        ...(typeof body.includeHidden === "boolean" ? { includeHidden: body.includeHidden } : {}),
        ...(Array.isArray(body.tokens)
          ? {
              tokens: body.tokens.filter(
                (token): token is JsonBody =>
                  Boolean(token) && typeof token === "object" && !Array.isArray(token),
              ),
            }
          : {}),
        page,
        limit,
      };
      const result = await library.searchLibrary(request);
      return json({ ok: true, result });
    }

    if (pathname === "/api/library/prune" && method === "POST") {
      if (!library.pruneLibraryParts) return forbidden("Library pruning is not supported");
      const body = (await readJson(req)) ?? {};
      const request: LibraryPruneRequest = {
        classes: parsePruneClasses(body.classes, PRUNE_CLASSES),
        scope: parsePruneScope(body.scope),
        preview: body.preview === true,
      };
      const asyncRequested =
        !request.preview &&
        (body.async !== false || url.searchParams.get("async") === "1");
      if (!asyncRequested) {
        const result = await library.pruneLibraryParts(request);
        return json({ ok: true, result });
      }
      const payload = request as unknown as JsonObject;
      const active = await findActiveJob(
        ctx,
        "prune-parts",
        (existing) => JSON.stringify(existing) === JSON.stringify(payload),
      );
      if (active) return json({ ok: true, job: active }, 202);
      const label = request.classes?.join(", ") ?? "parts";
      const job = await enqueueKnownJob(ctx, "prune-parts", payload, {
        message: `Queued clearing ${label}`,
      });
      return json({ ok: true, job }, 202);
    }

    const messagePruneMatch = pathname.match(
      /^\/api\/library\/sessions\/([^/]+)\/messages\/([^/]+)\/prune$/,
    );
    if (messagePruneMatch && method === "POST") {
      if (!library.pruneLibraryParts) return forbidden("Library pruning is not supported");
      const sessionId = decodeURIComponent(messagePruneMatch[1]);
      const messageId = decodeURIComponent(messagePruneMatch[2]);
      const body = (await readJson(req)) ?? {};
      const request: LibraryPruneRequest = {
        classes: parsePruneClasses(body.classes, ["thinking", "tool_call", "tool_output"]),
        scope: { sessionIds: [sessionId], messageIds: [messageId] } as LibraryPruneScope,
        preview: body.preview === true,
      };
      const asyncRequested =
        !request.preview &&
        (body.async !== false || url.searchParams.get("async") === "1");
      if (!asyncRequested) {
        const result = await library.pruneLibraryParts(request);
        return json({ ok: true, result });
      }
      const payload = request as unknown as JsonObject;
      const active = await findActiveJob(
        ctx,
        "prune-parts",
        (existing) => JSON.stringify(existing) === JSON.stringify(payload),
      );
      if (active) return json({ ok: true, job: active }, 202);
      const job = await enqueueKnownJob(ctx, "prune-parts", payload, {
        message: "Queued clearing message blocks",
      });
      return json({ ok: true, job }, 202);
    }

    const messageDeleteMatch = pathname.match(
      /^\/api\/library\/sessions\/([^/]+)\/messages\/([^/]+)$/,
    );
    if (messageDeleteMatch && method === "DELETE") {
      if (!library.deleteLibraryMessage) return forbidden("Library message delete is not supported");
      const sessionId = decodeURIComponent(messageDeleteMatch[1]);
      const messageId = decodeURIComponent(messageDeleteMatch[2]);
      if (url.searchParams.get("sync") === "1") {
        const result = await library.deleteLibraryMessage(sessionId, messageId);
        return json({ ok: true, sessionId, messageId, result });
      }
      const payload = { sessionId, messageId } as JsonObject;
      const active = await findActiveJob(
        ctx,
        "delete-message",
        (existing) =>
          String(existing.sessionId ?? "") === sessionId &&
          String(existing.messageId ?? "") === messageId,
      );
      if (active) return json({ ok: true, job: active }, 202);
      const job = await enqueueKnownJob(ctx, "delete-message", payload, {
        message: "Queued message delete",
      });
      return json({ ok: true, sessionId, messageId, job }, 202);
    }

    const sessionMatch = pathname.match(/^\/api\/library\/sessions\/([^/]+)$/);
    if (sessionMatch) {
      const sessionId = decodeURIComponent(sessionMatch[1]);
      if (method === "PATCH" || method === "PUT") {
        const body = (await readJson(req)) ?? {};
        let result: Record<string, unknown> = {};
        if (body.title !== undefined) {
          if (typeof body.title !== "string" || !body.title.trim()) {
            return badRequest("Title is required");
          }
          if (!library.renameSessionTitle) return forbidden("Session rename is not supported");
          result = { ...result, ...(await library.renameSessionTitle(sessionId, body.title.trim())) };
        }
        if (
          body.projectId !== undefined ||
          body.projectName !== undefined ||
          body.worktree !== undefined
        ) {
          if (!library.moveSessionProject) return forbidden("Session move is not supported");
          const projectId =
            typeof body.projectId === "string" && body.projectId.trim()
              ? body.projectId.trim()
              : undefined;
          const projectName =
            typeof body.projectName === "string" && body.projectName.trim()
              ? body.projectName.trim()
              : undefined;
          const worktree =
            typeof body.worktree === "string" && body.worktree.trim()
              ? body.worktree.trim()
              : undefined;
          if (!projectId && !projectName) {
            return badRequest("projectId or projectName is required");
          }
          result = {
            ...result,
            ...(await library.moveSessionProject(sessionId, {
              ...(projectId ? { projectId } : {}),
              ...(projectName ? { projectName } : {}),
              ...(worktree ? { worktree } : {}),
            })),
          };
        }
        return json({ ok: true, sessionId, result });
      }
      if (method === "DELETE") {
        if (!library.deleteLibrarySession) return forbidden("Session delete is not supported");
        if (url.searchParams.get("sync") === "1") {
          const result = await library.deleteLibrarySession(sessionId);
          if (!result.deleted) {
            return json({ ok: true, sessionId, alreadyDeleted: true, result });
          }
          return json({ ok: true, sessionId, result });
        }
        const exists = library.hasSessionKey
          ? await library.hasSessionKey(sessionId).catch(() => false)
          : Boolean(await library.getSession(sessionId).catch(() => null));
        if (!exists) {
          const active = await findActiveJob(
            ctx,
            "delete-session",
            (payload) => String(payload.sessionId ?? "") === sessionId,
          );
          if (active) return json({ ok: true, sessionId, job: active }, 202);
          return json({
            ok: true,
            sessionId,
            alreadyDeleted: true,
            result: { deleted: 0, sessionId: null },
          });
        }
        const active = await findActiveJob(
          ctx,
          "delete-session",
          (payload) => String(payload.sessionId ?? "") === sessionId,
        );
        if (active) return json({ ok: true, sessionId, job: active }, 202);
        const job = await enqueueKnownJob(ctx, "delete-session", { sessionId }, {
          total: 1,
          message: "Queued chat delete",
        });
        return json({ ok: true, sessionId, job }, 202);
      }
    }

    if (pathname === "/api/library/projects" && method === "POST") {
      if (!library.createLibraryProject) return forbidden("Project creation is not supported");
      const body = (await readJson(req)) ?? {};
      if (typeof body.name !== "string" || !body.name.trim()) {
        return badRequest("Project name is required");
      }
      const rawParentId =
        body.parentId !== undefined ? body.parentId : body.parent_id !== undefined ? body.parent_id : null;
      const parentId =
        typeof rawParentId === "string" && rawParentId.trim() ? rawParentId.trim() : null;
      const source = typeof body.source === "string" && body.source.trim() ? body.source.trim() : null;
      const worktree = typeof body.worktree === "string" ? body.worktree : undefined;
      try {
        const project = await library.createLibraryProject({
          name: body.name,
          parentId,
          worktree,
          source,
        });
        return json({ ok: true, project }, 201);
      } catch (error) {
        return badRequest((error as Error).message);
      }
    }

    const projectMatch = pathname.match(/^\/api\/library\/projects\/([^/]+)$/);
    if (projectMatch && method === "DELETE") {
      if (!library.deleteLibraryProject) return forbidden("Project delete is not supported");
      const projectId = decodeURIComponent(projectMatch[1]);
      const body = (await readJson(req)) ?? {};
      const rawMode = body.mode ?? url.searchParams.get("mode") ?? "delete";
      const mode = rawMode === "move" ? "move" : "delete";
      const rawMoveTo =
        body.moveToProjectId ?? body.parentId ?? url.searchParams.get("moveToProjectId");
      const moveToProjectId =
        typeof rawMoveTo === "string" && rawMoveTo.trim() ? rawMoveTo.trim() : null;
      const source =
        typeof body.source === "string" && body.source.trim() ? body.source.trim() : null;
      try {
        const result = await library.deleteLibraryProject(projectId, {
          mode,
          moveToProjectId,
          source,
        });
        if (!result) return notFound("Project not found");
        return json({ ok: true, projectId, result });
      } catch (error) {
        return badRequest((error as Error).message);
      }
    }
    if (projectMatch && (method === "PATCH" || method === "PUT")) {
      const projectId = decodeURIComponent(projectMatch[1]);
      const body = (await readJson(req)) ?? {};
      const name = typeof body.name === "string" ? body.name.trim() : undefined;
      const hasParent =
        Object.prototype.hasOwnProperty.call(body, "parentId") ||
        Object.prototype.hasOwnProperty.call(body, "parent_id");
      const rawParentId = hasParent
        ? body.parentId !== undefined
          ? body.parentId
          : body.parent_id
        : undefined;
      const parentId =
        typeof rawParentId === "string" && rawParentId.trim() ? rawParentId.trim() : null;
      if (library.updateLibraryProject) {
        if (name !== undefined && !name) return badRequest("Project name is required");
        if (name === undefined && !hasParent) return badRequest("Project name is required");
        try {
          const project = await library.updateLibraryProject(projectId, {
            ...(name !== undefined ? { name } : {}),
            ...(hasParent ? { parentId } : {}),
          });
          if (!project) return notFound("Project not found");
          return json({ ok: true, projectId, project });
        } catch (error) {
          return badRequest((error as Error).message);
        }
      }
      if (!library.renameProject) return forbidden("Project rename is not supported");
      if (name === undefined || !name) return badRequest("Project name is required");
      const result = await library.renameProject(projectId, name);
      return json({ ok: true, projectId, result });
    }
    return null;
  }

  return null;
}

export async function handleListRoutes(
  req: Request,
  url: URL,
  pathname: string,
  ctx: ExtensionContext,
): Promise<Response | null> {
  const isLists = pathname === "/api/lists" || pathname.startsWith("/api/lists/");
  const isSmart = pathname === "/api/smart-lists" || pathname.startsWith("/api/smart-lists/");
  if (!isLists && !isSmart) return null;
  const library = ctx.library;
  if (!library) return forbidden("Library is not available");
  const method = req.method.toUpperCase();
  try {
    if (pathname === "/api/lists") {
      if (method === "GET") {
        const lists = library.listSavedLists ? await library.listSavedLists() : [];
        return json({ lists });
      }
      if (method === "POST") {
        if (!library.createSavedList) return forbidden("Saved lists are not supported");
        const body = (await readJson(req)) ?? {};
        const parsedName = validateListName(body.name);
        if (!parsedName.ok) return badRequest("List name is required");
        const name = parsedName.value;
        const parentId =
          body.parentId === null
            ? null
            : typeof body.parentId === "string"
              ? body.parentId.trim() || null
              : undefined;
        const list = await library.createSavedList({
          name,
          pinned: body.pinned === true,
          ...(parentId !== undefined ? { parentId } : {}),
        });
        return json({ list }, 201);
      }
      return null;
    }
    const listItemMatch = pathname.match(/^\/api\/lists\/([^/]+)\/items(?:\/([^/]+))?$/);
    if (listItemMatch) {
      const listId = decodeURIComponent(listItemMatch[1]);
      const itemId = listItemMatch[2] ? decodeURIComponent(listItemMatch[2]) : null;
      if (!itemId && method === "POST") {
        if (!library.addSavedListItem) return forbidden("Saved list items are not supported");
        const body = (await readJson(req)) ?? {};
        const chatId = typeof body.chatId === "string" ? body.chatId.trim() : "";
        if (!chatId) return badRequest("chatId is required");
        const kind = isArchiveListId(listId)
          ? normalizeSavedListItemKind(body.kind)
          : normalizeSavedListItemKind(body.kind) === "message"
            ? "message"
            : "chat";
        const item = await library.addSavedListItem(listId, {
          kind,
          chatId,
          messageId: typeof body.messageId === "string" ? body.messageId : null,
          label: typeof body.label === "string" ? body.label : chatId,
        });
        if (!item) return notFound("List not found");
        return json({ item }, 201);
      }
      if (itemId && method === "DELETE") {
        if (!library.removeSavedListItem) return forbidden("Saved list items are not supported");
        const removed = await library.removeSavedListItem(listId, itemId);
        if (!removed) return notFound("List item not found");
        return json({ ok: true });
      }
      return null;
    }
    const listMatch = pathname.match(/^\/api\/lists\/([^/]+)$/);
    if (listMatch) {
      const listId = decodeURIComponent(listMatch[1]);
      if (method === "GET") {
        const direct = library.getArchiveList && isArchiveListId(listId)
          ? await library.getArchiveList()
          : library.getSavedList
            ? await library.getSavedList(listId)
            : (await (library.listSavedLists ? library.listSavedLists() : [])).find(
                (list) => list.id === listId,
              ) ?? null;
        if (!direct) return notFound("List not found");
        return json({ list: direct });
      }
      if (method === "PATCH" || method === "PUT") {
        if (!library.updateSavedList) return forbidden("Saved lists are not supported");
        const body = (await readJson(req)) ?? {};
        const patch: { name?: string; pinned?: boolean; parentId?: string | null } = {};
        if (typeof body.name === "string") patch.name = body.name;
        if (typeof body.pinned === "boolean") patch.pinned = body.pinned;
        if (body.parentId === null) patch.parentId = null;
        else if (typeof body.parentId === "string") {
          patch.parentId = body.parentId.trim() || null;
        }
        const list = await library.updateSavedList(listId, patch);
        if (!list) return notFound("List not found");
        return json({ list });
      }
      if (method === "DELETE") {
        if (!library.deleteSavedList) return forbidden("Saved lists are not supported");
        const body = (await readJson(req)) ?? {};
        const mode = String(body.mode ?? url.searchParams.get("mode") ?? "").toLowerCase();
        const deleteChats =
          body.deleteChats === true ||
          url.searchParams.get("deleteChats") === "1" ||
          url.searchParams.get("deleteChats") === "true" ||
          mode === "delete-chats" ||
          mode === "deletechats" ||
          mode === "cascade";
        const lists = library.listSavedLists ? await library.listSavedLists() : [];
        const existing = lists.find((list) => list.id === listId);
        if (!existing) return notFound("List not found");
        if (deleteChats) {
          const active = await findActiveJob(
            ctx,
            "delete-list",
            (payload) =>
              String(payload.listId ?? "") === listId && payload.deleteChats === true,
          );
          if (active) return json({ ok: true, listId, job: active }, 202);
          const job = await enqueueKnownJob(
            ctx,
            "delete-list",
            { listId, deleteChats: true },
            { message: `Deleting list "${existing.name}" and its chats` },
          );
          return json({ ok: true, listId, deleteChats: true, job }, 202);
        }
        const deleted = await library.deleteSavedList(listId);
        if (!deleted) return notFound("List not found");
        return json({ ok: true, listId, deleteChats: false });
      }
      return null;
    }
    if (pathname === "/api/smart-lists") {
      if (method === "GET") {
        const smartLists = library.listSmartLists ? await library.listSmartLists() : [];
        return json({ smartLists });
      }
      if (method === "POST") {
        if (!library.createSmartList) return forbidden("Smart lists are not supported");
        const body = (await readJson(req)) ?? {};
        const parsedName = validateListName(body.name);
        if (!parsedName.ok) return badRequest("Smart list name is required");
        const name = parsedName.value;
        const smartList = await library.createSmartList({
          name,
          pinned: body.pinned === true,
          tokens: normalizeTokens(body.tokens),
          freeText: typeof body.freeText === "string" ? body.freeText : "",
          includeCold: body.includeCold === true,
          tagMatchMode: body.tagMatchMode === "any" ? "any" : "all",
        });
        return json({ smartList }, 201);
      }
      return null;
    }
    const smartRunMatch = pathname.match(/^\/api\/smart-lists\/([^/]+)\/run$/);
    if (smartRunMatch && method === "POST") {
      if (!library.searchLibrary) return forbidden("Library search is not supported");
      const id = decodeURIComponent(smartRunMatch[1]);
      const smartLists = library.listSmartLists ? await library.listSmartLists() : [];
      const smartList = smartLists.find((item) => item.id === id);
      if (!smartList) return notFound("Smart list not found");
      const body = (await readJson(req)) ?? {};
      const pageRaw = Number(body.page ?? 1);
      const limitRaw = Number(body.limit ?? 200);
      const result = await library.searchLibrary({
        q: smartList.freeText ?? "",
        tokens: smartList.tokens,
        tagMatchMode: smartList.tagMatchMode,
        scope: "all",
        page: Number.isFinite(pageRaw) && pageRaw > 0 ? Math.floor(pageRaw) : 1,
        limit:
          Number.isFinite(limitRaw) && limitRaw > 0
            ? Math.min(200, Math.floor(limitRaw))
            : 200,
      });
      return json({ ok: true, smartList, result });
    }
    const smartMatch = pathname.match(/^\/api\/smart-lists\/([^/]+)$/);
    if (smartMatch) {
      const id = decodeURIComponent(smartMatch[1]);
      if (method === "PATCH" || method === "PUT") {
        if (!library.updateSmartList) return forbidden("Smart lists are not supported");
        const body = (await readJson(req)) ?? {};
        const patch: {
          name?: string;
          pinned?: boolean;
          tokens?: JsonBody[];
          freeText?: string;
          includeCold?: boolean;
          tagMatchMode?: "all" | "any";
        } = {};
        if (typeof body.name === "string") patch.name = body.name;
        if (typeof body.pinned === "boolean") patch.pinned = body.pinned;
        if (Array.isArray(body.tokens)) patch.tokens = normalizeTokens(body.tokens);
        if (typeof body.freeText === "string") patch.freeText = body.freeText;
        if (typeof body.includeCold === "boolean") patch.includeCold = body.includeCold;
        if (body.tagMatchMode === "any" || body.tagMatchMode === "all") {
          patch.tagMatchMode = body.tagMatchMode;
        }
        const smartList = await library.updateSmartList(id, patch);
        if (!smartList) return notFound("Smart list not found");
        return json({ smartList });
      }
      if (method === "DELETE") {
        if (!library.deleteSmartList) return forbidden("Smart lists are not supported");
        const deleted = await library.deleteSmartList(id);
        if (!deleted) return notFound("Smart list not found");
        return json({ ok: true });
      }
      return null;
    }
    return null;
  } catch (error) {
    if (error instanceof StoreError) throw error;
    return badRequest(error instanceof Error ? error.message : "Invalid list request");
  }
}
