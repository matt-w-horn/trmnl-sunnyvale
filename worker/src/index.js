import { BoardSource, HttpStatus, Route, WorkerLimits } from "../../src/config/constants.js";
// @ts-check
import { buildBoardPayload, shouldPushWebhook } from "./caltrain.js";
import { SCHEDULE } from "./schedule.js";

/**
 * @typedef {{ API_511_KEY?: string, TRMNL_WEBHOOK_URL?: string, REDIRECT_IMAGE_URL?: string }} WorkerEnv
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
function handleHealth(env) {
  return jsonResponse(
    {
      ok: true,
      has_api_key: Boolean(env?.API_511_KEY),
      has_webhook_url: Boolean(env?.TRMNL_WEBHOOK_URL),
      has_redirect_image_url: Boolean(env?.REDIRECT_IMAGE_URL),
      feed_start: SCHEDULE.feed_start,
      feed_end: SCHEDULE.feed_end,
    },
    HttpStatus.OK,
    0
  );
}

/**
 * @param {string} apiKey
 * @param {boolean} forceFallback
 */
async function buildPayloadSafe(apiKey, forceFallback) {
  try {
    return await buildBoardPayload({
      apiKey,
      now: new Date(),
      forceFallback,
      timeoutMs: WorkerLimits.TIMEOUT_MS,
    });
  } catch {
    return buildBoardPayload({
      apiKey: "",
      now: new Date(),
      forceFallback: true,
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
    const payload = await buildPayloadSafe(env?.API_511_KEY || "", forceFallback);

    if (url.pathname === Route.REDIRECT) {
      return handleRedirect(env, payload);
    }

    return jsonResponse(payload, HttpStatus.OK, WorkerLimits.CACHE_MAX_AGE_SEC);
  },

  /**
   * Cloudflare Cron Trigger (every 5 minutes): pushes TRMNL Webhook right after Sunnyvale departures.
   * @param {ScheduledEventLike} event
   * @param {WorkerEnv} [env]
   * @param {ExecutionContextLike | null} [ctx]
   */
  async scheduled(event, env = {}, ctx = null) {
    if (!env?.TRMNL_WEBHOOK_URL) return;
    const now = event?.scheduledTime ? new Date(event.scheduledTime) : new Date();
    if (!shouldPushWebhook(now, { windowMin: WorkerLimits.CRON_WINDOW_MIN })) return;

    const webhookUrl = env.TRMNL_WEBHOOK_URL;
    const push = async () => {
      const payload = await buildBoardPayload({
        apiKey: env?.API_511_KEY || "",
        now,
        timeoutMs: WorkerLimits.TIMEOUT_MS,
      });
      const res = await fetch(webhookUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ merge_variables: payload }),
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
