/** GET /api/cron/digest — weekly (vercel.json). Emails / messages a 7-day summary. */
import { config } from "../_lib/config.js";
import { requireCron } from "../_lib/cron.js";
import { json } from "../_lib/http.js";
import { notificationsConfigured, send } from "../_lib/notify.js";
import { listVisits } from "../_lib/store.js";

const top = (rows, key, n = 5) => {
  const m = new Map();
  for (const r of rows) {
    const k = key(r);
    if (k) m.set(k, (m.get(k) || 0) + 1);
  }
  return [...m].sort((a, b) => b[1] - a[1]).slice(0, n);
};

export function buildDigest(records, visitors) {
  const rows = records.filter((r) => !r.bot);
  const unique = new Set(rows.map((r) => r.vid)).size;
  const returning = rows.filter((r) => r.returning).length;
  const fmt = (list) => (list.length ? list.map(([k, v]) => `  ${k}: ${v}`).join("\n") : "  (none)");
  const named = Object.values(visitors).filter((v) => v.name || v.email);
  return [
    `Visits: ${rows.length} from ${unique} visitors (${rows.length ? Math.round((100 * returning) / rows.length) : 0}% returning)`,
    `Bots filtered out: ${records.length - rows.length}`,
    "",
    "Top countries:",
    fmt(top(rows, (r) => r.country || "unknown")),
    "Top sources:",
    fmt(top(rows, (r) => r.utm?.source || r.refHost || "direct")),
    "Top pages:",
    fmt(top(rows, (r) => r.path)),
    "",
    named.length ? `Said hello:\n${named.map((v) => `  ${v.name || "-"} <${v.email || "-"}>`).join("\n")}` : "Nobody said hello this week.",
  ].join("\n");
}

export async function GET(request) {
  const denied = requireCron(request);
  if (denied) return denied;
  const c = config();
  if (!c.digestEnabled || !notificationsConfigured()) return json({ ok: true, sent: false });
  try {
    const now = Date.now();
    const records = [];
    const visitors = {};
    let offset = 0;
    do {
      const page = await listVisits({ from: now - 7 * 864e5, to: now, offset, limit: 1000 });
      records.push(...page.records);
      Object.assign(visitors, page.visitors);
      offset = page.next;
    } while (offset !== null && offset < 20000);
    const text = buildDigest(records, visitors) + (c.siteUrl ? `\n\n${c.siteUrl}/monitor` : "");
    await send("Weekly visitor digest", text);
    return json({ ok: true, sent: true });
  } catch {
    return json({ error: "storage" }, 503);
  }
}
