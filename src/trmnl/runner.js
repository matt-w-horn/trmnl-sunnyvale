// @ts-check

import { AlertEvaluator } from "../board/alerts.js";
import { ClockFormatter } from "../board/clock.js";
import { BoardBuilder } from "../board/departures.js";
import { WeatherFormatter } from "../board/weather.js";
import {
  AlertLevel,
  AlertMeta,
  ApiEndpoint,
  BoardLimits,
  BoardSource,
  Direction,
  FetchJobKind,
  GtfsCacheState,
  StationKey,
  TempUnit,
  Theme,
  TimeFormat,
} from "../config/constants.js";
import { SCHEDULE } from "../config/schedule.js";
import {
  directionLabelsForStation,
  parseWeatherLocation,
  resolveStation,
  resolveWaypoints,
} from "../config/stations.js";
import { ScheduleCache } from "../gtfs/cache.js";
import { GtfsSyncClient } from "../gtfs/sync.js";

/**
 * @typedef {import("../config/constants.js").FetchJobKindValue} FetchJobKindValue
 * @typedef {import("../config/constants.js").GtfsCacheStateValue} GtfsCacheStateValue
 * @typedef {import("../config/stations.js").ResolvedStation} ResolvedStation
 * @typedef {import("../config/stations.js").ResolvedWaypoints} ResolvedWaypoints
 * @typedef {import("../gtfs/parser.js").ScheduleData} ScheduleData
 * @typedef {import("../gtfs/cache.js").AnyTrmnlState} AnyTrmnlState
 * @typedef {import("../board/clock.js").PacificParts} PacificParts
 * @typedef {import("../board/alerts.js").ServiceAlert} ServiceAlert
 * @typedef {import("../board/departures.js").DepartureRow} DepartureRow
 */

/**
 * TRMNL Serverless Node v20 entrypoint: orchestrates weather, live 511, alerts, and v2 GTFS caching.
 */
export class PluginRunner {
  /** @type {any} */
  #input;
  /** @type {ClockFormatter} */
  #clock;

  /** @param {any} input */
  constructor(input) {
    this.#input = input;
    this.#clock = new ClockFormatter("America/Los_Angeles");
  }

  /**
   * @param {string} url
   * @param {Record<string, string>} headers
   * @param {number} timeoutMs
   */
  static async #fetchTextWithTimeout(url, headers, timeoutMs) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error("timeout")), timeoutMs);
    try {
      const res = await fetch(url, { method: "GET", headers, signal: controller.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.text();
    } finally {
      clearTimeout(timer);
    }
  }

  #parseSettings() {
    const fields = this.#input?.trmnl?.plugin_settings?.custom_fields_values || {};
    const station = resolveStation(fields.station);
    const waypoints = resolveWaypoints(station.id, {
      nbStops: [fields.nb_stop_1, fields.nb_stop_2, fields.nb_stop_3],
      sbStops: [fields.sb_stop_1, fields.sb_stop_2, fields.sb_stop_3],
    });
    const theme =
      String(fields.theme || "")
        .trim()
        .toLowerCase() === Theme.LIGHT
        ? Theme.LIGHT
        : Theme.DARK;
    const use24h =
      String(fields.time_format || "")
        .trim()
        .toLowerCase() === TimeFormat.H24;
    const tempUnit =
      String(fields.temp_unit || "")
        .trim()
        .toLowerCase() === TempUnit.CELSIUS
        ? TempUnit.CELSIUS
        : TempUnit.FAHRENHEIT;
    const wxLoc = parseWeatherLocation(fields.weather_location, station);
    const apiKey = String(fields.api_key || "").trim();
    const prevState =
      this.#input?.trmnl?.state && typeof this.#input.trmnl.state === "object"
        ? /** @type {AnyTrmnlState} */ (this.#input.trmnl.state)
        : null;
    return { station, waypoints, theme, use24h, tempUnit, wxLoc, apiKey, prevState };
  }

  /**
   * @param {{ station: ResolvedStation, wxFmt: WeatherFormatter, wxLoc: { lat: number, lon: number, custom: boolean }, apiKey: string, hasPolledWx: boolean, needGtfsSync: boolean, syncClient: GtfsSyncClient }} params
   */
  static #buildJobs({ station, wxFmt, wxLoc, apiKey, hasPolledWx, needGtfsSync, syncClient }) {
    /** @type {Array<{ kind: FetchJobKindValue, promise: Promise<any> }>} */
    const jobs = [];
    if (!hasPolledWx) {
      jobs.push({
        kind: FetchJobKind.WX,
        promise: PluginRunner.#fetchTextWithTimeout(
          wxFmt.buildOpenMeteoUrl(wxLoc),
          { Accept: "application/json", "User-Agent": ApiEndpoint.USER_AGENT },
          BoardLimits.SUB_FETCH_TIMEOUT_MS
        ),
      });
    }
    if (apiKey) {
      const h511 = { Accept: "application/json", "Accept-Encoding": "gzip" };
      const encKey = encodeURIComponent(apiKey);
      const stopBase = `${ApiEndpoint.SF511_STOP_BASE}&api_key=${encKey}`;
      const alertUrl = `${ApiEndpoint.SF511_ALERTS_BASE}&api_key=${encKey}`;
      if (station.id !== StationKey.SAN_FRANCISCO) {
        jobs.push({
          kind: FetchJobKind.NB,
          promise: PluginRunner.#fetchTextWithTimeout(
            `${stopBase}&stopCode=${station.nb}`,
            h511,
            BoardLimits.LIVE_511_TIMEOUT_MS
          ),
        });
      }
      if (station.id !== StationKey.GILROY) {
        jobs.push({
          kind: FetchJobKind.SB,
          promise: PluginRunner.#fetchTextWithTimeout(
            `${stopBase}&stopCode=${station.sb}`,
            h511,
            BoardLimits.LIVE_511_TIMEOUT_MS
          ),
        });
      }
      jobs.push({
        kind: FetchJobKind.ALERTS,
        promise: PluginRunner.#fetchTextWithTimeout(
          alertUrl,
          h511,
          BoardLimits.SUB_FETCH_TIMEOUT_MS
        ),
      });
    }
    if (needGtfsSync) {
      jobs.push({
        kind: FetchJobKind.GTFS,
        promise: syncClient.fetchWithFallback(BoardLimits.SUB_FETCH_TIMEOUT_MS),
      });
    }
    return jobs;
  }

  /**
   * @param {Map<FetchJobKindValue, PromiseSettledResult<any>>} results
   * @param {WeatherFormatter} wxFmt
   * @param {boolean} hasPolledWx
   * @param {PacificParts} nowParts
   */
  #parseWeatherResult(results, wxFmt, hasPolledWx, nowParts) {
    const raw = hasPolledWx
      ? this.#input
      : results.get(FetchJobKind.WX)?.status === "fulfilled"
        ? /** @type {PromiseFulfilledResult<string>} */ (results.get(FetchJobKind.WX)).value
        : null;
    if (!raw) return wxFmt.fallback(nowParts);
    try {
      return wxFmt.parse(raw, nowParts);
    } catch {
      return wxFmt.fallback(nowParts);
    }
  }

  /**
   * @param {Map<FetchJobKindValue, PromiseSettledResult<any>>} results
   * @param {number} nowMs
   * @param {ResolvedStation} station
   * @param {BoardBuilder} board
   */
  static #parseLiveTransit(results, nowMs, station, board) {
    const alertEval = new AlertEvaluator(station);
    /** @type {DepartureRow[] | null} */
    let nbLive = null;
    /** @type {DepartureRow[] | null} */
    let sbLive = null;
    let liveOkCount = 0;
    /** @type {ServiceAlert} */
    let alert = AlertEvaluator.empty();

    const nbRes = results.get(FetchJobKind.NB);
    if (nbRes?.status === "fulfilled") {
      try {
        nbLive = board.parseStopMonitoring(nbRes.value, Direction.NB, nowMs);
        if (nbLive.length > 0) liveOkCount += 1;
      } catch {
        nbLive = null;
      }
    }

    const sbRes = results.get(FetchJobKind.SB);
    if (sbRes?.status === "fulfilled") {
      try {
        sbLive = board.parseStopMonitoring(sbRes.value, Direction.SB, nowMs);
        if (sbLive.length > 0) liveOkCount += 1;
      } catch {
        sbLive = null;
      }
    }

    const alertRes = results.get(FetchJobKind.ALERTS);
    if (alertRes?.status === "fulfilled") {
      try {
        alert = alertEval.parse(alertRes.value, nowMs);
      } catch {
        alert = AlertEvaluator.empty();
      }
    }

    /** @type {DepartureRow[]} */
    const allLive = [...(nbLive || []), ...(sbLive || [])];
    if (!alert.active && allLive.length > 0 && allLive.every((r) => r.canceled)) {
      const meta = AlertMeta[AlertLevel.SUSPENDED];
      alert = {
        active: true,
        level: meta.level,
        badge: meta.badge,
        text: "Upcoming Caltrain departures are canceled — check caltrain.com",
      };
    }

    return { nbLive, sbLive, liveOkCount, alert };
  }

  async execute() {
    const nowDate = new Date();
    const nowMs = nowDate.getTime();
    const nowSec = Math.floor(nowMs / 1000);
    const nowParts = this.#clock.getParts(nowDate);
    const { station, waypoints, theme, use24h, tempUnit, wxLoc, apiKey, prevState } =
      this.#parseSettings();

    /** @type {ScheduleData} */
    const emptySchedule = {
      feed_start: "",
      feed_end: "",
      holidays: [],
      weekday: { nb: [], sb: [] },
      weekend: { nb: [], sb: [] },
    };
    const cache = new ScheduleCache(station.id, waypoints);
    const cachedSchedule = await cache.unpack(prevState);
    const hasCached = Boolean(cachedSchedule);
    let activeSchedule =
      cachedSchedule || (station.id === StationKey.SUNNYVALE ? SCHEDULE : emptySchedule);
    /** @type {AnyTrmnlState | null} */
    let nextState = cachedSchedule ? prevState : null;
    /** @type {GtfsCacheStateValue} */
    let gtfsCache = cachedSchedule ? GtfsCacheState.WARM : GtfsCacheState.STATIC;

    const needGtfsSync = cache.shouldSync(prevState, nowSec, nowParts.yyyymmdd, hasCached);
    const syncClient = new GtfsSyncClient({
      stationId: station.id,
      waypoints,
      apiKey,
      prevState,
      hasCached,
      cache,
    });
    const wxFmt = new WeatherFormatter({
      fallbackLabel: wxLoc.fallbackLabel,
      use24h,
      tempUnit,
      clock: this.#clock,
    });

    const hasPolledWx = Boolean(this.#input?.current && this.#input?.daily);
    const jobs = PluginRunner.#buildJobs({
      station,
      wxFmt,
      wxLoc,
      apiKey,
      hasPolledWx,
      needGtfsSync,
      syncClient,
    });

    const settled = await Promise.allSettled(jobs.map((j) => j.promise));
    /** @type {Map<FetchJobKindValue, PromiseSettledResult<any>>} */
    const results = new Map();
    for (let idx = 0; idx < jobs.length; idx++) results.set(jobs[idx].kind, settled[idx]);

    if (needGtfsSync) {
      ({ activeSchedule, nextState, gtfsCache } = await syncClient.applySyncResult({
        gtfsRes: results.get(FetchJobKind.GTFS),
        cachedSchedule,
        activeSchedule,
        nowSec,
        todayYmd: nowParts.yyyymmdd,
      }));
    }

    const board = new BoardBuilder({
      schedule: activeSchedule,
      stationId: station.id,
      waypoints,
      use24h,
      clock: this.#clock,
    });
    const wx = this.#parseWeatherResult(results, wxFmt, hasPolledWx, nowParts);
    const { nbLive, sbLive, liveOkCount, alert } = apiKey
      ? PluginRunner.#parseLiveTransit(results, nowMs, station, board)
      : { nbLive: null, sbLive: null, liveOkCount: 0, alert: AlertEvaluator.empty() };

    const source = liveOkCount > 0 ? BoardSource.LIVE : BoardSource.SCHEDULE;
    const asOf = this.#clock.timeParts(nowParts.minOfDay, use24h).full;

    /** @type {Record<string, any>} */
    const out = {
      station: station.name,
      zone: station.zone,
      theme,
      source,
      gtfs_cache: gtfsCache,
      status_label: source === BoardSource.LIVE ? `Live · ${asOf}` : `OFFLINE · SCHED ${asOf}`,
      ...directionLabelsForStation(station.id),
      alert,
      wx,
      nb: BoardBuilder.cleanMinimalRows(board.mergeWithSchedule(nbLive, Direction.NB, nowDate)),
      sb: BoardBuilder.cleanMinimalRows(board.mergeWithSchedule(sbLive, Direction.SB, nowDate)),
    };
    if (nextState) out.trmnl_state = nextState;
    return out;
  }
}

/** @param {any} input */
export async function run(input) {
  return new PluginRunner(input).execute();
}

export { SCHEDULE };
