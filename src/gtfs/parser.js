// @ts-check

import {
  DestCode,
  Destination,
  Direction,
  DirectionList,
  GtfsFile,
  GtfsFlag,
  GtfsStopTimeCol,
  ScheduleKind,
  ScheduleKindList,
  ServiceCode,
  SpecialStopId,
  TimeConst,
  ValidationBounds,
  ZipSpec,
} from "../config/constants.js";
import { DEFAULT_STATION_ID, resolveStation, resolveWaypoints } from "../config/stations.js";
import { ZipArchive } from "./zip.js";

/**
 * @typedef {import("../config/constants.js").DirectionValue} DirectionValue
 * @typedef {import("../config/constants.js").ScheduleKindValue} ScheduleKindValue
 * @typedef {import("../config/constants.js").ServiceCodeValue} ServiceCodeValue
 * @typedef {import("../config/constants.js").DestinationValue} DestinationValue
 * @typedef {import("../config/stations.js").ResolvedStation} ResolvedStation
 * @typedef {import("../config/stations.js").ResolvedWaypoints} ResolvedWaypoints
 * @typedef {Array<number | null>} WaypointOffsets
 * @typedef {[number, string, ServiceCodeValue, number, DestinationValue] | [number, string, ServiceCodeValue, number, DestinationValue, WaypointOffsets]} ScheduleTuple
 * @typedef {{ feed_start: string, feed_end: string, holidays: string[], waypoints?: { nb: string[], sb: string[] }, weekday: { nb: ScheduleTuple[], sb: ScheduleTuple[] }, weekend: { nb: ScheduleTuple[], sb: ScheduleTuple[] } }} ScheduleData
 * @typedef {{ service_id: string, start_date?: string, end_date?: string }} ServiceChoice
 * @typedef {{ serviceId: string, routeName: string, train: string, headsign: string }} TripRecord
 */

const VALID_SVC_CODES = new Set(Object.values(ServiceCode));
const YMD_RE = /^\d{8}$/;
const TRAIN_ID_RE = /^[A-Za-z0-9_-]{1,12}$/;

/**
 * Extracts and validates a single station's weekday/weekend timetable (plus configured
 * intermediate waypoint arrival offsets) from a Caltrain GTFS ZIP.
 */
export class GtfsScheduleParser {
  /** @type {ResolvedStation} */
  #station;
  /** @type {ResolvedWaypoints} */
  #waypoints;

  /**
   * @param {string} [stationId]
   * @param {ResolvedWaypoints | null} [waypoints]
   */
  constructor(stationId = DEFAULT_STATION_ID, waypoints = null) {
    this.#station = resolveStation(stationId);
    this.#waypoints = waypoints || resolveWaypoints(this.#station.id);
  }

  /** @param {string} hms */
  static #parseGtfsMinutes(hms) {
    const m = String(hms || "").match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
    return m ? Number(m[1]) * 60 + Number(m[2]) : null;
  }

  /** @param {string} ymd */
  static #ymdToUtcMs(ymd) {
    return Date.UTC(Number(ymd.slice(0, 4)), Number(ymd.slice(4, 6)) - 1, Number(ymd.slice(6, 8)));
  }

  /** @param {string} ymd */
  static #isWeekendDate(ymd) {
    const dow = new Date(GtfsScheduleParser.#ymdToUtcMs(ymd)).getUTCDay();
    return dow === 0 || dow === 6;
  }

  /**
   * @param {string} routeShortName
   * @param {string} train
   * @returns {ServiceCodeValue}
   */
  static #routeToServiceCode(routeShortName, train) {
    const r = String(routeShortName || "").toLowerCase();
    const tn = String(train || "").trim();
    if (r.includes("express") || /^5\d{2}\b/.test(tn)) return ServiceCode.EXPRESS;
    if (r.includes("limited") || /^4\d{2}\b/.test(tn)) return ServiceCode.LIMITED;
    return ServiceCode.LOCAL;
  }

  /** @param {string} stopsText */
  #resolveStopIdsByName(stopsText) {
    if (!stopsText) return null;
    const target = this.#station.name.toLowerCase();
    let nb = "";
    let sb = "";
    for (const r of ZipArchive.parseCsv(stopsText)) {
      const id = (r.stop_id || "").trim();
      const nm = (r.stop_name || "").toLowerCase();
      if (!id || !nm.includes(target) || nm.includes("elevator") || nm.includes("shuttle")) {
        continue;
      }
      if (nm.includes("northbound")) nb = id;
      else if (nm.includes("southbound")) sb = id;
    }
    return nb || sb ? { nb: nb || this.#station.nb, sb: sb || this.#station.sb } : null;
  }

  /**
   * Single-pass indexOf scanner for stop_times.txt to avoid splitting huge files into line arrays.
   * Collects target station departures, trip terminal arrivals, and watched waypoint arrivals.
   * @param {string} stopTimesText
   * @param {Map<string, TripRecord>} tripById
   * @param {string} nbStopId
   * @param {string} sbStopId
   * @param {Set<string>} watchedStopIds
   */
  static #scanStopTimes(stopTimesText, tripById, nbStopId, sbStopId, watchedStopIds) {
    const clean =
      stopTimesText.charCodeAt(0) === ZipSpec.UTF8_BOM ? stopTimesText.slice(1) : stopTimesText;
    const firstNl = clean.indexOf("\n");
    if (firstNl < 0) throw new Error("GTFS stop_times.txt missing rows");

    const headers = ZipArchive.parseCsvLine(clean.slice(0, firstNl).replace(/\r$/, "")).map((h) =>
      h.trim()
    );
    const idxTrip = headers.indexOf(GtfsStopTimeCol.TRIP_ID);
    const idxArr = headers.indexOf(GtfsStopTimeCol.ARRIVAL_TIME);
    const idxDep = headers.indexOf(GtfsStopTimeCol.DEPARTURE_TIME);
    const idxStop = headers.indexOf(GtfsStopTimeCol.STOP_ID);
    const idxSeq = headers.indexOf(GtfsStopTimeCol.STOP_SEQUENCE);
    if (idxTrip < 0 || idxDep < 0 || idxStop < 0 || idxSeq < 0) {
      throw new Error("GTFS stop_times.txt missing required columns");
    }

    /** @type {Map<string, { dir: DirectionValue, seq: number, depMin: number | null }>} */
    const targetStopByTrip = new Map();
    /** @type {Map<string, { stopId: string, seq: number, arrMin: number | null }>} */
    const lastStopByTrip = new Map();
    /** @type {Map<string, Map<string, number>>} */
    const waypointArrByTrip = new Map();

    let pos = firstNl + 1;
    while (pos < clean.length) {
      let nl = clean.indexOf("\n", pos);
      if (nl < 0) nl = clean.length;
      const end = nl > pos && clean.charCodeAt(nl - 1) === ZipSpec.CR_BYTE ? nl - 1 : nl;
      if (end > pos) {
        const cols = ZipArchive.parseCsvLine(clean.slice(pos, end));
        const tripId = (cols[idxTrip] || "").trim();
        const seq = Number(cols[idxSeq]);
        if (tripById.has(tripId) && Number.isFinite(seq)) {
          const stopId = (cols[idxStop] || "").trim();
          const depMin = GtfsScheduleParser.#parseGtfsMinutes(cols[idxDep] || cols[idxArr]);
          const arrMin = GtfsScheduleParser.#parseGtfsMinutes(cols[idxArr] || cols[idxDep]);
          const prevLast = lastStopByTrip.get(tripId);
          if (!prevLast || seq > prevLast.seq) lastStopByTrip.set(tripId, { stopId, seq, arrMin });
          if (stopId === nbStopId || stopId === sbStopId) {
            targetStopByTrip.set(tripId, {
              dir: stopId === nbStopId ? Direction.NB : Direction.SB,
              seq,
              depMin,
            });
          }
          if (arrMin != null && watchedStopIds.has(stopId)) {
            let wpMap = waypointArrByTrip.get(tripId);
            if (!wpMap) {
              wpMap = new Map();
              waypointArrByTrip.set(tripId, wpMap);
            }
            wpMap.set(stopId, arrMin);
          }
        }
      }
      pos = nl + 1;
    }
    return { targetStopByTrip, lastStopByTrip, waypointArrByTrip };
  }

  /**
   * @param {Array<Record<string, string>>} candidates
   * @param {string} todayYmd
   * @param {Map<string, number>} stopCounts
   * @returns {ServiceChoice | null}
   */
  static #pickBestCalendarService(candidates, todayYmd, stopCounts) {
    if (candidates.length === 0) return null;
    const active = candidates.filter(
      (c) => (!c.start_date || c.start_date <= todayYmd) && (!c.end_date || todayYmd <= c.end_date)
    );
    const pool = active.length > 0 ? active : candidates;
    const best = pool.slice().sort((a, b) => {
      const diff = (stopCounts.get(b.service_id) || 0) - (stopCounts.get(a.service_id) || 0);
      if (diff !== 0) return diff;
      return String(b.end_date || "").localeCompare(String(a.end_date || ""));
    })[0];
    return best
      ? { service_id: best.service_id, start_date: best.start_date, end_date: best.end_date }
      : null;
  }

  /**
   * Fallback for exception-only GTFS feeds where calendar.txt is omitted or empty.
   * Handles weekday-only (e.g. Gilroy) and weekend-only (e.g. Broadway) stations without throwing.
   * @param {Array<Record<string, string>>} calDateRows
   * @param {string} todayYmd
   * @param {Map<string, number>} stopCounts
   * @returns {{ wkSvc: ServiceChoice | null, weSvc: ServiceChoice | null }}
   */
  static #inferCalendarDateServices(calDateRows, todayYmd, stopCounts) {
    const added = calDateRows.filter(
      (r) => r.exception_type === GtfsFlag.EXCEPTION_ADDED && YMD_RE.test(r.date)
    );
    if (added.length === 0) return { wkSvc: null, weSvc: null };

    const centerMs = GtfsScheduleParser.#ymdToUtcMs(todayYmd);
    const windowMs = TimeConst.NEARBY_CALENDAR_DAYS * TimeConst.MS_PER_DAY;
    const nearby = added.filter(
      (r) => Math.abs(GtfsScheduleParser.#ymdToUtcMs(r.date) - centerMs) <= windowMs
    );
    const sourceRows = nearby.length > 0 ? nearby : added;

    /** @type {Map<string, { wkDays: number, weDays: number, start: string, end: string }>} */
    const stats = new Map();
    let minDate = "";
    let maxDate = "";
    for (const r of sourceRows) {
      if (!minDate || r.date < minDate) minDate = r.date;
      if (!maxDate || r.date > maxDate) maxDate = r.date;
      const s = stats.get(r.service_id) || { wkDays: 0, weDays: 0, start: r.date, end: r.date };
      if (GtfsScheduleParser.#isWeekendDate(r.date)) s.weDays += 1;
      else s.wkDays += 1;
      if (r.date < s.start) s.start = r.date;
      if (r.date > s.end) s.end = r.date;
      stats.set(r.service_id, s);
    }

    /** @param {boolean} requireStopTrips */
    const rankBuckets = (requireStopTrips) => {
      /** @type {Array<ServiceChoice & { score: number }>} */
      const wk = [];
      /** @type {Array<ServiceChoice & { score: number }>} */
      const we = [];
      for (const [sid, st] of stats.entries()) {
        const trips = stopCounts.get(sid) || 0;
        if (requireStopTrips && trips === 0) continue;
        const base = {
          service_id: sid,
          start_date: minDate || st.start,
          end_date: maxDate || st.end,
        };
        if (st.wkDays > st.weDays) {
          wk.push({ ...base, score: st.wkDays * TimeConst.CALENDAR_DAY_WEIGHT + trips });
        } else if (st.weDays > 0) {
          we.push({ ...base, score: st.weDays * TimeConst.CALENDAR_DAY_WEIGHT + trips });
        }
      }
      wk.sort((a, b) => b.score - a.score);
      we.sort((a, b) => b.score - a.score);
      return { wk: wk[0] || null, we: we[0] || null };
    };

    const strict = rankBuckets(true);
    const global = rankBuckets(false);
    return { wkSvc: strict.wk || global.wk, weSvc: strict.we || global.we };
  }

  /**
   * @param {Array<Record<string, string>>} calRows
   * @param {Array<Record<string, string>>} calDateRows
   * @param {string} todayYmd
   * @param {Map<string, number>} stopCounts
   */
  static #resolveServiceIds(calRows, calDateRows, todayYmd, stopCounts) {
    const weekdayCands = calRows.filter(
      (c) =>
        c.monday === GtfsFlag.ACTIVE &&
        c.tuesday === GtfsFlag.ACTIVE &&
        c.wednesday === GtfsFlag.ACTIVE &&
        c.thursday === GtfsFlag.ACTIVE &&
        c.friday === GtfsFlag.ACTIVE &&
        c.saturday === GtfsFlag.INACTIVE &&
        c.sunday === GtfsFlag.INACTIVE
    );
    const weekendCands = calRows.filter(
      (c) =>
        (c.saturday === GtfsFlag.ACTIVE || c.sunday === GtfsFlag.ACTIVE) &&
        c.monday === GtfsFlag.INACTIVE &&
        c.tuesday === GtfsFlag.INACTIVE &&
        c.wednesday === GtfsFlag.INACTIVE &&
        c.thursday === GtfsFlag.INACTIVE &&
        c.friday === GtfsFlag.INACTIVE
    );

    let wkSvc = GtfsScheduleParser.#pickBestCalendarService(weekdayCands, todayYmd, stopCounts);
    let weSvc = GtfsScheduleParser.#pickBestCalendarService(weekendCands, todayYmd, stopCounts);
    if (!wkSvc || !weSvc) {
      const inferred = GtfsScheduleParser.#inferCalendarDateServices(
        calDateRows,
        todayYmd,
        stopCounts
      );
      if (!wkSvc) wkSvc = inferred.wkSvc;
      if (!weSvc) weSvc = inferred.weSvc;
    }
    if (!wkSvc && !weSvc) throw new Error("GTFS calendar missing regular weekday/weekend service");
    return { wkSvc, weSvc };
  }

  /**
   * @param {Array<Record<string, string>>} calDateRows
   * @param {string | undefined} weServiceId
   */
  static #collectHolidays(calDateRows, weServiceId) {
    if (!weServiceId) return [];
    /** @type {Set<string>} */
    const holidaySet = new Set();
    for (const cd of calDateRows) {
      if (
        cd.service_id === weServiceId &&
        cd.exception_type === GtfsFlag.EXCEPTION_ADDED &&
        YMD_RE.test(cd.date) &&
        !GtfsScheduleParser.#isWeekendDate(cd.date)
      ) {
        holidaySet.add(cd.date);
      }
    }
    return [...holidaySet].sort();
  }

  /**
   * @param {DirectionValue} dir
   * @param {ServiceCodeValue} code
   * @param {string} headsign
   * @param {string} lastStopId
   * @param {number} stopSeqDelta
   * @returns {DestinationValue}
   */
  static #resolveDestination(dir, code, headsign, lastStopId, stopSeqDelta) {
    if (dir === Direction.NB) return Destination.SF;
    const hs = headsign.toLowerCase();
    if (lastStopId === SpecialStopId.TAMIEN_SB || hs.includes("tamien")) return Destination.TAMIEN;
    if (lastStopId === SpecialStopId.GILROY_SB || hs.includes("gilroy")) return Destination.GILROY;
    if (
      code === ServiceCode.EXPRESS &&
      lastStopId === SpecialStopId.SJ_DIRIDON_SB &&
      stopSeqDelta === 1
    ) {
      return Destination.NONSTOP;
    }
    return Destination.SJ;
  }

  /** @param {Record<string, string>} files */
  static #indexRoutesAndTrips(files) {
    /** @type {Map<string, string>} */
    const routes = new Map();
    for (const r of ZipArchive.parseCsv(files[GtfsFile.ROUTES] || "")) {
      routes.set(r.route_id, r.route_short_name || r.route_long_name || "");
    }
    /** @type {Map<string, TripRecord>} */
    const tripById = new Map();
    for (const t of ZipArchive.parseCsv(files[GtfsFile.TRIPS])) {
      if (!t.trip_id || !t.service_id) continue;
      const rawTrain = (t.trip_short_name || t.trip_id).replace(/^[^0-9A-Za-z]+/, "") || t.trip_id;
      tripById.set(t.trip_id, {
        serviceId: t.service_id,
        routeName: routes.get(t.route_id) || "",
        train: rawTrain.slice(0, 12),
        headsign: t.trip_headsign || "",
      });
    }
    return tripById;
  }

  /**
   * @param {unknown} row
   * @param {DirectionValue} dir
   * @param {number} prevDep
   * @param {number | null} expectedWpLen
   * @returns {number | null}
   */
  #validateRow(row, dir, prevDep, expectedWpLen) {
    if (!Array.isArray(row) || (row.length !== 5 && row.length !== 6)) return null;
    const [dep, train, code, dur, dest, offsets] = row;
    if (!Number.isInteger(dep) || dep < 0 || dep > TimeConst.MAX_GTFS_DEP_MIN || dep < prevDep) {
      return null;
    }
    if (typeof train !== "string" || !TRAIN_ID_RE.test(train)) return null;
    if (!VALID_SVC_CODES.has(code)) return null;
    if (!Number.isInteger(dur) || !Object.hasOwn(DestCode, dest)) return null;

    if (this.#station.id === DEFAULT_STATION_ID) {
      if (
        dir === Direction.NB &&
        (dur < ValidationBounds.SUNNYVALE_NB_DUR.MIN || dur > ValidationBounds.SUNNYVALE_NB_DUR.MAX)
      ) {
        return null;
      }
      if (dir === Direction.SB) {
        const maxSbDur =
          dest === Destination.GILROY
            ? ValidationBounds.SUNNYVALE_SB_DUR.MAX_GILROY
            : ValidationBounds.SUNNYVALE_SB_DUR.MAX;
        if (dur < ValidationBounds.SUNNYVALE_SB_DUR.MIN || dur > maxSbDur) return null;
      }
    } else if (dur < ValidationBounds.GENERIC_DUR.MIN || dur > ValidationBounds.GENERIC_DUR.MAX) {
      return null;
    }
    if (row.length === 6) {
      if (!Array.isArray(offsets)) return null;
      if (expectedWpLen != null && offsets.length !== expectedWpLen) return null;
      for (const off of offsets) {
        if (off !== null && (!Number.isInteger(off) || off <= 0 || off >= dur)) return null;
      }
    }
    return dep;
  }

  /**
   * @param {unknown} sched
   * @returns {sched is ScheduleData}
   */
  validate(sched) {
    if (!sched || typeof sched !== "object") return false;
    const s = /** @type {Record<string, any>} */ (sched);
    if (!YMD_RE.test(String(s.feed_start || "")) || !YMD_RE.test(String(s.feed_end || ""))) {
      return false;
    }
    if (!Array.isArray(s.holidays) || !s.holidays.every((h) => YMD_RE.test(String(h)))) {
      return false;
    }

    const wpNbLen = Array.isArray(s.waypoints?.nb) ? s.waypoints.nb.length : null;
    const wpSbLen = Array.isArray(s.waypoints?.sb) ? s.waypoints.sb.length : null;

    const isSunnyvale = this.#station.id === DEFAULT_STATION_ID;
    const checks = [
      {
        rows: s.weekday?.nb,
        dir: Direction.NB,
        min: isSunnyvale ? ValidationBounds.SUNNYVALE_MIN_WK : 0,
        max: ValidationBounds.MAX_WK_TRIPS,
        wpLen: wpNbLen,
      },
      {
        rows: s.weekday?.sb,
        dir: Direction.SB,
        min: isSunnyvale ? ValidationBounds.SUNNYVALE_MIN_WK : 0,
        max: ValidationBounds.MAX_WK_TRIPS,
        wpLen: wpSbLen,
      },
      {
        rows: s.weekend?.nb,
        dir: Direction.NB,
        min: isSunnyvale ? ValidationBounds.SUNNYVALE_MIN_WE : 0,
        max: ValidationBounds.MAX_WE_TRIPS,
        wpLen: wpNbLen,
      },
      {
        rows: s.weekend?.sb,
        dir: Direction.SB,
        min: isSunnyvale ? ValidationBounds.SUNNYVALE_MIN_WE : 0,
        max: ValidationBounds.MAX_WE_TRIPS,
        wpLen: wpSbLen,
      },
    ];

    let totalTrips = 0;
    for (const { rows, dir, min, max, wpLen } of checks) {
      if (!Array.isArray(rows) || rows.length < min || rows.length > max) return false;
      totalTrips += rows.length;
      let prevDep = -1;
      for (const row of rows) {
        const nextDep = this.#validateRow(row, dir, prevDep, wpLen);
        if (nextDep === null) return false;
        prevDep = nextDep;
      }
    }
    return totalTrips >= ValidationBounds.MIN_TOTAL_TRIPS;
  }

  /**
   * @param {Uint8Array | ArrayBuffer} zipBytes
   * @param {string} todayYmd
   * @returns {Promise<ScheduleData>}
   */
  async parse(zipBytes, todayYmd) {
    const files = await new ZipArchive(zipBytes).extractFiles(Object.values(GtfsFile));
    if (!files[GtfsFile.TRIPS] || !files[GtfsFile.STOP_TIMES]) {
      throw new Error("GTFS zip missing required trips.txt or stop_times.txt");
    }
    if (!files[GtfsFile.CALENDAR] && !files[GtfsFile.CALENDAR_DATES]) {
      throw new Error("GTFS zip missing both calendar.txt and calendar_dates.txt");
    }

    const tripById = GtfsScheduleParser.#indexRoutesAndTrips(files);
    const nbWpStops = this.#waypoints.nb;
    const sbWpStops = this.#waypoints.sbTracked;
    /** @type {Set<string>} */
    const watchedStopIds = new Set([...nbWpStops.map((s) => s.nb), ...sbWpStops.map((s) => s.sb)]);

    let scanned = GtfsScheduleParser.#scanStopTimes(
      files[GtfsFile.STOP_TIMES],
      tripById,
      this.#station.nb,
      this.#station.sb,
      watchedStopIds
    );
    if (scanned.targetStopByTrip.size === 0 && files[GtfsFile.STOPS]) {
      const resolvedIds = this.#resolveStopIdsByName(files[GtfsFile.STOPS]);
      if (
        resolvedIds &&
        (resolvedIds.nb !== this.#station.nb || resolvedIds.sb !== this.#station.sb)
      ) {
        scanned = GtfsScheduleParser.#scanStopTimes(
          files[GtfsFile.STOP_TIMES],
          tripById,
          resolvedIds.nb,
          resolvedIds.sb,
          watchedStopIds
        );
      }
    }

    /** @type {Map<string, number>} */
    const stopCounts = new Map();
    for (const tripId of scanned.targetStopByTrip.keys()) {
      const trip = tripById.get(tripId);
      if (!trip) continue;
      stopCounts.set(trip.serviceId, (stopCounts.get(trip.serviceId) || 0) + 1);
    }

    const calRows = ZipArchive.parseCsv(files[GtfsFile.CALENDAR] || "");
    const calDateRows = ZipArchive.parseCsv(files[GtfsFile.CALENDAR_DATES] || "");
    const { wkSvc, weSvc } = GtfsScheduleParser.#resolveServiceIds(
      calRows,
      calDateRows,
      todayYmd,
      stopCounts
    );
    const feedInfo = ZipArchive.parseCsv(files[GtfsFile.FEED_INFO] || "")[0];

    const primarySvc = wkSvc || weSvc;
    let feedStart = primarySvc?.start_date || "";
    let feedEnd = primarySvc?.end_date || "";
    if (!YMD_RE.test(feedStart) && feedInfo?.feed_start_date) feedStart = feedInfo.feed_start_date;
    if (!YMD_RE.test(feedEnd) && feedInfo?.feed_end_date) feedEnd = feedInfo.feed_end_date;

    /** @type {ScheduleData} */
    const schedule = {
      feed_start: feedStart,
      feed_end: feedEnd,
      holidays: GtfsScheduleParser.#collectHolidays(calDateRows, weSvc?.service_id),
      waypoints: {
        nb: nbWpStops.map((s) => s.id),
        sb: sbWpStops.map((s) => s.id),
      },
      weekday: { nb: [], sb: [] },
      weekend: { nb: [], sb: [] },
    };

    for (const [tripId, stStop] of scanned.targetStopByTrip.entries()) {
      const trip = tripById.get(tripId);
      const last = scanned.lastStopByTrip.get(tripId);
      if (
        !trip ||
        stStop.depMin == null ||
        !last ||
        last.arrMin == null ||
        last.seq <= stStop.seq
      ) {
        continue;
      }
      /** @type {ScheduleKindValue | null} */
      const kind =
        wkSvc && trip.serviceId === wkSvc.service_id
          ? ScheduleKind.WEEKDAY
          : weSvc && trip.serviceId === weSvc.service_id
            ? ScheduleKind.WEEKEND
            : null;
      const depMin = stStop.depMin;
      const dur = last.arrMin - depMin;
      if (!kind || dur <= 0) continue;

      const code = GtfsScheduleParser.#routeToServiceCode(trip.routeName, trip.train);
      const dest = GtfsScheduleParser.#resolveDestination(
        stStop.dir,
        code,
        trip.headsign,
        last.stopId,
        last.seq - stStop.seq
      );
      const wpList = stStop.dir === Direction.NB ? nbWpStops : sbWpStops;
      const wpArrMap = scanned.waypointArrByTrip.get(tripId);
      /** @type {ScheduleTuple} */
      const row =
        wpList.length > 0
          ? [
              depMin,
              trip.train,
              code,
              dur,
              dest,
              wpList.map((s) => {
                const sid = stStop.dir === Direction.NB ? s.nb : s.sb;
                const arrMin = wpArrMap?.get(sid);
                if (arrMin == null) return null;
                const off = arrMin - depMin;
                return off > 0 && off < dur ? off : null;
              }),
            ]
          : [depMin, trip.train, code, dur, dest];
      schedule[kind][stStop.dir].push(row);
    }

    for (const kind of ScheduleKindList) {
      for (const dir of DirectionList) {
        schedule[kind][dir].sort((a, b) => a[0] - b[0] || a[1].localeCompare(b[1]));
      }
    }

    if (!this.validate(schedule)) {
      throw new Error("Parsed GTFS schedule failed sanity validation");
    }
    return schedule;
  }
}
