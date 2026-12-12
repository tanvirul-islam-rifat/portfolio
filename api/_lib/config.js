/**
 * Environment, read on every call so tests and `vercel env` changes are picked up.
 * Nothing secret is ever logged or returned to a client.
 */
const env = (name) => {
  const v = process.env[name];
  return typeof v === "string" && v.trim() !== "" ? v.trim() : "";
};

const int = (name, fallback, min, max) => {
  const n = Number.parseInt(env(name), 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};

const list = (name) =>
  env(name)
    .split(",")
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean);

export function config() {
  return {
    // Upstash Redis. The Vercel Marketplace integration injects KV_REST_API_*;
    // a database created in the Upstash console gives UPSTASH_REDIS_REST_*.
    redisUrl: env("KV_REST_API_URL") || env("UPSTASH_REDIS_REST_URL"),
    redisToken: env("KV_REST_API_TOKEN") || env("UPSTASH_REDIS_REST_TOKEN"),

    retentionDays: int("RETENTION_DAYS", 180, 1, 3650),

    passwordHash: env("MONITOR_PASSWORD_HASH"),
    sessionSecret: env("SESSION_SECRET"),
    totpSecret: env("MONITOR_TOTP_SECRET"),
    cronSecret: env("CRON_SECRET"),

    // Notifications (all optional)
    notifyOn: ["all", "named", "off"].includes(env("NOTIFY_ON")) ? env("NOTIFY_ON") : "off",
    notifyCountries: list("NOTIFY_COUNTRIES"),
    telegramToken: env("TELEGRAM_BOT_TOKEN"),
    telegramChat: env("TELEGRAM_CHAT_ID"),
    resendKey: env("RESEND_API_KEY"),
    emailTo: env("NOTIFY_EMAIL_TO"),
    emailFrom: env("NOTIFY_EMAIL_FROM") || "Visitor Monitor <onboarding@resend.dev>",
    digestEnabled: env("DIGEST_ENABLED") !== "false",

    siteUrl:
      env("PUBLIC_SITE_URL") ||
      (env("VERCEL_PROJECT_PRODUCTION_URL") ? `https://${env("VERCEL_PROJECT_PRODUCTION_URL")}` : ""),
  };
}
