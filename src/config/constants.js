// @ts-check

const F = Object.freeze;

export const Direction = /* @__PURE__ */ F({ NB: "nb", SB: "sb" });
/** @typedef {typeof Direction[keyof typeof Direction]} DirectionValue */

export const DirectionList = /* @__PURE__ */ F(
  /** @type {readonly DirectionValue[]} */ ([Direction.NB, Direction.SB])
);

export const DirectionLabel = /* @__PURE__ */ F({
  NB_SF: "↑ San Francisco",
  SB_SJ: "↓ San Jose",
  SB_GILROY: "↓ Gilroy",
});

export const EmptyLabel = /* @__PURE__ */ F({
  TERMINUS: "Terminus",
  NO_DEPARTURES: "No departures",
  WEEKDAYS_ONLY: "Weekdays only",
  WEEKENDS_ONLY: "Weekends only",
});

export const ScheduleKind = /* @__PURE__ */ F({ WEEKDAY: "weekday", WEEKEND: "weekend" });
/** @typedef {typeof ScheduleKind[keyof typeof ScheduleKind]} ScheduleKindValue */

export const ScheduleKindList = /* @__PURE__ */ F(
  /** @type {readonly ScheduleKindValue[]} */ ([ScheduleKind.WEEKDAY, ScheduleKind.WEEKEND])
);

export const ServiceCode = /* @__PURE__ */ F({ EXPRESS: "E", LIMITED: "L", LOCAL: "C" });
/** @typedef {typeof ServiceCode[keyof typeof ServiceCode]} ServiceCodeValue */

export const ServiceType = /* @__PURE__ */ F({
  EXPRESS: "express",
  LIMITED: "limited",
  LOCAL: "local",
});
/** @typedef {typeof ServiceType[keyof typeof ServiceType]} ServiceTypeValue */

export const ServiceSpec = /* @__PURE__ */ F(
  /** @type {const} */ ({
    [ServiceCode.EXPRESS]: {
      code: "E",
      type: "express",
      label: "Express",
      badge: "5",
    },
    [ServiceCode.LIMITED]: {
      code: "L",
      type: "limited",
      label: "Limited",
      badge: "4",
    },
    [ServiceCode.LOCAL]: { code: "C", type: "local", label: "Local", badge: "1" },
  })
);
/** @typedef {typeof ServiceSpec[keyof typeof ServiceSpec]} ServiceInfo */

export const Destination = /* @__PURE__ */ F({
  SF: "SF",
  SJ: "SJ",
  NONSTOP: "Nonstop",
  TAMIEN: "Tamien",
  GILROY: "Gilroy",
});
/** @typedef {typeof Destination[keyof typeof Destination]} DestinationValue */

/** @type {Readonly<Record<DestinationValue, string>>} */
export const DestinationName = /* @__PURE__ */ F({
  [Destination.SF]: "San Francisco",
  [Destination.SJ]: "San Jose",
  [Destination.NONSTOP]: "Nonstop",
  [Destination.TAMIEN]: "Tamien",
  [Destination.GILROY]: "Gilroy",
});

/** @type {Readonly<Record<string, string>>} */
export const DestCode = /* @__PURE__ */ F({
  SF: "S",
  SJ: "J",
  Nonstop: "N",
  Tamien: "T",
  Gilroy: "G",
});

/** @type {Readonly<Record<string, DestinationValue>>} */
export const CodeToDest = /* @__PURE__ */ F({
  S: Destination.SF,
  J: Destination.SJ,
  N: Destination.NONSTOP,
  T: Destination.TAMIEN,
  G: Destination.GILROY,
});

export const SpecialStopId = /* @__PURE__ */ F({
  SUNNYVALE_NB: "70221",
  SUNNYVALE_SB: "70222",
  SJ_DIRIDON_SB: "70262",
  TAMIEN_SB: "70272",
  GILROY_SB: "70322",
});

export const StationKey = /* @__PURE__ */ F({
  SUNNYVALE: "sunnyvale",
  SAN_FRANCISCO: "san_francisco",
  SJ_DIRIDON: "sj_diridon",
  TAMIEN: "tamien",
  GILROY: "gilroy",
});

export const SOUTH_OF_SJ_STATIONS = /* @__PURE__ */ F(
  new Set([
    "sj_diridon",
    "tamien",
    "capitol",
    "blossom_hill",
    "morgan_hill",
    "san_martin",
    "gilroy",
  ])
);

export const WEEKDAY_ONLY_STATIONS = /* @__PURE__ */ F(
  new Set(["college_park", "capitol", "blossom_hill", "morgan_hill", "san_martin", "gilroy"])
);

export const WEEKEND_ONLY_STATIONS = /* @__PURE__ */ F(new Set(["broadway"]));

export const AlertLevel = /* @__PURE__ */ F({ SUSPENDED: "suspended", DISRUPTION: "disruption" });
/** @typedef {typeof AlertLevel[keyof typeof AlertLevel]} AlertLevelValue */

export const AlertMeta = /* @__PURE__ */ F(
  /** @type {const} */ ({
    [AlertLevel.SUSPENDED]: { level: "suspended", rank: 2, badge: "SERVICE SUSPENDED" },
    [AlertLevel.DISRUPTION]: { level: "disruption", rank: 1, badge: "SERVICE ALERT" },
  })
);

export const GtfsRtEffect = /* @__PURE__ */ F({
  NO_SERVICE_NUM: 1,
  NO_SERVICE: "NO_SERVICE",
  REDUCED_SERVICE_NUM: 2,
  REDUCED_SERVICE: "REDUCED_SERVICE",
  SIGNIFICANT_DELAYS_NUM: 3,
  SIGNIFICANT_DELAYS: "SIGNIFICANT_DELAYS",
  MODIFIED_SERVICE_NUM: 6,
  MODIFIED_SERVICE: "MODIFIED_SERVICE",
  ACCESSIBILITY_ISSUE_NUM: 11,
  ACCESSIBILITY_ISSUE: "ACCESSIBILITY_ISSUE",
});

/**
 * Fallback text matchers for 511 SF Bay GTFS-RT servicealerts headers:
 * 511 often omits Effect or uses UNKNOWN_EFFECT and mixes station facility notices
 * (elevators, parking, bike lockers) with real rail disruptions.
 */
export const AlertPattern = /* @__PURE__ */ F({
  IGNORE_PREFIX: /^(accessibility|elevator|escalator|parking|bike|restroom)/i,
  IGNORE_BODY: /\b(elevator|escalator|parking lot|bike locker|restroom)\b/i,
  SUSPENDED:
    /\b(suspend|suspended|no service|service halted|service stopped|bus bridge|all trains held|trains halted|line closed)\b/i,
  DISRUPTION:
    /\b(major delay|significant delay|single[- ]track|police activity|trespasser|vehicle on tracks|power outage|signal|modified schedule|delays? of \d+|up to \d+ min|canceled|cancelled)\b/i,
});

export const WeatherIcon = /* @__PURE__ */ F({
  SUN: "sun",
  MOON: "moon",
  PARTLY_CLOUDY: "partly_cloudy",
  CLOUDY: "cloudy",
  FOG: "fog",
  RAIN: "rain",
});
/** @typedef {typeof WeatherIcon[keyof typeof WeatherIcon]} WeatherIconValue */

export const MiniWeatherIcon = /* @__PURE__ */ F({
  SUN: "sun",
  CLOUD: "cloud",
  RAIN: "rain",
});
/** @typedef {typeof MiniWeatherIcon[keyof typeof MiniWeatherIcon]} MiniWeatherIconValue */

export const TrackStopKind = /* @__PURE__ */ F({
  STOP: "stop",
  SKIP: "skip",
  END: "end",
});
/** @typedef {typeof TrackStopKind[keyof typeof TrackStopKind]} TrackStopKindValue */

export const WaypointOption = /* @__PURE__ */ F({
  AUTO: "auto",
  NONE: "none",
});

export const SparklineSpec = /* @__PURE__ */ F({
  START_HOUR: 6,
  END_HOUR: 22,
  WIDTH: 176,
  HEIGHT: 56,
  BASE_Y: 52,
  PLOT_H: 42,
  RAIN_BAR_MIN_PCT: 20,
  RAIN_BAR_WIDTH: 6,
  MIN_TEMP_SPAN: 6,
  TICK_INDICES: /* @__PURE__ */ F(
    /** @type {readonly [number, number, number, number]} */ ([0, 6, 12, 16])
  ),
  MAX_WAYPOINTS: 3,
});

/**
 * WMO Weather Interpretation Codes (Table 4677) referenced directly by WeatherFormatter.
 */
export const WmoCode = /* @__PURE__ */ F({
  CLEAR_SKY: 0,
  MAINLY_CLEAR: 1,
  THUNDERSTORM_MIN: 95,
});

/** @type {Readonly<Record<number, { cond: string, icon: WeatherIconValue }>>} */
export const WmoStaticMap = /* @__PURE__ */ F(
  Object.fromEntries(
    /** @type {Array<[number[], string, WeatherIconValue]>} */ ([
      [[2], "Partly Cloudy", WeatherIcon.PARTLY_CLOUDY],
      [[3], "Overcast", WeatherIcon.CLOUDY],
      [[45, 48], "Foggy", WeatherIcon.FOG],
      [[51, 52, 53, 54, 55], "Light Drizzle", WeatherIcon.RAIN],
      [[56, 57], "Freezing Rain", WeatherIcon.RAIN],
      [[61, 80], "Light Rain", WeatherIcon.RAIN],
      [[63, 81], "Rain", WeatherIcon.RAIN],
      [[65, 82], "Heavy Rain", WeatherIcon.RAIN],
    ]).flatMap(([codes, cond, icon]) => codes.map((c) => [c, { cond, icon }]))
  )
);

export const DAYPARTS = /* @__PURE__ */ F(
  /** @type {const} */ ([
    { lbl: "Morning", hour: 8 },
    { lbl: "Midday", hour: 13 },
    { lbl: "Evening", hour: 19 },
  ])
);

export const BoardSource = /* @__PURE__ */ F({ LIVE: "live", SCHEDULE: "schedule" });
/** @typedef {typeof BoardSource[keyof typeof BoardSource]} BoardSourceValue */

export const GtfsCacheState = /* @__PURE__ */ F({
  WARM: "warm",
  STATIC: "static",
  NOT_MODIFIED: "304",
  SYNCED: "synced",
});
/** @typedef {typeof GtfsCacheState[keyof typeof GtfsCacheState]} GtfsCacheStateValue */

export const GtfsSource = /* @__PURE__ */ F({
  TRILLIUM: "trillium",
  SF511: "511",
});
/** @typedef {typeof GtfsSource[keyof typeof GtfsSource]} GtfsSourceValue */

export const GtfsFeedConfig = /* @__PURE__ */ F({
  TRILLIUM_URL: "https://data.trilliumtransit.com/gtfs/caltrain-ca-us/caltrain-ca-us.zip",
  SF511_DATAFEED_BASE: "https://api.511.org/transit/datafeeds?operator_id=CT",
  MAX_ZIP_BYTES: 10 * 1024 * 1024,
  STATE_MAX_BYTES: 7500,
  REFRESH_SEC: 7 * 86400,
  RETRY_BACKOFF_SEC: 6 * 3600,
  INITIAL_RETRY_BACKOFF_SEC: 30 * 60,
  WX_CACHE_TTL_SEC: 30 * 60,
  WX_STALE_MAX_SEC: 3 * 3600,
  WX_429_BACKOFF_SEC: 30 * 60,
  SF511_AUTH_BACKOFF_SEC: 3600,
  SF511_429_BACKOFF_SEC: 15 * 60,
});

export const ApiEndpoint = /* @__PURE__ */ F({
  OPEN_METEO_BASE: "https://api.open-meteo.com/v1/forecast",
  SF511_STOP_BASE: "https://api.511.org/transit/StopMonitoring?agency=CT&format=json",
  SF511_ALERTS_BASE: "https://api.511.org/transit/servicealerts?agency=CT&format=json",
  USER_AGENT: "caltrain-trmnl/1.0",
});

export const FetchJobKind = /* @__PURE__ */ F({
  NB: "nb",
  SB: "sb",
  ALERTS: "alerts",
  WX: "wx",
  GTFS: "gtfs",
});
/** @typedef {typeof FetchJobKind[keyof typeof FetchJobKind]} FetchJobKindValue */

export const Theme = /* @__PURE__ */ F({ DARK: "dark", LIGHT: "light" });
/** @typedef {typeof Theme[keyof typeof Theme]} ThemeValue */

export const TempUnit = /* @__PURE__ */ F({ FAHRENHEIT: "fahrenheit", CELSIUS: "celsius" });
/** @typedef {typeof TempUnit[keyof typeof TempUnit]} TempUnitValue */

export const TimeFormat = /* @__PURE__ */ F({ H12: "12h", H24: "24h" });
/** @typedef {typeof TimeFormat[keyof typeof TimeFormat]} TimeFormatValue */

export const GtfsFile = /* @__PURE__ */ F({
  FEED_INFO: "feed_info.txt",
  CALENDAR: "calendar.txt",
  CALENDAR_DATES: "calendar_dates.txt",
  ROUTES: "routes.txt",
  STOPS: "stops.txt",
  TRIPS: "trips.txt",
  STOP_TIMES: "stop_times.txt",
});

export const GtfsStopTimeCol = /* @__PURE__ */ F({
  TRIP_ID: "trip_id",
  ARRIVAL_TIME: "arrival_time",
  DEPARTURE_TIME: "departure_time",
  STOP_ID: "stop_id",
  STOP_SEQUENCE: "stop_sequence",
});

export const GtfsFlag = /* @__PURE__ */ F({ ACTIVE: "1", INACTIVE: "0", EXCEPTION_ADDED: "1" });

export const ZipSpec = /* @__PURE__ */ F({
  EOCD_SIG: 0x06054b50,
  CD_SIG: 0x02014b50,
  LOCAL_SIG: 0x04034b50,
  MIN_BYTES: 22,
  EOCD_MAX_SEARCH: 65557,
  CD_HEADER_BYTES: 46,
  LOCAL_HEADER_BYTES: 30,
  METHOD_STORED: 0,
  METHOD_DEFLATE: 8,
  UTF8_BOM: 0xfeff,
  CR_BYTE: 13,
  MAX_UNCOMP_BYTES: 25 * 1024 * 1024,
  MAX_STATE_UNCOMP_BYTES: 256 * 1024,
});

export const StateVersion = /* @__PURE__ */ F({ V1: 1, V2: 2 });

export const TimeConst = /* @__PURE__ */ F({
  MIN_PER_DAY: 1440,
  MS_PER_MIN: 60_000,
  MS_PER_DAY: 86_400_000,
  MAX_GTFS_DEP_MIN: 1740,
  NEARBY_CALENDAR_DAYS: 21,
  CALENDAR_DAY_WEIGHT: 1000,
});

export const BoardLimits = /* @__PURE__ */ F({
  ROW_COUNT: 4,
  DELAY_REPORT_MIN: 3,
  DEPARTURE_GRACE_MS: 60_000,
  ALERT_MAX_LEN: 78,
  ALERT_TRUNC_LEN: 75,
  RAIN_WARN_PCT: 30,
  FETCH_TIMEOUT_MS: 4000,
  SUB_FETCH_TIMEOUT_MS: 2500,
  LIVE_511_TIMEOUT_MS: 3000,
  RUN_DEADLINE_MS: 3800,
  TRILLIUM_TIMEOUT_MS: 1800,
  MIN_FALLBACK_BUDGET_MS: 900,
  FALLBACK_DURATION_MIN: /* @__PURE__ */ F(
    /** @type {const} */ ({
      nb: { express: 50, limited: 56, local: 64 },
      sb: { express: 11, limited: 15, local: 15 },
    })
  ),
});

export const ValidationBounds = /* @__PURE__ */ F({
  MIN_TOTAL_TRIPS: 2,
  SUNNYVALE_MIN_WK: 30,
  SUNNYVALE_MIN_WE: 20,
  MAX_WK_TRIPS: 300,
  MAX_WE_TRIPS: 240,
  SUNNYVALE_NB_DUR: /* @__PURE__ */ F({ MIN: 30, MAX: 95 }),
  SUNNYVALE_SB_DUR: /* @__PURE__ */ F({ MIN: 6, MAX: 40, MAX_GILROY: 95 }),
  GENERIC_DUR: /* @__PURE__ */ F({ MIN: 2, MAX: 150 }),
});

export const RefreshDefaults = /* @__PURE__ */ F({
  DEBOUNCE_SEC: 600,
  CLUSTER_SEC: 300,
  POST_DEPART_BUFFER_SEC: 60,
  PRE_SERVICE_LEAD_SEC: 1800,
  MAX_SLEEP_SEC: 14400,
  OVERNIGHT_GAP_SEC: 3600,
  WEBHOOK_WINDOW_MIN: 5,
  PRE_SERVICE_LEAD_MIN: 30,
});

export const Route = /* @__PURE__ */ F({ HEALTH: "/health", REDIRECT: "/redirect" });

export const HttpStatus = /* @__PURE__ */ F({
  OK: 200,
  NOT_MODIFIED: 304,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  METHOD_NOT_ALLOWED: 405,
  TOO_MANY_REQUESTS: 429,
  NOT_IMPLEMENTED: 501,
});

export const WorkerLimits = /* @__PURE__ */ F({
  CACHE_MAX_AGE_SEC: 60,
  TIMEOUT_MS: 4000,
  CRON_WINDOW_MIN: 5,
});

export const FIXED_HOLIDAYS = /* @__PURE__ */ F(
  /** @type {readonly (readonly [number, number])[]} */ ([
    [1, 1],
    [7, 4],
    [12, 25],
  ])
);

export const FLOATING_HOLIDAYS = /* @__PURE__ */ F(
  /** @type {readonly (readonly [number, string, number, number])[]} */ ([
    [5, "Mon", 25, 31],
    [9, "Mon", 1, 7],
    [11, "Thu", 22, 28],
  ])
);
