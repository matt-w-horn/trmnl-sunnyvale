import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { deflateRawSync } from "node:zlib";
import { GtfsFeedConfig } from "../src/config/constants.js";
import { SCHEDULE } from "../src/config/schedule.js";
import { CALTRAIN_STATIONS } from "../src/config/stations.js";
import { run as runSource } from "../src/trmnl/runner.js";

const GTFS_STATE_MAX_BYTES = GtfsFeedConfig.STATE_MAX_BYTES;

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

test("Embedded GTFS SCHEDULE in caltrain-minimal-focus/src/transform.js matches src/config/schedule.js exactly", () => {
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
      `${rel} SCHEDULE drifted from src/config/schedule.js`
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
    byteLen < 60_500,
    `transform.js bundle (${byteLen}B) exceeds 60.5KB safety cap (TRMNL limit 64KB)`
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

test("Source src/trmnl/runner.js and bundled Serverless transform.js produce identical outputs on identical inputs", async () => {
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

  const origFetch = globalThis.fetch;
  globalThis.fetch = mockFetch;
  let sourceOut;
  try {
    sourceOut = await runSource({
      trmnl: {
        system: { timestamp_utc: Math.floor(Date.parse(fixedIso) / 1000) },
        plugin_settings: { custom_fields_values: { api_key: "parity-key" } },
      },
    });
  } finally {
    globalThis.fetch = origFetch;
  }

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

  assert.equal(serverlessOut.station, sourceOut.station);
  assert.equal(serverlessOut.zone, sourceOut.zone);
  assert.equal(serverlessOut.source, sourceOut.source);
  assert.equal(serverlessOut.status_label, sourceOut.status_label);
  assert.deepEqual(serverlessOut.alert, sourceOut.alert);
  assert.deepEqual(serverlessOut.wx, sourceOut.wx);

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
  assert.deepEqual(pick(serverlessOut.nb), pick(sourceOut.nb));
  assert.deepEqual(pick(serverlessOut.sb), pick(sourceOut.sb));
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

test("caltrain-minimal-focus shared.liquid + full.liquid reference only real transform.js fields and enforce zero-aliasing & visual invariants", async () => {
  const shared = fs.readFileSync(
    path.join(ROOT, "caltrain-minimal-focus/src/shared.liquid"),
    "utf8"
  );
  const full = fs.readFileSync(path.join(ROOT, "caltrain-minimal-focus/src/full.liquid"), "utf8");
  const liquid = `${shared}\n${full}`;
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
  assert.ok(!liquid.includes("Inter Display"), "Markup must not declare missing Inter Display");
  assert.ok(liquid.includes('"Inter Variable"'), 'Markup must reference "Inter Variable"');
  assert.ok(liquid.includes('"TRMNL21"'), 'Markup must reference "TRMNL21"');
  assert.ok(liquid.includes('"TRMNL16"'), 'Markup must reference "TRMNL16"');
  assert.ok(liquid.includes('"TRMNL12"'), 'Markup must reference "TRMNL12"');

  // Final approved OG BWRY layout, aliasing, and 4-ink anti-regression guards:
  assert.match(liquid, /\.mf-top\s*\{[^}]*height:\s*48px;/s, ".mf-top must be even 48px height");
  assert.match(
    liquid,
    /\.mf-main\s*\{[^}]*grid-template-columns:\s*176px 30px 258px 30px 258px;/s,
    ".mf-main must use symmetric 176/30/258/30/258 grid on OG landscape"
  );
  assert.match(
    liquid,
    /\.mf-vdiv::after\s*\{[^}]*left:\s*14px;[^}]*width:\s*2px;[^}]*background:\s*#FFFFFF;/s,
    ".mf-vdiv::after must be centered solid 2px #FFFFFF"
  );
  assert.match(
    liquid,
    /\.mf-zone-pill\s*\{[^}]*background-image:\s*url\("data:image\/png;base64,[^"]+"\);[^}]*image-rendering:\s*pixelated;/s,
    ".mf-zone-pill must use pixelated 2x2 Platinum stipple background"
  );
  assert.ok(liquid.includes('id="ctmf-olive-dark"'), "shared.liquid must define ctmf-olive-dark");
  assert.ok(liquid.includes('id="ctmf-olive-light"'), "shared.liquid must define ctmf-olive-light");
  assert.match(
    liquid,
    /\.mf-wx-mid-wrap\s*\{[^}]*justify-content:\s*center;[^}]*border-top:\s*2px solid #FFFFFF;[^}]*border-bottom:\s*2px solid #FFFFFF;/s,
    ".mf-wx-mid-wrap must vertically center the sparkline between two 2px rules"
  );
  assert.match(
    liquid,
    /\.mf-wx-big--3\s*\{[^}]*font-size:\s*56px;/s,
    ".mf-wx-big--3 must scale down 3-digit temperatures cleanly"
  );
  assert.match(
    shared,
    /\.mf-badge-num-stroke\s*\{[^}]*paint-order:\s*stroke fill;/s,
    "Limited 4 and Local 1 badge numerals must use paint-order: stroke fill"
  );
  const borderedBadgeMatches =
    shared.match(/class="mf-badge-num-stroke[^"]*"[^>]*stroke="#000000" stroke-width="4\.5"/g) ||
    [];
  assert.equal(
    borderedBadgeMatches.length,
    2,
    "DRY ctmf_badge partial must style Limited 4 and Local 1 with white-on-black-border numerals"
  );
  assert.match(
    liquid,
    /\.mf-dir-row\s*\{[^}]*height:\s*36px;/s,
    ".mf-dir-row must have fixed 36px height"
  );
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
  assert.match(
    liquid,
    /\.mf-item-t\s*\{[^}]*font-family:\s*"TRMNL12"[^}]*-webkit-font-smoothing:\s*none;/s,
    ".mf-item-t must use 1-bit TRMNL12 Bold"
  );
  const marker14Matches =
    shared.match(/width="14" height="14" viewBox="0 0 14 14" shape-rendering="crispEdges"/g) || [];
  assert.equal(
    marker14Matches.length,
    3,
    "DRY ctmf_mini_badge partial must define all 3 crispEdges 14x14 markers"
  );
  assert.ok(
    shared.includes('viewBox="0 0 11 10" shape-rendering="crispEdges"'),
    "DRY ctmf_train_col partial must use 11x10 crispEdges arrival-stop icon"
  );
  assert.ok(
    shared.includes('viewBox="0 0 14 18" shape-rendering="crispEdges"'),
    "DRY ctmf_train_col partial must use 14x18 crispEdges vertical route track SVG"
  );
  assert.ok(
    full.includes('render "ctmf_train_col", dir: "nb"') &&
      full.includes('render "ctmf_train_col", dir: "sb"'),
    "full.liquid must render NB and SB via DRY ctmf_train_col partial"
  );

  // Every weather icon emitted by transform.js is explicitly handled in ctmf_wx_icon
  for (const icon of ["rain", "partly_cloudy", "cloudy", "fog", "moon"]) {
    assert.ok(
      shared.includes(`icon == "${icon}"`),
      `shared.liquid missing explicit SVG branch for icon == "${icon}"`
    );
  }
  assert.match(shared, /\{%\s*else\s*%\}/, "shared.liquid missing default sun SVG branch");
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
  assert.equal(run1.gtfs_cache, undefined, "gtfs_cache must be omitted from merge_variables");
  assert.ok(run1.trmnl_state, "Expected trmnl_state to be returned");
  assert.equal(run1.trmnl_state.v, 2);
  assert.equal(run1.trmnl_state.etag, '"v2028"');
  assert.ok(Buffer.byteLength(JSON.stringify(run1.trmnl_state), "utf8") < 1200);
  assert.equal(run1.nb[0].train, "599", "Cold sync must immediately serve newly parsed train 599");
  assert.equal(run1.nb[0].dep, "7:35");

  // 2. Warm hit (+7 min) + pre-polled Open-Meteo input: zero GTFS fetch and zero Open-Meteo fetch
  const fetchUrls = [];
  const ctxWarm = loadTransformSandbox(
    "caltrain-minimal-focus/src/transform.js",
    async (url) => {
      fetchUrls.push(String(url));
      return new Response("unexpected", { status: 500 });
    },
    { fixedIso: "2028-02-03T15:32:00Z" }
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
  assert.equal(run2.gtfs_cache, undefined);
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
  assert.ok(run6.trmnl_state.try_at > run5.trmnl_state.try_at);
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

  const shared = fs.readFileSync(
    path.join(ROOT, "caltrain-minimal-focus/src/shared.liquid"),
    "utf8"
  );
  const full = fs.readFileSync(path.join(ROOT, "caltrain-minimal-focus/src/full.liquid"), "utf8");
  const liquid = `${shared}\n${full}`;
  assert.match(
    liquid,
    /\.mf-root--light\s+\.mf-yel\s*\{[^}]*background:\s*#FFFF00[^}]*color:\s*#000000/i,
    "Light mode .mf-yel must render black text on yellow background (never yellow text on white)"
  );
  assert.match(full, /dir_label:\s*nb_dir_label\b/, "NB column must pass dynamic nb_dir_label");
  assert.match(full, /dir_label:\s*sb_dir_label\b/, "SB column must pass dynamic sb_dir_label");
  assert.match(shared, /\{%\s*if\s+hero\s*%\}/, "Train column partial must guard nil hero");
  assert.match(shared, /\{%\s*if\s+rows\.size\s*>\s*1\s*%\}/, "Empty .mf-follow must be hidden");
  assert.match(
    shared,
    /\.mf-alert-bar\s*\{[^}]*display:\s*block;[^}]*text-overflow:\s*ellipsis;/s,
    ".mf-alert-bar must use display: block so text-overflow: ellipsis works"
  );
  assert.match(
    shared,
    /\.mf-wx-sub\s*\{[^}]*text-overflow:\s*ellipsis;/s,
    ".mf-wx-sub must truncate long weather descriptions cleanly"
  );
  assert.match(
    shared,
    /\.mf-stop-name\s*\{[^}]*text-overflow:\s*ellipsis;/s,
    ".mf-stop-name must truncate long station names cleanly"
  );
});

test("TRMNL Recipe Publishing Checklist: all 5 templates (shared + 4 views), escaping, zero inline styles, responsive/grayscale CSS, and settings.yml", () => {
  const dir = "caltrain-minimal-focus";
  const allViews = [
    "shared.liquid",
    "full.liquid",
    "half_horizontal.liquid",
    "half_vertical.liquid",
    "quadrant.liquid",
  ];
  const SAFE_RAW_EXPRS = new Set([
    "fg",
    "bg",
    "rail_col",
    "t_ic_col",
    "olive_pat",
    "olive_cap",
    "sun_dome",
    "ic_sz",
    "dir",
    "b.x",
    "b.y",
    "b.h",
    "tx",
    "wx.spark.now_x",
    "wx.spark.now_y",
    "size | default: 36",
    "cls | default: 'mf-svg'",
    "wx.now",
  ]);

  for (const name of allViews) {
    const content = fs.readFileSync(path.join(ROOT, dir, "src", name), "utf8");
    assert.ok(content.trim().length > 200, `${name} must be implemented (non-stub)`);
    assert.ok(!content.includes("My Plugin"), `${name} must not contain default My Plugin stub`);
    assert.ok(
      !/\bstyle\s*=\s*["']/i.test(content),
      `${name} must contain zero inline style= attributes`
    );
    assert.ok(!/api_key/i.test(content), `${name} must never reference api_key`);

    // Balanced Liquid block tags
    for (const [open, close] of [
      ["if", "endif"],
      ["for", "endfor"],
      ["unless", "endunless"],
      ["template", "endtemplate"],
      ["capture", "endcapture"],
    ]) {
      const nOpen = (content.match(new RegExp(`\\{%-?\\s*${open}\\b`, "g")) || []).length;
      const nClose = (content.match(new RegExp(`\\{%-?\\s*${close}\\b`, "g")) || []).length;
      assert.equal(
        nOpen,
        nClose,
        `${name} has unbalanced ${open}/${close} (${nOpen} vs ${nClose})`
      );
    }

    // Strict 4-ink BWRY hex palette & no bare red text
    for (const h of content.match(/#[0-9a-fA-F]{6}\b/g) || []) {
      assert.ok(ALLOWED_BWRY_HEX.has(h.toUpperCase()), `${name} uses non-BWRY hex ${h}`);
    }
    assert.ok(!/\bcolor:\s*#FF0000\b/i.test(content), `${name} must not use bare red text`);
    assert.ok(
      !/<text\b[^>]*\bfill=["']#FF0000["']/i.test(content),
      `${name} must not use bare red SVG text fill`
    );

    // XSS protection: every interpolated {{ ... }} text expression must use | escape
    for (const m of content.matchAll(/\{\{\s*([^}]+?)\s*\}\}/g)) {
      const expr = m[1].trim();
      if (SAFE_RAW_EXPRS.has(expr)) continue;
      assert.ok(
        /\|\s*escape\b/.test(expr),
        `${name} has unescaped Liquid output "{{ ${expr} }}" — add | escape`
      );
    }
  }

  // Unique ctmf- SVG pattern IDs, safe source == "live" check, responsive & grayscale CSS
  const shared = fs.readFileSync(path.join(ROOT, dir, "src/shared.liquid"), "utf8");
  for (const m of shared.matchAll(/<pattern\s+id="([^"]+)"/g)) {
    assert.match(m[1], /^ctmf-/, `SVG pattern id "${m[1]}" must use unique ctmf- prefix`);
  }
  assert.match(
    shared,
    /\{%\s*elsif\s+source\s*==\s*"live"\s*%\}/,
    "ctmf_status must require explicit source == 'live' (never fake Live when source is nil)"
  );
  assert.ok(shared.includes(".screen--lg"), "shared.liquid must style TRMNL X (.screen--lg)");
  assert.ok(shared.includes(".screen--portrait"), "shared.liquid must support portrait layout");
  assert.ok(
    shared.includes(
      ':is(.screen--1bit, .screen--2bit, .screen--4bit):not([class*="screen--color-"])'
    ),
    "shared.liquid must adapt 1-bit/2-bit/4-bit grayscale screens without touching color panels"
  );
  assert.ok(!shared.includes("800px !important"), "Must not hardcode 800px !important canvas");
  assert.match(
    shared,
    /for st in hero\.track_stops limit:\s*4/,
    "track_stops loop must be bounded"
  );

  const full = fs.readFileSync(path.join(ROOT, dir, "src/full.liquid"), "utf8");
  assert.match(full, /for p in wx\.parts limit:\s*3/, "wx.parts loop must be bounded");

  // Sibling .title_bar rule on all 3 mashup views
  for (const mash of ["half_horizontal.liquid", "half_vertical.liquid", "quadrant.liquid"]) {
    const content = fs.readFileSync(path.join(ROOT, dir, "src", mash), "utf8");
    const layoutClose = content.lastIndexOf("</div>");
    const titleBarRender = content.indexOf('render "ctmf_title_bar"');
    assert.ok(
      titleBarRender > layoutClose,
      `${mash} must render sibling ctmf_title_bar outside .layout`
    );
  }

  // settings.yml publishing checklist
  const yml = fs.readFileSync(path.join(ROOT, dir, "src/settings.yml"), "utf8");
  assert.match(yml, /^strategy:\s+polling\b/m);
  assert.match(yml, /^no_screen_padding:\s+['"]?yes['"]?/m);
  assert.match(yml, /^polling_url:\s+https:\/\/trmnl\.com\/custom_plugin_example_data\.json\b/m);
  assert.match(yml, /^refresh_interval:\s+5\b/m);
  assert.match(yml, /^refresh_interval_floor:\s+5\b/m);
  assert.match(yml, /field_type:\s+author_bio\b/);
  assert.match(yml, /category:\s+travel,environment\b/);
  assert.match(yml, /github_url:\s+https:\/\/github\.com\//);
  assert.match(yml, /<a href="https:\/\/511\.org\/open-data\/token"/);
  assert.match(yml, /placeholder:\s+xxxxxxxx-/);
  assert.ok(!/optional:\s*false\b/.test(yml), "settings.yml must omit redundant optional: false");

  // static_data must parse as realistic, zero-PII JSON matching the board schema
  const sdMatch = yml.match(/^static_data:\s+'(.+)'$/m);
  assert.ok(sdMatch, "settings.yml must define single-quoted realistic static_data JSON");
  const sd = JSON.parse(sdMatch[1]);
  assert.equal(sd.source, "schedule");
  assert.equal(sd.nb.length, 4);
  assert.equal(sd.sb.length, 4);
  assert.equal(sd.wx.ok, true);
  assert.ok(!/api_key/i.test(sdMatch[1]), "static_data must never contain api_key");
});

test("Production hardening in transform.js: Open-Meteo cache & 429 backoff, 511 401/429 backoff & key-change reset, timestamp_utc, waypoint outage resilience, and secret-free warnings", async () => {
  const fixedIso = "2026-12-24T15:25:00Z"; // 7:25 AM PST Thu
  const mockWxJson = JSON.stringify({
    current: {
      time: "2026-12-24T07:25",
      temperature_2m: 56,
      apparent_temperature: 54,
      weather_code: 0,
      is_day: 1,
    },
    hourly: {
      temperature_2m: Array.from({ length: 24 }, (_, h) => 50 + (h % 10)),
      precipitation_probability: Array.from({ length: 24 }, (_, h) => (h === 17 ? 50 : 0)),
      weather_code: Array(24).fill(0),
    },
    daily: {
      temperature_2m_max: [64],
      temperature_2m_min: [48],
      precipitation_probability_max: [50],
      sunset: ["2026-12-24T16:56"],
      sunrise: ["2026-12-24T07:20", "2026-12-25T07:21"],
    },
  });

  // 1. Open-Meteo caching: first run fetches weather and caches it; run +10m makes ZERO Open-Meteo calls
  let wxHits = 0;
  const warnings = [];
  const loadWithWarn = (mockFetch, iso) => {
    const ctx = loadTransformSandbox("caltrain-minimal-focus/src/transform.js", mockFetch, {
      fixedIso: iso,
    });
    ctx.console = { warn: (...a) => warnings.push(a.join(" ")) };
    return ctx;
  };
  const ctx1 = loadWithWarn(async (url) => {
    if (String(url).includes("open-meteo.com")) {
      wxHits += 1;
      return new Response(mockWxJson, { status: 200 });
    }
    return new Response("offline", { status: 503 });
  }, fixedIso);
  const r1 = JSON.parse(JSON.stringify(await ctx1.run({ trmnl: { state: {} } })));
  assert.equal(wxHits, 1);
  assert.equal(r1.wx.ok, true);
  assert.equal(r1.status_label, "SCHED · 7:25 AM", "Blank api_key shows calm SCHED status");
  assert.ok(r1.trmnl_state?.wx?.r, "Weather cache must be stored in trmnl_state.wx");

  // Run +10 min: weather cache hit (0 Open-Meteo fetches) AND timestamp_utc overrides clock!
  const tsPlus10 = Math.floor(Date.parse("2026-12-24T15:35:00Z") / 1000);
  const ctx2 = loadWithWarn(async (url) => {
    if (String(url).includes("open-meteo.com")) {
      wxHits += 1;
      return new Response("should not fetch", { status: 500 });
    }
    return new Response("offline", { status: 503 });
  }, "2020-01-01T00:00:00Z"); // Stale wall clock ignored in favor of timestamp_utc
  const r2 = JSON.parse(
    JSON.stringify(
      await ctx2.run({
        trmnl: { state: r1.trmnl_state, system: { timestamp_utc: tsPlus10 } },
      })
    )
  );
  assert.equal(wxHits, 1, "Fresh 30m weather cache must skip Open-Meteo fetch");
  assert.equal(r2.wx.ok, true);
  assert.equal(r2.status_label, "SCHED · 7:35 AM", "timestamp_utc must drive server clock");

  // Run +40 min with Open-Meteo 429: sets wx_bo backoff and serves stale cached weather cleanly!
  const ctxWx429 = loadWithWarn(async (url) => {
    if (String(url).includes("open-meteo.com")) return new Response("rate limit", { status: 429 });
    return new Response("offline", { status: 503 });
  }, "2026-12-24T16:05:00Z");
  const rWx429 = JSON.parse(
    JSON.stringify(await ctxWx429.run({ trmnl: { state: r1.trmnl_state } }))
  );
  assert.equal(rWx429.wx.ok, true, "Open-Meteo 429 must serve stale cached weather (<3h)");
  assert.ok(rWx429.trmnl_state?.wx_bo > Math.floor(Date.parse("2026-12-24T16:05:00Z") / 1000));

  // 2. 511 HTTP 401 -> BAD 511 KEY + backoff, skips 511 on next poll, resets when key changes, never leaks secret
  const secretKey = "SUPER-SECRET-511-TOKEN-999";
  let sf511Calls = 0;
  const ctx401 = loadWithWarn(async (url) => {
    if (String(url).includes("api.511.org")) {
      sf511Calls += 1;
      return new Response("Unauthorized", { status: 401 });
    }
    return new Response("offline", { status: 503 });
  }, fixedIso);
  const r401 = JSON.parse(
    JSON.stringify(
      await ctx401.run({
        trmnl: {
          state: r1.trmnl_state,
          plugin_settings: { custom_fields_values: { api_key: secretKey } },
        },
      })
    )
  );
  assert.match(r401.status_label, /^BAD 511 KEY · /);
  assert.equal(r401.trmnl_state?.k511_bo?.r, "auth");
  assert.ok(warnings.length > 0, "Errors must log redacted console.warn diagnostics");
  assert.ok(
    !warnings.some((w) => w.includes(secretKey)),
    "console.warn diagnostics must NEVER leak api_key"
  );

  // Next poll 5 min later with same broken key skips 511 completely
  const callsBefore = sf511Calls;
  const ctxSkip = loadWithWarn(async (url) => {
    if (String(url).includes("api.511.org")) sf511Calls += 1;
    return new Response("offline", { status: 503 });
  }, "2026-12-24T15:30:00Z");
  const rSkip = JSON.parse(
    JSON.stringify(
      await ctxSkip.run({
        trmnl: {
          state: r401.trmnl_state,
          plugin_settings: { custom_fields_values: { api_key: secretKey } },
        },
      })
    )
  );
  assert.equal(sf511Calls, callsBefore, "Active 401 backoff must skip 511 calls");
  assert.match(rSkip.status_label, /^BAD 511 KEY · /);

  // Changing api_key immediately clears 401 backoff and retries 511!
  const ctxNewKey = loadWithWarn(async (url) => {
    if (String(url).includes("api.511.org")) {
      sf511Calls += 1;
      return new Response("Rate limit", { status: 429 });
    }
    return new Response("offline", { status: 503 });
  }, "2026-12-24T15:31:00Z");
  const r429 = JSON.parse(
    JSON.stringify(
      await ctxNewKey.run({
        trmnl: {
          state: r401.trmnl_state,
          plugin_settings: { custom_fields_values: { api_key: "BRAND-NEW-KEY" } },
        },
      })
    )
  );
  assert.ok(sf511Calls > callsBefore, "Changing api_key must bypass old key's backoff immediately");
  assert.match(r429.status_label, /^511 LIMIT · /);
  assert.equal(r429.trmnl_state?.k511_bo?.r, "rate");

  // 3. Normal overnight empty 200 OK from 511 (2:15 AM PST) shows calm SCHED instead of OFFLINE
  const ctxNight = loadWithWarn(async (url) => {
    if (String(url).includes("StopMonitoring")) {
      return new Response(
        JSON.stringify({ ServiceDelivery: { StopMonitoringDelivery: { MonitoredStopVisit: [] } } }),
        { status: 200 }
      );
    }
    return new Response("offline", { status: 503 });
  }, "2026-12-24T10:15:00Z"); // 2:15 AM PST
  const rNight = JSON.parse(
    JSON.stringify(
      await ctxNight.run({
        trmnl: { plugin_settings: { custom_fields_values: { api_key: "good-key" } } },
      })
    )
  );
  assert.equal(rNight.status_label, "SCHED · 2:15 AM");

  // 4. Stale-direction & min_lead_min custom setting in transform.js + settings.yml
  const yml = fs.readFileSync(path.join(ROOT, "caltrain-minimal-focus/src/settings.yml"), "utf8");
  assert.match(yml, /keyname:\s+min_lead_min\b/, "settings.yml must expose min_lead_min setting");
  const ctxLead = loadWithWarn(async (url) => {
    if (String(url).includes("stopCode=70221")) {
      return new Response(
        JSON.stringify({
          ServiceDelivery: {
            StopMonitoringDelivery: {
              MonitoredStopVisit: [
                {
                  MonitoredVehicleJourney: {
                    LineRef: "Local Weekend",
                    FramedVehicleJourneyRef: { DatedVehicleJourneyRef: "659" },
                    DestinationName: "San Francisco",
                    MonitoredCall: {
                      AimedDepartureTime: "2026-12-26T05:41:00Z",
                      ExpectedDepartureTime: "2026-12-26T05:41:06Z",
                    },
                  },
                },
                {
                  MonitoredVehicleJourney: {
                    LineRef: "Local Weekend",
                    FramedVehicleJourneyRef: { DatedVehicleJourneyRef: "661" },
                    DestinationName: "San Francisco",
                    MonitoredCall: {
                      AimedDepartureTime: "2026-12-26T06:11:00Z",
                      ExpectedDepartureTime: "2026-12-26T06:11:06Z",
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
    return new Response("offline", { status: 503 });
  }, "2026-12-26T05:39:30Z"); // 9:39:30 PM PST (1m36s before 659)

  const rDefaultLead = JSON.parse(
    JSON.stringify(
      await ctxLead.run({
        trmnl: { plugin_settings: { custom_fields_values: { api_key: "good-key" } } },
      })
    )
  );
  assert.equal(
    rDefaultLead.nb[0].train,
    "661",
    "Default 2m lead time must roll 9:41 PM train off hero at 9:39:30 PM"
  );

  const rZeroLead = JSON.parse(
    JSON.stringify(
      await ctxLead.run({
        trmnl: {
          plugin_settings: { custom_fields_values: { api_key: "good-key", min_lead_min: "0" } },
        },
      })
    )
  );
  assert.equal(
    rZeroLead.nb[0].train,
    "659",
    "Explicit min_lead_min=0 must keep train 1m36s in the future"
  );

  // 5. Bundled transform.js freezes status_label when previous_merge_variables is unchanged
  const { trmnl_state: prevLeadSt, ...prevLeadMerge } = rDefaultLead;
  const ctxLeadNext = loadWithWarn(async (url) => {
    if (String(url).includes("stopCode=70221")) {
      return new Response(
        JSON.stringify({
          ServiceDelivery: {
            StopMonitoringDelivery: {
              MonitoredStopVisit: [
                {
                  MonitoredVehicleJourney: {
                    LineRef: "Local Weekend",
                    FramedVehicleJourneyRef: { DatedVehicleJourneyRef: "661" },
                    DestinationName: "San Francisco",
                    MonitoredCall: {
                      AimedDepartureTime: "2026-12-26T06:11:00Z",
                      ExpectedDepartureTime: "2026-12-26T06:11:48Z", // sub-3m wobble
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
    return new Response("offline", { status: 503 });
  }, "2026-12-26T05:44:30Z"); // +5 min later (9:44:30 PM PST)
  const rFrozen = JSON.parse(
    JSON.stringify(
      await ctxLeadNext.run({
        trmnl: {
          state: prevLeadSt,
          previous_merge_variables: prevLeadMerge,
          plugin_settings: { custom_fields_values: { api_key: "good-key" } },
        },
      })
    )
  );
  const { trmnl_state: _fs, ...frozenMerge } = rFrozen;
  assert.deepEqual(
    frozenMerge,
    prevLeadMerge,
    "Bundled transform.js must preserve identical merge_variables across unchanged 5m poll"
  );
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
