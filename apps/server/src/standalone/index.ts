import { existsSync, readFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";

let cachedHtml: string | null = null;
let pending: Promise<string> | null = null;

function getAttribute(tag: string, name: string): string | null {
  const match = new RegExp(`\\b${name}\\s*=\\s*["']([^"']+)["']`, "i").exec(tag);
  return match ? match[1] : null;
}

function isLocalUrl(url: string): boolean {
  return url.startsWith("/") && !url.startsWith("//");
}

function readLocalAsset(publicDir: string, urlPath: string): string | null {
  if (!isLocalUrl(urlPath)) return null;
  const rawPath = urlPath.split(/[?#]/)[0] ?? "";
  let decoded = rawPath;
  try {
    decoded = decodeURIComponent(rawPath);
  } catch {
    /* keep raw path */
  }
  const root = resolve(publicDir);
  const target = resolve(root, decoded.replace(/^\/+/, ""));
  if (target !== root && !target.startsWith(`${root}${sep}`)) return null;
  try {
    return readFileSync(target, "utf8");
  } catch {
    return null;
  }
}

function resolvePublicDir(): string {
  const candidates = [
    join(import.meta.dir, "..", "..", "..", "web", "public"),
    join(process.cwd(), "public"),
  ];
  for (const path of candidates) {
    if (existsSync(path)) return path;
  }
  return candidates[0];
}

export function assembleStandaloneHtml(publicDir: string): string {
  const templatePath = join(publicDir, "standalone", "index.html");
  if (!existsSync(templatePath)) {
    throw new Error("Standalone viewer is not built. Run `bun run build`.");
  }
  let html = readFileSync(templatePath, "utf8");
  html = html.replace(/<link\b[^>]*\brel=["']modulepreload["'][^>]*>\s*/gi, "");
  html = html.replace(/<link\b[^>]*>/gi, (tag) => {
    if (!/\brel=["']?stylesheet\b/i.test(tag)) return tag;
    const href = getAttribute(tag, "href");
    if (!href || !isLocalUrl(href)) return tag;
    const css = readLocalAsset(publicDir, href);
    if (css === null) throw new Error(`Standalone stylesheet missing: ${href}`);
    return `<style>${css.replace(/<\/style/gi, "<\\/style")}</style>`;
  });
  html = html.replace(/<script\b[^>]*>\s*<\/script>/gi, (tag) => {
    const src = getAttribute(tag, "src");
    if (!src || !isLocalUrl(src)) return tag;
    const script = readLocalAsset(publicDir, src);
    if (script === null) throw new Error(`Standalone script missing: ${src}`);
    const type = getAttribute(tag, "type") ?? "module";
    return `<script type="${type}">${script.replace(/<\/script/gi, "<\\/script")}</script>`;
  });
  const unresolved = /<(?:script|link)\b[^>]*(?:src|href)=["']\/[^"']+["'][^>]*>/i.exec(html);
  if (unresolved) {
    throw new Error(`Standalone asset was not inlined: ${unresolved[0]}`);
  }
  return html;
}

export async function buildStandaloneHtml(): Promise<string> {
  if (cachedHtml) return cachedHtml;
  if (!pending) {
    pending = Promise.resolve()
      .then(() => {
        const html = assembleStandaloneHtml(resolvePublicDir());
        cachedHtml = html;
        return html;
      })
      .finally(() => {
        pending = null;
      });
  }
  return pending;
}
