import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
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

function loadTransformSandbox(relPath, fetchMock) {
  const code = fs.readFileSync(path.join(ROOT, relPath), "utf8");
  const ctx = {
    fetch: fetchMock,
    AbortController,
    setTimeout,
    clearTimeout,
    Intl,
    Date,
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

test("All Liquid full.liquid templates have balanced tags and strict 4-ink BWRY hex palette", () => {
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

    // 3. No accidental secret leakage in markup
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
