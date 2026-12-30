import { createHash, randomUUID } from "node:crypto";
import { existsSync, readdirSync, statSync } from "node:fs";
import { join, normalize } from "node:path";
import { extname } from "node:path";

import type { JsonObject, Scope, SessionQuery } from "./types";

export const PUBLIC_DIR = join(import.meta.dir, "..", "..", "public");

export const corsHeaders: HeadersInit = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PATCH, PUT, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

export const allowedPartTypes = new Set([
  "text",
  "reasoning",
  "tool",
  "patch",
  "file",
  "attachment",
  "agent",
  "step-finish",
  "step-start",
  "snapshot",
  "compaction",
  "retry",
  "step",
  "control",
  "parse_error",
]);

export function listPlugins(): string[] {
  const pluginsDir = join(PUBLIC_DIR, "plugins");
  if (!existsSync(pluginsDir)) return [];
  return readdirSync(pluginsDir)
    .filter((name) => name.endsWith(".js"))
    .sort();
}

export function newId(prefix: string): string {
  return `${prefix}_${randomUUID().replace(/-/g, "")}`;
}

export function isPlaceholderTitle(title: string | null | undefined): boolean {
  const value = String(title ?? "").trim().toLowerCase();
  return (
    !value ||
    value === "untitled" ||
    value === "untitled session" ||
    value === "untitled conversation" ||
    value === "new session" ||
    value === "new chat"
  );
}

export function titleFromText(text: string | null | undefined, maxLength = 90): string | null {
  const line =
    String(text ?? "")
      .split(/\r?\n/)
      .map((part) => part.trim())
      .find((part) => part.length > 0) ?? "";
  if (!line) return null;
  if (line.length <= maxLength) return line;
  return `${line.slice(0, maxLength - 1).trimEnd()}…`;
}

export function importTagFor(importId: string, vendor?: string | null): string {
  const vendorSlug =
    String(vendor ?? "import")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 24) || "import";
  const suffix =
    importId
      .replace(/^import[_-]?/i, "")
      .replace(/[^a-zA-Z0-9]/g, "")
      .slice(0, 8)
      .toLowerCase() || "batch";
  return `import-${vendorSlug}-${suffix}`;
}

export function parseJSON(value: string | null): JsonObject | null {
  if (!value) return null;

  try {
    const parsed = JSON.parse(value) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as JsonObject;
    }
    if (Array.isArray(parsed)) return { value: parsed };
    return null;
  } catch {
    return null;
  }
}

export function parseJsonValue(value: string | null): unknown {
  if (!value) return null;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return null;
  }
}

export function getString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

export function getNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

export function isBase64ImageData(value: unknown): boolean {
  return typeof value === "string" && value.startsWith("data:image");
}

export function sanitizePartData(partData: JsonObject, partType: string): JsonObject {
  const sanitizedPartData: JsonObject = { ...partData };

  if (partType === "file") {
    const fileUrl = getString(sanitizedPartData.url);
    if (fileUrl && fileUrl.startsWith("data:image")) {
      sanitizedPartData.url = "[base64-image]";
      sanitizedPartData.hasImage = true;
    }
  }

  if (partType === "tool") {
    const state = sanitizedPartData.state;
    if (state && typeof state === "object" && !Array.isArray(state)) {
      const stateObject = state as JsonObject;
      const attachments = stateObject.attachments;

      if (Array.isArray(attachments)) {
        const hasBase64ImageAttachment = attachments.some((attachment) => {
          if (isBase64ImageData(attachment)) {
            return true;
          }

          if (attachment && typeof attachment === "object") {
            const attachmentObject = attachment as JsonObject;
            return (
              isBase64ImageData(attachmentObject.url) ||
              isBase64ImageData(attachmentObject.data) ||
              isBase64ImageData(attachmentObject.content)
            );
          }

          return false;
        });

        if (hasBase64ImageAttachment) {
          sanitizedPartData.state = {
            ...stateObject,
            attachments: [],
          };
          sanitizedPartData.hasAttachments = true;
        }
      }
    }
  }

  return sanitizedPartData;
}

export function extractPartImageDataUri(partData: JsonObject): string | null {
  const url = partData.url;
  if (typeof url === "string" && url.startsWith("data:image")) {
    return url;
  }
  const data = partData.data;
  if (typeof data === "string") {
    if (data.startsWith("data:image")) return data;
    const mime = getString(partData.mime) ?? getString(partData.mimeType);
    if (mime && mime.startsWith("image/")) return `data:${mime};base64,${data}`;
  }

  const state = partData.state;
  if (!state || typeof state !== "object" || Array.isArray(state)) {
    return null;
  }

  const attachments = (state as JsonObject).attachments;
  if (!Array.isArray(attachments)) {
    return null;
  }

  for (const attachment of attachments) {
    if (typeof attachment === "string" && attachment.startsWith("data:image")) {
      return attachment;
    }

    if (attachment && typeof attachment === "object" && !Array.isArray(attachment)) {
      const attachmentObject = attachment as JsonObject;
      const attachmentUrl =
        attachmentObject.url ?? attachmentObject.data ?? attachmentObject.content;
      if (typeof attachmentUrl === "string" && attachmentUrl.startsWith("data:image")) {
        return attachmentUrl;
      }
    }
  }

  return null;
}

export function dataUriToImage(dataUri: string): { data: Uint8Array; mime: string } | null {
  const match = dataUri.match(/^data:(image\/[^;]+);base64,([\s\S]+)$/);
  if (!match) return null;
  const mime = match[1];
  const base64Payload = match[2].replace(/\s+/g, "");
  try {
    const data = Buffer.from(base64Payload, "base64");
    if (!data.length) return null;
    return { data: new Uint8Array(data), mime };
  } catch {
    return null;
  }
}

export function getPagination(url: URL): { page: number; limit: number; offset: number } {
  const pageParam = Number(url.searchParams.get("page") ?? "1");
  const limitParam = Number(url.searchParams.get("limit") ?? "50");

  const page = Number.isFinite(pageParam) && pageParam > 0 ? Math.floor(pageParam) : 1;
  const limit =
    Number.isFinite(limitParam) && limitParam > 0 ? Math.min(Math.floor(limitParam), 200) : 50;

  return { page, limit, offset: (page - 1) * limit };
}

export function normalizeScope(raw: string | null): Scope {
  const value = (raw ?? "all").toLowerCase();
  return value === "user" || value === "assistant" ? value : "all";
}

export function sessionQueryFromUrl(url: URL): SessionQuery {
  const { page, limit, offset } = getPagination(url);
  const q = (url.searchParams.get("q") ?? "").trim();
  const scope = normalizeScope(url.searchParams.get("scope"));
  return { page, limit, offset, q, scope };
}

export function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...corsHeaders,
      "Content-Type": "application/json; charset=utf-8",
    },
  });
}

export function withCors(response: Response): Response {
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(corsHeaders)) {
    headers.set(key, value);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export function notFound(message = "Not found"): Response {
  return json({ error: message }, 404);
}

export function badRequest(message: string): Response {
  return json({ error: message }, 400);
}

export function forbidden(message: string): Response {
  return json({ error: message }, 403);
}

export async function serveStatic(pathname: string): Promise<Response> {
  if (pathname.startsWith("/api/")) return notFound();
  const relativePath = pathname === "/" ? "index.html" : pathname.slice(1);
  const safePath = normalize(relativePath).replace(/^\.{2}(\/|\\|$)/, "");
  const filePath = join(PUBLIC_DIR, safePath);

  if (!filePath.startsWith(PUBLIC_DIR)) {
    return notFound();
  }

  if (!existsSync(filePath) || !statSync(filePath).isFile()) {
    const looksLikeAsset = extname(safePath).length > 0;
    if (looksLikeAsset) return notFound();
    const indexPath = join(PUBLIC_DIR, "index.html");
    if (!existsSync(indexPath)) return notFound();
    const indexFile = Bun.file(indexPath);
    return withCors(
      new Response(indexFile, {
        headers: {
          "Content-Type": "text/html; charset=utf-8",
        },
      }),
    );
  }

  const file = Bun.file(filePath);

  if (extname(filePath) === ".html") {
    return withCors(
      new Response(file, {
        headers: {
          "Content-Type": "text/html; charset=utf-8",
        },
      }),
    );
  }

  return withCors(new Response(file));
}

export function slugify(value: string): string {
  const slug = String(value ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return slug || "session";
}

export function stringifyValue(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

export function toJsonText(value: unknown): string | null {
  if (typeof value === "string") return value;
  if (value !== null && typeof value === "object") return JSON.stringify(value);
  return null;
}

export function pathBasename(path: string): string {
  const clean = String(path ?? "").trim();
  if (!clean) return "Unknown";
  const parts = clean.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] || "Unknown";
}

export function parseTimestamp(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "number" && Number.isFinite(value)) {
    if (value <= 0) return null;
    return value < 1e11 ? Math.round(value * 1000) : value;
  }
  if (typeof value === "string") {
    const asNumber = Number(value);
    if (Number.isFinite(asNumber) && asNumber > 0) {
      return asNumber < 1e11 ? Math.round(asNumber * 1000) : asNumber;
    }
    const normalized =
      value.includes(" ") && !value.includes("T") ? value.replace(" ", "T") : value;
    const parsed = Date.parse(normalized);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
    const parsed2 = Date.parse(value);
    if (Number.isFinite(parsed2) && parsed2 > 0) return parsed2;
  }
  return null;
}

export function extractToolOutput(state: unknown): unknown {
  if (!state || typeof state !== "object" || Array.isArray(state)) return undefined;
  const stateObject = state as JsonObject;
  if (stateObject.output !== undefined && stateObject.output !== null) return stateObject.output;
  const content = stateObject.content;
  if (Array.isArray(content)) {
    const texts = content
      .map((item) => {
        if (typeof item === "string") return item;
        if (item && typeof item === "object") {
          const obj = item as JsonObject;
          if (typeof obj.text === "string") return obj.text;
          if (typeof obj.content === "string") return obj.content;
        }
        return null;
      })
      .filter((item): item is string => typeof item === "string");
    if (texts.length) return texts.join("\n");
  }
  if (typeof content === "string") return content;
  return undefined;
}

export function mapUnknownPart(partData: JsonObject, partType: string): JsonObject {
  return sanitizePartData(partData, partType);
}

export function toIsoUtc(value: number | string | null | undefined): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed) && parsed > 0) return new Date(parsed).toISOString();
    const asNum = Number(value);
    if (Number.isFinite(asNum) && asNum > 0) {
      return new Date(asNum < 1e11 ? Math.round(asNum * 1000) : asNum).toISOString();
    }
    return null;
  }
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    return new Date(value < 1e11 ? Math.round(value * 1000) : value).toISOString();
  }
  return null;
}

export function sha256Hex(data: Uint8Array | string): string {
  return createHash("sha256").update(data).digest("hex");
}

const MIME_TO_EXT: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/svg+xml": "svg",
  "application/pdf": "pdf",
  "text/plain": "txt",
  "text/markdown": "md",
  "application/json": "json",
  "application/octet-stream": "bin",
};

export function extFromMime(mime: string | null | undefined, fallbackName?: string | null): string {
  if (mime) {
    const normalized = mime.split(";")[0].trim().toLowerCase();
    const mapped = MIME_TO_EXT[normalized];
    if (mapped) return mapped;
  }
  if (fallbackName) {
    const dot = fallbackName.lastIndexOf(".");
    if (dot >= 0 && dot < fallbackName.length - 1) {
      const ext = fallbackName.slice(dot + 1).toLowerCase().replace(/[^a-z0-9]/g, "");
      if (ext && ext.length <= 10) return ext;
    }
  }
  return "bin";
}

export function isSafeRelativePath(entryPath: string): boolean {
  if (!entryPath || typeof entryPath !== "string") return false;
  if (entryPath.includes("\0") || entryPath.startsWith("/") || entryPath.startsWith("\\")) {
    return false;
  }
  if (/^[a-zA-Z]:/.test(entryPath)) return false;
  const parts = entryPath.split(/[\\/]/);
  return parts.every((part) => part !== ".." && part !== ".");
}

/**
 * Yield control back to the event loop so long-running background jobs do not
 * starve HTTP requests, SSE streams, or the UI. Bun's SQLite driver is
 * synchronous, so jobs processing large databases must periodically await
 * this helper between bounded batches.
 */
export function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}
