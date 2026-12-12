/**
 * HTML for /monitor. Only fixed strings are interpolated here: query
 * parameters are mapped to messages from a whitelist, never echoed.
 */

const head = (title) => `<!doctype html>
<html lang="en" data-theme="dark">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <meta name="robots" content="noindex, nofollow, noarchive">
  <meta name="theme-color" content="#15131f">
  <title>${title}</title>
  <link rel="icon" href="/favicons/favicon.svg" type="image/svg+xml">
  <link rel="stylesheet" href="/assets/css/tokens.css">
  <link rel="stylesheet" href="/assets/css/base.css">
  <link rel="stylesheet" href="/assets/css/components.css">
  <link rel="stylesheet" href="/assets/monitor/monitor.css">
  <script src="/assets/js/theme-init.js"></script>`;

const MESSAGES = {
  wrong: "Wrong password or code.",
  locked: "Too many attempts. Locked for {t} minutes.",
  invalid: "Enter your password.",
  "not-configured": "The monitor isn't set up yet: add MONITOR_PASSWORD_HASH and SESSION_SECRET in Vercel.",
  storage: "Storage is unavailable. Check the Upstash integration.",
};

export function loginPage({ error = "", minutes = 15, totp = false } = {}) {
  const raw = MESSAGES[error] || "";
  const msg = raw.replace("{t}", String(Math.min(60, Math.max(1, Number(minutes) || 15))));
  return `${head("Sign in")}
</head>
<body class="mon mon--login">
  <main class="login">
    <form class="login__card panel panel--pop-yellow" method="post" action="/api/monitor/login" autocomplete="on">
      <h1 class="login__title">Back office</h1>
      <p class="login__lede">Owner only.</p>
      ${msg ? `<p class="login__error" role="alert">${msg}</p>` : ""}
      <input type="text" name="username" value="owner" autocomplete="username" hidden>
      <label class="field">
        <span>Password</span>
        <input type="password" name="password" required maxlength="200" autocomplete="current-password" autofocus>
      </label>
      ${
        totp
          ? `<label class="field"><span>Authenticator code</span>
        <input type="text" name="code" required inputmode="numeric" pattern="[0-9 ]{6,7}" maxlength="7" autocomplete="one-time-code"></label>`
          : ""
      }
      <button class="btn btn--primary" type="submit">Sign in</button>
    </form>
  </main>
</body>
</html>`;
}

export function dashboardPage() {
  return `${head("Visitor monitor")}
  <script type="module" src="/assets/monitor/monitor.js"></script>
</head>
<body class="mon">
  <header class="mon-bar">
    <div class="mon-bar__inner">
      <span class="logo">Monitor <small>private</small></span>
      <span class="live" id="live" title="Auto-refresh every 30 s"><span class="live__dot"></span><span id="live-text">Live</span></span>
      <div class="mon-bar__tools">
        <button class="icon-btn" type="button" id="tz-toggle" title="Switch time zone">Dhaka</button>
        <button class="icon-btn theme-toggle" type="button" id="theme-toggle" aria-pressed="false" title="Switch theme">
          <svg class="icon-moon" viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round" d="M20.5 14.5A8.5 8.5 0 0 1 9.5 3.5a8.5 8.5 0 1 0 11 11Z"/></svg>
          <svg class="icon-sun" viewBox="0 0 24 24" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="12" cy="12" r="4.5"/><path d="M12 1.5v2.5M12 20v2.5M1.5 12H4M20 12h2.5M4.6 4.6l1.8 1.8M17.6 17.6l1.8 1.8M4.6 19.4l1.8-1.8M17.6 6.4l1.8-1.8"/></g></svg>
          <span class="sr-only">Switch theme</span>
        </button>
        <details class="menu" id="menu">
          <summary class="icon-btn" aria-label="More actions">⋯</summary>
          <div class="menu__list panel">
            <button type="button" id="notrack">Don't track this browser</button>
            <button type="button" id="export-csv">Export CSV (filtered)</button>
            <button type="button" id="export-json">Export JSON (filtered)</button>
            <form method="post" action="/api/monitor/logout"><button type="submit">Log out</button></form>
          </div>
        </details>
      </div>
    </div>
  </header>

  <main class="mon-main" id="main">
    <p class="banner" id="banner" role="status" hidden></p>

    <div class="ranges" role="group" aria-label="Date range">
      <button class="chip" type="button" data-range="today" aria-pressed="false">Today</button>
      <button class="chip" type="button" data-range="7" aria-pressed="false">7 days</button>
      <button class="chip" type="button" data-range="30" aria-pressed="true">30 days</button>
      <button class="chip" type="button" data-range="90" aria-pressed="false">90 days</button>
      <button class="chip" type="button" data-range="all" aria-pressed="false">All</button>
      <label class="switch"><input type="checkbox" id="show-bots"> Show bots</label>
    </div>

    <section class="cards" id="cards" aria-label="Summary"></section>

    <section class="charts" id="charts" aria-label="Charts"></section>

    <section class="panel table-panel" aria-labelledby="visits-title">
      <div class="table-head">
        <h2 id="visits-title">Visits <span class="count" id="row-count"></span></h2>
        <input class="search" type="search" id="search" placeholder="Search name, email, IP, city, page…" maxlength="100" aria-label="Search visits">
      </div>
      <details class="filters-box" id="filters-box">
        <summary>Filters <span id="filter-count"></span></summary>
        <div class="filters-grid">
          <label class="field"><span>From</span><input type="date" id="f-from"></label>
          <label class="field"><span>To</span><input type="date" id="f-to"></label>
          <label class="field"><span>Country</span><select id="f-country"><option value="">Any</option></select></label>
          <label class="field"><span>Device</span><select id="f-device"><option value="">Any</option></select></label>
          <label class="field"><span>Visitors</span>
            <select id="f-returning"><option value="">All visitors</option><option value="new">New only</option><option value="returning">Returning only</option></select>
          </label>
          <label class="switch"><input type="checkbox" id="f-named"> Named only</label>
          <button class="btn btn--small" type="button" id="f-reset">Reset</button>
        </div>
      </details>
      <div class="table-scroll">
        <table class="visits" id="visits">
          <thead><tr id="thead-row"></tr></thead>
          <tbody id="tbody"></tbody>
        </table>
      </div>
      <p class="empty" id="empty" hidden>No visits match.</p>
      <nav class="pager" aria-label="Pages">
        <button class="btn btn--small" type="button" id="prev">‹ Newer</button>
        <span id="page-info"></span>
        <button class="btn btn--small" type="button" id="next">Older ›</button>
      </nav>
    </section>

    <p class="note">Locations come from IP geolocation and are <strong>approximate</strong>: city-level at best, and wrong for VPNs, proxies and most mobile carriers.</p>
  </main>

  <dialog class="drawer" id="drawer" aria-labelledby="drawer-title">
    <div class="casefile__bar">
      <span id="drawer-title">Visit</span>
      <button class="casefile__close" type="button" id="drawer-close" aria-label="Close">✕</button>
    </div>
    <div class="drawer__body" id="drawer-body"></div>
  </dialog>

  <div class="toasts" id="toasts" aria-live="polite"></div>
</body>
</html>`;
}
