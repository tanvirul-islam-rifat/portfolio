/**
 * GET /monitor (rewritten here by vercel.json).
 * Without a valid session this returns the sign-in form and no dashboard code.
 */
import { getSession, totpRequired } from "./_lib/auth.js";
import { PRIVATE_HEADERS } from "./_lib/http.js";
import { dashboardPage, loginPage } from "./_lib/pages.js";

const html = (body, status) =>
  new Response(body, { status, headers: { ...PRIVATE_HEADERS, "Content-Type": "text/html; charset=utf-8" } });

export async function GET(request) {
  if (await getSession(request)) return html(dashboardPage(), 200);
  const q = new URL(request.url).searchParams;
  return html(loginPage({ error: q.get("e") || "", minutes: q.get("t"), totp: totpRequired() }), 401);
}
