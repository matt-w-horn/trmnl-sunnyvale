// @ts-check
// Generated from official Caltrain GTFS feed (Sunnyvale stops 70221 NB, 70222 SB).
// Compact delta-encoded timetable expanded into standard ScheduleData tuples at load time:
// [depMinFromMidnight, trainNumber, svcCode('E'|'L'|'C'), durationMin, destTag, waypointOffsets]

/** @typedef {import("../gtfs/parser.js").ScheduleTuple} ScheduleTuple */
/** @typedef {import("../config/constants.js").ServiceCodeValue} ServiceCodeValue */
/** @typedef {import("../config/constants.js").DestinationValue} DestinationValue */

const O = [
  [4, 13, 35],
  [4, 13, 31],
  [4, 11, 27],
  [3, 8, null],
  [3, 8, 25],
  [null, null, null],
  [3, 8, 15],
  [3, 8, 16],
  [4, 8, 16],
  [4, 8, null],
];
/** @type {Record<string, DestinationValue>} */
const DM = { S: "SF", J: "SJ", T: "Tamien", N: "Nonstop", G: "Gilroy" };

/**
 * @param {string} raw
 * @param {number} defDur
 * @param {DestinationValue} defDest
 * @param {number} defO
 * @returns {ScheduleTuple[]}
 */
function dec(raw, defDur, defDest, defO) {
  let prev = 0;
  return raw.split(",").map((item) => {
    const dot = item.indexOf(".");
    prev += Number.parseInt(item.slice(0, dot), 36);
    const s = item.slice(dot + 1).split(":");
    /** @type {ServiceCodeValue} */
    let c = "C";
    /** @type {DestinationValue} */
    let dst = defDest;
    for (const ch of s[1] || "") {
      if (ch === "E" || ch === "L") c = ch;
      else if (DM[ch]) dst = DM[ch];
    }
    const d = s[2] ? Number.parseInt(s[2], 36) : defDur;
    const o = O[s[3] ? Number(s[3]) : defO];
    return [prev, s[0], c, d, dst, o];
  });
}

/** @type {import("../gtfs/parser.js").ScheduleData} */
export const SCHEDULE = {
  feed_start: "20260131",
  feed_end: "20270131",
  holidays: ["20261126", "20261225", "20270101"],
  waypoints: {
    nb: ["mountain_view", "palo_alto", "san_mateo"],
    sb: ["lawrence", "santa_clara", "sj_diridon"],
  },
  weekday: {
    nb: dec(
      "89.101,p.103,z.401:L:1k:1,f.105,k.503:E:1e:2,a.107,f.405:L:1k:1,f.109,k.507:E:1e:2,a.111,f.409:L:1k:1,f.113,k.511:E:1e:2,a.115,f.413:L:1k:1,f.117,u.119,u.121,u.123,u.125,u.127,u.129,u.131,u.133,u.135,u.137,u.139,u.141,k.515:E:1e:2,a.143,f.417:L:1k:1,f.145,k.519:E:1e:2,a.147,f.421:L:1k:1,f.149,k.523:E:1e:2,a.151,f.425:L:1k:1,f.153,k.527:E:1e:2,a.155,f.429:L:1k:1,f.157,u.159,u.161,u.163,u.165,u.167,u.169,w.171,1o.173",
      64,
      "SF",
      0
    ),
    sb: dec(
      "9y.102,14.104:T:u:4,v.502:EN:b:5,j.106,f.404:L:f,f.108:T:u:4,b.506:EN:b:5,j.110,f.408:L:f,f.112:T:k:6,b.510:EN:b:5,j.114,f.412:L:f,f.116:T:k:6,u.118,u.120:T:k:6,u.122,u.124:T:k:6,u.126,u.128:T:k:6,u.130,u.132:T:k:6,u.134,u.136:T:k:6,u.138,u.140:T:l:7,b.514:EN:b:5,j.142,f.416:L:f,f.144:T:k:6,b.518:EN:b:5,j.146,f.420:L:f,f.148:T:k:6,b.522:EN:b:5,j.150,f.424:L:f,f.152:T:k:6,b.526:EN:b:5,j.154,f.428:L:f,f.156:T:k:6,u.158,u.160:T:k:6,u.162,u.164:T:k:6,u.166,u.168:T:k:6,u.170,u.172:T:k:6,u.174,14.176:T:k:6",
      14,
      "SJ",
      3
    ),
  },
  weekend: {
    nb: dec(
      "bz.601,u.603,u.605,u.607,u.609,u.611,u.613,u.615,u.617,u.619,u.621,u.623,u.625,u.627,u.629,u.631,u.633,u.635,u.637,u.639,u.641,u.643,u.645,u.647,u.649,u.651,u.653,u.655,u.657,u.659,u.661,y.663,1o.665",
      65,
      "SF",
      0
    ),
    sb: dec(
      "ez.602,u.604:J:f:9,u.606,u.608:J:f:9,u.610,u.612:J:f:9,u.614,u.616:J:f:9,u.618,u.620:J:f:9,u.622,u.624:J:f:9,u.626,u.628:J:f:9,u.630,u.632:J:f:9,u.634,u.636:J:f:9,u.638,u.640:J:f:9,u.642,u.644:J:f:9,u.646,u.648:J:f:9,u.650,u.652:J:f:9,u.654,u.656:J:f:9,u.658,u.660:J:f:9,u.662,u.664:J:f:9,14.668",
      20,
      "Tamien",
      8
    ),
  },
};
