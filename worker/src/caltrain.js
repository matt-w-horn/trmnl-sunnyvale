import { SCHEDULE } from "./schedule.js";

export const SUNNYVALE_STOPS = {
  nb: "70221",
  sb: "70222",
};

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

// Pre-index train metadata from GTFS schedule so live 511 predictions inherit exact duration & terminal info.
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

export function isWeekendSchedule(parts) {
  if (parts.weekday === "Sat" || parts.weekday === "Sun") return true;
  return SCHEDULE.holidays.includes(parts.yyyymmdd);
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

function buildDetailStrings({ direction, dur, arrMin, dest, delay, canceled }) {
  if (canceled) {
    return {
      sub_enamel: "Canceled",
      sub_rail: "Canceled",
    };
  }
  const delayTag = delay >= 3 ? ` +${delay}m` : "";
  const durStr = dur ? `${dur}m` : "";
  const arrStr = arrMin != null ? `arr ${formatTime12(arrMin)}` : "";

  let subEnamel = "";
  let subRail = "";

  if (dest === "Nonstop") {
    subEnamel = durStr ? `${durStr} · Nonstop${delayTag}` : `Nonstop${delayTag}`;
    subRail = `Nonstop${delayTag}`;
  } else if (dest === "Tamien" || dest === "Gilroy") {
    subEnamel = durStr ? `${durStr} · ${dest}${delayTag}` : `${dest}${delayTag}`;
    subRail = `${dest}${delayTag}`;
  } else {
    subEnamel = [durStr, delayTag ? `late${delayTag}` : arrStr].filter(Boolean).join(" · ");
    subRail = delayTag ? `${durStr}${delayTag}`.trim() : durStr || (direction === "nb" ? "SF" : "SJ");
  }

  return {
    sub_enamel: subEnamel,
    sub_rail: subRail,
  };
}

export function parseStopMonitoring(rawText, direction, nowMs) {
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
      mvj?.FramedVehicleJourneyRef?.DatedVehicleJourneyRef ||
      mvj?.VehicleRef ||
      ""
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
    const meta = TRAIN_META.get(`${direction}:${train}`);
    const depParts = getPacificParts(new Date(depMs));
    const depMinOfDay = depParts.minOfDay;
    const dur = meta ? meta.dur : (direction === "nb" ? (svc.type === "express" ? 50 : svc.type === "limited" ? 56 : 64) : (svc.type === "express" ? 11 : 15));
    const arrMin = depMinOfDay + dur;
    const dest = parseDestTag(mvj.DestinationName, direction, meta?.dest);
    const minsAway = Math.max(0, Math.round((depMs - nowMs) / 60_000));
    const details = buildDetailStrings({ direction, dur, arrMin, dest, delay, canceled });

    rows.push({
      train: train || svc.badge,
      type: svc.type,
      label: svc.label,
      badge: svc.badge,
      svc_title: train ? `${svc.label} ${train}` : svc.label,
      dep: formatTime12(depMinOfDay),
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

export function getScheduledDepartures(direction, nowDate, count = 4, excludeTrains = new Set()) {
  const now = nowDate instanceof Date ? nowDate : new Date(nowDate);
  const nowParts = getPacificParts(now);
  const nowMs = now.getTime();
  const candidates = [];

  // Check yesterday's late post-midnight trips (>= 1440), today's trips, and tomorrow's early trips.
  for (const dayOffset of [-1, 0, 1]) {
    const refDate = new Date(nowMs + dayOffset * 86_400_000);
    const refParts = getPacificParts(refDate);
    const table = isWeekendSchedule(refParts) ? SCHEDULE.weekend[direction] : SCHEDULE.weekday[direction];

    for (const [depMin, train, code, dur, dest] of table) {
      const deltaMin = dayOffset * 1440 + depMin - nowParts.minOfDay;
      if (deltaMin < 0) continue;
      // Avoid grabbing yesterday's pre-midnight trips or tomorrow's duplicate train IDs prematurely.
      if (dayOffset === -1 && depMin < 1440) continue;
      if (dayOffset === 0 && excludeTrains.has(train)) continue;

      const svc = classifyCode(code);
      const arrMin = depMin + dur;
      const details = buildDetailStrings({
        direction,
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
        dep: formatTime12(depMin),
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

  // Deduplicate by (train, dep) while preserving chronological order.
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
      // Avoid label collision if two trains are bunched within ~5 minutes on the track.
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

export function getCadenceFooter(nowDate) {
  const parts = getPacificParts(nowDate);
  if (isWeekendSchedule(parts)) {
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

async function fetch511Stop({ apiKey, stopCode, fetchImpl, timeoutMs }) {
  const url = `https://api.511.org/transit/StopMonitoring?api_key=${encodeURIComponent(apiKey)}&agency=CT&stopCode=${stopCode}&format=json`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error("511 timeout")), timeoutMs);
  try {
    const res = await fetchImpl(url, {
      method: "GET",
      headers: { Accept: "application/json", "Accept-Encoding": "gzip" },
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`511 HTTP ${res.status}`);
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
} = {}) {
  const nowDate = now instanceof Date ? now : new Date(now);
  const nowMs = nowDate.getTime();
  const nowParts = getPacificParts(nowDate);

  let nbLive = null;
  let sbLive = null;
  let liveOkCount = 0;

  if (!forceFallback && apiKey && typeof fetchImpl === "function") {
    const [nbRes, sbRes] = await Promise.allSettled([
      fetch511Stop({ apiKey, stopCode: SUNNYVALE_STOPS.nb, fetchImpl, timeoutMs }),
      fetch511Stop({ apiKey, stopCode: SUNNYVALE_STOPS.sb, fetchImpl, timeoutMs }),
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

  function mergeWithSchedule(liveRows, direction) {
    const base = Array.isArray(liveRows) ? liveRows.slice(0, 4) : [];
    if (base.length >= 4) return base;
    const exclude = new Set(base.map((r) => r.train));
    const fill = getScheduledDepartures(direction, nowDate, 4, exclude);
    const merged = [...base];
    const lastLiveMs = base.length > 0 ? base[base.length - 1].epoch_ms : nowMs - 60_000;
    for (const item of fill) {
      if (merged.length >= 4) break;
      if (base.length > 0 && item.epoch_ms <= lastLiveMs + 60_000) continue;
      merged.push(item);
    }
    // If still < 4 (e.g. a live train was heavily delayed past scheduled slots), top up without time filter.
    for (const item of fill) {
      if (merged.length >= 4) break;
      if (merged.some((m) => m.train === item.train && m.dep === item.dep)) continue;
      merged.push(item);
    }
    return merged.slice(0, 4);
  }

  const nbFull = mergeWithSchedule(nbLive, "nb");
  const sbFull = mergeWithSchedule(sbLive, "sb");
  const source = liveOkCount > 0 ? "live" : "schedule";
  const asOf = formatTime12(nowParts.minOfDay, true);
  const rail = computeRail(nbFull, sbFull, nowDate);

  return {
    station: "Sunnyvale",
    zone: "Zone 3",
    source,
    as_of: asOf,
    status_label: source === "live" ? `Live · ${asOf}` : `Sched · ${asOf}`,
    cadence_footer: getCadenceFooter(nowDate),
    nb: stripInternalFields(nbFull),
    sb: stripInternalFields(sbFull),
    rail,
  };
}
