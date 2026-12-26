# Caltrain + Weather for TRMNL (OG, OG BWRY & TRMNL X)

A calm, high-legibility Caltrain departure board and local weather plugin for TRMNL e-ink displays (`caltrain-minimal-focus`), supporting **TRMNL OG (1-bit)**, **TRMNL OG BWRY (4-ink `#000000` / `#FFFFFF` / `#FF0000` / `#FFFF00`)**, and **TRMNL X (4-bit grayscale)** across **Full**, **Half Horizontal**, **Half Vertical**, and **Quadrant** mashup layouts in both landscape and portrait. Built around across-the-room hero departure times, a configurable 4-stop vertical route track per direction (with live delay shifting and express skip markers), a quiet 3-row follow-up schedule with train numbers and arrivals, a vertically centered 6a–10p temperature & rain sparkline, live 511 SF Bay transit & outage alerts, cached Open-Meteo weather, and a self-updating compressed GTFS fallback timetable.

All previews below are rendered directly from [`caltrain-minimal-focus/src/shared.liquid`](caltrain-minimal-focus/src/shared.liquid) + [`caltrain-minimal-focus/src/full.liquid`](caltrain-minimal-focus/src/full.liquid) + [`caltrain-minimal-focus/src/transform.js`](caltrain-minimal-focus/src/transform.js) using TRMNL Framework 3.4.8 fonts and remapped to TRMNL's indoor `panel_appearance["color-4bwry"]` inks (`#191919` black, `#989995` paper white, `#72130D` brick red, `#9B7F00` warm yellow).

### Dark Mode — Weekday Peak (Matte Black, Default)

![Caltrain + Weather Dark Mode Peak (Indoor E-Ink Preview)](previews/caltrain-minimal-focus-dark-panel.png)

[Raw 4-ink PNG](previews/caltrain-minimal-focus-dark.png) | [Template source](caltrain-minimal-focus/src/full.liquid) | [Shared partials](caltrain-minimal-focus/src/shared.liquid) | [Plugin settings](caltrain-minimal-focus/src/settings.yml)

### Light Mode — Weekday Peak (Paper White)

Purpose-tuned 4-ink light theme using black-on-yellow pills, Adaptive `2×2` Olive rain bars, and black-rimmed red/orange/champagne markers so every element stays legible without glare on white e-ink:

![Caltrain + Weather Light Mode Peak (Indoor E-Ink Preview)](previews/caltrain-minimal-focus-light-panel.png)

[Raw 4-ink PNG](previews/caltrain-minimal-focus-light.png) | [Template source](caltrain-minimal-focus/src/full.liquid) | [Shared partials](caltrain-minimal-focus/src/shared.liquid) | [Plugin settings](caltrain-minimal-focus/src/settings.yml)

### More States & Boundary Conditions

| Midday 100% Local-Only (Dry Day, Dark) | Offline Schedule Backup (`OFFLINE · SCHED`) |
| --- | --- |
| ![Midday Local-Only Dark](previews/caltrain-minimal-focus-local-dark-panel.png) | ![Offline Schedule Dark](previews/caltrain-minimal-focus-offline-dark-panel.png) |

| Delays, Canceled Trains & Rain Sparkline (Dark) | Delays, Canceled Trains & Rain Sparkline (Light) |
| --- | --- |
| ![Delays & Rain Dark](previews/caltrain-minimal-focus-delays-dark-panel.png) | ![Delays & Rain Light](previews/caltrain-minimal-focus-delays-light-panel.png) |

| `SERVICE ALERT` Banner & Tamien 4-Stop Track | Late Night (`11:58 PM` Last Train, Moon & Sunrise) |
| --- | --- |
| ![Service Alert Dark](previews/caltrain-minimal-focus-alert-dark-panel.png) | ![Late Night Dark](previews/caltrain-minimal-focus-night-dark-panel.png) |

### Visual System, Multi-Device Support & 4-Ink BWRY Palette

Every train tier and weather signal is encoded by shape, numeral, and 1-bit pixel-snapped BWRY dither patterns so off-peak Local-only screens stay warm and balanced while rush-hour Express/Limited trains and rain windows pop immediately:

- **Solid Red Diamond `5`**: `5XX` Express (`#FF0000`) with white numeral
- **Dithered Orange Rounded Square `4`**: `4XX` Limited (50/50 `#FF0000` + `#FFFF00` 1px checkerboard) with white-on-black bordered numeral
- **Champagne Cream Circle `1`**: `1XX` / `6XX` Local (50/50 `#FFFF00` + `#FFFFFF` 1px checkerboard) with white-on-black bordered numeral
- **Adaptive `2×2` Olive Rain & Smooth Sparkline**: Vertically centered 6a–10p Catmull-Rom cubic Bezier temperature curve (with knockout halo and red current-hour marker) over stripe-free `2×2` Olive rain probability bars (`50Y/25B/25W` on Dark Mode, `50Y/50B` on Light Mode), paired with an `8×8` olive legend swatch, sunrise/sunset horizon icon, and bold `Morning / Midday / Evening` 3-row forecast with pixel-snapped `12×12` mini icons
- **4-Stop Vertical Route Track & Quiet Next-3**: Crisp `14×18` `<rect>`-only vertical track showing up to 3 configurable intermediate stops + terminus (`●` solid stop dot with live delay-shifted ETA, `○` hollow bypass ring + `skips` on Express/Limited bypasses, `■` terminus block; auto-inserts `San Jose` before `Tamien`/`Gilroy`), destination-prefixed fallback (`If missed: SF 8:46 AM (+24 min)`), and an all-`12px` Next-3 box with train numbers (`Local 111`, `Limited 409`, `Express 506`), pixel-snapped `14×14` `crispEdges` markers (zero anti-aliasing bleed), and `11×10` arrival icons (`→|`)
- **All 4 TRMNL Mashup Layouts & Multi-Device Adaptation**: Shared DRY Liquid partials in [`shared.liquid`](caltrain-minimal-focus/src/shared.liquid) power [`full.liquid`](caltrain-minimal-focus/src/full.liquid), [`half_horizontal.liquid`](caltrain-minimal-focus/src/half_horizontal.liquid), [`half_vertical.liquid`](caltrain-minimal-focus/src/half_vertical.liquid), and [`quadrant.liquid`](caltrain-minimal-focus/src/quadrant.liquid) (each mashup with a native sibling `.title_bar`). Automatically adapts to TRMNL OG 1-bit/grayscale (crisp monochrome roundel, inverted/hollow service shapes, high-contrast pills), TRMNL X (`1040×780`), and portrait orientation (`480×800` / `780×1040`) without touching the pixel-snapped OG BWRY 800×480 baseline.

---

## Live 511 Sync, Weather, Outage Alerts & Post-Departure Refresh

### 1. Zero-Server TRMNL Serverless (`caltrain-minimal-focus/src/transform.js`)

The plugin is built from modular ES modules under [`src/`](src/) (`src/config/`, `src/gtfs/`, `src/board/`, `src/trmnl/runner.js`) and bundled via `npm run build:transform` (`esbuild`) into a single <58 KB standalone script that runs directly inside TRMNL's Node v20 Serverless runtime (`strategy: polling`, `refresh_interval: 10`, `refresh_interval_floor: 10`, `framework_version: 3.4.8` pinned). Everything is configurable from TRMNL's Plugin Settings UI without touching code:

- **Configurable settings ([`settings.yml`](caltrain-minimal-focus/src/settings.yml)):** **Caltrain Station** (all 30 stations across Zones 1–6, default `Sunnyvale`), **Display Theme** (`Dark (Matte Black)` or `Light (Paper White)`), **Clock Format** (`12h` / `24h`), **Walk / Lead Buffer** (`min_lead_min`, default `2 min`, options `0–15 min` — rolls trains off the hero slot before e-ink refresh lag leaves a departed train on screen), **Route Stops** (`nb_stop_1..3` & `sb_stop_1..3` per-slot overrides, default `Auto` or `None` to hide), **Weather Location** (TRMNL `lat_lon` city/ZIP picker, blank = follows selected station), **Temperature Unit** (`°F` / `°C`), and **511 SF Bay API Key** (optional password field). Includes `author_bio` metadata and realistic zero-PII `static_data` for TRMNL Recipe previews.
- **Live mode (`source: "live"`):** Fetches 511 SF Bay `StopMonitoring` for the selected station's NB/SB stop codes, 511 `servicealerts` (`agency=CT`), and free Open-Meteo current + hourly local weather in parallel under a shared 3.8s execution budget.
- **API caching & backoff resilience:** Caches compact Open-Meteo readings in `trmnl_state.wx` for 30 minutes (cutting Open-Meteo calls by 3×, with up to 3-hour stale fallback and 30m backoff on HTTP 429). Differentiates 511 status cleanly: **`SCHED`** (blank key or normal overnight empty feed), **`BAD 511 KEY`** (HTTP 401/403 with 1-hour key-scoped backoff that resets immediately when the key changes), **`511 LIMIT`** (HTTP 429 with 15-minute backoff), and **`OFFLINE · SCHED`** (transient upstream outage).
- **Self-updating compressed GTFS cache (`trmnl_state`, `v: 2`):** Once every 7 days (or when switching stations, changing Route Stops, or `today >= feed_end`), downloads Caltrain's public GTFS zip (`caltrain-ca-us.zip`, with budgeted fallback to 511 SF Bay `datafeeds?operator_id=CT` when `api_key` is set and healthy) using `If-None-Match` (`ETag`), 10 MB compressed + 25 MB streaming decompressed zip-bomb limits, single-pass `stop_times.txt` scanning, `stops.txt` name fallback, and exception-only `calendar_dates.txt` support. Validated timetables and per-trip waypoint offsets are delta + modal-palette encoded and compressed with Node 20's `CompressionStream("deflate-raw")` + base64 (~1.1 KB, well under TRMNL's 8 KB `trmnl_state` cap). On any fetch or validation error (including after editing Route Stops), the prior validated timetable is preserved unchanged with retry backoff.
- **Caltrain outage & disruption alerts:** Strips HTML/control characters, filters out unrelated station elevator/accessibility alerts, and raises a red rimmed **`SERVICE SUSPENDED`** / **`SERVICE ALERT`** header badge + high-contrast notice strip when Caltrain reports a corridor/station suspension, major disruption, or all-canceled trips.
- **Offline schedule fallback (`source: "schedule"`):** On blank `api_key`, timeout, or 511 error, renders the station's cached GTFS schedule (falling back to the compiled-in Sunnyvale `SCHEDULE` + waypoint offsets + multi-year recurring and observed federal holiday rules on cold start) with a solid yellow status badge.

### 2. Optional Cloudflare Worker for Departure-Rollover Webhook (`worker/`)

To eliminate TRMNL's Polling-vs-device phase lag (~90–100 targeted pushes/day vs blind polling), [`worker/src/`](worker/src/) imports the same shared [`src/`](src/) modules via [`WorkerBoardBuilder`](src/board/worker-board.js):

- **Webhook Cron (`*/2 * * * *`):** Runs [`scheduled()`](worker/src/index.js) every 2m and POSTs a lean `< 4.5 KB` `{ merge_variables }` payload to `TRMNL_WEBHOOK_URL` immediately as each train crosses `dep - min_lead_min` (plus a pre-service morning wake), staying silent overnight.
- **Redirect Plugin (`GET /redirect`):** Returns `{ image_url, filename, refresh_rate }` using `computeNextRefreshSeconds` (coalesces 5-minute peak NB/SB pairs + 60s post-departure buffer, 10m debounce floor, overnight sleep until 30m before the 4:57 AM first train) when `REDIRECT_IMAGE_URL` is configured.

```bash
# Deploy worker & set secrets
env -C worker npx wrangler login
env -C worker npx wrangler secret put API_511_KEY
env -C worker npx wrangler secret put TRMNL_WEBHOOK_URL
env -C worker npx wrangler deploy
```

---

## Repository Layout

```text
caltrain-minimal-focus/   # Active TRMNL plugin (shared + 4 views, settings.yml, bundled transform.js)
previews/                 # Indoor e-ink panel & raw 4-ink BWRY PNG previews (Dark, Light & edge states)
src/
  config/                 # Constants, frozen enums, 30-station catalog, embedded Sunnyvale fallback
  gtfs/                   # Zero-dep ZIP reader (with zip-bomb limits), GTFS parser, deflate-raw cache, syncer
  board/                  # Pacific clock/holidays, alert classifier, Open-Meteo sparkline, board & worker builders
  trmnl/                  # Serverless runner entrypoint (bundled into transform.js)
worker/                   # Optional Cloudflare Worker (webhook cron + redirect) & unit tests
test/                     # Repo integrity, bundle parity, TRMNL publishing checklist, hardening & visual tests
```

---

## Quality Checks, Typechecking, Linting & CI

Root [`package.json`](package.json) runs [Biome](biome.json) (lint + format), strict TypeScript static typechecking (`tsc --noEmit` with `checkJs: true`, `strict: true` over [`src/`](src/) and [`worker/src/`](worker/src/)), `node --check`, 37 `worker/` unit & integration tests (multi-year & observed federal holidays through 2035, DST/NYE rollovers, 576-tick 24-hour sweeps, per-slot route waypoint resolution/ordering/auto-SJ/delay-shifting/outage-resilience, weather Catmull-Rom sparkline & remaining-hours rain peak & DST hourly lookup, alert/train XSS sanitization, zip-bomb header & stream caps, hostile 511/alert/WMO inputs, zero-dep GTFS parsing & `v: 2` compression), and 12 [`test/repo.test.js`](test/repo.test.js) suites (bundle freshness + 58 KB size cap, GTFS schedule & Worker↔Serverless parity, Open-Meteo cache & 429 backoff, 511 401/429 backoff & key-change reset, secret-free warning logs, TRMNL Recipe Publishing Checklist across all 5 `.liquid` files + `settings.yml`, strict 4-ink BWRY hex & zero-aliasing invariants). GitHub Actions ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)) runs `npm run check` on Node 20 and 22 for every push and PR.

```bash
npm install
npm run build:transform                         # rebuild caltrain-minimal-focus/src/transform.js from src/
npm run check                                   # Biome + tsc --noEmit + node --check + all tests
npm run format                                  # auto-format & auto-fix with Biome
API_511_KEY="<your-511-token>" npm test         # include live 511, Open-Meteo & Trillium GTFS tests
```

## Local Preview Workflow (`trmnlp` via Docker)

```bash
env -C caltrain-minimal-focus trmnlp serve
env -C caltrain-minimal-focus trmnlp build --png --palette color-4bwry
```
