/** POST /api/monitor/logout — clears the session cookie. */
import { clearSessionCookie } from "../_lib/auth.js";
import { isSameOrigin, json, PRIVATE_HEADERS } from "../_lib/http.js";

export async function POST(request) {
  if (!isSameOrigin(request)) return json({ error: "forbidden" }, 403);
  const h = new Headers({ ...PRIVATE_HEADERS, Location: "/monitor" });
  h.append("Set-Cookie", clearSessionCookie());
  return new Response(null, { status: 303, headers: h });
}
