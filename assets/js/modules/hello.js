/**
 * Visit logging + the optional "Say hello" note.
 *
 * - Runs only after the page has loaded and the browser is idle, so it never
 *   delays rendering. Every request is fire-and-forget and errors are ignored.
 * - Respects Do Not Track and Global Privacy Control: nothing is sent at all.
 * - Details: /privacy
 */
import { $, h } from "./utils.js";

const ENDPOINT = "/api/v";
const VISIT_KEY = "ni-visit";
const SESSION_GAP = 30 * 60 * 1000;

const optedOut = () =>
  navigator.doNotTrack === "1" ||
  window.doNotTrack === "1" ||
  navigator.globalPrivacyControl === true ||
  readCookie("vm_notrack") === "1";

function readCookie(name) {
  const hit = document.cookie.split("; ").find((c) => c.startsWith(`${name}=`));
  return hit ? decodeURIComponent(hit.slice(name.length + 1)) : "";
}

function randomId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** One visit per tab session: reloads within 30 minutes count as the same visit. */
function visitId() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(VISIT_KEY) || "null");
    const id = saved && Date.now() - saved.at < SESSION_GAP ? saved.id : randomId();
    sessionStorage.setItem(VISIT_KEY, JSON.stringify({ id, at: Date.now() }));
    return id;
  } catch {
    return randomId();
  }
}

/* text/plain keeps sendBeacon happy in every browser; the server parses JSON. */
function send(data, { beacon = false } = {}) {
  try {
    const body = JSON.stringify(data);
    if (beacon && navigator.sendBeacon) {
      navigator.sendBeacon(ENDPOINT, new Blob([body], { type: "text/plain" }));
      return Promise.resolve();
    }
    return fetch(ENDPOINT, {
      method: "POST",
      body,
      keepalive: true,
      credentials: "same-origin",
      headers: { "Content-Type": "text/plain" },
    }).catch(() => {});
  } catch {
    return Promise.resolve();
  }
}

const whenIdle = (fn) =>
  "requestIdleCallback" in window ? requestIdleCallback(fn, { timeout: 3000 }) : setTimeout(fn, 600);

export function initVisit() {
  if (optedOut()) return;
  const go = () => whenIdle(() => start().catch(() => {}));
  if (document.readyState === "complete") go();
  else addEventListener("load", go, { once: true });
}

async function start() {
  const id = visitId();
  let model = "";
  try {
    const hints = await navigator.userAgentData?.getHighEntropyValues?.(["model"]);
    model = String(hints?.model || "").slice(0, 80);
  } catch {
    /* not Chromium, or blocked */
  }

  send({
    t: "pv",
    id,
    path: (location.pathname + location.hash).slice(0, 300),
    ref: document.referrer.slice(0, 500),
    q: location.search.slice(0, 500),
    sw: screen.width | 0,
    sh: screen.height | 0,
    vw: innerWidth | 0,
    vh: innerHeight | 0,
    dpr: Math.round((devicePixelRatio || 1) * 100) / 100,
    tz: (Intl.DateTimeFormat().resolvedOptions().timeZone || "").slice(0, 64),
    lang: (navigator.language || "").slice(0, 35),
    model,
    wd: navigator.webdriver === true,
  });

  trackTimeAndScroll(id);
  trackContact(id);
  initHello(id);
}

/* ---------- time on page (visible time only) and scroll depth ---------- */

function trackTimeAndScroll(id) {
  let visibleSince = document.hidden ? 0 : performance.now();
  let total = 0;
  let maxScroll = 0;
  let ticking = false;

  const measure = () => {
    ticking = false;
    const doc = document.documentElement;
    const seen = (scrollY + innerHeight) / Math.max(doc.scrollHeight, 1);
    maxScroll = Math.max(maxScroll, Math.min(100, Math.round(seen * 100)));
  };
  addEventListener(
    "scroll",
    () => {
      if (!ticking) {
        ticking = true;
        requestAnimationFrame(measure);
      }
    },
    { passive: true }
  );
  measure();

  const flush = () => {
    if (visibleSince) total += performance.now() - visibleSince;
    visibleSince = 0;
    send({ t: "end", id, dur: Math.min(Math.round(total), 86_400_000), scroll: maxScroll }, { beacon: true });
  };
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) flush();
    else visibleSince = performance.now();
  });
  addEventListener("pagehide", () => {
    if (!document.hidden) flush();
  });
}

/* ---------- contact: there's no form, so a click on the email counts ---------- */

function trackContact(id) {
  let sent = false;
  const mark = () => {
    if (sent) return;
    sent = true;
    send({ t: "contact", id }, { beacon: true });
  };
  $("#email-link")?.addEventListener("click", mark);
  $("#copy-email")?.addEventListener("click", mark);
}

/* ---------- "Say hello": optional, dismissible, asked once ---------- */

function initHello(id) {
  if (readCookie("vm_hello")) return;
  let shown = false;
  const show = () => {
    if (shown || document.hidden || document.querySelector("dialog[open]")) return;
    // Wait for sticker toasts to clear: they share the bottom of the screen.
    if (document.querySelector(".toast")) return void setTimeout(show, 4000);
    shown = true;
    clearTimeout(timer);
    io?.disconnect();
    renderHello(id);
  };
  const timer = setTimeout(show, 25_000);
  const contact = $("#contact");
  const io =
    contact && "IntersectionObserver" in window
      ? new IntersectionObserver((e) => e.some((x) => x.isIntersecting) && setTimeout(show, 1500), { threshold: 0.4 })
      : null;
  if (io) io.observe(contact);
}

function remember(value) {
  document.cookie = `vm_hello=${value}; Path=/; Max-Age=${400 * 86400}; SameSite=Lax; Secure`;
}

function renderHello(id) {
  const close = (dismiss) => {
    if (dismiss) {
      remember("dismissed");
      send({ t: "hello", id, dismiss: true });
    }
    box.classList.add("is-leaving");
    setTimeout(() => box.remove(), 300);
  };

  const name = h("input", { type: "text", name: "name", maxlength: "80", autocomplete: "name", placeholder: "Your name" });
  const email = h("input", { type: "email", name: "email", maxlength: "120", autocomplete: "email", placeholder: "you@example.com" });
  const status = h("p", { class: "hello__status", "aria-live": "polite" });

  const form = h(
    "form",
    {
      class: "hello__form",
      hidden: true,
      novalidate: true,
      onsubmit: (e) => {
        e.preventDefault();
        const n = name.value.trim();
        const m = email.value.trim();
        if (!n && !m) {
          status.textContent = "Add a name or an email, or just close this.";
          return;
        }
        if (m && !email.checkValidity()) {
          status.textContent = "That email doesn't look right.";
          return;
        }
        remember("given");
        send({ t: "hello", id, name: n, email: m });
        form.replaceChildren(h("p", { class: "hello__thanks" }, n ? `Thanks, ${n}! 👋` : "Thanks! 👋"));
        setTimeout(() => close(false), 2200);
      },
    },
    h("label", {}, h("span", {}, "Name"), name),
    h("label", {}, h("span", {}, "Email"), email),
    status,
    h(
      "div",
      { class: "hello__actions" },
      h("button", { class: "btn btn--primary btn--small", type: "submit" }, "Say hi"),
      h("button", { class: "btn btn--small", type: "button", onclick: () => close(true) }, "Cancel")
    )
  );

  // Starts small (two buttons); the form only opens if the visitor wants it.
  const ask = h(
    "div",
    { class: "hello__actions" },
    h(
      "button",
      {
        class: "btn btn--primary btn--small",
        type: "button",
        onclick: () => {
          ask.remove();
          form.hidden = false;
          name.focus();
        },
      },
      "Sure 👋"
    ),
    h("button", { class: "btn btn--small", type: "button", onclick: () => close(true) }, "No thanks")
  );

  const box = h(
    "aside",
    { class: "hello panel panel--pop-cyan", role: "dialog", "aria-modal": "false", "aria-labelledby": "hello-title" },
    h(
      "button",
      { class: "hello__close", type: "button", "aria-label": "Close and don't ask again", onclick: () => close(true) },
      "✕"
    ),
    h("h2", { class: "hello__title", id: "hello-title" }, "Say hello?"),
    h(
      "p",
      { class: "hello__text" },
      "Optional: leave a name or email so I know who dropped by. ",
      h("a", { href: "/privacy" }, "Privacy")
    ),
    ask,
    form
  );
  box.addEventListener("keydown", (e) => {
    if (e.key === "Escape") close(true);
  });
  document.body.append(box);
}
