import { and, asc, eq, lt } from "drizzle-orm";
import { createDb } from "./db/client.js";
import {
  backfillGroupMemberships,
  commitAccountCleanups,
  commitMergeCleanups,
} from "./auth/account-cleanup.js";
import { productionDeps } from "./deps.js";
import type { Bindings } from "./env.js";
import { refreshDailyFlights } from "./flights/daily.js";
import { groupLedger } from "./ledger-client.js";
import { refreshOffers, type OfferSource } from "./offers/daily.js";
import { refreshRates } from "./rates/rates.js";
import {
  groupReservations,
  linkCodes,
  pendingMerges,
  rateCounters,
  sessions,
} from "./db/schema.js";
import { RATE_COUNTER_RETENTION_MS } from "./rate-limit.js";

/** Old pending reservations need an authoritative membership check before release. */
const STALE_RESERVATION_MS = 24 * 60 * 60 * 1000;

/** Purges expired records and releases only reservations the ledger confirms are unused. */
export async function purgeExpired(env: Bindings, now: number): Promise<void> {
  const db = createDb(env.DB);
  try {
    await db.batch([
      db.delete(sessions).where(lt(sessions.expiresAt, now)),
      db.delete(linkCodes).where(lt(linkCodes.expiresAt, now)),
      db.delete(pendingMerges).where(lt(pendingMerges.expiresAt, now)),
      db.delete(rateCounters).where(lt(rateCounters.windowStart, now - RATE_COUNTER_RETENTION_MS)),
    ]);
    const stale = await db
      .select()
      .from(groupReservations)
      .where(
        and(
          eq(groupReservations.status, "pending"),
          lt(groupReservations.createdAt, now - STALE_RESERVATION_MS),
        ),
      )
      .orderBy(asc(groupReservations.createdAt))
      .limit(100);
    for (const reservation of stale) {
      try {
        const seated = await Promise.race([
          groupLedger(env, reservation.groupId).isMember(reservation.userId),
          new Promise<never>((_, reject) => {
            setTimeout(() => {
              reject(new Error("member check timed out"));
            }, 5_000);
          }),
        ]);
        if (seated) {
          // Seated: settle the row ourselves so a delayed projection cannot crowd the next runs.
          await db
            .update(groupReservations)
            .set({ status: "active" })
            .where(
              and(
                eq(groupReservations.userId, reservation.userId),
                eq(groupReservations.groupId, reservation.groupId),
                eq(groupReservations.status, "pending"),
              ),
            );
          continue;
        }
        await db
          .delete(groupReservations)
          .where(
            and(
              eq(groupReservations.userId, reservation.userId),
              eq(groupReservations.groupId, reservation.groupId),
              eq(groupReservations.status, "pending"),
              eq(groupReservations.createdAt, reservation.createdAt),
            ),
          );
      } catch {
        // An uncertain membership keeps its reservation for the next daily check.
      }
    }
  } catch (error) {
    console.error(
      JSON.stringify({ event: "expired_records_cleanup_failed", error: String(error) }),
    );
  }
}

/** Daily account cleanup and ECB reference-rate refresh (00:30 Taipei / 16:30 UTC). */
export const MAINTENANCE_CRON = "30 16 * * *";

/** Daily Offers refresh (06:00 Taipei / 22:00 UTC). */
export const OFFERS_CRON = "0 22 * * *";

/** Daily Flights scan (08:00 Taipei / 00:00 UTC) so it gets the full subrequest budget. */
export const FLIGHTS_CRON = "0 0 * * *";

async function scheduledOffers(db: ReturnType<typeof createDb>, source: OfferSource, now: number) {
  try {
    await refreshOffers(db, source, now);
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "offers_refresh_failed",
        errorClass: error instanceof Error ? error.name : "UnknownError",
      }),
    );
  }
}

async function scheduledDailyFlights(db: ReturnType<typeof createDb>, env: Bindings, now: number) {
  try {
    await refreshDailyFlights(db, productionDeps.flightSource(env), now, env);
  } catch (error) {
    console.error(JSON.stringify({ event: "daily_flights_refresh_failed", error: String(error) }));
  }
}

async function runAccountAndRateMaintenance(env: Bindings, now: number): Promise<void> {
  const db = createDb(env.DB);
  await purgeExpired(env, now);
  await commitAccountCleanups(env);
  await backfillGroupMemberships(env, now);
  await commitMergeCleanups(env, now);
  await refreshRates(db, productionDeps.rateSource, now);
}

/** Daily maintenance keeps account cleanup ahead of the reference-rate and flight refreshes. */
export async function dailyMaintenance(env: Bindings, now: number): Promise<void> {
  const db = createDb(env.DB);
  await runAccountAndRateMaintenance(env, now);
  await scheduledDailyFlights(db, env, now);
}

/** Dispatches by Cron schedule so flight scanning never shares subrequests with cleanup/rates. */
export async function runScheduled(cron: string, env: Bindings, now: number): Promise<void> {
  if (cron === OFFERS_CRON) {
    await scheduledOffers(createDb(env.DB), productionDeps.offerSource(), now);
    return;
  }
  if (cron === FLIGHTS_CRON) {
    await scheduledDailyFlights(createDb(env.DB), env, now);
    return;
  }
  if (cron === MAINTENANCE_CRON) {
    await runAccountAndRateMaintenance(env, now);
    return;
  }
  await dailyMaintenance(env, now);
}
