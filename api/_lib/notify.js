/**
 * Optional notifications: Telegram bot and/or email via Resend.
 * Messages are plain text (no parse_mode, no HTML), so visitor-supplied
 * values can't inject markup.
 */
import { config } from "./config.js";
import { redis } from "./redis.js";

const flag = (cc) =>
  /^[A-Z]{2}$/.test(cc || "") ? String.fromCodePoint(...[...cc].map((c) => 0x1f1a5 + c.charCodeAt(0))) : "🌐";

export function describeVisit(rec, who = {}) {
  const place = [rec.city, rec.region, rec.country].filter(Boolean).join(", ") || "unknown place";
  const lines = [
    `${flag(rec.country)} ${who.name || who.email ? "Someone said hello" : "New visitor"}${rec.path ? ` on ${rec.path}` : ""}`,
    who.name || who.email ? `Name: ${who.name || "-"}  Email: ${who.email || "-"}` : null,
    `Where (approx.): ${place}`,
    rec.ua
      ? `Device: ${[rec.deviceVendor, rec.deviceModel].filter(Boolean).join(" ") || rec.deviceType}, ${rec.browser || "?"} on ${rec.os || "?"}`
      : null,
    rec.ua ? `From: ${rec.refHost || rec.utm?.source || "direct"}` : null,
    rec.visitN ? `Visit #${rec.visitN}${rec.returning ? " (returning)" : ""}` : null,
  ];
  const { siteUrl } = config();
  if (siteUrl) lines.push(`${siteUrl}/monitor`);
  return lines.filter(Boolean).join("\n");
}

async function telegram(text) {
  const { telegramToken, telegramChat } = config();
  if (!telegramToken || !telegramChat) return;
  await fetch(`https://api.telegram.org/bot${telegramToken}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: telegramChat, text, disable_web_page_preview: true }),
    signal: AbortSignal.timeout(3000),
  });
}

export async function email(subject, text) {
  const { resendKey, emailTo, emailFrom } = config();
  if (!resendKey || !emailTo) return;
  await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${resendKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: emailFrom, to: emailTo.split(",").map((s) => s.trim()), subject, text }),
    signal: AbortSignal.timeout(4000),
  });
}

export const notificationsConfigured = () => {
  const c = config();
  return Boolean((c.telegramToken && c.telegramChat) || (c.resendKey && c.emailTo));
};

/** Sends to every configured channel. Never throws. */
export async function send(subject, text) {
  await Promise.allSettled([telegram(text), email(subject, text)]);
}

/**
 * kind: "visit" for a new non-bot visit, "hello" when someone leaves a name/email.
 * NOTIFY_ON=all fires on both, NOTIFY_ON=named only on hello.
 * NOTIFY_COUNTRIES limits it to some countries. One message per visitor per hour.
 */
export async function maybeNotify(kind, rec, who = {}) {
  try {
    const c = config();
    if (c.notifyOn === "off" || !notificationsConfigured()) return;
    if (!rec && kind !== "hello") return;
    rec = rec || {};
    if (rec.bot) return;
    if (kind === "visit" && c.notifyOn !== "all") return;
    if (c.notifyCountries.length && !c.notifyCountries.includes(rec.country)) return;
    if (kind === "visit") {
      const fresh = await redis("SET", `vm:ntf:${rec.vid}`, 1, "EX", 3600, "NX");
      if (fresh !== "OK") return;
    }
    const subject = kind === "hello" ? `👋 ${who.name || who.email || "Someone"} said hello` : "New portfolio visitor";
    await send(subject, describeVisit(rec, who));
  } catch {
    /* notifications are best effort */
  }
}
