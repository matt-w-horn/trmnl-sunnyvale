// @ts-check

import { DirectionLabel, EmptyLabel, SOUTH_OF_SJ_STATIONS, StationKey } from "./constants.js";

export const DEFAULT_STATION_ID = StationKey.SUNNYVALE;

/**
 * @typedef {{ name: string, zone: string, nb: string, sb: string, lat: number, lon: number }} StationInfo
 * @typedef {StationInfo & { id: string }} ResolvedStation
 * @typedef {{ lat: number, lon: number, custom: boolean, fallbackLabel: string }} WeatherLocation
 */

// biome-ignore format: compact station catalog
/** @type {Readonly<Record<string, StationInfo>>} */
export const CALTRAIN_STATIONS = Object.freeze({
  san_francisco: Object.freeze({ name: "San Francisco", zone: "Zone 1", nb: "70011", sb: "70012", lat: 37.7764, lon: -122.395 }),
  "22nd_street": Object.freeze({ name: "22nd Street", zone: "Zone 1", nb: "70021", sb: "70022", lat: 37.7576, lon: -122.3919 }),
  bayshore: Object.freeze({ name: "Bayshore", zone: "Zone 1", nb: "70031", sb: "70032", lat: 37.7095, lon: -122.4016 }),
  south_sf: Object.freeze({ name: "South San Francisco", zone: "Zone 1", nb: "70041", sb: "70042", lat: 37.6559, lon: -122.405 }),
  san_bruno: Object.freeze({ name: "San Bruno", zone: "Zone 1", nb: "70051", sb: "70052", lat: 37.6305, lon: -122.4116 }),
  millbrae: Object.freeze({ name: "Millbrae", zone: "Zone 2", nb: "70061", sb: "70062", lat: 37.5999, lon: -122.3866 }),
  broadway: Object.freeze({ name: "Broadway", zone: "Zone 2", nb: "70071", sb: "70072", lat: 37.5876, lon: -122.3627 }),
  burlingame: Object.freeze({ name: "Burlingame", zone: "Zone 2", nb: "70081", sb: "70082", lat: 37.5802, lon: -122.3449 }),
  san_mateo: Object.freeze({ name: "San Mateo", zone: "Zone 2", nb: "70091", sb: "70092", lat: 37.5681, lon: -122.3239 }),
  hayward_park: Object.freeze({ name: "Hayward Park", zone: "Zone 2", nb: "70101", sb: "70102", lat: 37.5529, lon: -122.3093 }),
  hillsdale: Object.freeze({ name: "Hillsdale", zone: "Zone 2", nb: "70111", sb: "70112", lat: 37.5426, lon: -122.3015 }),
  belmont: Object.freeze({ name: "Belmont", zone: "Zone 2", nb: "70121", sb: "70122", lat: 37.5209, lon: -122.2757 }),
  san_carlos: Object.freeze({ name: "San Carlos", zone: "Zone 2", nb: "70131", sb: "70132", lat: 37.508, lon: -122.2601 }),
  redwood_city: Object.freeze({ name: "Redwood City", zone: "Zone 2", nb: "70141", sb: "70142", lat: 37.4862, lon: -122.2319 }),
  menlo_park: Object.freeze({ name: "Menlo Park", zone: "Zone 3", nb: "70161", sb: "70162", lat: 37.4549, lon: -122.1823 }),
  palo_alto: Object.freeze({ name: "Palo Alto", zone: "Zone 3", nb: "70171", sb: "70172", lat: 37.4435, lon: -122.1646 }),
  california_ave: Object.freeze({ name: "California Avenue", zone: "Zone 3", nb: "70191", sb: "70192", lat: 37.4294, lon: -122.1419 }),
  san_antonio: Object.freeze({ name: "San Antonio", zone: "Zone 3", nb: "70201", sb: "70202", lat: 37.4073, lon: -122.107 }),
  mountain_view: Object.freeze({ name: "Mountain View", zone: "Zone 3", nb: "70211", sb: "70212", lat: 37.3945, lon: -122.076 }),
  sunnyvale: Object.freeze({ name: "Sunnyvale", zone: "Zone 3", nb: "70221", sb: "70222", lat: 37.3789, lon: -122.0314 }),
  lawrence: Object.freeze({ name: "Lawrence", zone: "Zone 4", nb: "70231", sb: "70232", lat: 37.3706, lon: -121.9971 }),
  santa_clara: Object.freeze({ name: "Santa Clara", zone: "Zone 4", nb: "70241", sb: "70242", lat: 37.3532, lon: -121.9361 }),
  college_park: Object.freeze({ name: "College Park", zone: "Zone 4", nb: "70251", sb: "70252", lat: 37.3424, lon: -121.9146 }),
  sj_diridon: Object.freeze({ name: "San Jose Diridon", zone: "Zone 4", nb: "70261", sb: "70262", lat: 37.3292, lon: -121.903 }),
  tamien: Object.freeze({ name: "Tamien", zone: "Zone 4", nb: "70271", sb: "70272", lat: 37.3117, lon: -121.8837 }),
  capitol: Object.freeze({ name: "Capitol", zone: "Zone 5", nb: "70281", sb: "70282", lat: 37.2841, lon: -121.842 }),
  blossom_hill: Object.freeze({ name: "Blossom Hill", zone: "Zone 5", nb: "70291", sb: "70292", lat: 37.2524, lon: -121.7976 }),
  morgan_hill: Object.freeze({ name: "Morgan Hill", zone: "Zone 6", nb: "70301", sb: "70302", lat: 37.1294, lon: -121.6502 }),
  san_martin: Object.freeze({ name: "San Martin", zone: "Zone 6", nb: "70311", sb: "70312", lat: 37.0852, lon: -121.61 }),
  gilroy: Object.freeze({ name: "Gilroy", zone: "Zone 6", nb: "70321", sb: "70322", lat: 37.0035, lon: -121.5661 }),
});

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
 * @param {string} stationId
 * @returns {{ nb_dir_label: string, sb_dir_label: string, nb_empty_label: string, sb_empty_label: string }}
 */
export function directionLabelsForStation(stationId) {
  const id = resolveStation(stationId).id;
  return {
    nb_dir_label: DirectionLabel.NB_SF,
    sb_dir_label: SOUTH_OF_SJ_STATIONS.has(id) ? DirectionLabel.SB_GILROY : DirectionLabel.SB_SJ,
    nb_empty_label:
      id === StationKey.SAN_FRANCISCO ? EmptyLabel.TERMINUS : EmptyLabel.NO_DEPARTURES,
    sb_empty_label: id === StationKey.GILROY ? EmptyLabel.TERMINUS : EmptyLabel.NO_DEPARTURES,
  };
}

/**
 * @param {string | undefined | null} raw
 * @param {ResolvedStation} [station]
 * @returns {WeatherLocation}
 */
export function parseWeatherLocation(raw, station) {
  const s = String(raw || "").trim();
  const m = s.match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
  if (m) {
    const lat = Number(m[1]);
    const lon = Number(m[2]);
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
  }
  const st = station || resolveStation(DEFAULT_STATION_ID);
  return { lat: st.lat, lon: st.lon, custom: false, fallbackLabel: `${st.name}, CA` };
}
