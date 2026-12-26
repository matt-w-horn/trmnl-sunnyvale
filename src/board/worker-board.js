// @ts-check

import {
  AlertLevel,
  AlertMeta,
  ApiEndpoint,
  BoardLimits,
  BoardSource,
  Direction,
  FetchJobKind,
  RefreshDefaults,
  ScheduleKind,
  TempUnit,
  Theme,
  TimeConst,
} from "../config/constants.js";
import { directionLabelsForStation, parseWeatherLocation } from "../config/stations.js";
import { AlertEvaluator } from "./alerts.js";
import { BoardBuilder } from "./departures.js";
import { WeatherFormatter } from "./weather.js";

/**
 * @typedef {import("../config/constants.js").FetchJobKindValue} FetchJobKindValue
 * @typedef {import("./alerts.js").ServiceAlert} ServiceAlert
 * @typedef {import("./departures.js").DepartureRow} DepartureRow
 */

/**
 * Cloudflare Worker extension of BoardBuilder: adds live multi-endpoint fetch orchestration
 * and departure-clustered webhook/refresh scheduling without bloating TRMNL's serverless bundle.
 */
export class WorkerBoardBuilder extends BoardBuilder {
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
   * Returns true during the cron window immediately after any train crosses its rollover
   * threshold (`depMin - leadMin`), or during the pre-service morning wake window.
   * @param {Date | string | number} nowDate
   * @param {{ windowMin?: number, leadMin?: number }} [opts]
   */
  shouldPushWebhook(nowDate, { windowMin = RefreshDefaults.WEBHOOK_WINDOW_MIN, leadMin = 0 } = {}) {
    const now = nowDate instanceof Date ? nowDate : new Date(nowDate);
    const parts = this.clock.getParts(now);
    const tableKey = this.clock.isWeekendSchedule(parts, this.schedule)
      ? ScheduleKind.WEEKEND
      : ScheduleKind.WEEKDAY;
    const allMins = [...this.schedule[tableKey].nb, ...this.schedule[tableKey].sb].map((r) => r[0]);

    const prevParts = this.clock.getShiftedParts(parts, -1);
    const prevKey = this.clock.isWeekendSchedule(prevParts, this.schedule)
      ? ScheduleKind.WEEKEND
      : ScheduleKind.WEEKDAY;
    const prevOvernight = [...this.schedule[prevKey].nb, ...this.schedule[prevKey].sb]
      .map((r) => r[0])
      .filter((m) => m - leadMin >= TimeConst.MIN_PER_DAY - windowMin)
      .map((m) => m - TimeConst.MIN_PER_DAY);

    const combined = [...allMins, ...prevOvernight];
    const minNow = parts.minOfDay;

    if (allMins.length > 0) {
      const firstMorning = Math.min(...allMins);
      const wakeStart = firstMorning - RefreshDefaults.PRE_SERVICE_LEAD_MIN;
      if (minNow >= wakeStart && minNow < wakeStart + windowMin) return true;
    }

    return combined.some((depMin) => {
      const elapsed = minNow - (depMin - leadMin);
      return elapsed >= 1 && elapsed <= windowMin;
    });
  }

  /** @param {DepartureRow[]} list */
  static #stripInternalFields(list) {
    return list.map(
      (
        {
          epoch_ms: _e,
          label: _l,
          badge: _b,
          arr: _a,
          arr_short: _as,
          arr_full: _af,
          arr_dest: _ad,
          arr_epoch_ms: _ae,
          mins_away: _m,
          track_stops,
          ...rest
        },
        idx
      ) => ({
        ...rest,
        ...(idx === 0 ? { track_stops } : {}),
      })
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
   * @param {{ apiKey?: string, now?: Date | string | number, fetchImpl?: typeof fetch, timeoutMs?: number, forceFallback?: boolean, includeWeather?: boolean, weatherLocation?: string, tempUnit?: string, theme?: string }} [opts]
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
    theme = Theme.DARK,
  } = {}) {
    const wxLoc = parseWeatherLocation(weatherLocation, this.station);
    const wxFmt = new WeatherFormatter({
      fallbackLabel: wxLoc.fallbackLabel,
      use24h: this.use24h,
      tempUnit,
      clock: this.clock,
    });
    const alertEval = new AlertEvaluator(this.station);

    const nowDate = now instanceof Date ? now : new Date(now);
    const nowMs = nowDate.getTime();
    const nowParts = this.clock.getParts(nowDate);

    /** @type {DepartureRow[] | null} */
    let nbLive = null;
    /** @type {DepartureRow[] | null} */
    let sbLive = null;
    let liveOkCount = 0;
    /** @type {ServiceAlert} */
    let alert = AlertEvaluator.empty();
    let wx = wxFmt.fallback(nowParts);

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
          promise: WorkerBoardBuilder.#fetchTextWithTimeout({
            url: `${stopBase}&stopCode=${this.station.nb}`,
            headers: h511,
            fetchImpl,
            timeoutMs,
          }),
        },
        {
          kind: FetchJobKind.SB,
          promise: WorkerBoardBuilder.#fetchTextWithTimeout({
            url: `${stopBase}&stopCode=${this.station.sb}`,
            headers: h511,
            fetchImpl,
            timeoutMs,
          }),
        },
        {
          kind: FetchJobKind.ALERTS,
          promise: WorkerBoardBuilder.#fetchTextWithTimeout({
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
        promise: WorkerBoardBuilder.#fetchTextWithTimeout({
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
    const asOf = this.clock.timeParts(nowParts.minOfDay, this.use24h).full;
    const dirLabels = directionLabelsForStation(
      this.station.id,
      this.clock.isWeekendSchedule(nowParts, this.schedule)
    );

    return {
      station: this.station.name,
      zone: this.station.zone,
      theme: theme === Theme.LIGHT ? Theme.LIGHT : Theme.DARK,
      source,
      as_of: asOf,
      status_label:
        source === BoardSource.LIVE
          ? `Live · ${asOf}`
          : !apiKey || forceFallback
            ? `SCHED · ${asOf}`
            : `OFFLINE · SCHED ${asOf}`,
      ...dirLabels,
      next_refresh_seconds: this.computeNextRefreshSeconds(nowDate, nbFull, sbFull),
      alert,
      wx,
      nb: WorkerBoardBuilder.#stripInternalFields(nbFull),
      sb: WorkerBoardBuilder.#stripInternalFields(sbFull),
    };
  }
}
