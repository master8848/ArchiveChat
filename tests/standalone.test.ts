import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assembleStandaloneHtml } from "../server/standalone";

const tempDirs: string[] = [];

function makePublicFixture(): string {
  const dir = mkdtempSync(join(tmpdir(), "ocv-standalone-"));
  tempDirs.push(dir);
  mkdirSync(join(dir, "standalone"), { recursive: true });
  mkdirSync(join(dir, "assets"), { recursive: true });
  writeFileSync(join(dir, "styles.css"), "body{color:var(--ink)}");
  writeFileSync(join(dir, "assets", "standalone-abc.css"), ".standalone-page{padding:24px}");
  writeFileSync(
    join(dir, "assets", "standalone-abc.js"),
    'console.log("</script>");document.body.dataset.ready="1";',
  );
  writeFileSync(
    join(dir, "standalone", "index.html"),
    `<!doctype html>
<html lang="en" data-theme="light">
  <head>
    <link rel="stylesheet" href="/styles.css" />
    <script>window.__theme="light";</script>
    <script type="module" crossorigin src="/assets/standalone-abc.js"></script>
    <link rel="modulepreload" crossorigin href="/assets/standalone-abc.js" />
    <link rel="stylesheet" crossorigin href="/assets/standalone-abc.css" />
  </head>
  <body><div id="standalone-root"></div></body>
</html>`,
  );
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("standalone HTML assembly", () => {
  test("inlines local Solid build assets into one self-contained HTML document", () => {
    const dir = makePublicFixture();
    const html = assembleStandaloneHtml(dir);
    expect(html).toContain("<style>body{color:var(--ink)}</style>");
    expect(html).toContain("<style>.standalone-page{padding:24px}</style>");
    expect(html).toContain('<script type="module">');
    expect(html).toContain('document.body.dataset.ready="1"');
    expect(html).toContain("<\\/script>");
    expect(html).toContain('window.__theme="light"');
    expect(html).not.toMatch(/<script[^>]+src=/i);
    expect(html).not.toMatch(/<link[^>]+rel=["']?stylesheet/i);
    expect(html).not.toMatch(/rel=["']modulepreload/i);
  });

  test("reports a clear error when the standalone build output is missing", () => {
    const dir = mkdtempSync(join(tmpdir(), "ocv-standalone-empty-"));
    tempDirs.push(dir);
    expect(() => assembleStandaloneHtml(dir)).toThrow("Standalone viewer is not built");
  });

  test("reports a clear error when a referenced local asset is missing", () => {
    const dir = makePublicFixture();
    rmSync(join(dir, "assets", "standalone-abc.js"));
    expect(() => assembleStandaloneHtml(dir)).toThrow(
      "Standalone script missing: /assets/standalone-abc.js",
    );
  });
});
