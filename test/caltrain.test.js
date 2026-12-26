import assert from "node:assert/strict";
import test from "node:test";
import { deflateRawSync } from "node:zlib";
import { AlertEvaluator } from "../src/board/alerts.js";
import { ClockFormatter, PACIFIC_CLOCK } from "../src/board/clock.js";
import { BoardBuilder } from "../src/board/departures.js";
import { WeatherFormatter } from "../src/board/weather.js";
import { BoardLimits, GtfsFeedConfig, StationKey } from "../src/config/constants.js";
import { SCHEDULE } from "../src/config/schedule.js";
import {
  CALTRAIN_STATIONS,
  directionLabelsForStation,
  parseWeatherLocation,
  resolveStation,
  resolveWaypoints,
  stationTrackName,
} from "../src/config/stations.js";
import { ScheduleCache } from "../src/gtfs/cache.js";
import { GtfsScheduleParser } from "../src/gtfs/parser.js";
import { ZipArchive, inflateRawWithLimit } from "../src/gtfs/zip.js";
import { run } from "../src/trmnl/runner.js";

const CALTRAIN_GTFS_URL = GtfsFeedConfig.TRILLIUM_URL;
const GTFS_REFRESH_SEC = GtfsFeedConfig.REFRESH_SEC;
const GTFS_RETRY_BACKOFF_SEC = GtfsFeedConfig.RETRY_BACKOFF_SEC;
const GTFS_STATE_MAX_BYTES = GtfsFeedConfig.STATE_MAX_BYTES;

const DEFAULT_BOARD = new BoardBuilder({ schedule: SCHEDULE });
const DEFAULT_ALERTS = new AlertEvaluator();

const stripBom = ClockFormatter.stripBom;
const classifyService = BoardBuilder.classifyService;
const getPacificParts = (d) => PACIFIC_CLOCK.getParts(d);
const isCaltrainHoliday = (m, d, w) => PACIFIC_CLOCK.isCaltrainHoliday(m, d, w);
const isWeekendSchedule = (p, s = SCHEDULE) => PACIFIC_CLOCK.isWeekendSchedule(p, s);
const formatTime12 = (m, ampm = false) => PACIFIC_CLOCK.formatTime12(m, ampm);
const parseStopMonitoring = (raw, dir, nowMs, trainMeta) =>
  (trainMeta ? new BoardBuilder({ trainMeta }) : DEFAULT_BOARD).parseStopMonitoring(
    raw,
    dir,
    nowMs
  );
const parseServiceAlerts = (raw, nowMs = Date.now(), st = undefined) =>
  (st ? new AlertEvaluator(st) : DEFAULT_ALERTS).parse(raw, nowMs);
const parseOpenMeteo = (raw, parts, fallbackLabel = "Sunnyvale, CA", use24h = false) =>
  new WeatherFormatter({ fallbackLabel, use24h }).parse(raw, parts);
const getScheduledDepartures = (
  dir,
  nowDate,
  count = BoardLimits.ROW_COUNT,
  exclude = new Set(),
  schedule = SCHEDULE
) =>
  (schedule === SCHEDULE ? DEFAULT_BOARD : new BoardBuilder({ schedule })).getScheduledDepartures(
    dir,
    nowDate,
    count,
    exclude
  );
const validateSchedule = (s, stId = StationKey.SUNNYVALE) =>
  new GtfsScheduleParser(stId).validate(s);
const parseCaltrainGtfsZip = (bytes, todayYmd, stId = StationKey.SUNNYVALE, wp = null) =>
  new GtfsScheduleParser(stId, wp).parse(bytes, todayYmd);
const packScheduleState = (s, meta = {}) =>
  new ScheduleCache(meta.st || StationKey.SUNNYVALE, meta.waypoints || null).pack(s, meta);
const unpackScheduleState = (st, stId = StationKey.SUNNYVALE, wp = null) =>
  new ScheduleCache(stId, wp).unpack(st);
const shouldSyncGtfs = (st, nowSec, todayYmd, stId = StationKey.SUNNYVALE, wp = null) =>
  new ScheduleCache(stId, wp).shouldSync(st, nowSec, todayYmd);

async function buildBoardPayload({
  apiKey = "",
  now = new Date(),
  fetchImpl,
  forceFallback = false,
  includeWeather = true,
  stationId = StationKey.SUNNYVALE,
  use24h = false,
  minLeadMin,
  weatherLocation = "",
  tempUnit = "fahrenheit",
} = {}) {
  const nowDate = now instanceof Date ? now : new Date(now);
  const ts = Math.floor(nowDate.getTime() / 1000);
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    const u = String(url);
    if (u.includes("trilliumtransit.com") || u.includes("datafeeds")) {
      return new Response("skip-gtfs", { status: 503 });
    }
    if (!includeWeather && u.includes("open-meteo.com")) {
      return new Response("skip-wx", { status: 503 });
    }
    if (forceFallback) return new Response("fallback", { status: 503 });
    if (fetchImpl) return fetchImpl(url, opts);
    return new Response("offline", { status: 503 });
  };
  try {
    return await run({
      trmnl: {
        system: { timestamp_utc: ts },
        plugin_settings: {
          custom_fields_values: {
            station: stationId,
            api_key: forceFallback ? "" : apiKey,
            time_format: use24h ? "24h" : "12h",
            temp_unit: tempUnit,
            weather_location: weatherLocation,
            ...(minLeadMin !== undefined ? { min_lead_min: String(minLeadMin) } : {}),
          },
        },
      },
    });
  } finally {
    globalThis.fetch = origFetch;
  }
}

function makeZipBytes(fileMap, { method = 8 } = {}) {
  const localParts = [];
  const cdParts = [];
  let offset = 0;

  for (const [name, content] of Object.entries(fileMap)) {
    const nameBuf = Buffer.from(name, "utf8");
    const rawBuf = Buffer.from(content, "utf8");
    const compBuf = method === 8 ? deflateRawSync(rawBuf) : rawBuf;

    const localHdr = Buffer.alloc(30);
    localHdr.writeUInt32LE(0x04034b50, 0);
    localHdr.writeUInt16LE(20, 4);
    localHdr.writeUInt16LE(method, 8);
    localHdr.writeUInt32LE(compBuf.length, 18);
    localHdr.writeUInt32LE(rawBuf.length, 22);
    localHdr.writeUInt16LE(nameBuf.length, 26);
    localParts.push(localHdr, nameBuf, compBuf);

    const cdHdr = Buffer.alloc(46);
    cdHdr.writeUInt32LE(0x02014b50, 0);
    cdHdr.writeUInt16LE(20, 4);
    cdHdr.writeUInt16LE(20, 6);
    cdHdr.writeUInt16LE(method, 10);
    cdHdr.writeUInt32LE(compBuf.length, 20);
    cdHdr.writeUInt32LE(rawBuf.length, 24);
    cdHdr.writeUInt16LE(nameBuf.length, 28);
    cdHdr.writeUInt32LE(offset, 42);
    cdParts.push(cdHdr, nameBuf);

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
}

function makeSyntheticGtfsFiles({
  wkNbCount = 34,
  wkSbCount = 34,
  weNbCount = 24,
  weSbCount = 24,
  nbDur = 55,
  sbDur = 14,
  trainOffset = 0,
} = {}) {
  const routes = [
    "route_id,route_short_name",
    "r_loc,Local Weekday",
    "r_we,Local Weekend",
    "r_lim,Limited",
    "r_exp,Express",
  ].join("\n");

  // Include expired, active, future, and 2-train special-event services to verify strict selection
  const calendar = [
    "service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date",
    "old_wk,1,1,1,1,1,0,0,20250101,20251231",
    "act_wk,1,1,1,1,1,0,0,20260131,20270131",
    "spec_wk,1,1,1,1,1,0,0,20260131,20270131",
    "fut_wk,1,1,1,1,1,0,0,20270201,20280131",
    "act_we,0,0,0,0,0,1,1,20260131,20270131",
    "fut_we,0,0,0,0,0,1,1,20270201,20280131",
  ].join("\n");

  const calendarDates = [
    "service_id,date,exception_type",
    "act_we,20261225,1",
    "act_we,20270101,1",
    "act_wk,20261225,2",
    "mod_wk,20261224,1",
  ].join("\n");

  const trips = ["route_id,service_id,trip_id,trip_short_name,trip_headsign"];
  const stopTimes = ["trip_id,arrival_time,departure_time,stop_id,stop_sequence"];
  const fmt = (m) =>
    `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}:00`;

  const addTrip = (routeId, sid, tid, train, headsign, svlStop, depMin, dur, destStop, nonstop) => {
    trips.push(`${routeId},${sid},${tid},${train},${headsign}`);
    stopTimes.push(`${tid},${fmt(depMin)},${fmt(depMin)},${svlStop},5`);
    if (!nonstop) {
      stopTimes.push(`${tid},${fmt(depMin + 4)},${fmt(depMin + 4)},70231,6`);
    }
    stopTimes.push(
      `${tid},${fmt(depMin + dur)},${fmt(depMin + dur)},${destStop},${nonstop ? 6 : 7}`
    );
  };

  for (let i = 0; i < wkNbCount; i++) {
    const dep = 300 + i * 30;
    const isExp = i % 6 === 2;
    const isLim = i % 6 === 4;
    const train = String((isExp ? 501 : isLim ? 401 : 101) + i * 2 + trainOffset);
    addTrip(
      isExp ? "r_exp" : isLim ? "r_lim" : "r_loc",
      "act_wk",
      `wk_nb_${i}`,
      train,
      "San Francisco",
      "70221",
      dep,
      isExp ? 50 : nbDur,
      "70011",
      false
    );
  }
  for (let i = 0; i < wkSbCount; i++) {
    const dep = 360 + i * 30;
    const isExp = i % 6 === 1;
    const isTamien = !isExp && i % 2 === 1;
    const train = String((isExp ? 502 : 102) + i * 2 + trainOffset);
    addTrip(
      isExp ? "r_exp" : "r_loc",
      "act_wk",
      `wk_sb_${i}`,
      train,
      isTamien ? "Tamien" : "San Jose Diridon",
      "70222",
      dep,
      isExp ? 11 : isTamien ? 20 : sbDur,
      isTamien ? "70272" : "70262",
      isExp
    );
  }
  // Tiny special-event weekday service (must lose to dominant act_wk)
  addTrip("r_loc", "spec_wk", "sp_1", "901", "San Francisco", "70221", 600, 60, "70011", false);
  // Future service (outside todayYmd=20261224, must be ignored)
  addTrip("r_loc", "fut_wk", "fut_1", "999", "San Francisco", "70221", 600, 60, "70011", false);

  for (let i = 0; i < weNbCount; i++) {
    const dep = 430 + i * 30;
    addTrip(
      "r_we",
      "act_we",
      `we_nb_${i}`,
      String(601 + i * 2 + trainOffset),
      "San Francisco",
      "70221",
      dep,
      65,
      "70011",
      false
    );
  }
  for (let i = 0; i < weSbCount; i++) {
    const dep = 540 + i * 30;
    const isTamien = i % 2 === 0;
    addTrip(
      "r_we",
      "act_we",
      `we_sb_${i}`,
      String(602 + i * 2 + trainOffset),
      isTamien ? "Tamien" : "San Jose Diridon",
      "70222",
      dep,
      isTamien ? 20 : 15,
      isTamien ? "70272" : "70262",
      false
    );
  }

  return {
    "feed_info.txt": "feed_start_date,feed_end_date\n20260131,20270131\n",
    "routes.txt": routes,
    "calendar.txt": calendar,
    "calendar_dates.txt": calendarDates,
    "trips.txt": trips.join("\n"),
    "stop_times.txt": stopTimes.join("\n"),
  };
}

function make511Payload(visits, { wrapSiri = false, addBom = true } = {}) {
  const delivery = {
    ResponseTimestamp: "2026-12-24T15:25:00Z",
    StopMonitoringDelivery: {
      MonitoredStopVisit: visits,
    },
  };
  const body = JSON.stringify(
    wrapSiri ? { Siri: { ServiceDelivery: delivery } } : { ServiceDelivery: delivery }
  );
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
  assert.equal(stripBom('\uFEFF{"ok":true}'), '{"ok":true}');
  assert.equal(stripBom('{"ok":true}'), '{"ok":true}');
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
  assert.deepEqual(classifyService("Express", "507"), {
    type: "express",
    label: "Express",
    badge: "5",
  });
  assert.deepEqual(classifyService("", "511"), { type: "express", label: "Express", badge: "5" });
  assert.deepEqual(classifyService("Limited", "409"), {
    type: "limited",
    label: "Limited",
    badge: "4",
  });
  assert.deepEqual(classifyService("Local Weekday", "155"), {
    type: "local",
    label: "Local",
    badge: "1",
  });
  assert.deepEqual(classifyService("Local Weekend", "601"), {
    type: "local",
    label: "Local",
    badge: "1",
  });
  assert.deepEqual(classifyService("South County", "801"), {
    type: "local",
    label: "Local",
    badge: "1",
  });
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
  assert.equal(multi[0].hero_sub, "Local 111 · Canceled");
  assert.equal(multi[1].train, "409");
  assert.equal(multi[1].delay, 6);
  assert.match(multi[1].hero_sub, /\+6 min/);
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
  const board = await buildBoardPayload({ apiKey: "", now: xmas, includeWeather: false });
  assert.equal(board.source, "schedule");
  assert.equal(board.nb[0].train, "603");
  assert.equal(board.nb[0].dep, "7:41");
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

test("Deep overnight gap (2:15 AM) wraps to morning schedule cleanly", async () => {
  const overnight = new Date("2026-12-24T02:15:00-08:00");
  const board = await buildBoardPayload({ apiKey: "", now: overnight, includeWeather: false });
  assert.equal(board.nb.length, 4);
  assert.equal(board.sb.length, 4);
  assert.equal(board.nb[0].dep, "4:57");
  assert.equal(board.sb[0].dep, "5:58");
});

test("PDT summer timezone formats Pacific wall clock accurately", async () => {
  const summer = new Date("2026-07-15T14:25:00Z"); // 7:25 AM PDT
  const board = await buildBoardPayload({ apiKey: "", now: summer, includeWeather: false });
  assert.equal(board.status_label, "SCHED · 7:25 AM");
  assert.equal(board.nb[0].train, "507");
});

test("Graceful fallback on missing key, HTTP 429/500, malformed JSON, and network timeout", async () => {
  const now = new Date("2026-12-24T07:25:00-08:00");

  // 1. Missing API key
  const noKey = await buildBoardPayload({ apiKey: "", now, includeWeather: false });
  assert.equal(noKey.source, "schedule");
  assert.equal(noKey.nb.length, 4);
  assert.equal(noKey.sb.length, 4);
  assert.ok(Buffer.byteLength(JSON.stringify(noKey), "utf8") < 4500);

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
        opts.signal.addEventListener("abort", () =>
          reject(opts.signal.reason || new Error("Aborted"))
        );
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
          makeVisit({
            train: "507",
            lineRef: "Express",
            aimed: "2026-12-24T15:32:00Z",
            expected: "2026-12-24T15:32:00Z",
          }),
          makeVisit({
            train: "111",
            lineRef: "Local Weekday",
            aimed: "2026-12-24T15:42:00Z",
            expected: "2026-12-24T15:47:00Z",
          }),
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

test("parseServiceAlerts filters out unrelated station elevator alerts and flags Sunnyvale/corridor outages", () => {
  const nowMs = Date.parse("2026-12-24T15:25:00Z");

  const sanMateoElevator = JSON.stringify({
    Entities: [
      {
        Id: "CT_elev",
        Alert: {
          ActivePeriods: [],
          InformedEntities: [{ AgencyId: "CT", StopId: "70091" }],
          HeaderText: {
            Translations: [
              {
                Text: "Accessibility: Elevator out of service at San Mateo Station.",
                Language: "en",
              },
            ],
          },
        },
      },
    ],
  });
  assert.equal(parseServiceAlerts(sanMateoElevator, nowMs).active, false);

  const corridorSuspension = JSON.stringify({
    Entities: [
      {
        Id: "CT_delay",
        Alert: {
          ActivePeriods: [
            { Start: Math.floor(nowMs / 1000) - 300, End: Math.floor(nowMs / 1000) + 3600 },
          ],
          InformedEntities: [{ AgencyId: "CT" }],
          Effect: 3,
          HeaderText: {
            Translations: [
              { Text: "Single-tracking near Palo Alto: delays up to 25 min.", Language: "en" },
            ],
          },
        },
      },
      {
        Id: "CT_halt",
        Alert: {
          ActivePeriods: [],
          InformedEntities: [{ AgencyId: "CT", StopId: "70221" }],
          Effect: 1,
          HeaderText: {
            Translations: [
              {
                Text: "Caltrain service suspended at Sunnyvale due to police activity.",
                Language: "en",
              },
            ],
          },
        },
      },
    ],
  });
  const parsed = parseServiceAlerts(corridorSuspension, nowMs);
  assert.equal(parsed.active, true);
  assert.equal(parsed.level, "suspended");
  assert.equal(parsed.badge, "SERVICE SUSPENDED");
  assert.match(parsed.text, /suspended/i);
});

test("All-canceled live trips synthesize a SERVICE SUSPENDED alert", async () => {
  const now = new Date("2026-12-24T07:25:00-08:00");
  const mockFetch = async (url) => {
    if (url.includes("StopMonitoring")) {
      return new Response(
        make511Payload([
          makeVisit({
            train: "507",
            lineRef: "Express",
            aimed: "2026-12-24T15:32:00Z",
            expected: "2026-12-24T15:32:00Z",
            status: "cancelled",
          }),
        ]),
        { status: 200 }
      );
    }
    return new Response("{}", { status: 200 });
  };
  const board = await buildBoardPayload({
    apiKey: "fake-key",
    now,
    fetchImpl: mockFetch,
    includeWeather: false,
  });
  assert.equal(board.alert.active, true);
  assert.equal(board.alert.level, "suspended");
  assert.equal(board.alert.badge, "SERVICE SUSPENDED");
});

test("parseOpenMeteo formats daytime Sunset, nighttime Sunrise, peak midday temp, and rain warning", () => {
  const raw = JSON.stringify({
    current: { temperature_2m: 51.8, weather_code: 51, is_day: 0 },
    hourly: {
      temperature_2m: Array.from({ length: 24 }, (_, h) =>
        h === 8 ? 38.6 : h === 13 ? 55.8 : h === 19 ? 50.9 : 45
      ),
    },
    daily: {
      temperature_2m_max: [57.6],
      temperature_2m_min: [36.7],
      precipitation_probability_max: [39],
      sunset: ["2026-12-24T16:55"],
      sunrise: ["2026-12-24T07:20", "2026-12-25T07:20"],
    },
  });
  const evening = parseOpenMeteo(raw, { minOfDay: 19 * 60 + 45 });
  assert.equal(evening.ok, true);
  assert.equal(evening.now, "52°");
  assert.equal(evening.cond, "Light Drizzle");
  assert.equal(evening.icon, "rain");
  assert.equal(evening.rain_warn, true);
  assert.equal(evening.sun_line, "Sunrise 7:20 AM");
  assert.equal(evening.parts[1].peak, true);

  const midday = parseOpenMeteo(raw, { minOfDay: 12 * 60 });
  assert.equal(midday.sun_line, "Sunset 4:55 PM");
});

test("Multi-year recurring Caltrain holidays (2027-2035) trigger weekend schedule without manual updates", () => {
  const holidayDates = [
    "2027-01-01T12:00:00-08:00", // Fri New Year's Day 2027
    "2028-05-29T12:00:00-07:00", // Mon Memorial Day 2028 (last Mon May)
    "2029-05-28T12:00:00-07:00", // Mon Memorial Day 2029
    "2028-07-04T12:00:00-07:00", // Tue Independence Day 2028
    "2028-09-04T12:00:00-07:00", // Mon Labor Day 2028 (1st Mon Sep)
    "2031-09-01T12:00:00-07:00", // Mon Labor Day 2031
    "2028-11-23T12:00:00-08:00", // Thu Thanksgiving 2028 (4th Thu Nov)
    "2030-11-28T12:00:00-08:00", // Thu Thanksgiving 2030 (4th Thu Nov, latest possible)
    "2030-12-25T12:00:00-08:00", // Wed Christmas 2030
    "2035-01-01T12:00:00-08:00", // Mon New Year's Day 2035
  ];
  for (const iso of holidayDates) {
    const parts = getPacificParts(new Date(iso));
    assert.equal(
      isCaltrainHoliday(parts.month, parts.day, parts.weekday),
      true,
      `Expected ${iso} to match recurring holiday`
    );
    assert.equal(isWeekendSchedule(parts), true, `Expected ${iso} to use weekend schedule`);
  }

  // Non-holiday Mondays/Thursdays near those dates must stay on weekday schedule
  const regularWeekdays = [
    "2028-05-22T12:00:00-07:00", // 4th Mon of May (not last Mon)
    "2028-09-11T12:00:00-07:00", // 2nd Mon of Sep
    "2028-11-16T12:00:00-08:00", // 3rd Thu of Nov
    "2028-11-30T12:00:00-08:00", // 5th Thu of Nov
    "2030-12-24T12:00:00-08:00", // Christmas Eve Tue
  ];
  for (const iso of regularWeekdays) {
    const parts = getPacificParts(new Date(iso));
    assert.equal(
      isCaltrainHoliday(parts.month, parts.day, parts.weekday),
      false,
      `Expected ${iso} NOT to be a holiday`
    );
    assert.equal(isWeekendSchedule(parts), false, `Expected ${iso} to use weekday schedule`);
  }
});

test("DST spring-forward, fall-back, and New Year's Eve rollover keep valid schedules", async () => {
  const transitions = [
    "2026-03-08T01:30:00-08:00", // Just before spring-forward gap
    "2026-03-08T03:30:00-07:00", // Just after spring-forward gap
    "2027-03-14T01:45:00-08:00", // 2027 spring-forward pre-jump
    "2027-03-14T03:15:00-07:00", // 2027 spring-forward post-jump
    "2026-11-01T00:30:00-07:00", // Fall-back night PDT
    "2026-11-01T01:30:00-08:00", // Fall-back night PST
    "2027-11-07T01:15:00-07:00", // 2027 fall-back first 1:15 AM
    "2027-11-07T01:15:00-08:00", // 2027 fall-back second 1:15 AM
  ];
  for (const iso of transitions) {
    const board = await buildBoardPayload({
      apiKey: "",
      now: new Date(iso),
      includeWeather: false,
    });
    assert.equal(board.nb.length, 4, `NB length at ${iso}`);
    assert.equal(board.sb.length, 4, `SB length at ${iso}`);
  }

  // New Year's Eve 2026-12-31 23:45 PST -> 2027-01-01 00:15 PST rollover:
  // Captures yesterday's weekday post-midnight SB trains (174 @ 12:28 AM, 176 @ 1:08 AM),
  // then switches cleanly to Jan 1 Holiday/Weekend 6xx morning service.
  const nyeLate = await buildBoardPayload({
    apiKey: "",
    now: new Date("2026-12-31T23:45:00-08:00"),
    includeWeather: false,
  });
  assert.equal(nyeLate.sb[0].train, "172");
  assert.equal(nyeLate.sb[1].train, "174");
  assert.equal(nyeLate.nb[0].train, "601", "First morning train on Jan 1 must be weekend 601");

  const nydPostMidnight = await buildBoardPayload({
    apiKey: "",
    now: new Date("2027-01-01T00:15:00-08:00"),
    includeWeather: false,
  });
  assert.equal(nydPostMidnight.sb[0].train, "174");
  assert.equal(nydPostMidnight.sb[1].train, "176");
  assert.equal(
    nydPostMidnight.sb[2].train,
    "602",
    "Morning wrap on Jan 1 must switch to weekend 602"
  );
  assert.equal(nydPostMidnight.nb[0].train, "601");
});

test("Full 24-hour 5-minute invariant sweep (288 weekday + 288 weekend ticks)", async () => {
  const depRe = /^(1[0-2]|[1-9]):[0-5]\d$/;
  const depShortRe = /^(1[0-2]|[1-9]):[0-5]\d[ap]$/;

  for (const { label, startIso } of [
    { label: "weekday", startIso: "2026-12-23T00:00:00-08:00" },
    { label: "weekend", startIso: "2026-12-26T00:00:00-08:00" },
  ]) {
    const startMs = Date.parse(startIso);

    for (let tick = 0; tick < 288; tick++) {
      const now = new Date(startMs + tick * 5 * 60_000);
      const board = await buildBoardPayload({ apiKey: "", now, includeWeather: false });

      assert.equal(board.nb.length, 4, `${label} tick ${tick}: nb.length`);
      assert.equal(board.sb.length, 4, `${label} tick ${tick}: sb.length`);
      assert.ok(
        Buffer.byteLength(JSON.stringify(board), "utf8") < 4500,
        `${label} tick ${tick}: payload exceeds 4500 bytes`
      );

      for (const [idx, row] of [...board.nb.entries(), ...board.sb.entries()]) {
        assert.match(row.dep, depRe, `${label} tick ${tick}: bad dep ${row.dep}`);
        assert.ok(row.mer === "AM" || row.mer === "PM", `${label} tick ${tick}: bad mer`);
        assert.match(
          row.dep_short,
          depShortRe,
          `${label} tick ${tick}: bad dep_short ${row.dep_short}`
        );
        assert.ok(
          row.hero_sub.length > 0 && row.hero_sub.length <= 32,
          `${label} tick ${tick}: hero_sub overflow "${row.hero_sub}"`
        );
        assert.match(
          row.follow_lbl,
          /^(Express|Limited|Local) \S+$/,
          `${label} tick ${tick}: unexpected follow_lbl "${row.follow_lbl}"`
        );
        assert.match(
          row.arr_line,
          /^Arrives (?:(?:Tamien|Gilroy) )?\d{1,2}:\d{2} [AP]M$/,
          `${label} tick ${tick}: bad arr_line "${row.arr_line}"`
        );
        assert.match(
          row.follow_arr,
          depShortRe,
          `${label} tick ${tick}: bad follow_arr "${row.follow_arr}"`
        );
        if (idx === 0) {
          assert.ok(
            Array.isArray(row.track_stops) &&
              row.track_stops.length >= 1 &&
              row.track_stops.length <= 4,
            `${label} tick ${tick}: hero track_stops must have 1..4 rows`
          );
          assert.equal(
            row.track_stops[row.track_stops.length - 1].kind,
            "end",
            `${label} tick ${tick}: last track stop must be terminus end`
          );
          assert.ok(
            row.miss_line.length > 0 && row.miss_line.length <= 36,
            `${label} tick ${tick}: miss_line overflow "${row.miss_line}"`
          );
        } else {
          assert.equal(
            row.track_stops,
            undefined,
            `${label} tick ${tick}: follow-up rows omit track_stops to keep payload slim`
          );
        }
      }
    }
  }
});

test("parseStopMonitoring handles hostile 511 payloads, boundaries, deduplication, and unknown trains", async () => {
  const nowMs = Date.parse("2026-12-24T15:25:00Z"); // 7:25 AM PST

  // StopMonitoringDelivery as an array + null/missing visits returns []
  const arrayNull = JSON.stringify({
    ServiceDelivery: { StopMonitoringDelivery: [{ MonitoredStopVisit: null }] },
  });
  assert.deepEqual(parseStopMonitoring(arrayNull, "nb", nowMs), []);

  // Empty 200 OK visits degrades buildBoardPayload cleanly to schedule
  const emptyBoard = await buildBoardPayload({
    apiKey: "fake-key",
    now: new Date(nowMs),
    includeWeather: false,
    fetchImpl: async () => new Response(arrayNull, { status: 200 }),
  });
  assert.equal(emptyBoard.source, "schedule");
  assert.equal(emptyBoard.nb.length, 4);

  // Mixed hostile visits: missing MonitoredCall, invalid ISO, duplicate train, early (-4m),
  // jitter boundary (+2m29s -> 0 vs +2m30s -> 3), huge delay (+45m), unknown train, aimed fallback
  const hostileRaw = JSON.stringify({
    ServiceDelivery: {
      StopMonitoringDelivery: [
        {
          MonitoredStopVisit: [
            { MonitoredVehicleJourney: {} }, // missing MonitoredCall
            makeVisit({
              train: "901",
              aimed: "not-a-date",
              expected: "also-bad",
            }),
            // Early train (-4m): delay must clamp to 0
            makeVisit({
              train: "507",
              lineRef: "Express",
              aimed: "2026-12-24T15:36:00Z",
              expected: "2026-12-24T15:32:00Z",
            }),
            // Duplicate train 507 must be deduplicated
            makeVisit({
              train: "507",
              lineRef: "Express",
              aimed: "2026-12-24T15:36:00Z",
              expected: "2026-12-24T15:32:00Z",
            }),
            // +2m29s (149s -> rounds to 2m): still below 3m threshold -> delay 0
            makeVisit({
              train: "111",
              lineRef: "Local Weekday",
              aimed: "2026-12-24T15:40:00Z",
              expected: "2026-12-24T15:42:29Z",
            }),
            // +2m30s (150s -> rounds to 3m): triggers delay 3
            makeVisit({
              train: "409",
              lineRef: "Limited",
              aimed: "2026-12-24T15:50:00Z",
              expected: "2026-12-24T15:52:30Z",
            }),
            // Missing ExpectedDepartureTime falls back to AimedDepartureTime + unknown train 999
            makeVisit({
              train: "999",
              lineRef: "Special",
              aimed: "2026-12-24T16:10:00Z",
              expected: null,
            }),
            // Huge +45m delay
            makeVisit({
              train: "113",
              lineRef: "Local Weekday",
              aimed: "2026-12-24T16:12:00Z",
              expected: "2026-12-24T16:57:00Z",
            }),
          ],
        },
      ],
    },
  });

  const rows = parseStopMonitoring(hostileRaw, "nb", nowMs);
  assert.deepEqual(
    rows.map((r) => [r.train, r.delay]),
    [
      ["507", 0],
      ["111", 0],
      ["409", 3],
      ["999", 0],
      ["113", 45],
    ]
  );
  assert.equal(rows[3].dur, "64m", "Unknown NB local train uses sensible default duration");
  assert.equal(rows[4].follow_lbl, "Local 113");
  assert.equal(rows[4].hero_sub, "Local 113 · late +45 min");
});

test("parseServiceAlerts handles BOM, lowercase GTFS-RT, ActivePeriods, facility filters, and truncation", () => {
  const nowMs = Date.parse("2026-12-24T15:25:00Z");
  const nowSec = Math.floor(nowMs / 1000);

  // Expired, future, accessibility effect, and Sunnyvale facility alerts are all ignored
  const ignoredRaw = `\uFEFF${JSON.stringify({
    entity: [
      {
        id: "expired",
        alert: {
          active_period: [{ start: nowSec - 7200, end: nowSec - 60 }],
          effect: "NO_SERVICE",
          header_text: { translation: [{ text: "Old service suspended alert", language: "en" }] },
        },
      },
      {
        id: "future",
        alert: {
          active_period: [{ start: nowSec + 3600, end: nowSec + 7200 }],
          effect: "NO_SERVICE",
          header_text: { translation: [{ text: "Future planned shutdown", language: "en" }] },
        },
      },
      {
        id: "svl_elevator",
        alert: {
          informed_entity: [{ agency_id: "CT", stop_id: "70221" }],
          effect: "SIGNIFICANT_DELAYS",
          header_text: {
            translation: [
              { text: "Elevator outage at Sunnyvale northbound platform", language: "en" },
            ],
          },
        },
      },
      {
        id: "accessibility_effect",
        alert: {
          effect: 11,
          header_text: {
            translation: [{ text: "Major delay at platform ramp", language: "en" }],
          },
        },
      },
    ],
  })}`;
  assert.equal(parseServiceAlerts(ignoredRaw, nowMs).active, false);

  // Lowercase GTFS-RT disruption + long text (>200 chars) truncates cleanly to <= 78 chars with "..."
  const longHeader =
    "Significant delays up to 35 min across the Caltrain corridor between San Francisco and San Jose Diridon due to overhead catenary wire inspection near Sunnyvale Station; expect single-tracking and crew adjustments through the evening commute.";
  const longRaw = `\uFEFF${JSON.stringify({
    entity: [
      {
        id: "lc_delay",
        alert: {
          active_period: [{ start: nowSec - 600 }], // open-ended End
          informed_entity: [{ agency_id: "CT", stop_id: "70222" }],
          effect: "SIGNIFICANT_DELAYS",
          header_text: {
            translation: [
              { text: "Retrasos significativos", language: "es" },
              { text: longHeader, language: "en-US" },
            ],
          },
        },
      },
    ],
  })}`;
  const parsedLong = parseServiceAlerts(longRaw, nowMs);
  assert.equal(parsedLong.active, true);
  assert.equal(parsedLong.level, "disruption");
  assert.equal(parsedLong.badge, "SERVICE ALERT");
  assert.ok(parsedLong.text.length <= 78, `Alert too long: ${parsedLong.text.length}`);
  assert.ok(parsedLong.text.endsWith("..."));
});

test("parseOpenMeteo covers every WMO bucket, day/night clear, extremes, and missing/malformed fields", () => {
  const validIcons = new Set(["sun", "moon", "partly_cloudy", "cloudy", "fog", "rain"]);
  const codes = [0, 1, 2, 3, 45, 48, 51, 55, 56, 61, 63, 65, 80, 81, 82, 95, 99, 999, null];

  for (const isDay of [1, 0]) {
    for (const code of codes) {
      const raw = JSON.stringify({
        current: { temperature_2m: 60, weather_code: code, is_day: isDay },
        hourly: { temperature_2m: Array(24).fill(60) },
        daily: {
          temperature_2m_max: [70],
          temperature_2m_min: [50],
          precipitation_probability_max: [10],
          sunset: ["2026-07-15T20:25"],
          sunrise: ["2026-07-15T05:58", "2026-07-16T05:59"],
        },
      });
      const wx = parseOpenMeteo(raw, { minOfDay: 12 * 60 });
      assert.ok(validIcons.has(wx.icon), `Unexpected icon "${wx.icon}" for WMO=${code}`);
      assert.ok(wx.cond.length <= 14, `Condition label too wide: "${wx.cond}"`);
      if (code === 0 || code === 1) {
        assert.equal(wx.icon, isDay ? "sun" : "moon");
      }
      if (code === null) {
        assert.equal(wx.cond, "Cloudy", "null weather_code must not coerce to 0 (Clear)");
      }
    }
  }

  // Missing/malformed fields degrade safely without NaN or broken strings
  const sparse = parseOpenMeteo(
    JSON.stringify({
      current: { temperature_2m: null, weather_code: undefined },
      daily: { sunset: ["not-a-timestamp"], sunrise: [""] },
      hourly: {},
    }),
    { minOfDay: 12 * 60 }
  );
  assert.equal(sparse.ok, true);
  assert.equal(sparse.now, "--°");
  assert.equal(sparse.high, "--°");
  assert.equal(sparse.low, "--°");
  assert.equal(sparse.rain, "0% rain");
  assert.equal(sparse.rain_warn, false);
  assert.equal(sparse.sun_line, "Sunnyvale, CA");
  assert.deepEqual(
    sparse.parts.map((p) => [p.t, p.peak]),
    [
      ["--°", false],
      ["--°", false],
      ["--°", false],
    ]
  );

  // Extreme temperatures round cleanly
  const extreme = parseOpenMeteo(
    JSON.stringify({
      current: { temperature_2m: 105.4, weather_code: 0, is_day: 1 },
      hourly: {
        temperature_2m: Array.from({ length: 24 }, (_, h) =>
          h === 8 ? 28.4 : h === 13 ? 105.4 : h === 19 ? 88.6 : 70
        ),
      },
      daily: {
        temperature_2m_max: [106.2],
        temperature_2m_min: [27.6],
        precipitation_probability_max: [30],
        sunset: ["2026-07-15T20:25"],
        sunrise: ["2026-07-15T05:58"],
      },
    }),
    { minOfDay: 14 * 60 }
  );
  assert.equal(extreme.now, "105°");
  assert.equal(extreme.high, "106°");
  assert.equal(extreme.low, "28°");
  assert.equal(extreme.rain_warn, true, "30% rain threshold triggers warning");
});

test("Static SCHEDULE passes validateSchedule invariants and packs v2 deflate-raw cleanly under 1300B", async () => {
  assert.equal(validateSchedule(SCHEDULE), true);
  const packed = await packScheduleState(SCHEDULE, {
    ok_at: 1798171200,
    try_at: 1798171200,
    etag: '"abc123"',
    lm: "Fri, 13 Nov 2026 15:38:26 GMT",
  });
  assert.ok(packed, "Expected packScheduleState to succeed");
  assert.equal(packed.v, 2);
  const byteLen = Buffer.byteLength(JSON.stringify(packed), "utf8");
  assert.ok(byteLen < 1300, `Packed v2 Sunnyvale state unexpectedly large: ${byteLen}B`);
  assert.deepEqual(await unpackScheduleState(packed), SCHEDULE);

  // 3x expanded schedule stress test (150 wk/dir + 100 we/dir = 500 trains + hyphenated train ID)
  const bigSchedule = {
    feed_start: "20280101",
    feed_end: "20290101",
    holidays: ["20281225"],
    weekday: {
      nb: Array.from({ length: 150 }, (_, i) => [
        300 + i * 7,
        i === 0 ? "507-A" : String(100 + i),
        i % 3 === 0 ? "E" : "C",
        i % 3 === 0 ? 50 : 64,
        "SF",
      ]),
      sb: Array.from({ length: 150 }, (_, i) => [
        310 + i * 7,
        String(200 + i),
        i % 4 === 0 ? "L" : "C",
        15,
        i % 2 === 0 ? "Tamien" : "SJ",
      ]),
    },
    weekend: {
      nb: Array.from({ length: 100 }, (_, i) => [420 + i * 10, String(600 + i), "C", 65, "SF"]),
      sb: Array.from({ length: 100 }, (_, i) => [430 + i * 10, String(700 + i), "C", 20, "Tamien"]),
    },
  };
  assert.equal(validateSchedule(bigSchedule), true);
  const bigPacked = await packScheduleState(bigSchedule, { ok_at: 1798171200, try_at: 1798171200 });
  assert.ok(bigPacked, "Expected 500-train 3x schedule to pack cleanly");
  const bigBytes = Buffer.byteLength(JSON.stringify(bigPacked), "utf8");
  assert.ok(bigBytes < 2500, `500-train v2 packed state too large: ${bigBytes}B`);
  assert.deepEqual(await unpackScheduleState(bigPacked), bigSchedule);
});

test("parseCaltrainGtfsZip handles DEFLATE + STORE zips, overlapping calendars, special-event filtering, and holidays", async () => {
  const files = makeSyntheticGtfsFiles();

  for (const method of [8, 0]) {
    const zip = makeZipBytes(files, { method });
    const parsed = await parseCaltrainGtfsZip(zip, "20261224");
    assert.equal(validateSchedule(parsed), true);
    assert.equal(parsed.weekday.nb.length, 34);
    assert.equal(parsed.weekday.sb.length, 34);
    assert.equal(parsed.weekend.nb.length, 24);
    assert.equal(parsed.weekend.sb.length, 24);
    // Special-event train 901 and future train 999 must NOT pollute weekday NB
    assert.ok(!parsed.weekday.nb.some((r) => r[1] === "901" || r[1] === "999"));
    // Nonstop express and Tamien destinations are classified accurately
    assert.ok(parsed.weekday.sb.some((r) => r[2] === "E" && r[4] === "Nonstop"));
    assert.ok(parsed.weekday.sb.some((r) => r[4] === "Tamien"));
    // Only weekend service_id exception_type=1 dates become holidays (excludes mod_wk 20261224)
    assert.deepEqual(parsed.holidays, ["20261225", "20270101"]);
  }
});

test("parseCaltrainGtfsZip handles exception-only calendar_dates.txt, weekday-only stations, stops.txt renumbering, and Express-only Nonstop", async () => {
  // 1. Exception-only GTFS zip (no calendar.txt at all)
  const baseFiles = makeSyntheticGtfsFiles();
  const { "calendar.txt": _omitCal, ...noCalFiles } = baseFiles;
  const calDateLines = ["service_id,date,exception_type"];
  // 2026-12-14..2026-12-27 (Mon-Fri act_wk, Sat/Sun act_we, plus Fri Dec 25 holiday act_we)
  for (let d = 14; d <= 27; d++) {
    const ymd = `202612${String(d).padStart(2, "0")}`;
    const dow = new Date(Date.UTC(2026, 11, d)).getUTCDay();
    const sid = dow === 0 || dow === 6 || d === 25 ? "act_we" : "act_wk";
    calDateLines.push(`${sid},${ymd},1`);
  }
  noCalFiles["calendar_dates.txt"] = calDateLines.join("\n");
  const parsedNoCal = await parseCaltrainGtfsZip(makeZipBytes(noCalFiles), "20261224");
  assert.equal(parsedNoCal.weekday.nb.length, 34);
  assert.equal(parsedNoCal.weekend.nb.length, 24);
  assert.deepEqual(parsedNoCal.holidays, ["20261225"]);

  // 2. Weekday-only station (Gilroy) on exception-only calendar_dates.txt does not throw
  const gilroyFiles = {
    "feed_info.txt": "feed_start_date,feed_end_date\n20260131,20270131\n",
    "routes.txt": "route_id,route_short_name\nR_LOC,Local\n",
    "calendar_dates.txt": calDateLines.join("\n"),
    "trips.txt": [
      "route_id,service_id,trip_id,trip_short_name,trip_headsign",
      "R_LOC,act_wk,g1,101,San Francisco",
      "R_LOC,act_wk,g2,103,San Francisco",
    ].join("\n"),
    "stop_times.txt": [
      "trip_id,arrival_time,departure_time,stop_id,stop_sequence",
      "g1,06:00:00,06:00:00,70321,1",
      "g1,08:00:00,08:00:00,70011,20",
      "g2,07:00:00,07:00:00,70321,1",
      "g2,09:00:00,09:00:00,70011,20",
    ].join("\n"),
  };
  const parsedGilroy = await parseCaltrainGtfsZip(makeZipBytes(gilroyFiles), "20261224", "gilroy");
  assert.equal(parsedGilroy.weekday.nb.length, 2);
  assert.equal(parsedGilroy.weekend.nb.length, 0);

  // 3. Renumbered stops.txt fallback resolves Sunnyvale by name
  const renumbered = makeSyntheticGtfsFiles();
  renumbered["stops.txt"] = [
    "stop_id,stop_name",
    "99221,Sunnyvale Caltrain Station Northbound",
    "99222,Sunnyvale Caltrain Station Southbound",
    "99229,Sunnyvale Elevator",
  ].join("\n");
  renumbered["stop_times.txt"] = renumbered["stop_times.txt"]
    .replaceAll(",70221,", ",99221,")
    .replaceAll(",70222,", ",99222,");
  const parsedRenumbered = await parseCaltrainGtfsZip(makeZipBytes(renumbered), "20261224");
  assert.equal(parsedRenumbered.weekday.nb.length, 34);
  assert.equal(parsedRenumbered.weekday.sb.length, 34);

  // 4. Local train 1 stop north of SJ Diridon (Santa Clara) is NOT tagged Nonstop
  const santaClaraFiles = {
    "feed_info.txt": "feed_start_date,feed_end_date\n20260131,20270131\n",
    "routes.txt": "route_id,route_short_name\nR_LOC,Local\nR_EXP,Express\n",
    "calendar.txt":
      "service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\nwk,1,1,1,1,1,0,0,20260131,20270131\nwe,0,0,0,0,0,1,1,20260131,20270131\n",
    "trips.txt": [
      "route_id,service_id,trip_id,trip_short_name,trip_headsign",
      "R_LOC,wk,sc1,102,San Jose Diridon",
      "R_EXP,wk,sc2,502,San Jose Diridon",
    ].join("\n"),
    "stop_times.txt": [
      "trip_id,arrival_time,departure_time,stop_id,stop_sequence",
      "sc1,07:00:00,07:00:00,70242,10",
      "sc1,07:08:00,07:08:00,70262,11",
      "sc2,07:15:00,07:15:00,70242,10",
      "sc2,07:21:00,07:21:00,70262,11",
    ].join("\n"),
  };
  const parsedSc = await parseCaltrainGtfsZip(
    makeZipBytes(santaClaraFiles),
    "20261224",
    "santa_clara"
  );
  assert.equal(parsedSc.weekday.sb[0][4], "SJ", "Local 1 stop from Diridon must NOT be Nonstop");
  assert.equal(parsedSc.weekday.sb[1][4], "Nonstop", "Express 1 stop from Diridon IS Nonstop");
});

test("parseCaltrainGtfsZip rejects corrupt, truncated, sparse, and physically impossible GTFS zips", async () => {
  // 1. Too small / missing EOCD / random garbage
  await assert.rejects(() => parseCaltrainGtfsZip(new Uint8Array([1, 2, 3]), "20261224"));
  await assert.rejects(() => parseCaltrainGtfsZip(new Uint8Array(200), "20261224"));

  // 2. Truncated valid zip
  const goodZip = makeZipBytes(makeSyntheticGtfsFiles());
  await assert.rejects(() =>
    parseCaltrainGtfsZip(goodZip.subarray(0, Math.floor(goodZip.length / 2)), "20261224")
  );

  // 3. Missing required stop_times.txt
  const { "stop_times.txt": _ignored, ...missingStopTimes } = makeSyntheticGtfsFiles();
  await assert.rejects(() => parseCaltrainGtfsZip(makeZipBytes(missingStopTimes), "20261224"));

  // 4. Too few weekday trips (< 30)
  const sparse = makeSyntheticGtfsFiles({ wkNbCount: 10 });
  await assert.rejects(() => parseCaltrainGtfsZip(makeZipBytes(sparse), "20261224"));

  // 5. Physically impossible durations (NB 120m > 95m, SB 3m < 6m)
  const badNbDur = makeSyntheticGtfsFiles({ nbDur: 120 });
  await assert.rejects(() => parseCaltrainGtfsZip(makeZipBytes(badNbDur), "20261224"));
  const badSbDur = makeSyntheticGtfsFiles({ sbDur: 3 });
  await assert.rejects(() => parseCaltrainGtfsZip(makeZipBytes(badSbDur), "20261224"));

  // 6. Corrupt / unknown packed state degrades cleanly to null
  assert.equal(await unpackScheduleState(null), null);
  assert.equal(await unpackScheduleState({ v: 99, wn: "bad" }), null);
  assert.equal(
    await unpackScheduleState({ v: 1, fs: "20260131", fe: "20270131", wn: "bad:data" }),
    null
  );
  assert.equal(await unpackScheduleState({ v: 2, st: "sunnyvale", z: "!!!not-base64!!!" }), null);
});

test("shouldSyncGtfs enforces cold sync, v1->v2 upgrade with backoff, 6h/30m failure backoff, 7d cadence, and feed_end expiry", async () => {
  const baseSec = 1_798_171_200;
  const validState = await packScheduleState(SCHEDULE, { ok_at: baseSec, try_at: baseSec });
  assert.ok(validState);

  // Cold start (empty state) triggers sync immediately
  assert.equal(shouldSyncGtfs(null, baseSec, "20261224"), true);
  assert.equal(shouldSyncGtfs({}, baseSec, "20261224"), true);

  // Failed cold start respects 6h backoff for Sunnyvale, 30m initial backoff for other stations
  assert.equal(shouldSyncGtfs({ v: 2, try_at: baseSec }, baseSec + 3600, "20261224"), false);
  assert.equal(
    shouldSyncGtfs({ v: 2, try_at: baseSec }, baseSec + GTFS_RETRY_BACKOFF_SEC, "20261224"),
    true
  );
  assert.equal(
    shouldSyncGtfs(
      { v: 2, st: "palo_alto", try_at: baseSec },
      baseSec + 10 * 60,
      "20261224",
      "palo_alto"
    ),
    false
  );
  assert.equal(
    shouldSyncGtfs(
      { v: 2, st: "palo_alto", try_at: baseSec },
      baseSec + 31 * 60,
      "20261224",
      "palo_alto"
    ),
    true
  );

  // Legacy v1 state respects try_at backoff before upgrading to v2 (prevents outage hammering)
  const legacyV1 = {
    v: 1,
    st: "san_francisco",
    ok_at: baseSec,
    try_at: baseSec,
    wn: "",
    ws: "420:102:C:15:J",
    en: "",
    es: "",
  };
  assert.equal(shouldSyncGtfs(legacyV1, baseSec + 3600, "20261224", "san_francisco"), false);
  assert.equal(
    shouldSyncGtfs(legacyV1, baseSec + GTFS_RETRY_BACKOFF_SEC, "20261224", "san_francisco"),
    true
  );

  // Warm valid v2 cache skips sync until 7 days pass
  assert.equal(shouldSyncGtfs(validState, baseSec + 86400, "20261225"), false);
  assert.equal(shouldSyncGtfs(validState, baseSec + GTFS_REFRESH_SEC, "20261231"), true);

  // Expired feed (todayYmd >= feed_end) triggers sync once 6h backoff clears
  assert.equal(shouldSyncGtfs(validState, baseSec + 3600, "20270131"), false);
  assert.equal(shouldSyncGtfs(validState, baseSec + GTFS_RETRY_BACKOFF_SEC, "20270131"), true);

  // Switching station invalidates cached Sunnyvale state immediately even within 6h backoff
  assert.equal(shouldSyncGtfs(validState, baseSec + 60, "20261224", "palo_alto"), true);
  assert.equal(await unpackScheduleState(validState, "palo_alto"), null);
});

test("Audit regressions: DST day-shift, post-midnight dedup, 23:58/23:59 webhook window, weather-local sun_line, and dynamic station weather coords", async () => {
  // 1. Fall-back DST Sunday 00:30 PDT: next morning is Monday (weekday train 101 at 4:57 AM), NOT weekend 601
  const fallBackLate = new Date("2026-11-01T23:50:00-08:00"); // Sun 11:50 PM PST
  const nextNb = getScheduledDepartures("nb", fallBackLate, 4);
  assert.equal(
    nextNb[0].train,
    "101",
    "Monday first train after Fall Back Sunday must be weekday 101"
  );

  // 2. Post-midnight live train 174 (delayed to 12:32 AM) is not duplicated by yesterday's dayOffset=-1 schedule entry
  const afterMidnight = new Date("2026-12-25T00:25:00-08:00"); // Fri 12:25 AM PST (Thu night 174 at 1468 = 00:28)
  const postMidnightFill = getScheduledDepartures("sb", afterMidnight, 4, new Set(["174"]));
  assert.ok(
    !postMidnightFill.some((r) => r.train === "174"),
    "excludeTrains must also exclude dayOffset=-1 post-midnight trains"
  );

  // 3. Custom weather_location sun_line uses weather-local current.time, not Pacific minOfDay
  const nowPartsPacificMorning = getPacificParts(new Date("2026-12-24T08:00:00-08:00")); // 8:00 AM PST
  const londonEveningWx = parseOpenMeteo(
    JSON.stringify({
      current: { time: "2026-12-24T17:30", temperature_2m: 9, weather_code: 0, is_day: 0 },
      hourly: { temperature_2m: Array(24).fill(9) },
      daily: {
        temperature_2m_max: [11],
        temperature_2m_min: [5],
        precipitation_probability_max: [10],
        sunset: ["2026-12-24T15:56"],
        sunrise: ["2026-12-24T08:05", "2026-12-25T08:06"],
      },
    }),
    nowPartsPacificMorning,
    "51.51, -0.13",
    true
  );
  assert.equal(
    londonEveningWx.sun_line,
    "Sunrise 08:06",
    "Non-Pacific location must compare current.time against sunset"
  );

  // Pre-sunrise morning shows today's sunrise instead of evening sunset
  const preSunriseWx = parseOpenMeteo(
    JSON.stringify({
      current: { time: "2026-12-24T06:15", temperature_2m: 48, weather_code: 0, is_day: 0 },
      hourly: { temperature_2m: Array(24).fill(55) },
      daily: {
        temperature_2m_max: [62],
        temperature_2m_min: [44],
        precipitation_probability_max: [5],
        sunset: ["2026-12-24T16:55"],
        sunrise: ["2026-12-24T07:20", "2026-12-25T07:21"],
      },
    }),
    getPacificParts(new Date("2026-12-24T06:15:00-08:00")),
    "Sunnyvale, CA",
    false
  );
  assert.equal(preSunriseWx.sun_line, "Sunrise 7:20 AM");

  // 5. buildBoardPayload uses selected station's coordinates for Open-Meteo (not hardcoded Sunnyvale)
  const urls = [];
  const paBoard = await buildBoardPayload({
    stationId: "palo_alto",
    now: new Date("2026-12-24T08:00:00-08:00"),
    fetchImpl: async (url) => {
      urls.push(String(url));
      return new Response("offline", { status: 503 });
    },
  });
  assert.equal(paBoard.station, "Palo Alto");
  assert.equal(paBoard.zone, "Zone 3");
  const wxReq = urls.find((u) => u.includes("open-meteo.com"));
  assert.ok(wxReq?.includes("latitude=37.4435&longitude=-122.1646"));
});

test("Stage 6D boundary conditions: overtakes, simultaneous arrival, 1h/3h gaps, short-turn Next, canceled chains, 24h, midnight, and weather extremes", async () => {
  const fixedNow = new Date("2026-12-24T15:25:00Z"); // 7:25 AM PST Thu
  const mkVisit = (train, lineRef, aimedIso, expectedIso, dest = "San Francisco", status = "") => ({
    MonitoredVehicleJourney: {
      LineRef: lineRef,
      FramedVehicleJourneyRef: { DatedVehicleJourneyRef: train },
      DestinationName: dest,
      MonitoredCall: {
        AimedDepartureTime: aimedIso,
        ExpectedDepartureTime: expectedIso || aimedIso,
        ...(status ? { DepartureStatus: status } : {}),
      },
    },
  });
  const wrapSiri = (visits) =>
    JSON.stringify({
      ServiceDelivery: { StopMonitoringDelivery: { MonitoredStopVisit: visits } },
    });

  // 1. Express overtakes Local (negative deltaMin = -6 min), simultaneous arrival (0 min), and 1h+ gaps
  const overtakeNb = wrapSiri([
    // Local 111 (64m) at 7:30 -> arrives 8:34 AM
    mkVisit("111", "Local Weekday", "2026-12-24T15:30:00Z", "2026-12-24T15:30:00Z"),
    // Express 507 (50m) at 7:38 -> arrives 8:28 AM (-6 min faster!)
    mkVisit("507", "Express", "2026-12-24T15:38:00Z", "2026-12-24T15:38:00Z"),
  ]);
  // 2. Hero terminates at Tamien, next train goes to San Jose (dest mismatch -> "Next: San Jose ...")
  const shortTurnSb = wrapSiri([
    mkVisit("124", "Local Weekday", "2026-12-24T15:30:00Z", "2026-12-24T15:30:00Z", "Tamien"),
    mkVisit(
      "126",
      "Local Weekday",
      "2026-12-24T16:00:00Z",
      "2026-12-24T16:00:00Z",
      "San Jose Diridon"
    ),
  ]);
  const b1 = await buildBoardPayload({
    apiKey: "k",
    now: fixedNow,
    fetchImpl: async (url) => {
      const u = String(url);
      if (u.includes("stopCode=70221")) return new Response(overtakeNb, { status: 200 });
      if (u.includes("stopCode=70222")) return new Response(shortTurnSb, { status: 200 });
      return new Response("offline", { status: 503 });
    },
  });
  assert.equal(b1.nb[0].arr_line, "Arrives 8:34 AM");
  assert.equal(b1.nb[0].miss_line, "If missed: SF 8:28 AM (-6 min)");
  assert.equal(b1.nb[1].follow_lbl, "Express 507");
  assert.equal(b1.nb[1].follow_arr, "8:28a");
  assert.equal(b1.sb[0].hero_sub, "Local 124 · 20 min");
  assert.equal(b1.sb[0].track_stops[b1.sb[0].track_stops.length - 1].name, "Tamien");
  assert.match(b1.sb[0].arr_line, /^Arrives Tamien /);
  assert.match(b1.sb[0].miss_line, /^Next: San Jose /);

  // 3. Simultaneous arrival (0 min -> "(same)"), +60 min ("(+1 hr)"), +75 min ("(+1h 15m)"), +240 min (no delta tag)
  const sameNb = wrapSiri([
    mkVisit("111", "Local Weekday", "2026-12-24T15:30:00Z", "2026-12-24T15:30:00Z"), // +64m -> 8:34 AM
    mkVisit("507", "Express", "2026-12-24T15:44:00Z", "2026-12-24T15:44:00Z"), // +50m -> 8:34 AM (same!)
  ]);
  const hrSb = wrapSiri([
    mkVisit(
      "902",
      "Local Weekday",
      "2026-12-24T15:30:00Z",
      "2026-12-24T15:30:00Z",
      "San Jose Diridon"
    ),
    mkVisit(
      "904",
      "Local Weekday",
      "2026-12-24T16:30:00Z",
      "2026-12-24T16:30:00Z",
      "San Jose Diridon"
    ), // +60m exact
  ]);
  const b2 = await buildBoardPayload({
    apiKey: "k",
    now: fixedNow,
    fetchImpl: async (url) => {
      const u = String(url);
      if (u.includes("stopCode=70221")) return new Response(sameNb, { status: 200 });
      if (u.includes("stopCode=70222")) return new Response(hrSb, { status: 200 });
      return new Response("offline", { status: 503 });
    },
  });
  assert.equal(b2.nb[0].miss_line, "If missed: SF 8:34 AM (same)");
  assert.equal(b2.sb[0].miss_line, "If missed: SJ 8:45 AM (+1 hr)");

  const hr15Sb = wrapSiri([
    mkVisit(
      "902",
      "Local Weekday",
      "2026-12-24T15:30:00Z",
      "2026-12-24T15:30:00Z",
      "San Jose Diridon"
    ),
    mkVisit(
      "904",
      "Local Weekday",
      "2026-12-24T16:45:00Z",
      "2026-12-24T16:45:00Z",
      "San Jose Diridon"
    ), // +75m
  ]);
  const b2b = await buildBoardPayload({
    apiKey: "k",
    now: fixedNow,
    fetchImpl: async (url) => {
      const u = String(url);
      if (u.includes("stopCode=70222")) return new Response(hr15Sb, { status: 200 });
      return new Response("offline", { status: 503 });
    },
  });
  assert.equal(b2b.sb[0].miss_line, "If missed: SJ 9:00 AM (+1h 15m)");

  // 4. Hero canceled + 2nd train canceled -> skips 2nd train and points miss_line to 3rd running train
  const skipCanceledNb = wrapSiri([
    mkVisit("507", "Express", "2026-12-24T15:32:00Z", "2026-12-24T15:32:00Z", "SF", "cancelled"),
    mkVisit("111", "Local", "2026-12-24T15:42:00Z", "2026-12-24T15:42:00Z", "SF", "cancelled"),
    mkVisit("409", "Limited", "2026-12-24T15:57:00Z", "2026-12-24T15:57:00Z", "SF"),
    mkVisit("113", "Local", "2026-12-24T16:12:00Z", "2026-12-24T16:12:00Z", "SF"),
  ]);
  // All 4 SB canceled -> miss_line empty, follow_arr = "Canceled"
  const allCanceledSb = wrapSiri([
    mkVisit("404", "Limited", "2026-12-24T15:43:00Z", "2026-12-24T15:43:00Z", "SJ", "cancelled"),
    mkVisit("106", "Local", "2026-12-24T15:58:00Z", "2026-12-24T15:58:00Z", "SJ", "cancelled"),
    mkVisit("506", "Express", "2026-12-24T16:09:00Z", "2026-12-24T16:09:00Z", "SJ", "cancelled"),
    mkVisit("108", "Local", "2026-12-24T16:28:00Z", "2026-12-24T16:28:00Z", "SJ", "cancelled"),
  ]);
  const b3 = await buildBoardPayload({
    apiKey: "k",
    now: fixedNow,
    fetchImpl: async (url) => {
      const u = String(url);
      if (u.includes("stopCode=70221")) return new Response(skipCanceledNb, { status: 200 });
      if (u.includes("stopCode=70222")) return new Response(allCanceledSb, { status: 200 });
      return new Response("offline", { status: 503 });
    },
  });
  assert.equal(b3.nb[0].arr_line, "");
  assert.deepEqual(b3.nb[0].track_stops, []);
  assert.equal(b3.nb[0].miss_line, "Next: San Francisco 8:53 AM");
  assert.equal(b3.nb[1].follow_lbl, "Local 111");
  assert.equal(b3.nb[1].follow_arr, "Canceled");
  assert.equal(b3.sb[0].miss_line, "");
  assert.deepEqual(b3.sb[0].track_stops, []);
  assert.equal(b3.sb[1].follow_arr, "Canceled");
  assert.equal(b3.sb[2].follow_lbl, "Express 506");

  // 5. Midnight rollover (11:55 PM -> 12:35 AM -> arrives 1:39 AM; next morning gap > 180m omits delta)
  const midnightBoard = await buildBoardPayload({
    now: new Date("2026-12-24T23:55:00-08:00"),
    forceFallback: true,
  });
  assert.equal(midnightBoard.nb[0].mer, "AM");
  assert.match(midnightBoard.nb[0].arr_line, /^Arrives \d{1,2}:\d{2} AM$/);
  assert.doesNotMatch(
    midnightBoard.nb[0].miss_line,
    /\(\+\d{3}/,
    "Overnight >3h gap must not display bloated +300 min tag"
  );

  // 6. 24-hour clock mode across hero, arr_line, miss_line, follow_arr, track_stops, and sun_line
  const board24 = await buildBoardPayload({
    now: fixedNow,
    use24h: true,
    forceFallback: true,
  });
  assert.equal(board24.nb[0].mer, "");
  assert.match(board24.nb[0].dep, /^\d{2}:\d{2}$/);
  assert.match(board24.nb[0].arr_line, /^Arrives \d{2}:\d{2}$/);
  assert.match(board24.nb[0].miss_line, /^If missed: SF \d{2}:\d{2} \(\+\d+ min\)$/);
  assert.match(board24.nb[1].follow_arr, /^\d{2}:\d{2}$/);
  assert.ok(
    board24.nb[0].track_stops.every((s) => s.time === "skips" || /^\d{2}:\d{2}$/.test(s.time)),
    "24h mode must format all track_stops times as HH:MM"
  );

  // 7. Weather boundary conditions: exact rain_warn threshold (29% false vs 30% true) and extreme negative/3-digit temps
  const mkWx = (temp, hi, lo, rainPct) =>
    parseOpenMeteo(
      JSON.stringify({
        current: {
          time: "2026-12-24T12:00",
          temperature_2m: temp,
          apparent_temperature: temp - 2,
          weather_code: 0,
          is_day: 1,
        },
        hourly: {
          temperature_2m: Array(24).fill(temp),
          precipitation_probability: Array(24).fill(0),
          weather_code: Array(24).fill(0),
        },
        daily: {
          temperature_2m_max: [hi],
          temperature_2m_min: [lo],
          precipitation_probability_max: [rainPct],
          sunset: ["2026-12-24T16:55"],
          sunrise: ["2026-12-24T07:20", "2026-12-25T07:21"],
        },
      }),
      getPacificParts(fixedNow),
      "Sunnyvale, CA",
      false
    );
  assert.equal(mkWx(62, 72, 51, 29).rain_warn, false, "29% rain must not trigger rain_warn");
  assert.equal(mkWx(62, 72, 51, 30).rain_warn, true, "30% rain must trigger rain_warn");
  const cold = mkWx(-12.4, -4.6, -18.2, 0);
  assert.equal(cold.now, "-12°");
  assert.equal(cold.now_3digit, true);
  assert.equal(cold.high, "-5°");
  assert.equal(cold.low, "-18°");
  const hot = mkWx(104.3, 108.7, 74.1, 100);
  assert.equal(hot.now, "104°");
  assert.equal(hot.now_3digit, true);
  assert.equal(hot.high, "109°");
  assert.equal(hot.rain, "100% rain");
  assert.equal(hot.rain_warn, true);
});

test("Route track waypoints: resolution, corridor ordering, auto-SJ on Tamien, express skips, live delay shift, and cache invalidation", async () => {
  // 1. Default Sunnyvale waypoints
  const svlDef = resolveWaypoints("sunnyvale");
  assert.deepEqual(
    svlDef.nb.map((s) => s.id),
    ["mountain_view", "palo_alto", "san_mateo"]
  );
  assert.deepEqual(
    svlDef.sb.map((s) => s.id),
    ["lawrence", "santa_clara"]
  );
  assert.deepEqual(
    svlDef.sbTracked.map((s) => s.id),
    ["lawrence", "santa_clara", "sj_diridon"]
  );
  assert.equal(stationTrackName("sj_diridon"), "San Jose");
  assert.equal(stationTrackName("south_sf"), "South SF");
  assert.equal(stationTrackName("california_ave"), "California Ave");

  // 2. Explicit user stops: deduplicated, corridor-sorted, wrong-direction filtered, "none" hides all
  const customWp = resolveWaypoints("sunnyvale", {
    nbStops: ["millbrae", "palo_alto", "lawrence", "palo_alto", "san_francisco"],
    sbStops: ["none", "none", "none"],
  });
  assert.deepEqual(
    customWp.nb.map((s) => s.id),
    ["palo_alto", "millbrae"]
  );
  assert.deepEqual(customWp.sb, []);

  // 3. Terminal station waypoints stay clean
  assert.deepEqual(resolveWaypoints("san_francisco").nb, []);
  assert.deepEqual(resolveWaypoints("gilroy").sb, []);

  // 4. Sunnyvale NB Express, SB Nonstop Express (skips), and SB Tamien (auto-SJ = 4 rows)
  const peakNow = new Date("2026-12-24T07:05:00-08:00"); // 7:05 AM Thu
  const peakBoard = await buildBoardPayload({ now: peakNow, forceFallback: true });
  // Next SB train after 7:05 AM is 502 Express Nonstop at 7:09 AM -> skips Lawrence & Santa Clara, ends at San Jose
  assert.equal(peakBoard.sb[0].train, "502");
  assert.deepEqual(peakBoard.sb[0].track_stops, [
    { kind: "skip", name: "Lawrence", time: "skips" },
    { kind: "skip", name: "Santa Clara", time: "skips" },
    { kind: "end", name: "San Jose", time: "7:20 AM" },
  ]);

  // Weekend Tamien train 606 at 9:59 AM -> Lawrence, Santa Clara, auto-SJ, Tamien (4 rows)
  const wkndNow = new Date("2026-12-26T09:50:00-08:00"); // Sat 9:50 AM
  const wkndBoard = await buildBoardPayload({ now: wkndNow, forceFallback: true });
  assert.equal(wkndBoard.sb[0].train, "606");
  assert.equal(wkndBoard.sb[0].track_stops.length, 4);
  assert.deepEqual(
    wkndBoard.sb[0].track_stops.map((s) => [s.kind, s.name]),
    [
      ["stop", "Lawrence"],
      ["stop", "Santa Clara"],
      ["stop", "San Jose"],
      ["end", "Tamien"],
    ]
  );

  // 5. Live +8 min delay on Express 507 shifts every intermediate stop and terminus arrival by +8 min!
  const delayed507 = JSON.stringify({
    ServiceDelivery: {
      StopMonitoringDelivery: {
        MonitoredStopVisit: [
          {
            MonitoredVehicleJourney: {
              LineRef: "Express",
              FramedVehicleJourneyRef: { DatedVehicleJourneyRef: "507" },
              DestinationName: "San Francisco",
              MonitoredCall: {
                AimedDepartureTime: "2026-12-24T15:32:00Z", // 7:32 AM PST
                ExpectedDepartureTime: "2026-12-24T15:40:00Z", // 7:40 AM PST (+8 min!)
              },
            },
          },
        ],
      },
    },
  });
  const liveDelayBoard = await buildBoardPayload({
    apiKey: "k",
    now: new Date("2026-12-24T15:25:00Z"),
    fetchImpl: async (url) =>
      String(url).includes("stopCode=70221")
        ? new Response(delayed507, { status: 200 })
        : new Response("offline", { status: 503 }),
  });
  assert.equal(liveDelayBoard.nb[0].delay, 8);
  assert.equal(liveDelayBoard.nb[0].dep, "7:40");
  // Scheduled 507 offsets from Sunnyvale: MV +4m -> 7:44 AM, PA +11m -> 7:51 AM, SM +27m -> 8:07 AM, SF +50m -> 8:30 AM
  assert.deepEqual(liveDelayBoard.nb[0].track_stops, [
    { kind: "stop", name: "Mountain View", time: "7:44 AM" },
    { kind: "stop", name: "Palo Alto", time: "7:51 AM" },
    { kind: "stop", name: "San Mateo", time: "8:07 AM" },
    { kind: "end", name: "San Francisco", time: "8:30 AM" },
  ]);

  // 6. Changing waypoint config preserves valid cached timetable (no --:-- stranding on sync fail)
  //    while still triggering an immediate GTFS re-sync to fetch new waypoint offsets!
  const baseSec = 1_798_171_200;
  const packedDefault = await packScheduleState(SCHEDULE, { ok_at: baseSec, try_at: baseSec });
  assert.ok(packedDefault?.wp);
  const unpackedFallback = await unpackScheduleState(packedDefault, "sunnyvale", customWp);
  assert.ok(
    unpackedFallback && unpackedFallback.weekday.nb.length >= 30,
    "Mismatched waypoint signature must preserve valid cached timetable so departures never blank out"
  );
  assert.equal(
    shouldSyncGtfs(packedDefault, baseSec + 30, "20261224", "sunnyvale", true, customWp),
    true,
    "Changing waypoints must still trigger immediate GTFS sync"
  );

  // 7. Per-slot waypoint merging: hiding or editing ONE slot never wipes other Auto slots
  const hideOne = resolveWaypoints("sunnyvale", { nbStops: ["auto", "auto", "none"] });
  assert.deepEqual(
    hideOne.nb.map((s) => s.id),
    ["mountain_view", "palo_alto"],
    "Setting slot 3 to none must preserve Auto slots 1 & 2"
  );
  const overrideOne = resolveWaypoints("sunnyvale", { nbStops: ["millbrae", "auto", "auto"] });
  assert.deepEqual(
    overrideOne.nb.map((s) => s.id),
    ["palo_alto", "san_mateo", "millbrae"],
    "Setting slot 1 explicitly must preserve Auto slots 2 & 3 sorted in travel order"
  );
  const wrongDirOne = resolveWaypoints("sunnyvale", { nbStops: ["gilroy", "auto", "auto"] });
  assert.deepEqual(
    wrongDirOne.nb.map((s) => s.id),
    ["palo_alto", "san_mateo"],
    "Wrong-direction pick in slot 1 must be ignored without wiping Auto slots 2 & 3"
  );
});

test("Weather sparkline geometry, Adaptive Olive rain bars, dry day, sunrise/sunset, 24h labels, and offline fallback", () => {
  const nowParts = getPacificParts(new Date("2026-12-25T10:15:00-08:00")); // Fri Dec 25 10:15 AM PST
  const wetPayload = {
    current: {
      time: "2026-12-25T10:15",
      temperature_2m: 55.2,
      apparent_temperature: 52.8,
      weather_code: 0,
      is_day: 1,
    },
    hourly: {
      temperature_2m: [
        48, 48, 48, 48, 48, 48, 49, 49.2, 50.1, 52, 55, 57.4, 59.1, 60, 59.4, 58, 56.1, 54, 52.2,
        50.8, 49.8, 49, 48.5, 48,
      ],
      precipitation_probability: [
        5, 5, 5, 5, 5, 5, 10, 10, 10, 15, 15, 20, 25, 30, 45, 60, 75, 86, 80, 65, 40, 25, 10, 5,
      ],
      weather_code: [0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 2, 2, 3, 3, 3, 61, 61, 63, 63, 61, 61, 3, 2, 1],
    },
    daily: {
      temperature_2m_max: [60.1],
      temperature_2m_min: [48.9],
      precipitation_probability_max: [86],
      sunset: ["2026-12-25T16:56"],
      sunrise: ["2026-12-25T07:20", "2026-12-26T07:21"],
    },
  };

  const wet = parseOpenMeteo(wetPayload, nowParts, "Sunnyvale, CA", false);
  assert.equal(wet.date_label, "Fri Dec 25");
  assert.equal(wet.feels_line, "Clear · Feels 53°");
  assert.equal(wet.rain_peak_label, "86% · 5p");
  assert.equal(wet.sun_short, "4:56p");
  assert.equal(wet.sun_is_rise, false);
  assert.ok(wet.spark, "Expected precomputed sparkline");
  assert.match(wet.spark.path_d, /^M \d+\.\d+,\d+\.\d+ C /);
  assert.equal(wet.spark.has_rain, true);
  assert.ok(wet.spark.bars.length > 0);
  for (const b of wet.spark.bars) {
    assert.ok(
      Number.isInteger(b.x) && Number.isInteger(b.y) && Number.isInteger(b.h),
      "Rain bar rects must be integer-snapped"
    );
  }
  assert.deepEqual(wet.spark.labels, ["6a", "12p", "6p", "10p"]);
  assert.deepEqual(
    wet.parts.map((p) => p.icon),
    ["sun", "rain", "rain"]
  );

  // 24h mode uses 06 / 12 / 18 / 22 axis labels and 16:56 sunset
  const wet24 = parseOpenMeteo(wetPayload, nowParts, "Sunnyvale, CA", true);
  assert.equal(wet24.sun_short, "16:56");
  assert.equal(wet24.rain_peak_label, "86% · 17");
  assert.deepEqual(wet24.spark?.labels, ["06", "12", "18", "22"]);

  // Dry day -> zero rain bars, "0%" peak label, long condition omits "· Feels" cleanly
  const dry = parseOpenMeteo(
    {
      current: {
        time: "2026-12-25T06:15",
        temperature_2m: 64,
        apparent_temperature: 63,
        weather_code: 2,
        is_day: 1,
      },
      hourly: {
        temperature_2m: Array(24).fill(64),
        precipitation_probability: Array(24).fill(0),
        weather_code: Array(24).fill(0),
      },
      daily: {
        temperature_2m_max: [70],
        temperature_2m_min: [52],
        precipitation_probability_max: [0],
        sunset: ["2026-12-25T16:56"],
        sunrise: ["2026-12-25T07:20", "2026-12-26T07:21"],
      },
    },
    nowParts,
    "Sunnyvale, CA",
    false
  );
  assert.equal(dry.feels_line, "Partly Cloudy");
  assert.equal(dry.rain_peak_label, "0%");
  assert.equal(dry.sun_is_rise, true);
  assert.equal(dry.sun_short, "7:20a");
  assert.equal(dry.spark?.has_rain, false);
  assert.deepEqual(dry.spark?.bars, []);

  // Missing hourly data degrades cleanly to spark: null
  const noHourly = parseOpenMeteo(
    { current: { temperature_2m: 55, weather_code: 0, is_day: 1 }, daily: {} },
    nowParts
  );
  assert.equal(noHourly.spark, null);
});

test("CALTRAIN_STATIONS catalog, resolveStation, and parseWeatherLocation invariants", () => {
  const entries = Object.entries(CALTRAIN_STATIONS);
  assert.equal(entries.length, 30);

  const nbStops = new Set();
  const sbStops = new Set();
  for (const [id, st] of entries) {
    assert.ok(st.name.length > 0 && st.name.length <= 20, `Station name too long: ${st.name}`);
    assert.match(st.zone, /^Zone [1-6]$/, `Bad zone for ${id}`);
    assert.match(st.nb, /^70\d{3}$/, `Bad NB stop for ${id}`);
    assert.match(st.sb, /^70\d{3}$/, `Bad SB stop for ${id}`);
    assert.ok(!nbStops.has(st.nb), `Duplicate NB stop ${st.nb}`);
    assert.ok(!sbStops.has(st.sb), `Duplicate SB stop ${st.sb}`);
    nbStops.add(st.nb);
    sbStops.add(st.sb);
    assert.ok(st.lat > 36.9 && st.lat < 37.9, `Lat out of corridor bounds for ${id}`);
    assert.ok(st.lon > -122.6 && st.lon < -121.4, `Lon out of corridor bounds for ${id}`);
  }

  assert.equal(resolveStation("palo_alto").name, "Palo Alto");
  assert.equal(resolveStation("SUNNYVALE").nb, "70221");
  assert.equal(resolveStation("nonexistent").id, "sunnyvale");
  assert.equal(resolveStation("").id, "sunnyvale");

  // parseWeatherLocation parses valid lat,lon and falls back to station coords on blank/invalid
  const pa = resolveStation("palo_alto");
  assert.deepEqual(parseWeatherLocation("", pa), {
    lat: pa.lat,
    lon: pa.lon,
    custom: false,
    fallbackLabel: "Palo Alto, CA",
  });
  assert.deepEqual(parseWeatherLocation("37.7749, -122.4194", pa), {
    lat: 37.7749,
    lon: -122.4194,
    custom: true,
    fallbackLabel: "37.77, -122.42",
  });
  assert.equal(parseWeatherLocation("999, 999", pa).custom, false);
  assert.equal(parseWeatherLocation("not-coords", pa).custom, false);
  assert.deepEqual(parseWeatherLocation({ lat: 37.7749, lon: -122.4194 }, pa), {
    lat: 37.7749,
    lon: -122.4194,
    custom: true,
    fallbackLabel: "37.77, -122.42",
  });
  assert.deepEqual(parseWeatherLocation({ latitude: 40.7128, longitude: -74.006 }, pa), {
    lat: 40.7128,
    lon: -74.006,
    custom: true,
    fallbackLabel: "40.71, -74.01",
  });
});

test("Hardening regressions: alert/train XSS sanitization, zip-bomb cap, remaining-hours rain peak, DST hourly lookup, custom TZ date, and observed holidays", async () => {
  // 1. Alert HTML & control-char stripping
  const xssAlertRaw = JSON.stringify({
    Entities: [
      {
        Id: "xss",
        Alert: {
          ActivePeriods: [],
          InformedEntities: [{ AgencyId: "CT" }],
          Effect: 3,
          HeaderText: {
            Translations: [
              {
                Text: "<script>alert(1)</script>Major delay near\u0007 <b>Palo Alto</b> up to 20 min.",
                Language: "en",
              },
            ],
          },
        },
      },
    ],
  });
  const parsedAlert = parseServiceAlerts(xssAlertRaw, Date.parse("2026-12-25T20:00:00Z"));
  assert.equal(parsedAlert.active, true);
  assert.ok(
    !parsedAlert.text.includes("<"),
    `Alert must strip HTML tags, got "${parsedAlert.text}"`
  );
  assert.ok(!parsedAlert.text.includes("\u0007"), "Alert must strip control characters");
  assert.match(parsedAlert.text, /Major delay near Palo Alto up to 20 min/);

  // 2. Hostile live 511 train ID sanitization
  const nowMs = Date.parse("2026-12-24T15:25:00Z");
  const xssVisitRaw = JSON.stringify({
    ServiceDelivery: {
      StopMonitoringDelivery: {
        MonitoredStopVisit: [
          {
            MonitoredVehicleJourney: {
              LineRef: "Express",
              FramedVehicleJourneyRef: { DatedVehicleJourneyRef: '507<img src=x>"' },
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
  });
  const sanitizedRows = parseStopMonitoring(xssVisitRaw, "nb", nowMs);
  assert.equal(sanitizedRows.length, 1);
  assert.ok(!/[<>"']/.test(sanitizedRows[0].train), "Live train ID must strip HTML metacharacters");
  assert.ok(sanitizedRows[0].train.length <= 12);

  // 3. Zip-bomb protection: reject declared huge uncompSize AND spoofed-header huge stream
  const bombZip = makeZipBytes({ "trips.txt": "x".repeat(100) });
  const dv = new DataView(bombZip.buffer, bombZip.byteOffset, bombZip.byteLength);
  let cdPos = -1;
  for (let i = 0; i < bombZip.length - 46; i++) {
    if (dv.getUint32(i, true) === 0x02014b50) {
      cdPos = i;
      break;
    }
  }
  assert.ok(cdPos >= 0);
  dv.setUint32(cdPos + 24, 30 * 1024 * 1024, true);
  await assert.rejects(
    () => new ZipArchive(bombZip).extractFiles(["trips.txt"]),
    /exceeds decompressed size limit/
  );
  const bigComp = new Uint8Array(deflateRawSync(Buffer.alloc(4096, 65)));
  await assert.rejects(() => inflateRawWithLimit(bigComp, 1024), /exceeds 1024 byte safety limit/);

  // 4. Afternoon rain_peak_label ignores morning rain that already passed
  const aftParts = getPacificParts(new Date("2026-12-25T12:26:00-08:00"));
  const morningRainOnly = parseOpenMeteo(
    {
      current: { time: "2026-12-25T12:26", temperature_2m: 58, weather_code: 0, is_day: 1 },
      hourly: {
        temperature_2m: Array.from({ length: 24 }, (_, h) => 50 + Math.min(10, Math.abs(h - 14))),
        precipitation_probability: Array.from({ length: 24 }, (_, h) => (h === 6 ? 22 : 0)),
        weather_code: Array(24).fill(0),
      },
      daily: {
        temperature_2m_max: [60],
        temperature_2m_min: [49],
        precipitation_probability_max: [22],
        sunset: ["2026-12-25T16:56"],
        sunrise: ["2026-12-25T07:20", "2026-12-26T07:21"],
      },
    },
    aftParts
  );
  assert.equal(
    morningRainOnly.rain_peak_label,
    "0%",
    "12:26 PM board must not advertise 6a rain that already passed"
  );
  assert.equal(morningRainOnly.spark?.bars.length, 1, "Morning rain bar remains visible on chart");

  // 5. DST spring-forward (23-hour day missing 02:00) aligns hourly.time cleanly without 1h drift
  const dstHours = [];
  const dstTemps = [];
  for (let h = 0; h < 24; h++) {
    if (h === 2) continue;
    dstHours.push(`2026-03-08T${String(h).padStart(2, "0")}:00`);
    dstTemps.push(h === 8 ? 51 : h === 13 ? 67 : h === 19 ? 59 : 55);
  }
  const dstWx = parseOpenMeteo(
    {
      current: { time: "2026-03-08T10:00", temperature_2m: 58, weather_code: 0, is_day: 1 },
      hourly: {
        time: dstHours,
        temperature_2m: dstTemps,
        precipitation_probability: Array(dstHours.length).fill(0),
        weather_code: Array(dstHours.length).fill(0),
      },
      daily: {
        temperature_2m_max: [67],
        temperature_2m_min: [49],
        precipitation_probability_max: [0],
        sunset: ["2026-03-08T19:08"],
        sunrise: ["2026-03-08T07:28", "2026-03-09T07:27"],
      },
    },
    getPacificParts(new Date("2026-03-08T10:00:00-07:00"))
  );
  assert.deepEqual(
    dstWx.parts.map((p) => p.t),
    ["51°", "67°", "59°"],
    "DST 23h hourly.time lookup must align Morning/Midday/Evening without 1-hour shift"
  );

  // 6. Custom weather_location in another timezone derives date_label from cur.time
  const tokyoWx = parseOpenMeteo(
    {
      current: { time: "2026-12-26T05:26", temperature_2m: 44, weather_code: 0, is_day: 0 },
      hourly: { temperature_2m: Array(24).fill(45) },
      daily: {
        temperature_2m_max: [50],
        temperature_2m_min: [40],
        precipitation_probability_max: [0],
        sunset: ["2026-12-26T16:34"],
        sunrise: ["2026-12-26T06:48", "2026-12-27T06:48"],
      },
    },
    aftParts
  );
  assert.equal(tokyoWx.date_label, "Sat Dec 26");

  // 7. Observed weekday federal holidays
  const clk = new ClockFormatter();
  assert.equal(clk.isCaltrainHoliday(7, 3, "Fri"), true, "Observed Independence Day (Fri Jul 3)");
  assert.equal(clk.isCaltrainHoliday(7, 5, "Mon"), true, "Observed Independence Day (Mon Jul 5)");
  assert.equal(clk.isCaltrainHoliday(12, 31, "Fri"), true, "Observed New Year's Day (Fri Dec 31)");
  assert.equal(clk.isCaltrainHoliday(7, 3, "Thu"), false, "Regular Thu Jul 3 is not a holiday");

  // 8. Weekday-only & weekend-only station empty labels
  assert.equal(directionLabelsForStation("gilroy", true).nb_empty_label, "Weekdays only");
  assert.equal(directionLabelsForStation("gilroy", true).sb_empty_label, "Terminus");
  assert.equal(directionLabelsForStation("broadway", false).nb_empty_label, "Weekends only");
  assert.equal(directionLabelsForStation("broadway", true).nb_empty_label, "No departures");
});

test("Stale-direction & lead-time regressions: exact-second cutoff, departed status, walk buffer, merge guard, and 30s sweep", async () => {
  // 1. Reproduces live 11:41:08 AM log: train departing 8s ago MUST be dropped even at minLeadMin=0
  const zeroBoard = new BoardBuilder({ minLeadMin: 0 });
  const now1141 = Date.parse("2026-12-25T19:41:08Z"); // 11:41:08 AM PST
  const staleLiveRaw = make511Payload([
    makeVisit({
      train: "623",
      lineRef: "Local Weekend",
      aimed: "2026-12-25T19:41:00Z",
      expected: "2026-12-25T19:41:00Z", // 8s in the past (old 60s grace wrongly kept it!)
    }),
    makeVisit({
      train: "625",
      lineRef: "Local Weekend",
      aimed: "2026-12-25T20:11:00Z",
      expected: "2026-12-25T20:11:06Z",
    }),
  ]);
  const parsedZero = zeroBoard.parseStopMonitoring(staleLiveRaw, "nb", now1141);
  assert.deepEqual(
    parsedZero.map((r) => r.train),
    ["625"],
    "Train departed 8s ago must never remain in hero slot even when minLeadMin=0"
  );

  // 2. Explicit DepartureStatus/ArrivalStatus = "departed" is dropped even if expected time is future
  const departedRaw = make511Payload([
    makeVisit({
      train: "623",
      lineRef: "Local Weekend",
      aimed: "2026-12-25T19:41:00Z",
      expected: "2026-12-25T19:45:00Z",
      status: "departed",
    }),
    makeVisit({
      train: "625",
      lineRef: "Local Weekend",
      aimed: "2026-12-25T20:11:00Z",
      expected: "2026-12-25T20:11:00Z",
    }),
  ]);
  const parsedDeparted = zeroBoard.parseStopMonitoring(departedRaw, "nb", now1141);
  assert.deepEqual(
    parsedDeparted.map((r) => r.train),
    ["625"],
    "DepartureStatus=departed must always be filtered out"
  );

  // 3. Scheduled departures must check exact seconds (9:41:55 PM must drop 9:41:00 PM even at minLeadMin=0)
  const at94155 = new Date("2026-12-25T21:41:55-08:00");
  const schedZero = zeroBoard.getScheduledDepartures("nb", at94155, 4);
  assert.notEqual(
    schedZero[0].dep,
    "9:41",
    "Scheduled 9:41 PM train must be dropped at 9:41:55 PM instead of truncating seconds"
  );
  assert.ok(
    schedZero.every((r) => r.epoch_ms >= at94155.getTime()),
    "Every scheduled train must depart at or after exact nowMs"
  );

  // 4. Default minLeadMin (2 min) rolls over trains leaving in < 2m and clamps hostile values safely
  const defaultBoard = new BoardBuilder();
  const at93930 = Date.parse("2026-12-26T05:39:30Z"); // 9:39:30 PM PST
  const at93900 = Date.parse("2026-12-26T05:39:00Z"); // 9:39:00 PM PST
  const eveningNbRaw = make511Payload([
    makeVisit({
      train: "659",
      lineRef: "Local Weekend",
      aimed: "2026-12-26T05:41:00Z",
      expected: "2026-12-26T05:41:06Z", // +1m36s at 9:39:30 (< 2m), +2m06s at 9:39:00 (>= 2m)
    }),
    makeVisit({
      train: "661",
      lineRef: "Local Weekend",
      aimed: "2026-12-26T06:11:00Z",
      expected: "2026-12-26T06:11:06Z",
    }),
  ]);
  assert.deepEqual(
    defaultBoard.parseStopMonitoring(eveningNbRaw, "nb", at93900).map((r) => r.train),
    ["659", "661"],
    "Train +2m06s away should stay visible with default 2m lead buffer"
  );
  assert.deepEqual(
    defaultBoard.parseStopMonitoring(eveningNbRaw, "nb", at93930).map((r) => r.train),
    ["661"],
    "Train +1m36s away should roll over cleanly with default 2m lead buffer"
  );
  assert.equal(new BoardBuilder({ minLeadMin: -10 }).minLeadMin, 0);
  assert.equal(new BoardBuilder({ minLeadMin: 999 }).minLeadMin, 30);

  // 5. mergeWithSchedule late-night partial live: must NEVER re-inject departed 659 @ 9:41 PM
  const at94124 = new Date("2026-12-25T21:41:24-08:00");
  const liveAfter659 = defaultBoard.parseStopMonitoring(
    make511Payload([
      makeVisit({
        train: "661",
        lineRef: "Local Weekend",
        aimed: "2026-12-26T06:11:00Z",
        expected: "2026-12-26T06:11:06Z",
      }),
      makeVisit({
        train: "663",
        lineRef: "Local Weekend",
        aimed: "2026-12-26T06:45:00Z",
        expected: "2026-12-26T06:45:06Z",
      }),
    ]),
    "nb",
    at94124.getTime()
  );
  const mergedLate = defaultBoard.mergeWithSchedule(liveAfter659, "nb", at94124);
  assert.ok(
    !mergedLate.some((r) => r.train === "659"),
    "mergeWithSchedule must never re-inject departed train 659"
  );
  for (let i = 1; i < mergedLate.length; i++) {
    assert.ok(
      mergedLate[i].epoch_ms >= mergedLate[i - 1].epoch_ms,
      "Merged departures must stay chronologically sorted"
    );
  }

  // 6. Staggered NB/SB 30s sweep across BOTH NB (9:41) and SB (9:59) departures (49 ticks)
  const leadMs = defaultBoard.minLeadMin * 60_000;
  const sweepStart = Date.parse("2026-12-25T21:38:00-08:00");
  for (let step = 0; step <= 48; step++) {
    const tick = new Date(sweepStart + step * 30_000);
    const nb = defaultBoard.mergeWithSchedule(null, "nb", tick);
    const sb = defaultBoard.mergeWithSchedule(null, "sb", tick);
    assert.ok(
      nb[0].epoch_ms >= tick.getTime() + leadMs,
      `NB hero ${nb[0].train}@${nb[0].dep} stale at ${tick.toISOString()}`
    );
    assert.ok(
      sb[0].epoch_ms >= tick.getTime() + leadMs,
      `SB hero ${sb[0].train}@${sb[0].dep} stale at ${tick.toISOString()}`
    );
  }
});

test("Sub-3-minute 511 GPS wobble across minute boundaries snaps displayed times to AimedDepartureTime", () => {
  const board = new BoardBuilder();
  const nowMs = Date.parse("2026-12-24T15:25:00Z"); // 7:25 AM PST

  const pollA = board.parseStopMonitoring(
    make511Payload([
      makeVisit({
        train: "507",
        lineRef: "Express",
        aimed: "2026-12-24T15:32:00Z",
        expected: "2026-12-24T15:32:50Z", // +50s (rawDelayMin = 1 < 3)
      }),
      makeVisit({
        train: "111",
        lineRef: "Local Weekday",
        aimed: "2026-12-24T15:42:00Z",
        expected: "2026-12-24T15:42:10Z",
      }),
    ]),
    "nb",
    nowMs
  );
  const pollB = board.parseStopMonitoring(
    make511Payload([
      makeVisit({
        train: "507",
        lineRef: "Express",
        aimed: "2026-12-24T15:32:00Z",
        expected: "2026-12-24T15:33:15Z", // +1m15s crosses :33 boundary, still < 3m jitter
      }),
      makeVisit({
        train: "111",
        lineRef: "Local Weekday",
        aimed: "2026-12-24T15:42:00Z",
        expected: "2026-12-24T15:41:45Z", // -15s crosses :41 boundary, still < 3m jitter
      }),
    ]),
    "nb",
    nowMs + 60_000
  );

  const mergedA = BoardBuilder.cleanMinimalRows(
    board.mergeWithSchedule(pollA, "nb", new Date(nowMs))
  );
  const mergedB = BoardBuilder.cleanMinimalRows(
    board.mergeWithSchedule(pollB, "nb", new Date(nowMs + 60_000))
  );
  assert.equal(mergedA[0].dep, "7:32");
  assert.equal(mergedB[0].dep, "7:32", "Sub-3m GPS wobble across :33 must stay snapped to 7:32");
  assert.equal(mergedB[1].dep_short, "7:42a", "Sub-3m early GPS wobble must stay snapped to 7:42a");
  assert.deepEqual(
    mergedB,
    mergedA,
    "Cleaned NB rows must be byte-identical across sub-3m GPS wobbles"
  );

  // Real >= 3m delay (+2m35s rounds to 3m) immediately shifts displayed dep, track_stops, and arr_line
  const pollDelayed = board.parseStopMonitoring(
    make511Payload([
      makeVisit({
        train: "507",
        lineRef: "Express",
        aimed: "2026-12-24T15:32:00Z",
        expected: "2026-12-24T15:34:35Z",
      }),
    ]),
    "nb",
    nowMs
  );
  assert.equal(pollDelayed[0].delay, 3);
  assert.equal(pollDelayed[0].dep, "7:34");
  assert.match(pollDelayed[0].hero_sub, /late \+3 min/);
});

test("Refresh deduplication freezes status_label on clock-only polls, piggybacks minor weather, and refreshes on real changes", async () => {
  const reverseKeysDeep = (val) => {
    if (!val || typeof val !== "object") return val;
    if (Array.isArray(val)) return val.map(reverseKeysDeep);
    return Object.fromEntries(
      Object.keys(val)
        .reverse()
        .map((k) => [k, reverseKeysDeep(val[k])])
    );
  };
  const stripState = ({ trmnl_state: _s, ...rest }) => rest;

  const makeWxJson = ({
    temp = 54.2,
    feels = 53.0,
    code = 1,
    isDay = 1,
    high = 64.0,
    low = 44.0,
    rainMax = 10,
    hourlyRain = 10,
    date = "2026-12-24",
    hm = "10:05",
  } = {}) =>
    JSON.stringify({
      current: {
        time: `${date}T${hm}`,
        temperature_2m: temp,
        apparent_temperature: feels,
        weather_code: code,
        is_day: isDay,
      },
      hourly: {
        time: Array.from({ length: 24 }, (_, h) => `${date}T${String(h).padStart(2, "0")}:00`),
        temperature_2m: Array.from({ length: 24 }, (_, h) => 46 + (h <= 14 ? h : 28 - h)),
        precipitation_probability: Array(24).fill(hourlyRain),
        weather_code: Array(24).fill(code),
      },
      daily: {
        temperature_2m_max: [high],
        temperature_2m_min: [low],
        precipitation_probability_max: [rainMax],
        sunset: [`${date}T16:55`],
        sunrise: [`${date}T07:20`, "2026-12-25T07:20"],
      },
    });

  let currentWx = makeWxJson();
  let nbVisits = [
    makeVisit({
      train: "119",
      lineRef: "Local Weekday",
      aimed: "2026-12-24T18:42:00Z", // 10:42 AM PST
      expected: "2026-12-24T18:42:15Z",
    }),
  ];
  let sbVisits = [
    makeVisit({
      train: "118",
      lineRef: "Local Weekday",
      dest: "San Jose Diridon",
      aimed: "2026-12-24T18:58:00Z", // 10:58 AM PST
      expected: "2026-12-24T18:58:10Z",
    }),
  ];
  let alertEntities = [];
  let sf511Status = 200;

  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("trilliumtransit.com") || u.includes("datafeeds")) {
      return new Response("skip-gtfs", { status: 503 });
    }
    if (u.includes("open-meteo.com")) return new Response(currentWx, { status: 200 });
    if (sf511Status !== 200) return new Response("err", { status: sf511Status });
    if (u.includes("stopCode=70221"))
      return new Response(make511Payload(nbVisits), { status: 200 });
    if (u.includes("stopCode=70222"))
      return new Response(make511Payload(sbVisits), { status: 200 });
    if (u.includes("servicealerts")) {
      return new Response(JSON.stringify({ Entities: alertEntities }), { status: 200 });
    }
    return new Response("not found", { status: 404 });
  };

  try {
    const poll = async (iso, prevMerge, state, extraFields = {}) =>
      run({
        trmnl: {
          system: { timestamp_utc: Math.floor(Date.parse(iso) / 1000) },
          state: state || {},
          ...(prevMerge !== undefined ? { previous_merge_variables: prevMerge } : {}),
          plugin_settings: {
            custom_fields_values: { api_key: "live-key", ...extraFields },
          },
        },
      });

    // 1. Initial render at 10:05 AM PST
    const r1 = await poll("2026-12-24T18:05:00Z", undefined, {});
    assert.equal(r1.status_label, "Live · 10:05 AM");
    assert.equal(r1.gtfs_cache, undefined);

    // 2. +5 min (10:10 AM) with Postgres JSONB key-reordered previous_merge_variables + sub-3m GPS wobble:
    // Must reuse previous_merge_variables and keep "Live · 10:05 AM"!
    nbVisits = [
      makeVisit({
        train: "119",
        lineRef: "Local Weekday",
        aimed: "2026-12-24T18:42:00Z",
        expected: "2026-12-24T18:43:10Z", // +1m10s wobble across :43
      }),
    ];
    const reorderedPrev = reverseKeysDeep(stripState(r1));
    const r2 = await poll("2026-12-24T18:10:00Z", reorderedPrev, r1.trmnl_state);
    assert.equal(r2.status_label, "Live · 10:05 AM", "Clock-only poll must freeze status_label");
    assert.deepEqual(stripState(r2), reorderedPrev, "Must return exact previous_merge_variables");

    // 3. Force Refresh (previous_merge_variables = {}) immediately updates timestamp
    const rForce = await poll("2026-12-24T18:10:00Z", {}, r2.trmnl_state);
    assert.equal(rForce.status_label, "Live · 10:10 AM");

    // 4. Minor weather drift (+2°F: 54° -> 56°, sparkline hour step to 11:00 AM) at +35m (10:45 AM? Wait: before 10:40 AM lead cutoff, test at 10:36 AM with expired wx cache):
    currentWx = makeWxJson({ temp: 56.1, feels: 55.0, hm: "10:36" });
    const expiredWxState = {
      ...rForce.trmnl_state,
      wx: { ...rForce.trmnl_state.wx, at: Math.floor(Date.parse("2026-12-24T18:00:00Z") / 1000) },
    };
    const rPiggy = await poll("2026-12-24T18:36:00Z", stripState(rForce), expiredWxState);
    assert.equal(
      rPiggy.status_label,
      "Live · 10:10 AM",
      "Minor +2° weather drift (<3°, <2h) must hold & piggyback without redrawing"
    );
    assert.equal(rPiggy.wx.now, "54°", "Displayed merge_variables stay unchanged");
    assert.equal(
      rPiggy.trmnl_state.wx.at,
      Math.floor(Date.parse("2026-12-24T18:36:00Z") / 1000),
      "Background trmnl_state.wx cache MUST still update on skipped render"
    );

    // 5. Delay >= 3m (+5 min on 119) at 10:37 AM triggers immediate redraw AND flushes piggybacked 56° weather!
    nbVisits = [
      makeVisit({
        train: "119",
        lineRef: "Local Weekday",
        aimed: "2026-12-24T18:42:00Z",
        expected: "2026-12-24T18:47:00Z",
      }),
    ];
    const rDelay = await poll("2026-12-24T18:37:00Z", stripState(rPiggy), rPiggy.trmnl_state);
    assert.equal(rDelay.status_label, "Live · 10:37 AM", "Real delay must refresh immediately");
    assert.equal(rDelay.nb[0].delay, 5);
    assert.equal(rDelay.wx.now, "56°", "Deferred weather update piggybacks onto transit refresh");

    // 6. Major weather change (>= 3° jump: 56° -> 59°) refreshes immediately even without train changes
    currentWx = makeWxJson({ temp: 59.2, hm: "10:38" });
    const expiredWxState2 = {
      ...rDelay.trmnl_state,
      wx: { ...rDelay.trmnl_state.wx, at: 1 },
    };
    const rMajorTemp = await poll("2026-12-24T18:38:00Z", stripState(rDelay), expiredWxState2);
    assert.equal(rMajorTemp.status_label, "Live · 10:38 AM");
    assert.equal(rMajorTemp.wx.now, "59°");

    // 7. Rain warning threshold crossing (10% -> 35%, icon cloudy -> rain) refreshes immediately
    currentWx = makeWxJson({ temp: 59.2, code: 61, rainMax: 35, hourlyRain: 35, hm: "10:39" });
    const rMajorRain = await poll("2026-12-24T18:39:00Z", stripState(rMajorTemp), {
      ...rMajorTemp.trmnl_state,
      wx: { ...rMajorTemp.trmnl_state.wx, at: 1 },
    });
    assert.equal(rMajorRain.status_label, "Live · 10:39 AM");
    assert.equal(rMajorRain.wx.icon, "rain");
    assert.equal(rMajorRain.wx.rain_warn, true);

    // 8. Service alert activation refreshes immediately even when trains & weather are unchanged
    alertEntities = [
      {
        Id: "CT_sig",
        Alert: {
          ActivePeriods: [],
          InformedEntities: [{ AgencyId: "CT" }],
          Effect: 3,
          HeaderText: {
            Translations: [
              { Text: "Signal issue near Santa Clara: delays up to 15 min.", Language: "en" },
            ],
          },
        },
      },
    ];
    const rAlert = await poll(
      "2026-12-24T18:40:00Z",
      stripState(rMajorRain),
      rMajorRain.trmnl_state
    );
    assert.equal(rAlert.status_label, "Live · 10:40 AM");
    assert.equal(rAlert.alert.active, true);

    // 9. Overnight 2-hour piggyback cap vs zero-change silence:
    // At 1:15 AM (no live trains, calm SCHED), if NOTHING changes at all (even after 3 hours at 4:15 AM), zero redraws!
    alertEntities = [];
    nbVisits = [];
    sbVisits = [];
    currentWx = makeWxJson({
      temp: 45.0,
      feels: 45.0,
      code: 0,
      isDay: 0,
      date: "2026-12-25",
      hm: "01:15",
    });
    const rNight1 = await poll("2026-12-25T09:15:00Z", undefined, {});
    assert.equal(rNight1.status_label, "SCHED · 1:15 AM");

    const rNight415 = await poll("2026-12-25T12:15:00Z", stripState(rNight1), {
      ...rNight1.trmnl_state,
      wx: { ...rNight1.trmnl_state.wx, at: 1 },
    });
    assert.equal(
      rNight415.status_label,
      "SCHED · 1:15 AM",
      "Even 3h later overnight, 100% identical trains + weather must NOT flash just for the clock"
    );

    // If minor 1° temp drift occurs (45° -> 44°), it holds at +60m (2:15 AM) and flushes at +120m (3:15 AM)
    currentWx = makeWxJson({
      temp: 44.0,
      feels: 44.0,
      code: 0,
      isDay: 0,
      date: "2026-12-25",
      hm: "02:15",
    });
    const rNight215 = await poll("2026-12-25T10:15:00Z", stripState(rNight1), {
      ...rNight1.trmnl_state,
      wx: { ...rNight1.trmnl_state.wx, at: 1 },
    });
    assert.equal(rNight215.status_label, "SCHED · 1:15 AM", "Minor 1° drift holds at +60m");

    const rNight315 = await poll("2026-12-25T11:15:00Z", stripState(rNight215), {
      ...rNight215.trmnl_state,
      wx: { ...rNight215.trmnl_state.wx, at: 1 },
    });
    assert.equal(rNight315.status_label, "SCHED · 3:15 AM", "Minor 1° drift flushes at 2h cap");
    assert.equal(rNight315.wx.now, "44°");

    // 10. Status-prefix transition (SCHED -> BAD 511 KEY) refreshes immediately even when schedule rows match
    sf511Status = 401;
    const rAuthErr = await poll(
      "2026-12-25T11:20:00Z",
      stripState(rNight315),
      rNight315.trmnl_state
    );
    assert.equal(rAuthErr.status_label, "BAD 511 KEY · 3:20 AM");
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("Chained 24-hour 5-minute polling simulation (weekday + weekend) eliminates 100% of clock-only redraws with zero stale hero trains", async () => {
  const makeSteadyWx = (date) =>
    JSON.stringify({
      current: {
        time: `${date}T00:00`,
        temperature_2m: 54.0,
        apparent_temperature: 54.0,
        weather_code: 2,
        is_day: 1,
      },
      hourly: {
        time: Array.from({ length: 24 }, (_, h) => `${date}T${String(h).padStart(2, "0")}:00`),
        temperature_2m: Array.from(
          { length: 24 },
          (_, h) => 48 + Math.round(Math.sin((h / 24) * Math.PI) * 10)
        ),
        precipitation_probability: Array(24).fill(5),
        weather_code: Array(24).fill(2),
      },
      daily: {
        temperature_2m_max: [58],
        temperature_2m_min: [48],
        precipitation_probability_max: [5],
        sunset: [`${date}T16:55`],
        sunrise: [`${date}T07:20`, `${date}T07:20`],
      },
    });

  let activeWx = makeSteadyWx("2026-12-23");
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (String(url).includes("open-meteo.com")) return new Response(activeWx, { status: 200 });
    return new Response("offline", { status: 503 });
  };

  try {
    const checkBoard = new BoardBuilder();
    for (const { label, date, maxRedraws } of [
      { label: "weekday", date: "2026-12-23", maxRedraws: 92 },
      { label: "weekend", date: "2026-12-26", maxRedraws: 70 },
    ]) {
      activeWx = makeSteadyWx(date);
      const startMs = Date.parse(`${date}T00:00:00-08:00`);
      let prevMerge;
      let state = {};
      let redraws = 0;
      let overnightRedraws = 0;
      let clockOnlyRedraws = 0;

      for (let tick = 0; tick < 288; tick++) {
        const nowMs = startMs + tick * 5 * 60_000;
        const out = await run({
          trmnl: {
            system: { timestamp_utc: Math.floor(nowMs / 1000) },
            state,
            ...(prevMerge ? { previous_merge_variables: prevMerge } : {}),
            plugin_settings: { custom_fields_values: {} },
          },
        });
        const { trmnl_state: nextSt, ...mergeOnly } = out;
        if (nextSt) state = nextSt;

        if (!prevMerge || JSON.stringify(mergeOnly) !== JSON.stringify(prevMerge)) {
          if (
            prevMerge &&
            JSON.stringify(mergeOnly.nb) === JSON.stringify(prevMerge.nb) &&
            JSON.stringify(mergeOnly.sb) === JSON.stringify(prevMerge.sb) &&
            JSON.stringify(mergeOnly.wx) === JSON.stringify(prevMerge.wx)
          ) {
            clockOnlyRedraws += 1;
          }
          redraws += 1;
          // Ticks 16..56 = 01:20 AM .. 04:40 AM PST (after last 1:08 AM SB train, before 4:57 AM NB train)
          if (tick >= 16 && tick <= 56) overnightRedraws += 1;
        }
        prevMerge = mergeOnly;

        // Invariant: displayed NB[0] and SB[0] must ALWAYS match a fresh uncached computation!
        const freshNb = checkBoard.getScheduledDepartures("nb", new Date(nowMs), 4);
        const freshSb = checkBoard.getScheduledDepartures("sb", new Date(nowMs), 4);
        assert.equal(
          mergeOnly.nb[0].train,
          freshNb[0].train,
          `${label} stale NB hero at tick ${tick}`
        );
        assert.equal(
          mergeOnly.sb[0].train,
          freshSb[0].train,
          `${label} stale SB hero at tick ${tick}`
        );
      }

      assert.equal(clockOnlyRedraws, 0, `${label}: expected 0 clock-only redraws`);
      assert.equal(overnightRedraws, 0, `${label}: expected 0 overnight redraws (1:20-4:40 AM)`);
      assert.ok(
        redraws <= maxRedraws,
        `${label}: expected <= ${maxRedraws} redraws across 288 ticks, got ${redraws}`
      );
    }
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("LIVE Trillium GTFS zip integration test (runs when API_511_KEY or LIVE_GTFS is set)", async (t) => {
  if (!process.env.API_511_KEY && !process.env.LIVE_GTFS) {
    t.skip("Set API_511_KEY or LIVE_GTFS=1 to run live Trillium GTFS integration test");
    return;
  }
  const res = await fetch(CALTRAIN_GTFS_URL, {
    headers: { "User-Agent": "caltrain-sunnyvale/1.0" },
  });
  assert.equal(res.status, 200);
  const bytes = new Uint8Array(await res.arrayBuffer());
  const todayYmd = getPacificParts(new Date()).yyyymmdd;
  const parsed = await parseCaltrainGtfsZip(bytes, todayYmd);
  assert.equal(validateSchedule(parsed), true);
  const packed = await packScheduleState(parsed, {
    ok_at: Math.floor(Date.now() / 1000),
    try_at: Math.floor(Date.now() / 1000),
    etag: res.headers.get("etag") || "",
  });
  assert.ok(packed);
  assert.equal(packed.v, 2);
  assert.ok(Buffer.byteLength(JSON.stringify(packed), "utf8") < 1200);
});

test("LIVE 511 API integration test (runs when API_511_KEY env var is set)", async (t) => {
  const liveKey = process.env.API_511_KEY;
  if (!liveKey) {
    t.skip("Set API_511_KEY to run live 511 SF Bay integration test");
    return;
  }
  const board = await run({
    trmnl: {
      plugin_settings: { custom_fields_values: { api_key: liveKey } },
    },
  });
  const { trmnl_state: _st, ...payloadOnly } = board;
  const text = JSON.stringify(payloadOnly);
  assert.ok(Buffer.byteLength(text, "utf8") < 4500, `Payload too large: ${text.length}B`);
  assert.equal(board.station, "Sunnyvale");
  assert.equal(board.source, "live", "Expected live 511 StopMonitoring data");
  assert.equal(board.nb.length, 4);
  assert.equal(board.sb.length, 4);
  assert.ok(
    board.nb.some((x) => x.live),
    "Expected at least 1 live NB train"
  );
  assert.ok(
    board.sb.some((x) => x.live),
    "Expected at least 1 live SB train"
  );
  assert.equal(board.wx.ok, true);
});
