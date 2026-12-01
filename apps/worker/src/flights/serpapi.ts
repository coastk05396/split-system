import { parseExploreAirlines, type FlightOrigin } from "@split/shared/flights";
import { z } from "zod";
import type { FlightCandidate, FlightSource } from "./pipeline.js";

const SERPAPI_URL = "https://serpapi.com/search.json";
/** Google Knowledge Graph ids that scope an Explore query to a continent. */
const EUROPE = "/m/02j9z";
const NORTH_AMERICA = "/m/059g4";
const OCEANIA = "/m/05nrg";
/** West Asia (Turkey, the Gulf, Egypt, Jordan) as one Explore area, verified live (ADR 0014). */
const MIDDLE_EAST = "/m/04wsz";
/** Country Knowledge Graph ids (ADR 0014, 0016), verified live. */
const JAPAN = "/m/03_3d";
const SOUTH_KOREA = "/m/06qd3";
const CANADA = "/m/0d060g";
const QUERY_TIMEOUT_MS = 20_000;
/** HTTP statuses that mean a role's key is spent or refused: that role is skipped for the run. */
const KEY_REFUSED_STATUSES: ReadonlySet<number> = new Set([401, 403, 429]);
const KEY_REFUSED_MESSAGE = /run out of searches|out of searches|invalid api key|throughput/i;
/** Upcoming calendar months queried on top of the default viewport, within Explore's open 6 months. */
const MONTH_POOL_SIZE = 5;

export type FetchFn = (
  input: string,
  init?: { signal?: AbortSignal },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

/** Which Worker secret pays for a request (ADR 0014): roles never borrow each other's key. */
export type SerpApiRole = "baseline" | "short" | "long" | "long2";

export interface SerpApiKeys {
  SERPAPI_KEY_BASELINE?: string;
  SERPAPI_KEY_SHORT?: string;
  SERPAPI_KEY_LONG?: string;
  SERPAPI_KEY_LONG2?: string;
}

const ROLE_KEY_VARIABLE: Record<SerpApiRole, keyof SerpApiKeys> = {
  baseline: "SERPAPI_KEY_BASELINE",
  short: "SERPAPI_KEY_SHORT",
  long: "SERPAPI_KEY_LONG",
  long2: "SERPAPI_KEY_LONG2",
};

/**
 * One `google_travel_explore` request: where from, which continent, optionally one calendar month (1-12),
 * and optionally a trip duration preset (1 = weekend/short trip, 2 = 1 week, 3 = 2 weeks).
 */
export interface ExploreQuery {
  origin: FlightOrigin;
  arrivalAreaId?: string;
  month?: number;
  travelDuration?: 1 | 2 | 3;
}

const DAY_MS = 86_400_000;

/** Next 5 calendar months (1-12) inside Explore's window in chronological order, never the current month. */
function upcomingMonths(digestDate: string): [number, number, number, number, number] {
  const [year, month] = digestDate.split("-").map(Number) as [number, number];
  // Date.UTC's month is 0-based, so `month + i` is i+1 months ahead.
  return Array.from({ length: MONTH_POOL_SIZE }, (_, i) => {
    return new Date(Date.UTC(year, month + i, 1)).getUTCMonth() + 1;
  }) as [number, number, number, number, number];
}

/** Deterministic 3-day rotation slot (`0 | 1 | 2`) for chronological month sweeping (ADR 0020). */
function rotationSlot(digestDate: string): 0 | 1 | 2 {
  const epochDay = Math.floor(Date.parse(`${digestDate}T00:00:00Z`) / DAY_MS);
  return (((epochDay % 3) + 3) % 3) as 0 | 1 | 2;
}

/**
 * Builds today's 24-query Explore plan (8 per role: `short`, `long`, `long2`, ADR 0020):
 * sweeps the next 5 calendar months chronologically nearest-to-farthest across 3 days, mixes in
 * `travel_duration=1` short trips, and uses `long2`'s 3 freed slots to boost Japan and KHH.
 */
function buildDailyExplorePlan(
  digestDate: string,
): Array<{ role: SerpApiRole; query: ExploreQuery }> {
  const [m1, m2, m3, m4, m5] = upcomingMonths(digestDate);
  const slot = rotationSlot(digestDate);
  const tag = (role: SerpApiRole, queries: ExploreQuery[]) =>
    queries.map((query) => ({ role, query }));

  const shortFixed: ExploreQuery[] = [
    { origin: "TPE" },
    { origin: "KHH" },
    { origin: "TPE", arrivalAreaId: JAPAN },
    { origin: "KHH", arrivalAreaId: JAPAN },
    { origin: "KHH", arrivalAreaId: SOUTH_KOREA },
  ];
  const shortRotating: readonly [ExploreQuery[], ExploreQuery[], ExploreQuery[]] = [
    [
      { origin: "TPE", month: m1 },
      { origin: "TPE", month: m2 },
      { origin: "TPE", arrivalAreaId: SOUTH_KOREA, month: m1 },
    ],
    [
      { origin: "TPE", month: m3 },
      { origin: "TPE", month: m4 },
      { origin: "TPE", arrivalAreaId: SOUTH_KOREA, month: m2 },
    ],
    [
      { origin: "TPE", month: m5 },
      { origin: "TPE", arrivalAreaId: SOUTH_KOREA, month: m3 },
      { origin: "TPE", travelDuration: 1 },
    ],
  ];

  const longFixed: ExploreQuery[] = [EUROPE, NORTH_AMERICA, OCEANIA, MIDDLE_EAST, CANADA].map(
    (arrivalAreaId) => ({ origin: "TPE", arrivalAreaId }),
  );
  const longMonthFor = (m: number): ExploreQuery[] =>
    [EUROPE, NORTH_AMERICA, OCEANIA].map((arrivalAreaId) => ({
      origin: "TPE",
      arrivalAreaId,
      month: m,
    }));
  const longRotating: readonly [ExploreQuery[], ExploreQuery[], ExploreQuery[]] = [
    longMonthFor(m1),
    longMonthFor(m3),
    longMonthFor(m5),
  ];

  const long2Slots: readonly [ExploreQuery[], ExploreQuery[], ExploreQuery[]] = [
    [
      ...longMonthFor(m2),
      { origin: "TPE", arrivalAreaId: MIDDLE_EAST, month: m1 },
      { origin: "TPE", arrivalAreaId: CANADA, month: m1 },
      { origin: "TPE", arrivalAreaId: JAPAN, month: m1 },
      { origin: "TPE", arrivalAreaId: JAPAN, month: m2 },
      { origin: "KHH", month: m1 },
    ],
    [
      ...longMonthFor(m4),
      { origin: "TPE", arrivalAreaId: MIDDLE_EAST, month: m2 },
      { origin: "TPE", arrivalAreaId: MIDDLE_EAST, month: m3 },
      { origin: "TPE", arrivalAreaId: JAPAN, month: m3 },
      { origin: "TPE", arrivalAreaId: JAPAN, month: m4 },
      { origin: "KHH", month: m2 },
    ],
    [
      { origin: "TPE", arrivalAreaId: CANADA, month: m2 },
      { origin: "TPE", arrivalAreaId: CANADA, month: m3 },
      { origin: "TPE", arrivalAreaId: CANADA, month: m4 },
      { origin: "TPE", arrivalAreaId: MIDDLE_EAST, month: m4 },
      { origin: "TPE", arrivalAreaId: MIDDLE_EAST, month: m5 },
      { origin: "TPE", arrivalAreaId: JAPAN, month: m5 },
      { origin: "KHH", month: m3 },
      { origin: "TPE", arrivalAreaId: JAPAN, travelDuration: 1 },
    ],
  ];

  return [
    ...tag("short", [...shortFixed, ...shortRotating[slot]]),
    ...tag("long", [...longFixed, ...longRotating[slot]]),
    ...tag("long2", long2Slots[slot]),
  ];
}

const exploreDestinationSchema = z.object({
  flight_price: z.number().positive(),
  start_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  end_date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullish(),
  number_of_stops: z.number().int().min(0).nullish(),
  airline: z.string().nullish(),
  airline_code: z.string().nullish(),
  destination_airport: z.object({ code: z.string() }).nullish(),
});

const exploreResponseSchema = z.object({ destinations: z.array(z.unknown()).optional() });

/**
 * SerpApi requests, each paid for by its role's own key (ADR 0014). A role whose key is missing or blank,
 * or that answered 401, 403, 429 or an out-of-searches / invalid-key error, is skipped for the rest of
 * the client's life with one log line (the role, never the key); the other roles carry on. `get`
 * resolves to the parsed body, or `null` when the request failed or its role is skipped.
 */
export function createSerpApiClient(env: SerpApiKeys, upstreamFetch: FetchFn) {
  const skipped = new Set<SerpApiRole>();
  let calls = 0;
  return {
    calls: () => calls,
    async get(role: SerpApiRole, params: Record<string, string>): Promise<unknown> {
      if (skipped.has(role)) return null;
      const key = env[ROLE_KEY_VARIABLE[role]]?.trim();
      if (key === undefined || key === "") {
        skipped.add(role);
        console.warn(
          JSON.stringify({ event: "serpapi_role_skipped", role, reason: "missing_key" }),
        );
        return null;
      }
      const url = new URL(SERPAPI_URL);
      for (const [name, value] of Object.entries(params)) url.searchParams.set(name, value);
      url.searchParams.set("api_key", key);
      // A cleared timer (not `AbortSignal.timeout`) so a run leaves no pending timeouts behind.
      const abort = new AbortController();
      const timer = setTimeout(() => {
        abort.abort();
      }, QUERY_TIMEOUT_MS);
      calls += 1;
      try {
        const res = await upstreamFetch(url.toString(), { signal: abort.signal });
        const body: unknown = await res.json().catch(() => null);
        const message =
          typeof body === "object" && body !== null && "error" in body ? String(body.error) : null;
        if (
          KEY_REFUSED_STATUSES.has(res.status) ||
          (message !== null && KEY_REFUSED_MESSAGE.test(message))
        ) {
          skipped.add(role);
          console.warn(JSON.stringify({ event: "serpapi_key_refused", role, status: res.status }));
          return null;
        }
        if (!res.ok || message !== null) {
          console.warn(JSON.stringify({ event: "serpapi_query_failed", status: res.status }));
          return null;
        }
        return body;
      } catch (error) {
        // Only the error class: a fetch error message can echo the request URL, and with it `api_key`.
        console.warn(
          JSON.stringify({
            event: "serpapi_query_failed",
            error: error instanceof Error ? error.name : "Error",
          }),
        );
        return null;
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

export type SerpApiClient = ReturnType<typeof createSerpApiClient>;

/**
 * Production source backed by SerpApi `google_travel_explore` (ADR 0013, 0014, 0016, 0020). Short-haul
 * queries use the short key; Europe, North America, Oceania, the Middle East and Canada the long key,
 * with the long2 key boosting both remaining long-haul months and short-haul Japan/KHH queries. Queries
 * run one after another; a failed query, or one whose role is skipped, is left out.
 */
export function serpApiFlightSource(
  env: SerpApiKeys,
  upstreamFetch: FetchFn = (input, init) => fetch(input, init),
): FlightSource {
  let upstreamCalls = 0;
  let answered = 0;

  return {
    upstreamCalls: () => upstreamCalls,
    answeredQueries: () => answered,

    async fetchCandidates(digestDate) {
      answered = 0;
      const client = createSerpApiClient(env, upstreamFetch);
      const candidates: FlightCandidate[] = [];

      for (const { role, query } of buildDailyExplorePlan(digestDate)) {
        const parsed = exploreResponseSchema.safeParse(
          await client.get(role, {
            engine: "google_travel_explore",
            departure_id: query.origin,
            type: "1",
            ...(query.arrivalAreaId === undefined ? {} : { arrival_area_id: query.arrivalAreaId }),
            // Explore answers `stops` with `month` with empty results (probed 2026-11-26), so a month
            // query relies on admission's 3-stop guard; else at most 2 stops (ADR 0016).
            ...(query.month === undefined ? { stops: "3" } : { month: String(query.month) }),
            ...(query.travelDuration === undefined
              ? {}
              : { travel_duration: String(query.travelDuration) }),
            currency: "TWD",
            hl: "en",
            gl: "tw",
          }),
        );
        if (!parsed.success) continue;
        answered += 1;
        for (const raw of parsed.data.destinations ?? []) {
          const row = exploreDestinationSchema.safeParse(raw);
          const dest = row.success ? row.data.destination_airport?.code.toUpperCase() : undefined;
          if (!row.success || dest === undefined) continue;
          candidates.push({
            id: `${digestDate}-${query.origin}-${dest}-${row.data.start_date}`.toLowerCase(),
            origin: query.origin,
            dest,
            outDate: row.data.start_date,
            inDate: row.data.end_date ?? null,
            priceTwd: Math.round(row.data.flight_price),
            airlines: parseExploreAirlines(row.data.airline_code, row.data.airline),
            transfers: row.data.number_of_stops ?? 0,
          });
        }
      }

      upstreamCalls = client.calls();
      return candidates;
    },
  };
}
