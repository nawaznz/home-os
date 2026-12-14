import { readFileSync } from "node:fs";

/**
 * Just enough of Scriptable's API to run public/widget/home-os-widget.js in
 * Node: it records the widget the script builds as a tree, which tests read
 * and scripts/widget-preview.mts draws. Network, Keychain and files are fakes
 * the caller controls. It is not Scriptable: what it can't show is how iOS
 * lays the widget out to the pixel.
 */

export type Dual = { light: string; dark: string };
export type Paint = string | Dual;
export type FontSpec = { kind: string; size: number };

export type Node =
  | { type: "text"; value: string; font?: FontSpec; color?: Paint; lines: number; opacity: number; align: string; minScale: number }
  | { type: "date"; at: number; style: string; font?: FontSpec; color?: Paint }
  | { type: "image"; symbol: string; size?: { w: number; h: number }; tint?: Paint }
  | { type: "spacer"; length: number | null }
  | Container;

export type Container = {
  type: "widget" | "stack";
  layout: "vertical" | "horizontal";
  align: "top" | "center" | "bottom";
  spacing: number;
  padding: [number, number, number, number] | null;
  size: { w: number; h: number } | null;
  background?: Paint;
  cornerRadius: number;
  url: string | null;
  children: Node[];
  refreshAfter?: number;
  accessoryBackground?: boolean;
};

export type FeedReply = { status: number; body?: unknown; headers?: Record<string, string> } | "offline";

export type RunOptions = {
  family: string;
  app?: string;
  setupKey?: string;
  keychain?: Map<string, string>;
  files?: Map<string, string>;
  /** What the feed answers. */
  reply: FeedReply | ((headers: Record<string, string>) => FeedReply);
  inWidget?: boolean;
  /** When iCloud Drive is off, Scriptable's FileManager.iCloud() throws and scripts live on the phone. */
  iCloud?: boolean;
  /** The script file can't be written (the editor has it open, say). */
  readOnlyScript?: boolean;
};

export type RunResult = {
  widget: Container;
  presented: string | null;
  alerts: { title: string; message: string }[];
  requests: { url: string; headers: Record<string, string> }[];
  keychain: Map<string, string>;
  files: Map<string, string>;
  scriptText: string;
};

export const SCRIPT_PATH = "public/widget/home-os-widget.js";
const scriptFile = (iCloud: boolean) => (iCloud ? "/iCloud/Scriptable/Home OS.js" : "/local/Documents/Home OS.js");

/** The script as Settings copies it: address and key filled in. */
export function filledScript(app: string, key: string): string {
  return readFileSync(SCRIPT_PATH, "utf8").replace("__HOME_OS_ADDRESS__", app).replace("__HOME_OS_KEY__", key);
}

const container = (type: Container["type"]): Container => ({
  type,
  layout: "vertical",
  align: "center",
  spacing: 0,
  padding: null,
  size: null,
  cornerRadius: 0,
  url: null,
  children: [],
});

export async function runWidget(opts: RunOptions): Promise<RunResult> {
  const app = opts.app ?? "https://home.example.test";
  const keychain = opts.keychain ?? new Map<string, string>();
  const files = opts.files ?? new Map<string, string>();
  const SCRIPT_FILE = scriptFile(opts.iCloud !== false);
  const source = filledScript(app, opts.setupKey ?? "");
  if (!files.has(SCRIPT_FILE)) files.set(SCRIPT_FILE, source);
  const scriptText = files.get(SCRIPT_FILE)!;
  const alerts: RunResult["alerts"] = [];
  const requests: RunResult["requests"] = [];
  let presented: string | null = null;
  let set: Container | null = null;

  class Color {
    hex: string;
    constructor(hex: string, alpha?: number) {
      this.hex = alpha !== undefined && alpha < 1 ? `${hex}${Math.round(alpha * 255).toString(16).padStart(2, "0")}` : hex;
    }
    static dynamic(light: Color, dark: Color): Dual {
      return { light: light.hex, dark: dark.hex };
    }
  }
  const paint = (c: unknown): Paint | undefined => (c instanceof Color ? c.hex : (c as Dual | undefined));

  const Font = new Proxy(
    {},
    { get: (_t, kind: string) => (size: number) => ({ kind, size }) },
  ) as Record<string, (size: number) => FontSpec>;

  class Size {
    constructor(
      public width: number,
      public height: number,
    ) {}
  }

  class WText {
    node: Extract<Node, { type: "text" }>;
    constructor(node: Extract<Node, { type: "text" }>) {
      this.node = node;
    }
    set font(f: FontSpec) {
      this.node.font = f;
    }
    set textColor(c: unknown) {
      this.node.color = paint(c);
    }
    set lineLimit(n: number) {
      this.node.lines = n;
    }
    set textOpacity(n: number) {
      this.node.opacity = n;
    }
    set minimumScaleFactor(n: number) {
      this.node.minScale = n;
    }
    leftAlignText() {
      this.node.align = "left";
    }
    centerAlignText() {
      this.node.align = "center";
    }
    rightAlignText() {
      this.node.align = "right";
    }
  }

  class WDate {
    node: Extract<Node, { type: "date" }>;
    constructor(node: Extract<Node, { type: "date" }>) {
      this.node = node;
    }
    set font(f: FontSpec) {
      this.node.font = f;
    }
    set textColor(c: unknown) {
      this.node.color = paint(c);
    }
    applyRelativeStyle() {
      this.node.style = "relative";
    }
    applyTimerStyle() {
      this.node.style = "timer";
    }
    applyTimeStyle() {
      this.node.style = "time";
    }
  }

  class WImage {
    node: Extract<Node, { type: "image" }>;
    constructor(node: Extract<Node, { type: "image" }>) {
      this.node = node;
    }
    set imageSize(s: Size) {
      this.node.size = { w: s.width, h: s.height };
    }
    set tintColor(c: unknown) {
      this.node.tint = paint(c);
    }
  }

  class WStack {
    node: Container;
    constructor(node: Container) {
      this.node = node;
    }
    addStack() {
      const child = container("stack");
      child.layout = "horizontal";
      this.node.children.push(child);
      return new WStack(child);
    }
    addText(value: string) {
      const node = { type: "text" as const, value: String(value), lines: 0, opacity: 1, align: "left", minScale: 1 };
      this.node.children.push(node);
      return new WText(node);
    }
    addDate(at: Date) {
      const node = { type: "date" as const, at: at.getTime(), style: "date" };
      this.node.children.push(node);
      return new WDate(node);
    }
    addImage(image: { symbol: string }) {
      const node = { type: "image" as const, symbol: image.symbol };
      this.node.children.push(node);
      return new WImage(node);
    }
    addSpacer(length?: number) {
      this.node.children.push({ type: "spacer", length: length ?? null });
    }
    layoutHorizontally() {
      this.node.layout = "horizontal";
    }
    layoutVertically() {
      this.node.layout = "vertical";
    }
    topAlignContent() {
      this.node.align = "top";
    }
    centerAlignContent() {
      this.node.align = "center";
    }
    bottomAlignContent() {
      this.node.align = "bottom";
    }
    setPadding(t: number, l: number, b: number, r: number) {
      this.node.padding = [t, l, b, r];
    }
    set spacing(n: number) {
      this.node.spacing = n;
    }
    set size(s: Size) {
      this.node.size = { w: s.width, h: s.height };
    }
    set backgroundColor(c: unknown) {
      this.node.background = paint(c);
    }
    set cornerRadius(n: number) {
      this.node.cornerRadius = n;
    }
    set url(u: string) {
      this.node.url = u;
    }
  }

  class ListWidget extends WStack {
    constructor() {
      const root = container("widget");
      super(root);
    }
    set refreshAfterDate(d: Date) {
      this.node.refreshAfter = d.getTime();
    }
    set addAccessoryWidgetBackground(v: boolean) {
      this.node.accessoryBackground = v;
    }
    async presentSmall() {
      presented = "small";
    }
    async presentMedium() {
      presented = "medium";
    }
    async presentLarge() {
      presented = "large";
    }
  }

  const SFSymbol = { named: (name: string) => ({ image: { symbol: name } }) };

  class Request {
    url: string;
    headers: Record<string, string> = {};
    timeoutInterval = 60;
    response: { statusCode: number; headers: Record<string, string> } | null = null;
    constructor(url: string) {
      this.url = url;
    }
    async loadString() {
      requests.push({ url: this.url, headers: { ...this.headers } });
      const r = typeof opts.reply === "function" ? opts.reply(this.headers) : opts.reply;
      if (r === "offline") throw new Error("The Internet connection appears to be offline.");
      this.response = { statusCode: r.status, headers: r.headers ?? {} };
      return r.body === undefined ? "" : typeof r.body === "string" ? r.body : JSON.stringify(r.body);
    }
  }

  const Keychain = {
    contains: (k: string) => keychain.has(k),
    get: (k: string) => {
      if (!keychain.has(k)) throw new Error("not in keychain");
      return keychain.get(k)!;
    },
    set: (k: string, v: string) => void keychain.set(k, v),
    remove: (k: string) => void keychain.delete(k),
  };

  // Each file manager reaches only its own storage, as in Scriptable.
  const fileManager = (root: string) => {
    const mine = (p: string) => p.startsWith(`${root}/`);
    return {
      documentsDirectory: () => root,
      joinPath: (a: string, b: string) => `${a}/${b}`,
      fileExists: (p: string) => mine(p) && files.has(p),
      readString: (p: string) => (mine(p) ? (files.get(p) ?? null) : null),
      writeString: (p: string, v: string) => {
        if (!mine(p)) throw new Error("not in this file manager's storage");
        if (p === SCRIPT_FILE && opts.readOnlyScript) throw new Error("file is locked");
        files.set(p, v);
      },
      remove: (p: string) => void (mine(p) && files.delete(p)),
    };
  };
  const FileManager = {
    local: () => fileManager("/local/Documents"),
    iCloud: () => {
      if (opts.iCloud === false) throw new Error("iCloud is not enabled");
      return fileManager("/iCloud/Scriptable");
    },
  };

  class Alert {
    title = "";
    message = "";
    addAction() {}
    async presentAlert() {
      alerts.push({ title: this.title, message: this.message });
      return 0;
    }
  }

  const inWidget = opts.inWidget ?? true;
  const lock = opts.family.startsWith("accessory");
  const config = {
    widgetFamily: inWidget ? opts.family : undefined,
    runsInWidget: inWidget && !lock,
    runsInAccessoryWidget: inWidget && lock,
    runsInApp: !inWidget,
  };
  const Script = {
    setWidget: (w: WStack) => {
      set = w.node;
    },
    complete: () => {},
  };
  const moduleObj = { filename: SCRIPT_FILE };

  const globals = { Color, Font, Size, ListWidget, SFSymbol, Request, Keychain, FileManager, Alert, config, Script, module: moduleObj };
  const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor as new (...args: string[]) => (...a: unknown[]) => Promise<void>;
  // The widget's own "module" shadows Node's; run the text exactly as Scriptable would see it.
  const run = new AsyncFunction(...Object.keys(globals), scriptText);
  let built: Container | null = null;
  const OrigList = ListWidget;
  const Recording = class extends OrigList {
    constructor() {
      super();
      built = this.node;
    }
  };
  await run(...Object.values({ ...globals, ListWidget: Recording }));
  const widget = set ?? built;
  if (!widget) throw new Error("the script made no widget");
  return { widget, presented, alerts, requests, keychain, files, scriptText: files.get(SCRIPT_FILE)! };
}

/** Every piece of text in the widget, in order, for assertions. */
export function textsOf(node: Node): string[] {
  if (node.type === "text") return [node.value];
  if (node.type === "date") return [`<date ${node.style}>`];
  if (node.type === "widget" || node.type === "stack") return node.children.flatMap(textsOf);
  return [];
}

/** Every tap target in the widget. */
export function urlsOf(node: Node): string[] {
  if (node.type !== "widget" && node.type !== "stack") return [];
  return [...(node.url ? [node.url] : []), ...node.children.flatMap(urlsOf)];
}
