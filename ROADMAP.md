# LeakedWiki.site — Roadmap

This roadmap is also shown inside the app (Dashboard → Roadmap). Shipped items are
done; later milestones are plans, not promises.

## v1.0 — Atlas Core  ✅ shipped

- [x] Local-first vault: plain Markdown files with YAML front matter (disk vault via `server.py`)
- [x] Browser vault fallback on `localStorage` when opened without the server
- [x] 16 typed OSINT entities (person, email, phone, account, address, location, organization, domain, IP, URL, social post, wallet, event, media, document, note) with icon, colour and attribute templates
- [x] Markdown editor with preview, `[[wiki links]]`, `[[Target|relation]]` labels, backlinks, unresolved links and rename propagation
- [x] Attributes, tags, aliases, optional `lat` / `lng` coordinates
- [x] Force-directed graph: zoom, pan, drag nodes, highlight search, type legend filters, relayout, unresolved-node creation, PNG export
- [x] Offline world map: bundled Natural Earth 1:110m geometry, markers, popups, pin list, fly-to, country hover, double-click to create a location note, “Pin at center”
- [x] Inspector with curated OSINT pivot links per entity type (HIBP, Gravatar, RDAP, crt.sh, Shodan, urlscan, VirusTotal, AbuseIPDB, Censys, profile checks, WhatsApp, Truecaller, maps, Wayback, explorers …)
- [x] Normalized values: E.164 phone parsing, Gravatar MD5
- [x] Indicator extraction from note text or pasted raw text: emails, phones, IPv4, URLs, domains, BTC/ETH wallets → new or linked notes
- [x] Fictional demo case (`case/demo`) covering people, infrastructure, an event and two geo pins
- [x] Dashboard: stats, recent notes, vault composition, cases, roadmap, backup/import, shortcuts
- [x] Command palette (Ctrl+K / Ctrl+O) for quick open and commands
- [x] JSON backup export / merge import; disk deletes move files to `vault/.trash/`
- [x] Local server: stdlib only, binds to 127.0.0.1, Host/Origin checks, filename validation, static allow-list
- [x] Obsidian-friendly vault format

## v1.1 — Dark Scan  ✅ shipped

- [x] LeakedWiki.site rebrand + black/red terminal theme (scanlines, monospace accents, dark red map & graph)
- [x] Live **nickname scanner** across 15 public platforms: GitHub, GitLab, X / Twitter, YouTube, TikTok, Twitch, Telegram, Bluesky, Mastodon, Keybase, Steam, Hacker News, DEV Community, SoundCloud, about.me
- [x] Per-platform probing logic: HTTP status, public APIs (GitLab, Bluesky), oEmbed endpoints (X, TikTok), page-title/marker heuristics (Twitch, Telegram, Steam, Hacker News)
- [x] Four honest outcomes: FOUND, NOT FOUND, UNKNOWN (blocked / ambiguous), INVALID (handle syntax not allowed on that platform)
- [x] Client-side scan queue with 5 concurrent probes, per-card live status, progress bar, live terminal feed, stop button
- [x] **Name → handles** generator: first/last, initials, separator variants, middle initials, nickname variants + web/people search pivots
- [x] One-click **Save found to vault**: creates the handle note (`type: username`, tags `scan`), one linked `url` note per found profile, attributes (platforms, found, lastScan, source)
- [x] Server-side scan API `/api/scan/username` with fixed platform allow-list, handle regex, 8 s timeout, 5 min in-memory cache, cross-site request rejection
- [x] **Phone scanner**: offline E.164 parsing + validation, line type, carrier prefix estimate, region/area-code lookup, lookup pivots, public web-mention search via Bing RSS (`/api/scan/phone`), 5-minute cache
- [x] Save phone scan to vault: `phone` note with optional nickname / city / owner attributes, summary and web mentions as linked evidence; re-scan appends a dated section
- [x] Phone scan options: web-mention toggle, info-block parser (`[[name]]` blocks → number, nickname, city, country, name), multi-number scan, custom tags, extra pivots (Tellows, 11880, Yandex)
- [x] **Password-locked notes**: AES-256-GCM + PBKDF2-SHA256 (Web Crypto), lock screen, memory-only read-only unlock, plaintext `.md` export while unlocked; phone save box can lock the note on save
- [x] Scanner works only with the local disk server; offline/browser mode shows a clear notice (name pivots and candidate generation still work)
- [x] Fictional demo case kept and restyled for the new theme

## v1.2 — Fieldwork (next)

- [ ] Timeline view: events, first-seen dates and note history on one axis
- [ ] Case workspace: choose a `case/…` tag and scope sidebar, graph, map, search and scans to it
- [ ] Batch scanning: queue several handles / candidate permutations and review the matrix
- [ ] Scan history stored in the vault (who was scanned when, with result snapshots)
- [ ] Full-text body search with snippets; saved searches and saved views
- [ ] Importers: CSV, chat exports, browser history, folder of `.md` files
- [ ] Report builder: export a case as Markdown or self-contained HTML with entity appendix, scan results and evidence list
- [ ] Note history with local revisions, diff view and restore
- [ ] Automatic local snapshots of the vault (rotating JSON/zip backups)

## v1.3 — Connected (planned)

- [ ] Identity merge: unify duplicate notes while keeping aliases and link history
- [ ] Evidence handling: attachments folder, SHA-256 hashing, chain-of-custody fields
- [ ] Explicit, user-triggered lookup connectors for domains/IPs/emails (RDAP, DNS, crt.sh, Wayback) with raw responses saved as evidence notes
- [ ] Optional curated extra scanner platforms (config-driven), always behind explicit user opt-in
- [ ] Relationship matrix (entity × entity), geotime playback on the map
- [ ] Graph clustering by case/tag, edge filters by relation label, shortest-path highlighting
- [ ] Map upgrade: optional online tile layer, marker clustering, custom markers
- [ ] Themes (light / high-contrast / terminal green) and EN/DE interface

## v2.0 — Atlas (vision)

- [ ] Encrypted vaults (passphrase-derived key, AES-GCM per note)
- [ ] Plugin API and user scripts for custom views, pivots, scanner checkers and importers
- [ ] Desktop wrapper (Tauri) and installable PWA build
- [ ] Fully on-device entity/relation extraction with an optional local model
- [ ] Team vaults: encrypted sync or CRDT merge for multiple analysts
- [ ] Audit log: append-only record of edits, imports, scans and external lookups
- [ ] Portable case bundles (vault + evidence + report) with signature verification

## Principles

1. **Local first** — nothing leaves the machine at startup; pivots open only on click, scanner probes run only when you press Scan.
2. **Plain files** — every note is readable Markdown with standard YAML front matter.
3. **Honest results** — the scanner reports UNKNOWN when a platform blocks or obscures the answer; it never fabricates a hit.
4. **Public data only** — no logins, no paywall or captcha bypass, no credential or breach-download features.
5. **No lock-in** — JSON export/import and Obsidian-compatible notes.
