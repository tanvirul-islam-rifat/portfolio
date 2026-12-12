/**
 * GET    /api/monitor/visits?from=<ms>&to=<ms>&offset=<n>   visits, newest first
 * DELETE /api/monitor/visits?id=<visit id>                  one record
 * DELETE /api/monitor/visits?visitor=<visitor id>           every record of a visitor
 */
import { requireOwner } from "../_lib/auth.js";
import { isSameOrigin, json } from "../_lib/http.js";
import { deleteVisit, deleteVisitor, listVisits } from "../_lib/store.js";

const ID_RE = /^[A-Za-z0-9_-]{16,40}$/;
const int = (v, d) => {
  const n = Number.parseInt(v ?? "", 10);
  return Number.isFinite(n) && n >= 0 ? n : d;
};

export async function GET(request) {
  const denied = await requireOwner(request);
  if (denied) return denied;
  const q = new URL(request.url).searchParams;
  const now = Date.now();
  const to = Math.min(int(q.get("to"), now), now + 60_000);
  const from = Math.max(0, Math.min(int(q.get("from"), now - 30 * 864e5), to));
  const offset = Math.min(int(q.get("offset"), 0), 1_000_000);
  try {
    return json(await listVisits({ from, to, offset, limit: 1000 }));
  } catch {
    return json({ error: "storage" }, 503);
  }
}

export async function DELETE(request) {
  const denied = await requireOwner(request);
  if (denied) return denied;
  if (!isSameOrigin(request)) return json({ error: "forbidden" }, 403);
  const q = new URL(request.url).searchParams;
  const id = q.get("id");
  const visitor = q.get("visitor");
  try {
    if (id && ID_RE.test(id)) return json({ deleted: await deleteVisit(id) });
    if (visitor && ID_RE.test(visitor)) return json({ deleted: await deleteVisitor(visitor) });
  } catch {
    return json({ error: "storage" }, 503);
  }
  return json({ error: "bad request" }, 400);
}
