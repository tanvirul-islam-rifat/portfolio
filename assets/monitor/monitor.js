/**
 * Visitor monitor dashboard (owner only; the API enforces that).
 *
 * Security: every visitor-supplied value (name, email, referrer, user-agent…)
 * is rendered with textContent / createTextNode through h(), never as HTML.
 */
import { $, $$, h, store } from "/assets/js/modules/utils.js";

const DAY = 864e5;
const REFRESH_MS = 30_000;
const PAGE_SIZE = 25;
const DHAKA = "Asia/Dhaka";

const S = {
  range: store.get("vm-range", "30"),
  tz: store.get("vm-tz", DHAKA),
  showBots: false,
  records: new Map(),
  visitors: {},
  newIds: new Set(),
  loadedFrom: Infinity,
  summary: null,
  search: "",
  filters: { from: "", to: "", country: "", device: "", returning: "", named: false },
  sort: { key: "ts", dir: -1 },
  page: 0,
  refreshing: false,
  lastOk: 0,
};

/* ---------- formatting ---------- */

const regionNames = (() => {
  try {
    return new Intl.DisplayNames(["en"], { type: "region" });
  } catch {
    return null;
  }
})();

const flag = (cc) =>
  /^[A-Z]{2}$/.test(cc || "") ? String.fromCodePoint(...[...cc].map((c) => 0x1f1a5 + c.charCodeAt(0))) : "🌐";

const countryName = (cc) => {
  if (!cc) return "Unknown";
  try {
    return regionNames?.of(cc) || cc;
  } catch {
    return cc;
  }
};

const fmtCache = new Map();
function fmt(ts, opts) {
  const key = S.tz + JSON.stringify(opts);
  if (!fmtCache.has(key)) fmtCache.set(key, new Intl.DateTimeFormat("en-GB", { timeZone: S.tz, ...opts }));
  return fmtCache.get(key).format(new Date(ts));
}
const fmtShort = (ts) => fmt(ts, { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const fmtLong = (ts) =>
  fmt(ts, {
    weekday: "short",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
    timeZoneName: "short",
  });
const tzLabel = () => (S.tz === DHAKA ? "Dhaka" : "UTC");

function partsIn(timeZone, ts) {
  const p = {};
  for (const x of new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
  }).formatToParts(new Date(ts)))
    p[x.type] = x.value;
  return p;
}
const dayKey = (ts, tz = S.tz) => {
  const p = partsIn(tz, ts);
  return `${p.year}-${p.month}-${p.day}`;
};
const hourIn = (ts, tz) => Number(partsIn(tz, ts).hour) % 24;

/** Epoch ms of 00:00 on "YYYY-MM-DD" in a time zone (Dhaka has no DST; UTC trivially). */
function startOfDate(ymd, tz = S.tz) {
  const [y, m, d] = ymd.split("-").map(Number);
  const guess = Date.UTC(y, m - 1, d);
  const p = partsIn(tz, guess);
  const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour);
  return guess - (asUtc - guess);
}
const todayStart = () => startOfDate(dayKey(Date.now(), DHAKA), DHAKA);

const duration = (ms) => {
  if (!ms) return "–";
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${String(s % 60).padStart(2, "0")}s`;
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;
};

const who = (r) => S.visitors[r.vid] || { visits: r.visitN || 1, name: "", email: "" };
const deviceLabel = (r) => [r.deviceVendor, r.deviceModel].filter(Boolean).join(" ") || cap(r.deviceType);
const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : "");
const sourceOf = (r) => r.utm?.source || r.refHost || "Direct";
const placeOf = (r) => [r.city, r.region, countryName(r.country)].filter(Boolean).join(", ");

/* ---------- API ---------- */

async function api(path, opts = {}) {
  const res = await fetch(path, { credentials: "same-origin", headers: { Accept: "application/json" }, ...opts });
  if (res.status === 401) {
    location.reload(); // session expired: the page answers with the sign-in form
    throw new Error("unauthorized");
  }
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

async function fetchRange(from, to) {
  let offset = 0;
  const got = [];
  do {
    const page = await api(`/api/monitor/visits?from=${Math.floor(from)}&to=${Math.ceil(to)}&offset=${offset}`);
    got.push(...page.records);
    Object.assign(S.visitors, page.visitors);
    offset = page.next;
  } while (offset !== null && offset < 50_000);
  return got;
}

function rangeStart(range = S.range) {
  const now = Date.now();
  if (range === "today") return todayStart();
  if (range === "all") return now - (S.summary?.retentionDays || 3650) * DAY;
  return now - Number(range) * DAY;
}

/** Makes sure everything from `from` onwards is loaded. */
async function ensureLoaded(from) {
  if (from >= S.loadedFrom) return;
  const to = S.loadedFrom === Infinity ? Date.now() + 60_000 : S.loadedFrom;
  for (const r of await fetchRange(from - 1, to)) S.records.set(r.id, r);
  S.loadedFrom = from;
}

async function refresh({ initial = false } = {}) {
  if (S.refreshing) return;
  S.refreshing = true;
  try {
    S.summary = await api("/api/monitor/summary");
    if (initial) {
      await ensureLoaded(rangeStart());
    } else {
      // Re-read the last 30 minutes: picks up new visits and updated time-on-page.
      const fresh = await fetchRange(Date.now() - 30 * 60_000, Date.now() + 60_000);
      let added = 0;
      for (const r of fresh) {
        if (!S.records.has(r.id) && (S.showBots || !r.bot)) {
          S.newIds.add(r.id);
          added++;
        }
        S.records.set(r.id, r);
      }
      if (added) toast(`${added} new visit${added > 1 ? "s" : ""}`);
    }
    S.lastOk = Date.now();
    setLive(true);
    banner("");
    render();
  } catch (err) {
    if (err.message !== "unauthorized") {
      setLive(false);
      banner("Couldn't reach the server. Retrying every 30 seconds.");
    }
  } finally {
    S.refreshing = false;
  }
}

/* ---------- filtering ---------- */

function inRange(r) {
  return r.ts >= rangeStart();
}

function filtered({ useFilters = true } = {}) {
  const f = S.filters;
  const from = f.from ? startOfDate(f.from) : -Infinity;
  const to = f.to ? startOfDate(f.to) + DAY : Infinity;
  const q = S.search.trim().toLowerCase();
  const out = [];
  for (const r of S.records.values()) {
    if (!inRange(r)) continue;
    if (!S.showBots && r.bot) continue;
    if (useFilters) {
      if (r.ts < from || r.ts >= to) continue;
      if (f.country && (r.country || "") !== f.country) continue;
      if (f.device && r.deviceType !== f.device) continue;
      if (f.returning === "new" && r.returning) continue;
      if (f.returning === "returning" && !r.returning) continue;
      const v = who(r);
      if (f.named && !v.name && !v.email) continue;
      if (q) {
        const hay = [v.name, v.email, r.ip, r.city, r.region, r.country, countryName(r.country), r.path, r.referrer, r.refHost, r.browser, r.os, r.deviceModel, r.deviceVendor, r.ua, r.lang]
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) continue;
      }
    }
    out.push(r);
  }
  return out;
}

const SORTERS = {
  ts: (r) => r.ts,
  name: (r) => who(r).name.toLowerCase() || "￿",
  email: (r) => who(r).email.toLowerCase() || "￿",
  ip: (r) => r.ip || "",
  place: (r) => placeOf(r).toLowerCase(),
  device: (r) => deviceLabel(r).toLowerCase(),
  browser: (r) => (r.browser || "").toLowerCase(),
  os: (r) => (r.os || "").toLowerCase(),
  screen: (r) => Number((r.screen || "0").split("×")[0]),
  lang: (r) => r.lang || "",
  ref: (r) => sourceOf(r).toLowerCase(),
  path: (r) => r.path || "",
  dur: (r) => r.dur || 0,
  visits: (r) => who(r).visits,
  bot: (r) => (r.bot ? 1 : 0),
};

function sorted(rows) {
  const key = SORTERS[S.sort.key] || SORTERS.ts;
  const dir = S.sort.dir;
  return rows
    .map((r) => [key(r), r])
    .sort((a, b) => (a[0] < b[0] ? -dir : a[0] > b[0] ? dir : b[1].ts - a[1].ts))
    .map((x) => x[1]);
}

/* ---------- rendering ---------- */

function render() {
  const base = filtered({ useFilters: false });
  const rows = filtered();
  renderCards(base);
  renderCharts(rows);
  renderFilterOptions(base);
  renderTable(rows);
  $("#tz-toggle").textContent = tzLabel();
  $("#notrack").textContent = S.summary?.notrack ? "Track this browser again" : "Don't track this browser";
}

function card(label, value, sub) {
  return h("div", { class: "card panel" }, h("span", { class: "card__value" }, value), h("span", { class: "card__label" }, label), sub ? h("span", { class: "card__sub" }, sub) : null);
}

function renderCards(base) {
  const c = S.summary?.counts?.[S.showBots ? "all" : "human"] || {};
  const unique = new Set(base.map((r) => r.vid)).size;
  const returning = base.filter((r) => r.returning).length;
  const countries = tally(base, (r) => r.country || "");
  const [topCc, topN] = countries[0] || ["", 0];
  const rangeName = { today: "today", 7: "7 days", 30: "30 days", 90: "90 days", all: "all time" }[S.range];
  $("#cards").replaceChildren(
    card("Total visits", num(c.total), "all retained"),
    card("Unique visitors", num(unique), rangeName),
    card("Today", num(c.today), "Dhaka day"),
    card("Last 7 days", num(c.last7)),
    card("Last 30 days", num(c.last30)),
    card("Returning", base.length ? `${Math.round((100 * returning) / base.length)}%` : "–", `of visits, ${rangeName}`),
    card("Top country", topCc ? `${flag(topCc)} ${topCc}` : "–", topCc ? `${countryName(topCc)} · ${topN}` : rangeName)
  );
}

const num = (n) => (Number.isFinite(n) ? n.toLocaleString("en-US") : "–");

function tally(rows, key) {
  const m = new Map();
  for (const r of rows) {
    const k = key(r);
    if (k === null || k === undefined) continue;
    m.set(k, (m.get(k) || 0) + 1);
  }
  return [...m].sort((a, b) => b[1] - a[1]);
}

/** Ranked horizontal bars: one hue, value as text, label never colour-only. */
function barList(title, entries, { label = (k) => k, limit = 8, total } = {}) {
  const sum = total ?? entries.reduce((s, [, v]) => s + v, 0);
  const max = entries[0]?.[1] || 1;
  const shown = entries.slice(0, limit);
  const rest = entries.slice(limit).reduce((s, [, v]) => s + v, 0);
  if (rest) shown.push(["__other", rest]);
  return h(
    "figure",
    { class: "chart panel" },
    h("figcaption", { class: "chart__title" }, title),
    shown.length
      ? h(
          "ol",
          { class: "bars" },
          shown.map(([k, v]) =>
            h(
              "li",
              { class: "bars__row", title: `${k === "__other" ? "Other" : label(k)}: ${v} (${Math.round((100 * v) / sum)}%)` },
              h("span", { class: "bars__label" }, k === "__other" ? "Other" : label(k)),
              h("span", { class: "bars__track" }, h("span", { class: "bars__fill", style: `width:${Math.max(2, (100 * v) / max)}%` })),
              h("span", { class: "bars__value" }, `${v}`, h("small", {}, ` ${Math.round((100 * v) / sum)}%`))
            )
          )
        )
      : h("p", { class: "chart__empty" }, "No data yet.")
  );
}

const SVG = "http://www.w3.org/2000/svg";
const svg = (tag, attrs = {}) => {
  const el = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  return el;
};

/** Vertical bars with a readout line for touch (hover tooltips don't exist on phones). */
function columns(title, points, { wide = false, every = 1 } = {}) {
  // Sized to the real width, so text and bars keep the same scale on a phone and a monitor.
  const W = Math.max(280, Math.round(($("#charts")?.clientWidth || 600) - 40));
  const H = 170;
  const pad = { t: 12, b: 22, l: 4, r: 4 };
  const n = Math.max(points.length, 1);
  const bw = (W - pad.l - pad.r) / n;
  const max = Math.max(1, ...points.map((p) => p.value));
  const readout = h("p", { class: "chart__readout", "aria-live": "polite" }, `Peak: ${max}. Tap a bar for details.`);
  const box = svg("svg", { viewBox: `0 0 ${W} ${H}`, class: "cols", role: "img", "aria-label": `${title}, peak ${max}` });
  box.append(svg("line", { x1: pad.l, x2: W - pad.r, y1: H - pad.b, y2: H - pad.b, class: "cols__axis" }));
  points.forEach((p, i) => {
    const bh = ((H - pad.t - pad.b) * p.value) / max;
    const x = pad.l + i * bw;
    const g = svg("g", { class: "cols__bar", tabindex: "0" });
    const hit = svg("rect", { x, y: pad.t, width: bw, height: H - pad.t - pad.b, class: "cols__hit" });
    const bar = svg("rect", {
      x: x + Math.min(1, bw * 0.15),
      y: H - pad.b - Math.max(bh, p.value ? 2 : 0),
      width: Math.max(1, bw - Math.min(2, bw * 0.3)),
      height: Math.max(bh, p.value ? 2 : 0),
      rx: Math.min(3, bw / 4),
    });
    const t = svg("title");
    t.textContent = `${p.label}: ${p.value}`;
    g.append(t, hit, bar);
    const show = () => (readout.textContent = `${p.label}: ${p.value} visit${p.value === 1 ? "" : "s"}`);
    g.addEventListener("pointerenter", show);
    g.addEventListener("click", show);
    g.addEventListener("focus", show);
    box.append(g);
    if (i % every === 0) {
      const tx = svg("text", { x: x + bw / 2, y: H - 6, class: "cols__tick", "text-anchor": "middle" });
      tx.textContent = p.tick ?? "";
      box.append(tx);
    }
  });
  return h("figure", { class: `chart panel${wide ? " chart--wide" : ""}` }, h("figcaption", { class: "chart__title" }, title), box, readout);
}

function renderCharts(rows) {
  // Visits per day across the selected range, in the selected time zone.
  let start = rangeStart();
  if (S.range === "all") {
    start = Date.now();
    for (const r of rows) if (r.ts < start) start = r.ts;
  }
  const days = [];
  for (let t = startOfDate(dayKey(start)); t <= Date.now() && days.length < 400; t += DAY) days.push(dayKey(t + DAY / 2));
  const perDay = new Map(days.map((d) => [d, 0]));
  for (const r of rows) {
    const k = dayKey(r.ts);
    if (perDay.has(k)) perDay.set(k, perDay.get(k) + 1);
  }
  const every = Math.ceil(days.length / 8);
  const dayPoints = days.map((d) => ({
    label: new Date(`${d}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }),
    tick: new Date(`${d}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }),
    value: perDay.get(d),
  }));

  const hours = Array(24).fill(0);
  for (const r of rows) hours[hourIn(r.ts, DHAKA)]++;
  const hourPoints = hours.map((v, i) => ({ label: `${String(i).padStart(2, "0")}:00–${String(i).padStart(2, "0")}:59 Dhaka`, tick: i % 3 === 0 ? String(i) : "", value: v }));

  $("#charts").replaceChildren(
    columns(`Visits per day (${tzLabel()})`, dayPoints, { wide: true, every }),
    columns("Visits by hour (Asia/Dhaka)", hourPoints, { wide: true }),
    barList("Top countries", tally(rows, (r) => r.country || ""), { label: (cc) => `${flag(cc)} ${countryName(cc)}` }),
    barList("Top cities", tally(rows, (r) => (r.city ? `${r.city}, ${r.country}` : null))),
    barList("Devices", tally(rows, (r) => cap(r.deviceType) || "Unknown")),
    barList("Browsers", tally(rows, (r) => r.browser || "Unknown")),
    barList("Operating systems", tally(rows, (r) => r.os || "Unknown")),
    barList("Referrers and sources", tally(rows, sourceOf)),
    barList("Top pages", tally(rows, (r) => r.path || "/"))
  );
}

function renderFilterOptions(base) {
  const fill = (sel, entries, label) => {
    const cur = sel.value;
    sel.replaceChildren(h("option", { value: "" }, "Any"), ...entries.map(([k, v]) => h("option", { value: k }, `${label(k)} (${v})`)));
    sel.value = entries.some(([k]) => k === cur) ? cur : "";
  };
  fill($("#f-country"), tally(base, (r) => r.country || ""), (cc) => (cc ? `${flag(cc)} ${countryName(cc)}` : "Unknown"));
  fill($("#f-device"), tally(base, (r) => r.deviceType || "other"), cap);
  const n = Object.values(S.filters).filter(Boolean).length;
  $("#filter-count").textContent = n ? `(${n})` : "";
}

const COLUMNS = [
  ["ts", "Time"],
  ["name", "Name"],
  ["email", "Email"],
  ["ip", "IP"],
  ["place", "Location (approx.)"],
  ["device", "Device"],
  ["browser", "Browser"],
  ["os", "OS"],
  ["screen", "Screen"],
  ["lang", "Language"],
  ["ref", "Referrer"],
  ["path", "Page"],
  ["dur", "Time on page"],
  ["visits", "Visits"],
  ["bot", "Bot"],
];

function renderHead() {
  $("#thead-row").replaceChildren(
    ...COLUMNS.map(([key, label]) => {
      const active = S.sort.key === key;
      return h(
        "th",
        { scope: "col", "aria-sort": active ? (S.sort.dir < 0 ? "descending" : "ascending") : "none" },
        h(
          "button",
          {
            type: "button",
            class: "th-sort",
            onclick: () => {
              S.sort = { key, dir: active ? -S.sort.dir : key === "ts" || key === "visits" || key === "dur" ? -1 : 1 };
              S.page = 0;
              renderHead();
              renderTable(filtered());
            },
          },
          label,
          h("span", { class: "th-sort__arrow", "aria-hidden": "true" }, active ? (S.sort.dir < 0 ? "▼" : "▲") : "")
        )
      );
    })
  );
}

function cell(label, ...content) {
  const empty = content.length === 1 && content[0] === "–";
  return h("td", { "data-label": label, class: empty ? "is-empty" : false }, ...content);
}

function renderTable(rows) {
  const all = sorted(rows);
  const pages = Math.max(1, Math.ceil(all.length / PAGE_SIZE));
  S.page = Math.min(S.page, pages - 1);
  const slice = all.slice(S.page * PAGE_SIZE, (S.page + 1) * PAGE_SIZE);
  $("#tbody").replaceChildren(
    ...slice.map((r) => {
      const v = who(r);
      const tr = h(
        "tr",
        { class: [S.newIds.has(r.id) ? "is-new" : "", r.bot ? "is-bot" : ""].join(" ").trim(), "data-id": r.id },
        cell("Time", h("button", { type: "button", class: "row-open", onclick: () => openDrawer(r.id) }, fmtShort(r.ts))),
        cell("Name", v.name || "–"),
        cell("Email", v.email || "–"),
        cell("IP", r.ip || "–"),
        cell("Location", `${flag(r.country)} ${placeOf(r) || "Unknown"}`),
        cell("Device", deviceLabel(r) || "–"),
        cell("Browser", [r.browser, r.browserVersion?.split(".")[0]].filter(Boolean).join(" ") || "–"),
        cell("OS", [r.os, r.osVersion].filter(Boolean).join(" ") || "–"),
        cell("Screen", r.screen || "–"),
        cell("Language", r.lang || r.acceptLanguage?.split(",")[0] || "–"),
        cell("Referrer", sourceOf(r)),
        cell("Page", r.path || "/"),
        cell("Time on page", duration(r.dur)),
        cell("Visits", String(v.visits || r.visitN || 1)),
        cell("Bot", r.bot ? h("span", { class: "tag tag--bot", title: r.botReason || "" }, "Bot") : "–")
      );
      tr.addEventListener("click", (e) => {
        if (!e.target.closest("button")) openDrawer(r.id);
      });
      return tr;
    })
  );
  $("#empty").hidden = all.length > 0;
  $("#row-count").textContent = `(${all.length.toLocaleString("en-US")})`;
  $("#page-info").textContent = `${S.page + 1} / ${pages}`;
  $("#prev").disabled = S.page === 0;
  $("#next").disabled = S.page >= pages - 1;
}

/* ---------- detail drawer ---------- */

function openDrawer(id) {
  const r = S.records.get(id);
  if (!r) return;
  S.newIds.delete(id);
  const v = who(r);
  const rows = [
    ["Time", fmtLong(r.ts)],
    ["Name", v.name || "–"],
    ["Email", v.email || "–"],
    ["Visitor ID", r.vid],
    ["Visit", `#${r.visitN || 1} of ${v.visits || r.visitN || 1}${r.returning ? " (returning)" : " (new)"}`],
    ["IP", r.ip || "–"],
    ["Location (approx.)", `${flag(r.country)} ${placeOf(r) || "Unknown"}`],
    ["Coordinates", Number.isFinite(r.lat) && Number.isFinite(r.lon) ? `${r.lat}, ${r.lon}` : "–"],
    ["IP time zone", r.geoTz || "–"],
    ["Browser time zone", r.tz || "–"],
    ["Device", `${deviceLabel(r) || "–"} (${r.deviceType || "?"})`],
    ["Browser", [r.browser, r.browserVersion].filter(Boolean).join(" ") || "–"],
    ["OS", [r.os, r.osVersion].filter(Boolean).join(" ") || "–"],
    ["Screen", r.screen ? `${r.screen}${r.dpr ? ` @${r.dpr}x` : ""}` : "–"],
    ["Viewport", r.viewport || "–"],
    ["Language", r.lang || "–"],
    ["Accept-Language", r.acceptLanguage || "–"],
    ["Page", r.path || "/"],
    ["Pages this visit", String(r.pages || 1)],
    ["Referrer", r.referrer || "Direct"],
    ["UTM", Object.entries(r.utm || {}).map(([k, x]) => `${k}=${x}`).join(", ") || "–"],
    ["Time on page", duration(r.dur)],
    ["Scroll depth", r.scroll ? `${r.scroll}%` : "–"],
    ["Clicked contact", r.contact ? "Yes" : "No"],
    ["Bot", r.bot ? `Yes: ${r.botReason}` : "No"],
    ["User-Agent", r.ua || "–"],
  ];
  const actions = h("div", { class: "drawer__actions" });
  if (Number.isFinite(r.lat) && Number.isFinite(r.lon)) {
    actions.append(
      h(
        "a",
        {
          class: "btn btn--small",
          href: `https://www.google.com/maps?q=${encodeURIComponent(`${Number(r.lat)},${Number(r.lon)}`)}`,
          target: "_blank",
          rel: "noopener noreferrer",
        },
        "Open in Google Maps"
      )
    );
  }
  if (r.ip && r.ip !== "unknown") {
    actions.append(
      h(
        "button",
        {
          type: "button",
          class: "btn btn--small",
          onclick: async (e) => {
            try {
              await navigator.clipboard.writeText(r.ip);
              e.currentTarget.textContent = "Copied";
            } catch {
              e.currentTarget.textContent = "Copy failed";
            }
          },
        },
        "Copy IP"
      )
    );
  }
  actions.append(
    h("button", { type: "button", class: "btn btn--small btn--danger", onclick: () => remove({ id: r.id }) }, "Delete this visit"),
    h("button", { type: "button", class: "btn btn--small btn--danger", onclick: () => remove({ visitor: r.vid }) }, `Delete all ${v.visits || 1} from this visitor`)
  );
  $("#drawer-title").textContent = v.name ? `Visit by ${v.name}` : "Visit";
  $("#drawer-body").replaceChildren(
    actions,
    h("dl", { class: "facts" }, rows.flatMap(([k, x]) => [h("dt", {}, k), h("dd", {}, x)])),
    h("p", { class: "note" }, "Location is approximate and can be wrong for VPNs and mobile networks.")
  );
  $("#drawer").showModal();
  renderTable(filtered());
}

async function remove({ id, visitor }) {
  const msg = id ? "Delete this visit? This can't be undone." : "Delete every visit from this visitor, and their name and email? This can't be undone.";
  if (!confirm(msg)) return;
  try {
    const q = id ? `id=${encodeURIComponent(id)}` : `visitor=${encodeURIComponent(visitor)}`;
    const res = await api(`/api/monitor/visits?${q}`, { method: "DELETE" });
    for (const r of [...S.records.values()]) if (r.id === id || (visitor && r.vid === visitor)) S.records.delete(r.id);
    if (visitor) delete S.visitors[visitor];
    $("#drawer").close();
    toast(`Deleted ${res.deleted} record${res.deleted === 1 ? "" : "s"}`);
    S.summary = await api("/api/monitor/summary");
    render();
  } catch {
    toast("Delete failed");
  }
}

/* ---------- export ---------- */

const EXPORT_FIELDS = [
  ["time_utc", (r) => new Date(r.ts).toISOString()],
  ["time_local", (r) => fmtLong(r.ts)],
  ["name", (r) => who(r).name],
  ["email", (r) => who(r).email],
  ["visitor_id", (r) => r.vid],
  ["visit_number", (r) => r.visitN],
  ["returning", (r) => r.returning],
  ["ip", (r) => r.ip],
  ["country", (r) => r.country],
  ["region", (r) => r.region],
  ["city", (r) => r.city],
  ["lat", (r) => r.lat],
  ["lon", (r) => r.lon],
  ["device_type", (r) => r.deviceType],
  ["device", (r) => deviceLabel(r)],
  ["browser", (r) => `${r.browser || ""} ${r.browserVersion || ""}`.trim()],
  ["os", (r) => `${r.os || ""} ${r.osVersion || ""}`.trim()],
  ["screen", (r) => r.screen],
  ["viewport", (r) => r.viewport],
  ["language", (r) => r.lang],
  ["timezone", (r) => r.tz],
  ["referrer", (r) => r.referrer],
  ["source", sourceOf],
  ["utm", (r) => Object.entries(r.utm || {}).map(([k, v]) => `${k}=${v}`).join("&")],
  ["page", (r) => r.path],
  ["time_on_page_s", (r) => Math.round((r.dur || 0) / 1000)],
  ["scroll_pct", (r) => r.scroll],
  ["bot", (r) => r.bot],
  ["bot_reason", (r) => r.botReason],
  ["user_agent", (r) => r.ua],
];

/** Quotes a CSV cell and defuses spreadsheet formulas (=, +, -, @). */
function csvCell(v) {
  let s = v === null || v === undefined ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

function download(name, type, text) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = h("a", { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function exportData(kind) {
  const rows = sorted(filtered());
  const stamp = new Date().toISOString().slice(0, 10);
  if (kind === "csv") {
    const lines = [EXPORT_FIELDS.map(([k]) => k).join(","), ...rows.map((r) => EXPORT_FIELDS.map(([, f]) => csvCell(f(r))).join(","))];
    download(`visits-${stamp}.csv`, "text/csv;charset=utf-8", "﻿" + lines.join("\r\n"));
  } else {
    const visitors = {};
    for (const r of rows) visitors[r.vid] = who(r);
    download(`visits-${stamp}.json`, "application/json", JSON.stringify({ exported: new Date().toISOString(), visits: rows, visitors }, null, 2));
  }
  $("#menu").open = false;
}

/* ---------- chrome ---------- */

function toast(text) {
  const t = h("div", { class: "toast" }, h("p", { class: "toast__title" }, text));
  $("#toasts").append(t);
  setTimeout(() => {
    t.classList.add("is-leaving");
    setTimeout(() => t.remove(), 350);
  }, 3200);
}

function banner(text) {
  const b = $("#banner");
  b.textContent = text;
  b.hidden = !text;
}

function setLive(ok) {
  $("#live").classList.toggle("is-down", !ok);
  $("#live-text").textContent = ok ? "Live" : "Offline";
}

function initTheme() {
  const root = document.documentElement;
  const btn = $("#theme-toggle");
  const sync = () => {
    const light = root.dataset.theme === "light";
    btn.setAttribute("aria-pressed", String(light));
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", light ? "#f5ecd7" : "#15131f");
  };
  btn.addEventListener("click", () => {
    root.dataset.theme = root.dataset.theme === "light" ? "dark" : "light";
    try {
      localStorage.setItem("ni-theme", root.dataset.theme);
    } catch {
      /* storage blocked */
    }
    sync();
  });
  sync();
}

function bind() {
  initTheme();
  renderHead();

  $$("[data-range]").forEach((b) => {
    b.setAttribute("aria-pressed", String(b.dataset.range === S.range));
    b.addEventListener("click", async () => {
      S.range = b.dataset.range;
      store.set("vm-range", S.range);
      $$("[data-range]").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
      S.page = 0;
      try {
        await ensureLoaded(rangeStart());
      } catch {
        banner("Couldn't load that range.");
      }
      render();
    });
  });

  $("#show-bots").addEventListener("change", (e) => {
    S.showBots = e.target.checked;
    S.page = 0;
    render();
  });

  let timer;
  $("#search").addEventListener("input", (e) => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      S.search = e.target.value.slice(0, 100);
      S.page = 0;
      render();
    }, 150);
  });

  const bindFilter = (sel, key, prop = "value") =>
    $(sel).addEventListener("change", async (e) => {
      S.filters[key] = e.target[prop];
      S.page = 0;
      if (key === "from" && e.target.value) {
        const from = startOfDate(e.target.value);
        if (from < rangeStart()) {
          // A custom start before the selected range widens the range to "All".
          $$("[data-range]").find((b) => b.dataset.range === "all")?.click();
          return;
        }
      }
      render();
    });
  bindFilter("#f-from", "from");
  bindFilter("#f-to", "to");
  bindFilter("#f-country", "country");
  bindFilter("#f-device", "device");
  bindFilter("#f-returning", "returning");
  bindFilter("#f-named", "named", "checked");
  $("#f-reset").addEventListener("click", () => {
    S.filters = { from: "", to: "", country: "", device: "", returning: "", named: false };
    for (const id of ["#f-from", "#f-to", "#f-country", "#f-device", "#f-returning"]) $(id).value = "";
    $("#f-named").checked = false;
    render();
  });

  $("#prev").addEventListener("click", () => {
    S.page = Math.max(0, S.page - 1);
    renderTable(filtered());
  });
  $("#next").addEventListener("click", () => {
    S.page++;
    renderTable(filtered());
    $("#visits-title").scrollIntoView({ block: "start" });
  });

  $("#tz-toggle").addEventListener("click", () => {
    S.tz = S.tz === DHAKA ? "UTC" : DHAKA;
    store.set("vm-tz", S.tz);
    render();
  });

  $("#notrack").addEventListener("click", async () => {
    try {
      const on = !S.summary?.notrack;
      await api("/api/monitor/notrack", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ on }) });
      if (S.summary) S.summary.notrack = on;
      toast(on ? "This browser won't be tracked" : "This browser will be tracked again");
      render();
    } catch {
      toast("Couldn't change the setting");
    }
    $("#menu").open = false;
  });

  $("#export-csv").addEventListener("click", () => exportData("csv"));
  $("#export-json").addEventListener("click", () => exportData("json"));

  $("#drawer-close").addEventListener("click", () => $("#drawer").close());
  $("#drawer").addEventListener("click", (e) => {
    if (e.target === e.currentTarget) e.currentTarget.close(); // backdrop tap
  });

  document.addEventListener("click", (e) => {
    const menu = $("#menu");
    if (menu.open && !menu.contains(e.target)) menu.open = false;
  });

  // Charts are drawn at the container's width: redraw when it changes (e.g. phone rotation).
  let lastWidth = innerWidth;
  let resizeTimer;
  addEventListener("resize", () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (Math.abs(innerWidth - lastWidth) < 20) return;
      lastWidth = innerWidth;
      renderCharts(filtered());
    }, 200);
  });

  // Auto-refresh every 30 s while the tab is visible.
  setInterval(() => {
    if (!document.hidden) refresh();
  }, REFRESH_MS);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && Date.now() - S.lastOk > REFRESH_MS) refresh();
  });
}

bind();
refresh({ initial: true });
