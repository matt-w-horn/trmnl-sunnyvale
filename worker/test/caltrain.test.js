import test from "node:test";
import assert from "node:assert/strict";
import {
  stripBom,
  formatTime12,
  classifyService,
  parseStopMonitoring,
  getScheduledDepartures,
  computeRail,
  buildBoardPayload,
} from "../src/caltrain.js";
import worker from "../src/index.js";

function make511Payload(visits, { wrapSiri = false, addBom = true } = {}) {
  const delivery = {
    ResponseTimestamp: "2026-12-24T15:25:00Z",
    StopMonitoringDelivery: {
      MonitoredStopVisit: visits,
    },
  };
  const body = JSON.stringify(wrapSiri ? { Siri: { ServiceDelivery: delivery } } : { ServiceDelivery: delivery });
  return addBom ? `\uFEFF${body}` : body;
}

function makeVisit({
  train,
  lineRef = "Local Weekday",
  dest = "San Francisco Caltrain Station Northbound",
  aimed,
  expected,
  status = null,
}) {
  return {
    MonitoredVehicleJourney: {
      LineRef: lineRef,
      PublishedLineName: "",
      FramedVehicleJourneyRef: { DatedVehicleJourneyRef: train },
      DestinationName: dest,
      MonitoredCall: {
        AimedDepartureTime: aimed,
        ExpectedDepartureTime: expected,
        DepartureStatus: status,
      },
    },
  };
}

test("stripBom strips leading UTF-8 BOM and preserves clean strings", () => {
  assert.equal(stripBom("\uFEFF{\"ok\":true}"), "{\"ok\":true}");
  assert.equal(stripBom("{\"ok\":true}"), "{\"ok\":true}");
  assert.equal(stripBom(""), "");
  assert.equal(stripBom(null), "");
});

test("formatTime12 handles midnight, noon, post-midnight GTFS (>1440), and AM/PM", () => {
  assert.equal(formatTime12(0, true), "12:00 AM");
  assert.equal(formatTime12(720, true), "12:00 PM");
  assert.equal(formatTime12(452), "7:32");
  assert.equal(formatTime12(1468, true), "12:28 AM");
  assert.equal(formatTime12(1508), "1:08");
});

test("classifyService maps Express, Limited, Weekday Local, Weekend 6xx, and fallback cleanly", () => {
  assert.deepEqual(classifyService("Express", "507"), { type: "express", label: "Express", badge: "5" });
  assert.deepEqual(classifyService("", "511"), { type: "express", label: "Express", badge: "5" });
  assert.deepEqual(classifyService("Limited", "409"), { type: "limited", label: "Limited", badge: "4" });
  assert.deepEqual(classifyService("Local Weekday", "155"), { type: "local", label: "Local", badge: "1" });
  assert.deepEqual(classifyService("Local Weekend", "601"), { type: "local", label: "Local", badge: "1" });
  assert.deepEqual(classifyService("South County", "801"), { type: "local", label: "Local", badge: "1" });
});

test("parseStopMonitoring handles BOM, Siri wrapper, single-object visit, dwell jitter, delays, canceled, and departed", () => {
  const nowMs = Date.parse("2026-12-24T15:25:00Z"); // 7:25 AM PST

  // Single-object visit wrapped in Siri + BOM + 36s normal dwell jitter
  const singleRaw = make511Payload(
    makeVisit({
      train: "507",
      lineRef: "Express",
      aimed: "2026-12-24T15:32:00Z",
      expected: "2026-12-24T15:32:36Z",
    }),
    { wrapSiri: true, addBom: true }
  );
  const single = parseStopMonitoring(singleRaw, "nb", nowMs);
  assert.equal(single.length, 1);
  assert.equal(single[0].dep, "7:32");
  assert.equal(single[0].type, "express");
  assert.equal(single[0].delay, 0, "36s dwell should not trigger delay flag");
  assert.equal(single[0].canceled, false);

  // Array with departed train (filtered), +6m delayed train, and canceled train
  const multiRaw = make511Payload([
    makeVisit({
      train: "109",
      aimed: "2026-12-24T15:12:00Z",
      expected: "2026-12-24T15:12:00Z",
    }),
    makeVisit({
      train: "409",
      lineRef: "Limited",
      aimed: "2026-12-24T15:57:00Z",
      expected: "2026-12-24T16:03:00Z",
    }),
    makeVisit({
      train: "111",
      lineRef: "Local Weekday",
      aimed: "2026-12-24T15:42:00Z",
      expected: null,
      status: "cancelled",
    }),
  ]);
  const multi = parseStopMonitoring(multiRaw, "nb", nowMs);
  assert.equal(multi.length, 2, "Departed train 109 must be dropped");
  assert.equal(multi[0].train, "111");
  assert.equal(multi[0].canceled, true);
  assert.equal(multi[0].sub_enamel, "Canceled");
  assert.equal(multi[1].train, "409");
  assert.equal(multi[1].delay, 6);
  assert.match(multi[1].sub_enamel, /\+6m/);
});

test("Weekday peak schedule matches Sunnyvale 7:25 AM verified departures", () => {
  const now = new Date("2026-12-24T07:25:00-08:00");
  const nb = getScheduledDepartures("nb", now, 4);
  const sb = getScheduledDepartures("sb", now, 4);
  assert.deepEqual(
    nb.map((t) => `${t.train}@${t.dep}`),
    ["507@7:32", "111@7:42", "409@7:57", "113@8:12"]
  );
  assert.deepEqual(
    sb.map((t) => `${t.train}@${t.dep}`),
    ["106@7:28", "404@7:43", "108@7:58", "506@8:09"]
  );
  assert.equal(sb[3].dest, "Nonstop");
  assert.equal(sb[2].dest, "Tamien");
});

test("Holiday weekday (Christmas 2026-12-25) automatically uses Weekend 6xx schedule", async () => {
  const xmas = new Date("2026-12-25T07:25:00-08:00");
  const board = await buildBoardPayload({ apiKey: "", now: xmas });
  assert.equal(board.source, "schedule");
  assert.equal(board.nb[0].train, "603");
  assert.equal(board.nb[0].dep, "7:41");
  assert.match(board.cadence_footer, /Weekend/);
});

test("Post-midnight (00:15 AM) captures previous service day's 174 (12:28) and 176 (1:08) SB trains", () => {
  const postMidnight = new Date("2026-12-24T00:15:00-08:00");
  const sb = getScheduledDepartures("sb", postMidnight, 4);
  assert.equal(sb[0].train, "174");
  assert.equal(sb[0].dep, "12:28");
  assert.equal(sb[1].train, "176");
  assert.equal(sb[1].dep, "1:08");
  assert.equal(sb[2].train, "102"); // wraps cleanly to morning service
  assert.equal(sb[2].dep, "5:58");
});

test("Deep overnight gap (2:15 AM) wraps to morning schedule and yields empty 60m rail", async () => {
  const overnight = new Date("2026-12-24T02:15:00-08:00");
  const board = await buildBoardPayload({ apiKey: "", now: overnight });
  assert.equal(board.nb.length, 4);
  assert.equal(board.sb.length, 4);
  assert.equal(board.nb[0].dep, "4:57");
  assert.equal(board.sb[0].dep, "5:58");
  assert.equal(board.rail.nb.length, 0);
  assert.equal(board.rail.sb.length, 0);
  assert.equal(board.rail.ticks.length, 5);
  assert.equal(board.rail.ticks[0].label, "2:15");
});

test("PDT summer timezone formats Pacific wall clock accurately", async () => {
  const summer = new Date("2026-07-15T14:25:00Z"); // 7:25 AM PDT
  const board = await buildBoardPayload({ apiKey: "", now: summer });
  assert.equal(board.as_of, "7:25 AM");
  assert.equal(board.nb[0].train, "507");
});

test("computeRail suppresses overlapping labels when two trains bunch closely and omits canceled", () => {
  const now = new Date("2026-12-24T07:25:00-08:00");
  const rail = computeRail(
    [
      { dep: "7:32", type: "express", badge: "5", mins_away: 7, canceled: false },
      { dep: "7:34", type: "local", badge: "1", mins_away: 9, canceled: false },
      { dep: "7:45", type: "limited", badge: "4", mins_away: 20, canceled: true },
    ],
    [],
    now
  );
  assert.equal(rail.nb.length, 2, "Canceled train must be omitted from rail");
  assert.equal(rail.nb[0].show_label, true);
  assert.equal(rail.nb[1].show_label, false, "Bunched train 2m later hides colliding label");
});

test("Graceful fallback on missing key, HTTP 429/500, malformed JSON, and network timeout", async () => {
  const now = new Date("2026-12-24T07:25:00-08:00");

  // 1. Missing API key
  const noKey = await buildBoardPayload({ apiKey: "", now });
  assert.equal(noKey.source, "schedule");
  assert.equal(noKey.nb.length, 4);
  assert.equal(noKey.sb.length, 4);
  assert.ok(Buffer.byteLength(JSON.stringify(noKey), "utf8") < 2500);

  // 2. HTTP 429 rate limit
  const rateLimited = await buildBoardPayload({
    apiKey: "fake-key",
    now,
    fetchImpl: async () => new Response("Too Many Requests", { status: 429 }),
  });
  assert.equal(rateLimited.source, "schedule");
  assert.equal(rateLimited.nb.length, 4);

  // 3. Malformed HTML/garbage 200 body
  const garbage = await buildBoardPayload({
    apiKey: "fake-key",
    now,
    fetchImpl: async () => new Response("<html>502 Bad Gateway</html>", { status: 200 }),
  });
  assert.equal(garbage.source, "schedule");

  // 4. Slow/hanging upstream triggers abort timeout cleanly
  const timedOut = await buildBoardPayload({
    apiKey: "fake-key",
    now,
    timeoutMs: 40,
    fetchImpl: (_url, opts) =>
      new Promise((_resolve, reject) => {
        opts.signal.addEventListener("abort", () => reject(opts.signal.reason || new Error("Aborted")));
      }),
  });
  assert.equal(timedOut.source, "schedule");
  assert.equal(timedOut.sb.length, 4);
});

test("Partial outage: live NB (2 trains) tops up to 4 from schedule while failed SB falls back cleanly", async () => {
  const now = new Date("2026-12-24T07:25:00-08:00");
  const mockFetch = async (url) => {
    if (url.includes("stopCode=70221")) {
      return new Response(
        make511Payload([
          makeVisit({ train: "507", lineRef: "Express", aimed: "2026-12-24T15:32:00Z", expected: "2026-12-24T15:32:00Z" }),
          makeVisit({ train: "111", lineRef: "Local Weekday", aimed: "2026-12-24T15:42:00Z", expected: "2026-12-24T15:47:00Z" }),
        ]),
        { status: 200 }
      );
    }
    return new Response("Service Unavailable", { status: 503 });
  };
  const board = await buildBoardPayload({ apiKey: "fake-key", now, fetchImpl: mockFetch });
  assert.equal(board.source, "live");
  assert.equal(board.nb.length, 4);
  assert.equal(board.nb[0].live, true);
  assert.equal(board.nb[1].delay, 5);
  assert.equal(board.nb[2].live, false, "Slot 3 topped up from GTFS schedule");
  assert.equal(board.nb[2].train, "409");
  assert.equal(board.sb.length, 4);
  assert.equal(board.sb[0].live, false, "SB fell back to schedule seamlessly");
});

test("Cloudflare Worker HTTP entrypoint routes /health, /caltrain?mode=schedule, and rejects POST", async () => {
  const healthRes = await worker.fetch(new Request("https://example.workers.dev/health"), {});
  assert.equal(healthRes.status, 200);
  const health = await healthRes.json();
  assert.equal(health.ok, true);
  assert.equal(health.has_api_key, false);

  const schedRes = await worker.fetch(new Request("https://example.workers.dev/caltrain?mode=schedule"), {
    API_511_KEY: "unused-in-schedule-mode",
  });
  assert.equal(schedRes.status, 200);
  const sched = await schedRes.json();
  assert.equal(sched.source, "schedule");
  assert.equal(sched.nb.length, 4);
  assert.equal(sched.sb.length, 4);

  const postRes = await worker.fetch(new Request("https://example.workers.dev/caltrain", { method: "POST" }), {});
  assert.equal(postRes.status, 405);
});

test("LIVE 511 API integration test (runs when API_511_KEY env var is set)", async (t) => {
  const liveKey = process.env.API_511_KEY;
  if (!liveKey) {
    t.skip("Set API_511_KEY to run live 511 SF Bay integration test");
    return;
  }
  const res = await worker.fetch(new Request("https://example.workers.dev/caltrain"), {
    API_511_KEY: liveKey,
  });
  assert.equal(res.status, 200);
  const text = await res.text();
  assert.ok(Buffer.byteLength(text, "utf8") < 2500, `Payload too large: ${text.length}B`);
  const board = JSON.parse(text);
  assert.equal(board.station, "Sunnyvale");
  assert.equal(board.source, "live", "Expected live 511 StopMonitoring data");
  assert.equal(board.nb.length, 4);
  assert.equal(board.sb.length, 4);
  assert.ok(board.nb.some((x) => x.live), "Expected at least 1 live NB train");
  assert.ok(board.sb.some((x) => x.live), "Expected at least 1 live SB train");
  assert.equal(board.rail.ticks.length, 5);
});
