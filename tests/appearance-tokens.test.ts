import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  ACCENT_COLOR_VALUES,
  THEME_PRESET_VALUES,
} from "../shared/appearance";

const root = join(import.meta.dir, "..");
const stylesheets = [
  readFileSync(join(root, "src/index.css"), "utf8"),
  readFileSync(join(root, "public/styles.css"), "utf8"),
];

function blocksFor(source: string, pattern: RegExp): string[] {
  return Array.from(source.matchAll(pattern), (match) => match[1] ?? "");
}

describe("appearance token architecture", () => {
  test("theme blocks never declare accent tokens", () => {
    for (const css of stylesheets) {
      const themeBlocks = [
        ...blocksFor(css, /:root\[data-theme-preset="[^"]+"\](?:\.dark)?\s*\{([^}]*)\}/g),
        ...blocksFor(
          css,
          /:root\[data-theme(?:="dark")?\]\[data-theme-preset="[^"]+"\]\s*\{([^}]*)\}/g,
        ),
      ];
      expect(themeBlocks.length).toBeGreaterThan(0);
      for (const block of themeBlocks) {
        expect(block).not.toMatch(/--(?:cv-accent|accent(?:-[\w-]+)?|on-accent)\s*:/);
      }
    }
  });

  test("every accent has primitives and a semantic mapping in both stylesheets", () => {
    for (const css of stylesheets) {
      for (const accent of ACCENT_COLOR_VALUES) {
        expect(css).toContain(`--accent-${accent}:`);
        expect(css).toContain(`:root[data-accent="${accent}"]`);
      }
    }
  });

  test("shared appearance options cover every persisted value", () => {
    expect(THEME_PRESET_VALUES).toContain("github");
    expect(ACCENT_COLOR_VALUES).toHaveLength(6);
  });
});
