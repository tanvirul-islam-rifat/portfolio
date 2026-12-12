/**
 * POST /api/monitor/notrack  {"on": true|false}
 * Sets a cookie on this browser so its visits are never logged.
 * Readable by the page too, so the beacon doesn't even send.
 */
import { requireOwner } from "../_lib/auth.js";
import { cookie, isSameOrigin, json, readText } from "../_lib/http.js";

export async function POST(request) {
  const denied = await requireOwner(request);
  if (denied) return denied;
  if (!isSameOrigin(request)) return json({ error: "forbidden" }, 403);
  let on = true;
  try {
    on = JSON.parse((await readText(request, 256)) || "{}").on !== false;
  } catch {
    /* default: on */
  }
  const c = on
    ? cookie("vm_notrack", "1", { maxAge: 400 * 86400, httpOnly: false })
    : cookie("vm_notrack", "", { maxAge: 0, httpOnly: false });
  return json({ notrack: on }, 200, { "Set-Cookie": c });
}
