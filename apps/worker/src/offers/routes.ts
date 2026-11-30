import { Hono } from "hono";
import type { AppEnv } from "../api.js";
import { createDb } from "../db/client.js";
import type { AppDeps } from "../deps.js";
import { listOffers } from "./daily.js";

/** Public Offers route (`/api/v1/offers`): unauthenticated, read-only. */
export function offerRoutes(deps: AppDeps) {
  return new Hono<AppEnv>().get("/offers", async (c) => {
    const data = await listOffers(createDb(c.env.DB), deps.now());
    return c.json(data, 200);
  });
}
