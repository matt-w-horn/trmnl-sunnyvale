// @ts-check

import { FIXED_HOLIDAYS, FLOATING_HOLIDAYS, TimeConst, ZipSpec } from "../config/constants.js";
import { SCHEDULE } from "../config/schedule.js";

/**
 * @typedef {import("../gtfs/parser.js").ScheduleData} ScheduleData
 * @typedef {{ year: number, month: number, day: number, weekday: string, hour: number, minute: number, second: number, yyyymmdd: string, minOfDay: number }} PacificParts
 */

const MONTH_SHORT = Object.freeze([
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
]);

/**
 * Timezone, holiday, and 12h/24h clock formatting utilities for Caltrain Pacific time.
 */
export class ClockFormatter {
  /** @type {Intl.DateTimeFormat} */
  #fmt;

  /** @param {string} [timeZone] */
  constructor(timeZone = "America/Los_Angeles") {
    this.#fmt = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      weekday: "short",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    });
  }

  /** @param {unknown} text */
  static stripBom(text) {
    if (typeof text !== "string") return "";
    return text.charCodeAt(0) === ZipSpec.UTF8_BOM ? text.slice(1) : text;
  }

  /**
   * @param {Date | string | number} date
   * @returns {PacificParts}
   */
  getParts(date) {
    const d = date instanceof Date ? date : new Date(date);
    /** @type {Record<string, string>} */
    const parts = {};
    for (const p of this.#fmt.formatToParts(d)) {
      if (p.type !== "literal") parts[p.type] = p.value;
    }
    const hour = Number(parts.hour);
    const minute = Number(parts.minute);
    const second = Number(parts.second);
    return {
      year: Number(parts.year),
      month: Number(parts.month),
      day: Number(parts.day),
      weekday: parts.weekday,
      hour,
      minute,
      second,
      yyyymmdd: `${parts.year}${parts.month}${parts.day}`,
      minOfDay: hour * 60 + minute,
    };
  }

  /**
   * Resolves a shifted calendar day safely across 23h/25h DST transitions via UTC noon.
   * @param {PacificParts} nowParts
   * @param {number} dayOffset
   * @returns {PacificParts}
   */
  getShiftedParts(nowParts, dayOffset) {
    if (dayOffset === 0) return nowParts;
    return this.getParts(
      new Date(Date.UTC(nowParts.year, nowParts.month - 1, nowParts.day + dayOffset, 12, 0, 0))
    );
  }

  /**
   * @param {PacificParts} parts
   * @returns {string}
   */
  formatShortDate(parts) {
    const mon = MONTH_SHORT[parts.month - 1] || "";
    return mon ? `${parts.weekday} ${mon} ${parts.day}` : parts.weekday;
  }

  /**
   * Formats a local ISO date string ("YYYY-MM-DD" or "YYYY-MM-DDTHH:MM") as "Fri Dec 25"
   * using calendar math independent of the Pacific clock (for custom weather timezones).
   * @param {string | undefined} isoLocal
   * @returns {string}
   */
  formatDateFromIso(isoLocal) {
    const m = String(isoLocal || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!m) return "";
    const y = Number(m[1]);
    const mo = Number(m[2]);
    const d = Number(m[3]);
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return "";
    const wdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    const wd = wdays[new Date(Date.UTC(y, mo - 1, d, 12, 0, 0)).getUTCDay()];
    const mon = MONTH_SHORT[mo - 1];
    return `${wd} ${mon} ${d}`;
  }

  /**
   * @param {number} hour24
   * @param {boolean} [use24h]
   * @returns {string}
   */
  formatCompactHour(hour24, use24h = false) {
    const h = ((Math.floor(hour24) % 24) + 24) % 24;
    if (use24h) return String(h).padStart(2, "0");
    const h12 = h % 12 === 0 ? 12 : h % 12;
    return `${h12}${h < 12 ? "a" : "p"}`;
  }

  /**
   * @param {number} month
   * @param {number} day
   * @param {string} weekday
   */
  isCaltrainHoliday(month, day, weekday) {
    if (FIXED_HOLIDAYS.some(([m, d]) => month === m && day === d)) return true;
    // Observed weekday holidays when a fixed holiday falls on Saturday (observed Fri) or Sunday (observed Mon)
    if (weekday === "Fri") {
      if (month === 12 && day === 31) return true; // Jan 1 on Saturday
      if (FIXED_HOLIDAYS.some(([m, d]) => month === m && day + 1 === d)) return true;
    }
    if (weekday === "Mon") {
      if (FIXED_HOLIDAYS.some(([m, d]) => month === m && day - 1 === d)) return true;
    }
    return FLOATING_HOLIDAYS.some(
      ([m, wd, minD, maxD]) => month === m && weekday === wd && day >= minD && day <= maxD
    );
  }

  /**
   * @param {PacificParts} parts
   * @param {ScheduleData} [schedule]
   */
  isWeekendSchedule(parts, schedule = SCHEDULE) {
    if (parts.weekday === "Sat" || parts.weekday === "Sun") return true;
    if (schedule.holidays.includes(parts.yyyymmdd)) return true;
    return this.isCaltrainHoliday(parts.month, parts.day, parts.weekday);
  }

  /**
   * @param {number} totalMinutes
   * @param {boolean} [withAmPm]
   */
  formatTime12(totalMinutes, withAmPm = false) {
    const norm =
      ((Math.round(totalMinutes) % TimeConst.MIN_PER_DAY) + TimeConst.MIN_PER_DAY) %
      TimeConst.MIN_PER_DAY;
    const h24 = Math.floor(norm / 60);
    const m = norm % 60;
    const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
    const mm = String(m).padStart(2, "0");
    if (!withAmPm) return `${h12}:${mm}`;
    return `${h12}:${mm} ${h24 < 12 ? "AM" : "PM"}`;
  }

  /**
   * @param {number} totalMinutes
   * @param {boolean} [use24h]
   */
  timeParts(totalMinutes, use24h = false) {
    const norm =
      ((Math.round(totalMinutes) % TimeConst.MIN_PER_DAY) + TimeConst.MIN_PER_DAY) %
      TimeConst.MIN_PER_DAY;
    const h24 = Math.floor(norm / 60);
    const m = norm % 60;
    const mm = String(m).padStart(2, "0");
    if (use24h) {
      const hm = `${String(h24).padStart(2, "0")}:${mm}`;
      return { hm, mer: "", short: hm, full: hm };
    }
    const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
    const mer = h24 < 12 ? "AM" : "PM";
    const ap = h24 < 12 ? "a" : "p";
    return { hm: `${h12}:${mm}`, mer, short: `${h12}:${mm}${ap}`, full: `${h12}:${mm} ${mer}` };
  }

  /** @param {string | undefined} isoLocal */
  localIsoMinutes(isoLocal) {
    const m = String(isoLocal || "").match(/T(\d{2}):(\d{2})/);
    return m ? Number(m[1]) * 60 + Number(m[2]) : null;
  }

  /**
   * @param {string | undefined} isoLocal
   * @param {boolean} [use24h]
   */
  formatLocalIsoTime(isoLocal, use24h = false) {
    const mins = this.localIsoMinutes(isoLocal);
    return mins == null ? "" : this.timeParts(mins, use24h).full;
  }

  /**
   * @param {string | undefined} isoLocal
   * @param {boolean} [use24h]
   */
  formatLocalIsoShortTime(isoLocal, use24h = false) {
    const mins = this.localIsoMinutes(isoLocal);
    return mins == null ? "" : this.timeParts(mins, use24h).short;
  }
}

export const PACIFIC_CLOCK = new ClockFormatter("America/Los_Angeles");
