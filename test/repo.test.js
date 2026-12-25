import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { deflateRawSync } from "node:zlib";
import { buildBoardPayload } from "../worker/src/caltrain.js";
import { CALTRAIN_STATIONS, GTFS_STATE_MAX_BYTES } from "../worker/src/gtfs.js";
import { SCHEDULE } from "../worker/src/schedule.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ALLOWED_BWRY_HEX = new Set(["#000000", "#FFFFFF", "#FF0000", "#FFFF00"]);
const PLUGIN_DIRS = ["caltrain-minimal-focus"];

function makeFixedDateClass(fixedIso) {
  const fixedMs = Date.parse(fixedIso);
  return class FixedDate extends Date {
    constructor(...args) {
      if (args.length === 0) super(fixedMs);
      else super(...args);
    }
    static now() {
      return fixedMs;
    }
  };
}

function loadTransformSandbox(relPath, fetchMock, { fixedIso = null } = {}) {
  const code = fs.readFileSync(path.join(ROOT, relPath), "utf8");
  const ctx = {
    fetch: fetchMock,
    AbortController,
    Blob,
    CompressionStream,
    DataView,
    DecompressionStream,
    Response,
    TextDecoder,
    TextEncoder,
    Uint8Array,
    atob,
    btoa,
    setTimeout,
    clearTimeout,
    Intl,
    Date: fixedIso ? makeFixedDateClass(fixedIso) : Date,
    Math,
    JSON,
    Map,
    Set,
    Number,
    String,
    Array,
    Object,
    Error,
    Promise,
    encodeURIComponent,
  };
  vm.createContext(ctx);
  vm.runInContext(code, ctx);
  return ctx;
}

test("Embedded GTFS SCHEDULE in caltrain-minimal-focus/src/transform.js matches worker/src/schedule.js exactly", () => {
  for (const rel of ["caltrain-minimal-focus/src/transform.js"]) {
    const src = fs.readFileSync(path.join(ROOT, rel), "utf8");
    const embedded = vm.runInNewContext(`${src}\n;SCHEDULE;`, {
      Intl,
      Date,
      Map,
      Set,
      Number,
      String,
      Array,
      Math,
      JSON,
    });
    assert.deepEqual(
      JSON.parse(JSON.stringify(embedded)),
      SCHEDULE,
      `${rel} SCHEDULE drifted from worker/src/schedule.js`
    );
  }
});

test("caltrain-minimal-focus/src/transform.js bundle is up to date with src/ and under TRMNL upload size limit", () => {
  const committed = fs.readFileSync(
    path.join(ROOT, "caltrain-minimal-focus/src/transform.js"),
    "utf8"
  );
  const byteLen = Buffer.byteLength(committed, "utf8");
  assert.ok(
    byteLen < 58_000,
    `transform.js bundle (${byteLen}B) exceeds 58KB safety cap for TRMNL upload`
  );
  const esbuildBin = path.join(ROOT, "node_modules/.bin/esbuild");
  const rebuilt = execFileSync(
    esbuildBin,
    [
      "src/trmnl/runner.js",
      "--bundle",
      "--platform=neutral",
      "--target=node20",
      "--format=iife",
      "--global-name=__trmnlEntry",
      "--minify",
      "--legal-comments=none",
      "--banner:js=// Generated from src/ via npm run build:transform — do not edit by hand.",
      "--footer:js=const SCHEDULE=__trmnlEntry.SCHEDULE;async function run(input){return __trmnlEntry.run(input);}",
    ],
    { cwd: ROOT, encoding: "utf8" }
  );
  assert.equal(
    committed,
    rebuilt,
    "caltrain-minimal-focus/src/transform.js is stale; run `npm run build:transform`"
  );
});

test("caltrain-minimal-focus transform.js handles live 511 + Open-Meteo, outage alerts, and offline fallback under 5KB", async () => {
  const mockOpenMeteo = JSON.stringify({
    current: { temperature_2m: 61.6, weather_code: 2, is_day: 1 },
    hourly: {
      temperature_2m: Array.from({ length: 24 }, (_, h) =>
        h === 8 ? 52.1 : h === 13 ? 68.4 : h === 19 ? 58.2 : 60
      ),
    },
    daily: {
      temperature_2m_max: [68.4],
      temperature_2m_min: [48.7],
      precipitation_probability_max: [20],
      sunset: ["2026-12-24T16:55"],
      sunrise: ["2026-12-24T07:20", "2026-12-25T07:20"],
    },
  });

  const mockAlert = JSON.stringify({
    Entities: [
      {
        Id: "CT_outage",
        Alert: {
          ActivePeriods: [],
          InformedEntities: [{ AgencyId: "CT" }],
          Effect: 1,
          HeaderText: {
            Translations: [
              {
                Text: "Caltrain service suspended between Sunnyvale and San Jose.",
                Language: "en",
              },
            ],
          },
        },
      },
    ],
  });

  const mockFetch = async (url) => {
    if (url.includes("open-meteo.com")) return new Response(mockOpenMeteo, { status: 200 });
    if (url.includes("servicealerts")) return new Response(mockAlert, { status: 200 });
    return new Response("Upstream 503", { status: 503 });
  };

  const ctx = loadTransformSandbox("caltrain-minimal-focus/src/transform.js", mockFetch);
  const out = await ctx.run({
    trmnl: { plugin_settings: { custom_fields_values: { api_key: "test-token" } } },
  });

  assert.equal(out.source, "schedule");
  assert.match(out.status_label, /^OFFLINE · SCHED /);
  assert.equal(out.alert.active, true);
  assert.equal(out.alert.level, "suspended");
  assert.equal(out.alert.badge, "SERVICE SUSPENDED");
  assert.equal(out.wx.ok, true);
  assert.equal(out.wx.now, "62°");
  assert.equal(out.wx.cond, "Partly Cloudy");
  assert.equal(out.wx.icon, "partly_cloudy");
  assert.equal(out.nb.length, 4);
  assert.equal(out.sb.length, 4);
  assert.ok(Buffer.byteLength(JSON.stringify(out), "utf8") < 5000);
});

test("caltrain-minimal-focus transform.js survives total network failure without throwing", async () => {
  const ctx = loadTransformSandbox("caltrain-minimal-focus/src/transform.js", async () => {
    throw new Error("DNS failure");
  });
  const out = await ctx.run({
    trmnl: { plugin_settings: { custom_fields_values: { api_key: "k" } } },
  });
  assert.equal(out.source, "schedule");
  assert.equal(out.wx.ok, false);
  assert.equal(out.alert.active, false);
  assert.equal(out.nb.length, 4);
  assert.equal(out.sb.length, 4);
});

test("Worker buildBoardPayload and Serverless transform.js produce identical outputs on identical inputs", async () => {
  const fixedIso = "2026-12-24T15:25:00Z"; // 7:25 AM PST Thu
  const mockNb = `\uFEFF${JSON.stringify({
    ServiceDelivery: {
      StopMonitoringDelivery: {
        MonitoredStopVisit: [
          {
            MonitoredVehicleJourney: {
              LineRef: "Express",
              FramedVehicleJourneyRef: { DatedVehicleJourneyRef: "507" },
              DestinationName: "San Francisco",
              MonitoredCall: {
                AimedDepartureTime: "2026-12-24T15:32:00Z",
                ExpectedDepartureTime: "2026-12-24T15:32:30Z",
              },
            },
          },
          {
            MonitoredVehicleJourney: {
              LineRef: "Local Weekday",
              FramedVehicleJourneyRef: { DatedVehicleJourneyRef: "111" },
              DestinationName: "San Francisco",
              MonitoredCall: {
                AimedDepartureTime: "2026-12-24T15:42:00Z",
                ExpectedDepartureTime: "2026-12-24T15:48:00Z",
              },
            },
          },
        ],
      },
    },
  })}`;
  const mockSb = JSON.stringify({
    ServiceDelivery: {
      StopMonitoringDelivery: {
        MonitoredStopVisit: [
          {
            MonitoredVehicleJourney: {
              LineRef: "Limited",
              FramedVehicleJourneyRef: { DatedVehicleJourneyRef: "404" },
              DestinationName: "San Jose Diridon",
              MonitoredCall: {
                AimedDepartureTime: "2026-12-24T15:43:00Z",
                ExpectedDepartureTime: "2026-12-24T15:43:00Z",
                DepartureStatus: "cancelled",
              },
            },
          },
        ],
      },
    },
  });
  const mockAlert = JSON.stringify({
    Entities: [
      {
        Id: "CT_delay",
        Alert: {
          ActivePeriods: [],
          InformedEntities: [{ AgencyId: "CT" }],
          Effect: 3,
          HeaderText: {
            Translations: [
              { Text: "Single-tracking near Palo Alto: delays up to 15 min.", Language: "en" },
            ],
          },
        },
      },
    ],
  });
  const mockWx = JSON.stringify({
    current: { temperature_2m: 54.4, weather_code: 1, is_day: 1 },
    hourly: {
      temperature_2m: Array.from({ length: 24 }, (_, h) =>
        h === 8 ? 50.2 : h === 13 ? 64.9 : h === 19 ? 57.1 : 55
      ),
    },
    daily: {
      temperature_2m_max: [65.2],
      temperature_2m_min: [46.8],
      precipitation_probability_max: [35],
      sunset: ["2026-12-24T16:55"],
      sunrise: ["2026-12-24T07:20", "2026-12-25T07:20"],
    },
  });

  const mockFetch = async (url) => {
    if (url.includes("stopCode=70221")) return new Response(mockNb, { status: 200 });
    if (url.includes("stopCode=70222")) return new Response(mockSb, { status: 200 });
    if (url.includes("servicealerts")) return new Response(mockAlert, { status: 200 });
    if (url.includes("open-meteo.com")) return new Response(mockWx, { status: 200 });
    return new Response("Not Found", { status: 404 });
  };

  const workerOut = await buildBoardPayload({
    apiKey: "parity-key",
    now: new Date(fixedIso),
    fetchImpl: mockFetch,
  });

  const ctx = loadTransformSandbox("caltrain-minimal-focus/src/transform.js", mockFetch, {
    fixedIso,
  });
  const serverlessOut = JSON.parse(
    JSON.stringify(
      await ctx.run({
        trmnl: { plugin_settings: { custom_fields_values: { api_key: "parity-key" } } },
      })
    )
  );

  assert.equal(serverlessOut.station, workerOut.station);
  assert.equal(serverlessOut.zone, workerOut.zone);
  assert.equal(serverlessOut.source, workerOut.source);
  assert.equal(serverlessOut.status_label, workerOut.status_label);
  assert.deepEqual(serverlessOut.alert, workerOut.alert);
  assert.deepEqual(serverlessOut.wx, workerOut.wx);

  const pick = (rows) =>
    rows.map((r) => ({
      train: r.train,
      type: r.type,
      dep: r.dep,
      mer: r.mer,
      dep_short: r.dep_short,
      delay: r.delay,
      canceled: r.canceled,
      live: r.live,
      hero_sub: r.hero_sub,
      follow_lbl: r.follow_lbl,
      arr_line: r.arr_line,
      follow_arr: r.follow_arr,
      miss_line: r.miss_line,
    }));
  assert.deepEqual(pick(serverlessOut.nb), pick(workerOut.nb));
  assert.deepEqual(pick(serverlessOut.sb), pick(workerOut.sb));
  // Express 507 at 7:32 AM (50 min) -> Arrives 8:22 AM; next Local 111 delayed +6 min to 7:48 AM (64 min) -> Arrives 8:52 AM (+30 min)
  assert.equal(serverlessOut.nb[0].hero_sub, "Express 507 · 50 min");
  assert.equal(serverlessOut.nb[0].arr_line, "Arrives 8:22 AM");
  assert.equal(serverlessOut.nb[0].miss_line, "If missed: SF 8:52 AM (+30 min)");
  assert.equal(serverlessOut.nb[0].track_stops.length, 4);
  assert.equal(serverlessOut.nb[1].hero_sub, "Local 111 · late +6 min");
  assert.equal(serverlessOut.nb[1].follow_lbl, "Local 111");
  assert.equal(serverlessOut.nb[1].follow_arr, "8:52a");
  assert.equal(serverlessOut.nb[1].track_stops, undefined);
  // Canceled SB hero 404 shows no arr_line, empty track_stops, "Canceled" follow_arr, and "Next: ..." miss_line
  assert.equal(serverlessOut.sb[0].arr_line, "");
  assert.deepEqual(serverlessOut.sb[0].track_stops, []);
  assert.equal(serverlessOut.sb[0].follow_arr, "Canceled");
  assert.match(
    serverlessOut.sb[0].miss_line,
    /^Next: (?:San Jose|Tamien|Gilroy) \d{1,2}:\d{2} [AP]M$/
  );
});

test("caltrain-minimal-focus full.liquid references only real transform.js fields and enforces zero-aliasing & visual invariants", async () => {
  const liquid = fs.readFileSync(path.join(ROOT, "caltrain-minimal-focus/src/full.liquid"), "utf8");
  const ctx = loadTransformSandbox("caltrain-minimal-focus/src/transform.js", async () => {
    throw new Error("offline");
  });
  const sample = JSON.parse(JSON.stringify(await ctx.run({})));

  // Every top-level & nested path referenced in Liquid must exist on transform.js output
  const requiredPaths = [
    ["station"],
    ["zone"],
    ["source"],
    ["status_label"],
    ["alert", "active"],
    ["alert", "badge"],
    ["alert", "text"],
    ["wx", "icon"],
    ["wx", "now"],
    ["wx", "now_3digit"],
    ["wx", "cond"],
    ["wx", "feels_line"],
    ["wx", "date_label"],
    ["wx", "high"],
    ["wx", "low"],
    ["wx", "rain"],
    ["wx", "rain_peak_label"],
    ["wx", "rain_warn"],
    ["wx", "sun_line"],
    ["wx", "sun_short"],
    ["wx", "sun_is_rise"],
    ["wx", "spark"],
    ["wx", "parts"],
    ["nb"],
    ["sb"],
  ];
  for (const pathParts of requiredPaths) {
    let cur = sample;
    for (const key of pathParts) {
      assert.ok(
        cur != null && Object.hasOwn(cur, key),
        `Missing field "${pathParts.join(".")}" in transform.js output`
      );
      cur = cur[key];
    }
  }
  for (const part of sample.wx.parts) {
    assert.ok(
      Object.hasOwn(part, "lbl") &&
        Object.hasOwn(part, "t") &&
        Object.hasOwn(part, "icon") &&
        Object.hasOwn(part, "peak")
    );
  }
  for (const [idx, row] of [...sample.nb.entries(), ...sample.sb.entries()]) {
    for (const field of [
      "train",
      "type",
      "dep",
      "mer",
      "dep_short",
      "delay",
      "canceled",
      "hero_sub",
      "follow_lbl",
      "arr_line",
      "follow_arr",
      "miss_line",
    ]) {
      assert.ok(Object.hasOwn(row, field), `Missing train field "${field}"`);
    }
    assert.match(
      row.follow_lbl,
      /^(Express|Limited|Local) \S+$/,
      `follow_lbl must include unabbreviated tier + train number, got "${row.follow_lbl}"`
    );
    if (idx === 0) {
      assert.ok(Array.isArray(row.track_stops) && row.track_stops.length >= 1);
    }
  }
  assert.match(sample.nb[0].arr_line, /^Arrives \d{1,2}:\d{2} [AP]M$/);
  assert.match(sample.nb[0].miss_line, /^If missed: SF \d{1,2}:\d{2} [AP]M/);
  assert.match(sample.nb[1].follow_arr, /^\d{1,2}:\d{2}[ap]$/);

  // Guard against broken font fallbacks (TRMNL Framework 3.4 ships "Inter Variable", "TRMNL21", "TRMNL16", "TRMNL12")
  assert.ok(
    !liquid.includes("Inter Display"),
    "full.liquid must not declare missing Inter Display"
  );
  assert.ok(liquid.includes('"Inter Variable"'), 'full.liquid must reference "Inter Variable"');
  assert.ok(liquid.includes('"TRMNL21"'), 'full.liquid must reference "TRMNL21"');
  assert.ok(liquid.includes('"TRMNL16"'), 'full.liquid must reference "TRMNL16"');
  assert.ok(liquid.includes('"TRMNL12"'), 'full.liquid must reference "TRMNL12"');

  // Final approved layout, aliasing, and 4-ink BWRY anti-regression guards:
  // 1. Even 48px header height (prevents 0.5px vertical drift on Zone pill & status pills)
  assert.match(liquid, /\.mf-top\s*\{[^}]*height:\s*48px;/s, ".mf-top must be even 48px height");
  // 2. Symmetric 14px vertical divider gutters (176 | 30 | 258 | 30 | 258 = 752px with 24px outer padding)
  assert.match(
    liquid,
    /\.mf-main\s*\{[^}]*width:\s*752px;[^}]*grid-template-columns:\s*176px 30px 258px 30px 258px;/s,
    ".mf-main must use symmetric 176/30/258/30/258 grid"
  );
  assert.match(
    liquid,
    /\.mf-vdiv::after\s*\{[^}]*left:\s*14px;[^}]*width:\s*2px;[^}]*background:\s*#FFFFFF;/s,
    ".mf-vdiv::after must be centered solid 2px #FFFFFF"
  );
  // 3. Stippled Platinum Zone pill preserved
  assert.match(
    liquid,
    /\.mf-zone-pill\s*\{[^}]*background-image:\s*url\("data:image\/png;base64,[^"]+"\);[^}]*image-rendering:\s*pixelated;/s,
    ".mf-zone-pill must use pixelated 2x2 Platinum stipple background"
  );
  // 4. Adaptive 2x2 Olive rain patterns (50Y/25B/25W Dark + 50Y/50B Light) + centered graph panel
  assert.ok(liquid.includes('id="pat-olive-dark"'), "full.liquid must define pat-olive-dark");
  assert.ok(liquid.includes('id="pat-olive-light"'), "full.liquid must define pat-olive-light");
  assert.match(
    liquid,
    /\.mf-wx-mid-wrap\s*\{[^}]*justify-content:\s*center;[^}]*border-top:\s*2px solid #FFFFFF;[^}]*border-bottom:\s*2px solid #FFFFFF;/s,
    ".mf-wx-mid-wrap must vertically center the sparkline between two 2px rules"
  );
  // 5. 3-digit temperature scaling class prevents H/L clipping on 100F+ or -10C days
  assert.match(
    liquid,
    /\.mf-wx-big--3\s*\{[^}]*font-size:\s*56px;/s,
    ".mf-wx-big--3 must scale down 3-digit temperatures cleanly"
  );
  // 6. White numerals with black border (paint-order:stroke fill) on Orange Limited 4 and Champagne Local 1
  const borderedBadgeMatches =
    liquid.match(/paint-order:stroke fill" stroke="#000000" stroke-width="4\.5"/g) || [];
  assert.equal(
    borderedBadgeMatches.length,
    4,
    "Both NB & SB Limited 4 and Champagne Local 1 badges (4 total) must use white-with-black-border numerals"
  );
  // 7. Fixed 36px direction header keeps overnight / empty columns horizontally aligned
  assert.match(
    liquid,
    /\.mf-dir-row\s*\{[^}]*height:\s*36px;/s,
    ".mf-dir-row must have fixed 36px height"
  );
  // 8. Fixed integer hero time widths lock TRMNL16 AM/PM onto exact integer x (0 AA pixels)
  assert.match(
    liquid,
    /\.mf-t-big--4\s*\{\s*width:\s*158px;\s*\}/,
    "Missing integer .mf-t-big--4 width"
  );
  assert.match(
    liquid,
    /\.mf-t-big--5\s*\{\s*width:\s*202px;\s*\}/,
    "Missing integer .mf-t-big--5 width"
  );
  // 9. Crisp 1-bit TRMNL12 Bold on follow-up times (zero AA on yellow pills)
  assert.match(
    liquid,
    /\.mf-item-t\s*\{[^}]*font-family:\s*"TRMNL12"[^}]*-webkit-font-smoothing:\s*none;/s,
    ".mf-item-t must use 1-bit TRMNL12 Bold"
  );
  // 10. Crisp 14x14 crispEdges pixel-snapped follow-up markers (6 total, zero half-pixel AA bleed!)
  const marker14Matches =
    liquid.match(/width="14" height="14" viewBox="0 0 14 14" shape-rendering="crispEdges"/g) || [];
  assert.equal(
    marker14Matches.length,
    6,
    "Follow-up rows must use 14x14 crispEdges pixel-snapped markers (3 tiers x 2 columns)"
  );
  // 11. Crisp 11x10 crispEdges arrival-stop icon in follow-up rows (2 total)
  const arrIconMatches = liquid.match(/viewBox="0 0 11 10" shape-rendering="crispEdges"/g) || [];
  assert.equal(
    arrIconMatches.length,
    2,
    "11x10 crispEdges arrival-stop icon must appear on NB & SB follow-up rows (2 total)"
  );
  // 12. Crisp 14x18 crispEdges vertical route track segments (2 total: NB & SB)
  const trackMatches = liquid.match(/viewBox="0 0 14 18" shape-rendering="crispEdges"/g) || [];
  assert.equal(
    trackMatches.length,
    2,
    "14x18 crispEdges vertical route track SVG must appear on NB & SB columns (2 total)"
  );

  // Every weather icon emitted by transform.js is explicitly handled (or rendered by the sun else branch)
  for (const icon of ["rain", "partly_cloudy", "cloudy", "fog", "moon"]) {
    assert.ok(
      liquid.includes(`wx.icon == "${icon}"`),
      `full.liquid missing explicit SVG branch for wx.icon == "${icon}"`
    );
  }
  assert.match(liquid, /\{%\s*else\s*%\}/, "full.liquid missing default sun SVG branch");
});

test("caltrain-minimal-focus transform.js manages trmnl_state GTFS cold sync, warm cache, 304 ETag, corrupt rollback, and pre-polled weather", async () => {
  const makeZip = (fileMap) => {
    const localParts = [];
    const cdParts = [];
    let offset = 0;
    for (const [name, content] of Object.entries(fileMap)) {
      const nameBuf = Buffer.from(name, "utf8");
      const rawBuf = Buffer.from(content, "utf8");
      const compBuf = deflateRawSync(rawBuf);
      const lh = Buffer.alloc(30);
      lh.writeUInt32LE(0x04034b50, 0);
      lh.writeUInt16LE(20, 4);
      lh.writeUInt16LE(8, 8);
      lh.writeUInt32LE(compBuf.length, 18);
      lh.writeUInt32LE(rawBuf.length, 22);
      lh.writeUInt16LE(nameBuf.length, 26);
      localParts.push(lh, nameBuf, compBuf);
      const ch = Buffer.alloc(46);
      ch.writeUInt32LE(0x02014b50, 0);
      ch.writeUInt16LE(20, 4);
      ch.writeUInt16LE(20, 6);
      ch.writeUInt16LE(8, 10);
      ch.writeUInt32LE(compBuf.length, 20);
      ch.writeUInt32LE(rawBuf.length, 24);
      ch.writeUInt16LE(nameBuf.length, 28);
      ch.writeUInt32LE(offset, 42);
      cdParts.push(ch, nameBuf);
      offset += 30 + nameBuf.length + compBuf.length;
    }
    const cdBuf = Buffer.concat(cdParts);
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(Object.keys(fileMap).length, 8);
    eocd.writeUInt16LE(Object.keys(fileMap).length, 10);
    eocd.writeUInt32LE(cdBuf.length, 12);
    eocd.writeUInt32LE(offset, 16);
    return new Uint8Array(Buffer.concat([...localParts, cdBuf, eocd]));
  };

  // Build a future 2028 GTFS zip with a brand-new Express train "599" at 7:35 AM NB
  const fmt = (m) =>
    `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}:00`;
  const trips = ["route_id,service_id,trip_id,trip_short_name,trip_headsign"];
  const stopTimes = ["trip_id,arrival_time,departure_time,stop_id,stop_sequence"];
  const pushTrip = (rid, sid, tid, tn, hs, stop, dep, dur, endStop) => {
    trips.push(`${rid},${sid},${tid},${tn},${hs}`);
    stopTimes.push(`${tid},${fmt(dep)},${fmt(dep)},${stop},1`);
    stopTimes.push(`${tid},${fmt(dep + dur)},${fmt(dep + dur)},${endStop},3`);
  };
  for (let i = 0; i < 34; i++) {
    const dep = i === 5 ? 455 : 300 + i * 30;
    const tn = i === 5 ? "599" : String(101 + i * 2);
    pushTrip(
      i === 5 ? "re" : "rl",
      "wk28",
      `wn${i}`,
      tn,
      "San Francisco",
      "70221",
      dep,
      50,
      "70011"
    );
    pushTrip(
      "rl",
      "wk28",
      `ws${i}`,
      String(102 + i * 2),
      "San Jose Diridon",
      "70222",
      360 + i * 30,
      14,
      "70262"
    );
  }
  for (let i = 0; i < 22; i++) {
    pushTrip(
      "rw",
      "we28",
      `en${i}`,
      String(601 + i * 2),
      "San Francisco",
      "70221",
      430 + i * 30,
      65,
      "70011"
    );
    pushTrip(
      "rw",
      "we28",
      `es${i}`,
      String(602 + i * 2),
      "San Jose Diridon",
      "70222",
      540 + i * 30,
      15,
      "70262"
    );
  }
  const gtfsZip2028 = makeZip({
    "feed_info.txt": "feed_start_date,feed_end_date\n20280101,20290131\n",
    "routes.txt": "route_id,route_short_name\nrl,Local Weekday\nrw,Local Weekend\nre,Express\n",
    "calendar.txt": [
      "service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date",
      "wk28,1,1,1,1,1,0,0,20280101,20290131",
      "we28,0,0,0,0,0,1,1,20280101,20290131",
    ].join("\n"),
    "calendar_dates.txt": "service_id,date,exception_type\nwe28,20281225,1\n",
    "trips.txt": trips.join("\n"),
    "stop_times.txt": stopTimes.join("\n"),
  });

  // 1. Cold start: empty state -> fetches GTFS zip, caches packed trmnl_state (<7500B), serves new train 599
  let gtfsCalls = 0;
  let lastGtfsHeaders = null;
  const ctxCold = loadTransformSandbox(
    "caltrain-minimal-focus/src/transform.js",
    async (url, opts) => {
      if (url.includes("caltrain-ca-us.zip")) {
        gtfsCalls += 1;
        lastGtfsHeaders = opts?.headers || {};
        return new Response(gtfsZip2028, {
          status: 200,
          headers: { etag: '"v2028"', "last-modified": "Tue, 01 Feb 2028 12:00:00 GMT" },
        });
      }
      return new Response("offline", { status: 503 });
    },
    { fixedIso: "2028-02-03T15:25:00Z" } // 7:25 AM PST Thu
  );
  const run1 = JSON.parse(JSON.stringify(await ctxCold.run({ trmnl: { state: {} } })));
  assert.equal(gtfsCalls, 1);
  assert.equal(run1.gtfs_cache, "synced");
  assert.ok(run1.trmnl_state, "Expected trmnl_state to be returned");
  assert.equal(run1.trmnl_state.v, 2);
  assert.equal(run1.trmnl_state.etag, '"v2028"');
  assert.ok(Buffer.byteLength(JSON.stringify(run1.trmnl_state), "utf8") < 1200);
  assert.equal(run1.nb[0].train, "599", "Cold sync must immediately serve newly parsed train 599");
  assert.equal(run1.nb[0].dep, "7:35");

  // 2. Warm hit (+10 min) + pre-polled Open-Meteo input: zero GTFS fetch and zero Open-Meteo fetch
  const fetchUrls = [];
  const ctxWarm = loadTransformSandbox(
    "caltrain-minimal-focus/src/transform.js",
    async (url) => {
      fetchUrls.push(String(url));
      return new Response("unexpected", { status: 500 });
    },
    { fixedIso: "2028-02-03T15:35:00Z" }
  );
  const prePolledWx = {
    current: { temperature_2m: 58.2, weather_code: 0, is_day: 1 },
    hourly: { temperature_2m: Array(24).fill(60) },
    daily: {
      temperature_2m_max: [66],
      temperature_2m_min: [46],
      precipitation_probability_max: [5],
      sunset: ["2028-02-03T17:35"],
      sunrise: ["2028-02-03T07:10", "2028-02-04T07:09"],
    },
    trmnl: { state: run1.trmnl_state },
  };
  const run2 = JSON.parse(JSON.stringify(await ctxWarm.run(prePolledWx)));
  assert.deepEqual(
    fetchUrls,
    [],
    "Warm cache + pre-polled Open-Meteo must make zero network calls"
  );
  assert.equal(run2.gtfs_cache, "warm");
  assert.deepEqual(run2.trmnl_state, run1.trmnl_state);
  assert.equal(run2.wx.ok, true);
  assert.equal(run2.wx.now, "58°");
  assert.equal(run2.nb[0].train, "599");

  // 3. Weekly refresh (+8 days): sends If-None-Match, handles 304 Not Modified cleanly
  gtfsCalls = 0;
  lastGtfsHeaders = null;
  const ctx304 = loadTransformSandbox(
    "caltrain-minimal-focus/src/transform.js",
    async (url, opts) => {
      if (url.includes("caltrain-ca-us.zip")) {
        gtfsCalls += 1;
        lastGtfsHeaders = opts?.headers || {};
        return new Response(null, { status: 304 });
      }
      return new Response("offline", { status: 503 });
    },
    { fixedIso: "2028-02-11T15:25:00Z" }
  );
  const run3 = JSON.parse(JSON.stringify(await ctx304.run({ trmnl: { state: run2.trmnl_state } })));
  assert.equal(gtfsCalls, 1);
  assert.equal(run3.gtfs_cache, "304");
  assert.equal(lastGtfsHeaders["If-None-Match"], '"v2028"');
  assert.ok(run3.trmnl_state.ok_at > run2.trmnl_state.ok_at);
  assert.equal(run3.nb[0].train, "599", "304 must preserve cached 2028 schedule");

  // 4. Corrupt GTFS zip (+10 days): preserves prior known-good v2 state and sets retry backoff
  const ctxCorrupt = loadTransformSandbox(
    "caltrain-minimal-focus/src/transform.js",
    async (url) => {
      if (url.includes("caltrain-ca-us.zip")) {
        return new Response(new Uint8Array([0, 1, 2, 3, 4]), { status: 200 });
      }
      return new Response("offline", { status: 503 });
    },
    { fixedIso: "2028-02-21T15:25:00Z" }
  );
  const run4 = JSON.parse(
    JSON.stringify(await ctxCorrupt.run({ trmnl: { state: run3.trmnl_state } }))
  );
  assert.equal(run4.gtfs_cache, "warm");
  assert.equal(
    run4.trmnl_state.z,
    run3.trmnl_state.z,
    "Corrupt zip must never overwrite cached v2 state"
  );
  assert.equal(run4.trmnl_state.ok_at, run3.trmnl_state.ok_at);
  assert.ok(
    run4.trmnl_state.try_at > run3.trmnl_state.try_at,
    "Failed sync records try_at for 6h backoff"
  );
  assert.equal(run4.nb[0].train, "599");

  // 5. Trillium 503 + api_key -> falls back to 511 datafeeds without sending Trillium ETag
  let sf511Headers = null;
  let sf511Hit = false;
  const ctx511Backup = loadTransformSandbox(
    "caltrain-minimal-focus/src/transform.js",
    async (url, opts) => {
      const u = String(url);
      if (u.includes("caltrain-ca-us.zip")) {
        return new Response("trillium down", { status: 503 });
      }
      if (u.includes("api.511.org/transit/datafeeds")) {
        sf511Hit = true;
        sf511Headers = opts?.headers || {};
        return new Response(gtfsZip2028, { status: 200, headers: { etag: '"511-v2028"' } });
      }
      return new Response("offline", { status: 503 });
    },
    { fixedIso: "2028-02-21T22:25:00Z" }
  );
  const run5 = JSON.parse(
    JSON.stringify(
      await ctx511Backup.run({
        trmnl: {
          state: run3.trmnl_state,
          plugin_settings: { custom_fields_values: { api_key: "test-key" } },
        },
      })
    )
  );
  assert.equal(sf511Hit, true, "Must fall back to 511 datafeeds when Trillium fails");
  assert.equal(sf511Headers["If-None-Match"], undefined, "Must not send Trillium ETag to 511");
  assert.equal(run5.gtfs_cache, "synced");
  assert.equal(run5.trmnl_state.src, "511");
  assert.equal(run5.trmnl_state.etag, '"511-v2028"');

  // 6. Content-Length > 10MB rejected safely before reading body
  const ctxHuge = loadTransformSandbox(
    "caltrain-minimal-focus/src/transform.js",
    async (url) => {
      if (String(url).includes("caltrain-ca-us.zip")) {
        return new Response("tiny-body", {
          status: 200,
          headers: { "content-length": String(12 * 1024 * 1024) },
        });
      }
      return new Response("offline", { status: 503 });
    },
    { fixedIso: "2028-03-05T15:25:00Z" }
  );
  const run6 = JSON.parse(
    JSON.stringify(await ctxHuge.run({ trmnl: { state: run5.trmnl_state } }))
  );
  assert.equal(run6.gtfs_cache, "warm");
  assert.equal(run6.trmnl_state.z, run5.trmnl_state.z, "Oversized zip must preserve prior cache");

  // 7. Legacy v1 state upgrades cleanly in-place to v2 on 304 Not Modified
  const packV1Row = (r) =>
    `${r[0]}:${r[1]}:${r[2]}:${r[3]}:${{ SF: "S", SJ: "J", Nonstop: "N", Tamien: "T", Gilroy: "G" }[r[4]]}`;
  const legacyV1State = {
    v: 1,
    st: "sunnyvale",
    ok_at: 1_700_000_000,
    try_at: 1_700_000_000,
    etag: '"legacy-v1"',
    lm: "",
    fs: SCHEDULE.feed_start,
    fe: SCHEDULE.feed_end,
    h: SCHEDULE.holidays,
    wn: SCHEDULE.weekday.nb.map(packV1Row).join(","),
    ws: SCHEDULE.weekday.sb.map(packV1Row).join(","),
    en: SCHEDULE.weekend.nb.map(packV1Row).join(","),
    es: SCHEDULE.weekend.sb.map(packV1Row).join(","),
  };
  const ctxV1Upgrade = loadTransformSandbox(
    "caltrain-minimal-focus/src/transform.js",
    async (url) => {
      if (String(url).includes("caltrain-ca-us.zip")) return new Response(null, { status: 304 });
      return new Response("offline", { status: 503 });
    },
    { fixedIso: "2026-12-24T15:25:00Z" }
  );
  const run7 = JSON.parse(
    JSON.stringify(await ctxV1Upgrade.run({ trmnl: { state: legacyV1State } }))
  );
  assert.equal(run7.gtfs_cache, "304");
  assert.equal(run7.trmnl_state.v, 2, "304 on legacy v1 cache must upgrade state in-place to v2");
  assert.ok(typeof run7.trmnl_state.z === "string" && run7.trmnl_state.z.length > 0);
});

test("caltrain-minimal-focus transform.js applies station, light theme, 24h clock, Celsius, custom weather_location, and terminal station", async () => {
  const fixedIso = "2026-12-24T15:25:00Z"; // 7:25 AM PST Thu
  const requestedUrls = [];
  const mockFetch = async (url) => {
    const u = String(url);
    requestedUrls.push(u);
    if (u.includes("open-meteo.com")) {
      return new Response(
        JSON.stringify({
          current: { time: "2026-12-24T07:25", temperature_2m: 12.4, weather_code: 0, is_day: 1 },
          hourly: { temperature_2m: Array(24).fill(14) },
          daily: {
            temperature_2m_max: [16.2],
            temperature_2m_min: [7.8],
            precipitation_probability_max: [10],
            sunset: ["2026-12-24T16:55"],
            sunrise: ["2026-12-24T07:20", "2026-12-25T07:20"],
          },
        }),
        { status: 200 }
      );
    }
    if (u.includes("stopCode=70171")) {
      return new Response(
        JSON.stringify({
          ServiceDelivery: {
            StopMonitoringDelivery: {
              MonitoredStopVisit: [
                {
                  MonitoredVehicleJourney: {
                    LineRef: "Express",
                    FramedVehicleJourneyRef: { DatedVehicleJourneyRef: "507" },
                    DestinationName: "San Francisco",
                    MonitoredCall: {
                      AimedDepartureTime: "2026-12-24T15:38:00Z",
                      ExpectedDepartureTime: "2026-12-24T15:38:00Z",
                    },
                  },
                },
              ],
            },
          },
        }),
        { status: 200 }
      );
    }
    if (u.includes("stopCode=70172")) {
      return new Response(
        JSON.stringify({ ServiceDelivery: { StopMonitoringDelivery: { MonitoredStopVisit: [] } } }),
        { status: 200 }
      );
    }
    if (u.includes("servicealerts")) {
      return new Response(
        JSON.stringify({
          Entities: [
            {
              Id: "svl_only",
              Alert: {
                InformedEntities: [{ AgencyId: "CT", StopId: "70221" }],
                Effect: 1,
                HeaderText: {
                  Translations: [{ Text: "Sunnyvale platform closed", language: "en" }],
                },
              },
            },
            {
              Id: "pa_alert",
              Alert: {
                InformedEntities: [{ AgencyId: "CT", StopId: "70171" }],
                Effect: 3,
                HeaderText: {
                  Translations: [{ Text: "Delays up to 15 min near Palo Alto.", Language: "en" }],
                },
              },
            },
          ],
        }),
        { status: 200 }
      );
    }
    return new Response("offline", { status: 503 });
  };

  const ctx = loadTransformSandbox("caltrain-minimal-focus/src/transform.js", mockFetch, {
    fixedIso,
  });
  const out = JSON.parse(
    JSON.stringify(
      await ctx.run({
        trmnl: {
          plugin_settings: {
            custom_fields_values: {
              station: "palo_alto",
              theme: "light",
              time_format: "24h",
              temp_unit: "celsius",
              weather_location: "37.7749, -122.4194",
              api_key: "test-key",
            },
          },
        },
      })
    )
  );

  assert.equal(out.station, "Palo Alto");
  assert.equal(out.zone, "Zone 3");
  assert.equal(out.theme, "light");
  assert.equal(out.source, "live");
  assert.equal(out.status_label, "Live · 07:25");
  assert.equal(out.nb_dir_label, "↑ San Francisco");
  assert.equal(out.sb_dir_label, "↓ San Jose");
  assert.equal(out.nb[0].dep, "07:38");
  assert.equal(out.nb[0].mer, "");
  assert.equal(out.nb[0].dep_short, "07:38");
  // Non-Sunnyvale without cached GTFS meta must NOT invent Sunnyvale's 50m duration or arrival time
  assert.equal(out.nb[0].hero_sub, "Express 507");
  assert.equal(out.nb[0].arr_line, "");
  assert.equal(out.nb[0].follow_arr, "");
  assert.equal(out.nb[0].miss_line, "");
  assert.equal(out.wx.now, "12°");
  assert.equal(out.wx.sun_line, "Sunset 16:55");
  assert.equal(out.alert.active, true);
  assert.match(out.alert.text, /Palo Alto/);

  const wxUrl = requestedUrls.find((u) => u.includes("open-meteo.com"));
  assert.match(wxUrl, /latitude=37\.7749&longitude=-122\.4194/);
  assert.match(wxUrl, /temperature_unit=celsius/);
  assert.match(wxUrl, /timezone=auto/);
  assert.ok(requestedUrls.some((u) => u.includes("stopCode=70171")));
  assert.ok(requestedUrls.some((u) => u.includes("stopCode=70172")));

  // Terminal station San Francisco skips NB 511 fetch, marks NB as Terminus, never leaks Sunnyvale static fallback
  const sfUrls = [];
  const ctxSf = loadTransformSandbox(
    "caltrain-minimal-focus/src/transform.js",
    async (url) => {
      sfUrls.push(String(url));
      return new Response("offline", { status: 503 });
    },
    { fixedIso }
  );
  const sfOut = JSON.parse(
    JSON.stringify(
      await ctxSf.run({
        trmnl: {
          plugin_settings: {
            custom_fields_values: { station: "san_francisco", api_key: "test-key" },
          },
        },
      })
    )
  );
  assert.equal(sfOut.station, "San Francisco");
  assert.equal(sfOut.zone, "Zone 1");
  assert.equal(sfOut.nb_empty_label, "Terminus");
  assert.ok(!sfUrls.some((u) => u.includes("stopCode=70011")), "SF terminal skips NB fetch");
  assert.ok(
    sfUrls.some((u) => u.includes("stopCode=70012")),
    "SF terminal fetches SB"
  );
  assert.equal(sfOut.sb.length, 0, "Non-Sunnyvale cold offline must not leak Sunnyvale trains");

  // Terminal station Gilroy skips SB 511 fetch and marks SB as Terminus
  const gilroyUrls = [];
  const ctxGilroy = loadTransformSandbox(
    "caltrain-minimal-focus/src/transform.js",
    async (url) => {
      gilroyUrls.push(String(url));
      return new Response("offline", { status: 503 });
    },
    { fixedIso }
  );
  const gilroyOut = JSON.parse(
    JSON.stringify(
      await ctxGilroy.run({
        trmnl: {
          plugin_settings: {
            custom_fields_values: { station: "gilroy", api_key: "test-key" },
          },
        },
      })
    )
  );
  assert.equal(gilroyOut.station, "Gilroy");
  assert.equal(gilroyOut.zone, "Zone 6");
  assert.equal(gilroyOut.sb_empty_label, "Terminus");
  assert.ok(
    !gilroyUrls.some((u) => u.includes("stopCode=70322")),
    "Gilroy terminal skips SB fetch"
  );
  assert.ok(
    gilroyUrls.some((u) => u.includes("stopCode=70321")),
    "Gilroy terminal fetches NB"
  );

  // South-of-SJ station (San Jose Diridon) labels SB as ↓ Gilroy
  const sjOut = JSON.parse(
    JSON.stringify(
      await ctxSf.run({
        trmnl: { plugin_settings: { custom_fields_values: { station: "sj_diridon" } } },
      })
    )
  );
  assert.equal(sjOut.sb_dir_label, "↓ Gilroy");

  // Custom Route Stops (nb_stop_1..3 / sb_stop_1..3) hide stops when set to "none" and trigger re-sync when changed
  const noneOut = JSON.parse(
    JSON.stringify(
      await ctxSf.run({
        trmnl: {
          plugin_settings: {
            custom_fields_values: {
              nb_stop_1: "none",
              nb_stop_2: "none",
              nb_stop_3: "none",
              sb_stop_1: "none",
              sb_stop_2: "none",
              sb_stop_3: "none",
            },
          },
        },
      })
    )
  );
  assert.equal(noneOut.nb[0].track_stops.length, 1, "nb_stop=none leaves only terminus on track");
  assert.equal(noneOut.nb[0].track_stops[0].kind, "end");
  assert.equal(noneOut.nb[0].track_stops[0].name, "San Francisco");
});

test("caltrain-minimal-focus settings.yml station options match CALTRAIN_STATIONS and full.liquid enforces BWRY + empty-state + truncation guards", () => {
  const yml = fs.readFileSync(path.join(ROOT, "caltrain-minimal-focus/src/settings.yml"), "utf8");
  for (const id of Object.keys(CALTRAIN_STATIONS)) {
    assert.match(
      yml,
      new RegExp(`:\\s+${id}\\b`),
      `settings.yml missing station option for "${id}"`
    );
  }
  for (const field of [
    "station",
    "theme",
    "time_format",
    "nb_stop_1",
    "nb_stop_2",
    "nb_stop_3",
    "sb_stop_1",
    "sb_stop_2",
    "sb_stop_3",
    "weather_location",
    "temp_unit",
    "api_key",
  ]) {
    assert.match(
      yml,
      new RegExp(`keyname:\\s+${field}\\b`),
      `settings.yml missing custom_field "${field}"`
    );
  }

  const liquid = fs.readFileSync(path.join(ROOT, "caltrain-minimal-focus/src/full.liquid"), "utf8");
  assert.match(
    liquid,
    /\.mf-root--light\s+\.mf-yel\s*\{[^}]*background:\s*#FFFF00[^}]*color:\s*#000000/i,
    "Light mode .mf-yel must render black text on yellow background (never yellow text on white)"
  );
  assert.match(liquid, /\{\{\s*nb_dir_label\b/, "NB column must render dynamic nb_dir_label");
  assert.match(liquid, /\{\{\s*sb_dir_label\b/, "SB column must render dynamic sb_dir_label");
  assert.match(liquid, /\{%\s*if\s+nb0\s*%\}/, "NB badge/subtitle must guard nil nb0");
  assert.match(liquid, /\{%\s*if\s+sb0\s*%\}/, "SB badge/subtitle must guard nil sb0");
  assert.match(liquid, /\{%\s*if\s+nb\.size\s*>\s*1\s*%\}/, "Empty NB .mf-follow must be hidden");
  assert.match(liquid, /\{%\s*if\s+sb\.size\s*>\s*1\s*%\}/, "Empty SB .mf-follow must be hidden");
  assert.match(
    liquid,
    /\.mf-alert-bar\s*\{[^}]*display:\s*block;[^}]*text-overflow:\s*ellipsis;/s,
    ".mf-alert-bar must use display: block so text-overflow: ellipsis works"
  );
  assert.match(
    liquid,
    /\.mf-wx-sub\s*\{[^}]*text-overflow:\s*ellipsis;/s,
    ".mf-wx-sub must truncate long weather descriptions cleanly"
  );
  assert.match(
    liquid,
    /\.mf-stop-name\s*\{[^}]*text-overflow:\s*ellipsis;/s,
    ".mf-stop-name must truncate long station names cleanly"
  );
});

test("All Liquid full.liquid templates have balanced tags, strict 4-ink BWRY hex palette, and no bare red text", () => {
  for (const dir of PLUGIN_DIRS) {
    const filePath = path.join(ROOT, dir, "src/full.liquid");
    const content = fs.readFileSync(filePath, "utf8");

    // 1. Balanced {% if %} / {% endif %} and {% for %} / {% endfor %}
    const ifs = (content.match(/\{%-?\s*if\b/g) || []).length;
    const endifs = (content.match(/\{%-?\s*endif\b/g) || []).length;
    assert.equal(
      ifs,
      endifs,
      `${dir}/src/full.liquid has unbalanced if/endif (${ifs} vs ${endifs})`
    );

    const fors = (content.match(/\{%-?\s*for\b/g) || []).length;
    const endfors = (content.match(/\{%-?\s*endfor\b/g) || []).length;
    assert.equal(
      fors,
      endfors,
      `${dir}/src/full.liquid has unbalanced for/endfor (${fors} vs ${endfors})`
    );

    // 2. Strict 4-ink BWRY hex palette enforcement
    const hexes = content.match(/#[0-9a-fA-F]{6}\b/g) || [];
    for (const h of hexes) {
      assert.ok(
        ALLOWED_BWRY_HEX.has(h.toUpperCase()),
        `${dir}/src/full.liquid uses non-BWRY color ${h}`
      );
    }

    // 3. Hardware legibility guard: never use bare #FF0000 text on dark BWRY e-ink
    assert.ok(
      !/\bcolor:\s*#FF0000\b/i.test(content),
      `${dir}/src/full.liquid must not use bare red CSS text color (#FF0000)`
    );
    assert.ok(
      !/<text\b[^>]*\bfill=["']#FF0000["']/i.test(content),
      `${dir}/src/full.liquid must not use bare red SVG <text> fill (#FF0000)`
    );

    // 4. No accidental secret leakage in markup
    assert.ok(!/api_key/i.test(content), `${dir}/src/full.liquid must not reference api_key`);
  }
});

test("All plugin settings.yml files define required TRMNL fields and no_screen_padding", () => {
  for (const dir of PLUGIN_DIRS) {
    const yml = fs.readFileSync(path.join(ROOT, dir, "src/settings.yml"), "utf8");
    assert.match(yml, /^strategy:\s+\w+/m, `${dir}/src/settings.yml missing strategy`);
    assert.match(
      yml,
      /^no_screen_padding:\s+['"]?yes['"]?/m,
      `${dir}/src/settings.yml must set no_screen_padding: yes`
    );
    assert.match(yml, /^name:\s+.+/m, `${dir}/src/settings.yml missing name`);
    assert.match(
      yml,
      /^refresh_interval:\s+\d+/m,
      `${dir}/src/settings.yml missing refresh_interval`
    );
  }
});

test("Every preview image referenced in README.md exists and is an 800x480 PNG", () => {
  const readme = fs.readFileSync(path.join(ROOT, "README.md"), "utf8");
  const refs = [...new Set([...readme.matchAll(/\((previews\/[^)]+\.png)\)/g)].map((m) => m[1]))];
  assert.ok(
    refs.length >= 8,
    `Expected at least 8 preview PNG links in README.md, got ${refs.length}`
  );
  for (const rel of refs) {
    const abs = path.join(ROOT, rel);
    assert.ok(fs.existsSync(abs), `README.md links missing preview file: ${rel}`);
    const buf = fs.readFileSync(abs);
    assert.equal(buf.subarray(0, 8).toString("hex"), "89504e470d0a1a0a", `${rel} is not a PNG`);
    const width = buf.readUInt32BE(16);
    const height = buf.readUInt32BE(20);
    assert.equal(width, 800, `${rel} width must be 800px, got ${width}`);
    assert.equal(height, 480, `${rel} height must be 480px, got ${height}`);
  }
});
