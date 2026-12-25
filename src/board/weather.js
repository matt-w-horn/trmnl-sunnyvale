// @ts-check

import {
  ApiEndpoint,
  BoardLimits,
  DAYPARTS,
  MiniWeatherIcon,
  SparklineSpec,
  TempUnit,
  WeatherIcon,
  WmoCode,
  WmoStaticMap,
} from "../config/constants.js";
import { PACIFIC_CLOCK } from "./clock.js";

/**
 * @typedef {import("../config/constants.js").WeatherIconValue} WeatherIconValue
 * @typedef {import("../config/constants.js").MiniWeatherIconValue} MiniWeatherIconValue
 * @typedef {import("./clock.js").ClockFormatter} ClockFormatter
 * @typedef {import("./clock.js").PacificParts} PacificParts
 * @typedef {{ x: number, y: number, h: number }} SparkBar
 * @typedef {{ path_d: string, bars: SparkBar[], has_rain: boolean, now_x: number, now_y: number, ticks: number[], labels: string[] }} WeatherSparkline
 * @typedef {{ lbl: string, t: string, icon: MiniWeatherIconValue, peak: boolean }} DaypartRow
 * @typedef {{ ok: boolean, icon: WeatherIconValue, now: string, now_3digit: boolean, cond: string, feels_line: string, date_label: string, high: string, low: string, rain: string, rain_peak_label: string, rain_warn: boolean, sun_line: string, sun_short: string, sun_is_rise: boolean, spark: WeatherSparkline | null, parts: DaypartRow[] }} WeatherPayload
 */

/**
 * Formats Open-Meteo payloads into compact BWRY weather sidebar state with
 * precomputed Catmull-Rom Bezier sparkline geometry and adaptive rain bars.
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
    return `${ApiEndpoint.OPEN_METEO_BASE}?latitude=${wxLoc.lat}&longitude=${wxLoc.lon}&current=temperature_2m,apparent_temperature,weather_code,is_day&hourly=temperature_2m,precipitation_probability,weather_code&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max,sunset,sunrise&temperature_unit=${this.#tempUnit}&timezone=${tz}&forecast_days=2`;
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

  /**
   * Maps a WMO code and hourly rain probability to a 12x12 mini daypart icon.
   * @param {unknown} code
   * @param {number} rainPct
   * @returns {MiniWeatherIconValue}
   */
  static #mapMiniIcon(code, rainPct) {
    if (Number.isFinite(rainPct) && rainPct >= BoardLimits.RAIN_WARN_PCT) {
      return MiniWeatherIcon.RAIN;
    }
    const mapped = WeatherFormatter.mapWmoCode(code, true);
    if (mapped.icon === WeatherIcon.RAIN) return MiniWeatherIcon.RAIN;
    if (mapped.icon === WeatherIcon.SUN) return MiniWeatherIcon.SUN;
    return MiniWeatherIcon.CLOUD;
  }

  /**
   * Converts ordered (x, y) coordinates into a smooth Catmull-Rom cubic Bezier SVG path.
   * @param {Array<[number, number]>} pts
   */
  static #catmullRomPath(pts) {
    if (pts.length < 2) return "";
    const parts = [`M ${pts[0][0].toFixed(2)},${pts[0][1].toFixed(2)}`];
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[Math.max(0, i - 1)];
      const p1 = pts[i];
      const p2 = pts[i + 1];
      const p3 = pts[Math.min(pts.length - 1, i + 2)];
      const c1x = p1[0] + (p2[0] - p0[0]) / 6;
      const c1y = p1[1] + (p2[1] - p0[1]) / 6;
      const c2x = p2[0] - (p3[0] - p1[0]) / 6;
      const c2y = p2[1] - (p3[1] - p1[1]) / 6;
      parts.push(
        `C ${c1x.toFixed(2)},${c1y.toFixed(2)} ${c2x.toFixed(2)},${c2y.toFixed(2)} ${p2[0].toFixed(2)},${p2[1].toFixed(2)}`
      );
    }
    return parts.join(" ");
  }

  /**
   * @param {PacificParts | null} [nowParts]
   * @returns {WeatherPayload}
   */
  fallback(nowParts = null) {
    return {
      ok: false,
      icon: WeatherIcon.CLOUDY,
      now: "--°",
      now_3digit: false,
      cond: "Weather Offline",
      feels_line: "Weather Offline",
      date_label: nowParts ? this.#clock.formatShortDate(nowParts) : "Weather",
      high: "--°",
      low: "--°",
      rain: "--% rain",
      rain_peak_label: "--%",
      rain_warn: false,
      sun_line: this.#fallbackLabel,
      sun_short: "--:--",
      sun_is_rise: false,
      spark: null,
      parts: DAYPARTS.map(({ lbl }) => ({
        lbl,
        t: "--°",
        icon: MiniWeatherIcon.CLOUD,
        peak: false,
      })),
    };
  }

  /**
   * @param {any} cur
   * @param {any} daily
   * @param {PacificParts} nowParts
   * @returns {{ sun_line: string, sun_short: string, sun_is_rise: boolean }}
   */
  #resolveSunInfo(cur, daily, nowParts) {
    const fmt = (/** @type {string | undefined} */ iso) => ({
      full: this.#clock.formatLocalIsoTime(iso, this.#use24h),
      short: this.#clock.formatLocalIsoShortTime(iso, this.#use24h),
      min: this.#clock.localIsoMinutes(iso),
    });
    const set0 = fmt(daily.sunset?.[0]);
    const rise0 = fmt(daily.sunrise?.[0]);
    const rise1 = fmt(daily.sunrise?.[1] || daily.sunrise?.[0]);
    const nowMin = this.#clock.localIsoMinutes(cur.time) ?? nowParts.minOfDay;

    if (rise0.min != null && nowMin < rise0.min && rise0.full) {
      return { sun_line: `Sunrise ${rise0.full}`, sun_short: rise0.short, sun_is_rise: true };
    }
    if (set0.min != null && nowMin > set0.min && rise1.full) {
      return { sun_line: `Sunrise ${rise1.full}`, sun_short: rise1.short, sun_is_rise: true };
    }
    return {
      sun_line: set0.full ? `Sunset ${set0.full}` : this.#fallbackLabel,
      sun_short: set0.short || "--:--",
      sun_is_rise: false,
    };
  }

  /**
   * Maps today's local hour (0..23) to its index in Open-Meteo's `hourly` arrays using
   * `hourly.time` ("YYYY-MM-DDTHH:MM") when present so 23h/25h DST days never drift by 1 hour.
   * Falls back to direct index `h` when minimal fixtures omit `hourly.time`.
   * @param {any} hourly
   * @param {any} cur
   * @param {PacificParts} nowParts
   * @returns {(hour: number) => number}
   */
  static #buildHourLookup(hourly, cur, nowParts) {
    const times = hourly?.time;
    if (!Array.isArray(times) || times.length === 0) return (h) => h;
    const curDate = String(cur?.time || "").match(/^(\d{4}-\d{2}-\d{2})/)?.[1];
    const todayPrefix =
      curDate ||
      `${nowParts.year}-${String(nowParts.month).padStart(2, "0")}-${String(nowParts.day).padStart(2, "0")}`;
    /** @type {Map<number, number>} */
    const byHour = new Map();
    for (let i = 0; i < times.length; i++) {
      const s = String(times[i] || "");
      if (!s.startsWith(`${todayPrefix}T`)) continue;
      const h = Number(s.slice(11, 13));
      if (Number.isInteger(h) && h >= 0 && h <= 23 && !byHour.has(h)) byHour.set(h, i);
    }
    if (byHour.size === 0) return (h) => h;
    return (h) => byHour.get(h) ?? -1;
  }

  /**
   * @param {any} hourly
   * @param {(hour: number) => number} hourIdx
   * @returns {DaypartRow[]}
   */
  static #buildDayparts(hourly, hourIdx) {
    const temps = hourly.temperature_2m || [];
    const codes = hourly.weather_code || [];
    const rains = hourly.precipitation_probability || [];
    const rawParts = DAYPARTS.map(({ lbl, hour }) => {
      const idx = hourIdx(hour);
      const val = idx >= 0 ? Number(temps[idx]) : Number.NaN;
      const rainPct = idx >= 0 ? Number(rains[idx]) : Number.NaN;
      const code = idx >= 0 ? codes[idx] : undefined;
      const icon =
        code != null || Number.isFinite(rainPct)
          ? WeatherFormatter.#mapMiniIcon(code, rainPct)
          : MiniWeatherIcon.CLOUD;
      return { lbl, val, icon };
    });
    const maxVal = Math.max(...rawParts.map((p) => (Number.isFinite(p.val) ? p.val : -999)));
    return rawParts.map((p) => ({
      lbl: p.lbl,
      t: Number.isFinite(p.val) ? `${Math.round(p.val)}°` : "--°",
      icon: p.icon,
      peak: Number.isFinite(p.val) && p.val === maxVal,
    }));
  }

  /**
   * Precomputes the 6a-10p Catmull-Rom temperature curve, pixel-snapped olive rain bars,
   * and current-hour marker for zero-JS SVG rendering in TRMNL Liquid.
   * Rain peak label considers remaining hours (h >= nowHour) so afternoon boards never
   * advertise morning rain that has already passed.
   * @param {any} hourly
   * @param {any} cur
   * @param {PacificParts} nowParts
   * @param {(hour: number) => number} hourIdx
   * @returns {{ spark: WeatherSparkline | null, peakPct: number | null, remPeakPct: number | null, remPeakHour: number | null }}
   */
  #buildSparkline(hourly, cur, nowParts, hourIdx) {
    const tempsRaw = hourly.temperature_2m || [];
    const rainsRaw = hourly.precipitation_probability || [];
    const startH = SparklineSpec.START_HOUR;
    const endH = SparklineSpec.END_HOUR;
    const count = endH - startH + 1;
    const wxNowMin = this.#clock.localIsoMinutes(cur.time) ?? nowParts.minOfDay;
    const nowHour = Math.floor(wxNowMin / 60);

    /** @type {number[]} */
    const temps = [];
    /** @type {number[]} */
    const rains = [];
    let peakPct = -1;
    let remPeakPct = -1;
    /** @type {number | null} */
    let remPeakHour = null;

    for (let h = startH; h <= endH; h++) {
      const idx = hourIdx(h);
      const t = idx >= 0 ? Number(tempsRaw[idx]) : Number.NaN;
      if (!Number.isFinite(t)) {
        return { spark: null, peakPct: null, remPeakPct: null, remPeakHour: null };
      }
      temps.push(t);
      const r = idx >= 0 ? Number(rainsRaw[idx]) : Number.NaN;
      const rClean = Number.isFinite(r) ? Math.max(0, Math.min(100, Math.round(r))) : 0;
      rains.push(rClean);
      if (rClean > peakPct) peakPct = rClean;
      if (h >= nowHour && rClean > remPeakPct) {
        remPeakPct = rClean;
        remPeakHour = h;
      }
    }

    const tmin = Math.min(...temps);
    const tmax = Math.max(...temps);
    const span = Math.max(tmax - tmin, SparklineSpec.MIN_TEMP_SPAN);
    const baseY = SparklineSpec.BASE_Y;
    const plotH = SparklineSpec.PLOT_H;
    const halfBar = Math.floor(SparklineSpec.RAIN_BAR_WIDTH / 2);

    /** @type {Array<[number, number]>} */
    const pts = [];
    /** @type {SparkBar[]} */
    const bars = [];
    for (let i = 0; i < count; i++) {
      const x = 6 + (i * (SparklineSpec.WIDTH - 12)) / (count - 1);
      const y = baseY - 5 - ((temps[i] - tmin) / span) * (plotH - 6);
      pts.push([x, y]);
      if (rains[i] >= SparklineSpec.RAIN_BAR_MIN_PCT) {
        const bh = Math.max(4, Math.round((rains[i] / 100) * (plotH * 0.68)));
        bars.push({ x: Math.round(x) - halfBar, y: baseY - bh, h: bh });
      }
    }

    const nowIdx = Math.max(0, Math.min(count - 1, nowHour - startH));
    const ticks = SparklineSpec.TICK_INDICES.map((idx) => Math.round(pts[idx][0]));
    const labels = SparklineSpec.TICK_INDICES.map((idx) =>
      this.#clock.formatCompactHour(startH + idx, this.#use24h)
    );

    return {
      spark: {
        path_d: WeatherFormatter.#catmullRomPath(pts),
        bars,
        has_rain: bars.length > 0,
        now_x: Number(pts[nowIdx][0].toFixed(1)),
        now_y: Number(pts[nowIdx][1].toFixed(1)),
        ticks,
        labels,
      },
      peakPct: peakPct >= 0 ? peakPct : null,
      remPeakPct: remPeakPct >= 0 ? remPeakPct : null,
      remPeakHour,
    };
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
    const nowTemp = fmtTemp(cur.temperature_2m);
    const feelsTemp =
      typeof cur.apparent_temperature === "number" && Number.isFinite(cur.apparent_temperature)
        ? `${Math.round(cur.apparent_temperature)}°`
        : "";
    const withFeels = feelsTemp ? `${mapped.cond} · Feels ${feelsTemp}` : mapped.cond;
    const feelsLine = withFeels.length <= 22 ? withFeels : mapped.cond;

    const dailyRainPct =
      typeof daily.precipitation_probability_max?.[0] === "number" &&
      Number.isFinite(daily.precipitation_probability_max[0])
        ? Math.round(daily.precipitation_probability_max[0])
        : 0;
    const hourIdx = WeatherFormatter.#buildHourLookup(hourly, cur, nowParts);
    const { spark, peakPct, remPeakPct, remPeakHour } = this.#buildSparkline(
      hourly,
      cur,
      nowParts,
      hourIdx
    );
    const effectiveRainPct = peakPct != null ? Math.max(dailyRainPct, peakPct) : dailyRainPct;
    const rainPeakLabel =
      remPeakPct != null && remPeakPct >= SparklineSpec.RAIN_BAR_MIN_PCT && remPeakHour != null
        ? `${remPeakPct}% · ${this.#clock.formatCompactHour(remPeakHour, this.#use24h)}`
        : remPeakPct != null
          ? `${remPeakPct}%`
          : `${dailyRainPct}%`;

    const sun = this.#resolveSunInfo(cur, daily, nowParts);
    const dateLabel =
      this.#clock.formatDateFromIso(cur.time) || this.#clock.formatShortDate(nowParts);

    return {
      ok: true,
      icon: mapped.icon,
      now: nowTemp,
      now_3digit: nowTemp.length >= 4,
      cond: mapped.cond,
      feels_line: feelsLine,
      date_label: dateLabel,
      high: fmtTemp(daily.temperature_2m_max?.[0]),
      low: fmtTemp(daily.temperature_2m_min?.[0]),
      rain: `${dailyRainPct}% rain`,
      rain_peak_label: rainPeakLabel,
      rain_warn: effectiveRainPct >= BoardLimits.RAIN_WARN_PCT,
      sun_line: sun.sun_line,
      sun_short: sun.sun_short,
      sun_is_rise: sun.sun_is_rise,
      spark,
      parts: WeatherFormatter.#buildDayparts(hourly, hourIdx),
    };
  }

  /**
   * Prunes raw Open-Meteo JSON to today's compact fields (~320B) for trmnl_state.wx caching,
   * reusing parse() directly on cache hits so live now_x/now_y and remaining rain stay current.
   * @param {string | Record<string, any>} rawInput
   * @param {PacificParts} nowParts
   * @returns {Record<string, any> | null}
   */
  static compactRaw(rawInput, nowParts) {
    try {
      const data = typeof rawInput === "string" ? JSON.parse(rawInput) : rawInput;
      const { current: cur = {}, daily = {}, hourly = {} } = data || {};
      const hi = WeatherFormatter.#buildHourLookup(hourly, cur, nowParts);
      const slice = (
        /** @type {any[]} */ arr,
        /** @type {number} */ scale,
        /** @type {any} */ def
      ) =>
        Array.from({ length: 24 }, (_, h) => {
          if (h < SparklineSpec.START_HOUR || h > SparklineSpec.END_HOUR) return def;
          const v = hi(h) >= 0 ? Number(arr?.[hi(h)]) : Number.NaN;
          return Number.isFinite(v) ? Math.round(v * scale) / scale : def;
        });
      return {
        current: {
          temperature_2m: cur.temperature_2m ?? null,
          apparent_temperature: cur.apparent_temperature ?? null,
          weather_code: cur.weather_code ?? null,
          is_day: cur.is_day ?? 1,
          time: String(cur.time || ""),
        },
        daily: {
          temperature_2m_max: [daily.temperature_2m_max?.[0] ?? null],
          temperature_2m_min: [daily.temperature_2m_min?.[0] ?? null],
          precipitation_probability_max: [daily.precipitation_probability_max?.[0] ?? 0],
          sunrise: [daily.sunrise?.[0] || "", daily.sunrise?.[1] || ""],
          sunset: [daily.sunset?.[0] || ""],
        },
        hourly: {
          temperature_2m: slice(hourly.temperature_2m, 10, null),
          precipitation_probability: slice(hourly.precipitation_probability, 1, 0),
          weather_code: slice(hourly.weather_code, 1, null),
        },
      };
    } catch {
      return null;
    }
  }
}
