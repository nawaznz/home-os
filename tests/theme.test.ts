import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const SRC = path.join(process.cwd(), "src");
const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const p = path.join(dir, name);
    return statSync(p).isDirectory() ? files(p) : [p];
  });

describe("theme", () => {
  const source = files(SRC).filter((f) => /\.(tsx?|css)$/.test(f));

  it("loads no fonts, icons or scripts from Google or a CDN", () => {
    const offenders = source.filter((f) =>
      /fonts\.googleapis|fonts\.gstatic|cdn\.tailwindcss|Material\+Symbols|unpkg\.com|jsdelivr/.test(readFileSync(f, "utf8")),
    );
    expect(offenders).toEqual([]);
  });

  it("keeps colours in the theme tokens, not scattered through components", () => {
    const allowed = new Set(["src/theme/tokens.css", "src/app/layout.tsx", "src/app/manifest.ts", "src/app/icons/draw.tsx"]);
    const ui = source.filter((f) => /[\\/]src[\\/](app|components|client|theme)[\\/]/.test(f));
    expect(ui.length).toBeGreaterThan(20);
    const offenders = ui
      .filter((f) => !allowed.has(path.relative(process.cwd(), f).split(path.sep).join("/")))
      .filter((f) => /#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b(?![\w-])/.test(readFileSync(f, "utf8").replace(/&#\d+;/g, "")));
    expect(offenders.map((f) => path.relative(process.cwd(), f))).toEqual([]);
  });

  it("defines a dark value for every light colour token", () => {
    const css = readFileSync(path.join(SRC, "theme/tokens.css"), "utf8");
    const [light, darkMedia, darkAttr] = css.split(/@media \(prefers-color-scheme: dark\)|:root\[data-theme="dark"\]/);
    const names = (block: string) => new Set([...block.matchAll(/(--colour-[\w-]+):/g)].map((m) => m[1]));
    const personal = new Set(["--colour-member-1", "--colour-member-2", "--colour-ours", "--colour-on-tag"]);
    const needed = [...names(light)].filter((n) => !personal.has(n));
    for (const dark of [names(darkMedia), names(darkAttr)]) {
      expect(needed.filter((n) => !dark.has(n))).toEqual([]);
    }
  });
});
