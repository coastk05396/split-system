import type { DailyFlightsResponse } from "@split/shared";
import { DESTINATION_CATALOG } from "@split/shared";
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import {
  baselinesBeforeSql,
  CORE_BASELINE_ROUTES,
  fetchTypicalRanges,
  formatBaselineSql,
  freshBaselinesSql,
  parseWranglerBaselineRoutes,
  parseWranglerBaselines,
  staleBaselineRoutes,
} from "../src/flights/baselines.js";
import { FLIGHTS_CRON, runScheduled } from "../src/maintenance.js";
import { silentReplyClient } from "../src/line/reply-client.js";
import type { RateSource } from "../src/rates/rate-source.js";
import type { SerpApiKeys } from "../src/flights/serpapi.js";
import { clock, fakeVerifier } from "./auth-harness.js";

const DAY = 86_400_000;
/** Inside the board window of the 2026-11-16 run and of one a month later. */
const OUT = "2027-01-20";
const BACK = "2027-01-25";

const noopRateSource: RateSource = {
  fetchRate: () => Promise.reject(new Error("unused in baseline tests")),
};

interface FareSpec {
  origin: string;
  dest: string;
  price: number;
}

interface FlightsCall {
  key: string;
  departure: string;
  arrival: string;
  outDate: string;
  returnDate: string;
  params: URLSearchParams;
}

/**
 * Fakes SerpApi at the `fetch` boundary: Explore answers `explore(departure)`, `google_flights`
 * answers `typical(departure, arrival)` (`null`: a failed request, `undefined`: no range in the body).
 */
function stubSerpApi(opts: {
  explore?: (departure: string) => FareSpec[];
  typical?: (departure: string, arrival: string) => [number, number] | null | undefined;
  /** HTTP status of a failed (`null`) `google_flights` answer; default 503. */
  typicalStatus?: number;
}) {
  const flightsCalls: FlightsCall[] = [];
  let exploreCalls = 0;
  vi.stubGlobal("fetch", (input: RequestInfo | URL) => {
    const url = new URL(input instanceof Request ? input.url : input.toString());
    const p = url.searchParams;
    if (p.get("engine") === "google_travel_explore") {
      exploreCalls += 1;
      const departure = p.get("departure_id") ?? "";
      const fares =
        p.get("arrival_area_id") === null && p.get("month") === null
          ? (opts.explore?.(departure) ?? [])
          : [];
      return Promise.resolve(
        Response.json({
          destinations: fares
            .filter((f) => f.origin === departure)
            .map((f) => ({
              flight_price: f.price,
              start_date: OUT,
              end_date: BACK,
              number_of_stops: 0,
              airline: "Peach",
              airline_code: "MM",
              destination_airport: { code: f.dest },
            })),
        }),
      );
    }
    expect(p.get("engine")).toBe("google_flights");
    flightsCalls.push({
      key: p.get("api_key") ?? "",
      departure: p.get("departure_id") ?? "",
      arrival: p.get("arrival_id") ?? "",
      outDate: p.get("outbound_date") ?? "",
      returnDate: p.get("return_date") ?? "",
      params: p,
    });
    const range = opts.typical?.(p.get("departure_id") ?? "", p.get("arrival_id") ?? "");
    if (range === null)
      return Promise.resolve(new Response("down", { status: opts.typicalStatus ?? 503 }));
    return Promise.resolve(
      Response.json({
        price_insights:
          range === undefined ? { price_level: "typical" } : { typical_price_range: range },
      }),
    );
  });
  return { flightsCalls, exploreCalls: () => exploreCalls };
}

async function stored() {
  const { results } = await env.DB.prepare(
    "SELECT origin, destination, typical_low_twd AS low, typical_high_twd AS high, fetched_at AS at FROM flight_baselines ORDER BY origin, destination",
  ).all<{ origin: string; destination: string; low: number; high: number; at: number }>();
  return results;
}

async function seed(
  origin: string,
  destination: string,
  low: number,
  fetchedAt: number,
  high = low * 2,
) {
  await env.DB.prepare(
    "INSERT OR REPLACE INTO flight_baselines (origin, destination, typical_low_twd, typical_high_twd, fetched_at) VALUES (?, ?, ?, ?, ?)",
  )
    .bind(origin, destination, low, high, fetchedAt)
    .run();
}

/** Explore roles only: no Baseline key, so a run makes no Baseline requests. */
const EXPLORE_ONLY: SerpApiKeys = { SERPAPI_KEY_SHORT: "short-key", SERPAPI_KEY_LONG: "long-key" };
const ALL_KEYS: SerpApiKeys = { ...EXPLORE_ONLY, SERPAPI_KEY_BASELINE: "baseline-key" };

const sync = (keys: SerpApiKeys, now = clock.now) =>
  runScheduled(FLIGHTS_CRON, { ...env, ...keys }, now);

async function board(now = clock.now): Promise<DailyFlightsResponse> {
  clock.now = now;
  const app = createApp({
    verifier: () => fakeVerifier,
    now: () => clock.now,
    rateSource: noopRateSource,
    lineReplyClient: () => silentReplyClient,
  });
  const res = await app.request("https://split.test/api/v1/flights/daily", {}, env);
  expect(res.status).toBe(200);
  return res.json<DailyFlightsResponse>();
}

const discountOf = (items: DailyFlightsResponse["items"], origin: string, dest: string) =>
  items.find((i) => i.origin === origin && i.dest === dest);

describe("typical-low Baselines", () => {
  beforeEach(async () => {
    clock.now = Date.parse("2026-11-16T00:00:00Z");
    await env.DB.prepare("DELETE FROM daily_flights").run();
    await env.DB.prepare("DELETE FROM daily_flights_runs").run();
    await env.DB.prepare("DELETE FROM flight_baselines").run();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("scores each fare against midpoint via (origin, destination) then (TPE, destination), and admits only >=15% below midpoint and strictly below typicalLowTwd", async () => {
    await seed("KHH", "KIX", 16_000, clock.now - DAY, 24_000); // mid 20,000
    await seed("TPE", "FUK", 10_000, clock.now - DAY, 14_000); // mid 12,000
    await seed("TPE", "OKA", 8_000, clock.now - DAY, 12_000); // mid 10,000
    await seed("TPE", "CTS", 10_000, clock.now - DAY, 20_000); // mid 15,000
    await seed("TPE", "NGO", 9_000, clock.now - DAY, 11_000); // mid 10,000
    await seed("KHH", "OKA", 99_999, clock.now - 31 * DAY, 199_998); // expired: ignored, TPE-OKA applies
    stubSerpApi({
      explore: () => [
        { origin: "KHH", dest: "KIX", price: 5_000 }, // own range: 75% off 20k mid -> steal
        { origin: "KHH", dest: "FUK", price: 9_000 }, // no KHH range: TPE-FUK [10k,14k] mid 12k -> 25% below_market
        { origin: "KHH", dest: "OKA", price: 6_000 }, // expired own range: TPE-OKA [8k,12k] mid 10k -> 40% steal
        { origin: "TPE", dest: "CTS", price: 10_000 }, // at typicalLowTwd (even though 33% below 15k mid): gated out
        { origin: "TPE", dest: "NGO", price: 8_600 }, // < 9k low, but only 14% off 10k mid: gated out
        { origin: "TPE", dest: "NRT", price: 30_000 }, // no Baseline: gated out
      ],
    });
    await sync(EXPLORE_ONLY);

    const { items, isFallback } = await board();
    expect(isFallback).toBe(false);
    expect(items.map((i) => `${i.origin}-${i.dest}`).sort()).toEqual([
      "KHH-FUK",
      "KHH-KIX",
      "KHH-OKA",
    ]);
    expect(discountOf(items, "KHH", "KIX")).toMatchObject({ discountPct: 75, tag: "steal" });
    expect(discountOf(items, "KHH", "FUK")).toMatchObject({ discountPct: 25, tag: "below_market" });
    expect(discountOf(items, "KHH", "OKA")).toMatchObject({ discountPct: 40, tag: "steal" });
  });

  it("drops fares without a Baseline or outside the deal gate while marking the run completed", async () => {
    await seed("TPE", "OKA", 10_000, clock.now - DAY, 14_000);
    stubSerpApi({
      explore: () => [
        { origin: "KHH", dest: "HND", price: 30_000 }, // no Baseline: dropped
        { origin: "TPE", dest: "OKA", price: 10_000 }, // at typicalLowTwd: dropped
      ],
    });
    await sync(EXPLORE_ONLY);

    const res = await board();
    expect(res.isFallback).toBe(false);
    expect(res.items).toEqual([]);
  });

  it("spends no Baseline requests without a Baseline key: the Explore roles still run", async () => {
    const { flightsCalls, exploreCalls } = stubSerpApi({
      explore: () => [{ origin: "TPE", dest: "NRT", price: 8_000 }],
      typical: () => [8_000, 16_000],
    });
    await sync(EXPLORE_ONLY);
    expect(exploreCalls()).toBe(16); // 8 short + 8 long (no long2 key)
    expect(flightsCalls).toHaveLength(0);
    expect(await stored()).toEqual([]);
  });

  it("refreshes missing Baselines through google_flights when the Baseline key is configured, scoring the same run with them", async () => {
    const { flightsCalls } = stubSerpApi({
      explore: () => [{ origin: "TPE", dest: "NRT", price: 6_000 }],
      typical: () => [8_400, 15_500],
    });
    await sync(ALL_KEYS);

    expect(flightsCalls).toHaveLength(1);
    const call = flightsCalls[0];
    expect(call).toMatchObject({ key: "baseline-key", departure: "TPE", arrival: "NRT" });
    expect(call?.params.get("currency")).toBe("TWD");
    expect(call?.params.get("hl")).toBe("en");
    expect(call?.params.get("gl")).toBe("tw");
    // Holiday-free probe dates for digest 2026-11-16: 12/16-12/22 overlaps 12/20-1/5, so it advances to 2027-01-06..2027-01-12.
    expect(call?.outDate).toBe("2027-01-06");
    expect(call?.returnDate).toBe("2027-01-12");
    expect(await stored()).toEqual([
      { origin: "TPE", destination: "NRT", low: 8_400, high: 15_500, at: clock.now },
    ]);
    // 6,000 against midpoint 11,950 (range [8,400, 15,500]): 50% off -> steal.
    expect(discountOf((await board()).items, "TPE", "NRT")).toMatchObject({
      discountPct: 50,
      tag: "steal",
    });
  });

  it("reuses a Baseline for 30 days, then refreshes it", async () => {
    const { flightsCalls } = stubSerpApi({
      explore: () => [{ origin: "TPE", dest: "NRT", price: 6_000 }],
      typical: () => [8_400, 15_500],
    });
    await sync(ALL_KEYS);
    expect(flightsCalls).toHaveLength(1);

    await sync(ALL_KEYS, clock.now + 29 * DAY + 23 * 3_600_000); // a day before the 30 days are up
    expect(flightsCalls).toHaveLength(1); // still fresh

    const later = clock.now + 30 * DAY + 1;
    vi.unstubAllGlobals();
    const second = stubSerpApi({
      explore: () => [{ origin: "TPE", dest: "NRT", price: 6_000 }],
      typical: () => [9_000, 18_000],
    });
    await sync(ALL_KEYS, later);
    expect(second.flightsCalls).toHaveLength(1);
    expect(await stored()).toEqual([
      { origin: "TPE", destination: "NRT", low: 9_000, high: 18_000, at: later },
    ]);
  });

  it("never stores a failed or range-less answer, and asks again on the next run", async () => {
    const answers: ([number, number] | null | undefined)[] = [null, undefined];
    let n = 0;
    const { flightsCalls } = stubSerpApi({
      explore: () => [{ origin: "TPE", dest: "NRT", price: 6_000 }],
      typical: () => answers[n++],
    });
    await sync(ALL_KEYS);
    await sync(ALL_KEYS, clock.now + DAY);
    expect(await stored()).toEqual([]);
    expect(flightsCalls).toHaveLength(2);
    // Without a Baseline, the fare is gated out, while the run itself still completes.
    const res = await board(clock.now + DAY);
    expect(res.isFallback).toBe(false);
    expect(res.items).toEqual([]);
  });

  it("stops asking once the Baseline key is refused, and the run still completes without it", async () => {
    const logged: string[] = [];
    for (const level of ["info", "warn", "error", "log"] as const) {
      vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
        logged.push(args.map(String).join(" "));
      });
    }
    const dests = ["NRT", "KIX", "FUK"];
    const { flightsCalls, exploreCalls } = stubSerpApi({
      explore: () => dests.map((dest) => ({ origin: "TPE", dest, price: 5_000 })),
      typical: () => null,
      typicalStatus: 429,
    });
    await sync(ALL_KEYS);
    expect(exploreCalls()).toBe(16); // 8 short + 8 long (no long2 key)
    expect(flightsCalls).toHaveLength(1);
    const res = await board();
    expect(res.isFallback).toBe(false);
    expect(res.items).toEqual([]);
    expect(await stored()).toEqual([]);
    expect(logged.join("\n")).not.toMatch(/baseline-key|short-key|long-key/);
  });

  it("bounds the refresh to 8 requests a day, Taipei routes first", async () => {
    const dests = ["NRT", "KIX", "FUK", "OKA", "CTS", "NGO", "ICN", "PUS", "CJU", "BKK"];
    const { flightsCalls } = stubSerpApi({
      explore: (departure) =>
        departure === "KHH"
          ? dests.map((dest) => ({ origin: "KHH", dest, price: 5_000 }))
          : dests.map((dest) => ({ origin: "TPE", dest, price: 5_000 })),
      typical: () => [6_000, 12_000],
    });
    await sync(ALL_KEYS);
    expect(flightsCalls).toHaveLength(8);
    expect(flightsCalls.every((c) => c.departure === "TPE")).toBe(true);
  });

  it("refreshes Routes with no Baseline before expired ones, Taipei first, 8 a day", async () => {
    const tpe = ["NRT", "KIX", "FUK", "OKA", "CTS"];
    const khh = ["ICN", "PUS", "CJU", "BKK"];
    // Missing: all TPE-* above plus KHH-ICN, KHH-PUS, KHH-CJU. Expired: TPE-NGO, KHH-NRT, KHH-KIX, KHH-BKK.
    await seed("TPE", "NGO", 12_000, clock.now - 31 * DAY);
    await seed("KHH", "NRT", 12_000, clock.now - 31 * DAY);
    await seed("KHH", "KIX", 12_000, clock.now - 31 * DAY);
    await seed("KHH", "BKK", 12_000, clock.now - 31 * DAY);
    const { flightsCalls } = stubSerpApi({
      explore: () => [
        ...[...tpe, "NGO"].map((dest) => ({ origin: "TPE", dest, price: 5_000 })),
        ...[...khh, "NRT", "KIX"].map((dest) => ({ origin: "KHH", dest, price: 5_000 })),
      ],
      typical: () => [6_000, 12_000],
    });
    await sync(ALL_KEYS);
    // 8 missing Routes (5 TPE then 3 KHH) use the whole budget: no expired Route is asked.
    expect(flightsCalls.map((c) => `${c.departure}-${c.arrival}`)).toEqual([
      ...tpe.map((d) => `TPE-${d}`),
      "KHH-ICN",
      "KHH-PUS",
      "KHH-CJU",
    ]);
    expect(flightsCalls.every((c) => c.key === "baseline-key")).toBe(true);

    // Next day the missing ones are fresh: the expired ones (Taipei first) now get the budget.
    vi.unstubAllGlobals();
    const next = stubSerpApi({
      explore: () => [
        ...[...tpe, "NGO"].map((dest) => ({ origin: "TPE", dest, price: 5_000 })),
        ...[...khh, "NRT", "KIX"].map((dest) => ({ origin: "KHH", dest, price: 5_000 })),
      ],
      typical: () => [6_000, 12_000],
    });
    await sync(ALL_KEYS, clock.now + DAY);
    expect(next.flightsCalls.map((c) => `${c.departure}-${c.arrival}`)).toEqual([
      "TPE-NGO", // nothing is missing any more; expired Routes follow, Taipei first
      "KHH-BKK",
      "KHH-NRT",
      "KHH-KIX",
    ]);
  });

  it("makes no Baseline request for a Route that is not on the board", async () => {
    await seed("TPE", "KIX", 12_000, clock.now - 31 * DAY); // expired, but not on the board
    const { flightsCalls } = stubSerpApi({
      explore: () => [
        { origin: "TPE", dest: "NRT", price: 6_000 },
        { origin: "TPE", dest: "ZZZ", price: 6_000 }, // not a Curated Destination: never admitted
      ],
      typical: () => [8_400, 15_500],
    });
    await sync(ALL_KEYS);
    expect(flightsCalls.map((c) => `${c.departure}-${c.arrival}`)).toEqual(["TPE-NRT"]);
  });

  async function probeDatesOn(isoDate: string) {
    await env.DB.prepare("DELETE FROM flight_baselines").run();
    vi.unstubAllGlobals();
    const { flightsCalls } = stubSerpApi({
      explore: () => [{ origin: "TPE", dest: "NRT", price: 6_000 }],
      typical: () => [8_400, 15_500],
    });
    await sync(ALL_KEYS, Date.parse(`${isoDate}T00:00:00Z`));
    expect(flightsCalls).toHaveLength(1);
    return { outDate: flightsCalls[0]?.outDate, returnDate: flightsCalls[0]?.returnDate };
  }

  it("probes a Tuesday to Thursday outbound about 30 days out with a 6-night return on ordinary dates", async () => {
    // 2026-10-01 + 30d = 2026-10-31 (Sat) -> moves forward to Tue 2026-11-03, returns Mon 2026-11-09
    expect(await probeDatesOn("2026-10-01")).toEqual({
      outDate: "2026-11-03",
      returnDate: "2026-11-09",
    });
    // 2026-10-05 + 30d = 2026-11-04 (Wed): stays on Wednesday, returns Tue 2026-11-10
    expect(await probeDatesOn("2026-10-05")).toEqual({
      outDate: "2026-11-04",
      returnDate: "2026-11-10",
    });
  });

  it("pushes probes overlapping 12/20-1/5 past 1/5 and Lunar New Year 2027 (±7 days) across consecutive weeks", async () => {
    // 2026-12-03 + 30d = 2027-01-02 (Sat) -> Tue 2027-01-05 (still in 12/20-1/5) -> 2027-01-12
    expect(await probeDatesOn("2026-12-03")).toEqual({
      outDate: "2027-01-12",
      returnDate: "2027-01-18",
    });
    // LNY 2027 is 2027-02-06 (±7d: 2027-01-30..2027-02-13).
    // 2026-12-28 + 30d = 2027-01-27 (Wed)..2027-02-02 overlaps -> skips 02-03 and 02-10 -> 2027-02-17
    expect(await probeDatesOn("2026-12-28")).toEqual({
      outDate: "2027-02-17",
      returnDate: "2027-02-23",
    });
  });
});

describe("Baseline refresh selection", () => {
  const route = (origin: "TPE" | "KHH", dest: string) => ({ origin, dest });

  it("keeps only the Routes with no fresh Baseline, in the given order", () => {
    const fresh = new Map([["TPE-NRT", 9000]]);
    expect(
      staleBaselineRoutes([route("TPE", "NRT"), route("TPE", "KIX"), route("KHH", "NRT")], fresh),
    ).toEqual([route("TPE", "KIX"), route("KHH", "NRT")]);
  });

  it("selects nothing when every Route is fresh", () => {
    expect(staleBaselineRoutes([route("TPE", "NRT")], new Map([["TPE-NRT", 9000]]))).toEqual([]);
  });
});

describe("Baseline seed", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("covers about 50-60 core routes, all from active origins to Curated Destinations", () => {
    expect(CORE_BASELINE_ROUTES.length).toBeGreaterThanOrEqual(50);
    expect(CORE_BASELINE_ROUTES.length).toBeLessThanOrEqual(60);
    const airports = new Set(DESTINATION_CATALOG.map((d) => d.airport));
    for (const r of CORE_BASELINE_ROUTES) {
      expect(["TPE", "KHH"]).toContain(r.origin);
      expect(airports.has(r.dest)).toBe(true);
    }
    expect(new Set(CORE_BASELINE_ROUTES.map((r) => `${r.origin}-${r.dest}`)).size).toBe(
      CORE_BASELINE_ROUTES.length,
    );
  });

  it("fetches ranges with the Baseline key, skips failures, and writes SQL that D1 accepts and the daily sync reads", async () => {
    await env.DB.prepare("DELETE FROM flight_baselines").run();
    const { flightsCalls } = stubSerpApi({
      typical: (_d, arrival) =>
        arrival === "ICN" ? null : arrival === "KIX" ? undefined : [8_400, 15_500],
    });
    const now = Date.parse("2026-11-16T00:00:00Z");
    const routes = [
      { origin: "TPE" as const, dest: "NRT" },
      { origin: "TPE" as const, dest: "ICN" },
      { origin: "TPE" as const, dest: "KIX" },
      { origin: "KHH" as const, dest: "NRT" },
    ];
    const ranges = await fetchTypicalRanges({ SERPAPI_KEY_BASELINE: "baseline-key" }, routes, now);
    expect(
      flightsCalls.every((c) => c.outDate === "2027-01-06" && c.returnDate === "2027-01-12"),
    ).toBe(true);
    expect(ranges).toEqual([
      { origin: "TPE", dest: "NRT", typicalLowTwd: 8_400, typicalHighTwd: 15_500 },
      { origin: "KHH", dest: "NRT", typicalLowTwd: 8_400, typicalHighTwd: 15_500 },
    ]);

    const sql = formatBaselineSql(ranges, now);
    expect(sql).toContain("INSERT OR REPLACE INTO flight_baselines");
    for (const stmt of sql.split(";\n").filter((s) => s.trim() !== "")) {
      await env.DB.prepare(stmt).run();
    }
    expect(await stored()).toHaveLength(2);
    expect(formatBaselineSql([], now)).toBe("");
  });

  it("reads only fresh Baselines for the manual sync CLI and parses wrangler's --json output", async () => {
    await env.DB.prepare("DELETE FROM flight_baselines").run();
    const now = Date.parse("2026-11-16T00:00:00Z");
    const stale = now - 31 * DAY;
    await env.DB.prepare(
      "INSERT INTO flight_baselines (origin, destination, typical_low_twd, typical_high_twd, fetched_at) VALUES ('TPE','NRT',8000,15500,?), ('TPE','ICN',9000,16000,?)",
    )
      .bind(now - DAY, stale)
      .run();
    const { results } = await env.DB.prepare(freshBaselinesSql(now)).all();
    // wrangler `d1 execute --json` prints an array of statement results.
    const parsed = parseWranglerBaselines(JSON.stringify([{ results, success: true }]));
    expect([...parsed]).toEqual([["TPE-NRT", { typicalLowTwd: 8_000, typicalHighTwd: 15_500 }]]);
    expect(parseWranglerBaselines(JSON.stringify([{ results: [], success: true }])).size).toBe(0);
  });

  it("selects active-origin Baselines fetched before a cutoff date for --before backfill", async () => {
    await env.DB.prepare("DELETE FROM flight_baselines").run();
    const cutoff = Date.parse("2026-11-29T00:00:00Z");
    await env.DB.prepare(
      "INSERT INTO flight_baselines (origin, destination, typical_low_twd, typical_high_twd, fetched_at) VALUES ('TPE','NRT',8000,15500,?), ('KHH','KIX',7000,14000,?), ('TSA','HND',15000,25000,?), ('TPE','ICN',9000,16000,?)",
    )
      .bind(cutoff - 1, cutoff - 86_400_000, cutoff - 1, cutoff)
      .run();
    const { results } = await env.DB.prepare(baselinesBeforeSql(cutoff)).all();
    expect(parseWranglerBaselineRoutes(JSON.stringify([{ results, success: true }]))).toEqual([
      { origin: "KHH", dest: "KIX" },
      { origin: "TPE", dest: "NRT" },
    ]);
  });

  it("rejects a non-finite value instead of writing invalid SQL", () => {
    expect(() =>
      formatBaselineSql(
        [{ origin: "TPE", dest: "NRT", typicalLowTwd: Number.NaN, typicalHighTwd: 1 }],
        1,
      ),
    ).toThrow(/Invalid numeric/);
  });
});
