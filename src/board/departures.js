// @ts-check

import {
  AlertLevel,
  AlertMeta,
  ApiEndpoint,
  BoardLimits,
  BoardSource,
  Destination,
  Direction,
  DirectionList,
  FetchJobKind,
  RefreshDefaults,
  ScheduleKind,
  ScheduleKindList,
  ServiceCode,
  ServiceSpec,
  ServiceType,
  SpecialStopId,
  StationKey,
  TempUnit,
  TimeConst,
} from "../config/constants.js";
import { SCHEDULE } from "../config/schedule.js";
import { parseWeatherLocation, resolveStation } from "../config/stations.js";
import { AlertEvaluator } from "./alerts.js";
import { ClockFormatter, PACIFIC_CLOCK } from "./clock.js";
import { WeatherFormatter } from "./weather.js";

/**
 * @typedef {import("../config/constants.js").DirectionValue} DirectionValue
 * @typedef {import("../config/constants.js").ServiceCodeValue} ServiceCodeValue
 * @typedef {import("../config/constants.js").ServiceTypeValue} ServiceTypeValue
 * @typedef {import("../config/constants.js").DestinationValue} DestinationValue
 * @typedef {import("../config/constants.js").FetchJobKindValue} FetchJobKindValue
 * @typedef {import("../config/stations.js").ResolvedStation} ResolvedStation
 * @typedef {import("../gtfs/parser.js").ScheduleData} ScheduleData
 * @typedef {import("./alerts.js").ServiceAlert} ServiceAlert
 * @typedef {{ dep: number, code: ServiceCodeValue, dur: number, dest: DestinationValue }} TrainMetaEntry
 * @typedef {{ train: string, type: ServiceTypeValue, label: string, badge: string, svc_title: string, dep: string, mer: string, dep_short: string, dur: string, arr: string, arr_short: string, arr_dest: DestinationValue, arr_epoch_ms: number | null, dest: DestinationValue, delay: number, canceled: boolean, live: boolean, mins_away: number, epoch_ms: number, hero_sub: string, follow_lbl: string, arr_line: string, follow_arr: string, miss_line: string }} DepartureRow
 */

export const SUNNYVALE_STOPS = Object.freeze({
  nb: SpecialStopId.SUNNYVALE_NB,
  sb: SpecialStopId.SUNNYVALE_SB,
});

/**
 * Departure board assembly, live/schedule merging, rail projection, and refresh scheduling.
 */
export class BoardBuilder {
  /** @type {ScheduleData} */
  #schedule;
  /** @type {ResolvedStation} */
  #station;
  /** @type {boolean} */
  #isDefaultStation;
  /** @type {boolean} */
  #use24h;
  /** @type {ClockFormatter} */
  #clock;
  /** @type {Map<string, TrainMetaEntry>} */
  #trainMeta;

  /**
   * @param {{ schedule?: ScheduleData, stationId?: string, use24h?: boolean, clock?: ClockFormatter, trainMeta?: Map<string, TrainMetaEntry> }} [opts]
   */
  constructor({
    schedule = SCHEDULE,
    stationId = StationKey.SUNNYVALE,
    use24h = false,
    clock = PACIFIC_CLOCK,
    trainMeta,
  } = {}) {
    this.#schedule = schedule;
    this.#station = resolveStation(stationId);
    this.#isDefaultStation = this.#station.id === StationKey.SUNNYVALE;
    this.#use24h = use24h;
    this.#clock = clock;
    this.#trainMeta = trainMeta || BoardBuilder.buildTrainMeta(schedule);
  }

  /**
   * @param {ScheduleData} schedule
   * @returns {Map<string, TrainMetaEntry>}
   */
  static buildTrainMeta(schedule) {
    /** @type {Map<string, TrainMetaEntry>} */
    const map = new Map();
    for (const kind of ScheduleKindList) {
      for (const dir of DirectionList) {
        for (const [dep, train, code, dur, dest] of schedule[kind][dir]) {
          map.set(`${dir}:${train}`, { dep, code, dur, dest });
        }
      }
    }
    return map;
  }

  /**
   * @param {unknown} lineRef
   * @param {unknown} trainNumber
   * @returns {{ type: ServiceTypeValue, label: string, badge: string }}
   */
  static classifyService(lineRef, trainNumber) {
    const lr = String(lineRef || "").toLowerCase();
    const tn = String(trainNumber || "").trim();
    const spec =
      lr.includes("express") || /^5\d{2}$/.test(tn)
        ? ServiceSpec[ServiceCode.EXPRESS]
        : lr.includes("limited") || /^4\d{2}$/.test(tn)
          ? ServiceSpec[ServiceCode.LIMITED]
          : ServiceSpec[ServiceCode.LOCAL];
    return { type: spec.type, label: spec.label, badge: spec.badge };
  }

  /**
   * @param {ServiceCodeValue} code
   * @returns {{ type: ServiceTypeValue, label: string, badge: string }}
   */
  static #classifyCode(code) {
    const spec = ServiceSpec[code] || ServiceSpec[ServiceCode.LOCAL];
    return { type: spec.type, label: spec.label, badge: spec.badge };
  }

  /** @param {ServiceTypeValue} type */
  static #shortServiceLabel(type) {
    if (type === ServiceType.EXPRESS) return ServiceSpec[ServiceCode.EXPRESS].short;
    if (type === ServiceType.LIMITED) return ServiceSpec[ServiceCode.LIMITED].short;
    return ServiceSpec[ServiceCode.LOCAL].short;
  }

  /**
   * @param {unknown} destinationName
   * @param {DirectionValue} direction
   * @param {DestinationValue | undefined} metaDest
   * @returns {DestinationValue}
   */
  static #parseDestTag(destinationName, direction, metaDest) {
    const dn = String(destinationName || "").toLowerCase();
    if (metaDest === Destination.NONSTOP) return Destination.NONSTOP;
    if (dn.includes("tamien")) return Destination.TAMIEN;
    if (dn.includes("gilroy")) return Destination.GILROY;
    if (metaDest) return metaDest;
    return direction === Direction.NB ? Destination.SF : Destination.SJ;
  }

  /**
   * @param {DirectionValue} direction
   * @param {DestinationValue} dest
   * @returns {DestinationValue}
   */
  static #arrivalDestTag(direction, dest) {
    if (dest === Destination.TAMIEN || dest === Destination.GILROY) return dest;
    return direction === Direction.NB ? Destination.SF : Destination.SJ;
  }

  /**
   * @param {{ direction: DirectionValue, svc: { type: ServiceTypeValue, label: string, badge: string }, train: string, dur: number | null, dest: DestinationValue, arrShort: string, delay: number, canceled: boolean }} params
   */
  #buildDetailStrings({ direction, svc, train, dur, dest, arrShort, delay, canceled }) {
    const svcTitle = train ? `${svc.label} ${train}` : svc.label;
    const shortSvc = BoardBuilder.#shortServiceLabel(svc.type);
    const arrDest = BoardBuilder.#arrivalDestTag(direction, dest);

    if (canceled) {
      return {
        hero_sub: `${svcTitle} · Canceled`,
        follow_lbl: train ? `${shortSvc} ${train} Canc` : `${shortSvc} Canc`,
        arr_line: "",
        follow_arr: "Canc",
        miss_line: "",
      };
    }

    const isDelayed = delay >= BoardLimits.DELAY_REPORT_MIN;
    const durStr = dur != null && dur > 0 ? `${dur}m` : "";
    let heroSub = "";

    if (isDelayed) {
      heroSub = `${svcTitle} · late +${delay}m`;
    } else if (dest === Destination.NONSTOP) {
      heroSub = `${svcTitle} · ${durStr ? `${durStr} Nonstop` : "Nonstop"}`;
    } else if (dest === Destination.TAMIEN || dest === Destination.GILROY) {
      heroSub = [svcTitle, durStr, dest].filter(Boolean).join(" · ");
    } else {
      const toLbl = direction === Direction.NB ? "to SF" : "to SJ";
      heroSub = `${svcTitle} · ${durStr ? `${durStr} ${toLbl}` : toLbl}`;
    }

    const followLbl = isDelayed
      ? train
        ? `${shortSvc} ${train} +${delay}m`
        : `${shortSvc} +${delay}m`
      : svcTitle;

    const arrLine = arrShort ? `Arr ${arrDest} ${arrShort}` : "";
    const followArr = arrShort ? `→${arrShort}` : "";

    return {
      hero_sub: heroSub,
      follow_lbl: followLbl,
      arr_line: arrLine,
      follow_arr: followArr,
      miss_line: "",
    };
  }

  /**
   * @param {string} rawText
   * @param {DirectionValue} direction
   * @param {number} nowMs
   * @returns {DepartureRow[]}
   */
  parseStopMonitoring(rawText, direction, nowMs) {
    const clean = ClockFormatter.stripBom(rawText).trim();
    if (!clean) throw new Error("Empty 511 response");
    const json = JSON.parse(clean);
    const delivery = json?.ServiceDelivery || json?.Siri?.ServiceDelivery;
    if (!delivery?.StopMonitoringDelivery) {
      throw new Error("Missing StopMonitoringDelivery in 511 response");
    }
    const smd = Array.isArray(delivery.StopMonitoringDelivery)
      ? delivery.StopMonitoringDelivery[0]
      : delivery.StopMonitoringDelivery;

    let visits = smd?.MonitoredStopVisit;
    if (!visits) return [];
    if (!Array.isArray(visits)) visits = [visits];

    /** @type {DepartureRow[]} */
    const rows = [];
    /** @type {Set<string>} */
    const seen = new Set();

    for (const visit of visits) {
      const mvj = visit?.MonitoredVehicleJourney;
      const mc = mvj?.MonitoredCall;
      if (!mvj || !mc) continue;

      const train = String(
        mvj?.FramedVehicleJourneyRef?.DatedVehicleJourneyRef || mvj?.VehicleRef || ""
      ).trim();
      const aimedIso = mc.AimedDepartureTime || mc.AimedArrivalTime;
      const expectedIso = mc.ExpectedDepartureTime || mc.ExpectedArrivalTime || aimedIso;
      if (!expectedIso) continue;

      const depMs = Date.parse(expectedIso);
      if (!Number.isFinite(depMs) || depMs < nowMs - BoardLimits.DEPARTURE_GRACE_MS) continue;

      const aimedMs = aimedIso ? Date.parse(aimedIso) : depMs;
      const rawDelayMin = Number.isFinite(aimedMs)
        ? Math.round((depMs - aimedMs) / TimeConst.MS_PER_MIN)
        : 0;
      const delay = rawDelayMin >= BoardLimits.DELAY_REPORT_MIN ? rawDelayMin : 0;

      const depStatus = String(mc.DepartureStatus || mc.ArrivalStatus || "").toLowerCase();
      const canceled = depStatus.includes("cancel");

      const dedupKey = train || String(Math.round(depMs / TimeConst.MS_PER_MIN));
      if (seen.has(dedupKey)) continue;
      seen.add(dedupKey);

      const svc = BoardBuilder.classifyService(mvj.LineRef || mvj.PublishedLineName, train);
      const meta = this.#trainMeta.get(`${direction}:${train}`);
      const depParts = this.#clock.getParts(new Date(depMs));
      const tp = this.#clock.timeParts(depParts.minOfDay, this.#use24h);
      const dur = meta
        ? meta.dur
        : this.#isDefaultStation
          ? BoardLimits.FALLBACK_DURATION_MIN[direction][svc.type]
          : null;
      const arrMin = dur != null ? depParts.minOfDay + dur : null;
      const arrTp = arrMin != null ? this.#clock.timeParts(arrMin, this.#use24h) : null;
      const dest = BoardBuilder.#parseDestTag(mvj.DestinationName, direction, meta?.dest);
      const arrDest = BoardBuilder.#arrivalDestTag(direction, dest);
      const minsAway = Math.max(0, Math.round((depMs - nowMs) / TimeConst.MS_PER_MIN));
      const details = this.#buildDetailStrings({
        direction,
        svc,
        train,
        dur,
        dest,
        arrShort: arrTp ? arrTp.short : "",
        delay,
        canceled,
      });

      rows.push({
        train: train || svc.badge,
        type: svc.type,
        label: svc.label,
        badge: svc.badge,
        svc_title: train ? `${svc.label} ${train}` : svc.label,
        dep: tp.hm,
        mer: tp.mer,
        dep_short: tp.short,
        dur: dur != null ? `${dur}m` : "",
        arr: arrTp ? arrTp.hm : "",
        arr_short: arrTp ? arrTp.short : "",
        arr_dest: arrDest,
        arr_epoch_ms: dur != null ? depMs + dur * TimeConst.MS_PER_MIN : null,
        dest,
        delay,
        canceled,
        live: true,
        mins_away: minsAway,
        epoch_ms: depMs,
        ...details,
      });
    }

    rows.sort((a, b) => a.epoch_ms - b.epoch_ms);
    return rows;
  }

  /**
   * @param {DirectionValue} direction
   * @param {Date | string | number} nowDate
   * @param {number} [count]
   * @param {Set<string>} [excludeTrains]
   * @returns {DepartureRow[]}
   */
  getScheduledDepartures(
    direction,
    nowDate,
    count = BoardLimits.ROW_COUNT,
    excludeTrains = new Set()
  ) {
    const now = nowDate instanceof Date ? nowDate : new Date(nowDate);
    const nowParts = this.#clock.getParts(now);
    const nowMinuteMs = now.getTime() - nowParts.second * 1000;
    /** @type {DepartureRow[]} */
    const candidates = [];

    for (const dayOffset of [-1, 0, 1]) {
      const refParts = this.#clock.getShiftedParts(nowParts, dayOffset);
      const kind = this.#clock.isWeekendSchedule(refParts, this.#schedule)
        ? ScheduleKind.WEEKEND
        : ScheduleKind.WEEKDAY;
      const table = this.#schedule[kind][direction];

      for (const [depMin, train, code, dur, dest] of table) {
        const deltaMin = dayOffset * TimeConst.MIN_PER_DAY + depMin - nowParts.minOfDay;
        if (deltaMin < 0) continue;
        if (dayOffset === -1 && depMin < TimeConst.MIN_PER_DAY) continue;
        if (dayOffset <= 0 && excludeTrains.has(train)) continue;

        const svc = BoardBuilder.#classifyCode(code);
        const tp = this.#clock.timeParts(depMin, this.#use24h);
        const arrMin = depMin + dur;
        const arrTp = this.#clock.timeParts(arrMin, this.#use24h);
        const arrDest = BoardBuilder.#arrivalDestTag(direction, dest);
        const depEpochMs = nowMinuteMs + deltaMin * TimeConst.MS_PER_MIN;
        const details = this.#buildDetailStrings({
          direction,
          svc,
          train,
          dur,
          dest,
          arrShort: arrTp.short,
          delay: 0,
          canceled: false,
        });

        candidates.push({
          train,
          type: svc.type,
          label: svc.label,
          badge: svc.badge,
          svc_title: `${svc.label} ${train}`,
          dep: tp.hm,
          mer: tp.mer,
          dep_short: tp.short,
          dur: `${dur}m`,
          arr: arrTp.hm,
          arr_short: arrTp.short,
          arr_dest: arrDest,
          arr_epoch_ms: depEpochMs + dur * TimeConst.MS_PER_MIN,
          dest,
          delay: 0,
          canceled: false,
          live: false,
          mins_away: deltaMin,
          epoch_ms: depEpochMs,
          ...details,
        });
      }
    }

    candidates.sort((a, b) => a.mins_away - b.mins_away);
    /** @type {DepartureRow[]} */
    const out = [];
    /** @type {Set<string>} */
    const seen = new Set();
    for (const item of candidates) {
      const k = `${item.train}:${item.dep_short}`;
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(item);
      if (out.length >= count) break;
    }
    return out;
  }

  /**
   * @param {DepartureRow[]} rows
   * @returns {DepartureRow[]}
   */
  static #attachMissedArrival(rows) {
    if (rows.length === 0) return rows;
    const hero = rows[0];
    const next = rows.slice(1).find((r) => !r.canceled && Boolean(r.arr_short));
    let missLine = "";
    if (next) {
      if (
        !hero.canceled &&
        hero.arr_epoch_ms != null &&
        next.arr_epoch_ms != null &&
        hero.arr_dest === next.arr_dest
      ) {
        const deltaMin = Math.round((next.arr_epoch_ms - hero.arr_epoch_ms) / TimeConst.MS_PER_MIN);
        let deltaTag = "";
        if (deltaMin === 0) deltaTag = " (same)";
        else if (deltaMin < 0 && deltaMin > -180) deltaTag = ` (${deltaMin}m)`;
        else if (deltaMin > 0 && deltaMin < 60) deltaTag = ` (+${deltaMin}m)`;
        else if (deltaMin >= 60 && deltaMin < 180) {
          const h = Math.floor(deltaMin / 60);
          const m = deltaMin % 60;
          deltaTag = m ? ` (+${h}h${m}m)` : ` (+${h}h)`;
        }
        missLine = `If missed: ${next.arr_dest} ${next.arr_short}${deltaTag}`;
      } else {
        missLine = `Next: ${next.arr_dest} ${next.arr_short}`;
      }
    }
    return rows.map((row, idx) => (idx === 0 ? { ...row, miss_line: missLine } : row));
  }

  /**
   * @param {DepartureRow[] | null} liveRows
   * @param {DirectionValue} direction
   * @param {Date} nowDate
   * @returns {DepartureRow[]}
   */
  mergeWithSchedule(liveRows, direction, nowDate) {
    const base = Array.isArray(liveRows) ? liveRows.slice(0, BoardLimits.ROW_COUNT) : [];
    if (base.length >= BoardLimits.ROW_COUNT) return BoardBuilder.#attachMissedArrival(base);
    const nowMs = nowDate.getTime();
    const exclude = new Set(base.map((r) => r.train));
    const fill = this.getScheduledDepartures(direction, nowDate, BoardLimits.ROW_COUNT, exclude);
    const merged = [...base];
    const lastLiveMs =
      base.length > 0 ? base[base.length - 1].epoch_ms : nowMs - BoardLimits.DEPARTURE_GRACE_MS;

    for (const item of fill) {
      if (merged.length >= BoardLimits.ROW_COUNT) break;
      if (base.length > 0 && item.epoch_ms <= lastLiveMs + BoardLimits.DEPARTURE_GRACE_MS) continue;
      merged.push(item);
    }
    for (const item of fill) {
      if (merged.length >= BoardLimits.ROW_COUNT) break;
      if (merged.some((m) => m.train === item.train && m.dep_short === item.dep_short)) continue;
      merged.push(item);
    }
    return BoardBuilder.#attachMissedArrival(merged.slice(0, BoardLimits.ROW_COUNT));
  }

  /** @param {DepartureRow[]} list */
  static cleanMinimalRows(list) {
    return list.map(
      ({
        train,
        type,
        dep,
        mer,
        dep_short,
        delay,
        canceled,
        live,
        hero_sub,
        follow_lbl,
        arr_line,
        follow_arr,
        miss_line,
      }) => ({
        train,
        type,
        dep,
        mer,
        dep_short,
        delay,
        canceled,
        live,
        hero_sub,
        follow_lbl,
        arr_line,
        follow_arr,
        miss_line,
      })
    );
  }

  /**
   * @param {Date | string | number} nowDate
   * @param {DepartureRow[]} nbList
   * @param {DepartureRow[]} sbList
   * @param {{ debounceSec?: number, clusterSec?: number, postDepartBufferSec?: number, preServiceLeadSec?: number, maxSleepSec?: number }} [opts]
   */
  computeNextRefreshSeconds(
    nowDate,
    nbList,
    sbList,
    {
      debounceSec = RefreshDefaults.DEBOUNCE_SEC,
      clusterSec = RefreshDefaults.CLUSTER_SEC,
      postDepartBufferSec = RefreshDefaults.POST_DEPART_BUFFER_SEC,
      preServiceLeadSec = RefreshDefaults.PRE_SERVICE_LEAD_SEC,
      maxSleepSec = RefreshDefaults.MAX_SLEEP_SEC,
    } = {}
  ) {
    const nowMs = (nowDate instanceof Date ? nowDate : new Date(nowDate)).getTime();
    const upcoming = [...(nbList || []), ...(sbList || [])]
      .filter((t) => !t.canceled && Number.isFinite(t.epoch_ms) && t.epoch_ms > nowMs)
      .map((t) => t.epoch_ms)
      .sort((a, b) => a - b);

    if (upcoming.length === 0) return debounceSec;

    const firstSec = Math.round((upcoming[0] - nowMs) / 1000);
    if (firstSec > RefreshDefaults.OVERNIGHT_GAP_SEC) {
      return Math.max(debounceSec, Math.min(maxSleepSec, firstSec - preServiceLeadSec));
    }

    let clusterEndMs = upcoming[0];
    for (let i = 1; i < upcoming.length; i++) {
      if (upcoming[i] - clusterEndMs <= clusterSec * 1000) clusterEndMs = upcoming[i];
      else break;
    }

    const targetSec = Math.round((clusterEndMs - nowMs) / 1000) + postDepartBufferSec;
    return Math.max(debounceSec, Math.min(maxSleepSec, targetSec));
  }

  /**
   * @param {Date | string | number} nowDate
   * @param {{ windowMin?: number }} [opts]
   */
  shouldPushWebhook(nowDate, { windowMin = RefreshDefaults.WEBHOOK_WINDOW_MIN } = {}) {
    const now = nowDate instanceof Date ? nowDate : new Date(nowDate);
    const parts = this.#clock.getParts(now);
    const tableKey = this.#clock.isWeekendSchedule(parts, this.#schedule)
      ? ScheduleKind.WEEKEND
      : ScheduleKind.WEEKDAY;
    const allMins = [...this.#schedule[tableKey].nb, ...this.#schedule[tableKey].sb].map(
      (r) => r[0]
    );

    const prevParts = this.#clock.getShiftedParts(parts, -1);
    const prevKey = this.#clock.isWeekendSchedule(prevParts, this.#schedule)
      ? ScheduleKind.WEEKEND
      : ScheduleKind.WEEKDAY;
    const prevOvernight = [...this.#schedule[prevKey].nb, ...this.#schedule[prevKey].sb]
      .map((r) => r[0])
      .filter((m) => m >= TimeConst.MIN_PER_DAY - windowMin)
      .map((m) => m - TimeConst.MIN_PER_DAY);

    const combined = [...allMins, ...prevOvernight];
    const minNow = parts.minOfDay;

    if (allMins.length > 0) {
      const firstMorning = Math.min(...allMins);
      const wakeStart = firstMorning - RefreshDefaults.PRE_SERVICE_LEAD_MIN;
      if (minNow >= wakeStart && minNow < wakeStart + windowMin) return true;
    }

    return combined.some((depMin) => {
      const elapsed = minNow - depMin;
      return elapsed >= 1 && elapsed <= windowMin;
    });
  }

  /** @param {DepartureRow[]} list */
  static #stripInternalFields(list) {
    return list.map(
      ({
        epoch_ms: _e,
        label: _l,
        badge: _b,
        arr: _a,
        arr_short: _as,
        arr_dest: _ad,
        arr_epoch_ms: _ae,
        mins_away: _m,
        ...rest
      }) => rest
    );
  }

  /**
   * @param {{ url: string, headers: Record<string, string>, fetchImpl: typeof fetch, timeoutMs: number }} params
   */
  static async #fetchTextWithTimeout({ url, headers, fetchImpl, timeoutMs }) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error("Upstream timeout")), timeoutMs);
    try {
      const res = await fetchImpl(url, { method: "GET", headers, signal: controller.signal });
      if (!res.ok) throw new Error(`Upstream HTTP ${res.status}`);
      return await res.text();
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * @param {{ apiKey?: string, now?: Date | string | number, fetchImpl?: typeof fetch, timeoutMs?: number, forceFallback?: boolean, includeWeather?: boolean, weatherLocation?: string, tempUnit?: string }} [opts]
   */
  async build({
    apiKey = "",
    now = new Date(),
    fetchImpl = globalThis.fetch,
    timeoutMs = BoardLimits.FETCH_TIMEOUT_MS,
    forceFallback = false,
    includeWeather = true,
    weatherLocation = "",
    tempUnit = TempUnit.FAHRENHEIT,
  } = {}) {
    const wxLoc = parseWeatherLocation(weatherLocation, this.#station);
    const wxFmt = new WeatherFormatter({
      fallbackLabel: wxLoc.fallbackLabel,
      use24h: this.#use24h,
      tempUnit,
      clock: this.#clock,
    });
    const alertEval = new AlertEvaluator(this.#station);

    const nowDate = now instanceof Date ? now : new Date(now);
    const nowMs = nowDate.getTime();
    const nowParts = this.#clock.getParts(nowDate);

    /** @type {DepartureRow[] | null} */
    let nbLive = null;
    /** @type {DepartureRow[] | null} */
    let sbLive = null;
    let liveOkCount = 0;
    /** @type {ServiceAlert} */
    let alert = AlertEvaluator.empty();
    let wx = wxFmt.fallback();

    const canFetch = typeof fetchImpl === "function";
    const wantLive511 = !forceFallback && Boolean(apiKey) && canFetch;
    const wantWeather = includeWeather && !forceFallback && canFetch;

    /** @type {Array<{ kind: FetchJobKindValue, promise: Promise<string> }>} */
    const jobs = [];
    if (wantLive511) {
      const h511 = { Accept: "application/json", "Accept-Encoding": "gzip" };
      const encKey = encodeURIComponent(apiKey);
      const stopBase = `${ApiEndpoint.SF511_STOP_BASE}&api_key=${encKey}`;
      const alertUrl = `${ApiEndpoint.SF511_ALERTS_BASE}&api_key=${encKey}`;
      jobs.push(
        {
          kind: FetchJobKind.NB,
          promise: BoardBuilder.#fetchTextWithTimeout({
            url: `${stopBase}&stopCode=${this.#station.nb}`,
            headers: h511,
            fetchImpl,
            timeoutMs,
          }),
        },
        {
          kind: FetchJobKind.SB,
          promise: BoardBuilder.#fetchTextWithTimeout({
            url: `${stopBase}&stopCode=${this.#station.sb}`,
            headers: h511,
            fetchImpl,
            timeoutMs,
          }),
        },
        {
          kind: FetchJobKind.ALERTS,
          promise: BoardBuilder.#fetchTextWithTimeout({
            url: alertUrl,
            headers: h511,
            fetchImpl,
            timeoutMs: Math.min(timeoutMs, BoardLimits.SUB_FETCH_TIMEOUT_MS),
          }),
        }
      );
    }
    if (wantWeather) {
      jobs.push({
        kind: FetchJobKind.WX,
        promise: BoardBuilder.#fetchTextWithTimeout({
          url: wxFmt.buildOpenMeteoUrl(wxLoc),
          headers: { Accept: "application/json", "User-Agent": ApiEndpoint.USER_AGENT },
          fetchImpl,
          timeoutMs: Math.min(timeoutMs, BoardLimits.SUB_FETCH_TIMEOUT_MS),
        }),
      });
    }

    const settled = await Promise.allSettled(jobs.map((j) => j.promise));
    for (let idx = 0; idx < settled.length; idx++) {
      const res = settled[idx];
      if (res.status !== "fulfilled") continue;
      const kind = jobs[idx].kind;
      try {
        if (kind === FetchJobKind.NB) {
          nbLive = this.parseStopMonitoring(res.value, Direction.NB, nowMs);
          if (nbLive.length > 0) liveOkCount += 1;
        } else if (kind === FetchJobKind.SB) {
          sbLive = this.parseStopMonitoring(res.value, Direction.SB, nowMs);
          if (sbLive.length > 0) liveOkCount += 1;
        } else if (kind === FetchJobKind.ALERTS) {
          alert = alertEval.parse(res.value, nowMs);
        } else if (kind === FetchJobKind.WX) {
          wx = wxFmt.parse(res.value, nowParts);
        }
      } catch {
        // Upstream parse errors degrade cleanly to schedule / fallbackWeather.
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

    const nbFull = this.mergeWithSchedule(nbLive, Direction.NB, nowDate);
    const sbFull = this.mergeWithSchedule(sbLive, Direction.SB, nowDate);
    const source = liveOkCount > 0 ? BoardSource.LIVE : BoardSource.SCHEDULE;
    const asOf = this.#clock.formatTime12(nowParts.minOfDay, true);

    return {
      station: this.#station.name,
      zone: this.#station.zone,
      source,
      as_of: asOf,
      status_label: source === BoardSource.LIVE ? `Live · ${asOf}` : `OFFLINE · SCHED ${asOf}`,
      next_refresh_seconds: this.computeNextRefreshSeconds(nowDate, nbFull, sbFull),
      alert,
      wx,
      nb: BoardBuilder.#stripInternalFields(nbFull),
      sb: BoardBuilder.#stripInternalFields(sbFull),
    };
  }
}
