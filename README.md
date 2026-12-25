# TRMNL OG (BWRY) Sunnyvale Mockup Kit

Five calm, MTA-inspired and retro-minimalist static plugins built for the 800x480 4-ink TRMNL OG (BWRY) display, all set on matte black by default with bold 15px to 20px small typography tuned for 1-bit e-ink legibility. Every preview below is rendered directly by `trmnlp build --png --palette color-4bwry` and remapped to TRMNL's official indoor `panel_appearance["color-4bwry"]` inks (`#191919` black, `#989995` paper white, `#72130D` brick red, `#9B7F00` warm yellow).

> Note: Each plugin's `_build/` folder is gitignored by `trmnlp`. The committed/viewable renders live in [`previews/`](previews/).

---

## Caltrain (Sunnyvale, Zone 3)

Verified weekday peak schedule from `caltrain.com/station/sunnyvale` (`7:25 AM` snapshot). All three designs use shape + color + number bullets with white rims around red Express markers so every service stays legible under indoor lighting:

- **Red Diamond `5`** (white rim): `5XX` Express
- **Yellow Circle `4`**: `4XX` Limited
- **White Circle `1`**: `1XX` Local

### 1. MTA Black Enamel (`caltrain-mta-enamel`)
Vignelli 1970 subway enamel plaque on matte black with a single top white rule, 4 departures per direction, and a bold peak-hourly cadence footer.

![Caltrain MTA Black Enamel Sign (Indoor E-Ink Preview)](previews/caltrain-mta-enamel-panel.png)

[Raw 4-ink PNG](previews/caltrain-mta-enamel.png) | [Template source](caltrain-mta-enamel/src/full.liquid)

### 2. MTA Black + 60-Min Rail (`caltrain-mta-rail`)
Matte black platform sign with 3 departures per direction and a 60-minute horizontal dot rail showing the yellow 15-minute refresh window.

![Caltrain MTA Black + 60-Min Rail (Indoor E-Ink Preview)](previews/caltrain-mta-rail-panel.png)

[Raw 4-ink PNG](previews/caltrain-mta-rail.png) | [Template source](caltrain-mta-rail/src/full.liquid)

### 3. Retro-Minimalist Focus (`caltrain-minimal-focus`)
Across-the-room hero departure times (`86px`) on matte black above a calm 3-row following list for each direction. Holds up cleanly across 15 to 30 minute refresh intervals.

![Caltrain Retro-Minimalist Focus (Indoor E-Ink Preview)](previews/caltrain-minimal-focus-panel.png)

[Raw 4-ink PNG](previews/caltrain-minimal-focus.png) | [Template source](caltrain-minimal-focus/src/full.liquid)

---

## Weather (Sample Sunnyvale Scenarios)

Weather numbers below are explicitly labeled sample data for layout evaluation.

### 4. Midday Weather Curve (`weather-midday-minimal`)
Matte black midday layout with current temperature (`72°`), yellow sun disk, open afternoon-to-evening curve with a yellow daylight span, red white-rimmed peak dot (`74°` in yellow), and four unboxed bottom readings.

![Weather Midday Minimal (Indoor E-Ink Preview)](previews/weather-midday-minimal-panel.png)

[Raw 4-ink PNG](previews/weather-midday-minimal.png) | [Template source](weather-midday-minimal/src/full.liquid)

### 5. Evening Braun Instrument (`weather-evening-braun`)
Quiet black-face Braun desk outlook with tonight's reading, a minimal comfort/dewpoint arc with a yellow pointer needle and white-ringed red pivot, and tomorrow's three day-parts. Ideal for 2 to 4 hour refreshes.

![Weather Evening Braun (Indoor E-Ink Preview)](previews/weather-evening-braun-panel.png)

[Raw 4-ink PNG](previews/weather-evening-braun.png) | [Template source](weather-evening-braun/src/full.liquid)

---

## Live 511 Sync, Weather, Outage Alerts & Post-Departure Refresh

### 1. Zero-Server TRMNL Serverless (`caltrain-minimal-focus/src/transform.js`)
The active `caltrain-minimal-focus` plugin is built from modular ES modules under [`src/`](src/) (`src/config/`, `src/gtfs/`, `src/board/`, `src/trmnl/runner.js`) and bundled via `npm run build:transform` (`esbuild`) into a single ~51 KB standalone script that runs directly inside TRMNL's Node v20 Serverless runtime (`strategy: polling`, `refresh_interval: 10`, `framework_version: 3.4.8` pinned). Everything is configurable from TRMNL's Plugin Settings UI without touching code:
- **Configurable settings (`settings.yml`):** **Caltrain Station** (all 30 stations across Zones 1–6, default `Sunnyvale`), **Display Theme** (`Dark (Matte Black)` or purpose-tuned 4-ink BWRY `Light (Paper White)`), **Clock Format** (`12h` / `24h`), **Weather Location** (TRMNL `lat_lon` city/ZIP picker, blank = follows selected station), **Temperature Unit** (`°F` / `°C`), and **511 SF Bay API Key** (optional password field).
- **Live mode (`source: "live"`):** Fetches 511 SF Bay `StopMonitoring` for the selected station's NB/SB stop codes, 511 `servicealerts` (`agency=CT`), and free Open-Meteo local weather in parallel.
- **Self-updating compressed GTFS cache (`trmnl_state`, `v: 2`):** Once every 7 days (or when switching stations or `today >= feed_end`), downloads Caltrain's public GTFS zip (`caltrain-ca-us.zip`, with automatic fallback to 511 SF Bay `datafeeds?operator_id=CT` if Trillium is unreachable and `api_key` is set) using `If-None-Match` (`ETag`), 10 MB `Content-Length` safety cap, single-pass `stop_times.txt` scanning, `stops.txt` station-name fallback if stop IDs are renumbered, and exception-only `calendar_dates.txt` support. Validated timetables are delta-encoded and compressed with Node 20's built-in `CompressionStream("deflate-raw")` + base64 (~834 B for Sunnyvale, ~10% of TRMNL's 8 KB `trmnl_state` cap; legacy `v: 1` states upgrade cleanly in place). On any fetch or validation error, the prior validated `trmnl_state` is preserved unchanged with a 6-hour retry backoff (30 minutes on initial non-Sunnyvale cold sync).
- **Caltrain outage & disruption alerts:** Filters out unrelated station elevator/accessibility alerts and raises a red white-rimmed **`SERVICE SUSPENDED`** / **`SERVICE ALERT`** header badge + high-contrast notice strip when Caltrain reports a corridor/station suspension, major disruption, or all-canceled trips.
- **Offline schedule fallback (`source: "schedule"`):** On blank `api_key`, timeout, or 511 error, renders the station's cached GTFS schedule (falling back to the compiled-in Sunnyvale `SCHEDULE` + multi-year recurring holiday rules on cold start) with a solid yellow **`OFFLINE · SCHED`** header badge.

### 2. Optional Cloudflare Worker for Post-Departure Refresh (`worker/`)
For post-departure refresh timing (~76 weekday / ~66 weekend refreshes/day vs 144/day at fixed 10m polling), [`worker/src/`](worker/src/) imports the same shared [`src/`](src/) modules:
- **Webhook Cron (`*/5 * * * *`):** Runs [`scheduled()`](worker/src/index.js) every 5m and POSTs `{ merge_variables }` to `TRMNL_WEBHOOK_URL` right after Sunnyvale departures (plus a pre-service morning wake), staying silent overnight.
- **Redirect Plugin (`GET /redirect`):** Returns `{ image_url, filename, refresh_rate }` using `computeNextRefreshSeconds` (coalesces 5-minute peak NB/SB pairs + 60s post-departure buffer, 10m debounce floor, overnight sleep until 30m before the 4:57 AM first train) when `REDIRECT_IMAGE_URL` is configured.

```bash
# Deploy worker & set secrets
env -C worker npx wrangler login
env -C worker npx wrangler secret put API_511_KEY
env -C worker npx wrangler secret put TRMNL_WEBHOOK_URL
env -C worker npx wrangler deploy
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

