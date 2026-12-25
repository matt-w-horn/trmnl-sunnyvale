# Caltrain + Weather for TRMNL OG (BWRY)

A calm, high-legibility 800×480 4-ink BWRY (`#000000` / `#FFFFFF` / `#FF0000` / `#FFFF00`) Caltrain departure board and local weather plugin for the TRMNL OG e-ink display (`caltrain-minimal-focus`). Built around across-the-room hero departure times, a 3-row follow-up schedule per direction with unified arrival times, live 511 SF Bay transit & outage alerts, Open-Meteo weather, and a self-updating compressed GTFS fallback timetable.

All previews below are rendered directly from [`caltrain-minimal-focus/src/full.liquid`](caltrain-minimal-focus/src/full.liquid) + [`caltrain-minimal-focus/src/transform.js`](caltrain-minimal-focus/src/transform.js) using TRMNL Framework 3.4.8 fonts and remapped to TRMNL's indoor `panel_appearance["color-4bwry"]` inks (`#191919` black, `#989995` paper white, `#72130D` brick red, `#9B7F00` warm yellow).

### Dark Mode — Weekday Peak (Matte Black, Default)

![Caltrain + Weather Dark Mode Peak (Indoor E-Ink Preview)](previews/caltrain-minimal-focus-dark-panel.png)

[Raw 4-ink PNG](previews/caltrain-minimal-focus-dark.png) | [Template source](caltrain-minimal-focus/src/full.liquid) | [Plugin settings](caltrain-minimal-focus/src/settings.yml)

### Light Mode — Weekday Peak (Paper White)

Purpose-tuned 4-ink light theme using black-on-yellow pills and black-rimmed red/orange/champagne markers so every element stays legible without glare on white e-ink:

![Caltrain + Weather Light Mode Peak (Indoor E-Ink Preview)](previews/caltrain-minimal-focus-light-panel.png)

[Raw 4-ink PNG](previews/caltrain-minimal-focus-light.png) | [Template source](caltrain-minimal-focus/src/full.liquid) | [Plugin settings](caltrain-minimal-focus/src/settings.yml)

### More States & Boundary Conditions

| Midday 100% Local-Only (Champagne `1`, Dark) | Offline Schedule Backup (`OFFLINE · SCHED`) |
| --- | --- |
| ![Midday Local-Only Dark](previews/caltrain-minimal-focus-local-dark-panel.png) | ![Offline Schedule Dark](previews/caltrain-minimal-focus-offline-dark-panel.png) |

| Delays, Canceled Trains & Rain Warning (Dark) | Delays, Canceled Trains & Rain Warning (Light) |
| --- | --- |
| ![Delays & Rain Dark](previews/caltrain-minimal-focus-delays-dark-panel.png) | ![Delays & Rain Light](previews/caltrain-minimal-focus-delays-light-panel.png) |

| `SERVICE ALERT` Banner & Two-Digit `10:XX` Times | Late Night (`12:35 AM` Last Train, Moon & Sunrise) |
| --- | --- |
| ![Service Alert Dark](previews/caltrain-minimal-focus-alert-dark-panel.png) | ![Late Night Dark](previews/caltrain-minimal-focus-night-dark-panel.png) |

### Service Markers & Zero-Aliasing BWRY Palette

Every train tier is encoded by shape, numeral, and 4-ink BWRY color/dither pattern so off-peak Local-only screens stay warm and balanced while rush-hour Express and Limited trains pop immediately:

- **Solid Red Diamond `5`**: `5XX` Express (`#FF0000`) with white numeral
- **Dithered Orange Rounded Square `4`**: `4XX` Limited (50/50 `#FF0000` + `#FFFF00` 1px checkerboard) with white-on-black bordered numeral
- **Champagne Cream Circle `1`**: `1XX` / `6XX` Local (50/50 `#FFFF00` + `#FFFFFF` 1px checkerboard) with white-on-black bordered numeral
- **Platinum Stipple & Solid Rules**: 75/25 white/black stippled `Zone` header pill and shaded weather clouds, paired with crisp solid `2px` grid dividers; solid `#FFFF00` reserved for sun/moon, daily high, delays, rain warnings, and offline alerts
- **Zero-Aliasing Typography & Arrivals**: TRMNL Framework 3.4's `Inter Variable` (`74px` / `58px`, `wght 520`, `opsz 32`, `calt` centered colons, integer-width time containers locking `AM`/`PM` onto integer pixel boundaries) paired with 1-bit pixel-crisp `TRMNL21 Bold` (station, directions, follow-up times, daypart temps) and `TRMNL16` (`-webkit-font-smoothing: none`), unified `13×12` `crispEdges` arrival-stop icon (`→|`) on both hero (`→| Arrives 8:22 AM`) and follow-ups (`7:42a ● Local  →| 8:46a`), and unabbreviated next-train fallback (`If missed: 8:46 AM (+24 min)`)

---

## Live 511 Sync, Weather, Outage Alerts & Post-Departure Refresh

### 1. Zero-Server TRMNL Serverless (`caltrain-minimal-focus/src/transform.js`)

The plugin is built from modular ES modules under [`src/`](src/) (`src/config/`, `src/gtfs/`, `src/board/`, `src/trmnl/runner.js`) and bundled via `npm run build:transform` (`esbuild`) into a single ~51 KB standalone script that runs directly inside TRMNL's Node v20 Serverless runtime (`strategy: polling`, `refresh_interval: 10`, `framework_version: 3.4.8` pinned). Everything is configurable from TRMNL's Plugin Settings UI without touching code:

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
previews/                 # Indoor e-ink panel & raw 4-ink BWRY PNG previews (Dark, Light & edge states)
src/
  config/                 # Constants, frozen enums, 30-station catalog, embedded Sunnyvale fallback
  gtfs/                   # Zero-dep ZIP reader, streaming GTFS parser, deflate-raw cache, syncer
  board/                  # Pacific clock/holidays, alert classifier, Open-Meteo client, board builder
  trmnl/                  # Serverless runner entrypoint (bundled into transform.js)
worker/                   # Optional Cloudflare Worker (webhook cron + redirect) & unit tests
test/                     # Repo integrity, bundle parity, BWRY palette, zero-aliasing & settings tests
```

---

## Quality Checks, Typechecking, Linting & CI

Root [`package.json`](package.json) runs [Biome](biome.json) (lint + format), strict TypeScript static typechecking (`tsc --noEmit` with `checkJs: true`, `strict: true` over [`src/`](src/) and [`worker/src/`](worker/src/)), `node --check`, all `worker/` unit/integration tests (multi-year recurring holidays through 2035, DST/NYE rollovers, 576-tick 24-hour sweeps, overtake/simultaneous/short-turn/canceled-chain/24h/midnight/weather-extreme boundary suites, hostile 511/alert/WMO inputs, zero-dependency GTFS zip parsing, exception-only `calendar_dates.txt`, renumbered `stops.txt`, `v: 2` compression stress tests, and `trmnl_state` cadence), and [`test/repo.test.js`](test/repo.test.js) (bundle freshness + size cap, GTFS schedule & Worker↔Serverless parity, 511 `datafeeds` fallback, end-to-end `trmnl_state` lifecycle, Stage 6D zero-aliasing/layout/icon/empty-state invariants, strict 4-ink BWRY hex & no-red-text enforcement, and `settings.yml` invariants). GitHub Actions ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)) runs `npm run check` on Node 20 and 22 for every push and PR.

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
