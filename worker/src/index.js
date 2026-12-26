import {
  BoardLimits,
  BoardSource,
  HttpStatus,
  Route,
  TempUnit,
  Theme,
  TimeFormat,
  WorkerLimits,
} from "../../src/config/constants.js";
// @ts-check
import { BoardBuilder, buildBoardPayload, shouldPushWebhook } from "./caltrain.js";
import { SCHEDULE } from "./schedule.js";

/**
 * @typedef {{ API_511_KEY?: string, TRMNL_WEBHOOK_URL?: string, REDIRECT_IMAGE_URL?: string, THEME?: string, TIME_FORMAT?: string, TEMP_UNIT?: string, WEATHER_LOCATION?: string, MIN_LEAD_MIN?: string }} WorkerEnv
 * @typedef {{ scheduledTime?: number }} ScheduledEventLike
 * @typedef {{ waitUntil?: (promise: Promise<unknown>) => void }} ExecutionContextLike
 */

/**
 * @param {unknown} body
 * @param {number} [status]
 * @param {number} [maxAge]
 */
function jsonResponse(body, status = HttpStatus.OK, maxAge = WorkerLimits.CACHE_MAX_AGE_SEC) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": `public, max-age=${maxAge}`,
      "X-Content-Type-Options": "nosniff",
    },
  });
}

/** @param {WorkerEnv} env */
function parseWorkerPrefs(env) {
  const minLeadMin = BoardBuilder.parseLeadMin(env?.MIN_LEAD_MIN);
  const theme =
    String(env?.THEME || "")
      .trim()
      .toLowerCase() === Theme.LIGHT
      ? Theme.LIGHT
      : Theme.DARK;
  const use24h =
    String(env?.TIME_FORMAT || "")
      .trim()
      .toLowerCase() === TimeFormat.H24;
  const tempUnit =
    String(env?.TEMP_UNIT || "")
      .trim()
      .toLowerCase() === TempUnit.CELSIUS
      ? TempUnit.CELSIUS
      : TempUnit.FAHRENHEIT;
  const weatherLocation = String(env?.WEATHER_LOCATION || "").trim();
  return { minLeadMin, theme, use24h, tempUnit, weatherLocation };
}

/**
 * Strips worker-only fields so webhook POST payloads stay cleanly under TRMNL's 5KB cap.
 * @param {Awaited<ReturnType<typeof buildBoardPayload>>} payload
 */
function toWebhookMergeVars(payload) {
  const { as_of: _ao, next_refresh_seconds: _nr, nb, sb, ...rest } = payload;
  /** @param {typeof nb} rows */
  const slim = (rows) => rows.map(({ svc_title: _st, dur: _du, dest: _ds, ...r }) => r);
  return { ...rest, nb: slim(nb), sb: slim(sb) };
}

/** @param {WorkerEnv} env */
function handleHealth(env) {
  return jsonResponse(
    {
      ok: true,
      has_api_key: Boolean(env?.API_511_KEY),
      has_webhook_url: Boolean(env?.TRMNL_WEBHOOK_URL),
      has_redirect_image_url: Boolean(env?.REDIRECT_IMAGE_URL),
      min_lead_min: BoardBuilder.parseLeadMin(env?.MIN_LEAD_MIN),
      feed_start: SCHEDULE.feed_start,
      feed_end: SCHEDULE.feed_end,
    },
    HttpStatus.OK,
    0
  );
}

/**
 * @param {WorkerEnv} env
 * @param {boolean} forceFallback
 */
async function buildPayloadSafe(env, forceFallback) {
  const prefs = parseWorkerPrefs(env);
  try {
    return await buildBoardPayload({
      apiKey: env?.API_511_KEY || "",
      now: new Date(),
      forceFallback,
      timeoutMs: WorkerLimits.TIMEOUT_MS,
      ...prefs,
    });
  } catch {
    return buildBoardPayload({
      apiKey: "",
      now: new Date(),
      forceFallback: true,
      ...prefs,
    });
  }
}

/**
 * @param {WorkerEnv} env
 * @param {Awaited<ReturnType<typeof buildBoardPayload>>} payload
 */
function handleRedirect(env, payload) {
  if (!env?.REDIRECT_IMAGE_URL) {
    return jsonResponse(
      {
        error: "REDIRECT_IMAGE_URL is not configured",
        next_refresh_seconds: payload.next_refresh_seconds,
      },
      HttpStatus.NOT_IMPLEMENTED,
      0
    );
  }
  const stamp = `${payload.source}-${payload.nb[0]?.train || "none"}-${payload.sb[0]?.train || "none"}-${payload.wx?.now || "wx"}`;
  return jsonResponse(
    {
      image_url: env.REDIRECT_IMAGE_URL,
      filename: `sunnyvale-${stamp.replace(/[^a-zA-Z0-9_-]/g, "")}`,
      refresh_rate: payload.next_refresh_seconds,
    },
    HttpStatus.OK,
    0
  );
}

export default {
  /**
   * @param {Request} request
   * @param {WorkerEnv} [env]
   */
  async fetch(request, env = {}) {
    if (request.method !== "GET" && request.method !== "HEAD") {
      return jsonResponse({ error: "Method Not Allowed" }, HttpStatus.METHOD_NOT_ALLOWED, 0);
    }

    const url = new URL(request.url);
    if (url.pathname === Route.HEALTH) {
      return handleHealth(env);
    }

    const forceFallback = url.searchParams.get("mode") === BoardSource.SCHEDULE;
    const payload = await buildPayloadSafe(env, forceFallback);

    if (url.pathname === Route.REDIRECT) {
      return handleRedirect(env, payload);
    }

    return jsonResponse(payload, HttpStatus.OK, WorkerLimits.CACHE_MAX_AGE_SEC);
  },

  /**
   * Cloudflare Cron Trigger (every 2 minutes): pushes TRMNL Webhook right as Sunnyvale trains
   * cross the lead-time rollover threshold (depMin - minLeadMin).
   * @param {ScheduledEventLike} event
   * @param {WorkerEnv} [env]
   * @param {ExecutionContextLike | null} [ctx]
   */
  async scheduled(event, env = {}, ctx = null) {
    if (!env?.TRMNL_WEBHOOK_URL) return;
    const now = event?.scheduledTime ? new Date(event.scheduledTime) : new Date();
    const prefs = parseWorkerPrefs(env);
    if (
      !shouldPushWebhook(now, {
        windowMin: WorkerLimits.CRON_WINDOW_MIN,
        leadMin: prefs.minLeadMin ?? BoardLimits.DEFAULT_LEAD_MIN,
      })
    ) {
      return;
    }

    const webhookUrl = env.TRMNL_WEBHOOK_URL;
    const push = async () => {
      const payload = await buildBoardPayload({
        apiKey: env?.API_511_KEY || "",
        now,
        timeoutMs: WorkerLimits.TIMEOUT_MS,
        ...prefs,
      });
      const res = await fetch(webhookUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ merge_variables: toWebhookMergeVars(payload) }),
      });
      if (!res.ok) {
        throw new Error(`TRMNL webhook push failed with HTTP ${res.status}`);
      }
    };

    if (ctx && typeof ctx.waitUntil === "function") {
      ctx.waitUntil(push());
    } else {
      await push();
    }
  },
};
