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

## Live 511 Sync & Offline Timetable Fallback (`worker/`)

The three Caltrain plugins (`caltrain-mta-enamel`, `caltrain-mta-rail`, `caltrain-minimal-focus`) read a unified JSON payload served by the zero-dependency Cloudflare Worker in [`worker/`](worker/):

- **Live mode (`source: "live"`):** Fetches 511 SF Bay `StopMonitoring` for Sunnyvale (`70221` NB, `70222` SB) with a 4s timeout, strips UTF-8 BOM, handles delays (`>= 3m` highlighted in yellow) and cancellations, and tops up to 4 rows per direction from Caltrain's official GTFS timetable.
- **Graceful fallback (`source: "schedule"`):** If `API_511_KEY` is unset or 511 fails, times out, or rate-limits, the Worker still returns `HTTP 200` using Sunnyvale's embedded 2026-2027 GTFS schedule (weekday, weekend, holidays, and post-midnight trains) and displays a yellow dot (`Sched · 7:25 AM`) so TRMNL never marks the plugin degraded.

```bash
# Run syntax checks + all 14 unit, boundary, and failure-mode tests
env -C /home/antigravity/trmnl-sunnyvale/worker npm run check
env -C /home/antigravity/trmnl-sunnyvale/worker npm test

# Optional: include the live 511 API integration test
API_511_KEY="<your-511-token>" env -C /home/antigravity/trmnl-sunnyvale/worker npm test

# Deploy to Cloudflare Workers (free tier) and store your token as an encrypted secret
env -C /home/antigravity/trmnl-sunnyvale/worker npx wrangler login
env -C /home/antigravity/trmnl-sunnyvale/worker npx wrangler secret put API_511_KEY
env -C /home/antigravity/trmnl-sunnyvale/worker npx wrangler deploy
```

Then in your TRMNL Private Plugin settings (or `src/settings.yml`):
- Set `strategy: polling`
- Set `polling_url: 'https://trmnl-sunnyvale-caltrain.<your-subdomain>.workers.dev/caltrain'`
- Test fallback anytime at `/caltrain?mode=schedule` and status at `/health`.

---

## Local Workflow (`trmnlp` via Docker)

```bash
export PATH="$HOME/.local/bin:$PATH"

# Live browser preview (pick TRMNL OG B/W/R/Y / color-4bwry)
env -C /home/antigravity/trmnl-sunnyvale/caltrain-mta-enamel trmnlp serve

# Render exact 800x480 4-ink PNGs into _build/
env -C /home/antigravity/trmnl-sunnyvale/caltrain-mta-enamel trmnlp build --png --palette color-4bwry

# Check TRMNL lint rules
env -C /home/antigravity/trmnl-sunnyvale/caltrain-mta-enamel trmnlp lint

# Push a chosen concept to your Developer Edition TRMNL account
trmnlp login
env -C /home/antigravity/trmnl-sunnyvale/caltrain-mta-enamel trmnlp push
```

Note: `trmnlp lint` reports recipe-marketplace advisories (`no_style_restyling_framework` for fixed `px` font sizes inside `<style>`, and `author_contact_method`). For private TRMNL OG (`800x480`) plugins these advisories are expected; before publishing publicly, refactor typography to Framework 3.4 responsive classes.
