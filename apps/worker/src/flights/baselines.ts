import { FLIGHT_ORIGINS, flightOriginSchema, type FlightOrigin } from "@split/shared/flights";
import { z } from "zod";
import { sqlLiteral } from "./pipeline.js";
import {
  createSerpApiClient,
  type FetchFn,
  type SerpApiClient,
  type SerpApiKeys,
} from "./serpapi.js";

const DAY_MS = 86_400_000;
/** A stored Baseline is reused for 30 days, then fetched again (ADR 0013). */
export const BASELINE_TTL_MS = 30 * DAY_MS;
/** Baseline requests the Baseline key may spend in a daily run (ADR 0014). */
export const BASELINE_REQUESTS_PER_DAY = 8;

export interface BaselineRoute {
  origin: FlightOrigin;
  dest: string;
}

export interface BaselinePriceRange {
  typicalLowTwd: number;
  typicalHighTwd: number;
}

export interface TypicalRange extends BaselineRoute, BaselinePriceRange {}

const range = (origin: FlightOrigin, dests: string): BaselineRoute[] =>
  dests.split(" ").map((dest) => ({ origin, dest }));

/** The 50 Routes the seed CLI covers: the busiest Curated Destinations from each queried origin (no `TSA`, ADR 0016). */
export const CORE_BASELINE_ROUTES: readonly BaselineRoute[] = [
  ...range(
    "TPE",
    "NRT HND KIX FUK OKA CTS NGO KMJ KOJ HIJ SDJ ICN PUS CJU BKK CNX SIN KUL DAD SGN HAN MNL DPS HKT BKI PQC CEB HKG MFM PVG PEK CAN SZX LHR CDG LAX SFO SYD",
  ),
  ...range("KHH", "NRT KIX FUK OKA CTS ICN BKK SIN KUL HKG DAD MNL"),
];

const googleFlightsSchema = z.object({
  price_insights: z.object({
    typical_price_range: z.tuple([z.number().positive(), z.number().positive()]),
  }),
});

const dateAfter = (digestDate: string, days: number): string =>
  new Date(Date.parse(`${digestDate}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

// shortcut: extend Lunar New Year dates before 2030.
const LUNAR_NEW_YEAR_DATES = ["2027-02-06", "2028-01-26", "2029-02-13", "2030-02-03"] as const;

function isHolidayProbeWindow(outboundDate: string, returnDate: string): boolean {
  const year = Number(outboundDate.slice(0, 4));
  const yearEndWindows: ReadonlyArray<[string, string]> = [
    [`${String(year - 1)}-12-20`, `${String(year)}-01-05`],
    [`${String(year)}-12-20`, `${String(year + 1)}-01-05`],
  ];
  for (const [start, end] of yearEndWindows) {
    if (outboundDate <= end && returnDate >= start) return true;
  }
  for (const lny of LUNAR_NEW_YEAR_DATES) {
    if (outboundDate <= dateAfter(lny, 7) && returnDate >= dateAfter(lny, -7)) return true;
  }
  return false;
}

/**
 * Picks an ordinary midweek probe window for `google_flights` `typical_price_range` (ADR 0018):
 * Tuesday–Thursday about 30 days after `digestDate`, returning 6 nights later, advancing one week
 * at a time until clear of year-end (12/20–1/5) and Lunar New Year (±7 days).
 */
export function baselineProbeDates(digestDate: string): {
  outboundDate: string;
  returnDate: string;
} {
  let outboundDate = dateAfter(digestDate, 30);
  while (![2, 3, 4].includes(new Date(`${outboundDate}T00:00:00Z`).getUTCDay())) {
    outboundDate = dateAfter(outboundDate, 1);
  }
  while (isHolidayProbeWindow(outboundDate, dateAfter(outboundDate, 6))) {
    outboundDate = dateAfter(outboundDate, 7);
  }
  return { outboundDate, returnDate: dateAfter(outboundDate, 6) };
}

/**
 * One `google_flights` request for a Route's typical price range. A failed request, or an answer
 * without a usable range, is `null`: it is never stored, so the next run asks again.
 */
export async function fetchTypicalRange(
  client: SerpApiClient,
  route: BaselineRoute,
  digestDate: string,
): Promise<TypicalRange | null> {
  const { outboundDate, returnDate } = baselineProbeDates(digestDate);
  const parsed = googleFlightsSchema.safeParse(
    await client.get("baseline", {
      engine: "google_flights",
      departure_id: route.origin,
      arrival_id: route.dest,
      type: "1",
      outbound_date: outboundDate,
      return_date: returnDate,
      currency: "TWD",
      hl: "en",
      gl: "tw",
    }),
  );
  if (!parsed.success) return null;
  const [low, high] = parsed.data.price_insights.typical_price_range;
  if (low > high) return null;
  return {
    ...route,
    typicalLowTwd: Math.round(low),
    typicalHighTwd: Math.round(high),
  };
}

/** Fetches ranges one after another with the Baseline key; Routes that got no usable answer are left out. */
export async function fetchTypicalRanges(
  env: SerpApiKeys,
  routes: readonly BaselineRoute[],
  now: number,
  upstreamFetch: FetchFn = (input, init) => fetch(input, init),
  digestDate = new Date(now + 8 * 3_600_000).toISOString().slice(0, 10),
): Promise<TypicalRange[]> {
  const client = createSerpApiClient(env, upstreamFetch);
  const ranges: TypicalRange[] = [];
  for (const route of routes) {
    const found = await fetchTypicalRange(client, route, digestDate);
    if (found !== null) ranges.push(found);
  }
  return ranges;
}

/** `INSERT OR REPLACE` statements (one per line, `;` separated) for `wrangler d1 execute --file`. */
export function formatBaselineSql(ranges: readonly TypicalRange[], now: number): string {
  if (ranges.length === 0) return "";
  return `${ranges
    .map(
      (r) =>
        `INSERT OR REPLACE INTO flight_baselines (origin, destination, typical_low_twd, typical_high_twd, fetched_at) VALUES ('${r.origin}', '${r.dest.replaceAll("'", "''")}', ${sqlLiteral(r.typicalLowTwd)}, ${sqlLiteral(r.typicalHighTwd)}, ${sqlLiteral(now)})`,
    )
    .join(";\n")};\n`;
}

export const baselineKey = (origin: string, dest: string): string => `${origin}-${dest}`;

/** The Routes with no Baseline inside its 30 days: what a manual refresh has to fetch. */
export const staleBaselineRoutes = (
  routes: readonly BaselineRoute[],
  fresh: ReadonlyMap<string, unknown>,
): BaselineRoute[] => routes.filter((r) => !fresh.has(baselineKey(r.origin, r.dest)));

/** The SELECT that reads the Baselines still within their 30 days, for `wrangler d1 execute --json`. */
export const freshBaselinesSql = (now: number): string =>
  `SELECT origin, destination, typical_low_twd, typical_high_twd FROM flight_baselines WHERE fetched_at >= ${sqlLiteral(now - BASELINE_TTL_MS)}`;

/** The SELECT that reads active-origin Baselines older than `beforeMs`, for `--before` backfill. */
export const baselinesBeforeSql = (beforeMs: number): string =>
  `SELECT origin, destination FROM flight_baselines WHERE fetched_at < ${sqlLiteral(beforeMs)} AND origin IN (${FLIGHT_ORIGINS.map((o) => sqlLiteral(o)).join(", ")}) ORDER BY origin, destination`;

const wranglerRowsSchema = z.array(
  z.object({
    results: z.array(
      z.object({
        origin: z.string(),
        destination: z.string(),
        typical_low_twd: z.number(),
        typical_high_twd: z.number(),
      }),
    ),
  }),
);

const wranglerRouteRowsSchema = z.array(
  z.object({
    results: z.array(
      z.object({
        origin: flightOriginSchema,
        destination: z.string(),
      }),
    ),
  }),
);

/** Typical price ranges by `ORIGIN-DEST` out of `wrangler d1 execute --json` stdout of `freshBaselinesSql`. */
export function parseWranglerBaselines(stdout: string): Map<string, BaselinePriceRange> {
  const rows = wranglerRowsSchema.parse(JSON.parse(stdout)).flatMap((r) => r.results);
  return new Map(
    rows.map((r) => [
      baselineKey(r.origin, r.destination),
      { typicalLowTwd: r.typical_low_twd, typicalHighTwd: r.typical_high_twd },
    ]),
  );
}

/** Active-origin routes out of `wrangler d1 execute --json` stdout of `baselinesBeforeSql`. */
export function parseWranglerBaselineRoutes(stdout: string): BaselineRoute[] {
  const rows = wranglerRouteRowsSchema.parse(JSON.parse(stdout)).flatMap((r) => r.results);
  return rows.map((r) => ({ origin: r.origin, dest: r.destination }));
}
