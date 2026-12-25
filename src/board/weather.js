// @ts-check

import {
  ApiEndpoint,
  BoardLimits,
  DAYPARTS,
  TempUnit,
  WeatherIcon,
  WmoCode,
  WmoStaticMap,
} from "../config/constants.js";
import { PACIFIC_CLOCK } from "./clock.js";

/**
 * @typedef {import("../config/constants.js").WeatherIconValue} WeatherIconValue
 * @typedef {import("./clock.js").ClockFormatter} ClockFormatter
 * @typedef {import("./clock.js").PacificParts} PacificParts
 * @typedef {{ ok: boolean, icon: WeatherIconValue, now: string, cond: string, high: string, low: string, rain: string, rain_warn: boolean, sun_line: string, parts: Array<{ lbl: string, t: string, peak: boolean }> }} WeatherPayload
 */

/**
 * Formats Open-Meteo payloads into compact BWRY weather sidebar state.
 */
export class WeatherFormatter {
  /** @type {string} */
  #fallbackLabel;
  /** @type {boolean} */
  #use24h;
  /** @type {string} */
  #tempUnit;
  /** @type {ClockFormatter} */
  #clock;

  /**
   * @param {{ fallbackLabel?: string, use24h?: boolean, tempUnit?: string, clock?: ClockFormatter }} [opts]
   */
  constructor({
    fallbackLabel = "Sunnyvale, CA",
    use24h = false,
    tempUnit = TempUnit.FAHRENHEIT,
    clock = PACIFIC_CLOCK,
  } = {}) {
    this.#fallbackLabel = fallbackLabel;
    this.#use24h = use24h;
    this.#tempUnit = tempUnit === TempUnit.CELSIUS ? TempUnit.CELSIUS : TempUnit.FAHRENHEIT;
    this.#clock = clock;
  }

  /** @param {{ lat: number, lon: number, custom: boolean }} wxLoc */
  buildOpenMeteoUrl(wxLoc) {
    const tz = wxLoc.custom ? "auto" : "America%2FLos_Angeles";
    return `${ApiEndpoint.OPEN_METEO_BASE}?latitude=${wxLoc.lat}&longitude=${wxLoc.lon}&current=temperature_2m,weather_code,is_day&hourly=temperature_2m&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max,sunset,sunrise&temperature_unit=${this.#tempUnit}&timezone=${tz}&forecast_days=2`;
  }

  /**
   * @param {unknown} code
   * @param {boolean} isDay
   * @returns {{ cond: string, icon: WeatherIconValue }}
   */
  static mapWmoCode(code, isDay) {
    const c = code == null ? Number.NaN : Number(code);
    if (c === WmoCode.CLEAR_SKY) {
      return { cond: "Clear", icon: isDay ? WeatherIcon.SUN : WeatherIcon.MOON };
    }
    if (c === WmoCode.MAINLY_CLEAR) {
      return { cond: "Mostly Clear", icon: isDay ? WeatherIcon.SUN : WeatherIcon.MOON };
    }
    if (c >= WmoCode.THUNDERSTORM_MIN) return { cond: "Thunderstorm", icon: WeatherIcon.RAIN };
    return WmoStaticMap[c] || { cond: "Cloudy", icon: WeatherIcon.CLOUDY };
  }

  /** @returns {WeatherPayload} */
  fallback() {
    return {
      ok: false,
      icon: WeatherIcon.CLOUDY,
      now: "--°",
      cond: "Weather Offline",
      high: "--°",
      low: "--°",
      rain: "--% rain",
      rain_warn: false,
      sun_line: this.#fallbackLabel,
      parts: DAYPARTS.map(({ lbl }) => ({ lbl, t: "--°", peak: false })),
    };
  }

  /**
   * @param {any} cur
   * @param {any} daily
   * @param {PacificParts} nowParts
   */
  #resolveSunLine(cur, daily, nowParts) {
    const todaySunsetIso = daily.sunset?.[0];
    const todaySunriseIso = daily.sunrise?.[0];
    const tomorrowSunriseIso = daily.sunrise?.[1] || todaySunriseIso;
    const sunsetFmt = this.#clock.formatLocalIsoTime(todaySunsetIso, this.#use24h);
    const todaySunriseFmt = this.#clock.formatLocalIsoTime(todaySunriseIso, this.#use24h);
    const tomorrowSunriseFmt = this.#clock.formatLocalIsoTime(tomorrowSunriseIso, this.#use24h);
    const sunsetMin = this.#clock.localIsoMinutes(todaySunsetIso);
    const todaySunriseMin = this.#clock.localIsoMinutes(todaySunriseIso);
    const wxNowMin = this.#clock.localIsoMinutes(cur.time) ?? nowParts.minOfDay;

    if (todaySunriseMin != null && wxNowMin < todaySunriseMin && todaySunriseFmt) {
      return `Sunrise ${todaySunriseFmt}`;
    }
    if (sunsetMin != null && wxNowMin > sunsetMin && tomorrowSunriseFmt) {
      return `Sunrise ${tomorrowSunriseFmt}`;
    }
    return sunsetFmt ? `Sunset ${sunsetFmt}` : this.#fallbackLabel;
  }

  /** @param {any} hourly */
  static #buildDayparts(hourly) {
    const temps = hourly.temperature_2m || [];
    const rawParts = DAYPARTS.map(({ lbl, hour }) => ({ lbl, val: Number(temps[hour]) }));
    const maxVal = Math.max(...rawParts.map((p) => (Number.isFinite(p.val) ? p.val : -999)));
    return rawParts.map((p) => ({
      lbl: p.lbl,
      t: Number.isFinite(p.val) ? `${Math.round(p.val)}°` : "--°",
      peak: Number.isFinite(p.val) && p.val === maxVal,
    }));
  }

  /**
   * @param {string | Record<string, any>} rawInput
   * @param {PacificParts} nowParts
   * @returns {WeatherPayload}
   */
  parse(rawInput, nowParts) {
    const data = typeof rawInput === "string" ? JSON.parse(rawInput) : rawInput;
    const cur = data?.current || {};
    const daily = data?.daily || {};
    const hourly = data?.hourly || {};

    const isDay = Number(cur.is_day ?? 1) === 1;
    const mapped = WeatherFormatter.mapWmoCode(cur.weather_code, isDay);
    const fmtTemp = (/** @type {unknown} */ v) =>
      typeof v === "number" && Number.isFinite(v) ? `${Math.round(v)}°` : "--°";
    const rainPct =
      typeof daily.precipitation_probability_max?.[0] === "number" &&
      Number.isFinite(daily.precipitation_probability_max[0])
        ? Math.round(daily.precipitation_probability_max[0])
        : 0;

    return {
      ok: true,
      icon: mapped.icon,
      now: fmtTemp(cur.temperature_2m),
      cond: mapped.cond,
      high: fmtTemp(daily.temperature_2m_max?.[0]),
      low: fmtTemp(daily.temperature_2m_min?.[0]),
      rain: `${rainPct}% rain`,
      rain_warn: rainPct >= BoardLimits.RAIN_WARN_PCT,
      sun_line: this.#resolveSunLine(cur, daily, nowParts),
      parts: WeatherFormatter.#buildDayparts(hourly),
    };
  }
}
