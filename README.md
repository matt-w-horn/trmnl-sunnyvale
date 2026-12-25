# Caltrain + Weather for TRMNL OG (BWRY)

A calm, high-legibility 800×480 4-ink BWRY (`#000000` / `#FFFFFF` / `#FF0000` / `#FFFF00`) Caltrain departure board and local weather plugin for the TRMNL OG e-ink display (`caltrain-minimal-focus`). Built around across-the-room hero departure times, a 3-row follow-up schedule per direction, live 511 SF Bay transit & outage alerts, Open-Meteo weather, and a self-updating compressed GTFS fallback timetable.

Previews below are rendered directly from [`caltrain-minimal-focus/src/full.liquid`](caltrain-minimal-focus/src/full.liquid) + [`src/trmnl/runner.js`](src/trmnl/runner.js) (`7:25 AM` Sunnyvale weekday peak snapshot) and remapped to TRMNL's indoor `panel_appearance["color-4bwry"]` inks (`#191919` black, `#989995` paper white, `#72130D` brick red, `#9B7F00` warm yellow).

### Dark Mode (Matte Black — Default)

![Caltrain + Weather Dark Mode (Indoor E-Ink Preview)](previews/caltrain-minimal-focus-dark-panel.png)

[Raw 4-ink PNG](previews/caltrain-minimal-focus-dark.png) | [Template source](caltrain-minimal-focus/src/full.liquid) | [Plugin settings](caltrain-minimal-focus/src/settings.yml)

### Light Mode (Paper White)

Purpose-tuned 4-ink light theme using black-on-yellow pills and black-rimmed red/yellow markers so every element stays legible without glare on white e-ink:

![Caltrain + Weather Light Mode (Indoor E-Ink Preview)](previews/caltrain-minimal-focus-light-panel.png)

[Raw 4-ink PNG](previews/caltrain-minimal-focus-light.png) | [Template source](caltrain-minimal-focus/src/full.liquid) | [Plugin settings](caltrain-minimal-focus/src/settings.yml)

### Service Markers & Zero-Aliasing BWRY Palette

Every train tier is encoded by shape, numeral, and 4-ink BWRY color/dither pattern so off-peak Local-only screens stay warm and balanced while rush-hour Express and Limited trains pop immediately:

- **Solid Red Diamond `5`**: `5XX` Express (`#FF0000`)
- **Dithered Orange Rounded Square `4`**: `4XX` Limited (50/50 `#FF0000` + `#FFFF00` 1px checkerboard — distinct from the yellow weather sun)
- **Champagne Cream Circle `1`**: `1XX` / `6XX` Local (50/50 `#FFFF00` + `#FFFFFF` 1px checkerboard)
- **Platinum Silver Chrome**: 75/25 white/black shaded weather clouds and softened 50/50 silver interior grid dividers; solid `#FFFF00` reserved for sun, daily high, delays, and offline alerts
- **Typography & Arrivals**: TRMNL Framework 3.4's `Inter Variable` (`74px` / `58px`, `wght 520`, `opsz 32`, `calt` centered colons) for hero readouts paired with bitmap-crisp `TRMNL21` / `TRMNL16` (`-webkit-font-smoothing: none`) for all labels, per-train arrival times (`Arr SF 8:22a`, `→8:46a`), and next-train fallback (`If missed: SF 8:46a (+24m)`)

---

## Live 511 Sync, Weather, Outage Alerts & Post-Departure Refresh

### 1. Zero-Server TRMNL Serverless (`caltrain-minimal-focus/src/transform.js`)

The plugin is built from modular ES modules under [`src/`](src/) (`src/config/`, `src/gtfs/`, `src/board/`, `src/trmnl/runner.js`) and bundled via `npm run build:transform` (`esbuild`) into a single ~50 KB standalone script that runs directly inside TRMNL's Node v20 Serverless runtime (`strategy: polling`, `refresh_interval: 10`, `framework_version: 3.4.8` pinned). Everything is configurable from TRMNL's Plugin Settings UI without touching code:

- **Configurable settings ([`settings.yml`](caltrain-minimal-focus/src/settings.yml)):** **Caltrain Station** (all 30 stations across Zones 1–6, default `Sunnyvale`), **Display Theme** (`Dark (Matte Black)` or `Light (Paper White)`), **Clock Format** (`12h` / `24h`), **Weather Location** (TRMNL `lat_lon` city/ZIP picker, blank = follows selected station), **Temperature Unit** (`°F` / `°C`), and **511 SF Bay API Key** (optional password field).
- **Live mode (`source: "live"`):** Fetches 511 SF Bay `StopMonitoring` for the selected station's NB/SB stop codes, 511 `servicealerts` (`agency=CT`), and free Open-Meteo local weather in parallel.
- **Self-updating compressed GTFS cache (`trmnl_state`, `v: 2`):** Once every 7 days (or when switching stations or `today >= feed_end`), downloads Caltrain's public GTFS zip (`caltrain-ca-us.zip`, with automatic fallback to 511 SF Bay `datafeeds?operator_id=CT` if Trillium is unreachable and `api_key` is set) using `If-None-Match` (`ETag`), 10 MB `Content-Length` safety cap, single-pass `stop_times.txt` scanning, `stops.txt` station-name fallback if stop IDs are renumbered, and exception-only `calendar_dates.txt` support. Validated timetables are delta-encoded and compressed with Node 20's built-in `CompressionStream("deflate-raw")` + base64 (~834 B for Sunnyvale, ~10% of TRMNL's 8 KB `trmnl_state` cap; legacy `v: 1` states upgrade cleanly in place). On any fetch or validation error, the prior validated `trmnl_state` is preserved unchanged with a 6-hour retry backoff (30 minutes on initial non-Sunnyvale cold sync).
- **Caltrain outage & disruption alerts:** Filters out unrelated station elevator/accessibility alerts and raises a red rimmed **`SERVICE SUSPENDED`** / **`SERVICE ALERT`** header badge + high-contrast notice strip when Caltrain reports a corridor/station suspension, major disruption, or all-canceled trips.
- **Offline schedule fallback (`source: "schedule"`):** On blank `api_key`, timeout, or 511 error, renders the station's cached GTFS schedule (falling back to the compiled-in Sunnyvale `SCHEDULE` + multi-year recurring holiday rules on cold start) with a solid yellow **`OFFLINE · SCHED`** header badge.

### 2. Optional Cloudflare Worker for Post-Departure Refresh (`worker/`)

For post-departure refresh timing (~76 weekday / ~66 weekend refreshes/day vs 144/day at fixed 10m polling), [`worker/src/`](worker/src/) imports the same shared [`src/`](src/) modules:

- **Webhook Cron (`*/5 * * * *`):** Runs [`scheduled()`](worker/src/index.js) every 5m and POSTs `{ merge_variables }` to `TRMNL_WEBHOOK_URL` right after departures (plus a pre-service morning wake), staying silent overnight.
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
caltrain-minimal-focus/   # Active TRMNL plugin (full.liquid, settings.yml, bundled transform.js)
previews/                 # Indoor e-ink panel & raw 4-ink BWRY PNG previews (Dark & Light)
src/
  config/                 # Constants, frozen enums, 30-station catalog, embedded Sunnyvale fallback
  gtfs/                   # Zero-dep ZIP reader, streaming GTFS parser, deflate-raw cache, syncer
  board/                  # Pacific clock/holidays, alert classifier, Open-Meteo client, board builder
  trmnl/                  # Serverless runner entrypoint (bundled into transform.js)
worker/                   # Optional Cloudflare Worker (webhook cron + redirect) & unit tests
test/                     # Repo integrity, bundle parity, BWRY palette & settings tests
```

---

## Quality Checks, Typechecking, Linting & CI

Root [`package.json`](package.json) runs [Biome](biome.json) (lint + format), strict TypeScript static typechecking (`tsc --noEmit` with `checkJs: true`, `strict: true` over [`src/`](src/) and [`worker/src/`](worker/src/)), `node --check`, all `worker/` unit/integration tests (multi-year recurring holidays through 2035, DST/NYE rollovers, 576-tick 24-hour sweeps, hostile 511/alert/WMO inputs, zero-dependency GTFS zip parsing, exception-only `calendar_dates.txt`, renumbered `stops.txt`, `v: 2` compression stress tests, and `trmnl_state` cadence), and [`test/repo.test.js`](test/repo.test.js) (bundle freshness + size cap, GTFS schedule & Worker↔Serverless parity, 511 `datafeeds` fallback, end-to-end `trmnl_state` lifecycle, Liquid field/tag/icon/empty-state coverage, strict 4-ink BWRY hex & no-red-text enforcement, and `settings.yml` invariants). GitHub Actions ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)) runs `npm run check` on Node 20 and 22 for every push and PR.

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
