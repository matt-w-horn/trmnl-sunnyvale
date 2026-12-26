// @ts-check

import { AlertEvaluator } from "../../src/board/alerts.js";
import { ClockFormatter, PACIFIC_CLOCK } from "../../src/board/clock.js";
import { BoardBuilder, SUNNYVALE_STOPS } from "../../src/board/departures.js";
import { WeatherFormatter } from "../../src/board/weather.js";
import { WorkerBoardBuilder } from "../../src/board/worker-board.js";
import { BoardLimits, RefreshDefaults, StationKey } from "../../src/config/constants.js";
import { SCHEDULE } from "../../src/config/schedule.js";

/**
 * @typedef {import("../../src/config/constants.js").DirectionValue} DirectionValue
 * @typedef {import("../../src/gtfs/parser.js").ScheduleData} ScheduleData
 * @typedef {import("../../src/board/clock.js").PacificParts} PacificParts
 * @typedef {import("../../src/board/departures.js").TrainMetaEntry} TrainMetaEntry
 * @typedef {import("../../src/board/departures.js").DepartureRow} DepartureRow
 */

export {
  AlertEvaluator,
  BoardBuilder,
  ClockFormatter,
  SUNNYVALE_STOPS,
  WeatherFormatter,
  WorkerBoardBuilder,
};

const DEFAULT_BOARD = new WorkerBoardBuilder({ schedule: SCHEDULE });
const DEFAULT_ALERTS = new AlertEvaluator();
const DEFAULT_WEATHER = new WeatherFormatter();

export const stripBom = ClockFormatter.stripBom;
export const classifyService = BoardBuilder.classifyService;

/** @param {Date | string | number} date */
export function getPacificParts(date) {
  return PACIFIC_CLOCK.getParts(date);
}

/**
 * @param {number} month
 * @param {number} day
 * @param {string} weekday
 */
export function isCaltrainHoliday(month, day, weekday) {
  return PACIFIC_CLOCK.isCaltrainHoliday(month, day, weekday);
}

/**
 * @param {PacificParts} parts
 * @param {ScheduleData} [schedule]
 */
export function isWeekendSchedule(parts, schedule = SCHEDULE) {
  return PACIFIC_CLOCK.isWeekendSchedule(parts, schedule);
}

/**
 * @param {number} totalMinutes
 * @param {boolean} [withAmPm]
 */
export function formatTime12(totalMinutes, withAmPm = false) {
  return PACIFIC_CLOCK.formatTime12(totalMinutes, withAmPm);
}

/**
 * @param {string} rawText
 * @param {DirectionValue} direction
 * @param {number} nowMs
 * @param {Map<string, TrainMetaEntry>} [trainMeta]
 */
export function parseStopMonitoring(rawText, direction, nowMs, trainMeta) {
  const builder = trainMeta ? new WorkerBoardBuilder({ trainMeta }) : DEFAULT_BOARD;
  return builder.parseStopMonitoring(rawText, direction, nowMs);
}

/**
 * @param {string} rawText
 * @param {number} [nowMs]
 * @param {{ nb: string, sb: string, name?: string }} [station]
 */
export function parseServiceAlerts(rawText, nowMs = Date.now(), station = undefined) {
  const evaluator = station ? new AlertEvaluator(station) : DEFAULT_ALERTS;
  return evaluator.parse(rawText, nowMs);
}

/** @param {string} [fallbackLabel] */
export function fallbackWeather(fallbackLabel) {
  return fallbackLabel
    ? new WeatherFormatter({ fallbackLabel }).fallback()
    : DEFAULT_WEATHER.fallback();
}

/**
 * @param {string | Record<string, any>} rawInput
 * @param {PacificParts} nowParts
 * @param {string} [fallbackLabel]
 * @param {boolean} [use24h]
 */
export function parseOpenMeteo(
  rawInput,
  nowParts,
  fallbackLabel = "Sunnyvale, CA",
  use24h = false
) {
  return new WeatherFormatter({ fallbackLabel, use24h }).parse(rawInput, nowParts);
}

/**
 * @param {DirectionValue} direction
 * @param {Date | string | number} nowDate
 * @param {number} [count]
 * @param {Set<string>} [excludeTrains]
 * @param {ScheduleData} [schedule]
 */
export function getScheduledDepartures(
  direction,
  nowDate,
  count = BoardLimits.ROW_COUNT,
  excludeTrains = new Set(),
  schedule = SCHEDULE
) {
  const builder = schedule === SCHEDULE ? DEFAULT_BOARD : new WorkerBoardBuilder({ schedule });
  return builder.getScheduledDepartures(direction, nowDate, count, excludeTrains);
}

/**
 * @param {Date | string | number} nowDate
 * @param {DepartureRow[]} nbList
 * @param {DepartureRow[]} sbList
 * @param {{ debounceSec?: number, clusterSec?: number, postDepartBufferSec?: number, preServiceLeadSec?: number, maxSleepSec?: number }} [opts]
 */
export function computeNextRefreshSeconds(nowDate, nbList, sbList, opts) {
  return DEFAULT_BOARD.computeNextRefreshSeconds(nowDate, nbList, sbList, opts);
}

/**
 * @param {Date | string | number} nowDate
 * @param {{ windowMin?: number, leadMin?: number, schedule?: ScheduleData }} [opts]
 */
export function shouldPushWebhook(
  nowDate,
  { windowMin = RefreshDefaults.WEBHOOK_WINDOW_MIN, leadMin = 0, schedule = SCHEDULE } = {}
) {
  const builder = schedule === SCHEDULE ? DEFAULT_BOARD : new WorkerBoardBuilder({ schedule });
  return builder.shouldPushWebhook(nowDate, { windowMin, leadMin });
}

/**
 * @param {{ apiKey?: string, now?: Date | string | number, fetchImpl?: typeof fetch, timeoutMs?: number, forceFallback?: boolean, includeWeather?: boolean, schedule?: ScheduleData, stationId?: string, waypoints?: import("../../src/config/stations.js").ResolvedWaypoints | null, use24h?: boolean, minLeadMin?: number | string, weatherLocation?: string, tempUnit?: string, theme?: string }} [opts]
 */
export function buildBoardPayload({
  schedule = SCHEDULE,
  stationId = StationKey.SUNNYVALE,
  waypoints = null,
  use24h = false,
  minLeadMin = BoardLimits.DEFAULT_LEAD_MIN,
  ...rest
} = {}) {
  const lead = BoardBuilder.parseLeadMin(minLeadMin);
  const builder =
    schedule === SCHEDULE &&
    stationId === StationKey.SUNNYVALE &&
    !waypoints &&
    !use24h &&
    lead === BoardLimits.DEFAULT_LEAD_MIN
      ? DEFAULT_BOARD
      : new WorkerBoardBuilder({ schedule, stationId, waypoints, use24h, minLeadMin: lead });
  return builder.build(rest);
}
