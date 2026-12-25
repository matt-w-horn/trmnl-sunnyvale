import { buildBoardPayload } from "./caltrain.js";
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
          feed_start: SCHEDULE.feed_start,
          feed_end: SCHEDULE.feed_end,
        },
        200,
        0
      );
    }

    const forceFallback = url.searchParams.get("mode") === "schedule";
    const apiKey = env?.API_511_KEY || "";

    try {
      const payload = await buildBoardPayload({
        apiKey,
        now: new Date(),
        forceFallback,
        timeoutMs: 4000,
      });
      return jsonResponse(payload, 200, 60);
    } catch {
      // Safety net: always return HTTP 200 schedule data so TRMNL never marks the plugin degraded.
      const fallback = await buildBoardPayload({
        apiKey: "",
        now: new Date(),
        forceFallback: true,
      });
      return jsonResponse(fallback, 200, 60);
    }
  },
};
