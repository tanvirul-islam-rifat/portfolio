/** GET /api/monitor/summary — cheap all-time counters and settings for the dashboard. */
import { requireOwner } from "../_lib/auth.js";
import { config } from "../_lib/config.js";
import { getCookies, json } from "../_lib/http.js";
import { notificationsConfigured } from "../_lib/notify.js";
import { counts } from "../_lib/store.js";

export async function GET(request) {
  const denied = await requireOwner(request);
  if (denied) return denied;
  try {
    const c = config();
    return json({
      now: Date.now(),
      counts: await counts(),
      retentionDays: c.retentionDays,
      notrack: getCookies(request).vm_notrack === "1",
      notify: { on: c.notifyOn, configured: notificationsConfigured() },
    });
  } catch {
    return json({ error: "storage" }, 503);
  }
}
