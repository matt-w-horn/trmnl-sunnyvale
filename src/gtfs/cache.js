// @ts-check

import {
  CodeToDest,
  DestCode,
  Destination,
  Direction,
  GtfsFeedConfig,
  ServiceCode,
  StateVersion,
} from "../config/constants.js";
import { DEFAULT_STATION_ID, resolveStation } from "../config/stations.js";
import { GtfsScheduleParser } from "./parser.js";

/**
 * @typedef {import("../config/constants.js").DirectionValue} DirectionValue
 * @typedef {import("../config/constants.js").ServiceCodeValue} ServiceCodeValue
 * @typedef {import("../config/constants.js").DestinationValue} DestinationValue
 * @typedef {import("../config/constants.js").GtfsSourceValue} GtfsSourceValue
 * @typedef {import("./parser.js").ScheduleTuple} ScheduleTuple
 * @typedef {import("./parser.js").ScheduleData} ScheduleData
 * @typedef {{ v: 2, st: string, ok_at: number, try_at: number, etag: string, lm: string, src?: GtfsSourceValue, fe: string, z: string }} PackedScheduleStateV2
 * @typedef {{ v: 1, st?: string, ok_at?: number, try_at?: number, etag?: string, lm?: string, fs?: string, fe?: string, h?: string[], wn?: string, ws?: string, en?: string, es?: string }} PackedScheduleStateV1
 * @typedef {PackedScheduleStateV2 | PackedScheduleStateV1 | { v: number, st?: string, try_at?: number, ok_at?: number, etag?: string, lm?: string, src?: GtfsSourceValue, fe?: string, z?: string }} AnyTrmnlState
 */

/**
 * Compact v2 (delta + modal-default + deflate-raw + base64) state codec with v1 read compatibility.
 */
export class ScheduleCache {
  /** @type {string} */
  #stationId;
  /** @type {GtfsScheduleParser} */
  #validator;

  /** @param {string} [stationId] */
  constructor(stationId = DEFAULT_STATION_ID) {
    this.#stationId = resolveStation(stationId).id;
    this.#validator = new GtfsScheduleParser(this.#stationId);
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
    let prevM = 0;
    const parts = rows.map(([m, t, c, d, dst]) => {
      const dm = (m - prevM).toString(36);
      prevM = m;
      const flags = `${c === ServiceCode.LOCAL ? "" : c}${dst === defDest ? "" : DestCode[dst] || ""}`;
      const durPart = d === modeDur ? "" : `:${d.toString(36)}`;
      const tail = flags || durPart ? `:${flags}${durPart}` : "";
      return `${dm}.${t}${tail}`;
    });
    return `${modeDur.toString(36)};${parts.join(",")}`;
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
    const modeDur = Number.parseInt(str.slice(0, semi), 36);
    if (!Number.isInteger(modeDur)) return null;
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
      rows.push([prevM, segs[0], code, dur, dest]);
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
    const ds = new DecompressionStream("deflate-raw");
    return new Response(
      new Blob([ScheduleCache.#base64ToBytes(b64)]).stream().pipeThrough(ds)
    ).text();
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
    const inner = JSON.stringify({
      fs: schedule.feed_start,
      fe: schedule.feed_end,
      h: schedule.holidays,
      wn: ScheduleCache.#encodeSmartRows(schedule.weekday.nb, Direction.NB),
      ws: ScheduleCache.#encodeSmartRows(schedule.weekday.sb, Direction.SB),
      en: ScheduleCache.#encodeSmartRows(schedule.weekend.nb, Direction.NB),
      es: ScheduleCache.#encodeSmartRows(schedule.weekend.sb, Direction.SB),
    });
    const z = await ScheduleCache.#deflateToBase64(inner);
    /** @type {PackedScheduleStateV2} */
    const state = {
      v: StateVersion.V2,
      st: this.#stationId,
      ok_at: Math.floor(meta.ok_at || 0),
      try_at: Math.floor(meta.try_at || 0),
      etag: meta.etag || "",
      lm: meta.lm || "",
      fe: schedule.feed_end,
      z,
    };
    if (meta.src) state.src = meta.src;
    if (new TextEncoder().encode(JSON.stringify(state)).length > GtfsFeedConfig.STATE_MAX_BYTES) {
      return null;
    }
    return state;
  }

  /**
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

    const tryAt = Number(state?.try_at || 0);
    const backoffSec =
      !hasCached && this.#stationId !== DEFAULT_STATION_ID
        ? GtfsFeedConfig.INITIAL_RETRY_BACKOFF_SEC
        : GtfsFeedConfig.RETRY_BACKOFF_SEC;
    if (tryAt > 0 && nowSec - tryAt < backoffSec) return false;
    if (!hasCached) return true;
    if (state && state.v !== StateVersion.V2) return true;

    const okAt = Number(state?.ok_at || 0);
    if (nowSec - okAt >= GtfsFeedConfig.REFRESH_SEC) return true;
    if (state?.fe && todayYmd >= String(state.fe)) return true;
    return false;
  }
}
