import {
  DEAL_SIGNAL_MIN_PCT,
  FLIGHT_ORIGINS,
  getDefaultDailyFlights,
  getDestinationMeta,
  withinDepartureWindow,
  type DailyFlightItem,
  type DailyFlightsResponse,
} from "@split/shared/flights";
import { asc, gte } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { dailyFlights, dailyFlightsRuns } from "../db/schema.js";
import { resolveBaselines } from "./baseline-store.js";
import {
  collectDailyFlights,
  FARE_RETENTION_MS,
  logDailyFlightsSummary,
  mergeRetainedDailyFlights,
  parseAirlinesJson,
  taipeiDate,
  type FlightCandidate,
  type FlightSource,
} from "./pipeline.js";
import { serpApiFlightSource, type SerpApiKeys } from "./serpapi.js";

export { serpApiFlightSource, taipeiDate, type FlightCandidate, type FlightSource };

const D1_INSERT_CHUNK_SIZE = 8;
/** A completed run (and its rolling fares) stays authoritative for 72 hours (ADR 0020). */
const RUN_FRESH_MS = FARE_RETENTION_MS;

/**
 * Collects today's qualifying deals and merges them with unscanned 72-hour rolling deals in one
 * atomic D1 batch (ADR 0020). A run that got no answer from upstream writes nothing: the previous
 * board stays until its 72 hours are up.
 */
export async function refreshDailyFlights(
  db: Db,
  source: FlightSource,
  now: number,
  env: SerpApiKeys = {},
): Promise<DailyFlightItem[]> {
  const collected = await collectDailyFlights(source, now, (routes, digestDate) =>
    resolveBaselines(db, routes, now, digestDate, env),
  );
  logDailyFlightsSummary("daily_flights_refresh_summary", collected);
  if (!collected.completed) return [];

  const existing = await db.select().from(dailyFlights);
  const { rows, items } = mergeRetainedDailyFlights(existing, collected, now);

  // The marker says "completed with zero fares" (empty board) when no fare survives the merge.
  const marker = db
    .insert(dailyFlightsRuns)
    .values({ id: 1, digestDate: collected.digestDate, completedAt: now })
    .onConflictDoUpdate({
      target: dailyFlightsRuns.id,
      set: { digestDate: collected.digestDate, completedAt: now },
    });
  // D1 allows at most 100 bound parameters per query (12 columns * 8 rows = 96).
  const insertStmts = [];
  for (let i = 0; i < rows.length; i += D1_INSERT_CHUNK_SIZE) {
    insertStmts.push(db.insert(dailyFlights).values(rows.slice(i, i + D1_INSERT_CHUNK_SIZE)));
  }
  await db.batch([db.delete(dailyFlights), marker, ...insertStmts]);

  return items;
}

function buildFallbackResponse(now: number): DailyFlightsResponse {
  const today = taipeiDate(now);
  return {
    date: today,
    updatedAt: new Date(now).toISOString(),
    items: withinDepartureWindow(getDefaultDailyFlights(today), today),
    isFallback: true,
  };
}

/** Reads the rolling 72-hour daily flight deals from D1, or falls back to curated deals. */
export async function listDailyFlights(db: Db, now: number): Promise<DailyFlightsResponse> {
  const today = taipeiDate(now);
  const isFresh = (writtenAt: number): boolean => now - writtenAt <= RUN_FRESH_MS;
  const [run] = await db.select().from(dailyFlightsRuns).limit(1);
  if (run === undefined || !isFresh(run.completedAt)) {
    return buildFallbackResponse(now);
  }

  const rows = await db
    .select()
    .from(dailyFlights)
    .where(gte(dailyFlights.createdAt, now - FARE_RETENTION_MS))
    .orderBy(asc(dailyFlights.priceTwd));

  const served: readonly string[] = FLIGHT_ORIGINS;
  const upcomingRows = withinDepartureWindow(
    rows.filter(
      (row) =>
        served.includes(row.origin) &&
        row.tag !== "normal" &&
        row.discountPct >= DEAL_SIGNAL_MIN_PCT,
    ),
    today,
  );

  const items: DailyFlightItem[] = upcomingRows.map((row) => {
    const meta = getDestinationMeta(row.destination);
    return {
      id: row.id,
      origin: row.origin,
      dest: row.destination,
      region: meta?.region ?? "jp",
      outDate: row.outDate,
      inDate: row.inDate,
      priceTwd: row.priceTwd,
      discountPct: row.discountPct,
      tag: row.tag,
      airlines: parseAirlinesJson(row.airlinesJson),
      transfers: row.transfers,
    };
  });

  return {
    date: run.digestDate,
    updatedAt: new Date(run.completedAt).toISOString(),
    items,
    isFallback: false,
  };
}
