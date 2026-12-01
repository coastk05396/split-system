import { Hono } from "hono";
import type { AppEnv } from "../api.js";
import { createDb } from "../db/client.js";
import type { AppDeps } from "../deps.js";
import { listOffers } from "./daily.js";

const TAIPEI_OFFSET_MS = 8 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

function offersCacheMaxAgeSeconds(now: number): number {
  const taipeiMs = now + TAIPEI_OFFSET_MS;
  const msIntoDay = ((taipeiMs % DAY_MS) + DAY_MS) % DAY_MS;
  const secondsUntilMidnight = Math.max(0, Math.floor((DAY_MS - msIntoDay) / 1000));
  return Math.min(300, secondsUntilMidnight);
}

/** Public Offers route (`/api/v1/offers`): unauthenticated, read-only. */
export function offerRoutes(deps: AppDeps) {
  return new Hono<AppEnv>().get("/offers", async (c) => {
    const now = deps.now();
    const data = await listOffers(createDb(c.env.DB), now);
    c.header("Cache-Control", `public, max-age=${String(offersCacheMaxAgeSeconds(now))}`);
    return c.json(data, 200);
  });
}
