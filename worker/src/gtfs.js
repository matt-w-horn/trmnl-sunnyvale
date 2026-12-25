// @ts-check

import { GtfsFeedConfig } from "../../src/config/constants.js";
import {
  CALTRAIN_STATIONS,
  DEFAULT_STATION_ID,
  directionLabelsForStation,
  parseWeatherLocation,
  resolveStation,
  resolveWaypoints,
  stationTrackName,
} from "../../src/config/stations.js";
import { ScheduleCache } from "../../src/gtfs/cache.js";
import { GtfsScheduleParser } from "../../src/gtfs/parser.js";
import { ZipArchive } from "../../src/gtfs/zip.js";

/**
 * @typedef {import("../../src/config/constants.js").GtfsSourceValue} GtfsSourceValue
 * @typedef {import("../../src/config/stations.js").ResolvedWaypoints} ResolvedWaypoints
 * @typedef {import("../../src/gtfs/parser.js").ScheduleData} ScheduleData
 * @typedef {import("../../src/gtfs/cache.js").PackedScheduleStateV2} PackedScheduleStateV2
 * @typedef {import("../../src/gtfs/cache.js").AnyTrmnlState} AnyTrmnlState
 */

export const CALTRAIN_GTFS_URL = GtfsFeedConfig.TRILLIUM_URL;
export const CALTRAIN_511_GTFS_BASE = GtfsFeedConfig.SF511_DATAFEED_BASE;
export const GTFS_MAX_ZIP_BYTES = GtfsFeedConfig.MAX_ZIP_BYTES;
export const GTFS_STATE_MAX_BYTES = GtfsFeedConfig.STATE_MAX_BYTES;
export const GTFS_REFRESH_SEC = GtfsFeedConfig.REFRESH_SEC;
export const GTFS_RETRY_BACKOFF_SEC = GtfsFeedConfig.RETRY_BACKOFF_SEC;
export const GTFS_INITIAL_RETRY_BACKOFF_SEC = GtfsFeedConfig.INITIAL_RETRY_BACKOFF_SEC;

export {
  CALTRAIN_STATIONS,
  DEFAULT_STATION_ID,
  GtfsScheduleParser,
  ScheduleCache,
  ZipArchive,
  directionLabelsForStation,
  parseWeatherLocation,
  resolveStation,
  resolveWaypoints,
  stationTrackName,
};

/**
 * @param {unknown} sched
 * @param {string} [stationId]
 * @param {ResolvedWaypoints | null} [waypoints]
 * @returns {sched is ScheduleData}
 */
export function validateSchedule(sched, stationId = DEFAULT_STATION_ID, waypoints = null) {
  return new GtfsScheduleParser(stationId, waypoints).validate(sched);
}

/**
 * @param {Uint8Array | ArrayBuffer} zipBytes
 * @param {string} todayYmd
 * @param {string} [stationId]
 * @param {ResolvedWaypoints | null} [waypoints]
 * @returns {Promise<ScheduleData>}
 */
export function parseCaltrainGtfsZip(
  zipBytes,
  todayYmd,
  stationId = DEFAULT_STATION_ID,
  waypoints = null
) {
  return new GtfsScheduleParser(stationId, waypoints).parse(zipBytes, todayYmd);
}

/**
 * @param {ScheduleData} schedule
 * @param {{ stationId?: string, waypoints?: ResolvedWaypoints | null, ok_at?: number, try_at?: number, etag?: string, lm?: string, src?: GtfsSourceValue }} [meta]
 * @returns {Promise<PackedScheduleStateV2 | null>}
 */
export function packScheduleState(schedule, meta = {}) {
  return new ScheduleCache(meta.stationId, meta.waypoints).pack(schedule, meta);
}

/**
 * @param {AnyTrmnlState | null | undefined} state
 * @param {string} [expectedStationId]
 * @param {ResolvedWaypoints | null} [waypoints]
 * @returns {Promise<ScheduleData | null>}
 */
export function unpackScheduleState(
  state,
  expectedStationId = DEFAULT_STATION_ID,
  waypoints = null
) {
  return new ScheduleCache(expectedStationId, waypoints).unpack(state);
}

/**
 * @param {AnyTrmnlState | null | undefined} state
 * @param {number} nowSec
 * @param {string} todayYmd
 * @param {string} [stationId]
 * @param {boolean} [hasCached]
 * @param {ResolvedWaypoints | null} [waypoints]
 */
export function shouldSyncGtfs(
  state,
  nowSec,
  todayYmd,
  stationId = DEFAULT_STATION_ID,
  hasCached = ScheduleCache.hasCachedPayload(state),
  waypoints = null
) {
  return new ScheduleCache(stationId, waypoints).shouldSync(state, nowSec, todayYmd, hasCached);
}
