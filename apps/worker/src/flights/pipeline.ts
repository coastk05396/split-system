import {
  computeDealSignal,
  dealTagSchema,
  departureBounds,
  FLIGHT_ORIGINS,
  flightOriginSchema,
  getDestinationMeta,
  type DailyFlightItem,
  type DealTag,
  type FlightOrigin,
} from "@split/shared/flights";
import { z } from "zod";
import type { BaselinePriceRange } from "./baselines.js";

export interface DailyFlightRow {
  id: string;
  digestDate: string;
  origin: FlightOrigin;
  destination: string;
  outDate: string;
  inDate: string;
  priceTwd: number;
  discountPct: number;
  tag: DealTag;
  airlinesJson: string;
  transfers: number;
  createdAt: number;
}

/** One round-trip fare as the source found it, before the board's admission rules. */
export interface FlightCandidate {
  id: string;
  origin: FlightOrigin;
  dest: string;
  outDate: string;
  inDate: string | null;
  priceTwd: number;
  airlines: string[];
  transfers: number;
}

export interface FlightSource {
  fetchCandidates(digestDate: string, now?: number): Promise<FlightCandidate[]>;
  /** Upstream requests made since the last `fetchCandidates` started, for the run summary. */
  upstreamCalls?(): number;
  /** Queries of the last run that got an answer; 0 means upstream was unavailable (not "no fares"). */
  answeredQueries?(): number;
}

/** A fare with 3 or more stops is never shown. */
const MAX_STOPS_EXCLUSIVE = 3;
const TAIPEI_OFFSET_MS = 8 * 3_600_000;
/** Qualifying fares from unscanned months stay on the board for up to 72 hours (ADR 0020). */
export const FARE_RETENTION_MS = 72 * 3_600_000;

/** Stable primary key for a round-trip fare per origin, destination, and departure date. */
export const fareKey = (origin: string, dest: string, outDate: string): string =>
  `${origin}-${dest}-${outDate}`.toLowerCase();

/** Parses a persisted JSON airline code array, falling back safely if malformed. */
export function parseAirlinesJson(json: string): string[] {
  try {
    const parsed: unknown = JSON.parse(json);
    if (Array.isArray(parsed)) {
      const codes = parsed.filter((x): x is string => typeof x === "string" && x.length > 0);
      if (codes.length > 0) return codes;
    }
  } catch (error) {
    console.warn(JSON.stringify({ event: "airlines_json_parse_failed", error: String(error) }));
  }
  return ["CI"];
}

/** Current YYYY-MM-DD in Asia/Taipei (`UTC+8`). */
export function taipeiDate(now: number): string {
  return new Date(now + TAIPEI_OFFSET_MS).toISOString().slice(0, 10);
}

/** Typical price ranges by `ORIGIN-DEST` for the scanned Routes (D1, topped up upstream), see `scoringBaseline`. */
export type ResolveBaselines = (
  routes: { origin: FlightOrigin; dest: string }[],
  digestDate: string,
) => Promise<ReadonlyMap<string, BaselinePriceRange>>;

/** Baseline tiers (ADR 0014, ADR 0020): the Route's own typical range, then the same destination from TPE. */
function scoringBaseline(
  ranges: ReadonlyMap<string, BaselinePriceRange>,
  origin: FlightOrigin,
  dest: string,
): BaselinePriceRange | undefined {
  return ranges.get(`${origin}-${dest}`) ?? ranges.get(`TPE-${dest}`);
}

export interface CollectedDailyFlights {
  digestDate: string;
  candidates: number;
  /** The run got answers from upstream (even with no admissible fare), so an empty board is a real answer. */
  completed: boolean;
  /** Upstream requests this run used. */
  upstreamCalls: number;
  /** Stable `origin-dest-outDate` keys scanned in this run (including those rejected by the deal gate). */
  scannedKeys: ReadonlySet<string>;
  /** Fresh Baselines resolved for scoring in this run. */
  baselines: ReadonlyMap<string, BaselinePriceRange>;
  rows: DailyFlightRow[];
  items: DailyFlightItem[];
}

/** Logs uniform summary metrics (no secrets/PII) for scheduled and manual flight syncs. */
export function logDailyFlightsSummary(event: string, collected: CollectedDailyFlights): void {
  console.info(
    JSON.stringify({
      event,
      digestDate: collected.digestDate,
      candidates: collected.candidates,
      completed: collected.completed,
      upstreamCalls: collected.upstreamCalls,
      persisted: collected.rows.length,
    }),
  );
}

export function sqlLiteral(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return "NULL";
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new Error(`Invalid numeric SQL literal: ${String(value)}`);
    }
    return String(Math.trunc(value));
  }
  return `'${value.replaceAll("'", "''")}'`;
}

/** Formats atomic replace SQL statements for `wrangler d1 execute --file`. */
export function formatDailyFlightsSyncSql(
  rows: readonly DailyFlightRow[],
  completedRun?: { digestDate: string; at: number },
): string {
  const lines = ["DELETE FROM daily_flights;"];
  lines.push(
    completedRun
      ? `INSERT OR REPLACE INTO daily_flights_runs (id, digest_date, completed_at) VALUES (1, ${sqlLiteral(completedRun.digestDate)}, ${sqlLiteral(completedRun.at)});`
      : "DELETE FROM daily_flights_runs;",
  );
  for (const row of rows) {
    const values = [
      sqlLiteral(row.id),
      sqlLiteral(row.digestDate),
      sqlLiteral(row.origin),
      sqlLiteral(row.destination),
      sqlLiteral(row.outDate),
      sqlLiteral(row.inDate),
      sqlLiteral(row.priceTwd),
      sqlLiteral(row.discountPct),
      sqlLiteral(row.tag),
      sqlLiteral(row.airlinesJson),
      sqlLiteral(row.transfers),
      sqlLiteral(row.createdAt),
    ].join(", ");
    lines.push(
      `INSERT INTO daily_flights (id, digest_date, origin, destination, out_date, in_date, price_twd, discount_pct, tag, airlines_json, transfers, created_at) VALUES (${values});`,
    );
  }
  return `${lines.join("\n")}\n`;
}

/** The SELECT that reads stored fares inside their 72-hour rolling retention window, for `wrangler d1 execute --json`. */
export const retainedDailyFlightsSql = (now: number): string =>
  `SELECT id, digest_date, origin, destination, out_date, in_date, price_twd, discount_pct, tag, airlines_json, transfers, created_at FROM daily_flights WHERE created_at >= ${sqlLiteral(now - FARE_RETENTION_MS)}`;

const wranglerDailyFlightRowsSchema = z.array(
  z.object({
    results: z.array(
      z.object({
        id: z.string(),
        digest_date: z.string(),
        origin: flightOriginSchema,
        destination: z.string(),
        out_date: z.string(),
        in_date: z.string(),
        price_twd: z.number(),
        discount_pct: z.number(),
        tag: dealTagSchema,
        airlines_json: z.string(),
        transfers: z.number(),
        created_at: z.number(),
      }),
    ),
  }),
);

/** Parses `wrangler d1 execute --json` stdout from `retainedDailyFlightsSql` into `DailyFlightRow[]`. */
export function parseWranglerDailyFlights(stdout: string): DailyFlightRow[] {
  return wranglerDailyFlightRowsSchema
    .parse(JSON.parse(stdout))
    .flatMap((r) => r.results)
    .map((r) => ({
      id: r.id,
      digestDate: r.digest_date,
      origin: r.origin,
      destination: r.destination,
      outDate: r.out_date,
      inDate: r.in_date,
      priceTwd: r.price_twd,
      discountPct: r.discount_pct,
      tag: r.tag,
      airlinesJson: r.airlines_json,
      transfers: r.transfers,
      createdAt: r.created_at,
    }));
}

/**
 * Applies the board's admission rules to the source's fares (ADR 0020): a Curated Destination, a
 * round trip departing from tomorrow to 6 months out, under 3 stops, the cheapest fare per
 * origin × destination × departure date. A fare is admitted only when it has a fresh Baseline,
 * sits strictly below `typicalLowTwd`, and has at least a `DEAL_SIGNAL_MIN_PCT` (15%) rounded
 * discount below the midpoint; `normal` fares are dropped. Nothing is written to D1.
 */
export async function collectDailyFlights(
  source: FlightSource,
  now: number,
  resolveBaselines?: ResolveBaselines,
): Promise<CollectedDailyFlights> {
  const digestDate = taipeiDate(now);
  const candidates = await source.fetchCandidates(digestDate, now);
  const completed = (source.answeredQueries?.() ?? candidates.length) > 0;
  const window = departureBounds(digestDate);

  const cheapest = new Map<string, FlightCandidate>();
  for (const c of candidates) {
    const meta = getDestinationMeta(c.dest);
    if (meta === null || c.priceTwd <= 0) continue;
    if (c.outDate < window.from || c.outDate > window.to) continue;
    if (c.inDate === null || c.inDate <= c.outDate) continue;
    if (c.transfers >= MAX_STOPS_EXCLUSIVE || c.airlines.length === 0) continue;
    const key = fareKey(c.origin, meta.airport, c.outDate);
    const held = cheapest.get(key);
    if (held === undefined || c.priceTwd < held.priceTwd) cheapest.set(key, c);
  }

  const routes = new Map<string, { origin: FlightOrigin; dest: string }>();
  for (const c of cheapest.values()) {
    // Keyed on the Curated Destination's own airport code, the same key the baselines are stored under.
    const airport = getDestinationMeta(c.dest)?.airport;
    if (airport !== undefined)
      routes.set(`${c.origin}-${airport}`, { origin: c.origin, dest: airport });
  }
  const ranges =
    resolveBaselines === undefined || (!completed && routes.size === 0)
      ? new Map<string, BaselinePriceRange>()
      : await resolveBaselines([...routes.values()], digestDate);

  const scannedKeys = new Set(cheapest.keys());
  const rows: DailyFlightRow[] = [];
  const items: DailyFlightItem[] = [];
  for (const [id, c] of cheapest) {
    const meta = getDestinationMeta(c.dest);
    if (meta === null || c.inDate === null) continue;
    const baseline = scoringBaseline(ranges, c.origin, meta.airport);
    if (baseline === undefined) continue;
    const { discountPct, tag } = computeDealSignal(
      c.priceTwd,
      baseline.typicalLowTwd,
      baseline.typicalHighTwd,
    );
    if (tag === "normal") continue;
    rows.push({
      id,
      digestDate,
      origin: c.origin,
      destination: meta.airport,
      outDate: c.outDate,
      inDate: c.inDate,
      priceTwd: c.priceTwd,
      discountPct,
      tag,
      airlinesJson: JSON.stringify(c.airlines),
      transfers: c.transfers,
      createdAt: now,
    });
    items.push({
      id,
      origin: c.origin,
      dest: meta.airport,
      region: meta.region,
      outDate: c.outDate,
      inDate: c.inDate,
      priceTwd: c.priceTwd,
      discountPct,
      tag,
      airlines: c.airlines,
      transfers: c.transfers,
    });
  }

  return {
    digestDate,
    candidates: candidates.length,
    completed,
    upstreamCalls: source.upstreamCalls?.() ?? 0,
    scannedKeys,
    baselines: ranges,
    rows,
    items,
  };
}

/**
 * Merges today's admitted deals with previously stored rows for up to `FARE_RETENTION_MS` (72h, ADR 0020):
 * - Re-scanned route+dates (`collected.scannedKeys`) use today's result only (replaced if still a deal,
 *   or evicted immediately if no longer discounted).
 * - Unscanned rows stay up to 72 hours while inside tomorrow..6 months and still passing the deal gate
 *   against a fresh Baseline, preserving original `createdAt`/`digestDate` and normalizing legacy row IDs.
 */
export function mergeRetainedDailyFlights(
  existingRows: readonly DailyFlightRow[],
  collected: CollectedDailyFlights,
  now: number,
): { rows: DailyFlightRow[]; items: DailyFlightItem[] } {
  const window = departureBounds(collected.digestDate);
  const served: readonly string[] = FLIGHT_ORIGINS;
  const merged = new Map<string, DailyFlightRow>();

  for (const row of collected.rows) {
    merged.set(fareKey(row.origin, row.destination, row.outDate), row);
  }

  const orderedExisting = [...existingRows].sort((a, b) => b.createdAt - a.createdAt);
  for (const row of orderedExisting) {
    const key = fareKey(row.origin, row.destination, row.outDate);
    if (collected.scannedKeys.has(key) || merged.has(key)) continue;
    if (now - row.createdAt > FARE_RETENTION_MS) continue;
    if (row.outDate < window.from || row.outDate > window.to) continue;
    if (!served.includes(row.origin)) continue;
    const meta = getDestinationMeta(row.destination);
    if (meta === null) continue;

    const baseline = scoringBaseline(collected.baselines, row.origin, meta.airport);
    if (baseline === undefined) continue;
    const rescored = computeDealSignal(
      row.priceTwd,
      baseline.typicalLowTwd,
      baseline.typicalHighTwd,
    );
    if (rescored.tag === "normal") continue;

    merged.set(key, {
      ...row,
      id: key,
      destination: meta.airport,
      discountPct: rescored.discountPct,
      tag: rescored.tag,
    });
  }

  const rows = [...merged.values()].sort(
    (a, b) =>
      a.priceTwd - b.priceTwd || a.outDate.localeCompare(b.outDate) || a.id.localeCompare(b.id),
  );
  const items: DailyFlightItem[] = rows.flatMap((row) => {
    const meta = getDestinationMeta(row.destination);
    if (meta === null) return [];
    return [
      {
        id: row.id,
        origin: row.origin,
        dest: meta.airport,
        region: meta.region,
        outDate: row.outDate,
        inDate: row.inDate,
        priceTwd: row.priceTwd,
        discountPct: row.discountPct,
        tag: row.tag,
        airlines: parseAirlinesJson(row.airlinesJson),
        transfers: row.transfers,
      },
    ];
  });
  return { rows, items };
}
