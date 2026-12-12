/** Small helpers for Web-standard Request/Response handlers. */

export const SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "X-Frame-Options": "DENY",
  "Cross-Origin-Opener-Policy": "same-origin",
  "Content-Security-Policy":
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
};

/** Headers for anything owner-only: never cached, never indexed. */
export const PRIVATE_HEADERS = {
  ...SECURITY_HEADERS,
  "Cache-Control": "no-store, max-age=0",
  "X-Robots-Tag": "noindex, nofollow, noarchive",
};

export function json(data, status = 200, headers = {}) {
  const h = new Headers({ "Content-Type": "application/json; charset=utf-8", ...PRIVATE_HEADERS });
  for (const [k, v] of Object.entries(headers)) {
    if (Array.isArray(v)) v.forEach((x) => h.append(k, x));
    else h.set(k, v);
  }
  return new Response(JSON.stringify(data), { status, headers: h });
}

export const empty = (status = 204, headers = {}) => {
  const h = new Headers({ "Cache-Control": "no-store", "X-Robots-Tag": "noindex" });
  for (const [k, v] of Object.entries(headers)) {
    if (Array.isArray(v)) v.forEach((x) => h.append(k, x));
    else h.set(k, v);
  }
  return new Response(null, { status, headers: h });
};

export function getCookies(request) {
  const out = {};
  const raw = request.headers.get("cookie") || "";
  for (const part of raw.split(";")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    if (!k || k in out) continue;
    try {
      out[k] = decodeURIComponent(part.slice(i + 1).trim());
    } catch {
      out[k] = part.slice(i + 1).trim();
    }
  }
  return out;
}

export function cookie(name, value, { maxAge, httpOnly = true, sameSite = "Lax", path = "/" } = {}) {
  let c = `${name}=${encodeURIComponent(value)}; Path=${path}; Secure; SameSite=${sameSite}`;
  if (httpOnly) c += "; HttpOnly";
  if (maxAge !== undefined) c += `; Max-Age=${maxAge}`;
  return c;
}

const IP_RE = /^[0-9a-fA-F:.]{2,45}$/;

/** Client IP as Vercel reports it. */
export function clientIp(request) {
  const xff = (request.headers.get("x-forwarded-for") || "").split(",")[0].trim();
  if (IP_RE.test(xff)) return xff;
  const real = (request.headers.get("x-real-ip") || "").trim();
  return IP_RE.test(real) ? real : "unknown";
}

function hostOf(request) {
  return (request.headers.get("x-forwarded-host") || request.headers.get("host") || "").toLowerCase();
}

/**
 * True only for requests made by this site's own pages.
 * Browsers send Sec-Fetch-Site and/or Origin on POST, fetch(keepalive) and sendBeacon.
 */
export function isSameOrigin(request) {
  const site = request.headers.get("sec-fetch-site");
  if (site) return site === "same-origin"; // set by the browser, can't be forged by page scripts
  const origin = request.headers.get("origin");
  if (!origin || origin === "null") return false;
  try {
    return new URL(origin).host.toLowerCase() === hostOf(request);
  } catch {
    return false;
  }
}

/** Reads a body with a hard size cap. Returns null if it is too big. */
export async function readText(request, maxBytes) {
  const len = Number(request.headers.get("content-length") || 0);
  if (len > maxBytes) return null;
  const text = await request.text();
  return new TextEncoder().encode(text).length > maxBytes ? null : text;
}

/** Strips control characters and trims. Used on every visitor-supplied string. */
export const clean = (s, max) =>
  String(s ?? "")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, " ")
    .trim()
    .slice(0, max);
