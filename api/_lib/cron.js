import { timingSafeEqual } from "node:crypto";
import { config } from "./config.js";
import { json } from "./http.js";

/** Vercel Cron sends "Authorization: Bearer $CRON_SECRET". Returns a Response when not allowed. */
export function requireCron(request) {
  const { cronSecret } = config();
  if (cronSecret.length < 16) return json({ error: "CRON_SECRET is not set" }, 503);
  const given = Buffer.from(request.headers.get("authorization") || "");
  const want = Buffer.from(`Bearer ${cronSecret}`);
  return given.length === want.length && timingSafeEqual(given, want) ? null : json({ error: "unauthorized" }, 401);
}
