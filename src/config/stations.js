// @ts-check

import {
  DirectionLabel,
  EmptyLabel,
  SOUTH_OF_SJ_STATIONS,
  SparklineSpec,
  StationKey,
  WEEKDAY_ONLY_STATIONS,
  WEEKEND_ONLY_STATIONS,
  WaypointOption,
} from "./constants.js";

export const DEFAULT_STATION_ID = StationKey.SUNNYVALE;

/**
 * @typedef {{ name: string, zone: string, nb: string, sb: string, lat: number, lon: number }} StationInfo
 * @typedef {StationInfo & { id: string }} ResolvedStation
 * @typedef {{ lat: number, lon: number, custom: boolean, fallbackLabel: string }} WeatherLocation
 * @typedef {{ nb: ResolvedStation[], sb: ResolvedStation[], sbTracked: ResolvedStation[], signature: string }} ResolvedWaypoints
 */

const STATION_CSV =
  "san_francisco|San Francisco|1|7001|37.7764|-122.395;" +
  "22nd_street|22nd Street|1|7002|37.7576|-122.3919;" +
  "bayshore|Bayshore|1|7003|37.7095|-122.4016;" +
  "south_sf|South San Francisco|1|7004|37.6559|-122.405;" +
  "san_bruno|San Bruno|1|7005|37.6305|-122.4116;" +
  "millbrae|Millbrae|2|7006|37.5999|-122.3866;" +
  "broadway|Broadway|2|7007|37.5876|-122.3627;" +
  "burlingame|Burlingame|2|7008|37.5802|-122.3449;" +
  "san_mateo|San Mateo|2|7009|37.5681|-122.3239;" +
  "hayward_park|Hayward Park|2|7010|37.5529|-122.3093;" +
  "hillsdale|Hillsdale|2|7011|37.5426|-122.3015;" +
  "belmont|Belmont|2|7012|37.5209|-122.2757;" +
  "san_carlos|San Carlos|2|7013|37.508|-122.2601;" +
  "redwood_city|Redwood City|2|7014|37.4862|-122.2319;" +
  "menlo_park|Menlo Park|3|7016|37.4549|-122.1823;" +
  "palo_alto|Palo Alto|3|7017|37.4435|-122.1646;" +
  "california_ave|California Avenue|3|7019|37.4294|-122.1419;" +
  "san_antonio|San Antonio|3|7020|37.4073|-122.107;" +
  "mountain_view|Mountain View|3|7021|37.3945|-122.076;" +
  "sunnyvale|Sunnyvale|3|7022|37.3789|-122.0314;" +
  "lawrence|Lawrence|4|7023|37.3706|-121.9971;" +
  "santa_clara|Santa Clara|4|7024|37.3532|-121.9361;" +
  "college_park|College Park|4|7025|37.3424|-121.9146;" +
  "sj_diridon|San Jose Diridon|4|7026|37.3292|-121.903;" +
  "tamien|Tamien|4|7027|37.3117|-121.8837;" +
  "capitol|Capitol|5|7028|37.2841|-121.842;" +
  "blossom_hill|Blossom Hill|5|7029|37.2524|-121.7976;" +
  "morgan_hill|Morgan Hill|6|7030|37.1294|-121.6502;" +
  "san_martin|San Martin|6|7031|37.0852|-121.61;" +
  "gilroy|Gilroy|6|7032|37.0035|-121.5661";

const F = Object.freeze;

/** @type {Readonly<Record<string, StationInfo>>} */
export const CALTRAIN_STATIONS = F(
  Object.fromEntries(
    STATION_CSV.split(";").map((line) => {
      const [id, name, z, base, lat, lon] = line.split("|");
      return [
        id,
        F({
          name,
          zone: `Zone ${z}`,
          nb: `${base}1`,
          sb: `${base}2`,
          lat: Number(lat),
          lon: Number(lon),
        }),
      ];
    })
  )
);

/** Ordered North -> South station keys along the Caltrain corridor. */
export const STATION_ORDER = F(Object.keys(CALTRAIN_STATIONS));

/** @type {Readonly<Record<string, number>>} */
export const STATION_INDEX = F(Object.fromEntries(STATION_ORDER.map((id, idx) => [id, idx])));

/** Compact display names for the 12px route track where full names are verbose. */
/** @type {Readonly<Record<string, string>>} */
const TRACK_DISPLAY_NAMES = F({
  sj_diridon: "San Jose",
  south_sf: "South SF",
  california_ave: "California Ave",
});

/** Default corridor hubs used when a station's waypoint fields are left on Auto. */
const DEFAULT_NB_HUBS = F([
  "mountain_view",
  "palo_alto",
  "san_mateo",
  "redwood_city",
  "hillsdale",
  "millbrae",
]);
const DEFAULT_SB_HUBS = F([
  "lawrence",
  "santa_clara",
  "mountain_view",
  "palo_alto",
  "redwood_city",
  "san_mateo",
  "tamien",
  "morgan_hill",
]);

/**
 * @param {string} stationId
 * @returns {string}
 */
export function stationTrackName(stationId) {
  if (Object.hasOwn(TRACK_DISPLAY_NAMES, stationId)) return TRACK_DISPLAY_NAMES[stationId];
  return resolveStation(stationId).name;
}

/**
 * @param {string | undefined | null} stationId
 * @returns {ResolvedStation}
 */
export function resolveStation(stationId) {
  const key = String(stationId || "")
    .trim()
    .toLowerCase();
  if (Object.hasOwn(CALTRAIN_STATIONS, key)) {
    return { id: key, ...CALTRAIN_STATIONS[key] };
  }
  return { id: DEFAULT_STATION_ID, ...CALTRAIN_STATIONS[DEFAULT_STATION_ID] };
}

/**
 * Resolves up to 3 user-configured (or auto-default) intermediate waypoints per direction,
 * sorted strictly in train travel order and validated against corridor geography.
 * Each slot (1..3) is evaluated independently so changing or hiding one slot never wipes
 * the remaining Auto slots.
 * Also includes `sj_diridon` in `sbTracked` whenever the origin station is north of San Jose
 * so Tamien/Gilroy trains can automatically show San Jose before their terminus.
 *
 * @param {string} stationId
 * @param {{ nbStops?: Array<string | undefined | null>, sbStops?: Array<string | undefined | null> }} [config]
 * @returns {ResolvedWaypoints}
 */
export function resolveWaypoints(stationId, config = {}) {
  const origin = resolveStation(stationId);
  const originIdx = STATION_INDEX[origin.id];
  const sfIdx = STATION_INDEX[StationKey.SAN_FRANCISCO];
  const sjIdx = STATION_INDEX[StationKey.SJ_DIRIDON];
  const gilroyIdx = STATION_INDEX[StationKey.GILROY];

  /**
   * @param {Array<string | undefined | null> | undefined} rawSlots
   * @param {"nb" | "sb"} dir
   */
  const pickDir = (rawSlots, dir) => {
    const isValid = (/** @type {string} */ id) => {
      if (!Object.hasOwn(CALTRAIN_STATIONS, id)) return false;
      const idx = STATION_INDEX[id];
      return dir === "nb" ? idx < originIdx && idx > sfIdx : idx > originIdx && idx < gilroyIdx;
    };

    const defaults =
      origin.id === StationKey.SUNNYVALE
        ? dir === "nb"
          ? ["mountain_view", "palo_alto", "san_mateo"]
          : ["lawrence", "santa_clara"]
        : (dir === "nb" ? DEFAULT_NB_HUBS : DEFAULT_SB_HUBS)
            .filter(
              (id) =>
                isValid(id) && (dir === "nb" || STATION_INDEX[id] < sjIdx || originIdx >= sjIdx)
            )
            .slice(0, dir === "nb" ? SparklineSpec.MAX_WAYPOINTS : 2);

    const norm = Array.isArray(rawSlots)
      ? rawSlots.map((v) =>
          String(v || "")
            .trim()
            .toLowerCase()
        )
      : [];

    /** @type {string[]} */
    let ids = [];
    if (norm.length === 0) {
      ids = defaults.slice();
    } else {
      const slotCount = Math.max(norm.length, defaults.length);
      for (let i = 0; i < slotCount && ids.length < SparklineSpec.MAX_WAYPOINTS; i++) {
        const v = norm[i] || "";
        if (v === WaypointOption.NONE) continue;
        if (v === "" || v === WaypointOption.AUTO) {
          const def = defaults[i];
          if (def && isValid(def) && !ids.includes(def)) ids.push(def);
          continue;
        }
        if (isValid(v) && !ids.includes(v)) ids.push(v);
      }
    }

    ids.sort((a, b) =>
      dir === "nb" ? STATION_INDEX[b] - STATION_INDEX[a] : STATION_INDEX[a] - STATION_INDEX[b]
    );
    return ids.slice(0, SparklineSpec.MAX_WAYPOINTS).map((id) => resolveStation(id));
  };

  const nb = pickDir(config.nbStops, "nb");
  const sb = pickDir(config.sbStops, "sb");

  // Always track San Jose Diridon southbound for stations north of SJ so Tamien/Gilroy trains show SJ!
  const sbTrackedIds = sb.map((s) => s.id);
  if (originIdx < sjIdx && !sbTrackedIds.includes(StationKey.SJ_DIRIDON)) {
    sbTrackedIds.push(StationKey.SJ_DIRIDON);
    sbTrackedIds.sort((a, b) => STATION_INDEX[a] - STATION_INDEX[b]);
  }
  const sbTracked = sbTrackedIds.map((id) => resolveStation(id));
  const signature = `${nb.map((s) => s.id).join(",")}|${sbTracked.map((s) => s.id).join(",")}`;
  return { nb, sb, sbTracked, signature };
}

/**
 * @param {string} stationId
 * @param {boolean} [isWeekend]
 * @returns {{ nb_dir_label: string, sb_dir_label: string, nb_empty_label: string, sb_empty_label: string }}
 */
export function directionLabelsForStation(stationId, isWeekend = false) {
  const id = resolveStation(stationId).id;
  const serviceEmpty =
    isWeekend && WEEKDAY_ONLY_STATIONS.has(id)
      ? EmptyLabel.WEEKDAYS_ONLY
      : !isWeekend && WEEKEND_ONLY_STATIONS.has(id)
        ? EmptyLabel.WEEKENDS_ONLY
        : EmptyLabel.NO_DEPARTURES;
  return {
    nb_dir_label: DirectionLabel.NB_SF,
    sb_dir_label: SOUTH_OF_SJ_STATIONS.has(id) ? DirectionLabel.SB_GILROY : DirectionLabel.SB_SJ,
    nb_empty_label: id === StationKey.SAN_FRANCISCO ? EmptyLabel.TERMINUS : serviceEmpty,
    sb_empty_label: id === StationKey.GILROY ? EmptyLabel.TERMINUS : serviceEmpty,
  };
}

/**
 * @param {unknown} raw
 * @param {ResolvedStation} [station]
 * @returns {WeatherLocation}
 */
export function parseWeatherLocation(raw, station) {
  let lat = Number.NaN;
  let lon = Number.NaN;
  if (raw && typeof raw === "object") {
    const obj = /** @type {Record<string, unknown>} */ (raw);
    lat = Number(obj.lat ?? obj.latitude);
    lon = Number(obj.lon ?? obj.lng ?? obj.longitude);
  } else {
    const s = String(raw || "").trim();
    const m = s.match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
    if (m) {
      lat = Number(m[1]);
      lon = Number(m[2]);
    }
  }
  if (
    Number.isFinite(lat) &&
    lat >= -90 &&
    lat <= 90 &&
    Number.isFinite(lon) &&
    lon >= -180 &&
    lon <= 180
  ) {
    return { lat, lon, custom: true, fallbackLabel: `${lat.toFixed(2)}, ${lon.toFixed(2)}` };
  }
  const st = station || resolveStation(DEFAULT_STATION_ID);
  return { lat: st.lat, lon: st.lon, custom: false, fallbackLabel: `${st.name}, CA` };
}
