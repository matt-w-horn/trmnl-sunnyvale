// TRMNL Serverless (Node v20) transform for Sunnyvale Caltrain (MTA Enamel).
// Strategy: Polling (leave Polling URL blank). Runs inside TRMNL's free VM with outbound fetch().
// Fetches live 511 SF Bay StopMonitoring (70221 NB, 70222 SB) when api_key is configured,
// and falls back seamlessly to Sunnyvale's embedded 2026-2027 GTFS schedule on any error, timeout, or blank key.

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

function formatTime12(totalMinutes, withAmPm = false) {
  const norm = ((Math.round(totalMinutes) % 1440) + 1440) % 1440;
  const h24 = Math.floor(norm / 60);
  const m = norm % 60;
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  const mm = String(m).padStart(2, "0");
  return withAmPm ? `${h12}:${mm} ${h24 < 12 ? "AM" : "PM"}` : `${h12}:${mm}`;
}

function classifyService(lineRef, trainNumber) {
  const lr = String(lineRef || "").toLowerCase();
  const tn = String(trainNumber || "").trim();
  if (lr.includes("express") || /^5\d{2}$/.test(tn)) return { type: "express", label: "Express", badge: "5" };
  if (lr.includes("limited") || /^4\d{2}$/.test(tn)) return { type: "limited", label: "Limited", badge: "4" };
  return { type: "local", label: "Local", badge: "1" };
}

function classifyCode(code) {
  if (code === "E") return { type: "express", label: "Express", badge: "5" };
  if (code === "L") return { type: "limited", label: "Limited", badge: "4" };
  return { type: "local", label: "Local", badge: "1" };
}

function parseDestTag(destinationName, direction, metaDest) {
  const dn = String(destinationName || "").toLowerCase();
  if (metaDest === "Nonstop") return "Nonstop";
  if (dn.includes("tamien")) return "Tamien";
  if (dn.includes("gilroy")) return "Gilroy";
  return metaDest || (direction === "nb" ? "SF" : "SJ");
}

function buildSubEnamel({ dur, arrMin, dest, delay, canceled }) {
  if (canceled) return "Canceled";
  const delayTag = delay >= 3 ? ` +${delay}m` : "";
  const durStr = dur ? `${dur}m` : "";
  const arrStr = arrMin != null ? `arr ${formatTime12(arrMin)}` : "";
  if (dest === "Nonstop") return durStr ? `${durStr} · Nonstop${delayTag}` : `Nonstop${delayTag}`;
  if (dest === "Tamien" || dest === "Gilroy") return durStr ? `${durStr} · ${dest}${delayTag}` : `${dest}${delayTag}`;
  return [durStr, delayTag ? `late${delayTag}` : arrStr].filter(Boolean).join(" · ");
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

    rows.push({
      train: train || svc.badge,
      type: svc.type,
      svc_title: train ? `${svc.label} ${train}` : svc.label,
      dep: formatTime12(depParts.minOfDay),
      delay,
      canceled,
      live: true,
      sub_enamel: buildSubEnamel({ dur, arrMin: depParts.minOfDay + dur, dest, delay, canceled }),
      epoch_ms: depMs,
    });
  }
  rows.sort((a, b) => a.epoch_ms - b.epoch_ms);
  return rows;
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
      candidates.push({
        train,
        type: svc.type,
        svc_title: `${svc.label} ${train}`,
        dep: formatTime12(depMin),
        delay: 0,
        canceled: false,
        live: false,
        sub_enamel: buildSubEnamel({ dur, arrMin: depMin + dur, dest, delay: 0, canceled: false }),
        mins_away: deltaMin,
        epoch_ms: nowMs + deltaMin * 60000,
      });
    }
  }

  candidates.sort((a, b) => a.mins_away - b.mins_away);
  const out = [];
  const seen = new Set();
  for (const item of candidates) {
    const k = `${item.train}:${item.dep}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(item);
    if (out.length >= count) break;
  }
  return out;
}

function getCadenceFooter(nowDate) {
  const parts = getPacificParts(nowDate);
  if (isWeekendSchedule(parts)) return "Weekend hourly  NB :01 :31 · SB :29 :59";
  if ((parts.hour >= 6 && parts.hour < 10) || (parts.hour >= 15 && parts.hour < 19)) {
    return "NB :12 :32 :42 :57 · SB :09 :28 :43 :58";
  }
  return "Off-peak  NB :12 :42 · SB :28 :58";
}

async function fetch511Stop(apiKey, stopCode, timeoutMs) {
  const url = `https://api.511.org/transit/StopMonitoring?api_key=${encodeURIComponent(apiKey)}&agency=CT&stopCode=${stopCode}&format=json`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error("511 timeout")), timeoutMs);
  try {
    const res = await fetch(url, {
      method: "GET",
      headers: { Accept: "application/json", "Accept-Encoding": "gzip" },
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`511 HTTP ${res.status}`);
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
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
    if (merged.some((m) => m.train === item.train && m.dep === item.dep)) continue;
    merged.push(item);
  }
  return merged.slice(0, 4);
}

function cleanRows(list) {
  return list.map(({ epoch_ms, mins_away, ...rest }) => rest);
}

async function run(input) {
  const nowDate = new Date();
  const nowMs = nowDate.getTime();
  const nowParts = getPacificParts(nowDate);
  const fields = input?.trmnl?.plugin_settings?.custom_fields_values || {};
  const apiKey = String(fields.api_key || "").trim();

  let nbLive = null;
  let sbLive = null;
  let liveOkCount = 0;

  if (apiKey) {
    const [nbRes, sbRes] = await Promise.allSettled([
      fetch511Stop(apiKey, SUNNYVALE_STOPS.nb, 3000),
      fetch511Stop(apiKey, SUNNYVALE_STOPS.sb, 3000),
    ]);
    if (nbRes.status === "fulfilled") {
      try {
        nbLive = parseStopMonitoring(nbRes.value, "nb", nowMs);
        if (nbLive.length > 0) liveOkCount += 1;
      } catch {
        nbLive = null;
      }
    }
    if (sbRes.status === "fulfilled") {
      try {
        sbLive = parseStopMonitoring(sbRes.value, "sb", nowMs);
        if (sbLive.length > 0) liveOkCount += 1;
      } catch {
        sbLive = null;
      }
    }
  }

  const source = liveOkCount > 0 ? "live" : "schedule";
  const asOf = formatTime12(nowParts.minOfDay, true);

  return {
    station: "Sunnyvale",
    zone: "Zone 3",
    source,
    status_label: source === "live" ? `Live · ${asOf}` : `Sched · ${asOf}`,
    cadence_footer: getCadenceFooter(nowDate),
    nb: cleanRows(mergeWithSchedule(nbLive, "nb", nowDate)),
    sb: cleanRows(mergeWithSchedule(sbLive, "sb", nowDate)),
  };
}
