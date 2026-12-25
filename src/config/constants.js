// @ts-check

export const Direction = Object.freeze({ NB: "nb", SB: "sb" });
/** @typedef {typeof Direction[keyof typeof Direction]} DirectionValue */

export const DirectionList = Object.freeze(
  /** @type {readonly DirectionValue[]} */ ([Direction.NB, Direction.SB])
);

export const DirectionLabel = Object.freeze({
  NB_SF: "↑ San Francisco",
  SB_SJ: "↓ San Jose",
  SB_GILROY: "↓ Gilroy",
});

export const EmptyLabel = Object.freeze({
  TERMINUS: "Terminus",
  NO_DEPARTURES: "No departures",
});

export const ScheduleKind = Object.freeze({ WEEKDAY: "weekday", WEEKEND: "weekend" });
/** @typedef {typeof ScheduleKind[keyof typeof ScheduleKind]} ScheduleKindValue */

export const ScheduleKindList = Object.freeze(
  /** @type {readonly ScheduleKindValue[]} */ ([ScheduleKind.WEEKDAY, ScheduleKind.WEEKEND])
);

export const ServiceCode = Object.freeze({ EXPRESS: "E", LIMITED: "L", LOCAL: "C" });
/** @typedef {typeof ServiceCode[keyof typeof ServiceCode]} ServiceCodeValue */

export const ServiceType = Object.freeze({
  EXPRESS: "express",
  LIMITED: "limited",
  LOCAL: "local",
});
/** @typedef {typeof ServiceType[keyof typeof ServiceType]} ServiceTypeValue */

export const ServiceSpec = Object.freeze(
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

export const Destination = Object.freeze({
  SF: "SF",
  SJ: "SJ",
  NONSTOP: "Nonstop",
  TAMIEN: "Tamien",
  GILROY: "Gilroy",
});
/** @typedef {typeof Destination[keyof typeof Destination]} DestinationValue */

/** @type {Readonly<Record<DestinationValue, string>>} */
export const DestinationName = Object.freeze({
  [Destination.SF]: "San Francisco",
  [Destination.SJ]: "San Jose",
  [Destination.NONSTOP]: "Nonstop",
  [Destination.TAMIEN]: "Tamien",
  [Destination.GILROY]: "Gilroy",
});

/** @type {Readonly<Record<string, string>>} */
export const DestCode = Object.freeze({
  SF: "S",
  SJ: "J",
  Nonstop: "N",
  Tamien: "T",
  Gilroy: "G",
});

/** @type {Readonly<Record<string, DestinationValue>>} */
export const CodeToDest = Object.freeze({
  S: Destination.SF,
  J: Destination.SJ,
  N: Destination.NONSTOP,
  T: Destination.TAMIEN,
  G: Destination.GILROY,
});

export const SpecialStopId = Object.freeze({
  SUNNYVALE_NB: "70221",
  SUNNYVALE_SB: "70222",
  SJ_DIRIDON_SB: "70262",
  TAMIEN_SB: "70272",
  GILROY_SB: "70322",
});

export const StationKey = Object.freeze({
  SUNNYVALE: "sunnyvale",
  SAN_FRANCISCO: "san_francisco",
  SJ_DIRIDON: "sj_diridon",
  TAMIEN: "tamien",
  GILROY: "gilroy",
});

export const SOUTH_OF_SJ_STATIONS = Object.freeze(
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

export const AlertLevel = Object.freeze({ SUSPENDED: "suspended", DISRUPTION: "disruption" });
/** @typedef {typeof AlertLevel[keyof typeof AlertLevel]} AlertLevelValue */

export const AlertMeta = Object.freeze(
  /** @type {const} */ ({
    [AlertLevel.SUSPENDED]: { level: "suspended", rank: 2, badge: "SERVICE SUSPENDED" },
    [AlertLevel.DISRUPTION]: { level: "disruption", rank: 1, badge: "SERVICE ALERT" },
  })
);

export const GtfsRtEffect = Object.freeze({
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
export const AlertPattern = Object.freeze({
  IGNORE_PREFIX: /^(accessibility|elevator|escalator|parking|bike|restroom)/i,
  IGNORE_BODY: /\b(elevator|escalator|parking lot|bike locker|restroom)\b/i,
  SUSPENDED:
    /\b(suspend|suspended|no service|service halted|service stopped|bus bridge|all trains held|trains halted|line closed)\b/i,
  DISRUPTION:
    /\b(major delay|significant delay|single[- ]track|police activity|trespasser|vehicle on tracks|power outage|signal|modified schedule|delays? of \d+|up to \d+ min|canceled|cancelled)\b/i,
});

export const WeatherIcon = Object.freeze({
  SUN: "sun",
  MOON: "moon",
  PARTLY_CLOUDY: "partly_cloudy",
  CLOUDY: "cloudy",
  FOG: "fog",
  RAIN: "rain",
});
/** @typedef {typeof WeatherIcon[keyof typeof WeatherIcon]} WeatherIconValue */

export const MiniWeatherIcon = Object.freeze({
  SUN: "sun",
  CLOUD: "cloud",
  RAIN: "rain",
});
/** @typedef {typeof MiniWeatherIcon[keyof typeof MiniWeatherIcon]} MiniWeatherIconValue */

export const TrackStopKind = Object.freeze({
  STOP: "stop",
  SKIP: "skip",
  END: "end",
});
/** @typedef {typeof TrackStopKind[keyof typeof TrackStopKind]} TrackStopKindValue */

export const WaypointOption = Object.freeze({
  AUTO: "auto",
  NONE: "none",
});

export const SparklineSpec = Object.freeze({
  START_HOUR: 6,
  END_HOUR: 22,
  WIDTH: 176,
  HEIGHT: 56,
  BASE_Y: 52,
  PLOT_H: 42,
  RAIN_BAR_MIN_PCT: 20,
  RAIN_BAR_WIDTH: 6,
  MIN_TEMP_SPAN: 6,
  TICK_INDICES: Object.freeze(
    /** @type {readonly [number, number, number, number]} */ ([0, 6, 12, 16])
  ),
  MAX_WAYPOINTS: 3,
});

/**
 * WMO Weather Interpretation Codes (Table 4677) returned by Open-Meteo `current.weather_code`.
 */
export const WmoCode = Object.freeze({
  CLEAR_SKY: 0,
  MAINLY_CLEAR: 1,
  PARTLY_CLOUDY: 2,
  OVERCAST: 3,
  FOG: 45,
  RIME_FOG: 48,
  DRIZZLE_LIGHT: 51,
  DRIZZLE_MODERATE: 52,
  DRIZZLE_DENSE: 53,
  DRIZZLE_HEAVY: 54,
  DRIZZLE_INTENSE: 55,
  FREEZING_DRIZZLE_LIGHT: 56,
  FREEZING_DRIZZLE_DENSE: 57,
  RAIN_SLIGHT: 61,
  RAIN_MODERATE: 63,
  RAIN_HEAVY: 65,
  SHOWER_SLIGHT: 80,
  SHOWER_MODERATE: 81,
  SHOWER_VIOLENT: 82,
  THUNDERSTORM_MIN: 95,
});

/** @type {Readonly<Record<number, { cond: string, icon: WeatherIconValue }>>} */
export const WmoStaticMap = Object.freeze({
  [WmoCode.PARTLY_CLOUDY]: { cond: "Partly Cloudy", icon: WeatherIcon.PARTLY_CLOUDY },
  [WmoCode.OVERCAST]: { cond: "Overcast", icon: WeatherIcon.CLOUDY },
  [WmoCode.FOG]: { cond: "Foggy", icon: WeatherIcon.FOG },
  [WmoCode.RIME_FOG]: { cond: "Foggy", icon: WeatherIcon.FOG },
  [WmoCode.DRIZZLE_LIGHT]: { cond: "Light Drizzle", icon: WeatherIcon.RAIN },
  [WmoCode.DRIZZLE_MODERATE]: { cond: "Light Drizzle", icon: WeatherIcon.RAIN },
  [WmoCode.DRIZZLE_DENSE]: { cond: "Light Drizzle", icon: WeatherIcon.RAIN },
  [WmoCode.DRIZZLE_HEAVY]: { cond: "Light Drizzle", icon: WeatherIcon.RAIN },
  [WmoCode.DRIZZLE_INTENSE]: { cond: "Light Drizzle", icon: WeatherIcon.RAIN },
  [WmoCode.FREEZING_DRIZZLE_LIGHT]: { cond: "Freezing Rain", icon: WeatherIcon.RAIN },
  [WmoCode.FREEZING_DRIZZLE_DENSE]: { cond: "Freezing Rain", icon: WeatherIcon.RAIN },
  [WmoCode.RAIN_SLIGHT]: { cond: "Light Rain", icon: WeatherIcon.RAIN },
  [WmoCode.RAIN_MODERATE]: { cond: "Rain", icon: WeatherIcon.RAIN },
  [WmoCode.RAIN_HEAVY]: { cond: "Heavy Rain", icon: WeatherIcon.RAIN },
  [WmoCode.SHOWER_SLIGHT]: { cond: "Light Rain", icon: WeatherIcon.RAIN },
  [WmoCode.SHOWER_MODERATE]: { cond: "Rain", icon: WeatherIcon.RAIN },
  [WmoCode.SHOWER_VIOLENT]: { cond: "Heavy Rain", icon: WeatherIcon.RAIN },
});

export const DAYPARTS = Object.freeze(
  /** @type {const} */ ([
    { lbl: "Morning", hour: 8 },
    { lbl: "Midday", hour: 13 },
    { lbl: "Evening", hour: 19 },
  ])
);

export const BoardSource = Object.freeze({ LIVE: "live", SCHEDULE: "schedule" });
/** @typedef {typeof BoardSource[keyof typeof BoardSource]} BoardSourceValue */

export const GtfsCacheState = Object.freeze({
  WARM: "warm",
  STATIC: "static",
  NOT_MODIFIED: "304",
  SYNCED: "synced",
});
/** @typedef {typeof GtfsCacheState[keyof typeof GtfsCacheState]} GtfsCacheStateValue */

export const GtfsSource = Object.freeze({
  TRILLIUM: "trillium",
  SF511: "511",
});
/** @typedef {typeof GtfsSource[keyof typeof GtfsSource]} GtfsSourceValue */

export const GtfsFeedConfig = Object.freeze({
  TRILLIUM_URL: "https://data.trilliumtransit.com/gtfs/caltrain-ca-us/caltrain-ca-us.zip",
  SF511_DATAFEED_BASE: "https://api.511.org/transit/datafeeds?operator_id=CT",
  MAX_ZIP_BYTES: 10 * 1024 * 1024,
  STATE_MAX_BYTES: 7500,
  REFRESH_SEC: 7 * 86400,
  RETRY_BACKOFF_SEC: 6 * 3600,
  INITIAL_RETRY_BACKOFF_SEC: 30 * 60,
});

export const ApiEndpoint = Object.freeze({
  OPEN_METEO_BASE: "https://api.open-meteo.com/v1/forecast",
  SF511_STOP_BASE: "https://api.511.org/transit/StopMonitoring?agency=CT&format=json",
  SF511_ALERTS_BASE: "https://api.511.org/transit/servicealerts?agency=CT&format=json",
  USER_AGENT: "caltrain-sunnyvale/1.0",
});

export const FetchJobKind = Object.freeze({
  NB: "nb",
  SB: "sb",
  ALERTS: "alerts",
  WX: "wx",
  GTFS: "gtfs",
});
/** @typedef {typeof FetchJobKind[keyof typeof FetchJobKind]} FetchJobKindValue */

export const Theme = Object.freeze({ DARK: "dark", LIGHT: "light" });
/** @typedef {typeof Theme[keyof typeof Theme]} ThemeValue */

export const TempUnit = Object.freeze({ FAHRENHEIT: "fahrenheit", CELSIUS: "celsius" });
/** @typedef {typeof TempUnit[keyof typeof TempUnit]} TempUnitValue */

export const TimeFormat = Object.freeze({ H12: "12h", H24: "24h" });
/** @typedef {typeof TimeFormat[keyof typeof TimeFormat]} TimeFormatValue */

export const GtfsFile = Object.freeze({
  FEED_INFO: "feed_info.txt",
  CALENDAR: "calendar.txt",
  CALENDAR_DATES: "calendar_dates.txt",
  ROUTES: "routes.txt",
  STOPS: "stops.txt",
  TRIPS: "trips.txt",
  STOP_TIMES: "stop_times.txt",
});

export const GtfsStopTimeCol = Object.freeze({
  TRIP_ID: "trip_id",
  ARRIVAL_TIME: "arrival_time",
  DEPARTURE_TIME: "departure_time",
  STOP_ID: "stop_id",
  STOP_SEQUENCE: "stop_sequence",
});

export const GtfsFlag = Object.freeze({ ACTIVE: "1", INACTIVE: "0", EXCEPTION_ADDED: "1" });

export const ZipSpec = Object.freeze({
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
});

export const StateVersion = Object.freeze({ V1: 1, V2: 2 });

export const TimeConst = Object.freeze({
  MIN_PER_DAY: 1440,
  MS_PER_MIN: 60_000,
  MS_PER_DAY: 86_400_000,
  MAX_GTFS_DEP_MIN: 1740,
  NEARBY_CALENDAR_DAYS: 21,
  CALENDAR_DAY_WEIGHT: 1000,
});

export const BoardLimits = Object.freeze({
  ROW_COUNT: 4,
  DELAY_REPORT_MIN: 3,
  DEPARTURE_GRACE_MS: 60_000,
  ALERT_MAX_LEN: 78,
  ALERT_TRUNC_LEN: 75,
  RAIN_WARN_PCT: 30,
  FETCH_TIMEOUT_MS: 4000,
  SUB_FETCH_TIMEOUT_MS: 2500,
  LIVE_511_TIMEOUT_MS: 3000,
  FALLBACK_DURATION_MIN: Object.freeze(
    /** @type {const} */ ({
      nb: { express: 50, limited: 56, local: 64 },
      sb: { express: 11, limited: 15, local: 15 },
    })
  ),
});

export const ValidationBounds = Object.freeze({
  MIN_TOTAL_TRIPS: 2,
  SUNNYVALE_MIN_WK: 30,
  SUNNYVALE_MIN_WE: 20,
  MAX_WK_TRIPS: 300,
  MAX_WE_TRIPS: 240,
  SUNNYVALE_NB_DUR: Object.freeze({ MIN: 30, MAX: 95 }),
  SUNNYVALE_SB_DUR: Object.freeze({ MIN: 6, MAX: 40, MAX_GILROY: 95 }),
  GENERIC_DUR: Object.freeze({ MIN: 2, MAX: 150 }),
});

export const RefreshDefaults = Object.freeze({
  DEBOUNCE_SEC: 600,
  CLUSTER_SEC: 300,
  POST_DEPART_BUFFER_SEC: 60,
  PRE_SERVICE_LEAD_SEC: 1800,
  MAX_SLEEP_SEC: 14400,
  OVERNIGHT_GAP_SEC: 3600,
  WEBHOOK_WINDOW_MIN: 5,
  PRE_SERVICE_LEAD_MIN: 30,
});

export const Route = Object.freeze({ HEALTH: "/health", REDIRECT: "/redirect" });

export const HttpStatus = Object.freeze({
  OK: 200,
  NOT_MODIFIED: 304,
  METHOD_NOT_ALLOWED: 405,
  NOT_IMPLEMENTED: 501,
});

export const WorkerLimits = Object.freeze({
  CACHE_MAX_AGE_SEC: 60,
  TIMEOUT_MS: 4000,
  CRON_WINDOW_MIN: 5,
});

export const FIXED_HOLIDAYS = Object.freeze(
  /** @type {readonly (readonly [number, number])[]} */ ([
    [1, 1],
    [7, 4],
    [12, 25],
  ])
);

export const FLOATING_HOLIDAYS = Object.freeze(
  /** @type {readonly (readonly [number, string, number, number])[]} */ ([
    [5, "Mon", 25, 31],
    [9, "Mon", 1, 7],
    [11, "Thu", 22, 28],
  ])
);
