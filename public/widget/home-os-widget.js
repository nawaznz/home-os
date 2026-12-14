// Home OS widget for Scriptable (iPhone). Read-only.
// Made in Home OS > Settings > Home screen widget. The first time it runs it
// moves its key into Scriptable's Keychain and removes it from this script.
// icon-color: blue; icon-glyph: home;

const APP = "__HOME_OS_ADDRESS__";
const SETUP_KEY = "__HOME_OS_KEY__";

const KEYCHAIN_NAME = "home-os.widget-key";
const CACHE_FILE = "home-os-widget.json";
const MINUTE = 60 * 1000;

// The app's colours (src/theme/tokens.css): the day look for light, the night look for dark.
const C = {
  bg: Color.dynamic(new Color("#ffffff"), new Color("#161a1c")),
  soft: Color.dynamic(new Color("#eef1f3"), new Color("#1c2022")),
  text: Color.dynamic(new Color("#191c1e"), new Color("#fafcfe")),
  muted: Color.dynamic(new Color("#444749"), new Color("#a9abad")),
  faint: Color.dynamic(new Color("#747779"), new Color("#737678")),
  primary: Color.dynamic(new Color("#014ae5"), new Color("#95aaff")),
  onPrimary: Color.dynamic(new Color("#ffffff"), new Color("#0b0f10")),
  secondary: Color.dynamic(new Color("#006948"), new Color("#7ff3be")),
  error: Color.dynamic(new Color("#b41340"), new Color("#ff6e84")),
  warnSoft: Color.dynamic(new Color("#ffdcc3"), new Color("#4d2600")),
  onWarnSoft: Color.dynamic(new Color("#4d2600"), new Color("#ffdcc3")),
  white: new Color("#ffffff"),
};
const dual = (c) => (c ? Color.dynamic(new Color(c.light), new Color(c.dark)) : C.faint);

// Fonts: the app uses Bricolage Grotesque, Plus Jakarta Sans and JetBrains Mono,
// which a widget can't load; these are the nearest iOS fonts.
const F = {
  head: (s) => Font.boldRoundedSystemFont(s),
  title: (s) => Font.semiboldSystemFont(s),
  body: (s) => Font.mediumSystemFont(s),
  small: (s) => Font.regularSystemFont(s),
  time: (s) => Font.semiboldMonospacedSystemFont(s),
};

// ---- Key: from this script the first time, then from the Keychain ----

function rememberKey() {
  let moved = null;
  if (/^hosw_/.test(SETUP_KEY)) {
    try {
      Keychain.set(KEYCHAIN_NAME, SETUP_KEY);
      moved = forgetKeyInScript(SETUP_KEY) ? "moved" : "kept";
    } catch (e) {
      return { key: SETUP_KEY, moved: "no-keychain" };
    }
  }
  let key = null;
  try {
    if (Keychain.contains(KEYCHAIN_NAME)) key = Keychain.get(KEYCHAIN_NAME);
  } catch (e) {}
  if (!key && /^hosw_/.test(SETUP_KEY)) key = SETUP_KEY;
  return { key, moved };
}

/** Rewrites this script without its key, so a copy of the script can't be used to read the feed. */
function forgetKeyInScript(key) {
  const managers = [];
  try {
    managers.push(FileManager.iCloud());
  } catch (e) {}
  managers.push(FileManager.local());
  for (const fm of managers) {
    try {
      const path = module.filename;
      if (!path || !fm.fileExists(path)) continue;
      const text = fm.readString(path);
      if (!text || text.indexOf(key) < 0) continue;
      fm.writeString(path, text.split(key).join(""));
      return true;
    } catch (e) {}
  }
  return false;
}

// ---- Feed: fetched, and kept on the phone for when it's offline ----

function cachePath() {
  const fm = FileManager.local();
  return { fm, path: fm.joinPath(fm.documentsDirectory(), CACHE_FILE) };
}

function readCache() {
  try {
    const { fm, path } = cachePath();
    if (!fm.fileExists(path)) return null;
    return JSON.parse(fm.readString(path));
  } catch (e) {
    return null;
  }
}

function writeCache(entry) {
  try {
    const { fm, path } = cachePath();
    fm.writeString(path, JSON.stringify(entry));
  } catch (e) {}
}

function clearCache() {
  try {
    const { fm, path } = cachePath();
    if (fm.fileExists(path)) fm.remove(path);
  } catch (e) {}
}

/** { feed, fetchedAt, problem }: problem is null, "offline", "busy", "revoked" or "setup". */
async function load(key) {
  if (!key) return { feed: null, fetchedAt: null, problem: "setup" };
  const cached = readCache();
  try {
    const req = new Request(APP + "/api/widget/feed");
    req.headers = { Authorization: "Bearer " + key, Accept: "application/json" };
    if (cached && cached.etag) req.headers["If-None-Match"] = cached.etag;
    req.timeoutInterval = 12;
    const text = await req.loadString();
    const status = req.response ? req.response.statusCode : 0;
    if (status === 200) {
      const feed = JSON.parse(text);
      const headers = (req.response && req.response.headers) || {};
      const etag = headers.ETag || headers.Etag || headers.etag || null;
      const entry = { feed, etag, fetchedAt: Date.now() };
      writeCache(entry);
      return { feed, fetchedAt: entry.fetchedAt, problem: null };
    }
    if (status === 304 && cached) {
      cached.fetchedAt = Date.now();
      writeCache(cached);
      return { feed: cached.feed, fetchedAt: cached.fetchedAt, problem: null };
    }
    if (status === 401) {
      clearCache();
      return { feed: null, fetchedAt: null, problem: "revoked" };
    }
    if (status === 429) return { feed: cached && cached.feed, fetchedAt: cached && cached.fetchedAt, problem: "busy" };
    throw new Error("status " + status);
  } catch (e) {
    return { feed: cached && cached.feed, fetchedAt: cached && cached.fetchedAt, problem: "offline" };
  }
}

// ---- Time ----

const pad = (n) => (n < 10 ? "0" + n : "" + n);
const localDate = (d) => d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
function clock(ms) {
  const d = new Date(ms);
  const h = d.getHours();
  return (h % 12 || 12) + ":" + pad(d.getMinutes()) + " " + (h < 12 ? "am" : "pm");
}
function updatedText(fetchedAt, now) {
  if (!fetchedAt) return "";
  const d = new Date(fetchedAt);
  if (localDate(d) === localDate(now)) return clock(fetchedAt);
  const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  return days[d.getDay()] + " " + clock(fetchedAt);
}

/** The feed as of now: past prayers and events gone, days relabelled if the feed is from yesterday. */
function asOfNow(feed, now) {
  const t = now.getTime();
  const today = localDate(now);
  const tomorrow = localDate(new Date(t + 24 * 60 * MINUTE));
  const days = (feed.days || [])
    .filter((d) => d.date >= today)
    .map((d) => ({
      date: d.date,
      label: d.date === today ? "Today" : d.date === tomorrow ? "Tomorrow" : d.label,
      more: d.more,
      events: d.events.filter((e) => d.date !== today || e.allDay || e.end > t),
    }));
  const prayers = feed.prayers ? feed.prayers.filter((p) => p.at > t) : null;
  const today0 = days.find((d) => d.date === today) || { events: [], more: 0, label: "Today", date: today };
  const tomorrow0 = days.find((d) => d.date === tomorrow) || { events: [], more: 0, label: "Tomorrow", date: tomorrow };
  const upcoming = today0.events.filter((e) => !e.allDay && e.start > t - 5 * MINUTE).concat(tomorrow0.events.filter((e) => !e.allDay));
  return { feed, today: today0, tomorrow: tomorrow0, prayers, next: prayers && prayers[0], nextEvent: upcoming[0] || today0.events[0] || null };
}

/** The tab a tap should open: what's about to happen, else what needs doing. */
function focusTab(v, now) {
  const t = now.getTime();
  const ev = v.nextEvent && !v.nextEvent.allDay ? v.nextEvent : null;
  const pr = v.next;
  if (ev && ev.start - t < 60 * MINUTE && (!pr || ev.start <= pr.at)) return "calendar";
  if (pr && pr.at - t < 60 * MINUTE) return "prayer";
  if (v.feed.tasks && v.feed.tasks.overdue > 0) return "tasks";
  if (v.today.events.length > 0) return "calendar";
  return pr ? "prayer" : "calendar";
}
const link = (tab) => APP + "/?tab=" + tab;

// ---- Drawing helpers ----
// A widget centres anything that doesn't fill its row, so every left-aligned
// line is a row ending in a spacer.

function text(stack, value, font, color, lines) {
  const t = stack.addText(value);
  t.font = font;
  t.textColor = color;
  t.lineLimit = lines || 1;
  return t;
}

function row(stack, spacing) {
  const s = stack.addStack();
  s.layoutHorizontally();
  s.centerAlignContent();
  if (spacing) s.spacing = spacing;
  return s;
}

function column(stack, spacing) {
  const s = stack.addStack();
  s.layoutVertically();
  if (spacing) s.spacing = spacing;
  return s;
}

/** One left-aligned line of text. */
function line(stack, value, font, color, lines) {
  const r = row(stack);
  const t = text(r, value, font, color, lines);
  r.addSpacer();
  return t;
}

function symbol(stack, name, size, color) {
  const sym = SFSymbol.named(name);
  if (!sym) return null;
  const img = stack.addImage(sym.image);
  img.imageSize = new Size(size, size);
  img.tintColor = color;
  return img;
}

function badge(stack, who, size) {
  const b = stack.addStack();
  b.size = new Size(size, size);
  b.cornerRadius = size / 2;
  b.backgroundColor = dual(who && who.colour);
  b.centerAlignContent();
  const t = b.addText((who && who.badge) || "Us");
  t.font = Font.boldSystemFont(Math.round(size * 0.44));
  t.textColor = C.white;
  t.lineLimit = 1;
  t.minimumScaleFactor = 0.6;
  return b;
}

/** "in 1 hr, 26 min", which iOS keeps up to date between refreshes. */
function countdown(stack, at, size) {
  const r = row(stack, 3);
  text(r, "in", F.small(size), C.muted);
  const d = r.addDate(new Date(at));
  d.applyRelativeStyle();
  d.font = F.small(size);
  d.textColor = C.muted;
  r.addSpacer();
  return r;
}

/** A coloured bar, title and time: one event. */
function eventRow(stack, e, sizes) {
  const r = row(stack, 6);
  const bar = r.addStack();
  bar.size = new Size(3, sizes.bar);
  bar.cornerRadius = 1.5;
  bar.backgroundColor = dual(e.who && e.who.colour);
  const body = column(r, 0);
  const title = line(body, e.title, F.body(sizes.title), e.busy ? C.muted : C.text);
  if (e.tentative) title.textOpacity = 0.75;
  line(body, e.time + (e.tentative ? " · maybe" : ""), F.small(sizes.time), C.muted);
  if (sizes.badge) badge(r, e.who, sizes.badge);
  return r;
}

function footer(stack, s, now, size) {
  const r = row(stack, 4);
  if (s.problem === "offline" || s.problem === "busy") {
    symbol(r, "wifi.slash", size, C.error);
    text(r, (s.problem === "busy" ? "Paused" : "Offline") + " · " + updatedText(s.fetchedAt, now), F.small(size), C.error);
  } else {
    text(r, "Updated " + updatedText(s.fetchedAt, now), F.small(size), C.faint);
  }
  r.addSpacer();
  return r;
}

/** When an event starts, for one-line places: "5:30 pm", or "all day". */
const startTime = (e) => (e.allDay ? "all day" : clock(e.start));

// ---- Sizes ----

function smallWidget(w, s, v, now) {
  w.setPadding(14, 14, 12, 14);
  w.url = link(focusTab(v, now));
  if (v.next) {
    const head = row(w, 4);
    symbol(head, "moon.stars.fill", 11, C.primary);
    text(head, v.next.name.toUpperCase(), F.head(11), C.primary);
    head.addSpacer();
    line(w, v.next.time, F.time(24), C.text).minimumScaleFactor = 0.7;
    countdown(w, v.next.at, 11);
  } else {
    line(w, "Prayer times", F.head(12), C.muted);
    line(w, "Set the home location in Settings", F.small(11), C.faint, 2);
  }
  w.addSpacer();
  const ev = v.nextEvent;
  if (ev) {
    const r = row(w, 6);
    const bar = r.addStack();
    bar.size = new Size(3, 30);
    bar.cornerRadius = 1.5;
    bar.backgroundColor = dual(ev.who && ev.who.colour);
    const body = column(r, 0);
    line(body, ev.title, F.title(13), ev.busy ? C.muted : C.text);
    const later = localDate(new Date(ev.start)) !== localDate(now);
    line(body, (later ? "Tomorrow " : "") + startTime(ev), F.small(11), C.muted);
  } else {
    line(w, "Nothing more today", F.small(12), C.muted);
  }
  w.addSpacer(6);
  footer(w, s, now, 9);
}

function tasksLine(stack, feed, size) {
  const t = feed.tasks;
  const r = row(stack, 4);
  r.url = link("tasks");
  symbol(r, "checkmark.circle", size + 1, C.primary);
  const n = t.today.length + t.more;
  text(r, n === 0 ? "No tasks today" : n + (n === 1 ? " task" : " tasks"), F.body(size), C.text);
  if (t.overdue > 0) text(r, t.overdue + " overdue", F.title(size), C.error);
  return r;
}

function groceriesLine(stack, feed, size) {
  const g = feed.groceries;
  const r = row(stack, 4);
  r.url = link("groceries");
  symbol(r, "basket", size + 1, C.secondary);
  text(r, g.count === 0 ? "No groceries" : g.count + (g.count === 1 ? " grocery" : " groceries"), F.body(size), C.text);
  return r;
}

function binsLine(stack, feed, size) {
  const r = row(stack, 5);
  r.backgroundColor = C.warnSoft;
  r.cornerRadius = 7;
  r.setPadding(4, 8, 4, 8);
  symbol(r, "trash", size, C.onWarnSoft);
  text(r, feed.bins.text, F.title(size), C.onWarnSoft);
  r.addSpacer();
  return r;
}

function prayerBlock(stack, v, later) {
  const p = column(stack, 1);
  p.url = link("prayer");
  if (!v.next) {
    line(p, "Prayer times", F.head(12), C.muted);
    line(p, "Set the home location", F.small(11), C.faint, 2);
    return p;
  }
  const head = row(p, 4);
  symbol(head, "moon.stars.fill", 10, C.primary);
  text(head, "NEXT", F.head(10), C.primary);
  head.addSpacer();
  line(p, v.next.name, F.head(15), C.text);
  line(p, v.next.time, F.time(18), C.text).minimumScaleFactor = 0.7;
  countdown(p, v.next.at, 10);
  p.addSpacer(4);
  for (const p2 of v.prayers.slice(1, 1 + later)) {
    const lr = row(p, 4);
    text(lr, p2.name, F.small(11), C.muted);
    lr.addSpacer();
    text(lr, p2.time, F.time(11), C.muted);
  }
  return p;
}

function mediumWidget(w, s, v, now) {
  w.setPadding(14, 14, 12, 14);
  w.url = link(focusTab(v, now));
  const top = row(w, 12);
  top.topAlignContent();
  const left = prayerBlock(top, v, s.feed.bins ? 1 : 2);
  left.size = new Size(100, 0);
  const right = column(top, 4);
  right.url = link("calendar");
  // Today's events, or tomorrow's once today is done.
  const onToday = v.today.events.length > 0 || v.tomorrow.events.length === 0;
  const day = onToday ? v.today : v.tomorrow;
  line(right, onToday ? "Today" : "Tomorrow", F.head(12), C.secondary);
  const max = s.feed.bins ? 1 : 2;
  for (const e of day.events.slice(0, max)) eventRow(right, e, { bar: 26, title: 13, time: 11 });
  const more = Math.max(0, day.events.length - max) + day.more;
  if (more > 0) line(right, "+" + more + " more", F.small(10), C.faint);
  if (!day.events.length) line(right, "Nothing on today or tomorrow", F.small(12), C.muted, 2);
  w.addSpacer();
  if (s.feed.bins) {
    binsLine(w, s.feed, 11);
    w.addSpacer(4);
  }
  const bottom = row(w, 10);
  tasksLine(bottom, s.feed, 11);
  groceriesLine(bottom, s.feed, 11);
  bottom.addSpacer();
  footer(bottom, s, now, 9);
}

function largeWidget(w, s, v, now) {
  w.setPadding(16, 16, 14, 16);
  w.url = link(focusTab(v, now));
  // Prayers across the top, the next one highlighted.
  const pr = row(w, 6);
  pr.url = link("prayer");
  if (v.prayers && v.prayers.length) {
    v.prayers.slice(0, 4).forEach((p, i) => {
      const cell = column(pr, 0);
      cell.setPadding(5, 8, 5, 8);
      cell.cornerRadius = 9;
      cell.backgroundColor = i === 0 ? C.primary : C.soft;
      text(cell, p.name, F.title(11), i === 0 ? C.onPrimary : C.muted);
      text(cell, p.time, F.time(12), i === 0 ? C.onPrimary : C.text);
    });
  } else {
    text(pr, "Set the home location for prayer times", F.small(12), C.muted);
  }
  pr.addSpacer();
  w.addSpacer(10);
  if (s.feed.bins) {
    binsLine(w, s.feed, 12);
    w.addSpacer(8);
  }
  const cal = column(w, 5);
  cal.url = link("calendar");
  const budget = s.feed.bins ? 3 : 4;
  const todayN = Math.min(v.today.events.length, Math.max(2, budget - Math.min(2, v.tomorrow.events.length)));
  line(cal, "Today", F.head(12), C.secondary);
  if (!v.today.events.length) line(cal, "Nothing more today", F.small(12), C.muted);
  for (const e of v.today.events.slice(0, todayN)) eventRow(cal, e, { bar: 28, title: 14, time: 11, badge: 20 });
  const todayMore = v.today.events.length - todayN + v.today.more;
  if (todayMore > 0) line(cal, "+" + todayMore + " more today", F.small(10), C.faint);
  const tomorrowN = Math.max(1, budget - Math.max(todayN, 1));
  cal.addSpacer(3);
  line(cal, "Tomorrow", F.head(12), C.secondary);
  if (!v.tomorrow.events.length) line(cal, "Nothing on", F.small(12), C.muted);
  for (const e of v.tomorrow.events.slice(0, tomorrowN)) eventRow(cal, e, { bar: 28, title: 14, time: 11, badge: 20 });
  w.addSpacer();
  // Tasks and groceries side by side.
  const lists = row(w, 12);
  lists.topAlignContent();
  const tasks = column(lists, 2);
  tasks.url = link("tasks");
  const th = tasksLine(tasks, s.feed, 12);
  th.addSpacer();
  for (const t of s.feed.tasks.today.slice(0, 2)) {
    const r = row(tasks, 3);
    if (t.private) symbol(r, "lock.fill", 9, C.faint);
    text(r, t.title, F.small(11), t.overdue ? C.error : C.muted);
    r.addSpacer();
  }
  const groc = column(lists, 2);
  groc.url = link("groceries");
  const gh = groceriesLine(groc, s.feed, 12);
  gh.addSpacer();
  for (const name of s.feed.groceries.first.slice(0, 2)) line(groc, name, F.small(11), C.muted);
  w.addSpacer(8);
  footer(w, s, now, 10);
}

// ---- Lock screen ----

function lockWidget(w, family, s, v, now) {
  w.url = link(focusTab(v, now));
  const ev = v.nextEvent;
  // The time first, so a long title can't push it off the lock screen.
  const evText = ev ? startTime(ev) + " " + ev.title : "";
  if (family === "accessoryInline") {
    const parts = [];
    if (v.next) parts.push(v.next.name + " " + v.next.time);
    if (ev) parts.push(evText);
    text(w, parts.join(" · ") || "Home OS", Font.systemFont(12), C.white);
    return;
  }
  if (family === "accessoryCircular") {
    w.addAccessoryWidgetBackground = true;
    if (v.next) {
      text(w, v.next.name.slice(0, 3), F.head(11), C.white).centerAlignText();
      text(w, v.next.time.replace(/ [ap]m$/, ""), F.time(13), C.white).centerAlignText();
    } else {
      symbol(w, "moon.stars", 20, C.white);
    }
    return;
  }
  // Rectangular: the next prayer, the next event, and when it was updated.
  const head = row(w, 4);
  symbol(head, "moon.stars.fill", 12, C.white);
  text(head, v.next ? v.next.name + " " + v.next.time : "Prayer times not set", F.head(14), C.white);
  head.addSpacer();
  line(w, ev ? evText : "Nothing more today", Font.mediumSystemFont(12), C.white);
  line(w, (s.problem === "offline" ? "Offline · " : "Updated ") + updatedText(s.fetchedAt, now), Font.systemFont(10), C.white).textOpacity = 0.7;
}

// ---- States with no feed ----

function messageWidget(w, family, title, body, url) {
  w.url = url;
  if (family && family.indexOf("accessory") === 0) {
    if (family === "accessoryCircular") symbol(w, "exclamationmark.circle", 22, C.white);
    else {
      line(w, "Home OS", F.head(12), C.white);
      line(w, title, Font.systemFont(12), C.white, 2);
    }
    return;
  }
  const small = family === "small";
  w.setPadding(14, 14, 14, 14);
  const head = row(w, 6);
  symbol(head, "house.fill", 13, C.primary);
  text(head, "Home OS", F.head(13), C.primary);
  head.addSpacer();
  w.addSpacer(8);
  line(w, title, F.title(small ? 14 : 16), C.text, 2);
  w.addSpacer(4);
  line(w, body, F.small(small ? 11 : 13), C.muted, small ? 5 : 3);
  w.addSpacer();
}

// ---- Main ----

async function main() {
  const now = new Date();
  const family = config.widgetFamily || "medium";
  const { key, moved } = rememberKey();
  const s = await load(key);
  const w = new ListWidget();
  const lock = family.indexOf("accessory") === 0;
  if (!lock) w.backgroundColor = C.bg;

  if (s.problem === "setup") {
    messageWidget(w, family, "Finish setting up", "In Home OS, open Settings, then Home screen widget, and copy the script again.", APP + "/?tab=settings");
  } else if (s.problem === "revoked") {
    messageWidget(w, family, "This widget's key was turned off", "Make a new key in Home OS: Settings, then Home screen widget.", APP + "/?tab=settings");
  } else if (!s.feed) {
    messageWidget(w, family, "Can't reach Home OS", "It will try again in a few minutes.", APP);
    w.refreshAfterDate = new Date(now.getTime() + 15 * MINUTE);
  } else {
    const v = asOfNow(s.feed, now);
    if (family === "small") smallWidget(w, s, v, now);
    else if (family === "large" || family === "extraLarge") largeWidget(w, s, v, now);
    else if (lock) lockWidget(w, family, s, v, now);
    else mediumWidget(w, s, v, now);
    const soon = s.problem ? now.getTime() + 15 * MINUTE : Math.min(s.feed.refreshAfter || 0, v.next ? v.next.at + MINUTE : Infinity);
    w.refreshAfterDate = new Date(Math.max(soon, now.getTime() + 5 * MINUTE));
  }

  if (config.runsInWidget || config.runsInAccessoryWidget) {
    Script.setWidget(w);
  } else {
    if (moved) {
      const a = new Alert();
      a.title = "Widget key saved";
      a.message =
        moved === "moved"
          ? "The key is in Scriptable's Keychain and has been removed from this script. Now add the widget to your home screen."
          : moved === "kept"
            ? "The key is in Scriptable's Keychain. This script still contains it: delete the key from the line starting const SETUP_KEY, keeping the quotes."
            : "Scriptable's Keychain couldn't be used, so the key stays in this script. The widget still works.";
      a.addAction("OK");
      await a.presentAlert();
    }
    if (family === "small") await w.presentSmall();
    else if (family === "large") await w.presentLarge();
    else await w.presentMedium();
  }
  Script.complete();
}

await main();
