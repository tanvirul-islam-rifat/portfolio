# Neural Ink — portfolio of Md. Tanvirul Islam Rifat

A comic-book × neural-network portfolio. Dark "night edition" by default, with a "day edition" newsprint theme.

**Live:** https://tanvirul-islam-rifat.vercel.app

## What's inside

- **Boot intro:** a fake model-training log, a POW!, then the page tears open. Shown once per session; any key skips it.
- **Living cover:** a canvas neural network. Neurons fire on their own, react to the cursor, and fire when clicked.
- **Research panels** for HyMaC-Net (accepted in *Scientific Reports*) and SketchEffNet.
- **Projects** laid out as a comic page, with filters and a full "case file" for each project (deep-linkable: `/#case-quakenet`).
- **Skill map:** languages → tools → domains. Edges are generated from the project data, so every line is backed by a public repo.
- **Origin story** comic strip, an **easel** to doodle on, an FC-style **player card** that flips.
- **Six collectible stickers** and a Konami-code kick-off (`↑ ↑ ↓ ↓ ← → ← → B A`).
- Responsive down to 320 px, keyboard accessible, respects `prefers-reduced-motion`, no external requests.

## Structure

```
.
├── index.html              # the page (static content + mount points)
├── 404.html                # "panel not found"
├── vercel.json             # clean URLs, caching, security headers, /monitor rewrite, crons
├── privacy.html            # what is logged, for how long, how to get it deleted
├── api/                    # Vercel Functions for the visitor monitor (see below)
├── favicon.svg, apple-touch-icon.png, site.webmanifest, robots.txt, sitemap.xml
└── assets/
    ├── css/
    │   ├── tokens.css      # colours, type, spacing; both editions
    │   ├── base.css        # reset, page, layout primitives
    │   ├── components.css  # masthead, buttons, panels, bubbles, bursts, dialogs, toasts
    │   ├── sections.css    # hero, research, projects, skill map, story, off duty, contact
    │   └── effects.css     # boot intro, sound-effect bursts, kick-off mode
    ├── js/
    │   ├── theme-init.js   # runs before paint: theme + "intro already seen"
    │   ├── main.js         # entry point (ES module)
    │   ├── data/
    │   │   ├── projects.js # ← all project content lives here
    │   │   └── skills.js   # skill-map layers and spoken languages
    │   └── modules/        # boot, neural, projects, casefile, skillmap, stickers, ui, utils
    ├── fonts/              # Bangers, Atkinson Hyperlegible, JetBrains Mono (self-hosted, OFL)
    ├── img/                # portrait, project figures, social preview
    ├── media/              # short gameplay clips (WebM + MP4)
    └── docs/               # CV PDF
```

No framework and no build step: Vercel serves the folder as it is. The only server code is the private visitor monitor (`api/`), which runs as Vercel Functions; see [Visitor Monitor](#visitor-monitor).

## Visitor Monitor

A private dashboard at **`/monitor`** that logs one record per visit (IP, approximate location, device, browser, referrer, time on page, optional name/email) and shows it with charts, filters and exports. It is not linked anywhere, not in `robots.txt` or the sitemap, and is served with `noindex`.

**How it works**

- `assets/js/modules/hello.js` waits for the page's `load` event and an idle moment, then posts one small request to **`/api/v`**. The server reads the IP, Vercel's geo headers, the user-agent and Client Hints from that request; the page adds screen, viewport, time zone and language, and on leaving, time on page and scroll depth. Nothing runs before the page has loaded, and every error is swallowed.
- Visitors with **Do Not Track** or **Global Privacy Control** on are not logged at all. Nor is any browser where you pressed **Don't track this browser** in the dashboard.
- A random first-party cookie (`vm_vid`) counts returning visitors. After 25 seconds, or when the contact section comes into view, a small, dismissible **"Say hello?"** note offers optional name and email fields; the answer is remembered in a cookie (`vm_hello`) so it's never shown again. The site has no contact form, so a click on the email address or its Copy button is recorded on the visit instead.
- Bots (crawler user-agents, headless browsers, `navigator.webdriver`, no `Accept-Language`) are flagged and hidden in the dashboard by default.
- Storage is **Upstash Redis** through its REST API: free tier, HTTP-only so it suits serverless functions, and the Vercel Marketplace integration sets it up in one click. Each visit is a JSON record with a TTL of `RETENTION_DAYS`, indexed by time, visitor and country in sorted sets. Commands are sent as JSON argument arrays, so values are never spliced into a query.
- `/monitor` is a Vercel Function: without a valid session it returns only the sign-in form. Sessions are HS256 JWTs (jose) in an `httpOnly; Secure; SameSite=Strict` cookie that lasts 7 days. Every `/api/monitor/*` endpoint checks the session itself and answers `401` without one.

| Path | What |
| --- | --- |
| `api/v.js` | Public logging endpoint: same-origin only, 40 requests/min per IP, zod-validated, 4 KB cap |
| `api/monitor-page.js` | `/monitor`: sign-in form or dashboard |
| `api/monitor/login.js`, `logout.js` | bcrypt password (+ optional TOTP); 5 failed attempts per 15 min per IP, then a 15-minute lockout |
| `api/monitor/visits.js`, `summary.js`, `notrack.js` | Dashboard data, deletion, "don't track this browser" |
| `api/cron/retention.js` | Daily: deletes visits older than `RETENTION_DAYS` |
| `api/cron/digest.js` | Mondays: a 7-day summary by Telegram and/or email |
| `assets/monitor/` | Dashboard UI (no libraries; every visitor value is rendered as text) |

### Set up on Vercel

1. **Database.** In the Vercel project: *Storage* → *Create Database* (or *Marketplace*) → **Upstash for Redis** → free plan → connect it to this project for *Production* (and *Preview* if you want it there). This adds `KV_REST_API_URL` and `KV_REST_API_TOKEN`.
2. **Password hash.** Locally: `npm install`, then `npm run monitor:hash-password`, and copy the `$2b$12$…` line.
3. **Environment variables.** *Settings* → *Environment Variables*, for Production:
   - `MONITOR_PASSWORD_HASH`: the hash from step 2
   - `SESSION_SECRET`: `openssl rand -hex 32`
   - `CRON_SECRET`: `openssl rand -hex 24`
   - optional: `RETENTION_DAYS` (default 180), `MONITOR_TOTP_SECRET` (`npm run monitor:totp-secret`), and the notification keys in `.env.example`
4. **Deploy** (push the branch and merge, or redeploy). Environment variables only apply to deployments made after you set them.
5. **Cron jobs** are declared in `vercel.json` and appear under *Settings* → *Cron Jobs* after a production deploy. On the Hobby plan they run once a day at most and at some point within the scheduled hour.
6. Open `https://<your-site>/monitor`, sign in, then open the **⋯** menu and choose **Don't track this browser** on each device you use.

The location column is labelled *approximate* on purpose: IP geolocation is city-level at best, and wrong for VPNs, proxies and most mobile carriers.

### Notifications (optional)

`NOTIFY_ON=all` sends a message for every new non-bot visitor (at most one per visitor per hour); `NOTIFY_ON=named` only when someone fills in "Say hello". `NOTIFY_COUNTRIES=BD,US` narrows it down. Channels: Telegram (`TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`) and/or email through Resend (`RESEND_API_KEY`, `NOTIFY_EMAIL_TO`, `NOTIFY_EMAIL_FROM`). The weekly digest uses the same channels.

### Run and test locally

```bash
npm install
npm run dev -- --seed     # http://localhost:3000, in-memory Redis with sample data
                          # /monitor password: local-dev-password
npm run check             # lint + verify + tests
```

`npm run dev` needs no accounts. To run against your real Upstash database, use `vercel dev` with the variables pulled by `vercel env pull .env.local`.

`npm test` covers: login and the lockout, `401` from every `/api/monitor/*` endpoint without a session (and with forged or expired tokens), same-origin checks, Do Not Track / GPC / don't-track, validation and size limits, rate limiting, bot flagging, retention, deletion, and that HTML in a visitor's name is stored as text. If Playwright is installed (`npm i -D playwright && npx playwright install chromium`), it also checks in a real browser that the beacon is sent only after the `load` event while `/api/v` is slow, and that an XSS payload left in "Say hello" shows up as plain text in the dashboard.

`npm run verify` is the "build" for a site with no build step: every file parses, every function imports, each cron has a function, `/monitor` isn't linked or listed publicly, and no secrets are committed.

### Rotate the password or secret

- **Password:** run `npm run monitor:hash-password`, replace `MONITOR_PASSWORD_HASH` in Vercel, and redeploy. Existing sessions stay valid until they expire; rotate `SESSION_SECRET` too to end them now.
- **Session secret:** replace `SESSION_SECRET` with a new `openssl rand -hex 32` and redeploy. Every session is signed out.
- **Locked out after 5 wrong tries:** wait 15 minutes, or try from another network.
- **Upstash token:** *Storage* → your database → rotate the token; the integration updates the variables, then redeploy.

### Privacy

`/privacy` explains what is logged, why, that records are kept for 180 days, and how to ask for deletion; the footer links to it. If you change `RETENTION_DAYS`, change the number on that page too. To delete someone's data, find their visit (search by name, email or IP), open it, and choose **Delete all … from this visitor**.

## Editing content

- **Add or change a project:** edit `assets/js/data/projects.js`. Set `tier` to `feature`, `more`, `archive` or `research`. The filters, the skill map and the case file update themselves.
- **Update the CV:** replace `assets/docs/Tanvirul_Islam_Rifat_CV.pdf` (keep the file name).
- **Add a skill:** add a node to `assets/js/data/skills.js`, then list its id in a project's `skills`.
- **Timeline, contact, hero text:** edit `index.html` directly.

## Run locally

The scripts are ES modules, so open the site through a local server rather than double-clicking `index.html`:

```bash
python -m http.server 8080
# then open http://localhost:8080
```

That serves the static site only. To include the visitor monitor's API, use `npm run dev` (see [Visitor Monitor](#visitor-monitor)).

or use the VS Code "Live Server" extension.

## Deploy

Push to GitHub, then import the repository in Vercel with the **Other** framework preset, no build command and the root as the output directory. Every push to `main` redeploys. Vercel installs the few dependencies in `package.json` for the functions in `api/`; there is still no build step.

## Credits

Fonts: [Bangers](https://fonts.google.com/specimen/Bangers), [Atkinson Hyperlegible](https://fonts.google.com/specimen/Atkinson+Hyperlegible) and [JetBrains Mono](https://fonts.google.com/specimen/JetBrains+Mono), all under the SIL Open Font License (see `assets/fonts/`).

## License

Code: MIT (see `LICENSE`). Personal content (text, photos, CV, project figures) © Md. Tanvirul Islam Rifat, all rights reserved.
