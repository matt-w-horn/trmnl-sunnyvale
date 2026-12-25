// @ts-check

import {
  AlertLevel,
  AlertMeta,
  AlertPattern,
  BoardLimits,
  GtfsRtEffect,
  SpecialStopId,
  StationKey,
} from "../config/constants.js";
import { resolveStation } from "../config/stations.js";
import { ClockFormatter } from "./clock.js";

/**
 * @typedef {import("../config/constants.js").AlertLevelValue} AlertLevelValue
 * @typedef {{ active: boolean, level: AlertLevelValue | null, badge: string, text: string }} ServiceAlert
 */

/**
 * Evaluates 511 GTFS-RT service alerts for system-wide or station-relevant rail disruptions.
 */
export class AlertEvaluator {
  /** @type {{ nb: string, sb: string, name?: string }} */
  #station;

  /** @param {{ nb: string, sb: string, name?: string }} [station] */
  constructor(station = resolveStation(StationKey.SUNNYVALE)) {
    this.#station = station;
  }

  /** @returns {ServiceAlert} */
  static empty() {
    return { active: false, level: null, badge: "", text: "" };
  }

  /** @param {any} field */
  static #extractEnglishText(field) {
    const list = field?.Translations || field?.translation || [];
    if (!Array.isArray(list) || list.length === 0) return "";
    const en =
      list.find((t) =>
        String(t?.Language || t?.language || "")
          .toLowerCase()
          .startsWith("en")
      ) || list[0];
    const stripped = String(en?.Text || en?.text || "").replace(/<[^>]*>/g, " ");
    let clean = "";
    for (let i = 0; i < stripped.length; i++) {
      const code = stripped.charCodeAt(i);
      if (code >= 32 && code !== 127) clean += stripped[i];
    }
    return clean.replace(/\s+/g, " ").trim();
  }

  /**
   * @param {any[]} periods
   * @param {number} nowSec
   */
  static #isActiveNow(periods, nowSec) {
    if (!Array.isArray(periods) || periods.length === 0) return true;
    return periods.some((p) => {
      const start = Number(p?.Start ?? p?.start ?? 0);
      const end = Number(p?.End ?? p?.end ?? 0);
      return (!start || nowSec >= start) && (!end || nowSec <= end);
    });
  }

  /** @param {any[]} informed */
  #affectsStation(informed) {
    if (!Array.isArray(informed) || informed.length === 0) return true;
    const nb = this.#station.nb || SpecialStopId.SUNNYVALE_NB;
    const sb = this.#station.sb || SpecialStopId.SUNNYVALE_SB;
    const nameLower = String(this.#station.name || "Sunnyvale").toLowerCase();
    return informed.some((ie) => {
      const sid = String(ie?.StopId || ie?.stop_id || "").trim();
      if (!sid) return true;
      const sl = sid.toLowerCase();
      return (
        sid === nb ||
        sid === sb ||
        sl.includes(nameLower) ||
        (nb === SpecialStopId.SUNNYVALE_NB && sl.includes("svl"))
      );
    });
  }

  /**
   * @param {unknown} effect
   * @param {string} header
   * @returns {AlertLevelValue | null}
   */
  static #classifyLevel(effect, header) {
    if (
      effect === GtfsRtEffect.NO_SERVICE_NUM ||
      effect === GtfsRtEffect.NO_SERVICE ||
      AlertPattern.SUSPENDED.test(header)
    ) {
      return AlertLevel.SUSPENDED;
    }
    if (
      effect === GtfsRtEffect.REDUCED_SERVICE_NUM ||
      effect === GtfsRtEffect.REDUCED_SERVICE ||
      effect === GtfsRtEffect.SIGNIFICANT_DELAYS_NUM ||
      effect === GtfsRtEffect.SIGNIFICANT_DELAYS ||
      effect === GtfsRtEffect.MODIFIED_SERVICE_NUM ||
      effect === GtfsRtEffect.MODIFIED_SERVICE ||
      AlertPattern.DISRUPTION.test(header)
    ) {
      return AlertLevel.DISRUPTION;
    }
    return null;
  }

  /**
   * @param {string} rawText
   * @param {number} [nowMs]
   * @returns {ServiceAlert}
   */
  parse(rawText, nowMs = Date.now()) {
    const clean = ClockFormatter.stripBom(rawText).trim();
    if (!clean) return AlertEvaluator.empty();
    const json = JSON.parse(clean);
    const entities = json?.Entities || json?.entity || [];
    if (!Array.isArray(entities) || entities.length === 0) return AlertEvaluator.empty();

    const nowSec = Math.floor(nowMs / 1000);
    /** @type {(ServiceAlert & { rank: number }) | null} */
    let best = null;

    for (const ent of entities) {
      const a = ent?.Alert || ent?.alert;
      if (!a || !AlertEvaluator.#isActiveNow(a.ActivePeriods || a.active_period, nowSec)) continue;

      const effect = a.Effect ?? a.effect ?? null;
      if (
        effect === GtfsRtEffect.ACCESSIBILITY_ISSUE_NUM ||
        effect === GtfsRtEffect.ACCESSIBILITY_ISSUE
      ) {
        continue;
      }
      if (!this.#affectsStation(a.InformedEntities || a.informed_entity)) continue;

      const header = AlertEvaluator.#extractEnglishText(a.HeaderText || a.header_text);
      if (
        !header ||
        AlertPattern.IGNORE_PREFIX.test(header) ||
        AlertPattern.IGNORE_BODY.test(header)
      ) {
        continue;
      }

      const level = AlertEvaluator.#classifyLevel(effect, header);
      if (!level) continue;

      const meta = AlertMeta[level];
      if (!best || meta.rank > best.rank) {
        const text =
          header.length > BoardLimits.ALERT_MAX_LEN
            ? `${header.slice(0, BoardLimits.ALERT_TRUNC_LEN).trimEnd()}...`
            : header;
        best = { rank: meta.rank, active: true, level: meta.level, badge: meta.badge, text };
      }
    }

    return best
      ? { active: true, level: best.level, badge: best.badge, text: best.text }
      : AlertEvaluator.empty();
  }
}
