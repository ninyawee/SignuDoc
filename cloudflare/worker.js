// Custom Worker entry. The fetch handler is the one OpenNext generates.
// Cron turns the schedules in wrangler.jsonc into the same internal routes
// Vercel cron calls (vercel.json). https://opennext.js.org/cloudflare/howtos/custom-worker

import "./wasm-preload.js";
import openNextWorker from "../.open-next/worker.js";

/**
 * @param {Request} request
 * @param {Record<string, unknown>} env
 * @param {ExecutionContext} ctx
 */
function handleFetch(request, env, ctx) {
  globalThis.__signudocDbEpoch = (globalThis.__signudocDbEpoch ?? 0) + 1;

  return openNextWorker.fetch(request, env, ctx);
}

/** @type {Record<string, string>} */
const CRON_PATHS = {
  "0 8 * * *": "/api/internal/backup",
  "0 9 * * *": "/api/internal/retention",
  "30 9 * * *": "/api/internal/webhooks",
};

const worker = {
  /**
   * @param {Request} request
   * @param {Record<string, unknown>} env
   * @param {ExecutionContext} ctx
   */
  fetch(request, env, ctx) {
    return handleFetch(request, env, ctx);
  },

  /**
   * @param {ScheduledController} controller
   * @param {Record<string, unknown>} env
   * @param {ExecutionContext} ctx
   */
  async scheduled(controller, env, ctx) {
    const path = CRON_PATHS[controller.cron];

    if (!path) {
      console.error(
        JSON.stringify({
          cron: controller.cron,
          message: "No route for this schedule.",
          source: "signudoc",
          type: "cron",
        }),
      );
      return;
    }

    const configuredOrigin =
      typeof env.APP_URL === "string" ? env.APP_URL.trim() : "";
    const origin =
      configuredOrigin.length > 0
        ? configuredOrigin
        : "https://sign.saa-coop.org";
    const secret = env.CRON_SECRET ?? env.RETENTION_JOB_SECRET;
    const headers = new Headers();

    if (typeof secret === "string" && secret.length > 0) {
      headers.set("authorization", `Bearer ${secret}`);
    }

    const request = new Request(new URL(path, origin), {
      headers,
      method: "GET",
    });

    ctx.waitUntil(
      handleFetch(request, env, ctx).then(async (response) => {
        await response.arrayBuffer();

        if (!response.ok) {
          console.error(
            JSON.stringify({
              path,
              source: "signudoc",
              status: response.status,
              type: "cron",
            }),
          );
        }
      }),
    );
  },
};

export default worker;
