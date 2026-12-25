// @ts-check

import {
  ApiEndpoint,
  BoardLimits,
  GtfsCacheState,
  GtfsFeedConfig,
  GtfsSource,
  HttpStatus,
  StateVersion,
} from "../config/constants.js";
import { GtfsScheduleParser } from "./parser.js";

/**
 * @typedef {import("../config/constants.js").GtfsSourceValue} GtfsSourceValue
 * @typedef {import("../config/constants.js").GtfsCacheStateValue} GtfsCacheStateValue
 * @typedef {import("../config/stations.js").ResolvedWaypoints} ResolvedWaypoints
 * @typedef {import("./parser.js").ScheduleData} ScheduleData
 * @typedef {import("./cache.js").AnyTrmnlState} AnyTrmnlState
 * @typedef {import("./cache.js").ScheduleCache} ScheduleCache
 * @typedef {{ status: 304 } | { status: 200, bytes: Uint8Array, etag: string, lm: string, src: GtfsSourceValue }} GtfsFetchResult
 */

/**
 * Fetches Caltrain GTFS ZIPs from Trillium (with 511 datafeeds fallback) and reconciles trmnl_state.
 */
export class GtfsSyncClient {
  /** @type {string} */
  #stationId;
  /** @type {ResolvedWaypoints | null} */
  #waypoints;
  /** @type {string} */
  #apiKey;
  /** @type {AnyTrmnlState | null} */
  #prevState;
  /** @type {boolean} */
  #hasCached;
  /** @type {ScheduleCache} */
  #cache;
  /** @type {GtfsScheduleParser} */
  #parser;

  /**
   * @param {{ stationId: string, waypoints?: ResolvedWaypoints | null, apiKey: string, prevState: AnyTrmnlState | null, hasCached: boolean, cache: ScheduleCache }} opts
   */
  constructor({ stationId, waypoints = null, apiKey, prevState, hasCached, cache }) {
    this.#stationId = stationId;
    this.#waypoints = waypoints;
    this.#apiKey = apiKey;
    this.#prevState = prevState;
    this.#hasCached = hasCached;
    this.#cache = cache;
    this.#parser = new GtfsScheduleParser(stationId, waypoints);
  }

  /**
   * @param {string} url
   * @param {{ etag?: string, lm?: string, src: GtfsSourceValue, timeoutMs: number }} opts
   * @returns {Promise<GtfsFetchResult>}
   */
  static async #fetchZip(url, { etag, lm, src, timeoutMs }) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error("timeout")), timeoutMs);
    /** @type {Record<string, string>} */
    const headers = { "User-Agent": ApiEndpoint.USER_AGENT };
    if (etag) headers["If-None-Match"] = etag;
    if (lm) headers["If-Modified-Since"] = lm;
    try {
      const res = await fetch(url, { method: "GET", headers, signal: controller.signal });
      if (res.status === HttpStatus.NOT_MODIFIED) return { status: HttpStatus.NOT_MODIFIED };
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const contentLen = Number(res.headers?.get?.("content-length") || 0);
      if (Number.isFinite(contentLen) && contentLen > GtfsFeedConfig.MAX_ZIP_BYTES) {
        throw new Error("GTFS zip exceeds 10MB Content-Length limit");
      }
      const bytes = new Uint8Array(await res.arrayBuffer());
      if (bytes.length > GtfsFeedConfig.MAX_ZIP_BYTES) {
        throw new Error("GTFS zip exceeds 10MB safety limit");
      }
      return {
        status: HttpStatus.OK,
        bytes,
        etag: res.headers?.get?.("etag") || "",
        lm: res.headers?.get?.("last-modified") || "",
        src,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Fetches GTFS from Trillium first, falling back to 511 datafeeds if Trillium fails and apiKey exists.
   * Never sends Trillium conditional headers to 511 (or vice versa), skips conditional
   * headers when waypoint selection changed so we re-extract fresh waypoint offsets, and
   * enforces a shared wall-clock deadline so sequential fetches never breach TRMNL's 5s timeout.
   * @param {number} timeoutMs
   * @param {number | null} [deadlineMs]
   * @returns {Promise<GtfsFetchResult>}
   */
  async fetchWithFallback(timeoutMs, deadlineMs = null) {
    const remainingMs = () =>
      deadlineMs != null ? Math.max(0, deadlineMs - Date.now()) : timeoutMs;
    const prevSrc = this.#prevState && "src" in this.#prevState ? this.#prevState.src : undefined;
    const prevWp = this.#prevState && "wp" in this.#prevState ? this.#prevState.wp : undefined;
    const wpMatches = !this.#waypoints || prevWp === this.#waypoints.signature;
    const useTrilliumCond = Boolean(
      this.#hasCached && wpMatches && (!prevSrc || prevSrc === GtfsSource.TRILLIUM)
    );
    const trilliumTimeout =
      deadlineMs != null
        ? Math.min(timeoutMs, BoardLimits.TRILLIUM_TIMEOUT_MS, remainingMs())
        : timeoutMs;
    if (trilliumTimeout <= 0) throw new Error("GTFS sync skipped: deadline exhausted");
    try {
      return await GtfsSyncClient.#fetchZip(GtfsFeedConfig.TRILLIUM_URL, {
        etag: useTrilliumCond ? this.#prevState?.etag : undefined,
        lm: useTrilliumCond ? this.#prevState?.lm : undefined,
        src: GtfsSource.TRILLIUM,
        timeoutMs: trilliumTimeout,
      });
    } catch (trilliumErr) {
      if (!this.#apiKey) throw trilliumErr;
      const rem = remainingMs();
      if (deadlineMs != null && rem < BoardLimits.MIN_FALLBACK_BUDGET_MS) {
        throw trilliumErr;
      }
      const use511Cond = Boolean(this.#hasCached && wpMatches && prevSrc === GtfsSource.SF511);
      const url511 = `${GtfsFeedConfig.SF511_DATAFEED_BASE}&api_key=${encodeURIComponent(this.#apiKey)}`;
      return GtfsSyncClient.#fetchZip(url511, {
        etag: use511Cond ? this.#prevState?.etag : undefined,
        lm: use511Cond ? this.#prevState?.lm : undefined,
        src: GtfsSource.SF511,
        timeoutMs: Math.min(timeoutMs, rem),
      });
    }
  }

  /**
   * @param {{ gtfsRes: PromiseSettledResult<any> | undefined, cachedSchedule: ScheduleData | null, activeSchedule: ScheduleData, nowSec: number, todayYmd: string }} params
   * @returns {Promise<{ activeSchedule: ScheduleData, nextState: AnyTrmnlState | null, gtfsCache: GtfsCacheStateValue }>}
   */
  async applySyncResult({ gtfsRes, cachedSchedule, activeSchedule, nowSec, todayYmd }) {
    /** @returns {AnyTrmnlState} */
    const backoffState = () =>
      cachedSchedule && this.#prevState
        ? { ...this.#prevState, try_at: nowSec }
        : { v: StateVersion.V2, st: this.#stationId, try_at: nowSec };

    if (gtfsRes?.status !== "fulfilled") {
      if (gtfsRes?.status === "rejected" && typeof console !== "undefined") {
        console.warn(
          "[caltrain] GTFS sync failed:",
          String(gtfsRes.reason?.message || gtfsRes.reason)
        );
      }
      return {
        activeSchedule,
        nextState: backoffState(),
        gtfsCache: cachedSchedule ? GtfsCacheState.WARM : GtfsCacheState.STATIC,
      };
    }

    const val = /** @type {GtfsFetchResult} */ (gtfsRes.value);
    if (val?.status === HttpStatus.NOT_MODIFIED && cachedSchedule) {
      if (this.#prevState?.v === StateVersion.V2) {
        return {
          activeSchedule,
          nextState: { ...this.#prevState, ok_at: nowSec, try_at: nowSec },
          gtfsCache: GtfsCacheState.NOT_MODIFIED,
        };
      }
      const upgraded = await this.#cache.pack(cachedSchedule, {
        ok_at: nowSec,
        try_at: nowSec,
        etag: this.#prevState?.etag || "",
        lm: this.#prevState?.lm || "",
        src: GtfsSource.TRILLIUM,
      });
      return {
        activeSchedule,
        nextState:
          upgraded ||
          (this.#prevState
            ? { ...this.#prevState, ok_at: nowSec, try_at: nowSec }
            : backoffState()),
        gtfsCache: GtfsCacheState.NOT_MODIFIED,
      };
    }

    if (val?.status === HttpStatus.OK && val.bytes) {
      try {
        const parsed = await this.#parser.parse(val.bytes, todayYmd);
        const packed = await this.#cache.pack(parsed, {
          ok_at: nowSec,
          try_at: nowSec,
          etag: val.etag,
          lm: val.lm,
          src: val.src,
        });
        return {
          activeSchedule: parsed,
          nextState: packed || backoffState(),
          gtfsCache: packed
            ? GtfsCacheState.SYNCED
            : cachedSchedule
              ? GtfsCacheState.WARM
              : GtfsCacheState.STATIC,
        };
      } catch (err) {
        if (typeof console !== "undefined") {
          console.warn(
            "[caltrain] GTFS parse failed:",
            String(/** @type {Error} */ (err)?.message || err)
          );
        }
        return {
          activeSchedule,
          nextState: backoffState(),
          gtfsCache: cachedSchedule ? GtfsCacheState.WARM : GtfsCacheState.STATIC,
        };
      }
    }

    return {
      activeSchedule,
      nextState: backoffState(),
      gtfsCache: cachedSchedule ? GtfsCacheState.WARM : GtfsCacheState.STATIC,
    };
  }
}
