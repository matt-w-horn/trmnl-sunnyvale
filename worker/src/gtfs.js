export const CALTRAIN_GTFS_URL =
  "https://data.trilliumtransit.com/gtfs/caltrain-ca-us/caltrain-ca-us.zip";

export const GTFS_STATE_MAX_BYTES = 7500;
export const GTFS_REFRESH_SEC = 7 * 86400;
export const GTFS_RETRY_BACKOFF_SEC = 6 * 3600;

const DEST_TO_CODE = { SF: "S", SJ: "J", Nonstop: "N", Tamien: "T", Gilroy: "G" };
const CODE_TO_DEST = { S: "SF", J: "SJ", N: "Nonstop", T: "Tamien", G: "Gilroy" };
const VALID_SVC_CODES = new Set(["E", "L", "C"]);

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
  const clean = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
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

  // Locate End of Central Directory (EOCD) signature 0x06054b50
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
      if (dataEnd > buf.length) {
        throw new Error(`Invalid GTFS zip: truncated entry ${name}`);
      }
      const slice = buf.subarray(dataStart, dataEnd);
      if (e.method === 0) {
        out[name] = td.decode(slice);
      } else if (e.method === 8) {
        const ds = new DecompressionStream("deflate-raw");
        out[name] = await new Response(new Blob([slice]).stream().pipeThrough(ds)).text();
      } else {
        throw new Error(`Unsupported zip compression method ${e.method} for ${name}`);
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

export function validateSchedule(sched) {
  if (!sched || typeof sched !== "object") return false;
  if (!/^\d{8}$/.test(String(sched.feed_start || ""))) return false;
  if (!/^\d{8}$/.test(String(sched.feed_end || ""))) return false;
  if (!Array.isArray(sched.holidays)) return false;
  for (const h of sched.holidays) {
    if (!/^\d{8}$/.test(String(h))) return false;
  }

  const checks = [
    { rows: sched.weekday?.nb, dir: "nb", min: 30, max: 120 },
    { rows: sched.weekday?.sb, dir: "sb", min: 30, max: 120 },
    { rows: sched.weekend?.nb, dir: "nb", min: 20, max: 100 },
    { rows: sched.weekend?.sb, dir: "sb", min: 20, max: 100 },
  ];

  for (const { rows, dir, min, max } of checks) {
    if (!Array.isArray(rows) || rows.length < min || rows.length > max) return false;
    let prevDep = -1;
    for (const row of rows) {
      if (!Array.isArray(row) || row.length !== 5) return false;
      const [dep, train, code, dur, dest] = row;
      if (!Number.isInteger(dep) || dep < 0 || dep > 1740 || dep < prevDep) return false;
      prevDep = dep;
      if (typeof train !== "string" || !/^[A-Za-z0-9]{1,8}$/.test(train)) return false;
      if (!VALID_SVC_CODES.has(code)) return false;
      if (!Number.isInteger(dur)) return false;
      if (dir === "nb" && (dur < 30 || dur > 95)) return false;
      if (dir === "sb") {
        const maxSbDur = dest === "Gilroy" ? 95 : 40;
        if (dur < 6 || dur > maxSbDur) return false;
      }
      if (!Object.hasOwn(DEST_TO_CODE, dest)) return false;
    }
  }
  return true;
}

export async function parseCaltrainGtfsZip(zipBytes, todayYmd) {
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

  // Scan stop_times.txt once: capture Sunnyvale stop + terminal stop per trip_id.
  const svlStopByTrip = new Map();
  const lastStopByTrip = new Map();
  const stopTimesClean =
    files["stop_times.txt"].charCodeAt(0) === 0xfeff
      ? files["stop_times.txt"].slice(1)
      : files["stop_times.txt"];
  const stLines = stopTimesClean.split(/\r?\n/);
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
    if (stopId === "70221" || stopId === "70222") {
      svlStopByTrip.set(tripId, { dir: stopId === "70221" ? "nb" : "sb", seq, depMin });
    }
  }

  const svlCounts = new Map();
  for (const tripId of svlStopByTrip.keys()) {
    const sid = tripById.get(tripId).serviceId;
    svlCounts.set(sid, (svlCounts.get(sid) || 0) + 1);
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

  const wkSvc = pickBestService(weekdayCands, todayYmd, svlCounts);
  const weSvc = pickBestService(weekendCands, todayYmd, svlCounts);
  if (!wkSvc || !weSvc)
    throw new Error("GTFS calendar.txt missing regular weekday/weekend service");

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
    if (
      cd.service_id === weSvc.service_id &&
      cd.exception_type === "1" &&
      /^\d{8}$/.test(cd.date)
    ) {
      holidaySet.add(cd.date);
    }
  }
  schedule.holidays = [...holidaySet].sort();

  for (const [tripId, svl] of svlStopByTrip.entries()) {
    const trip = tripById.get(tripId);
    const kind =
      trip.serviceId === wkSvc.service_id
        ? "weekday"
        : trip.serviceId === weSvc.service_id
          ? "weekend"
          : null;
    if (!kind || svl.depMin == null) continue;

    const last = lastStopByTrip.get(tripId);
    if (!last || last.arrMin == null) continue;
    const dur = last.arrMin - svl.depMin;
    if (dur <= 0) continue;

    const code = routeToSvcCode(trip.routeName, trip.train);
    let dest = svl.dir === "nb" ? "SF" : "SJ";
    if (svl.dir === "sb") {
      const hs = trip.headsign.toLowerCase();
      if (last.stopId === "70272" || hs.includes("tamien")) dest = "Tamien";
      else if (last.stopId === "70322" || hs.includes("gilroy")) dest = "Gilroy";
      else if (last.stopId === "70262" && last.seq - svl.seq === 1) dest = "Nonstop";
    }

    schedule[kind][svl.dir].push([svl.depMin, trip.train, code, dur, dest]);
  }

  for (const kind of ["weekday", "weekend"]) {
    for (const dir of ["nb", "sb"]) {
      schedule[kind][dir].sort((a, b) => a[0] - b[0] || a[1].localeCompare(b[1]));
    }
  }

  if (!validateSchedule(schedule)) {
    throw new Error("Parsed GTFS schedule failed sanity validation");
  }
  return schedule;
}

function packRows(rows) {
  return rows
    .map(([m, t, c, d, dst]) => `${m}:${t}:${c}:${d}:${DEST_TO_CODE[dst] || "S"}`)
    .join(",");
}

function unpackRows(str) {
  if (typeof str !== "string" || !str) return null;
  const rows = [];
  for (const part of str.split(",")) {
    const [m, t, c, d, dc] = part.split(":");
    const dest = CODE_TO_DEST[dc];
    if (!dest) return null;
    rows.push([Number(m), t, c, Number(d), dest]);
  }
  return rows;
}

export function packScheduleState(schedule, meta = {}) {
  if (!validateSchedule(schedule)) return null;
  const state = {
    v: 1,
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

export function unpackScheduleState(state) {
  if (!state || typeof state !== "object" || state.v !== 1) return null;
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
  return validateSchedule(schedule) ? schedule : null;
}

export function shouldSyncGtfs(state, nowSec, todayYmd) {
  const tryAt = Number(state?.try_at || 0);
  if (tryAt > 0 && nowSec - tryAt < GTFS_RETRY_BACKOFF_SEC) return false;
  const hasCached = Boolean(unpackScheduleState(state));
  if (!hasCached) return true;
  const okAt = Number(state?.ok_at || 0);
  if (nowSec - okAt >= GTFS_REFRESH_SEC) return true;
  if (state?.fe && todayYmd >= String(state.fe)) return true;
  return false;
}
