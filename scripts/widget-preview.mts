/**
 * Draws the iPhone widget (public/widget/home-os-widget.js) in every size and
 * state, from the Scriptable mock in tests/setup/scriptable.ts, as one HTML
 * page to look at in a browser:
 *   npx tsx scripts/widget-preview.mts <out.html>
 * An approximation: Scriptable lays widgets out with SwiftUI and SF fonts, so
 * spacing and text widths on the phone will differ a little.
 */
import { writeFileSync } from "node:fs";
import { ICON_PATHS } from "../src/components/icon-paths.generated";
import { binDayFeed, emptyFeed, SAMPLE_NOW, sampleFeed } from "../tests/setup/widget-fixtures";
import { runWidget, type Container, type Node, type Paint, type RunOptions } from "../tests/setup/scriptable";

const KEY = `hosw_${"k".repeat(43)}`;
const KEYCHAIN = "home-os.widget-key";
const out = process.argv[2] ?? "widget-preview.html";

// The widget reads the clock with new Date(); pretend it's a given moment.
const RealDate = Date;
let fakeNow = SAMPLE_NOW;
class FakeDate extends RealDate {
  constructor(...a: unknown[]) {
    if (a.length === 0) super(fakeNow);
    else super(...(a as [number]));
  }
  static now() {
    return fakeNow;
  }
}
globalThis.Date = FakeDate as DateConstructor;

const SIZES: Record<string, [number, number]> = {
  small: [158, 158],
  medium: [338, 158],
  large: [338, 354],
  accessoryRectangular: [160, 72],
  accessoryCircular: [72, 72],
  accessoryInline: [250, 22],
};
const SYMBOLS: Record<string, keyof typeof ICON_PATHS> = {
  "moon.stars": "bedtime",
  "moon.stars.fill": "bedtime",
  "checkmark.circle": "check_circle",
  basket: "shopping_basket",
  trash: "recycling",
  "wifi.slash": "wifi_off",
  "lock.fill": "lock",
  "house.fill": "widgets",
  "exclamationmark.circle": "error",
};

type Mode = "light" | "dark";
const colour = (p: Paint | undefined, mode: Mode) => (p === undefined ? undefined : typeof p === "string" ? p : p[mode]);
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");

/** Whether a node grows along each axis, as SwiftUI stacks do around a Spacer. */
function flexes(n: Node): { h: boolean; v: boolean } {
  if (n.type !== "widget" && n.type !== "stack") return { h: false, v: false };
  const kids = n.children.map(flexes);
  const spacer = n.children.some((c) => c.type === "spacer" && c.length === null);
  const fixedW = !!n.size?.w;
  const fixedH = !!n.size?.h;
  return {
    h: !fixedW && ((n.layout === "horizontal" && spacer) || kids.some((k) => k.h)),
    v: !fixedH && ((n.layout === "vertical" && spacer) || kids.some((k) => k.v)),
  };
}

function relative(at: number) {
  const mins = Math.max(0, Math.round((at - fakeNow) / 60_000));
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return h ? `${h} hr${m ? `, ${m} min` : ""}` : `${m} min`;
}

function fontCss(f: { kind: string; size: number } | undefined) {
  if (!f) return "font: 400 13px system-ui;";
  const weight = /black|heavy/i.test(f.kind) ? 800 : /bold/i.test(f.kind) ? 700 : /semibold/i.test(f.kind) ? 600 : /medium/i.test(f.kind) ? 500 : 400;
  const family = /Monospaced/.test(f.kind) ? "'SF Mono', ui-monospace, Consolas, monospace" : /Rounded/.test(f.kind) ? "'SF Pro Rounded', ui-rounded, 'Segoe UI', system-ui" : "-apple-system, 'SF Pro Text', 'Segoe UI', system-ui";
  return `font: ${weight} ${f.size}px/${Math.round(f.size * 1.2)}px ${family};`;
}

function draw(n: Node, mode: Mode, parent: "vertical" | "horizontal" | null): string {
  const self = flexes(n);
  const grow = parent === "vertical" ? self.v : parent === "horizontal" ? self.h : false;
  const stretch = parent === "vertical" ? self.h : parent === "horizontal" ? self.v : false;
  const place = `${grow ? "flex-grow:1;" : ""}${stretch ? "align-self:stretch;" : ""}`;
  switch (n.type) {
    case "spacer":
      if (n.length === null) return `<div style="flex:1 1 0;"></div>`;
      return `<div style="flex:none;${parent === "horizontal" ? `width:${n.length}px` : `height:${n.length}px`}"></div>`;
    case "text": {
      const clamp =
        n.lines === 1
          ? "white-space:nowrap;overflow:hidden;text-overflow:ellipsis;"
          : n.lines > 1
            ? `display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:${n.lines};overflow:hidden;`
            : "";
      return `<div style="${fontCss(n.font)}color:${colour(n.color, mode) ?? "inherit"};opacity:${n.opacity};text-align:${n.align};${clamp}min-width:0;max-width:100%;flex-shrink:1;">${esc(n.value)}</div>`;
    }
    case "date":
      return `<div style="${fontCss(n.font)}color:${colour(n.color, mode)};white-space:nowrap;">${n.style === "relative" ? relative(n.at) : new RealDate(n.at).toLocaleTimeString()}</div>`;
    case "image": {
      const icon = SYMBOLS[n.symbol];
      const size = n.size?.w ?? 16;
      const tint = colour(n.tint, mode) ?? "currentColor";
      return icon
        ? `<svg width="${size}" height="${size}" viewBox="0 -960 960 960" style="flex:none;fill:${tint}"><path d="${ICON_PATHS[icon]}"/></svg>`
        : `<div style="width:${size}px;height:${size}px;border-radius:50%;background:${tint};flex:none" title="${n.symbol}"></div>`;
    }
    default:
      return drawContainer(n, mode, place);
  }
}

function drawContainer(n: Container, mode: Mode, place: string): string {
  const dir = n.layout === "vertical" ? "column" : "row";
  const cross = n.layout === "horizontal" ? { top: "flex-start", center: "center", bottom: "flex-end" }[n.align] : "center";
  // Scriptable's padding order is top, leading, bottom, trailing; CSS wants top, right, bottom, left.
  const padCss = n.padding ? `padding:${n.padding[0]}px ${n.padding[3]}px ${n.padding[2]}px ${n.padding[1]}px;` : "";
  const size = `${n.size?.w ? `width:${n.size.w}px;flex:none;` : ""}${n.size?.h ? `height:${n.size.h}px;` : ""}`;
  const bg = n.background ? `background:${colour(n.background, mode)};` : "";
  const kids = n.children.map((c) => draw(c, mode, n.layout)).join("");
  const outline = n.url ? `data-url="${esc(n.url)}"` : "";
  return `<div ${outline} style="display:flex;flex-direction:${dir};align-items:${cross};justify-content:${n.type === "widget" || n.size ? "center" : "flex-start"};gap:${n.spacing}px;${padCss}${size}${bg}border-radius:${n.cornerRadius}px;min-width:0;min-height:0;${place}">${kids}</div>`;
}

function frame(root: Container, family: string, mode: Mode, label: string): string {
  const [w, h] = SIZES[family];
  const lock = family.startsWith("accessory");
  const radius = family === "accessoryCircular" ? "50%" : lock ? "12px" : "22px";
  const bg = lock ? (root.accessoryBackground ? "rgba(255,255,255,0.18)" : "transparent") : (colour(root.background, mode) ?? "#fff");
  const inner = drawContainer({ ...root, background: undefined }, mode, "");
  return `<figure class="${lock ? "lock" : mode}"><div class="w" style="width:${w}px;height:${h}px;border-radius:${radius};background:${bg};${lock ? "color:#fff;" : ""}">${inner}</div><figcaption>${esc(label)}<br><code>${esc(root.url ?? "")}</code></figcaption></figure>`;
}

type Shot = { title: string; family: string; mode?: Mode; at?: number; opts: Partial<RunOptions>; prime?: Partial<RunOptions> };
const withKey = () => new Map([[KEYCHAIN, KEY]]);
const good = (body = sampleFeed()) => ({ status: 200, body, headers: { ETag: '"e"' } });

async function shoot(s: Shot): Promise<string> {
  fakeNow = SAMPLE_NOW;
  let files: Map<string, string> | undefined;
  const keychain = withKey();
  if (s.prime) files = (await runWidget({ family: s.family, keychain, reply: good(), ...s.prime })).files;
  fakeNow = s.at ?? SAMPLE_NOW;
  const r = await runWidget({ family: s.family, keychain, files, reply: good(), ...s.opts });
  return frame(r.widget, s.family, s.mode ?? "light", s.title);
}

const sections: { title: string; shots: Shot[] }[] = [
  {
    title: "Home screen, light: Monday 5:00 pm",
    shots: ["small", "medium", "large"].map((family) => ({ title: family, family, opts: {} })),
  },
  {
    title: "Home screen, dark",
    shots: ["small", "medium", "large"].map((family) => ({ title: family, family, mode: "dark" as Mode, opts: {} })),
  },
  {
    title: "Lock screen",
    shots: [
      ...["accessoryRectangular", "accessoryCircular", "accessoryInline"].map((family) => ({ title: family, family, opts: {} })),
      { title: "rectangular, offline", family: "accessoryRectangular", at: SAMPLE_NOW + 40 * 60_000, opts: { reply: "offline" as const }, prime: {} },
    ],
  },
  {
    title: "Bin night",
    shots: ["small", "medium", "large"].map((family) => ({ title: family, family, opts: { reply: good(binDayFeed()) } })),
  },
  {
    title: "Offline: the last feed, 40 minutes later",
    shots: ["small", "medium", "large"].map((family) => ({ title: family, family, at: SAMPLE_NOW + 40 * 60_000, opts: { reply: "offline" as const }, prime: {} })),
  },
  {
    title: "8:45 pm, offline since 5 pm: past prayers and events dropped",
    shots: ["medium", "large"].map((family) => ({ title: family, family, at: Date.parse("2026-12-21T20:45:00+13:00"), opts: { reply: "offline" as const }, prime: {} })),
  },
  {
    title: "A quiet day, no home location set",
    shots: ["small", "medium", "large"].map((family) => ({ title: family, family, opts: { reply: good(emptyFeed()) } })),
  },
  {
    title: "Key turned off",
    shots: ["small", "medium", "accessoryRectangular"].map((family) => ({ title: family, family, opts: { reply: { status: 401, body: { error: "revoked" } } } })),
  },
  {
    title: "Not set up yet, and unreachable with nothing saved",
    shots: [
      { title: "small, no key", family: "small", opts: { keychain: new Map() } },
      { title: "medium, no key", family: "medium", opts: { keychain: new Map() } },
      { title: "small, can't reach", family: "small", opts: { reply: "offline" as const } },
      { title: "medium, can't reach", family: "medium", mode: "dark" as Mode, opts: { reply: "offline" as const } },
    ],
  },
];

let body = "";
for (const sec of sections) {
  const figs = [];
  for (const shot of sec.shots) figs.push(await shoot(shot));
  body += `<section><h2>${esc(sec.title)}</h2><div class="row">${figs.join("")}</div></section>`;
}
globalThis.Date = RealDate;

writeFileSync(
  out,
  `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Widget preview</title><style>
body{margin:0;padding:24px;font:14px system-ui;background:#d9dde1;color:#191c1e}
h1{font-size:20px;margin:0 0 4px} p.note{margin:0 0 16px;color:#444}
h2{font-size:15px;margin:22px 0 10px}
.row{display:flex;flex-wrap:wrap;gap:18px;align-items:flex-start}
figure{margin:0;padding:14px;border-radius:16px}
figure.light{background:#c8d3e0} figure.dark{background:#20262c;color:#ddd} figure.lock{background:#2b3a4f;color:#ddd}
figcaption{font-size:11px;margin-top:6px;opacity:.8} code{font-size:10px}
.w{box-shadow:0 1px 3px rgba(0,0,0,.25);overflow:hidden;display:flex}
.w>div{flex:1}
</style></head><body><h1>Home OS widget: mock renders</h1>
<p class="note">Drawn from the Scriptable mock with made-up data. Fonts stand in for SF Pro, and the icons stand in for SF Symbols. Under each widget is where a tap on the widget as a whole goes.</p>
${body}</body></html>`,
);
console.log(`wrote ${out}`);
