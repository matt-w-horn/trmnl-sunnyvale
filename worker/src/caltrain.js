import { SCHEDULE } from "./schedule.js";

export const SUNNYVALE_STOPS = {
  nb: "70221",
  sb: "70222",
};

const OPEN_METEO_URL =
  "https://api.open-meteo.com/v1/forecast" +
  "?latitude=37.3785&longitude=-122.0311" +
  "&current=temperature_2m,weather_code,is_day" +
  "&hourly=temperature_2m" +
  "&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max,sunset,sunrise" +
  "&temperature_unit=fahrenheit&timezone=America%2FLos_Angeles&forecast_days=2";

const PACIFIC_TZ = "America/Los_Angeles";
const RAIL_X_START = 48;
const RAIL_X_END = 712;
const RAIL_SPAN_MIN = 60;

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

const DEFAULT_TRAIN_META = buildTrainMeta(SCHEDULE);

export function stripBom(text) {
  if (typeof text !== "string") return "";
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

export function getPacificParts(date) {
  const d = date instanceof Date ? date : new Date(date);
  const parts = {};
  for (const p of PACIFIC_FMT.formatToParts(d)) {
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

export function isCaltrainHoliday(month, day, weekday) {
  if (month === 1 && day === 1) return true; // New Year's Day
  if (month === 7 && day === 4) return true; // Independence Day
  if (month === 12 && day === 25) return true; // Christmas Day
  if (month === 5 && weekday === "Mon" && day >= 25) return true; // Memorial Day (last Mon of May)
  if (month === 9 && weekday === "Mon" && day <= 7) return true; // Labor Day (1st Mon of Sep)
  if (month === 11 && weekday === "Thu" && day >= 22 && day <= 28) return true; // Thanksgiving (4th Thu of Nov)
  return false;
}

export function isWeekendSchedule(parts, schedule = SCHEDULE) {
  if (parts.weekday === "Sat" || parts.weekday === "Sun") return true;
  if (schedule.holidays.includes(parts.yyyymmdd)) return true;
  return isCaltrainHoliday(parts.month, parts.day, parts.weekday);
}

export function formatTime12(totalMinutes, withAmPm = false) {
  const norm = ((Math.round(totalMinutes) % 1440) + 1440) % 1440;
  const h24 = Math.floor(norm / 60);
  const m = norm % 60;
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  const mm = String(m).padStart(2, "0");
  if (!withAmPm) return `${h12}:${mm}`;
  return `${h12}:${mm} ${h24 < 12 ? "AM" : "PM"}`;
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

export function classifyService(lineRef, trainNumber) {
  const lr = String(lineRef || "").toLowerCase();
  const tn = String(trainNumber || "").trim();
  if (lr.includes("express") || /^5\d{2}$/.test(tn)) {
    return { type: "express", label: "Express", badge: "5" };
  }
  if (lr.includes("limited") || /^4\d{2}$/.test(tn)) {
    return { type: "limited", label: "Limited", badge: "4" };
  }
  return { type: "local", label: "Local", badge: "1" };
}

function shortServiceLabel(type) {
  if (type === "express") return "Exp";
  if (type === "limited") return "Lim";
  return "Loc";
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
  if (metaDest) return metaDest;
  return direction === "nb" ? "SF" : "SJ";
}

function buildDetailStrings({ direction, svc, train, dur, arrMin, dest, delay, canceled }) {
  const svcTitle = train ? `${svc.label} ${train}` : svc.label;
  const shortSvc = shortServiceLabel(svc.type);

  if (canceled) {
    return {
      sub_enamel: "Canceled",
      sub_rail: "Canceled",
      hero_sub: `${svcTitle} · Canceled`,
      follow_lbl: train ? `${shortSvc} ${train} Canc` : `${shortSvc} Canc`,
    };
  }

  const delayTag = delay >= 3 ? ` +${delay}m` : "";
  const durStr = dur ? `${dur}m` : "";
  const arrStr = arrMin != null ? `arr ${formatTime12(arrMin)}` : "";

  let subEnamel = "";
  let subRail = "";
  let heroSub = "";

  if (dest === "Nonstop") {
    subEnamel = durStr ? `${durStr} · Nonstop${delayTag}` : `Nonstop${delayTag}`;
    subRail = `Nonstop${delayTag}`;
    heroSub = delay >= 3 ? `${svcTitle} · late +${delay}m` : `${svcTitle} · ${durStr} Nonstop`;
  } else if (dest === "Tamien" || dest === "Gilroy") {
    subEnamel = durStr ? `${durStr} · ${dest}${delayTag}` : `${dest}${delayTag}`;
    subRail = `${dest}${delayTag}`;
    heroSub = delay >= 3 ? `${svcTitle} · late +${delay}m` : `${svcTitle} · ${durStr} · ${dest}`;
  } else {
    subEnamel = [durStr, delayTag ? `late${delayTag}` : arrStr].filter(Boolean).join(" · ");
    subRail = delayTag
      ? `${durStr}${delayTag}`.trim()
      : durStr || (direction === "nb" ? "SF" : "SJ");
    const toLbl = direction === "nb" ? "to SF" : "to SJ";
    heroSub = delay >= 3 ? `${svcTitle} · late +${delay}m` : `${svcTitle} · ${durStr} ${toLbl}`;
  }

  const followLbl =
    delay >= 3 ? (train ? `${shortSvc} ${train} +${delay}m` : `${shortSvc} +${delay}m`) : svcTitle;

  return {
    sub_enamel: subEnamel,
    sub_rail: subRail,
    hero_sub: heroSub,
    follow_lbl: followLbl,
  };
}

export function parseStopMonitoring(rawText, direction, nowMs, trainMeta = DEFAULT_TRAIN_META) {
  const clean = stripBom(rawText).trim();
  if (!clean) throw new Error("Empty 511 response");
  const json = JSON.parse(clean);
  const delivery = json?.ServiceDelivery || json?.Siri?.ServiceDelivery;
  if (!delivery || !delivery.StopMonitoringDelivery) {
    throw new Error("Missing StopMonitoringDelivery in 511 response");
  }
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

    const train = String(
      mvj?.FramedVehicleJourneyRef?.DatedVehicleJourneyRef || mvj?.VehicleRef || ""
    ).trim();

    const aimedIso = mc.AimedDepartureTime || mc.AimedArrivalTime;
    const expectedIso = mc.ExpectedDepartureTime || mc.ExpectedArrivalTime || aimedIso;
    if (!expectedIso) continue;

    const depMs = Date.parse(expectedIso);
    if (!Number.isFinite(depMs)) continue;

    // Ignore trains that already departed more than 60s ago.
    if (depMs < nowMs - 60_000) continue;

    const aimedMs = aimedIso ? Date.parse(aimedIso) : depMs;
    const rawDelayMin = Number.isFinite(aimedMs) ? Math.round((depMs - aimedMs) / 60_000) : 0;
    // Ignore normal ~30-60s station dwell jitter so on-time trains stay clean.
    const delay = rawDelayMin >= 3 ? rawDelayMin : 0;

    const depStatus = String(mc.DepartureStatus || mc.ArrivalStatus || "").toLowerCase();
    const canceled = depStatus.includes("cancel");

    const dedupKey = train || String(Math.round(depMs / 60_000));
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);

    const svc = classifyService(mvj.LineRef || mvj.PublishedLineName, train);
    const meta = trainMeta.get(`${direction}:${train}`);
    const depParts = getPacificParts(new Date(depMs));
    const depMinOfDay = depParts.minOfDay;
    const tp = timeParts12(depMinOfDay);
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
    const arrMin = depMinOfDay + dur;
    const dest = parseDestTag(mvj.DestinationName, direction, meta?.dest);
    const minsAway = Math.max(0, Math.round((depMs - nowMs) / 60_000));
    const details = buildDetailStrings({
      direction,
      svc,
      train,
      dur,
      arrMin,
      dest,
      delay,
      canceled,
    });

    rows.push({
      train: train || svc.badge,
      type: svc.type,
      label: svc.label,
      badge: svc.badge,
      svc_title: train ? `${svc.label} ${train}` : svc.label,
      dep: tp.hm,
      mer: tp.mer,
      dep_short: tp.short,
      dur: `${dur}m`,
      arr: formatTime12(arrMin),
      dest,
      delay,
      canceled,
      live: true,
      mins_away: minsAway,
      epoch_ms: depMs,
      ...details,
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

export function parseServiceAlerts(rawText, nowMs = Date.now()) {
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

    const informed = a.InformedEntities || a.informed_entity || [];
    if (Array.isArray(informed) && informed.length > 0) {
      const affectsSunnyvale = informed.some((ie) => {
        const sid = String(ie?.StopId || ie?.stop_id || "").trim();
        if (!sid) return true;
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

export function fallbackWeather() {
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

export function parseOpenMeteo(rawText, nowParts) {
  const data = JSON.parse(rawText);
  const cur = data?.current || {};
  const daily = data?.daily || {};
  const hourly = data?.hourly || {};

  const isDay = Number(cur.is_day ?? 1) === 1;
  const mapped = mapWmoWeather(cur.weather_code, isDay);
  const nowTemp = Number.isFinite(cur.temperature_2m)
    ? `${Math.round(cur.temperature_2m)}°`
    : "--°";
  const high = Number.isFinite(daily.temperature_2m_max?.[0])
    ? `${Math.round(daily.temperature_2m_max[0])}°`
    : "--°";
  const low = Number.isFinite(daily.temperature_2m_min?.[0])
    ? `${Math.round(daily.temperature_2m_min[0])}°`
    : "--°";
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

export function getScheduledDepartures(
  direction,
  nowDate,
  count = 4,
  excludeTrains = new Set(),
  schedule = SCHEDULE
) {
  const now = nowDate instanceof Date ? nowDate : new Date(nowDate);
  const nowParts = getPacificParts(now);
  const nowMs = now.getTime();
  const candidates = [];

  // Check yesterday's late post-midnight trips (>= 1440), today's trips, and tomorrow's early trips.
  for (const dayOffset of [-1, 0, 1]) {
    const refDate = new Date(nowMs + dayOffset * 86_400_000);
    const refParts = getPacificParts(refDate);
    const table = isWeekendSchedule(refParts, schedule)
      ? schedule.weekend[direction]
      : schedule.weekday[direction];

    for (const [depMin, train, code, dur, dest] of table) {
      const deltaMin = dayOffset * 1440 + depMin - nowParts.minOfDay;
      if (deltaMin < 0) continue;
      if (dayOffset === -1 && depMin < 1440) continue;
      if (dayOffset === 0 && excludeTrains.has(train)) continue;

      const svc = classifyCode(code);
      const tp = timeParts12(depMin);
      const arrMin = depMin + dur;
      const details = buildDetailStrings({
        direction,
        svc,
        train,
        dur,
        arrMin,
        dest,
        delay: 0,
        canceled: false,
      });

      candidates.push({
        train,
        type: svc.type,
        label: svc.label,
        badge: svc.badge,
        svc_title: `${svc.label} ${train}`,
        dep: tp.hm,
        mer: tp.mer,
        dep_short: tp.short,
        dur: `${dur}m`,
        arr: formatTime12(arrMin),
        dest,
        delay: 0,
        canceled: false,
        live: false,
        mins_away: deltaMin,
        epoch_ms: nowMs + deltaMin * 60_000,
        ...details,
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

export function computeRail(nbList, sbList, nowDate) {
  const nowParts = getPacificParts(nowDate);
  const ticks = [0, 15, 30, 45, 60].map((offset, idx) => ({
    label: formatTime12(nowParts.minOfDay + offset),
    x: Math.round(RAIL_X_START + (offset / RAIL_SPAN_MIN) * (RAIL_X_END - RAIL_X_START)),
    anchor: idx === 4 ? "end" : "middle",
  }));

  function project(list) {
    const pts = [];
    let lastLabelX = -1000;
    for (const item of list) {
      if (item.canceled) continue;
      if (item.mins_away < 0 || item.mins_away > RAIL_SPAN_MIN) continue;
      const x = Math.round(
        RAIL_X_START + (item.mins_away / RAIL_SPAN_MIN) * (RAIL_X_END - RAIL_X_START)
      );
      const show_label = x - lastLabelX >= 58 && x <= RAIL_X_END - 36;
      if (show_label) lastLabelX = x;
      pts.push({
        x,
        dep: item.dep,
        type: item.type,
        show_label,
      });
    }
    return pts;
  }

  return {
    ticks,
    nb: project(nbList),
    sb: project(sbList),
  };
}

/**
 * Computes optimal TRMNL Redirect `refresh_rate` (seconds) to wake ~60s after the next train
 * (or 5-minute peak NB/SB departure cluster) clears Sunnyvale, debounced to >= 10 minutes
 * and sleeping overnight until 30 minutes before morning service starts.
 */
export function computeNextRefreshSeconds(
  nowDate,
  nbList,
  sbList,
  {
    debounceSec = 600,
    clusterSec = 300,
    postDepartBufferSec = 60,
    preServiceLeadSec = 1800,
    maxSleepSec = 14400,
  } = {}
) {
  const nowMs = (nowDate instanceof Date ? nowDate : new Date(nowDate)).getTime();
  const upcoming = [...(nbList || []), ...(sbList || [])]
    .filter((t) => !t.canceled && Number.isFinite(t.epoch_ms) && t.epoch_ms > nowMs)
    .map((t) => t.epoch_ms)
    .sort((a, b) => a - b);

  if (upcoming.length === 0) return debounceSec;

  const firstSec = Math.round((upcoming[0] - nowMs) / 1000);

  // Overnight service gap (> 60m until first morning train): wake 30m before first train.
  if (firstSec > 3600) {
    return Math.max(debounceSec, Math.min(maxSleepSec, firstSec - preServiceLeadSec));
  }

  // Coalesce tightly paired NB/SB departures (within clusterSec) into one post-cluster wake.
  let clusterEndMs = upcoming[0];
  for (let i = 1; i < upcoming.length; i++) {
    if (upcoming[i] - clusterEndMs <= clusterSec * 1000) {
      clusterEndMs = upcoming[i];
    } else {
      break;
    }
  }

  const targetSec = Math.round((clusterEndMs - nowMs) / 1000) + postDepartBufferSec;
  return Math.max(debounceSec, Math.min(maxSleepSec, targetSec));
}

/**
 * Decides whether a 5-minute cron tick should POST a webhook update to TRMNL.
 * Pushes right after a scheduled Sunnyvale departure (within a 5m post-departure window)
 * or during the morning wake-up window (30m before first train), avoiding unnecessary
 * overnight refreshes while keeping updates aligned to actual train departures.
 */
export function shouldPushWebhook(nowDate, { windowMin = 5, schedule = SCHEDULE } = {}) {
  const now = nowDate instanceof Date ? nowDate : new Date(nowDate);
  const parts = getPacificParts(now);
  const tableKey = isWeekendSchedule(parts, schedule) ? "weekend" : "weekday";
  const allMins = [...schedule[tableKey].nb, ...schedule[tableKey].sb].map((r) => r[0]);

  // Also check yesterday's post-midnight departures (>= 1440) when clock is 00:00-01:30.
  const prevParts = getPacificParts(new Date(now.getTime() - 86_400_000));
  const prevKey = isWeekendSchedule(prevParts, schedule) ? "weekend" : "weekday";
  const prevOvernight = [...schedule[prevKey].nb, ...schedule[prevKey].sb]
    .map((r) => r[0])
    .filter((m) => m >= 1440)
    .map((m) => m - 1440);

  const combined = [...allMins, ...prevOvernight];
  const minNow = parts.minOfDay;

  // Wake 30m before first morning train
  const firstMorning = Math.min(...allMins);
  if (minNow >= firstMorning - 30 && minNow < firstMorning - 30 + windowMin) return true;

  // Push if any train departed 1..windowMin minutes ago
  return combined.some((depMin) => {
    const elapsed = minNow - depMin;
    return elapsed >= 1 && elapsed <= windowMin;
  });
}

export function getCadenceFooter(nowDate, schedule = SCHEDULE) {
  const parts = getPacificParts(nowDate);
  if (isWeekendSchedule(parts, schedule)) {
    return "Weekend hourly  NB :01 :31 · SB :29 :59";
  }
  const h = parts.hour;
  if ((h >= 6 && h < 10) || (h >= 15 && h < 19)) {
    return "NB :12 :32 :42 :57 · SB :09 :28 :43 :58";
  }
  return "Off-peak  NB :12 :42 · SB :28 :58";
}

function stripInternalFields(list) {
  return list.map(({ epoch_ms, label, badge, arr, mins_away, ...rest }) => rest);
}

async function fetchWithTimeout({ url, headers, fetchImpl, timeoutMs }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error("Upstream timeout")), timeoutMs);
  try {
    const res = await fetchImpl(url, {
      method: "GET",
      headers,
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`Upstream HTTP ${res.status}`);
    }
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

export async function buildBoardPayload({
  apiKey = "",
  now = new Date(),
  fetchImpl = globalThis.fetch,
  timeoutMs = 4000,
  forceFallback = false,
  includeWeather = true,
  schedule = SCHEDULE,
} = {}) {
  const nowDate = now instanceof Date ? now : new Date(now);
  const nowMs = nowDate.getTime();
  const nowParts = getPacificParts(nowDate);
  const trainMeta = schedule === SCHEDULE ? DEFAULT_TRAIN_META : buildTrainMeta(schedule);

  let nbLive = null;
  let sbLive = null;
  let liveOkCount = 0;
  let alert = { active: false, level: null, badge: "", text: "" };
  let wx = fallbackWeather();

  const canFetch = typeof fetchImpl === "function";
  const wantLive511 = !forceFallback && Boolean(apiKey) && canFetch;
  const wantWeather = includeWeather && !forceFallback && canFetch;

  const jobs = [];
  if (wantLive511) {
    const h511 = { Accept: "application/json", "Accept-Encoding": "gzip" };
    const stopBase = `https://api.511.org/transit/StopMonitoring?api_key=${encodeURIComponent(apiKey)}&agency=CT&format=json`;
    const alertUrl = `https://api.511.org/transit/servicealerts?api_key=${encodeURIComponent(apiKey)}&agency=CT&format=json`;
    jobs.push({
      kind: "nb",
      promise: fetchWithTimeout({
        url: `${stopBase}&stopCode=${SUNNYVALE_STOPS.nb}`,
        headers: h511,
        fetchImpl,
        timeoutMs,
      }),
    });
    jobs.push({
      kind: "sb",
      promise: fetchWithTimeout({
        url: `${stopBase}&stopCode=${SUNNYVALE_STOPS.sb}`,
        headers: h511,
        fetchImpl,
        timeoutMs,
      }),
    });
    jobs.push({
      kind: "alerts",
      promise: fetchWithTimeout({
        url: alertUrl,
        headers: h511,
        fetchImpl,
        timeoutMs: Math.min(timeoutMs, 2500),
      }),
    });
  }
  if (wantWeather) {
    jobs.push({
      kind: "wx",
      promise: fetchWithTimeout({
        url: OPEN_METEO_URL,
        headers: { Accept: "application/json", "User-Agent": "caltrain-sunnyvale/1.0" },
        fetchImpl,
        timeoutMs: Math.min(timeoutMs, 2500),
      }),
    });
  }

  const settled = await Promise.allSettled(jobs.map((j) => j.promise));
  settled.forEach((res, idx) => {
    if (res.status !== "fulfilled") return;
    const kind = jobs[idx].kind;
    try {
      if (kind === "nb") {
        nbLive = parseStopMonitoring(res.value, "nb", nowMs, trainMeta);
        if (nbLive.length > 0) liveOkCount += 1;
      } else if (kind === "sb") {
        sbLive = parseStopMonitoring(res.value, "sb", nowMs, trainMeta);
        if (sbLive.length > 0) liveOkCount += 1;
      } else if (kind === "alerts") {
        alert = parseServiceAlerts(res.value, nowMs);
      } else if (kind === "wx") {
        wx = parseOpenMeteo(res.value, nowParts);
      }
    } catch {
      // Upstream parse errors degrade cleanly to schedule / fallbackWeather.
    }
  });

  const allLive = [...(nbLive || []), ...(sbLive || [])];
  if (!alert.active && allLive.length > 0 && allLive.every((r) => r.canceled)) {
    alert = {
      active: true,
      level: "suspended",
      badge: "SERVICE SUSPENDED",
      text: "Upcoming Caltrain departures are canceled — check caltrain.com",
    };
  }

  function mergeWithSchedule(liveRows, direction) {
    const base = Array.isArray(liveRows) ? liveRows.slice(0, 4) : [];
    if (base.length >= 4) return base;
    const exclude = new Set(base.map((r) => r.train));
    const fill = getScheduledDepartures(direction, nowDate, 4, exclude, schedule);
    const merged = [...base];
    const lastLiveMs = base.length > 0 ? base[base.length - 1].epoch_ms : nowMs - 60_000;
    for (const item of fill) {
      if (merged.length >= 4) break;
      if (base.length > 0 && item.epoch_ms <= lastLiveMs + 60_000) continue;
      merged.push(item);
    }
    for (const item of fill) {
      if (merged.length >= 4) break;
      if (merged.some((m) => m.train === item.train && m.dep_short === item.dep_short)) continue;
      merged.push(item);
    }
    return merged.slice(0, 4);
  }

  const nbFull = mergeWithSchedule(nbLive, "nb");
  const sbFull = mergeWithSchedule(sbLive, "sb");
  const source = liveOkCount > 0 ? "live" : "schedule";
  const asOf = formatTime12(nowParts.minOfDay, true);
  const rail = computeRail(nbFull, sbFull, nowDate);
  const nextRefreshSeconds = computeNextRefreshSeconds(nowDate, nbFull, sbFull);

  return {
    station: "Sunnyvale",
    zone: "Zone 3",
    source,
    as_of: asOf,
    status_label: source === "live" ? `Live · ${asOf}` : `OFFLINE · SCHED ${asOf}`,
    cadence_footer: getCadenceFooter(nowDate, schedule),
    next_refresh_seconds: nextRefreshSeconds,
    alert,
    wx,
    nb: stripInternalFields(nbFull),
    sb: stripInternalFields(sbFull),
    rail,
  };
}
