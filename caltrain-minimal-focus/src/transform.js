// TRMNL Serverless (Node v20) transform for Sunnyvale Caltrain + Weather (Minimal Focus v1).
// Strategy: Polling (leave Polling URL blank). Runs inside TRMNL's serverless VM with outbound fetch().
// Fetches live 511 SF Bay StopMonitoring (70221 NB, 70222 SB), 511 Service Alerts (CT), and
// Open-Meteo Sunnyvale weather in parallel, falling back gracefully to Sunnyvale's embedded
// 2026-2027 GTFS schedule on any 511 error, timeout, or blank key.

const SCHEDULE = {
  feed_start: "20260131",
  feed_end: "20270131",
  holidays: ["20261126", "20261225", "20270101"],
  weekday: {
    nb: [
      [297, "101", "C", 64, "SF"],
      [322, "103", "C", 64, "SF"],
      [357, "401", "L", 56, "SF"],
      [372, "105", "C", 64, "SF"],
      [392, "503", "E", 50, "SF"],
      [402, "107", "C", 64, "SF"],
      [417, "405", "L", 56, "SF"],
      [432, "109", "C", 64, "SF"],
      [452, "507", "E", 50, "SF"],
      [462, "111", "C", 64, "SF"],
      [477, "409", "L", 56, "SF"],
      [492, "113", "C", 64, "SF"],
      [512, "511", "E", 50, "SF"],
      [522, "115", "C", 64, "SF"],
      [537, "413", "L", 56, "SF"],
      [552, "117", "C", 64, "SF"],
      [582, "119", "C", 64, "SF"],
      [612, "121", "C", 64, "SF"],
      [642, "123", "C", 64, "SF"],
      [672, "125", "C", 64, "SF"],
      [702, "127", "C", 64, "SF"],
      [732, "129", "C", 64, "SF"],
      [762, "131", "C", 64, "SF"],
      [792, "133", "C", 64, "SF"],
      [822, "135", "C", 64, "SF"],
      [852, "137", "C", 64, "SF"],
      [882, "139", "C", 64, "SF"],
      [912, "141", "C", 64, "SF"],
      [932, "515", "E", 50, "SF"],
      [942, "143", "C", 64, "SF"],
      [957, "417", "L", 56, "SF"],
      [972, "145", "C", 64, "SF"],
      [992, "519", "E", 50, "SF"],
      [1002, "147", "C", 64, "SF"],
      [1017, "421", "L", 56, "SF"],
      [1032, "149", "C", 64, "SF"],
      [1052, "523", "E", 50, "SF"],
      [1062, "151", "C", 64, "SF"],
      [1077, "425", "L", 56, "SF"],
      [1092, "153", "C", 64, "SF"],
      [1112, "527", "E", 50, "SF"],
      [1122, "155", "C", 64, "SF"],
      [1137, "429", "L", 56, "SF"],
      [1152, "157", "C", 64, "SF"],
      [1182, "159", "C", 64, "SF"],
      [1212, "161", "C", 64, "SF"],
      [1242, "163", "C", 64, "SF"],
      [1272, "165", "C", 64, "SF"],
      [1302, "167", "C", 64, "SF"],
      [1332, "169", "C", 64, "SF"],
      [1364, "171", "C", 64, "SF"],
      [1424, "173", "C", 64, "SF"],
    ],
    sb: [
      [358, "102", "C", 14, "SJ"],
      [398, "104", "C", 30, "Tamien"],
      [429, "502", "E", 11, "Nonstop"],
      [448, "106", "C", 14, "SJ"],
      [463, "404", "L", 15, "SJ"],
      [478, "108", "C", 30, "Tamien"],
      [489, "506", "E", 11, "Nonstop"],
      [508, "110", "C", 14, "SJ"],
      [523, "408", "L", 15, "SJ"],
      [538, "112", "C", 20, "Tamien"],
      [549, "510", "E", 11, "Nonstop"],
      [568, "114", "C", 14, "SJ"],
      [583, "412", "L", 15, "SJ"],
      [598, "116", "C", 20, "Tamien"],
      [628, "118", "C", 14, "SJ"],
      [658, "120", "C", 20, "Tamien"],
      [688, "122", "C", 14, "SJ"],
      [718, "124", "C", 20, "Tamien"],
      [748, "126", "C", 14, "SJ"],
      [778, "128", "C", 20, "Tamien"],
      [808, "130", "C", 14, "SJ"],
      [838, "132", "C", 20, "Tamien"],
      [868, "134", "C", 14, "SJ"],
      [898, "136", "C", 20, "Tamien"],
      [928, "138", "C", 14, "SJ"],
      [958, "140", "C", 21, "Tamien"],
      [969, "514", "E", 11, "Nonstop"],
      [988, "142", "C", 14, "SJ"],
      [1003, "416", "L", 15, "SJ"],
      [1018, "144", "C", 20, "Tamien"],
      [1029, "518", "E", 11, "Nonstop"],
      [1048, "146", "C", 14, "SJ"],
      [1063, "420", "L", 15, "SJ"],
      [1078, "148", "C", 20, "Tamien"],
      [1089, "522", "E", 11, "Nonstop"],
      [1108, "150", "C", 14, "SJ"],
      [1123, "424", "L", 15, "SJ"],
      [1138, "152", "C", 20, "Tamien"],
      [1149, "526", "E", 11, "Nonstop"],
      [1168, "154", "C", 14, "SJ"],
      [1183, "428", "L", 15, "SJ"],
      [1198, "156", "C", 20, "Tamien"],
      [1228, "158", "C", 14, "SJ"],
      [1258, "160", "C", 20, "Tamien"],
      [1288, "162", "C", 14, "SJ"],
      [1318, "164", "C", 20, "Tamien"],
      [1348, "166", "C", 14, "SJ"],
      [1378, "168", "C", 20, "Tamien"],
      [1408, "170", "C", 14, "SJ"],
      [1438, "172", "C", 20, "Tamien"],
      [1468, "174", "C", 14, "SJ"],
      [1508, "176", "C", 20, "Tamien"],
    ],
  },
  weekend: {
    nb: [
      [431, "601", "C", 65, "SF"],
      [461, "603", "C", 65, "SF"],
      [491, "605", "C", 65, "SF"],
      [521, "607", "C", 65, "SF"],
      [551, "609", "C", 65, "SF"],
      [581, "611", "C", 65, "SF"],
      [611, "613", "C", 65, "SF"],
      [641, "615", "C", 65, "SF"],
      [671, "617", "C", 65, "SF"],
      [701, "619", "C", 65, "SF"],
      [731, "621", "C", 65, "SF"],
      [761, "623", "C", 65, "SF"],
      [791, "625", "C", 65, "SF"],
      [821, "627", "C", 65, "SF"],
      [851, "629", "C", 65, "SF"],
      [881, "631", "C", 65, "SF"],
      [911, "633", "C", 65, "SF"],
      [941, "635", "C", 65, "SF"],
      [971, "637", "C", 65, "SF"],
      [1001, "639", "C", 65, "SF"],
      [1031, "641", "C", 65, "SF"],
      [1061, "643", "C", 65, "SF"],
      [1091, "645", "C", 65, "SF"],
      [1121, "647", "C", 65, "SF"],
      [1151, "649", "C", 65, "SF"],
      [1181, "651", "C", 65, "SF"],
      [1211, "653", "C", 65, "SF"],
      [1241, "655", "C", 65, "SF"],
      [1271, "657", "C", 65, "SF"],
      [1301, "659", "C", 65, "SF"],
      [1331, "661", "C", 65, "SF"],
      [1365, "663", "C", 65, "SF"],
      [1425, "665", "C", 65, "SF"],
    ],
    sb: [
      [539, "602", "C", 20, "Tamien"],
      [569, "604", "C", 15, "SJ"],
      [599, "606", "C", 20, "Tamien"],
      [629, "608", "C", 15, "SJ"],
      [659, "610", "C", 20, "Tamien"],
      [689, "612", "C", 15, "SJ"],
      [719, "614", "C", 20, "Tamien"],
      [749, "616", "C", 15, "SJ"],
      [779, "618", "C", 20, "Tamien"],
      [809, "620", "C", 15, "SJ"],
      [839, "622", "C", 20, "Tamien"],
      [869, "624", "C", 15, "SJ"],
      [899, "626", "C", 20, "Tamien"],
      [929, "628", "C", 15, "SJ"],
      [959, "630", "C", 20, "Tamien"],
      [989, "632", "C", 15, "SJ"],
      [1019, "634", "C", 20, "Tamien"],
      [1049, "636", "C", 15, "SJ"],
      [1079, "638", "C", 20, "Tamien"],
      [1109, "640", "C", 15, "SJ"],
      [1139, "642", "C", 20, "Tamien"],
      [1169, "644", "C", 15, "SJ"],
      [1199, "646", "C", 20, "Tamien"],
      [1229, "648", "C", 15, "SJ"],
      [1259, "650", "C", 20, "Tamien"],
      [1289, "652", "C", 15, "SJ"],
      [1319, "654", "C", 20, "Tamien"],
      [1349, "656", "C", 15, "SJ"],
      [1379, "658", "C", 20, "Tamien"],
      [1409, "660", "C", 15, "SJ"],
      [1439, "662", "C", 20, "Tamien"],
      [1469, "664", "C", 15, "SJ"],
      [1509, "668", "C", 20, "Tamien"],
    ],
  },
};

const DEFAULT_STATION_ID = "sunnyvale";
const CALTRAIN_STATIONS = {
  san_francisco: { name: "San Francisco", zone: "Zone 1", nb: "70011", sb: "70012", lat: 37.7764, lon: -122.395 },
  "22nd_street": { name: "22nd Street", zone: "Zone 1", nb: "70021", sb: "70022", lat: 37.7576, lon: -122.3919 },
  bayshore: { name: "Bayshore", zone: "Zone 1", nb: "70031", sb: "70032", lat: 37.7095, lon: -122.4016 },
  south_sf: { name: "South San Francisco", zone: "Zone 1", nb: "70041", sb: "70042", lat: 37.6559, lon: -122.405 },
  san_bruno: { name: "San Bruno", zone: "Zone 1", nb: "70051", sb: "70052", lat: 37.6305, lon: -122.4116 },
  millbrae: { name: "Millbrae", zone: "Zone 2", nb: "70061", sb: "70062", lat: 37.5999, lon: -122.3866 },
  broadway: { name: "Broadway", zone: "Zone 2", nb: "70071", sb: "70072", lat: 37.5876, lon: -122.3627 },
  burlingame: { name: "Burlingame", zone: "Zone 2", nb: "70081", sb: "70082", lat: 37.5802, lon: -122.3449 },
  san_mateo: { name: "San Mateo", zone: "Zone 2", nb: "70091", sb: "70092", lat: 37.5681, lon: -122.3239 },
  hayward_park: { name: "Hayward Park", zone: "Zone 2", nb: "70101", sb: "70102", lat: 37.5529, lon: -122.3093 },
  hillsdale: { name: "Hillsdale", zone: "Zone 2", nb: "70111", sb: "70112", lat: 37.5426, lon: -122.3015 },
  belmont: { name: "Belmont", zone: "Zone 2", nb: "70121", sb: "70122", lat: 37.5209, lon: -122.2757 },
  san_carlos: { name: "San Carlos", zone: "Zone 2", nb: "70131", sb: "70132", lat: 37.508, lon: -122.2601 },
  redwood_city: { name: "Redwood City", zone: "Zone 2", nb: "70141", sb: "70142", lat: 37.4862, lon: -122.2319 },
  menlo_park: { name: "Menlo Park", zone: "Zone 3", nb: "70161", sb: "70162", lat: 37.4549, lon: -122.1823 },
  palo_alto: { name: "Palo Alto", zone: "Zone 3", nb: "70171", sb: "70172", lat: 37.4435, lon: -122.1646 },
  california_ave: { name: "California Avenue", zone: "Zone 3", nb: "70191", sb: "70192", lat: 37.4294, lon: -122.1419 },
  san_antonio: { name: "San Antonio", zone: "Zone 3", nb: "70201", sb: "70202", lat: 37.4073, lon: -122.107 },
  mountain_view: { name: "Mountain View", zone: "Zone 3", nb: "70211", sb: "70212", lat: 37.3945, lon: -122.076 },
  sunnyvale: { name: "Sunnyvale", zone: "Zone 3", nb: "70221", sb: "70222", lat: 37.3789, lon: -122.0314 },
  lawrence: { name: "Lawrence", zone: "Zone 4", nb: "70231", sb: "70232", lat: 37.3706, lon: -121.9971 },
  santa_clara: { name: "Santa Clara", zone: "Zone 4", nb: "70241", sb: "70242", lat: 37.3532, lon: -121.9361 },
  college_park: { name: "College Park", zone: "Zone 4", nb: "70251", sb: "70252", lat: 37.3424, lon: -121.9146 },
  sj_diridon: { name: "San Jose Diridon", zone: "Zone 4", nb: "70261", sb: "70262", lat: 37.3292, lon: -121.903 },
  tamien: { name: "Tamien", zone: "Zone 4", nb: "70271", sb: "70272", lat: 37.3117, lon: -121.8837 },
  capitol: { name: "Capitol", zone: "Zone 5", nb: "70281", sb: "70282", lat: 37.2841, lon: -121.842 },
  blossom_hill: { name: "Blossom Hill", zone: "Zone 5", nb: "70291", sb: "70292", lat: 37.2524, lon: -121.7976 },
  morgan_hill: { name: "Morgan Hill", zone: "Zone 6", nb: "70301", sb: "70302", lat: 37.1294, lon: -121.6502 },
  san_martin: { name: "San Martin", zone: "Zone 6", nb: "70311", sb: "70312", lat: 37.0852, lon: -121.61 },
  gilroy: { name: "Gilroy", zone: "Zone 6", nb: "70321", sb: "70322", lat: 37.0035, lon: -121.5661 },
};

const CALTRAIN_GTFS_URL = "https://data.trilliumtransit.com/gtfs/caltrain-ca-us/caltrain-ca-us.zip";
const GTFS_STATE_MAX_BYTES = 7500;
const GTFS_REFRESH_SEC = 7 * 86400;
const GTFS_RETRY_BACKOFF_SEC = 6 * 3600;
const DEST_TO_CODE = { SF: "S", SJ: "J", Nonstop: "N", Tamien: "T", Gilroy: "G" };
const CODE_TO_DEST = { S: "SF", J: "SJ", N: "Nonstop", T: "Tamien", G: "Gilroy" };
const VALID_SVC_CODES = new Set(["E", "L", "C"]);

function resolveStation(stationId) {
  const key = String(stationId || "")
    .trim()
    .toLowerCase();
  if (Object.hasOwn(CALTRAIN_STATIONS, key)) return { id: key, ...CALTRAIN_STATIONS[key] };
  return { id: DEFAULT_STATION_ID, ...CALTRAIN_STATIONS[DEFAULT_STATION_ID] };
}

function parseWeatherLocation(raw, station) {
  const s = String(raw || "").trim();
  const m = s.match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
  if (m) {
    const lat = Number(m[1]);
    const lon = Number(m[2]);
    if (Number.isFinite(lat) && lat >= -90 && lat <= 90 && Number.isFinite(lon) && lon >= -180 && lon <= 180) {
      return { lat, lon, custom: true, fallbackLabel: `${lat.toFixed(2)}, ${lon.toFixed(2)}` };
    }
  }
  return { lat: station.lat, lon: station.lon, custom: false, fallbackLabel: `${station.name}, CA` };
}

function buildOpenMeteoUrl(wxLoc, tempUnit) {
  const unit = tempUnit === "celsius" ? "celsius" : "fahrenheit";
  const tz = wxLoc.custom ? "auto" : "America%2FLos_Angeles";
  return `https://api.open-meteo.com/v1/forecast?latitude=${wxLoc.lat}&longitude=${wxLoc.lon}&current=temperature_2m,weather_code,is_day&hourly=temperature_2m&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max,sunset,sunrise&temperature_unit=${unit}&timezone=${tz}&forecast_days=2`;
}

const PACIFIC_TZ = "America/Los_Angeles";
const PACIFIC_FMT = new Intl.DateTimeFormat("en-US", {
  timeZone: PACIFIC_TZ,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  weekday: "short",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

function buildTrainMeta(schedule) {
  const map = new Map();
  for (const kind of ["weekday", "weekend"]) {
    for (const dir of ["nb", "sb"]) {
      for (const [dep, train, code, dur, dest] of schedule[kind][dir]) {
        map.set(`${dir}:${train}`, { dep, code, dur, dest });
      }
    }
  }
  return map;
}

function stripBom(text) {
  if (typeof text !== "string") return "";
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

function getPacificParts(date) {
  const parts = {};
  for (const p of PACIFIC_FMT.formatToParts(date)) {
    if (p.type !== "literal") parts[p.type] = p.value;
  }
  const hour = Number(parts.hour);
  const minute = Number(parts.minute);
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    weekday: parts.weekday,
    hour,
    minute,
    yyyymmdd: `${parts.year}${parts.month}${parts.day}`,
    minOfDay: hour * 60 + minute,
  };
}

function isCaltrainHoliday(month, day, weekday) {
  if (month === 1 && day === 1) return true;
  if (month === 7 && day === 4) return true;
  if (month === 12 && day === 25) return true;
  if (month === 5 && weekday === "Mon" && day >= 25) return true;
  if (month === 9 && weekday === "Mon" && day <= 7) return true;
  if (month === 11 && weekday === "Thu" && day >= 22 && day <= 28) return true;
  return false;
}

function isWeekendSchedule(parts, schedule) {
  if (parts.weekday === "Sat" || parts.weekday === "Sun") return true;
  if (schedule.holidays.includes(parts.yyyymmdd)) return true;
  return isCaltrainHoliday(parts.month, parts.day, parts.weekday);
}

function timeParts(totalMinutes, use24h = false) {
  const norm = ((Math.round(totalMinutes) % 1440) + 1440) % 1440;
  const h24 = Math.floor(norm / 60);
  const m = norm % 60;
  const mm = String(m).padStart(2, "0");
  if (use24h) {
    const hh = String(h24).padStart(2, "0");
    return { hm: `${hh}:${mm}`, mer: "", short: `${hh}:${mm}`, full: `${hh}:${mm}` };
  }
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  const mer = h24 < 12 ? "AM" : "PM";
  const ap = h24 < 12 ? "a" : "p";
  return { hm: `${h12}:${mm}`, mer, short: `${h12}:${mm}${ap}`, full: `${h12}:${mm} ${mer}` };
}

function formatLocalIsoTime(isoLocal, use24h = false) {
  const m = String(isoLocal || "").match(/T(\d{2}):(\d{2})/);
  if (!m) return "";
  return timeParts(Number(m[1]) * 60 + Number(m[2]), use24h).short;
}

function localIsoMinutes(isoLocal) {
  const m = String(isoLocal || "").match(/T(\d{2}):(\d{2})/);
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

function classifyService(lineRef, trainNumber) {
  const lr = String(lineRef || "").toLowerCase();
  const tn = String(trainNumber || "").trim();
  if (lr.includes("express") || /^5\d{2}$/.test(tn))
    return { type: "express", label: "Express", short: "Exp", badge: "5" };
  if (lr.includes("limited") || /^4\d{2}$/.test(tn))
    return { type: "limited", label: "Limited", short: "Lim", badge: "4" };
  return { type: "local", label: "Local", short: "Loc", badge: "1" };
}

function classifyCode(code) {
  if (code === "E") return { type: "express", label: "Express", short: "Exp", badge: "5" };
  if (code === "L") return { type: "limited", label: "Limited", short: "Lim", badge: "4" };
  return { type: "local", label: "Local", short: "Loc", badge: "1" };
}

function parseDestTag(destinationName, direction, metaDest) {
  const dn = String(destinationName || "").toLowerCase();
  if (metaDest === "Nonstop") return "Nonstop";
  if (dn.includes("tamien")) return "Tamien";
  if (dn.includes("gilroy")) return "Gilroy";
  return metaDest || (direction === "nb" ? "SF" : "SJ");
}

function buildHeroSub({ svcTitle, dur, dest, direction, delay, canceled }) {
  if (canceled) return `${svcTitle} · Canceled`;
  if (delay >= 3) return `${svcTitle} · late +${delay}m`;
  if (dest === "Nonstop") return `${svcTitle} · ${dur}m Nonstop`;
  if (dest === "Tamien" || dest === "Gilroy") return `${svcTitle} · ${dur}m · ${dest}`;
  const toLbl = direction === "nb" ? "to SF" : "to SJ";
  return `${svcTitle} · ${dur}m ${toLbl}`;
}

function buildFollowLabel({ svc, train, delay, canceled }) {
  if (canceled) return train ? `${svc.short} ${train} Canc` : `${svc.short} Canc`;
  if (delay >= 3) return train ? `${svc.short} ${train} +${delay}m` : `${svc.short} +${delay}m`;
  return train ? `${svc.label} ${train}` : svc.label;
}

function parseStopMonitoring(rawText, direction, nowMs, trainMeta, use24h = false) {
  const clean = stripBom(rawText).trim();
  if (!clean) throw new Error("Empty 511 response");
  const json = JSON.parse(clean);
  const delivery = json?.ServiceDelivery || json?.Siri?.ServiceDelivery;
  if (!delivery || !delivery.StopMonitoringDelivery) throw new Error("Missing StopMonitoringDelivery");
  const smd = Array.isArray(delivery.StopMonitoringDelivery)
    ? delivery.StopMonitoringDelivery[0]
    : delivery.StopMonitoringDelivery;
  let visits = smd?.MonitoredStopVisit;
  if (!visits) return [];
  if (!Array.isArray(visits)) visits = [visits];

  const rows = [];
  const seen = new Set();
  for (const visit of visits) {
    const mvj = visit?.MonitoredVehicleJourney;
    const mc = mvj?.MonitoredCall;
    if (!mvj || !mc) continue;

    const train = String(mvj?.FramedVehicleJourneyRef?.DatedVehicleJourneyRef || mvj?.VehicleRef || "").trim();
    const aimedIso = mc.AimedDepartureTime || mc.AimedArrivalTime;
    const expectedIso = mc.ExpectedDepartureTime || mc.ExpectedArrivalTime || aimedIso;
    if (!expectedIso) continue;

    const depMs = Date.parse(expectedIso);
    if (!Number.isFinite(depMs) || depMs < nowMs - 60000) continue;

    const aimedMs = aimedIso ? Date.parse(aimedIso) : depMs;
    const rawDelayMin = Number.isFinite(aimedMs) ? Math.round((depMs - aimedMs) / 60000) : 0;
    const delay = rawDelayMin >= 3 ? rawDelayMin : 0;
    const depStatus = String(mc.DepartureStatus || mc.ArrivalStatus || "").toLowerCase();
    const canceled = depStatus.includes("cancel");

    const dedupKey = train || String(Math.round(depMs / 60000));
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);

    const svc = classifyService(mvj.LineRef || mvj.PublishedLineName, train);
    const meta = trainMeta.get(`${direction}:${train}`);
    const depParts = getPacificParts(new Date(depMs));
    const tp = timeParts(depParts.minOfDay, use24h);
    const dur = meta
      ? meta.dur
      : direction === "nb"
        ? svc.type === "express"
          ? 50
          : svc.type === "limited"
            ? 56
            : 64
        : svc.type === "express"
          ? 11
          : 15;
    const dest = parseDestTag(mvj.DestinationName, direction, meta?.dest);
    const svcTitle = train ? `${svc.label} ${train}` : svc.label;

    rows.push({
      train: train || svc.badge,
      type: svc.type,
      svc_title: svcTitle,
      dep: tp.hm,
      mer: tp.mer,
      dep_short: tp.short,
      delay,
      canceled,
      live: true,
      hero_sub: buildHeroSub({ svcTitle, dur, dest, direction, delay, canceled }),
      follow_lbl: buildFollowLabel({ svc, train, delay, canceled }),
      epoch_ms: depMs,
    });
  }
  rows.sort((a, b) => a.epoch_ms - b.epoch_ms);
  return rows;
}

function extractEnglishText(field) {
  const list = field?.Translations || field?.translation || [];
  if (!Array.isArray(list) || list.length === 0) return "";
  const en =
    list.find((t) =>
      String(t?.Language || t?.language || "")
        .toLowerCase()
        .startsWith("en")
    ) || list[0];
  return String(en?.Text || en?.text || "")
    .replace(/\s+/g, " ")
    .trim();
}

function parseServiceAlerts(rawText, nowMs, station = resolveStation(DEFAULT_STATION_ID)) {
  const empty = { active: false, level: null, badge: "", text: "" };
  const clean = stripBom(rawText).trim();
  if (!clean) return empty;
  const json = JSON.parse(clean);
  const entities = json?.Entities || json?.entity || [];
  if (!Array.isArray(entities) || entities.length === 0) return empty;

  const nowSec = Math.floor(nowMs / 1000);
  const IGNORE_RE = /^(accessibility|elevator|escalator|parking|bike|restroom)/i;
  const IGNORE_BODY_RE = /\b(elevator|escalator|parking lot|bike locker|restroom)\b/i;
  const SUSPENDED_RE =
    /\b(suspend|suspended|no service|service halted|service stopped|bus bridge|all trains held|trains halted|line closed)\b/i;
  const DISRUPTION_RE =
    /\b(major delay|significant delay|single[- ]track|police activity|trespasser|vehicle on tracks|power outage|signal|modified schedule|delays? of \d+|up to \d+ min|canceled|cancelled)\b/i;
  const stationLower = station.name.toLowerCase();

  let best = null;
  for (const ent of entities) {
    const a = ent?.Alert || ent?.alert;
    if (!a) continue;

    // Respect ActivePeriods when present
    const periods = a.ActivePeriods || a.active_period || [];
    if (Array.isArray(periods) && periods.length > 0) {
      const inWindow = periods.some((p) => {
        const start = Number(p?.Start ?? p?.start ?? 0);
        const end = Number(p?.End ?? p?.end ?? 0);
        return (!start || nowSec >= start) && (!end || nowSec <= end);
      });
      if (!inWindow) continue;
    }

    const effect = a.Effect ?? a.effect ?? null;
    if (effect === 11 || effect === "ACCESSIBILITY_ISSUE") continue;

    // Filter out alerts scoped solely to other stations
    const informed = a.InformedEntities || a.informed_entity || [];
    if (Array.isArray(informed) && informed.length > 0) {
      const affectsStation = informed.some((ie) => {
        const sid = String(ie?.StopId || ie?.stop_id || "").trim();
        if (!sid) return true; // agency-wide or route-wide
        const sidLow = sid.toLowerCase();
        return (
          sid === station.nb ||
          sid === station.sb ||
          sidLow.includes(stationLower) ||
          (station.id === "sunnyvale" && sidLow.includes("svl"))
        );
      });
      if (!affectsStation) continue;
    }

    const header = extractEnglishText(a.HeaderText || a.header_text);
    if (!header || IGNORE_RE.test(header) || IGNORE_BODY_RE.test(header)) continue;

    let level = null;
    if (effect === 1 || effect === "NO_SERVICE" || SUSPENDED_RE.test(header)) {
      level = "suspended";
    } else if (
      effect === 2 ||
      effect === "REDUCED_SERVICE" ||
      effect === 3 ||
      effect === "SIGNIFICANT_DELAYS" ||
      effect === 6 ||
      effect === "MODIFIED_SERVICE" ||
      DISRUPTION_RE.test(header)
    ) {
      level = "disruption";
    }
    if (!level) continue;

    const rank = level === "suspended" ? 2 : 1;
    if (!best || rank > best.rank) {
      const concise = header.length > 78 ? `${header.slice(0, 75).trimEnd()}...` : header;
      best = {
        rank,
        active: true,
        level,
        badge: level === "suspended" ? "SERVICE SUSPENDED" : "SERVICE ALERT",
        text: concise,
      };
    }
  }

  return best ? { active: true, level: best.level, badge: best.badge, text: best.text } : empty;
}

function getScheduledDepartures(direction, nowDate, count, excludeTrains, schedule, use24h = false) {
  const nowParts = getPacificParts(nowDate);
  const nowMs = nowDate.getTime();
  const candidates = [];

  for (const dayOffset of [-1, 0, 1]) {
    const refParts = getPacificParts(new Date(nowMs + dayOffset * 86400000));
    const table = isWeekendSchedule(refParts, schedule) ? schedule.weekend[direction] : schedule.weekday[direction];
    for (const [depMin, train, code, dur, dest] of table) {
      const deltaMin = dayOffset * 1440 + depMin - nowParts.minOfDay;
      if (deltaMin < 0) continue;
      if (dayOffset === -1 && depMin < 1440) continue;
      if (dayOffset === 0 && excludeTrains.has(train)) continue;

      const svc = classifyCode(code);
      const tp = timeParts(depMin, use24h);
      const svcTitle = `${svc.label} ${train}`;
      candidates.push({
        train,
        type: svc.type,
        svc_title: svcTitle,
        dep: tp.hm,
        mer: tp.mer,
        dep_short: tp.short,
        delay: 0,
        canceled: false,
        live: false,
        hero_sub: buildHeroSub({ svcTitle, dur, dest, direction, delay: 0, canceled: false }),
        follow_lbl: buildFollowLabel({ svc, train, delay: 0, canceled: false }),
        mins_away: deltaMin,
        epoch_ms: nowMs + deltaMin * 60000,
      });
    }
  }

  candidates.sort((a, b) => a.mins_away - b.mins_away);
  const out = [];
  const seen = new Set();
  for (const item of candidates) {
    const k = `${item.train}:${item.dep_short}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(item);
    if (out.length >= count) break;
  }
  return out;
}

function mergeWithSchedule(liveRows, direction, nowDate, schedule, use24h = false) {
  const nowMs = nowDate.getTime();
  const base = Array.isArray(liveRows) ? liveRows.slice(0, 4) : [];
  if (base.length >= 4) return base;
  const exclude = new Set(base.map((r) => r.train));
  const fill = getScheduledDepartures(direction, nowDate, 4, exclude, schedule, use24h);
  const merged = [...base];
  const lastLiveMs = base.length > 0 ? base[base.length - 1].epoch_ms : nowMs - 60000;
  for (const item of fill) {
    if (merged.length >= 4) break;
    if (base.length > 0 && item.epoch_ms <= lastLiveMs + 60000) continue;
    merged.push(item);
  }
  for (const item of fill) {
    if (merged.length >= 4) break;
    if (merged.some((m) => m.train === item.train && m.dep_short === item.dep_short)) continue;
    merged.push(item);
  }
  return merged.slice(0, 4);
}

function cleanRows(list) {
  return list.map(({ epoch_ms, mins_away, ...rest }) => rest);
}

function parseCsvLine(line) {
  const out = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      out.push(cur);
      cur = "";
    } else {
      cur += ch;
    }
  }
  out.push(cur);
  return out;
}

function parseCsv(text) {
  const clean = stripBom(text);
  const lines = clean.split(/\r?\n/).filter((l) => l.length > 0);
  if (lines.length < 2) return [];
  const headers = parseCsvLine(lines[0]).map((h) => h.trim());
  const rows = [];
  for (let i = 1; i < lines.length; i++) {
    const vals = parseCsvLine(lines[i]);
    const obj = {};
    for (let j = 0; j < headers.length; j++) {
      obj[headers[j]] = (vals[j] ?? "").trim();
    }
    rows.push(obj);
  }
  return rows;
}

function parseGtfsMinutes(hms) {
  const m = String(hms || "").match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

function routeToSvcCode(routeShortName, train) {
  const r = String(routeShortName || "").toLowerCase();
  const tn = String(train || "").trim();
  if (r.includes("express") || /^5\d{2}$/.test(tn)) return "E";
  if (r.includes("limited") || /^4\d{2}$/.test(tn)) return "L";
  return "C";
}

async function extractZipFiles(zipBytes, wantedNames) {
  const buf = zipBytes instanceof Uint8Array ? zipBytes : new Uint8Array(zipBytes);
  if (buf.length < 22) throw new Error("GTFS zip too small");
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);

  let eocd = -1;
  const minOff = Math.max(0, buf.length - 65557);
  for (let i = buf.length - 22; i >= minOff; i--) {
    if (dv.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("Invalid GTFS zip: missing EOCD");

  const cdCount = dv.getUint16(eocd + 10, true);
  let off = dv.getUint32(eocd + 16, true);
  const td = new TextDecoder();
  const wanted = new Set(wantedNames);
  const entries = new Map();

  for (let i = 0; i < cdCount; i++) {
    if (off + 46 > buf.length || dv.getUint32(off, true) !== 0x02014b50) {
      throw new Error("Invalid GTFS zip: corrupt central directory");
    }
    const method = dv.getUint16(off + 10, true);
    const compSize = dv.getUint32(off + 20, true);
    const nameLen = dv.getUint16(off + 28, true);
    const extraLen = dv.getUint16(off + 30, true);
    const commentLen = dv.getUint16(off + 32, true);
    const localOff = dv.getUint32(off + 42, true);
    const name = td.decode(buf.subarray(off + 46, off + 46 + nameLen));
    if (wanted.has(name)) {
      entries.set(name, { method, compSize, localOff });
    }
    off += 46 + nameLen + extraLen + commentLen;
  }

  const out = {};
  await Promise.all(
    [...entries.entries()].map(async ([name, e]) => {
      if (e.localOff + 30 > buf.length || dv.getUint32(e.localOff, true) !== 0x04034b50) {
        throw new Error(`Invalid GTFS zip: corrupt local header for ${name}`);
      }
      const lNameLen = dv.getUint16(e.localOff + 26, true);
      const lExtraLen = dv.getUint16(e.localOff + 28, true);
      const dataStart = e.localOff + 30 + lNameLen + lExtraLen;
      const dataEnd = dataStart + e.compSize;
      if (dataEnd > buf.length) throw new Error(`Invalid GTFS zip: truncated entry ${name}`);
      const slice = buf.subarray(dataStart, dataEnd);
      if (e.method === 0) {
        out[name] = td.decode(slice);
      } else if (e.method === 8) {
        const ds = new DecompressionStream("deflate-raw");
        out[name] = await new Response(new Blob([slice]).stream().pipeThrough(ds)).text();
      } else {
        throw new Error(`Unsupported zip compression method ${e.method}`);
      }
    })
  );
  return out;
}

function pickBestService(candidates, todayYmd, svlCounts) {
  if (candidates.length === 0) return null;
  const active = candidates.filter(
    (c) => (!c.start_date || c.start_date <= todayYmd) && (!c.end_date || todayYmd <= c.end_date)
  );
  const pool = active.length > 0 ? active : candidates;
  return pool.slice().sort((a, b) => {
    const countDiff = (svlCounts.get(b.service_id) || 0) - (svlCounts.get(a.service_id) || 0);
    if (countDiff !== 0) return countDiff;
    return String(b.end_date || "").localeCompare(String(a.end_date || ""));
  })[0];
}

function validateSchedule(sched, stationId = DEFAULT_STATION_ID) {
  if (!sched || typeof sched !== "object") return false;
  if (!/^\d{8}$/.test(String(sched.feed_start || ""))) return false;
  if (!/^\d{8}$/.test(String(sched.feed_end || ""))) return false;
  if (!Array.isArray(sched.holidays)) return false;
  for (const h of sched.holidays) {
    if (!/^\d{8}$/.test(String(h))) return false;
  }

  const isSunnyvale = stationId === DEFAULT_STATION_ID;
  const checks = [
    { rows: sched.weekday?.nb, dir: "nb", min: isSunnyvale ? 30 : 0, max: 140 },
    { rows: sched.weekday?.sb, dir: "sb", min: isSunnyvale ? 30 : 0, max: 140 },
    { rows: sched.weekend?.nb, dir: "nb", min: isSunnyvale ? 20 : 0, max: 120 },
    { rows: sched.weekend?.sb, dir: "sb", min: isSunnyvale ? 20 : 0, max: 120 },
  ];

  let totalTrips = 0;
  for (const { rows, dir, min, max } of checks) {
    if (!Array.isArray(rows) || rows.length < min || rows.length > max) return false;
    totalTrips += rows.length;
    let prevDep = -1;
    for (const row of rows) {
      if (!Array.isArray(row) || row.length !== 5) return false;
      const [dep, train, code, dur, dest] = row;
      if (!Number.isInteger(dep) || dep < 0 || dep > 1740 || dep < prevDep) return false;
      prevDep = dep;
      if (typeof train !== "string" || !/^[A-Za-z0-9]{1,8}$/.test(train)) return false;
      if (!VALID_SVC_CODES.has(code)) return false;
      if (!Number.isInteger(dur)) return false;
      if (isSunnyvale) {
        if (dir === "nb" && (dur < 30 || dur > 95)) return false;
        if (dir === "sb") {
          const maxSbDur = dest === "Gilroy" ? 95 : 40;
          if (dur < 6 || dur > maxSbDur) return false;
        }
      } else if (dur < 2 || dur > 150) {
        return false;
      }
      if (!Object.hasOwn(DEST_TO_CODE, dest)) return false;
    }
  }
  return totalTrips >= 2;
}

async function parseCaltrainGtfsZip(zipBytes, todayYmd, stationId = DEFAULT_STATION_ID) {
  const station = resolveStation(stationId);
  const files = await extractZipFiles(zipBytes, [
    "feed_info.txt",
    "calendar.txt",
    "calendar_dates.txt",
    "routes.txt",
    "trips.txt",
    "stop_times.txt",
  ]);
  if (!files["calendar.txt"] || !files["trips.txt"] || !files["stop_times.txt"]) {
    throw new Error("GTFS zip missing required files");
  }

  const routes = new Map();
  for (const r of parseCsv(files["routes.txt"] || "")) {
    routes.set(r.route_id, r.route_short_name || r.route_long_name || "");
  }

  const tripById = new Map();
  for (const t of parseCsv(files["trips.txt"])) {
    if (!t.trip_id || !t.service_id) continue;
    tripById.set(t.trip_id, {
      serviceId: t.service_id,
      routeName: routes.get(t.route_id) || "",
      train: (t.trip_short_name || t.trip_id).replace(/^[^0-9]*/, "") || t.trip_id,
      headsign: t.trip_headsign || "",
    });
  }

  const targetStopByTrip = new Map();
  const lastStopByTrip = new Map();
  const stLines = stripBom(files["stop_times.txt"]).split(/\r?\n/);
  const stHeaders = parseCsvLine(stLines[0] || "").map((h) => h.trim());
  const idxTrip = stHeaders.indexOf("trip_id");
  const idxArr = stHeaders.indexOf("arrival_time");
  const idxDep = stHeaders.indexOf("departure_time");
  const idxStop = stHeaders.indexOf("stop_id");
  const idxSeq = stHeaders.indexOf("stop_sequence");
  if (idxTrip < 0 || idxDep < 0 || idxStop < 0 || idxSeq < 0) {
    throw new Error("GTFS stop_times.txt missing required columns");
  }

  for (let i = 1; i < stLines.length; i++) {
    const line = stLines[i];
    if (!line) continue;
    const cols = parseCsvLine(line);
    const tripId = (cols[idxTrip] || "").trim();
    if (!tripById.has(tripId)) continue;
    const stopId = (cols[idxStop] || "").trim();
    const seq = Number(cols[idxSeq]);
    if (!Number.isFinite(seq)) continue;
    const depMin = parseGtfsMinutes(cols[idxDep] || cols[idxArr]);
    const arrMin = parseGtfsMinutes(cols[idxArr] || cols[idxDep]);

    const prevLast = lastStopByTrip.get(tripId);
    if (!prevLast || seq > prevLast.seq) {
      lastStopByTrip.set(tripId, { stopId, seq, arrMin });
    }
    if (stopId === station.nb || stopId === station.sb) {
      targetStopByTrip.set(tripId, { dir: stopId === station.nb ? "nb" : "sb", seq, depMin });
    }
  }

  const stopCounts = new Map();
  for (const tripId of targetStopByTrip.keys()) {
    const sid = tripById.get(tripId).serviceId;
    stopCounts.set(sid, (stopCounts.get(sid) || 0) + 1);
  }

  const calRows = parseCsv(files["calendar.txt"]);
  const weekdayCands = calRows.filter(
    (c) =>
      c.monday === "1" &&
      c.tuesday === "1" &&
      c.wednesday === "1" &&
      c.thursday === "1" &&
      c.friday === "1" &&
      c.saturday === "0" &&
      c.sunday === "0"
  );
  const weekendCands = calRows.filter(
    (c) =>
      (c.saturday === "1" || c.sunday === "1") &&
      c.monday === "0" &&
      c.tuesday === "0" &&
      c.wednesday === "0" &&
      c.thursday === "0" &&
      c.friday === "0"
  );

  const wkSvc = pickBestService(weekdayCands, todayYmd, stopCounts);
  const weSvc = pickBestService(weekendCands, todayYmd, stopCounts);
  if (!wkSvc || !weSvc) throw new Error("GTFS calendar.txt missing regular weekday/weekend service");

  const schedule = {
    feed_start: wkSvc.start_date || "",
    feed_end: wkSvc.end_date || "",
    holidays: [],
    weekday: { nb: [], sb: [] },
    weekend: { nb: [], sb: [] },
  };

  const feedInfo = parseCsv(files["feed_info.txt"] || "")[0];
  if (!/^\d{8}$/.test(schedule.feed_start) && feedInfo?.feed_start_date) {
    schedule.feed_start = feedInfo.feed_start_date;
  }
  if (!/^\d{8}$/.test(schedule.feed_end) && feedInfo?.feed_end_date) {
    schedule.feed_end = feedInfo.feed_end_date;
  }

  const holidaySet = new Set();
  for (const cd of parseCsv(files["calendar_dates.txt"] || "")) {
    if (cd.service_id === weSvc.service_id && cd.exception_type === "1" && /^\d{8}$/.test(cd.date)) {
      holidaySet.add(cd.date);
    }
  }
  schedule.holidays = [...holidaySet].sort();

  for (const [tripId, stStop] of targetStopByTrip.entries()) {
    const trip = tripById.get(tripId);
    const kind =
      trip.serviceId === wkSvc.service_id ? "weekday" : trip.serviceId === weSvc.service_id ? "weekend" : null;
    if (!kind || stStop.depMin == null) continue;

    const last = lastStopByTrip.get(tripId);
    if (!last || last.arrMin == null || last.seq <= stStop.seq) continue;
    const dur = last.arrMin - stStop.depMin;
    if (dur <= 0) continue;

    const code = routeToSvcCode(trip.routeName, trip.train);
    let dest = stStop.dir === "nb" ? "SF" : "SJ";
    if (stStop.dir === "sb") {
      const hs = trip.headsign.toLowerCase();
      if (last.stopId === "70272" || hs.includes("tamien")) dest = "Tamien";
      else if (last.stopId === "70322" || hs.includes("gilroy")) dest = "Gilroy";
      else if (last.stopId === "70262" && last.seq - stStop.seq === 1) dest = "Nonstop";
    }

    schedule[kind][stStop.dir].push([stStop.depMin, trip.train, code, dur, dest]);
  }

  for (const kind of ["weekday", "weekend"]) {
    for (const dir of ["nb", "sb"]) {
      schedule[kind][dir].sort((a, b) => a[0] - b[0] || a[1].localeCompare(b[1]));
    }
  }

  if (!validateSchedule(schedule, station.id)) {
    throw new Error("Parsed GTFS schedule failed sanity validation");
  }
  return schedule;
}

function packRows(rows) {
  return rows.map(([m, t, c, d, dst]) => `${m}:${t}:${c}:${d}:${DEST_TO_CODE[dst] || "S"}`).join(",");
}

function unpackRows(str) {
  if (typeof str !== "string") return null;
  if (str === "") return [];
  const rows = [];
  for (const part of str.split(",")) {
    const [m, t, c, d, dc] = part.split(":");
    const dest = CODE_TO_DEST[dc];
    if (!dest) return null;
    rows.push([Number(m), t, c, Number(d), dest]);
  }
  return rows;
}

function packScheduleState(schedule, meta = {}) {
  const stationId = resolveStation(meta.stationId).id;
  if (!validateSchedule(schedule, stationId)) return null;
  const state = {
    v: 1,
    st: stationId,
    ok_at: Math.floor(meta.ok_at || 0),
    try_at: Math.floor(meta.try_at || 0),
    etag: meta.etag || "",
    lm: meta.lm || "",
    fs: schedule.feed_start,
    fe: schedule.feed_end,
    h: schedule.holidays,
    wn: packRows(schedule.weekday.nb),
    ws: packRows(schedule.weekday.sb),
    en: packRows(schedule.weekend.nb),
    es: packRows(schedule.weekend.sb),
  };
  if (new TextEncoder().encode(JSON.stringify(state)).length > GTFS_STATE_MAX_BYTES) {
    return null;
  }
  return state;
}

function unpackScheduleState(state, expectedStationId = DEFAULT_STATION_ID) {
  if (!state || typeof state !== "object" || state.v !== 1) return null;
  const stId = state.st ? String(state.st) : DEFAULT_STATION_ID;
  if (stId !== resolveStation(expectedStationId).id) return null;
  const wn = unpackRows(state.wn);
  const ws = unpackRows(state.ws);
  const en = unpackRows(state.en);
  const es = unpackRows(state.es);
  if (!wn || !ws || !en || !es) return null;
  const schedule = {
    feed_start: String(state.fs || ""),
    feed_end: String(state.fe || ""),
    holidays: Array.isArray(state.h) ? state.h.map(String) : [],
    weekday: { nb: wn, sb: ws },
    weekend: { nb: en, sb: es },
  };
  return validateSchedule(schedule, stId) ? schedule : null;
}

function shouldSyncGtfs(state, nowSec, todayYmd, stationId = DEFAULT_STATION_ID) {
  const stId = resolveStation(stationId).id;
  const cachedStation = state?.st ? String(state.st) : DEFAULT_STATION_ID;
  if (state && cachedStation !== stId) return true;
  const tryAt = Number(state?.try_at || 0);
  if (tryAt > 0 && nowSec - tryAt < GTFS_RETRY_BACKOFF_SEC) return false;
  const hasCached = Boolean(unpackScheduleState(state, stId));
  if (!hasCached) return true;
  const okAt = Number(state?.ok_at || 0);
  if (nowSec - okAt >= GTFS_REFRESH_SEC) return true;
  if (state?.fe && todayYmd >= String(state.fe)) return true;
  return false;
}

function mapWmoWeather(code, isDay) {
  const c = code == null ? Number.NaN : Number(code);
  if (c === 0) return { cond: "Clear", icon: isDay ? "sun" : "moon" };
  if (c === 1) return { cond: "Mostly Clear", icon: isDay ? "sun" : "moon" };
  if (c === 2) return { cond: "Partly Cloudy", icon: "partly_cloudy" };
  if (c === 3) return { cond: "Overcast", icon: "cloudy" };
  if (c === 45 || c === 48) return { cond: "Foggy", icon: "fog" };
  if (c >= 51 && c <= 55) return { cond: "Light Drizzle", icon: "rain" };
  if (c === 56 || c === 57) return { cond: "Freezing Rain", icon: "rain" };
  if (c === 61 || c === 80) return { cond: "Light Rain", icon: "rain" };
  if (c === 63 || c === 81) return { cond: "Rain", icon: "rain" };
  if (c === 65 || c === 82) return { cond: "Heavy Rain", icon: "rain" };
  if (c >= 95) return { cond: "Thunderstorm", icon: "rain" };
  return { cond: "Cloudy", icon: "cloudy" };
}

function fallbackWeather(fallbackLabel = "Sunnyvale, CA") {
  return {
    ok: false,
    icon: "cloudy",
    now: "--°",
    cond: "Weather Offline",
    high: "--°",
    low: "--°",
    rain: "--% rain",
    rain_warn: false,
    sun_line: fallbackLabel,
    parts: [
      { lbl: "Morning", t: "--°", peak: false },
      { lbl: "Midday", t: "--°", peak: false },
      { lbl: "Evening", t: "--°", peak: false },
    ],
  };
}

function parseOpenMeteo(rawOrObj, nowParts, fallbackLabel = "Sunnyvale, CA", use24h = false) {
  const data = typeof rawOrObj === "string" ? JSON.parse(rawOrObj) : rawOrObj;
  const cur = data?.current || {};
  const daily = data?.daily || {};
  const hourly = data?.hourly || {};

  const isDay = Number(cur.is_day ?? 1) === 1;
  const mapped = mapWmoWeather(cur.weather_code, isDay);
  const nowTemp = Number.isFinite(cur.temperature_2m) ? `${Math.round(cur.temperature_2m)}°` : "--°";
  const high = Number.isFinite(daily.temperature_2m_max?.[0]) ? `${Math.round(daily.temperature_2m_max[0])}°` : "--°";
  const low = Number.isFinite(daily.temperature_2m_min?.[0]) ? `${Math.round(daily.temperature_2m_min[0])}°` : "--°";
  const rainPct = Number.isFinite(daily.precipitation_probability_max?.[0])
    ? Math.round(daily.precipitation_probability_max[0])
    : 0;

  const todaySunsetIso = daily.sunset?.[0];
  const todaySunriseIso = daily.sunrise?.[0];
  const tomorrowSunriseIso = daily.sunrise?.[1] || todaySunriseIso;
  const sunsetFmt = formatLocalIsoTime(todaySunsetIso, use24h);
  const sunriseFmt = formatLocalIsoTime(tomorrowSunriseIso, use24h);
  const sunsetMin = localIsoMinutes(todaySunsetIso);
  let sunLine = sunsetFmt ? `Sunset ${sunsetFmt}` : fallbackLabel;
  if (sunsetMin != null && nowParts.minOfDay > sunsetMin && sunriseFmt) {
    sunLine = `Sunrise ${sunriseFmt}`;
  }

  const temps = hourly.temperature_2m || [];
  const rawParts = [
    { lbl: "Morning", val: temps[8] },
    { lbl: "Midday", val: temps[13] },
    { lbl: "Evening", val: temps[19] },
  ];
  const maxVal = Math.max(...rawParts.map((p) => (Number.isFinite(p.val) ? p.val : -999)));
  const parts = rawParts.map((p) => ({
    lbl: p.lbl,
    t: Number.isFinite(p.val) ? `${Math.round(p.val)}°` : "--°",
    peak: Number.isFinite(p.val) && p.val === maxVal,
  }));

  return {
    ok: true,
    icon: mapped.icon,
    now: nowTemp,
    cond: mapped.cond,
    high,
    low,
    rain: `${rainPct}% rain`,
    rain_warn: rainPct >= 30,
    sun_line: sunLine,
    parts,
  };
}

async function fetchWithTimeout(url, headers, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error("timeout")), timeoutMs);
  try {
    const res = await fetch(url, { method: "GET", headers, signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

async function fetchGtfsWithTimeout(url, prevState, hasCached, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error("timeout")), timeoutMs);
  const headers = { "User-Agent": "caltrain-sunnyvale/1.0" };
  if (hasCached && prevState?.etag) headers["If-None-Match"] = prevState.etag;
  if (hasCached && prevState?.lm) headers["If-Modified-Since"] = prevState.lm;
  try {
    const res = await fetch(url, { method: "GET", headers, signal: controller.signal });
    if (res.status === 304) return { status: 304 };
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const bytes = new Uint8Array(await res.arrayBuffer());
    return {
      status: 200,
      bytes,
      etag: res.headers?.get?.("etag") || "",
      lm: res.headers?.get?.("last-modified") || "",
    };
  } finally {
    clearTimeout(timer);
  }
}

async function run(input) {
  const nowDate = new Date();
  const nowMs = nowDate.getTime();
  const nowSec = Math.floor(nowMs / 1000);
  const nowParts = getPacificParts(nowDate);
  const fields = input?.trmnl?.plugin_settings?.custom_fields_values || {};

  const station = resolveStation(fields.station);
  const theme =
    String(fields.theme || "")
      .trim()
      .toLowerCase() === "light"
      ? "light"
      : "dark";
  const use24h =
    String(fields.time_format || "")
      .trim()
      .toLowerCase() === "24h";
  const tempUnit =
    String(fields.temp_unit || "")
      .trim()
      .toLowerCase() === "celsius"
      ? "celsius"
      : "fahrenheit";
  const wxLoc = parseWeatherLocation(fields.weather_location, station);
  const apiKey = String(fields.api_key || "").trim();

  const emptySchedule = {
    feed_start: "",
    feed_end: "",
    holidays: [],
    weekday: { nb: [], sb: [] },
    weekend: { nb: [], sb: [] },
  };
  const prevState = input?.trmnl?.state && typeof input.trmnl.state === "object" ? input.trmnl.state : null;
  const cachedSchedule = unpackScheduleState(prevState, station.id);
  let activeSchedule = cachedSchedule || (station.id === DEFAULT_STATION_ID ? SCHEDULE : emptySchedule);
  let nextState = cachedSchedule ? prevState : null;

  const needGtfsSync = shouldSyncGtfs(prevState, nowSec, nowParts.yyyymmdd, station.id);
  const hasPolledWx = Boolean(input?.current && input?.daily);

  const jobs = [];
  if (!hasPolledWx) {
    jobs.push({
      kind: "wx",
      promise: fetchWithTimeout(
        buildOpenMeteoUrl(wxLoc, tempUnit),
        { Accept: "application/json", "User-Agent": "caltrain-sunnyvale/1.0" },
        2500
      ),
    });
  }
  if (apiKey) {
    const h511 = { Accept: "application/json", "Accept-Encoding": "gzip" };
    const stopBase = `https://api.511.org/transit/StopMonitoring?api_key=${encodeURIComponent(apiKey)}&agency=CT&format=json`;
    const alertUrl = `https://api.511.org/transit/servicealerts?api_key=${encodeURIComponent(apiKey)}&agency=CT&format=json`;
    if (station.id !== "san_francisco") {
      jobs.push({
        kind: "nb",
        promise: fetchWithTimeout(`${stopBase}&stopCode=${station.nb}`, h511, 3000),
      });
    }
    if (station.id !== "gilroy") {
      jobs.push({
        kind: "sb",
        promise: fetchWithTimeout(`${stopBase}&stopCode=${station.sb}`, h511, 3000),
      });
    }
    jobs.push({
      kind: "alerts",
      promise: fetchWithTimeout(alertUrl, h511, 2500),
    });
  }
  if (needGtfsSync) {
    jobs.push({
      kind: "gtfs",
      promise: fetchGtfsWithTimeout(CALTRAIN_GTFS_URL, prevState, Boolean(cachedSchedule), 2500),
    });
  }

  const settled = await Promise.allSettled(jobs.map((j) => j.promise));
  const results = new Map();
  jobs.forEach((job, idx) => {
    results.set(job.kind, settled[idx]);
  });

  // 1. Update cached GTFS schedule first so live train metadata + fallback use the latest timetable
  let gtfsCache = cachedSchedule ? "warm" : "static";
  if (needGtfsSync) {
    const gtfsRes = results.get("gtfs");
    if (gtfsRes?.status === "fulfilled") {
      if (gtfsRes.value?.status === 304 && cachedSchedule) {
        nextState = { ...prevState, ok_at: nowSec, try_at: nowSec };
        gtfsCache = "304";
      } else if (gtfsRes.value?.status === 200 && gtfsRes.value.bytes) {
        try {
          const parsed = await parseCaltrainGtfsZip(gtfsRes.value.bytes, nowParts.yyyymmdd, station.id);
          const packed = packScheduleState(parsed, {
            stationId: station.id,
            ok_at: nowSec,
            try_at: nowSec,
            etag: gtfsRes.value.etag,
            lm: gtfsRes.value.lm,
          });
          if (packed) {
            activeSchedule = parsed;
            nextState = packed;
            gtfsCache = "synced";
          } else {
            nextState = cachedSchedule ? { ...prevState, try_at: nowSec } : { v: 1, st: station.id, try_at: nowSec };
          }
        } catch {
          nextState = cachedSchedule ? { ...prevState, try_at: nowSec } : { v: 1, st: station.id, try_at: nowSec };
        }
      } else {
        nextState = cachedSchedule ? { ...prevState, try_at: nowSec } : { v: 1, st: station.id, try_at: nowSec };
      }
    } else {
      nextState = cachedSchedule ? { ...prevState, try_at: nowSec } : { v: 1, st: station.id, try_at: nowSec };
    }
  }

  const trainMeta = buildTrainMeta(activeSchedule);

  // 2. Parse weather (from TRMNL polled input if configured, else fetched directly)
  let wx = fallbackWeather(wxLoc.fallbackLabel);
  if (hasPolledWx) {
    try {
      wx = parseOpenMeteo(input, nowParts, wxLoc.fallbackLabel, use24h);
    } catch {
      wx = fallbackWeather(wxLoc.fallbackLabel);
    }
  } else {
    const wxRes = results.get("wx");
    if (wxRes?.status === "fulfilled") {
      try {
        wx = parseOpenMeteo(wxRes.value, nowParts, wxLoc.fallbackLabel, use24h);
      } catch {
        wx = fallbackWeather(wxLoc.fallbackLabel);
      }
    }
  }

  // 3. Parse live 511 StopMonitoring + Service Alerts
  let nbLive = null;
  let sbLive = null;
  let liveOkCount = 0;
  let alert = { active: false, level: null, badge: "", text: "" };

  if (apiKey) {
    const nbRes = results.get("nb");
    if (nbRes?.status === "fulfilled") {
      try {
        nbLive = parseStopMonitoring(nbRes.value, "nb", nowMs, trainMeta, use24h);
        if (nbLive.length > 0) liveOkCount += 1;
      } catch {
        nbLive = null;
      }
    }
    const sbRes = results.get("sb");
    if (sbRes?.status === "fulfilled") {
      try {
        sbLive = parseStopMonitoring(sbRes.value, "sb", nowMs, trainMeta, use24h);
        if (sbLive.length > 0) liveOkCount += 1;
      } catch {
        sbLive = null;
      }
    }
    const alertRes = results.get("alerts");
    if (alertRes?.status === "fulfilled") {
      try {
        alert = parseServiceAlerts(alertRes.value, nowMs, station);
      } catch {
        alert = { active: false, level: null, badge: "", text: "" };
      }
    }
  }

  // Synthesize a disruption/suspension alert if live 511 reports all upcoming trips canceled
  const allLive = [...(nbLive || []), ...(sbLive || [])];
  if (!alert.active && allLive.length > 0 && allLive.every((r) => r.canceled)) {
    alert = {
      active: true,
      level: "suspended",
      badge: "SERVICE SUSPENDED",
      text: "Upcoming Caltrain departures are canceled — check caltrain.com",
    };
  }

  const source = liveOkCount > 0 ? "live" : "schedule";
  const asOf = timeParts(nowParts.minOfDay, use24h).full;

  const out = {
    station: station.name,
    zone: station.zone,
    theme,
    source,
    gtfs_cache: gtfsCache,
    status_label: source === "live" ? `Live · ${asOf}` : `OFFLINE · SCHED ${asOf}`,
    alert,
    wx,
    nb: cleanRows(mergeWithSchedule(nbLive, "nb", nowDate, activeSchedule, use24h)),
    sb: cleanRows(mergeWithSchedule(sbLive, "sb", nowDate, activeSchedule, use24h)),
  };
  if (nextState) out.trmnl_state = nextState;
  return out;
}
