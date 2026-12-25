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

const SUNNYVALE_STOPS = { nb: "70221", sb: "70222" };
const OPEN_METEO_URL =
  "https://api.open-meteo.com/v1/forecast" +
  "?latitude=37.3785&longitude=-122.0311" +
  "&current=temperature_2m,weather_code,is_day" +
  "&hourly=temperature_2m" +
  "&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max,sunset,sunrise" +
  "&temperature_unit=fahrenheit&timezone=America%2FLos_Angeles&forecast_days=2";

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

const TRAIN_META = (() => {
  const map = new Map();
  for (const kind of ["weekday", "weekend"]) {
    for (const dir of ["nb", "sb"]) {
      for (const [dep, train, code, dur, dest] of SCHEDULE[kind][dir]) {
        map.set(`${dir}:${train}`, { dep, code, dur, dest });
      }
    }
  }
  return map;
})();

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

function isWeekendSchedule(parts) {
  if (parts.weekday === "Sat" || parts.weekday === "Sun") return true;
  if (SCHEDULE.holidays.includes(parts.yyyymmdd)) return true;
  return isCaltrainHoliday(parts.month, parts.day, parts.weekday);
}

function timeParts12(totalMinutes) {
  const norm = ((Math.round(totalMinutes) % 1440) + 1440) % 1440;
  const h24 = Math.floor(norm / 60);
  const m = norm % 60;
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  const mm = String(m).padStart(2, "0");
  const mer = h24 < 12 ? "AM" : "PM";
  const ap = h24 < 12 ? "a" : "p";
  return { hm: `${h12}:${mm}`, mer, short: `${h12}:${mm}${ap}`, full: `${h12}:${mm} ${mer}` };
}

function formatLocalIsoTime(isoLocal) {
  const m = String(isoLocal || "").match(/T(\d{2}):(\d{2})/);
  if (!m) return "";
  return timeParts12(Number(m[1]) * 60 + Number(m[2])).short;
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

function parseStopMonitoring(rawText, direction, nowMs) {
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
    const meta = TRAIN_META.get(`${direction}:${train}`);
    const depParts = getPacificParts(new Date(depMs));
    const tp = timeParts12(depParts.minOfDay);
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

function parseServiceAlerts(rawText, nowMs) {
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

    // Filter out alerts scoped solely to other stations (e.g. San Mateo 70091 elevator)
    const informed = a.InformedEntities || a.informed_entity || [];
    if (Array.isArray(informed) && informed.length > 0) {
      const affectsSunnyvale = informed.some((ie) => {
        const sid = String(ie?.StopId || ie?.stop_id || "").trim();
        if (!sid) return true; // agency-wide or route-wide
        return sid === "70221" || sid === "70222" || /sunnyvale|svl/i.test(sid);
      });
      if (!affectsSunnyvale) continue;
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

function getScheduledDepartures(direction, nowDate, count, excludeTrains) {
  const nowParts = getPacificParts(nowDate);
  const nowMs = nowDate.getTime();
  const candidates = [];

  for (const dayOffset of [-1, 0, 1]) {
    const refParts = getPacificParts(new Date(nowMs + dayOffset * 86400000));
    const table = isWeekendSchedule(refParts) ? SCHEDULE.weekend[direction] : SCHEDULE.weekday[direction];
    for (const [depMin, train, code, dur, dest] of table) {
      const deltaMin = dayOffset * 1440 + depMin - nowParts.minOfDay;
      if (deltaMin < 0) continue;
      if (dayOffset === -1 && depMin < 1440) continue;
      if (dayOffset === 0 && excludeTrains.has(train)) continue;

      const svc = classifyCode(code);
      const tp = timeParts12(depMin);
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

function mergeWithSchedule(liveRows, direction, nowDate) {
  const nowMs = nowDate.getTime();
  const base = Array.isArray(liveRows) ? liveRows.slice(0, 4) : [];
  if (base.length >= 4) return base;
  const exclude = new Set(base.map((r) => r.train));
  const fill = getScheduledDepartures(direction, nowDate, 4, exclude);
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

function fallbackWeather() {
  return {
    ok: false,
    icon: "cloudy",
    now: "--°",
    cond: "Weather Offline",
    high: "--°",
    low: "--°",
    rain: "--% rain",
    rain_warn: false,
    sun_line: "Sunnyvale, CA",
    parts: [
      { lbl: "Morning", t: "--°", peak: false },
      { lbl: "Midday", t: "--°", peak: false },
      { lbl: "Evening", t: "--°", peak: false },
    ],
  };
}

function parseOpenMeteo(rawText, nowParts) {
  const data = JSON.parse(rawText);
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
  const sunsetFmt = formatLocalIsoTime(todaySunsetIso);
  const sunriseFmt = formatLocalIsoTime(tomorrowSunriseIso);
  const sunsetMin = localIsoMinutes(todaySunsetIso);
  let sunLine = sunsetFmt ? `Sunset ${sunsetFmt}` : "Sunnyvale, CA";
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

async function run(input) {
  const nowDate = new Date();
  const nowMs = nowDate.getTime();
  const nowParts = getPacificParts(nowDate);
  const fields = input?.trmnl?.plugin_settings?.custom_fields_values || {};
  const apiKey = String(fields.api_key || "").trim();

  const tasks = [
    fetchWithTimeout(OPEN_METEO_URL, { Accept: "application/json", "User-Agent": "caltrain-sunnyvale/1.0" }, 2500),
  ];
  if (apiKey) {
    const h511 = { Accept: "application/json", "Accept-Encoding": "gzip" };
    const stopBase = `https://api.511.org/transit/StopMonitoring?api_key=${encodeURIComponent(apiKey)}&agency=CT&format=json`;
    const alertUrl = `https://api.511.org/transit/servicealerts?api_key=${encodeURIComponent(apiKey)}&agency=CT&format=json`;
    tasks.push(fetchWithTimeout(`${stopBase}&stopCode=${SUNNYVALE_STOPS.nb}`, h511, 3000));
    tasks.push(fetchWithTimeout(`${stopBase}&stopCode=${SUNNYVALE_STOPS.sb}`, h511, 3000));
    tasks.push(fetchWithTimeout(alertUrl, h511, 2500));
  }

  const settled = await Promise.allSettled(tasks);

  let wx = fallbackWeather();
  if (settled[0]?.status === "fulfilled") {
    try {
      wx = parseOpenMeteo(settled[0].value, nowParts);
    } catch {
      wx = fallbackWeather();
    }
  }

  let nbLive = null;
  let sbLive = null;
  let liveOkCount = 0;
  let alert = { active: false, level: null, badge: "", text: "" };

  if (apiKey) {
    if (settled[1]?.status === "fulfilled") {
      try {
        nbLive = parseStopMonitoring(settled[1].value, "nb", nowMs);
        if (nbLive.length > 0) liveOkCount += 1;
      } catch {
        nbLive = null;
      }
    }
    if (settled[2]?.status === "fulfilled") {
      try {
        sbLive = parseStopMonitoring(settled[2].value, "sb", nowMs);
        if (sbLive.length > 0) liveOkCount += 1;
      } catch {
        sbLive = null;
      }
    }
    if (settled[3]?.status === "fulfilled") {
      try {
        alert = parseServiceAlerts(settled[3].value, nowMs);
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
  const asOf = timeParts12(nowParts.minOfDay).full;

  return {
    station: "Sunnyvale",
    zone: "Zone 3",
    source,
    status_label: source === "live" ? `Live · ${asOf}` : `OFFLINE · SCHED ${asOf}`,
    alert,
    wx,
    nb: cleanRows(mergeWithSchedule(nbLive, "nb", nowDate)),
    sb: cleanRows(mergeWithSchedule(sbLive, "sb", nowDate)),
  };
}
