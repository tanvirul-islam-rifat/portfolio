/** GET /api/cron/retention — daily (vercel.json). Deletes visits older than RETENTION_DAYS. */
import { config } from "../_lib/config.js";
import { requireCron } from "../_lib/cron.js";
import { json } from "../_lib/http.js";
import { purgeOlderThan } from "../_lib/store.js";

export async function GET(request) {
  const denied = requireCron(request);
  if (denied) return denied;
  const cutoff = Date.now() - config().retentionDays * 864e5;
  try {
    return json({ ok: true, cutoff, removed: await purgeOlderThan(cutoff) });
  } catch {
    return json({ error: "storage" }, 503);
  }
}
