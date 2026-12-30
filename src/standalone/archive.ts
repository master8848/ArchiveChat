import { Uint8ArrayReader, Uint8ArrayWriter, ZipReader } from "@zip.js/zip.js";
import { XzReadableStream } from "xz-decompress";

export type JsonRecord = Record<string, unknown>;

const decoder = new TextDecoder("utf-8");

function decodeUtf8(bytes: Uint8Array): string {
  return decoder.decode(bytes);
}

function parseJsonl(text: string): JsonRecord[] {
  const records: JsonRecord[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      const parsed = JSON.parse(line) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        records.push(parsed as JsonRecord);
      }
    } catch {
      records.push({
        type: "message",
        id: `quarantine-${records.length}`,
        role: "system",
        kind: "parse_error",
        parts: [{ type: "parse_error", text: "Record could not be parsed" }],
      });
    }
  }
  return records;
}

function safePath(path: string): string {
  const normalized = path.replace(/\\/g, "/").replace(/^\.\//, "");
  if (!normalized || normalized.startsWith("/") || normalized.split("/").includes("..")) {
    throw new Error(`Unsafe archive entry path: ${path}`);
  }
  return normalized;
}

async function unzipEntries(bytes: Uint8Array): Promise<Map<string, Uint8Array>> {
  const reader = new ZipReader(new Uint8ArrayReader(bytes));
  const entries = new Map<string, Uint8Array>();
  try {
    const list = await reader.getEntries();
    for (const entry of list) {
      if (entry.directory) continue;
      const path = safePath(entry.filename);
      if (!("getData" in entry)) continue;
      const data = await entry.getData(new Uint8ArrayWriter());
      entries.set(path, data);
    }
  } finally {
    await reader.close();
  }
  return entries;
}

function parseTar(bytes: Uint8Array): Map<string, Uint8Array> {
  const entries = new Map<string, Uint8Array>();
  let offset = 0;
  while (offset + 512 <= bytes.length) {
    const header = bytes.subarray(offset, offset + 512);
    let empty = true;
    for (const byte of header) {
      if (byte !== 0) {
        empty = false;
        break;
      }
    }
    if (empty) break;
    const name = decodeUtf8(header.subarray(0, 100)).replace(/\0.*$/, "");
    const prefix = decodeUtf8(header.subarray(345, 500)).replace(/\0.*$/, "");
    const sizeRaw = decodeUtf8(header.subarray(124, 136)).replace(/\0.*$/, "").trim();
    const size = Number.parseInt(sizeRaw || "0", 8);
    const type = String.fromCharCode(header[156] || 0x30);
    const full = prefix ? `${prefix}/${name}` : name;
    if (!Number.isFinite(size) || size < 0) {
      throw new Error(`Invalid tar entry size for ${full}`);
    }
    offset += 512;
    if (type === "0" || type === "") {
      if (offset + size > bytes.length) {
        throw new Error(`Truncated tar entry: ${full}`);
      }
      entries.set(safePath(full), bytes.slice(offset, offset + size));
    }
    offset += Math.ceil(size / 512) * 512;
  }
  return entries;
}

async function untarXz(bytes: Uint8Array): Promise<Map<string, Uint8Array>> {
  const body = new Response(bytes as unknown as BodyInit).body;
  if (!body) throw new Error("Unable to read archive stream");
  const stream = new XzReadableStream(body);
  const tarBytes = new Uint8Array(await new Response(stream).arrayBuffer());
  return parseTar(tarBytes);
}

async function unpackArchive(bytes: Uint8Array): Promise<Map<string, Uint8Array>> {
  if (bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b) {
    return unzipEntries(bytes);
  }
  if (bytes.length >= 6 && bytes[0] === 0xfd && bytes[1] === 0x37 && bytes[2] === 0x7a) {
    return untarXz(bytes);
  }
  throw new Error("Unsupported .mbsksacc archive format (expected ZIP or tar.xz)");
}

export type ArchiveSession = {
  session: JsonRecord;
  messages: JsonRecord[];
  events: JsonRecord[];
};

export type ArchiveAsset = {
  data: Uint8Array;
  mime: string;
};

export type ParsedArchive = {
  manifest: JsonRecord;
  projects: JsonRecord[];
  sessions: ArchiveSession[];
  assets: Map<string, ArchiveAsset>;
};

const SAFE_ASSET_MIME = /^(?:image\/(?:png|jpe?g|gif|webp|avif|bmp)|text\/plain|application\/pdf)$/;

function sanitizeAssetMime(value: unknown): string {
  const mime = typeof value === "string" ? value.trim().toLowerCase() : "";
  return SAFE_ASSET_MIME.test(mime) ? mime : "application/octet-stream";
}

export async function readArchive(bytes: Uint8Array): Promise<ParsedArchive> {
  const entries = await unpackArchive(bytes);
  const manifestBytes = entries.get("manifest.json");
  if (!manifestBytes) throw new Error("Archive is missing manifest.json");
  const manifest = JSON.parse(decodeUtf8(manifestBytes)) as JsonRecord;
  if (manifest.format !== "mbsksacc") throw new Error("Not a .mbsksacc archive");
  const projects = entries.has("projects.jsonl")
    ? parseJsonl(decodeUtf8(entries.get("projects.jsonl")!))
    : [];
  const index = (manifest.index as JsonRecord | undefined) ?? {};
  const sessionEntries = Array.isArray(index.sessions) ? (index.sessions as JsonRecord[]) : [];
  const sessions: ArchiveSession[] = [];
  for (const item of sessionEntries) {
    const path = typeof item.path === "string" ? item.path : "";
    if (!path || !entries.has(path)) continue;
    const records = parseJsonl(decodeUtf8(entries.get(path)!));
    const session = records.find((record) => record.type === "session");
    if (!session) continue;
    sessions.push({
      session,
      events: records.filter((record) => record.type === "event"),
      messages: records.filter((record) => record.type === "message"),
    });
  }
  const assets = new Map<string, ArchiveAsset>();
  const assetEntries = Array.isArray(index.assets) ? (index.assets as JsonRecord[]) : [];
  for (const item of assetEntries) {
    const sha = typeof item.sha256 === "string" ? item.sha256 : "";
    const path = typeof item.path === "string" ? item.path : "";
    if (!sha || !path || !entries.has(path)) continue;
    assets.set(sha, {
      data: entries.get(path)!,
      mime: sanitizeAssetMime(item.mime),
    });
  }
  return { manifest, projects, sessions, assets };
}

export function toBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
  }
  return btoa(binary);
}
