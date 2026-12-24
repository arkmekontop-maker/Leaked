# Publish LeakedWiki.site on GitHub Pages + your own domain

This folder is ready to become a GitHub repository and a free static site.
`CNAME` already points at **`leakedwiki.site`** — if you bought another domain,
edit `CNAME` (one line, no `https://`, no slash) before you upload.

## What goes on GitHub — and what must NEVER go there

| Put on GitHub | Do NOT put on GitHub |
| --- | --- |
| `index.html`, `css/`, `js/`, `data/` | `vault/` — your private Markdown notes (already in `.gitignore`) |
| `docs/`, `README.md`, `ROADMAP.md`, `DEPLOY.md` | `__pycache__/`, `*.pyc` (ignored) |
| `server.py`, `start.bat`, `Procfile`, `tools/` (for local use / hosting the scan API) | `leakedwiki-backup-*.json` backups (ignored) |

`.gitignore` already blocks the whole `vault/` folder, so `git add .` will not
stage your notes. Double-check with `git status` before your first push.

## Step 1 — Create the repository on GitHub

1. Sign in at <https://github.com> → **+** (top right) → **New repository**.
2. Name: `osint-atlas` (or `leakedwiki`). Visibility: **Public** (required for
   free GitHub Pages).
3. Do **not** tick "Add a README" — you already have files.
4. Click **Create repository**. Keep the page open — it shows the push commands.

## Step 2 — Upload the code

### Option A — with Git installed (recommended)

Install Git for Windows (<https://git-scm.com/download/win>), then in PowerShell:

```powershell
cd "C:\Users\DerMu\Documents\Standardprojekt\osint-atlas"
git init -b main
git add .
git status                      # check: vault/ must NOT be listed
git commit -m "LeakedWiki.site — OSINT notebook + nickname/phone scanner"
git remote add origin https://github.com/YOUR-USERNAME/osint-atlas.git
git push -u origin main
```

### Option B — no Git, web upload

On the empty repository page click **uploading an existing file**, drag in
`index.html`, `.gitignore`, `CNAME`, `.nojekyll`, `README.md`, `ROADMAP.md`,
`DEPLOY.md`, and the folders `css`, `js`, `data`, `docs` (and `server.py`,
`start.bat`, `tools` if you want). Do **not** drag `vault/`.

> Hidden files such as `.gitignore` and `.nojekyll` are not shown by Windows
> Explorer by default — enable View → Hidden items, or use Option A.

## Step 3 — Turn on GitHub Pages

1. Repository → **Settings** → **Pages** (left sidebar).
2. **Build and deployment** → Source: **Deploy from a branch**.
3. Branch: **`main`**, folder: **`/ (root)`** → **Save**.
4. After ~1 minute the page shows
   `Your site is live at https://YOUR-USERNAME.github.io/osint-atlas/`.
   Open that URL to test.

## Step 4 — Connect your domain

1. Still in **Settings → Pages → Custom domain**: enter `leakedwiki.site`
   (the same value as `CNAME`), click **Save**.
2. At your domain registrar (where you bought the domain), add these DNS
   records:

   | Type | Host / Name | Value | TTL |
   | --- | --- | --- | --- |
   | A | `@` | `185.199.108.153` | Auto / 3600 |
   | A | `@` | `185.199.109.153` | Auto / 3600 |
   | A | `@` | `185.199.110.153` | Auto / 3600 |
   | A | `@` | `185.199.111.153` | Auto / 3600 |
   | AAAA | `@` | `2606:50c0:8000::153` | Auto / 3600 |
   | AAAA | `@` | `2606:50c0:8001::153` | Auto / 3600 |
   | AAAA | `@` | `2606:50c0:8002::153` | Auto / 3600 |
   | AAAA | `@` | `2606:50c0:8003::153` | Auto / 3600 |
   | CNAME | `www` | `YOUR-USERNAME.github.io` | Auto / 3600 |

   (If your registrar's "Host" field does not accept `@`, leave it empty or
   enter your bare domain — registrars name this differently.)
3. Wait for DNS to propagate (5 minutes up to a few hours). In
   **Settings → Pages** the domain turns green with a ✓.
4. Tick **Enforce HTTPS** once it is available.

Your site is then reachable at `https://leakedwiki.site` and
`https://www.leakedwiki.site`.

## What works on GitHub Pages — and what does not

GitHub Pages only serves static files; it cannot run `server.py`.

| Feature | On GitHub Pages (`https://leakedwiki.site`) | Locally (`start.bat` → `http://127.0.0.1:8765/`) |
| --- | --- | --- |
| Notes, links, graph, map, dashboard, pivots | ✅ stored in the browser (`localStorage`, "Browser vault") | ✅ stored as `.md` files in `vault/` |
| Name → handles generator, search pivots | ✅ | ✅ |
| Info-block parser (phone tab) | ✅ (offline part) | ✅ |
| **Nickname scan** (15 platforms) | ❌ without API · ✅ with hosted scan API (§ below) | ✅ |
| **Phone scan** (web mentions, E.164 validation via server) | ❌ without API · ✅ with hosted scan API (§ below) | ✅ |
| **Password-locked notes** | ✅ when the browser exposes Web Crypto | ✅ |

So the public site is the online notebook / showcase; keep `start.bat` for the
real scanning work on your PC — or host the scan-only API as described below.

> Never expose the normal `python server.py` mode on the internet: it has no
> login and its vault API can read, overwrite and delete your notes. Only
> `python server.py --public-scan` is meant for public hosting.

## Optional — make the scanner work online (`--public-scan`)

`server.py --public-scan` starts a **stateless scan-only API** that is safe to
host:

* serves only `/api/status`, `/api/scan/username` and `/api/scan/phone`
* **no vault / notes API at all** (no file access, no static files)
* CORS allow-list for `https://leakedwiki.site` and `https://www.leakedwiki.site`
  (`--allow-origin` / `LEAKEDWIKI_ALLOWED_ORIGINS` to override)
* rate limit: 120 scan requests per 5 minutes per IP (`429` when exceeded)
* listens on `0.0.0.0:$PORT` (honours the `PORT` env var platforms set)
* still pure Python standard library — nothing to `pip install`

### Step 1 — deploy the API (free tier options)

**Render** (easiest):

1. <https://render.com> → **New +** → **Web Service** → connect your
   `osint-atlas` GitHub repo.
2. Runtime **Python**, Build command: leave empty (or `true`),
   Start command: `python server.py --public-scan`
   (the included `Procfile` already has this line).
3. Instance type: **Free** → **Create Web Service**.
4. Copy the URL Render gives you, e.g. `https://leakedwiki-api.onrender.com`.
   Check it: opening it in a browser should show JSON with
   `"mode": "scan-api"`.
5. Optional custom subdomain: Render → **Settings → Custom Domains** →
   `api.leakedwiki.site`; then at your registrar add
   `CNAME api → leakedwiki-api.onrender.com`.

**Railway / Fly.io / any VPS:** start command
`python server.py --public-scan` (or `--public-scan --port 8080`), and set
`LEAKEDWIKI_ALLOWED_ORIGINS=https://leakedwiki.site,https://www.leakedwiki.site`
if the platform runs behind a proxy.

### Step 2 — point the website at the API

Edit `js/config.js`:

```js
window.LEAKEDWIKI = Object.assign({ apiBase: 'https://api.leakedwiki.site' }, window.LEAKEDWIKI || {});
```

(use your Render URL if you skipped the custom subdomain, e.g.
`https://leakedwiki-api.onrender.com`), then:

```powershell
cd "C:\Users\DerMu\Documents\Standardprojekt\osint-atlas"
git add js/config.js
git commit -m "Point scanner at hosted API"
git push
```

After Pages redeploys: the website stays in **Browser vault** mode (notes in
`localStorage`), the yellow "needs local server" warning disappears and both
**Nickname scan** and **Phone scan** work online through your API. The API host
never sees your notes — only the handle / phone number being scanned.

> Free hosts sleep after inactivity: the first scan after a pause can take
> 30–60 seconds while the API wakes up. Scanning heavy traffic is rate-limited
> per IP by `--public-scan`. If you set `apiBase` while testing locally, also
> pass `--allow-origin http://127.0.0.1:8765` to the API.

## Updating the site later

Change files, then:

```powershell
cd "C:\Users\DerMu\Documents\Standardprojekt\osint-atlas"
git add .
git commit -m "Describe your change"
git push
```

GitHub Pages redeploys automatically after every push to `main`.
