import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { buildBoardPayload } from "../worker/src/caltrain.js";
import { SCHEDULE } from "../worker/src/schedule.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ALLOWED_BWRY_HEX = new Set(["#000000", "#FFFFFF", "#FF0000", "#FFFF00"]);
const PLUGIN_DIRS = [
  "caltrain-minimal-focus",
  "caltrain-mta-enamel",
  "caltrain-mta-rail",
  "weather-evening-braun",
  "weather-midday-minimal",
];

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
    Error,
    Promise,
    encodeURIComponent,
  };
  vm.createContext(ctx);
  vm.runInContext(code, ctx);
  return ctx;
}

test("Embedded GTFS SCHEDULE in every transform.js matches worker/src/schedule.js exactly", () => {
  for (const rel of [
    "caltrain-minimal-focus/src/transform.js",
    "caltrain-mta-enamel/src/transform.js",
  ]) {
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
    }));
  assert.deepEqual(pick(serverlessOut.nb), pick(workerOut.nb));
  assert.deepEqual(pick(serverlessOut.sb), pick(workerOut.sb));
});

test("caltrain-minimal-focus full.liquid references only real transform.js fields and handles every weather icon", async () => {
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
    ["wx", "cond"],
    ["wx", "high"],
    ["wx", "low"],
    ["wx", "rain"],
    ["wx", "rain_warn"],
    ["wx", "sun_line"],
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
      Object.hasOwn(part, "lbl") && Object.hasOwn(part, "t") && Object.hasOwn(part, "peak")
    );
  }
  for (const row of [...sample.nb, ...sample.sb]) {
    for (const field of [
      "type",
      "dep",
      "mer",
      "dep_short",
      "delay",
      "canceled",
      "hero_sub",
      "follow_lbl",
    ]) {
      assert.ok(Object.hasOwn(row, field), `Missing train field "${field}"`);
    }
  }

  // Every weather icon emitted by transform.js is explicitly handled (or rendered by the sun else branch)
  for (const icon of ["rain", "partly_cloudy", "cloudy", "fog", "moon"]) {
    assert.ok(
      liquid.includes(`wx.icon == "${icon}"`),
      `full.liquid missing explicit SVG branch for wx.icon == "${icon}"`
    );
  }
  assert.match(liquid, /\{%\s*else\s*%\}/, "full.liquid missing default sun SVG branch");
});

test("Archival caltrain-mta-enamel transform.js executes live mocked and offline fallback cleanly under 5KB", async () => {
  const fixedIso = "2026-12-24T15:25:00Z";
  const offlineCtx = loadTransformSandbox(
    "caltrain-mta-enamel/src/transform.js",
    async () => {
      throw new Error("offline");
    },
    { fixedIso }
  );
  const offline = JSON.parse(JSON.stringify(await offlineCtx.run({})));
  assert.equal(offline.source, "schedule");
  assert.equal(offline.nb.length, 4);
  assert.equal(offline.sb.length, 4);
  assert.ok(Buffer.byteLength(JSON.stringify(offline), "utf8") < 5000);

  const liveCtx = loadTransformSandbox(
    "caltrain-mta-enamel/src/transform.js",
    async () =>
      new Response(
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
                      AimedDepartureTime: "2026-12-24T15:32:00Z",
                      ExpectedDepartureTime: "2026-12-24T15:32:00Z",
                    },
                  },
                },
              ],
            },
          },
        }),
        { status: 200 }
      ),
    { fixedIso }
  );
  const live = JSON.parse(
    JSON.stringify(
      await liveCtx.run({
        trmnl: { plugin_settings: { custom_fields_values: { api_key: "test-key" } } },
      })
    )
  );
  assert.equal(live.source, "live");
  assert.equal(live.nb[0].train, "507");
  assert.equal(live.nb.length, 4);
  assert.equal(live.sb.length, 4);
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
