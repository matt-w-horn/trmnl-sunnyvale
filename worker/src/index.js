import { buildBoardPayload, shouldPushWebhook } from "./caltrain.js";
import { SCHEDULE } from "./schedule.js";

function jsonResponse(body, status = 200, maxAge = 60) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": `public, max-age=${maxAge}`,
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export default {
  async fetch(request, env = {}) {
    if (request.method !== "GET" && request.method !== "HEAD") {
      return jsonResponse({ error: "Method Not Allowed" }, 405, 0);
    }

    const url = new URL(request.url);
    if (url.pathname === "/health") {
      return jsonResponse(
        {
          ok: true,
          has_api_key: Boolean(env?.API_511_KEY),
          has_webhook_url: Boolean(env?.TRMNL_WEBHOOK_URL),
          has_redirect_image_url: Boolean(env?.REDIRECT_IMAGE_URL),
          feed_start: SCHEDULE.feed_start,
          feed_end: SCHEDULE.feed_end,
        },
        200,
        0
      );
    }

    const forceFallback = url.searchParams.get("mode") === "schedule";
    const apiKey = env?.API_511_KEY || "";

    let payload;
    try {
      payload = await buildBoardPayload({
        apiKey,
        now: new Date(),
        forceFallback,
        timeoutMs: 4000,
      });
    } catch {
      payload = await buildBoardPayload({
        apiKey: "",
        now: new Date(),
        forceFallback: true,
      });
    }

    // TRMNL Redirect Plugin endpoint: returns dynamic post-departure sleep (`refresh_rate`).
    if (url.pathname === "/redirect") {
      if (!env?.REDIRECT_IMAGE_URL) {
        return jsonResponse(
          {
            error: "REDIRECT_IMAGE_URL is not configured",
            next_refresh_seconds: payload.next_refresh_seconds,
          },
          501,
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
        200,
        0
      );
    }

    return jsonResponse(payload, 200, 60);
  },

  // Cloudflare Cron Trigger (`*/5 * * * *`): pushes TRMNL Webhook right after Sunnyvale departures.
  async scheduled(event, env = {}, ctx = null) {
    if (!env?.TRMNL_WEBHOOK_URL) return;
    const now = event?.scheduledTime ? new Date(event.scheduledTime) : new Date();
    if (!shouldPushWebhook(now, { windowMin: 5 })) return;

    const push = async () => {
      const payload = await buildBoardPayload({
        apiKey: env?.API_511_KEY || "",
        now,
        timeoutMs: 4000,
      });
      const res = await fetch(env.TRMNL_WEBHOOK_URL, {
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
