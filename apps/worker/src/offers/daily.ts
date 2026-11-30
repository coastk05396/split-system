import {
  type OfferCategory,
  type OfferItem,
  type OffersResponse,
  taipeiTodayDate,
} from "@split/shared";
import { and, desc, gte, lte, lt, sql } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { offers, offersRuns } from "../db/schema.js";
import { collectOffers } from "./pipeline.js";
import { coupondmOfferSource, type OfferSource } from "./sources.js";

export { coupondmOfferSource, type OfferSource };

/** D1 allows at most 100 bound parameters per query (9 columns * 10 rows = 90). */
const D1_INSERT_CHUNK_SIZE = 10;

/**
 * Fetches coupondm categories, drops expired/roundup/undated posts, and updates succeeded
 * categories in D1 while keeping previous Offers for any category whose fetch failed.
 * When every category fails, nothing is written and previous Offers stay intact.
 */
export async function refreshOffers(
  db: Db,
  source: OfferSource,
  now: number,
): Promise<OfferItem[]> {
  const today = taipeiTodayDate(now);
  const categoryResults = await source.fetchCategories();
  const collected = collectOffers(categoryResults, today);

  if (collected.succeededBrands.length === 0 && !collected.bogoSucceeded) {
    return [];
  }

  const keepIdsJson = JSON.stringify(collected.offers.map((o) => o.postId));
  const succeededBrandsJson = JSON.stringify(collected.succeededBrands);
  const notInKeep =
    collected.offers.length > 0
      ? sql`${offers.postId} NOT IN (SELECT value FROM json_each(${keepIdsJson}))`
      : undefined;
  const insertStmts = [];
  for (let i = 0; i < collected.offers.length; i += D1_INSERT_CHUNK_SIZE) {
    const chunk = collected.offers.slice(i, i + D1_INSERT_CHUNK_SIZE);
    insertStmts.push(
      db
        .insert(offers)
        .values(chunk)
        .onConflictDoUpdate({
          target: offers.postId,
          set: {
            brand: sql`excluded.brand`,
            category: sql`excluded.category`,
            title: sql`excluded.title`,
            startDate: sql`excluded.start_date`,
            endDate: sql`excluded.end_date`,
            isBogo: sql`excluded.is_bogo`,
            imageUrl: sql`excluded.image_url`,
            runDate: sql`excluded.run_date`,
          },
        }),
    );
  }

  await db.batch([
    db.delete(offers).where(lt(offers.endDate, today)),
    ...(collected.succeededBrands.length > 0
      ? [
          db
            .delete(offers)
            .where(
              and(
                sql`${offers.brand} IN (SELECT value FROM json_each(${succeededBrandsJson}))`,
                notInKeep,
              ),
            ),
        ]
      : []),
    ...(collected.bogoSucceeded
      ? [db.delete(offers).where(and(sql`${offers.category} = ''`, notInKeep))]
      : []),
    db
      .insert(offersRuns)
      .values({ id: 1, runDate: today, completedAt: now })
      .onConflictDoUpdate({
        target: offersRuns.id,
        set: { runDate: today, completedAt: now },
      }),
    ...insertStmts,
  ]);

  return collected.offers
    .filter((o) => o.startDate <= today && today <= o.endDate)
    .sort((a, b) => b.startDate.localeCompare(a.startDate) || b.postId - a.postId)
    .map((row) => ({
      id: String(row.postId),
      brand: row.brand,
      category: row.category,
      title: row.title,
      startDate: row.startDate,
      endDate: row.endDate,
      isBogo: row.isBogo === 1,
      imageUrl: row.imageUrl,
    }));
}

/** Public read-only view of today's valid Offers sorted newest start first. */
export async function listOffers(db: Db, now: number): Promise<OffersResponse> {
  const today = taipeiTodayDate(now);
  const [[run], rows] = await Promise.all([
    db.select().from(offersRuns).limit(1),
    db
      .select()
      .from(offers)
      .where(and(lte(offers.startDate, today), gte(offers.endDate, today)))
      .orderBy(desc(offers.startDate), desc(offers.postId)),
  ]);

  return {
    date: today,
    updatedAt: run !== undefined ? new Date(run.completedAt).toISOString() : null,
    items: rows.map((row) => ({
      id: String(row.postId),
      brand: row.brand,
      category: row.category as OfferCategory | "",
      title: row.title,
      startDate: row.startDate,
      endDate: row.endDate,
      isBogo: row.isBogo === 1,
      imageUrl: row.imageUrl,
    })),
  };
}
