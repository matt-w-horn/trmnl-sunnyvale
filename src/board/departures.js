// @ts-check

import {
  BoardLimits,
  Destination,
  DestinationName,
  Direction,
  DirectionList,
  ScheduleKind,
  ScheduleKindList,
  ServiceCode,
  ServiceSpec,
  SparklineSpec,
  SpecialStopId,
  StationKey,
  TimeConst,
  TrackStopKind,
} from "../config/constants.js";
import { SCHEDULE } from "../config/schedule.js";
import {
  STATION_INDEX,
  resolveStation,
  resolveWaypoints,
  stationTrackName,
} from "../config/stations.js";
import { ClockFormatter, PACIFIC_CLOCK } from "./clock.js";

/**
 * @typedef {import("../config/constants.js").DirectionValue} DirectionValue
 * @typedef {import("../config/constants.js").ServiceCodeValue} ServiceCodeValue
 * @typedef {import("../config/constants.js").ServiceTypeValue} ServiceTypeValue
 * @typedef {import("../config/constants.js").DestinationValue} DestinationValue
 * @typedef {import("../config/constants.js").TrackStopKindValue} TrackStopKindValue
 * @typedef {import("../config/stations.js").ResolvedStation} ResolvedStation
 * @typedef {import("../config/stations.js").ResolvedWaypoints} ResolvedWaypoints
 * @typedef {import("../gtfs/parser.js").ScheduleData} ScheduleData
 * @typedef {import("../gtfs/parser.js").WaypointOffsets} WaypointOffsets
 * @typedef {{ kind: TrackStopKindValue, name: string, time: string }} TrackStopRow
 * @typedef {{ dep: number, code: ServiceCodeValue, dur: number, dest: DestinationValue, offsets?: WaypointOffsets }} TrainMetaEntry
 * @typedef {{ train: string, type: ServiceTypeValue, label: string, badge: string, svc_title: string, dep: string, mer: string, dep_short: string, dur: string, arr: string, arr_short: string, arr_full: string, arr_dest: DestinationValue, arr_epoch_ms: number | null, dest: DestinationValue, delay: number, canceled: boolean, live: boolean, mins_away: number, epoch_ms: number, hero_sub: string, follow_lbl: string, arr_line: string, follow_arr: string, miss_line: string, track_stops: TrackStopRow[] }} DepartureRow
 */

export const SUNNYVALE_STOPS = Object.freeze({
  nb: SpecialStopId.SUNNYVALE_NB,
  sb: SpecialStopId.SUNNYVALE_SB,
});

/**
 * Departure board assembly, live/schedule merging, and route track projection.
 */
export class BoardBuilder {
  /** @type {ScheduleData} */
  #schedule;
  /** @type {ResolvedStation} */
  #station;
  /** @type {ResolvedWaypoints} */
  #waypoints;
  /** @type {boolean} */
  #isDefaultStation;
  /** @type {boolean} */
  #use24h;
  /** @type {ClockFormatter} */
  #clock;
  /** @type {Map<string, TrainMetaEntry>} */
  #trainMeta;

  /**
   * @param {{ schedule?: ScheduleData, stationId?: string, waypoints?: ResolvedWaypoints | null, use24h?: boolean, clock?: ClockFormatter, trainMeta?: Map<string, TrainMetaEntry> }} [opts]
   */
  constructor({
    schedule = SCHEDULE,
    stationId = StationKey.SUNNYVALE,
    waypoints = null,
    use24h = false,
    clock = PACIFIC_CLOCK,
    trainMeta,
  } = {}) {
    this.#schedule = schedule;
    this.#station = resolveStation(stationId);
    this.#waypoints = waypoints || resolveWaypoints(this.#station.id);
    this.#isDefaultStation = this.#station.id === StationKey.SUNNYVALE;
    this.#use24h = use24h;
    this.#clock = clock;
    this.#trainMeta = trainMeta || BoardBuilder.buildTrainMeta(schedule);
  }

  get schedule() {
    return this.#schedule;
  }

  get station() {
    return this.#station;
  }

  get use24h() {
    return this.#use24h;
  }

  get clock() {
    return this.#clock;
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
        for (const row of schedule[kind][dir]) {
          const [dep, train, code, dur, dest, offsets] = row;
          map.set(
            `${dir}:${train}`,
            offsets ? { dep, code, dur, dest, offsets } : { dep, code, dur, dest }
          );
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
   * @param {DirectionValue} direction
   * @param {DestinationValue} dest
   * @returns {string}
   */
  static #terminusStationId(direction, dest) {
    if (direction === Direction.NB) return StationKey.SAN_FRANCISCO;
    if (dest === Destination.TAMIEN) return StationKey.TAMIEN;
    if (dest === Destination.GILROY) return StationKey.GILROY;
    return StationKey.SJ_DIRIDON;
  }

  /**
   * Builds the vertical route track rows (up to 3 intermediate stops + terminus) for a train.
   * Shift-aware: depMin already reflects any live ExpectedDepartureTime delay.
   * @param {{ direction: DirectionValue, depMin: number, dur: number | null, dest: DestinationValue, arrFull: string, offsets: WaypointOffsets | undefined, canceled: boolean }} params
   * @returns {TrackStopRow[]}
   */
  #buildTrackStops({ direction, depMin, dur, dest, arrFull, offsets, canceled }) {
    if (canceled) return [];
    const arrDest = BoardBuilder.#arrivalDestTag(direction, dest);
    const terminusId = BoardBuilder.#terminusStationId(direction, dest);
    const terminusName = DestinationName[arrDest];
    const originIdx = STATION_INDEX[this.#station.id];
    const termIdx = STATION_INDEX[terminusId];

    const schedWpIds =
      direction === Direction.NB
        ? this.#schedule.waypoints?.nb || []
        : this.#schedule.waypoints?.sb || [];

    /** @type {ResolvedStation[]} */
    const chosen =
      direction === Direction.NB ? this.#waypoints.nb.slice() : this.#waypoints.sb.slice();

    // Auto-include San Jose Diridon on Tamien/Gilroy trains when origin is north of SJ and slots allow.
    if (
      direction === Direction.SB &&
      (dest === Destination.TAMIEN || dest === Destination.GILROY) &&
      originIdx < STATION_INDEX[StationKey.SJ_DIRIDON] &&
      !chosen.some((s) => s.id === StationKey.SJ_DIRIDON) &&
      chosen.length < SparklineSpec.MAX_WAYPOINTS
    ) {
      chosen.push(resolveStation(StationKey.SJ_DIRIDON));
      chosen.sort((a, b) => STATION_INDEX[a.id] - STATION_INDEX[b.id]);
    }

    /** @type {TrackStopRow[]} */
    const stops = [];
    if (Array.isArray(offsets) && schedWpIds.length > 0) {
      for (const st of chosen) {
        const idx = STATION_INDEX[st.id];
        const strictlyBetween =
          direction === Direction.NB
            ? idx < originIdx && idx > termIdx
            : idx > originIdx && idx < termIdx;
        if (!strictlyBetween) continue;
        const pos = schedWpIds.indexOf(st.id);
        if (pos < 0 || pos >= offsets.length) continue;
        const off = offsets[pos];
        if (off != null && Number.isFinite(off)) {
          stops.push({
            kind: TrackStopKind.STOP,
            name: stationTrackName(st.id),
            time: this.#clock.timeParts(depMin + off, this.#use24h).full,
          });
        } else {
          stops.push({
            kind: TrackStopKind.SKIP,
            name: stationTrackName(st.id),
            time: "skips",
          });
        }
      }
    }

    if (dur != null && arrFull) {
      stops.push({
        kind: TrackStopKind.END,
        name: terminusName,
        time: arrFull,
      });
    }
    return stops;
  }

  /**
   * @param {{ direction: DirectionValue, svc: { type: ServiceTypeValue, label: string, badge: string }, train: string, dur: number | null, dest: DestinationValue, arrShort: string, arrFull: string, delay: number, canceled: boolean }} params
   */
  #buildDetailStrings({ direction, svc, train, dur, dest, arrShort, arrFull, delay, canceled }) {
    const svcTitle = train ? `${svc.label} ${train}` : svc.label;
    const arrDest = BoardBuilder.#arrivalDestTag(direction, dest);

    if (canceled) {
      return {
        hero_sub: `${svcTitle} · Canceled`,
        follow_lbl: svcTitle,
        arr_line: "",
        follow_arr: "Canceled",
        miss_line: "",
      };
    }

    const isDelayed = delay >= BoardLimits.DELAY_REPORT_MIN;
    const durStr = dur != null && dur > 0 ? `${dur} min` : "";
    let heroSub = "";

    if (isDelayed) {
      heroSub = `${svcTitle} · late +${delay} min`;
    } else if (dest === Destination.NONSTOP) {
      heroSub = [svcTitle, durStr, Destination.NONSTOP].filter(Boolean).join(" · ");
    } else {
      heroSub = durStr ? `${svcTitle} · ${durStr}` : svcTitle;
    }

    const showSpecialDest = arrDest === Destination.TAMIEN || arrDest === Destination.GILROY;
    const arrLine = arrFull
      ? showSpecialDest
        ? `Arrives ${arrDest} ${arrFull}`
        : `Arrives ${arrFull}`
      : "";

    return {
      hero_sub: heroSub,
      follow_lbl: svcTitle,
      arr_line: arrLine,
      follow_arr: arrShort,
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
        arrFull: arrTp ? arrTp.full : "",
        delay,
        canceled,
      });
      const trackStops = this.#buildTrackStops({
        direction,
        depMin: depParts.minOfDay,
        dur,
        dest,
        arrFull: arrTp ? arrTp.full : "",
        offsets: meta?.offsets,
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
        arr_full: arrTp ? arrTp.full : "",
        arr_dest: arrDest,
        arr_epoch_ms: dur != null ? depMs + dur * TimeConst.MS_PER_MIN : null,
        dest,
        delay,
        canceled,
        live: true,
        mins_away: minsAway,
        epoch_ms: depMs,
        ...details,
        track_stops: trackStops,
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

      for (const row of table) {
        const [depMin, train, code, dur, dest, offsets] = row;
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
          arrFull: arrTp.full,
          delay: 0,
          canceled: false,
        });
        const trackStops = this.#buildTrackStops({
          direction,
          depMin,
          dur,
          dest,
          arrFull: arrTp.full,
          offsets,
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
          arr_full: arrTp.full,
          arr_dest: arrDest,
          arr_epoch_ms: depEpochMs + dur * TimeConst.MS_PER_MIN,
          dest,
          delay: 0,
          canceled: false,
          live: false,
          mins_away: deltaMin,
          epoch_ms: depEpochMs,
          ...details,
          track_stops: trackStops,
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
    const next = rows.slice(1).find((r) => !r.canceled && Boolean(r.arr_full));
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
        else if (deltaMin < 0 && deltaMin > -180) deltaTag = ` (${deltaMin} min)`;
        else if (deltaMin > 0 && deltaMin < 60) deltaTag = ` (+${deltaMin} min)`;
        else if (deltaMin >= 60 && deltaMin < 180) {
          const h = Math.floor(deltaMin / 60);
          const m = deltaMin % 60;
          deltaTag = m ? ` (+${h}h ${m}m)` : ` (+${h} hr)`;
        }
        missLine = `If missed: ${hero.arr_dest} ${next.arr_full}${deltaTag}`;
      } else if (hero.arr_dest !== next.arr_dest) {
        missLine = `Next: ${DestinationName[next.arr_dest]} ${next.arr_full}`;
      } else {
        missLine = `Next: ${DestinationName[next.arr_dest]} ${next.arr_full}`;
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
      (
        {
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
          track_stops,
        },
        idx
      ) => ({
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
        ...(idx === 0 ? { track_stops } : {}),
      })
    );
  }
}
