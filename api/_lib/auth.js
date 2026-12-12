/**
 * Owner authentication: bcrypt password (+ optional TOTP), then a signed
 * HS256 JWT in an httpOnly, Secure, SameSite=Strict cookie for 7 days.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import bcrypt from "bcryptjs";
import { SignJWT, jwtVerify } from "jose";
import { config } from "./config.js";
import { cookie, getCookies, json } from "./http.js";

export const SESSION_COOKIE = "__Host-vm_session";
export const SESSION_TTL = 7 * 24 * 60 * 60;
const ISSUER = "visitor-monitor";
const AUDIENCE = "owner";

// A real bcrypt hash of a random string, compared against when no hash is
// configured, so a missing configuration takes as long as a wrong password.
const DUMMY_HASH = "$2b$12$RrsyMpqve43CGullR.eLh.p44KYUl6ajHcvFmR0ktM.xB03bWYdOG";

function secretKey() {
  const { sessionSecret } = config();
  if (sessionSecret.length < 32) throw new Error("SESSION_SECRET must be at least 32 characters");
  return new TextEncoder().encode(sessionSecret);
}

export function authConfigured() {
  const c = config();
  return /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/.test(c.passwordHash) && c.sessionSecret.length >= 32;
}

/** bcrypt.compare is constant-time over the hash; the caller rate-limits. */
export async function checkPassword(password) {
  const { passwordHash } = config();
  const usable = /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/.test(passwordHash);
  try {
    const ok = await bcrypt.compare(String(password || "").slice(0, 200), usable ? passwordHash : DUMMY_HASH);
    return ok && usable;
  } catch {
    return false;
  }
}

/* ---------- TOTP (RFC 6238, SHA-1, 6 digits, 30 s) ---------- */

const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function base32Decode(s) {
  const clean = s.toUpperCase().replace(/[^A-Z2-7]/g, "");
  let bits = 0;
  let value = 0;
  const out = [];
  for (const ch of clean) {
    value = (value << 5) | B32.indexOf(ch);
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export function totpAt(secret, counter) {
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(counter));
  const mac = createHmac("sha1", base32Decode(secret)).update(buf).digest();
  const off = mac[mac.length - 1] & 15;
  const code = (mac.readUInt32BE(off) & 0x7fffffff) % 1_000_000;
  return String(code).padStart(6, "0");
}

export function totpRequired() {
  return config().totpSecret.length >= 16;
}

/** Accepts the current code and one step either side (clock drift). */
export function checkTotp(code, now = Date.now()) {
  const { totpSecret } = config();
  const given = Buffer.from(String(code || "").replace(/\s/g, "").padEnd(6, "x").slice(0, 6));
  const step = Math.floor(now / 30000);
  let ok = false;
  for (const d of [-1, 0, 1]) {
    // No early exit: every candidate is compared in constant time.
    if (timingSafeEqual(given, Buffer.from(totpAt(totpSecret, step + d)))) ok = true;
  }
  return ok;
}

/* ---------- Sessions ---------- */

export async function sessionCookie() {
  const token = await new SignJWT({ role: "owner" })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setSubject("owner")
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(`${SESSION_TTL}s`)
    .sign(secretKey());
  return cookie(SESSION_COOKIE, token, { maxAge: SESSION_TTL, sameSite: "Strict" });
}

export const clearSessionCookie = () => cookie(SESSION_COOKIE, "", { maxAge: 0, sameSite: "Strict" });

/** Returns the session payload, or null if there is no valid session. */
export async function getSession(request) {
  const token = getCookies(request)[SESSION_COOKIE];
  if (!token || token.length > 2000 || !authConfigured()) return null;
  try {
    const { payload } = await jwtVerify(token, secretKey(), {
      algorithms: ["HS256"],
      issuer: ISSUER,
      audience: AUDIENCE,
    });
    return payload.sub === "owner" ? payload : null;
  } catch {
    return null;
  }
}

/** Guard for every /api/monitor/* endpoint. Returns a 401 Response, or null when allowed. */
export async function requireOwner(request) {
  return (await getSession(request)) ? null : json({ error: "unauthorized" }, 401);
}
