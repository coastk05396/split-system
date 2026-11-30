import type { OfferCategory } from "@split/shared";
import { z } from "zod";

export const COUPONDM_POSTS_URL = "https://coupondm.com/wp-json/wp/v2/posts";
export const BOGO_COUPONDM_CATEGORY_ID = 680788733;
const POSTS_PER_CATEGORY = 30;
const FETCH_TIMEOUT_MS = 15_000;
const BROWSER_USER_AGENT =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

export interface TrackedOfferSource {
  brandId: string;
  category: OfferCategory;
  coupondmCategoryId: number;
  aliases: readonly string[];
}

/**
 * Maps each tracked brand to its coupondm WordPress category id and Offer Category (ADR 0019).
 * Adding or dropping a brand is one row here.
 */
export const TRACKED_OFFER_SOURCES: readonly TrackedOfferSource[] = [
  {
    brandId: "7-eleven",
    category: "convenience",
    coupondmCategoryId: 680787152,
    aliases: ["7-ELEVEN", "7-11", "7-Eleven", "統一超商", "小7"],
  },
];

export const wpPostSchema = z.object({
  id: z.number().int().positive(),
  date: z.string().min(10),
  title: z.object({ rendered: z.string() }),
  categories: z.array(z.number().int()).default([]),
  jetpack_featured_media_url: z.string().nullable().optional(),
});

export type CoupondmPost = z.infer<typeof wpPostSchema>;

export interface CategoryFetchResult {
  key: string;
  coupondmCategoryId: number;
  source: TrackedOfferSource | null;
  ok: boolean;
  posts: CoupondmPost[];
}

export interface OfferSource {
  fetchCategories(): Promise<CategoryFetchResult[]>;
}

export type FetchLike = (
  input: string,
  init?: { headers?: Record<string, string>; signal?: AbortSignal },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

function buildCategoryUrl(categoryId: number): string {
  const url = new URL(COUPONDM_POSTS_URL);
  url.searchParams.set("categories", String(categoryId));
  url.searchParams.set("per_page", String(POSTS_PER_CATEGORY));
  url.searchParams.set("_fields", "id,date,title,categories,jetpack_featured_media_url");
  return url.toString();
}

export function coupondmOfferSource(
  fetchFn: FetchLike = (input, init) => globalThis.fetch(input, init),
): OfferSource {
  return {
    async fetchCategories() {
      const results: CategoryFetchResult[] = [];
      for (const source of TRACKED_OFFER_SOURCES) {
        const url = buildCategoryUrl(source.coupondmCategoryId);
        try {
          const res = await fetchFn(url, {
            headers: {
              "User-Agent": BROWSER_USER_AGENT,
              Accept: "application/json",
            },
            signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
          });
          if (!res.ok) {
            console.error(
              JSON.stringify({
                event: "offers_category_fetch_failed",
                brandId: source.brandId,
                categoryId: source.coupondmCategoryId,
                status: res.status,
                errorClass: "HttpError",
              }),
            );
            results.push({
              key: source.brandId,
              coupondmCategoryId: source.coupondmCategoryId,
              source,
              ok: false,
              posts: [],
            });
            continue;
          }
          const raw: unknown = await res.json();
          const parsed = z.array(wpPostSchema).safeParse(raw);
          if (!parsed.success) {
            console.error(
              JSON.stringify({
                event: "offers_category_fetch_failed",
                brandId: source.brandId,
                categoryId: source.coupondmCategoryId,
                status: res.status,
                errorClass: "InvalidPayloadError",
              }),
            );
            results.push({
              key: source.brandId,
              coupondmCategoryId: source.coupondmCategoryId,
              source,
              ok: false,
              posts: [],
            });
            continue;
          }
          results.push({
            key: source.brandId,
            coupondmCategoryId: source.coupondmCategoryId,
            source,
            ok: true,
            posts: parsed.data,
          });
        } catch (error) {
          console.error(
            JSON.stringify({
              event: "offers_category_fetch_failed",
              brandId: source.brandId,
              categoryId: source.coupondmCategoryId,
              errorClass: error instanceof Error ? error.name : "UnknownError",
            }),
          );
          results.push({
            key: source.brandId,
            coupondmCategoryId: source.coupondmCategoryId,
            source,
            ok: false,
            posts: [],
          });
        }
      }
      return results;
    },
  };
}
