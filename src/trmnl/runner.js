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
  GtfsFeedConfig,
  HttpStatus,
  StationKey,
  TempUnit,
  Theme,
  TimeConst,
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
 * @typedef {import("../config/stations.js").ResolvedStation} ResolvedStation
 * @typedef {import("../config/stations.js").ResolvedWaypoints} ResolvedWaypoints
 * @typedef {import("../gtfs/parser.js").ScheduleData} ScheduleData
 * @typedef {import("../gtfs/cache.js").AnyTrmnlState} AnyTrmnlState
 * @typedef {import("../gtfs/cache.js").CachedWeatherEntry} CachedWeatherEntry
 * @typedef {import("../gtfs/cache.js").Sf511BackoffEntry} Sf511BackoffEntry
 * @typedef {import("../board/clock.js").PacificParts} PacificParts
 * @typedef {import("../board/alerts.js").ServiceAlert} ServiceAlert
 * @typedef {import("../board/departures.js").DepartureRow} DepartureRow
 * @typedef {import("../board/weather.js").WeatherPayload} WeatherPayload
 */

/**
 * TRMNL Serverless Node v20 entrypoint: orchestrates weather caching, live 511 + backoff,
 * service alerts, and v2 GTFS caching within a single shared wall-clock budget.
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
   * Non-reversible 32-bit FNV-1a tag for API key change detection without persisting secrets.
   * @param {string} key
   */
  static #keyTag(key) {
    let h = 0x811c9dc5;
    for (let i = 0; i < key.length; i++) {
      h ^= key.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return h.toString(16).padStart(8, "0");
  }

  /**
   * @param {string} msg
   * @param {unknown} [err]
   */
  static #warn(msg, err) {
    if (typeof console === "undefined") return;
    const detail = err ? ` (${String(/** @type {Error} */ (err)?.message || err)})` : "";
    console.warn(`[caltrain] ${msg}${detail}`);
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
      if (!res.ok) {
        const err = /** @type {Error & { httpStatus?: number }} */ (
          new Error(`HTTP ${res.status}`)
        );
        err.httpStatus = res.status;
        throw err;
      }
      return await res.text();
    } finally {
      clearTimeout(timer);
    }
  }

  #resolveNowDate() {
    const ts = Number(this.#input?.trmnl?.system?.timestamp_utc);
    if (Number.isFinite(ts) && ts > 1_000_000_000) return new Date(ts * 1000);
    return new Date();
  }

  #parseSettings() {
    const fields = this.#input?.trmnl?.plugin_settings?.custom_fields_values || {};
    /** @param {unknown} v */
    const norm = (v) =>
      String(v || "")
        .trim()
        .toLowerCase();
    const station = resolveStation(fields.station);
    const waypoints = resolveWaypoints(station.id, {
      nbStops: [fields.nb_stop_1, fields.nb_stop_2, fields.nb_stop_3],
      sbStops: [fields.sb_stop_1, fields.sb_stop_2, fields.sb_stop_3],
    });
    const theme = norm(fields.theme) === Theme.LIGHT ? Theme.LIGHT : Theme.DARK;
    const use24h = norm(fields.time_format) === TimeFormat.H24;
    const tempUnit =
      norm(fields.temp_unit) === TempUnit.CELSIUS ? TempUnit.CELSIUS : TempUnit.FAHRENHEIT;
    const wxLoc = parseWeatherLocation(fields.weather_location, station);
    const minLeadMin = BoardBuilder.parseLeadMin(fields.min_lead_min);
    const apiKey = String(fields.api_key || "").trim();
    const prevState =
      this.#input?.trmnl?.state && typeof this.#input.trmnl.state === "object"
        ? /** @type {AnyTrmnlState} */ (this.#input.trmnl.state)
        : null;
    return { station, waypoints, theme, use24h, tempUnit, wxLoc, minLeadMin, apiKey, prevState };
  }

  /**
   * @param {ResolvedStation} station
   * @param {WeatherFormatter} wxFmt
   * @param {{ lat: number, lon: number, custom: boolean }} wxLoc
   * @param {string} apiKey
   * @param {boolean} fetchWx
   * @param {boolean} fetch511
   * @param {boolean} needGtfsSync
   * @param {GtfsSyncClient} syncClient
   * @param {number} deadlineMs
   */
  static #buildJobs(
    station,
    wxFmt,
    wxLoc,
    apiKey,
    fetchWx,
    fetch511,
    needGtfsSync,
    syncClient,
    deadlineMs
  ) {
    /** @type {Array<{ kind: FetchJobKindValue, promise: Promise<any> }>} */
    const jobs = [];
    if (fetchWx) {
      jobs.push({
        kind: FetchJobKind.WX,
        promise: PluginRunner.#fetchTextWithTimeout(
          wxFmt.buildOpenMeteoUrl(wxLoc),
          { Accept: "application/json", "User-Agent": ApiEndpoint.USER_AGENT },
          BoardLimits.SUB_FETCH_TIMEOUT_MS
        ),
      });
    }
    if (fetch511 && apiKey) {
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
        promise: syncClient.fetchWithFallback(BoardLimits.SUB_FETCH_TIMEOUT_MS, deadlineMs),
      });
    }
    return jobs;
  }

  /**
   * @param {{ results: Map<FetchJobKindValue, PromiseSettledResult<any>>, wxFmt: WeatherFormatter, hasPolledWx: boolean, cachedWx: CachedWeatherEntry | null, wxFresh: boolean, wxStaleOk: boolean, wxKey: string, nowParts: PacificParts, nowSec: number, prevWxBo: number }} params
   * @returns {{ wx: WeatherPayload, nextWxCache: CachedWeatherEntry | null, nextWxBo: number }}
   */
  #resolveWeather({
    results,
    wxFmt,
    hasPolledWx,
    cachedWx,
    wxFresh,
    wxStaleOk,
    wxKey,
    nowParts,
    nowSec,
    prevWxBo,
  }) {
    const fromCache = () => {
      if (!cachedWx?.r) return null;
      try {
        const dp = String(cachedWx.r.current?.time || "").slice(0, 10);
        const cur = dp
          ? {
              ...cachedWx.r.current,
              time: `${dp}T${String(nowParts.hour).padStart(2, "0")}:${String(nowParts.minute).padStart(2, "0")}`,
            }
          : cachedWx.r.current;
        return wxFmt.parse({ ...cachedWx.r, current: cur }, nowParts);
      } catch {
        return null;
      }
    };
    const fallbackOrStale = (/** @type {number} */ bo) => ({
      wx: (wxStaleOk ? fromCache() : null) || wxFmt.fallback(nowParts),
      nextWxCache: cachedWx,
      nextWxBo: bo,
    });
    if (hasPolledWx) {
      try {
        return {
          wx: wxFmt.parse(this.#input, nowParts),
          nextWxCache: cachedWx,
          nextWxBo: prevWxBo,
        };
      } catch (err) {
        PluginRunner.#warn("Pre-polled weather parse failed", err);
        return { wx: wxFmt.fallback(nowParts), nextWxCache: cachedWx, nextWxBo: prevWxBo };
      }
    }
    if (wxFresh) {
      const hit = fromCache();
      if (hit) return { wx: hit, nextWxCache: cachedWx, nextWxBo: prevWxBo };
    }
    const wxRes = results.get(FetchJobKind.WX);
    if (wxRes?.status === "fulfilled") {
      try {
        const parsed = wxFmt.parse(wxRes.value, nowParts);
        const packed = WeatherFormatter.compactRaw(wxRes.value, nowParts);
        return {
          wx: parsed,
          nextWxCache: packed ? { k: wxKey, at: nowSec, r: packed } : cachedWx,
          nextWxBo: 0,
        };
      } catch (err) {
        PluginRunner.#warn("Open-Meteo parse failed", err);
      }
    } else if (wxRes?.status === "rejected") {
      const status = Number(wxRes.reason?.httpStatus || 0);
      PluginRunner.#warn("Open-Meteo fetch failed", wxRes.reason);
      return fallbackOrStale(
        status === HttpStatus.TOO_MANY_REQUESTS
          ? nowSec + GtfsFeedConfig.WX_429_BACKOFF_SEC
          : prevWxBo
      );
    }
    return fallbackOrStale(prevWxBo);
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
    let validHttpCount = 0;
    /** @type {"auth" | "rate" | "error" | null} */
    let errKind = null;
    /** @type {ServiceAlert} */
    let alert = AlertEvaluator.empty();

    /** @param {PromiseSettledResult<any> | undefined} res @param {string} label */
    const recordFailure = (res, label) => {
      if (res?.status !== "rejected") return;
      const status = Number(res.reason?.httpStatus || 0);
      PluginRunner.#warn(`511 ${label} failed`, res.reason);
      if (status === HttpStatus.UNAUTHORIZED || status === HttpStatus.FORBIDDEN) errKind = "auth";
      else if (status === HttpStatus.TOO_MANY_REQUESTS && errKind !== "auth") errKind = "rate";
      else if (!errKind) errKind = "error";
    };

    /** @param {FetchJobKindValue} kind @param {import("../config/constants.js").DirectionValue} dir */
    const parseDir = (kind, dir) => {
      const res = results.get(kind);
      if (res?.status !== "fulfilled") {
        recordFailure(res, dir);
        return null;
      }
      try {
        const rows = board.parseStopMonitoring(res.value, dir, nowMs);
        validHttpCount += 1;
        if (rows.length > 0) liveOkCount += 1;
        return rows;
      } catch (err) {
        PluginRunner.#warn(`511 ${dir} parse failed`, err);
        return null;
      }
    };

    nbLive = parseDir(FetchJobKind.NB, Direction.NB);
    sbLive = parseDir(FetchJobKind.SB, Direction.SB);

    const alertRes = results.get(FetchJobKind.ALERTS);
    if (alertRes?.status === "fulfilled") {
      try {
        alert = alertEval.parse(alertRes.value, nowMs);
      } catch (err) {
        PluginRunner.#warn("511 alerts parse failed", err);
      }
    } else {
      recordFailure(alertRes, "alerts");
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

    return { nbLive, sbLive, liveOkCount, validHttpCount, errKind, alert };
  }

  /**
   * @param {string} source
   * @param {string} apiKey
   * @param {"auth" | "rate" | "error" | null} errKind
   * @param {boolean} quietOvernight
   * @param {string} asOf
   */
  static #formatStatusLabel(source, apiKey, errKind, quietOvernight, asOf) {
    if (source === BoardSource.LIVE) return `Live · ${asOf}`;
    if (!apiKey || quietOvernight) return `SCHED · ${asOf}`;
    if (errKind === "auth") return `BAD 511 KEY · ${asOf}`;
    if (errKind === "rate") return `511 LIMIT · ${asOf}`;
    return `OFFLINE · SCHED ${asOf}`;
  }

  /**
   * Key-order-independent structural equality (immune to Postgres JSONB key reordering).
   * @param {any} a
   * @param {any} b
   * @returns {boolean}
   */
  static #deepEqual(a, b) {
    if (a === b) return true;
    if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
    const arrA = Array.isArray(a);
    if (arrA !== Array.isArray(b)) return false;
    if (arrA) return a.length === b.length && a.every((v, i) => PluginRunner.#deepEqual(v, b[i]));
    const ka = Object.keys(a);
    return (
      ka.length === Object.keys(b).length &&
      ka.every((k) => Object.hasOwn(b, k) && PluginRunner.#deepEqual(a[k], b[k]))
    );
  }

  /**
   * Splits a status_label ("Live · 10:25 PM" / "OFFLINE · SCHED 22:25") into its mode prefix,
   * clock format, and minute-of-day so clock ticks alone never look like status transitions.
   * @param {unknown} label
   */
  static #parseStatusTag(label) {
    const m =
      typeof label === "string" ? label.match(/^(.*?)\s*(\d{1,2}):(\d{2})(?:\s*(AM|PM))?$/) : null;
    if (!m) return null;
    let h = Number(m[2]);
    const min = Number(m[3]);
    const mer = m[4] || "";
    if (min > 59 || (mer ? h < 1 || h > 12 : h > 23)) return null;
    if (mer) h = (h % 12) + (mer === "PM" ? 12 : 0);
    return { prefix: m[1].trim(), minOfDay: h * 60 + min, is24h: !mer };
  }

  /**
   * Determines whether a weather-only change is substantial enough to redraw immediately
   * without waiting to piggyback on the next train departure.
   * @param {any} prevWx
   * @param {WeatherPayload} nextWx
   * @param {boolean} wxSettingChanged
   */
  static #isMajorWxChange(prevWx, nextWx, wxSettingChanged) {
    if (!prevWx || typeof prevWx !== "object" || wxSettingChanged) return true;
    if (
      Boolean(prevWx.ok) !== Boolean(nextWx.ok) ||
      prevWx.date_label !== nextWx.date_label ||
      prevWx.icon !== nextWx.icon ||
      Boolean(prevWx.rain_warn) !== Boolean(nextWx.rain_warn)
    ) {
      return true;
    }
    const bigShift = (
      /** @type {unknown} */ a,
      /** @type {unknown} */ b,
      /** @type {number} */ d
    ) => {
      const na = Number.parseInt(String(a ?? ""), 10);
      const nb = Number.parseInt(String(b ?? ""), 10);
      return (
        Number.isFinite(na) !== Number.isFinite(nb) ||
        (Number.isFinite(na) && Math.abs(nb - na) >= d)
      );
    };
    return (
      bigShift(prevWx.now, nextWx.now, BoardLimits.WX_REFRESH_TEMP_DELTA) ||
      bigShift(prevWx.high, nextWx.high, BoardLimits.WX_REFRESH_TEMP_DELTA) ||
      bigShift(prevWx.low, nextWx.low, BoardLimits.WX_REFRESH_TEMP_DELTA) ||
      bigShift(prevWx.rain_peak_label, nextWx.rain_peak_label, BoardLimits.WX_REFRESH_RAIN_DELTA)
    );
  }

  /**
   * Returns true when transit/alert/config state is identical to previous_merge_variables and
   * weather is either unchanged or only has minor drift (<2h old) that can piggyback later.
   * @param {Record<string, any> | null} prevMerge
   * @param {Record<string, any>} nextOut
   * @param {number} nowMinOfDay
   * @param {boolean} wxSettingChanged
   */
  static #shouldReusePrevious(prevMerge, nextOut, nowMinOfDay, wxSettingChanged) {
    if (!prevMerge) return false;
    const { trmnl_state: _ps, status_label: prevStatus, wx: prevWx, ...prevTransit } = prevMerge;
    const { trmnl_state: _ns, status_label: nextStatus, wx: nextWx, ...nextTransit } = nextOut;
    const prevTag = PluginRunner.#parseStatusTag(prevStatus);
    const nextTag = PluginRunner.#parseStatusTag(nextStatus);
    if (
      !prevTag ||
      !nextTag ||
      prevTag.prefix !== nextTag.prefix ||
      prevTag.is24h !== nextTag.is24h
    ) {
      return false;
    }
    if (!PluginRunner.#deepEqual(prevTransit, nextTransit)) return false;
    if (PluginRunner.#deepEqual(prevWx, nextWx)) return true;
    if (PluginRunner.#isMajorWxChange(prevWx, nextWx, wxSettingChanged)) return false;
    const elapsedMin =
      (nowMinOfDay - prevTag.minOfDay + TimeConst.MIN_PER_DAY) % TimeConst.MIN_PER_DAY;
    return elapsedMin < BoardLimits.WX_PIGGYBACK_MAX_MIN;
  }

  async execute() {
    const deadlineMs = Date.now() + BoardLimits.RUN_DEADLINE_MS;
    const nowDate = this.#resolveNowDate();
    const nowMs = nowDate.getTime();
    const nowSec = Math.floor(nowMs / 1000);
    const nowParts = this.#clock.getParts(nowDate);
    const { station, waypoints, theme, use24h, tempUnit, wxLoc, minLeadMin, apiKey, prevState } =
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

    const keyTag = apiKey ? PluginRunner.#keyTag(apiKey) : "";
    const prev511Bo = prevState?.k511_bo;
    const active511Bo =
      apiKey && prev511Bo && prev511Bo.t === keyTag && Number(prev511Bo.u || 0) > nowSec
        ? prev511Bo
        : null;
    const fetch511 = Boolean(apiKey && !active511Bo);

    const needGtfsSync = cache.shouldSync(prevState, nowSec, nowParts.yyyymmdd, hasCached);
    const syncClient = new GtfsSyncClient({
      stationId: station.id,
      waypoints,
      apiKey: fetch511 ? apiKey : "",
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
    const wxKey = `${wxLoc.lat.toFixed(3)},${wxLoc.lon.toFixed(3)}|${tempUnit}|${use24h ? 1 : 0}`;
    const rawCachedWx = prevState?.wx;
    const wxSettingChanged = Boolean(rawCachedWx?.k && rawCachedWx.k !== wxKey);
    const cachedWx = rawCachedWx && rawCachedWx.k === wxKey && rawCachedWx.r ? rawCachedWx : null;
    const wxAge = cachedWx ? nowSec - Number(cachedWx.at || 0) : Number.POSITIVE_INFINITY;
    const wxFresh = Boolean(cachedWx && wxAge >= 0 && wxAge < GtfsFeedConfig.WX_CACHE_TTL_SEC);
    const wxStaleOk = Boolean(cachedWx && wxAge >= 0 && wxAge < GtfsFeedConfig.WX_STALE_MAX_SEC);
    const prevWxBo = Number(prevState?.wx_bo || 0);
    const wxBackedOff = prevWxBo > nowSec;
    const fetchWx = !hasPolledWx && !wxFresh && !wxBackedOff;

    const jobs = PluginRunner.#buildJobs(
      station,
      wxFmt,
      wxLoc,
      apiKey,
      fetchWx,
      fetch511,
      needGtfsSync,
      syncClient,
      deadlineMs
    );

    const settled = await Promise.allSettled(jobs.map((j) => j.promise));
    /** @type {Map<FetchJobKindValue, PromiseSettledResult<any>>} */
    const results = new Map();
    for (let idx = 0; idx < jobs.length; idx++) results.set(jobs[idx].kind, settled[idx]);

    if (needGtfsSync) {
      ({ activeSchedule, nextState } = await syncClient.applySyncResult({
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
      minLeadMin,
      clock: this.#clock,
    });
    const { wx, nextWxCache, nextWxBo } = this.#resolveWeather({
      results,
      wxFmt,
      hasPolledWx,
      cachedWx,
      wxFresh,
      wxStaleOk,
      wxKey,
      nowParts,
      nowSec,
      prevWxBo: wxBackedOff ? prevWxBo : 0,
    });
    const { nbLive, sbLive, liveOkCount, validHttpCount, errKind, alert } = fetch511
      ? PluginRunner.#parseLiveTransit(results, nowMs, station, board)
      : {
          nbLive: null,
          sbLive: null,
          liveOkCount: 0,
          validHttpCount: 0,
          errKind: active511Bo ? active511Bo.r : null,
          alert: AlertEvaluator.empty(),
        };

    /** @type {Sf511BackoffEntry | null} */
    let next511Bo = active511Bo;
    if (fetch511) {
      if (liveOkCount > 0 || validHttpCount > 0) {
        next511Bo = null;
      } else if (errKind === "auth") {
        next511Bo = { t: keyTag, u: nowSec + GtfsFeedConfig.SF511_AUTH_BACKOFF_SEC, r: "auth" };
      } else if (errKind === "rate") {
        next511Bo = { t: keyTag, u: nowSec + GtfsFeedConfig.SF511_429_BACKOFF_SEC, r: "rate" };
      }
    }

    const auxChanged =
      (!hasPolledWx && nextWxCache && nextWxCache !== rawCachedWx) ||
      (nextWxBo > 0 && nextWxBo !== prevWxBo) ||
      Boolean(next511Bo && next511Bo !== prev511Bo) ||
      (!next511Bo && Boolean(prev511Bo));
    if (nextState || auxChanged) {
      const { wx: _w, wx_bo: _wb, k511_bo: _kb, ...base } = nextState || { st: station.id };
      /** @type {AnyTrmnlState} */
      const merged = { ...base };
      if (!hasPolledWx && nextWxCache) merged.wx = nextWxCache;
      if (nextWxBo > nowSec) merged.wx_bo = nextWxBo;
      if (next511Bo && next511Bo.u > nowSec) merged.k511_bo = next511Bo;
      nextState = ScheduleCache.fitState(merged);
    }

    const nbMerged = board.mergeWithSchedule(nbLive, Direction.NB, nowDate);
    const sbMerged = board.mergeWithSchedule(sbLive, Direction.SB, nowDate);
    const minAway = Math.min(
      nbMerged[0]?.mins_away ?? Number.POSITIVE_INFINITY,
      sbMerged[0]?.mins_away ?? Number.POSITIVE_INFINITY
    );
    const quietOvernight = validHttpCount > 0 && liveOkCount === 0 && minAway > 60;
    const source = liveOkCount > 0 ? BoardSource.LIVE : BoardSource.SCHEDULE;
    const asOf = this.#clock.timeParts(nowParts.minOfDay, use24h).full;
    const isWeekend = this.#clock.isWeekendSchedule(nowParts, activeSchedule);

    /** @type {Record<string, any>} */
    const out = {
      station: station.name,
      zone: station.zone,
      theme,
      source,
      status_label: PluginRunner.#formatStatusLabel(source, apiKey, errKind, quietOvernight, asOf),
      ...directionLabelsForStation(station.id, isWeekend),
      alert,
      wx,
      nb: BoardBuilder.cleanMinimalRows(nbMerged),
      sb: BoardBuilder.cleanMinimalRows(sbMerged),
    };

    const rawPrev = this.#input?.trmnl?.previous_merge_variables;
    const prevMerge =
      rawPrev && typeof rawPrev === "object" && !Array.isArray(rawPrev) ? rawPrev : null;
    if (
      PluginRunner.#shouldReusePrevious(prevMerge, out, nowParts.minOfDay, wxSettingChanged) &&
      prevMerge
    ) {
      const { trmnl_state: _oldState, ...cleanPrev } = prevMerge;
      return nextState ? { ...cleanPrev, trmnl_state: nextState } : cleanPrev;
    }

    if (nextState) out.trmnl_state = nextState;
    return out;
  }
}

/** @param {any} input */
export async function run(input) {
  return new PluginRunner(input).execute();
}

export { SCHEDULE };
