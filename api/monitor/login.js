/**
 * POST /api/monitor/login
 * Accepts a plain HTML form (redirects back to /monitor) or JSON (answers JSON).
 * 5 failed attempts per 15 minutes per IP, then a 15-minute lockout.
 */
import { authConfigured, checkPassword, checkTotp, sessionCookie, totpRequired } from "../_lib/auth.js";
import { clientIp, isSameOrigin, json, readText, PRIVATE_HEADERS } from "../_lib/http.js";
import { loginFailed, loginStatus, loginSucceeded, LOGIN_LIMIT } from "../_lib/ratelimit.js";
import { login } from "../_lib/schema.js";

const redirect = (to, setCookie) => {
  const h = new Headers({ ...PRIVATE_HEADERS, Location: to });
  if (setCookie) h.append("Set-Cookie", setCookie);
  return new Response(null, { status: 303, headers: h });
};

export async function POST(request) {
  const isForm = (request.headers.get("content-type") || "").includes("application/x-www-form-urlencoded");
  const fail = (status, error, extra = {}) =>
    isForm
      ? redirect(`/monitor?e=${encodeURIComponent(error)}${extra.retryAfter ? `&t=${Math.ceil(extra.retryAfter / 60)}` : ""}`)
      : json({ error, ...extra }, status, extra.retryAfter ? { "Retry-After": String(extra.retryAfter) } : {});

  if (!isSameOrigin(request)) return json({ error: "forbidden" }, 403);
  if (!authConfigured()) return fail(503, "not-configured");

  const ip = clientIp(request);
  let status;
  try {
    status = await loginStatus(ip);
  } catch {
    return fail(503, "storage");
  }
  if (status.locked) return fail(429, "locked", { retryAfter: status.retryAfter });

  const text = await readText(request, 2048);
  let input;
  try {
    const raw = isForm ? Object.fromEntries(new URLSearchParams(text || "")) : JSON.parse(text || "{}");
    input = login.parse(raw);
  } catch {
    return fail(400, "invalid");
  }

  const passwordOk = await checkPassword(input.password);
  const codeOk = totpRequired() ? checkTotp(input.code) : true;
  if (!passwordOk || !codeOk) {
    const count = await loginFailed(ip);
    if (count >= LOGIN_LIMIT) return fail(429, "locked", { retryAfter: 15 * 60 });
    return fail(401, "wrong", { attemptsLeft: LOGIN_LIMIT - count });
  }

  await loginSucceeded(ip);
  const setCookie = await sessionCookie();
  if (isForm) return redirect("/monitor", setCookie);
  return json({ ok: true }, 200, { "Set-Cookie": setCookie });
}
