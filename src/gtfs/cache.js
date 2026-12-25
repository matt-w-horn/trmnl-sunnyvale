// @ts-check

import {
  CodeToDest,
  DestCode,
  Destination,
  Direction,
  GtfsFeedConfig,
  ServiceCode,
  StateVersion,
  ZipSpec,
} from "../config/constants.js";
import { DEFAULT_STATION_ID, resolveStation, resolveWaypoints } from "../config/stations.js";
import { GtfsScheduleParser } from "./parser.js";
import { inflateRawWithLimit } from "./zip.js";

/**
 * @typedef {import("../config/constants.js").DirectionValue} DirectionValue
 * @typedef {import("../config/constants.js").ServiceCodeValue} ServiceCodeValue
 * @typedef {import("../config/constants.js").DestinationValue} DestinationValue
 * @typedef {import("../config/constants.js").GtfsSourceValue} GtfsSourceValue
 * @typedef {import("../config/stations.js").ResolvedWaypoints} ResolvedWaypoints
 * @typedef {import("./parser.js").ScheduleTuple} ScheduleTuple
 * @typedef {import("./parser.js").ScheduleData} ScheduleData
 * @typedef {import("./parser.js").WaypointOffsets} WaypointOffsets
 * @typedef {import("../board/weather.js").WeatherPayload} WeatherPayload
 * @typedef {{ k: string, at: number, r?: Record<string, any>, d?: WeatherPayload }} CachedWeatherEntry
 * @typedef {{ t: string, u: number, r: "auth" | "rate" }} Sf511BackoffEntry
 * @typedef {{ v: 2, st: string, wp?: string, ok_at: number, try_at: number, etag: string, lm: string, src?: GtfsSourceValue, fe: string, z: string, wx?: CachedWeatherEntry, wx_bo?: number, k511_bo?: Sf511BackoffEntry }} PackedScheduleStateV2
 * @typedef {{ v: 1, st?: string, ok_at?: number, try_at?: number, etag?: string, lm?: string, fs?: string, fe?: string, h?: string[], wn?: string, ws?: string, en?: string, es?: string, wx?: CachedWeatherEntry, wx_bo?: number, k511_bo?: Sf511BackoffEntry }} PackedScheduleStateV1
 * @typedef {PackedScheduleStateV2 | PackedScheduleStateV1 | { v?: number, st?: string, wp?: string, try_at?: number, ok_at?: number, etag?: string, lm?: string, src?: GtfsSourceValue, fe?: string, z?: string, wx?: CachedWeatherEntry, wx_bo?: number, k511_bo?: Sf511BackoffEntry }} AnyTrmnlState
 */

/**
 * Compact v2 (delta + modal-default + offset-palette + deflate-raw + base64) state codec
 * with v1 and legacy pre-waypoint v2 read compatibility.
 */
export class ScheduleCache {
  /** @type {string} */
  #stationId;
  /** @type {ResolvedWaypoints} */
  #waypoints;
  /** @type {GtfsScheduleParser} */
  #validator;

  /**
   * @param {string} [stationId]
   * @param {ResolvedWaypoints | null} [waypoints]
   */
  constructor(stationId = DEFAULT_STATION_ID, waypoints = null) {
    this.#stationId = resolveStation(stationId).id;
    this.#waypoints = waypoints || resolveWaypoints(this.#stationId);
    this.#validator = new GtfsScheduleParser(this.#stationId, this.#waypoints);
  }

  /**
   * @param {WaypointOffsets} offsets
   */
  static #encodeOffsetVec(offsets) {
    return offsets.map((v) => (v == null ? "-" : v.toString(36))).join(".");
  }

  /**
   * @param {string} str
   * @returns {WaypointOffsets | null}
   */
  static #decodeOffsetVec(str) {
    if (!str) return null;
    /** @type {WaypointOffsets} */
    const out = [];
    for (const part of str.split(".")) {
      if (part === "-") {
        out.push(null);
      } else {
        const val = Number.parseInt(part, 36);
        if (!Number.isInteger(val) || val <= 0) return null;
        out.push(val);
      }
    }
    return out;
  }

  /**
   * @param {ScheduleTuple[]} rows
   * @param {DirectionValue} dir
   */
  static #encodeSmartRows(rows, dir) {
    if (rows.length === 0) return "";
    /** @type {Map<number, number>} */
    const freq = new Map();
    for (const r of rows) freq.set(r[3], (freq.get(r[3]) || 0) + 1);
    const modeDur = [...freq.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || 0;
    const defDest = dir === Direction.NB ? Destination.SF : Destination.SJ;

    const hasOffsets = rows.every((r) => Array.isArray(r[5]) && r[5].length > 0);
    /** @type {string[]} */
    let palette = [];
    /** @type {Map<string, number>} */
    const palIndex = new Map();
    if (hasOffsets) {
      /** @type {Map<string, number>} */
      const vecFreq = new Map();
      for (const r of rows) {
        const key = ScheduleCache.#encodeOffsetVec(/** @type {WaypointOffsets} */ (r[5]));
        vecFreq.set(key, (vecFreq.get(key) || 0) + 1);
      }
      palette = [...vecFreq.entries()].sort((a, b) => b[1] - a[1]).map(([k]) => k);
      palette.forEach((k, i) => palIndex.set(k, i));
    }

    let prevM = 0;
    const parts = rows.map((row) => {
      const [m, t, c, d, dst, offsets] = row;
      const dm = (m - prevM).toString(36);
      prevM = m;
      const flags = `${c === ServiceCode.LOCAL ? "" : c}${dst === defDest ? "" : DestCode[dst] || ""}`;
      const durStr = d === modeDur ? "" : d.toString(36);
      const pIdx =
        hasOffsets && offsets ? (palIndex.get(ScheduleCache.#encodeOffsetVec(offsets)) ?? 0) : 0;
      if (pIdx > 0) return `${dm}.${t}:${flags}:${durStr}:${pIdx.toString(36)}`;
      if (durStr) return `${dm}.${t}:${flags}:${durStr}`;
      if (flags) return `${dm}.${t}:${flags}`;
      return `${dm}.${t}`;
    });
    const header =
      palette.length > 0 ? `${modeDur.toString(36)}|${palette.join("/")}` : modeDur.toString(36);
    return `${header};${parts.join(",")}`;
  }

  /**
   * @param {string} str
   * @param {DirectionValue} dir
   * @returns {ScheduleTuple[] | null}
   */
  static #decodeSmartRows(str, dir) {
    if (typeof str !== "string") return null;
    if (str === "") return [];
    const semi = str.indexOf(";");
    if (semi < 1) return null;
    const header = str.slice(0, semi);
    const pipe = header.indexOf("|");
    const modeDurStr = pipe >= 0 ? header.slice(0, pipe) : header;
    const palStr = pipe >= 0 ? header.slice(pipe + 1) : "";
    const modeDur = Number.parseInt(modeDurStr, 36);
    if (!Number.isInteger(modeDur)) return null;

    /** @type {WaypointOffsets[] | null} */
    let palette = null;
    if (pipe >= 0) {
      palette = [];
      for (const vecStr of palStr.split("/")) {
        const decoded = ScheduleCache.#decodeOffsetVec(vecStr);
        if (!decoded) return null;
        palette.push(decoded);
      }
      if (palette.length === 0) return null;
    }

    const defDest = dir === Direction.NB ? Destination.SF : Destination.SJ;
    const body = str.slice(semi + 1);
    if (!body) return [];

    /** @type {ScheduleTuple[]} */
    const rows = [];
    let prevM = 0;
    for (const item of body.split(",")) {
      const dot = item.indexOf(".");
      if (dot < 1) return null;
      const dm = Number.parseInt(item.slice(0, dot), 36);
      if (!Number.isInteger(dm) || dm < 0) return null;
      prevM += dm;
      const segs = item.slice(dot + 1).split(":");
      const dur = segs[2] ? Number.parseInt(segs[2], 36) : modeDur;
      /** @type {ServiceCodeValue} */
      let code = ServiceCode.LOCAL;
      /** @type {DestinationValue} */
      let dest = defDest;
      for (const ch of segs[1] || "") {
        if (ch === ServiceCode.EXPRESS || ch === ServiceCode.LIMITED) code = ch;
        else if (Object.hasOwn(CodeToDest, ch)) dest = CodeToDest[ch];
        else return null;
      }
      if (palette) {
        const pIdx = segs[3] ? Number.parseInt(segs[3], 36) : 0;
        if (!Number.isInteger(pIdx) || pIdx < 0 || pIdx >= palette.length) return null;
        rows.push([prevM, segs[0], code, dur, dest, palette[pIdx].slice()]);
      } else {
        rows.push([prevM, segs[0], code, dur, dest]);
      }
    }
    return rows;
  }

  /**
   * @param {string | undefined} str
   * @returns {ScheduleTuple[] | null}
   */
  static #unpackRowsV1(str) {
    if (typeof str !== "string") return null;
    if (str === "") return [];
    /** @type {ScheduleTuple[]} */
    const rows = [];
    for (const part of str.split(",")) {
      const [m, t, c, d, dc] = part.split(":");
      const dest = CodeToDest[dc];
      if (
        !dest ||
        (c !== ServiceCode.EXPRESS && c !== ServiceCode.LIMITED && c !== ServiceCode.LOCAL)
      ) {
        return null;
      }
      rows.push([Number(m), t, c, Number(d), dest]);
    }
    return rows;
  }

  /** @param {Uint8Array} bytes */
  static #bytesToBase64(bytes) {
    let bin = "";
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  }

  /** @param {string} b64 */
  static #base64ToBytes(b64) {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  /** @param {string} text */
  static async #deflateToBase64(text) {
    const cs = new CompressionStream("deflate-raw");
    const ab = await new Response(new Blob([text]).stream().pipeThrough(cs)).arrayBuffer();
    return ScheduleCache.#bytesToBase64(new Uint8Array(ab));
  }

  /** @param {string} b64 */
  static async #inflateFromBase64(b64) {
    return inflateRawWithLimit(ScheduleCache.#base64ToBytes(b64), ZipSpec.MAX_STATE_UNCOMP_BYTES);
  }

  /**
   * Strips optional waypoint offsets from a schedule for graceful degradation if state nears 8KB.
   * @param {ScheduleData} schedule
   * @returns {ScheduleData}
   */
  static #stripWaypoints(schedule) {
    /** @param {ScheduleTuple[]} rows */
    const stripRows = (rows) =>
      rows.map(([m, t, c, d, dst]) => /** @type {ScheduleTuple} */ ([m, t, c, d, dst]));
    return {
      feed_start: schedule.feed_start,
      feed_end: schedule.feed_end,
      holidays: schedule.holidays,
      weekday: { nb: stripRows(schedule.weekday.nb), sb: stripRows(schedule.weekday.sb) },
      weekend: { nb: stripRows(schedule.weekend.nb), sb: stripRows(schedule.weekend.sb) },
    };
  }

  /**
   * Ensures a trmnl_state object stays within TRMNL's 8KB cap by trimming auxiliary caches first.
   * @param {AnyTrmnlState | null} state
   * @returns {AnyTrmnlState | null}
   */
  static fitState(state) {
    if (!state) return null;
    const fits = (/** @type {unknown} */ obj) =>
      new TextEncoder().encode(JSON.stringify(obj)).length <= GtfsFeedConfig.STATE_MAX_BYTES;
    if (fits(state)) return state;
    if ("wx" in state && state.wx) {
      const { wx: _wx, ...rest } = state;
      if (fits(rest)) return rest;
    }
    return null;
  }

  /** @param {AnyTrmnlState | null | undefined} state */
  static hasCachedPayload(state) {
    if (!state || typeof state !== "object") return false;
    if (state.v === StateVersion.V2) return typeof state.z === "string" && state.z.length > 0;
    if (state.v === StateVersion.V1) {
      const v1 = /** @type {PackedScheduleStateV1} */ (state);
      return Boolean(v1.wn || v1.ws || v1.en || v1.es);
    }
    return false;
  }

  /**
   * @param {ScheduleData} schedule
   * @param {{ ok_at?: number, try_at?: number, etag?: string, lm?: string, src?: GtfsSourceValue }} [meta]
   * @returns {Promise<PackedScheduleStateV2 | null>}
   */
  async pack(schedule, meta = {}) {
    if (!this.#validator.validate(schedule)) return null;
    /** @param {ScheduleData} sched */
    const encodeState = async (sched) => {
      /** @type {Record<string, unknown>} */
      const innerObj = {
        fs: sched.feed_start,
        fe: sched.feed_end,
        h: sched.holidays,
        wn: ScheduleCache.#encodeSmartRows(sched.weekday.nb, Direction.NB),
        ws: ScheduleCache.#encodeSmartRows(sched.weekday.sb, Direction.SB),
        en: ScheduleCache.#encodeSmartRows(sched.weekend.nb, Direction.NB),
        es: ScheduleCache.#encodeSmartRows(sched.weekend.sb, Direction.SB),
      };
      if (sched.waypoints) innerObj.w = sched.waypoints;
      const z = await ScheduleCache.#deflateToBase64(JSON.stringify(innerObj));
      /** @type {PackedScheduleStateV2} */
      const state = {
        v: StateVersion.V2,
        st: this.#stationId,
        wp: this.#waypoints.signature,
        ok_at: Math.floor(meta.ok_at || 0),
        try_at: Math.floor(meta.try_at || 0),
        etag: meta.etag || "",
        lm: meta.lm || "",
        fe: sched.feed_end,
        z,
      };
      if (meta.src) state.src = meta.src;
      return state;
    };

    const full = await encodeState(schedule);
    if (new TextEncoder().encode(JSON.stringify(full)).length <= GtfsFeedConfig.STATE_MAX_BYTES) {
      return full;
    }
    if (schedule.waypoints) {
      const compact = await encodeState(ScheduleCache.#stripWaypoints(schedule));
      if (
        new TextEncoder().encode(JSON.stringify(compact)).length <= GtfsFeedConfig.STATE_MAX_BYTES
      ) {
        return compact;
      }
    }
    return null;
  }

  /**
   * Unpacks a cached schedule for the current station.
   * When waypoint configuration changes (`state.wp !== signature`), the valid timetable is still
   * returned so departures are never wiped to `--:--` if the subsequent GTFS re-sync fails,
   * while `shouldSync()` still triggers an immediate refresh to pick up the new waypoint offsets.
   * @param {AnyTrmnlState | null | undefined} state
   * @returns {Promise<ScheduleData | null>}
   */
  async unpack(state) {
    if (!state || typeof state !== "object") return null;
    const stId = state.st ? String(state.st) : DEFAULT_STATION_ID;
    if (stId !== this.#stationId) return null;

    if (state.v === StateVersion.V2 && typeof state.z === "string" && state.z.length > 0) {
      try {
        const inner = JSON.parse(await ScheduleCache.#inflateFromBase64(state.z));
        const wn = ScheduleCache.#decodeSmartRows(inner?.wn, Direction.NB);
        const ws = ScheduleCache.#decodeSmartRows(inner?.ws, Direction.SB);
        const en = ScheduleCache.#decodeSmartRows(inner?.en, Direction.NB);
        const es = ScheduleCache.#decodeSmartRows(inner?.es, Direction.SB);
        if (!wn || !ws || !en || !es) return null;
        /** @type {ScheduleData} */
        const schedule = {
          feed_start: String(inner?.fs || ""),
          feed_end: String(inner?.fe || ""),
          holidays: Array.isArray(inner?.h) ? inner.h.map(String) : [],
          weekday: { nb: wn, sb: ws },
          weekend: { nb: en, sb: es },
        };
        if (inner?.w && Array.isArray(inner.w.nb) && Array.isArray(inner.w.sb)) {
          schedule.waypoints = { nb: inner.w.nb.map(String), sb: inner.w.sb.map(String) };
        }
        return this.#validator.validate(schedule) ? schedule : null;
      } catch {
        return null;
      }
    }

    if (state.v === StateVersion.V1) {
      const v1 = /** @type {PackedScheduleStateV1} */ (state);
      const wn = ScheduleCache.#unpackRowsV1(v1.wn);
      const ws = ScheduleCache.#unpackRowsV1(v1.ws);
      const en = ScheduleCache.#unpackRowsV1(v1.en);
      const es = ScheduleCache.#unpackRowsV1(v1.es);
      if (!wn || !ws || !en || !es) return null;
      /** @type {ScheduleData} */
      const schedule = {
        feed_start: String(v1.fs || ""),
        feed_end: String(v1.fe || ""),
        holidays: Array.isArray(v1.h) ? v1.h.map(String) : [],
        weekday: { nb: wn, sb: ws },
        weekend: { nb: en, sb: es },
      };
      return this.#validator.validate(schedule) ? schedule : null;
    }

    return null;
  }

  /**
   * @param {AnyTrmnlState | null | undefined} state
   * @param {number} nowSec
   * @param {string} todayYmd
   * @param {boolean} [hasCached]
   */
  shouldSync(state, nowSec, todayYmd, hasCached = ScheduleCache.hasCachedPayload(state)) {
    const cachedStation = state?.st ? String(state.st) : DEFAULT_STATION_ID;
    if (state && cachedStation !== this.#stationId) return true;
    if (
      state &&
      state.v === StateVersion.V2 &&
      state.wp &&
      state.wp !== this.#waypoints.signature
    ) {
      return true;
    }

    const tryAt = Number(state?.try_at || 0);
    const backoffSec =
      !hasCached && this.#stationId !== DEFAULT_STATION_ID
        ? GtfsFeedConfig.INITIAL_RETRY_BACKOFF_SEC
        : GtfsFeedConfig.RETRY_BACKOFF_SEC;
    if (tryAt > 0 && nowSec - tryAt < backoffSec) return false;
    if (!hasCached) return true;
    if (state && state.v !== StateVersion.V2) return true;
    if (state && state.v === StateVersion.V2 && state.wp !== this.#waypoints.signature) return true;

    const okAt = Number(state?.ok_at || 0);
    if (nowSec - okAt >= GtfsFeedConfig.REFRESH_SEC) return true;
    if (state?.fe && todayYmd >= String(state.fe)) return true;
    return false;
  }
}
