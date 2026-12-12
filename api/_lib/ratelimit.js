import { pipeline } from "./redis.js";

/**
 * Fixed-window counter. Returns { count, ttl, ok }.
 * SET NX EX starts the window, INCR counts the hit.
 */
export async function hit(key, limit, windowSec) {
  const [, count, ttl] = await pipeline([
    ["SET", key, 0, "EX", windowSec, "NX"],
    ["INCR", key],
    ["TTL", key],
  ]);
  return { count: Number(count), ttl: Number(ttl), ok: Number(count) <= limit };
}

/** Login lockout: 5 failed attempts per 15 minutes per IP. */
export const LOGIN_LIMIT = 5;
export const LOGIN_WINDOW = 15 * 60;
const loginKey = (ip) => `vm:rl:login:${ip}`;

export async function loginStatus(ip) {
  const [count, ttl] = await pipeline([
    ["GET", loginKey(ip)],
    ["TTL", loginKey(ip)],
  ]);
  const n = Number(count || 0);
  return { locked: n >= LOGIN_LIMIT, retryAfter: Math.max(1, Number(ttl) > 0 ? Number(ttl) : LOGIN_WINDOW) };
}

export async function loginFailed(ip) {
  const { count } = await hit(loginKey(ip), LOGIN_LIMIT, LOGIN_WINDOW);
  // The attempt that reaches the limit starts a full 15-minute lockout.
  if (count >= LOGIN_LIMIT) await pipeline([["EXPIRE", loginKey(ip), LOGIN_WINDOW]]);
  return count;
}

export const loginSucceeded = (ip) => pipeline([["DEL", loginKey(ip)]]);
