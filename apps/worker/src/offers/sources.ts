import type { OfferCategory } from "@split/shared";
import { z } from "zod";

export const COUPONDM_POSTS_URL = "https://coupondm.com/wp-json/wp/v2/posts";
export const BOGO_COUPONDM_CATEGORY_ID = 680788733;
const POSTS_PER_CATEGORY = 100;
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
  // Convenience stores
  {
    brandId: "7-eleven",
    category: "convenience",
    coupondmCategoryId: 680787152,
    aliases: ["7-ELEVEN", "7-11", "7-Eleven", "統一超商", "小7"],
  },
  {
    brandId: "familymart",
    category: "convenience",
    coupondmCategoryId: 680787160,
    aliases: ["全家便利商店", "FamilyMart", "全家"],
  },
  {
    brandId: "hilife",
    category: "convenience",
    coupondmCategoryId: 680787281,
    aliases: ["萊爾富", "Hi-Life", "HiLife"],
  },
  {
    brandId: "okmart",
    category: "convenience",
    coupondmCategoryId: 680787129,
    aliases: ["OK mart", "OK超商", "OK便利商店", "OK"],
  },
  // Hypermarkets
  {
    brandId: "wanjiafu",
    category: "hypermarket",
    coupondmCategoryId: 680787137,
    aliases: ["萬家福", "家樂福", "Carrefour"],
  },
  {
    brandId: "costco",
    category: "hypermarket",
    coupondmCategoryId: 680787174,
    aliases: ["好市多", "Costco"],
  },
  {
    brandId: "amart",
    category: "hypermarket",
    coupondmCategoryId: 680787145,
    aliases: ["愛買", "a.mart"],
  },
  {
    brandId: "daquanlian",
    category: "hypermarket",
    coupondmCategoryId: 680787142,
    aliases: ["大全聯", "大潤發", "RT-Mart"],
  },
  // Supermarkets
  {
    brandId: "pxmart",
    category: "supermarket",
    coupondmCategoryId: 680787134,
    aliases: ["全聯福利中心", "全聯", "PX Mart", "PXMart"],
  },
  {
    brandId: "lejiakang",
    category: "supermarket",
    coupondmCategoryId: 680787140,
    aliases: ["樂家康", "Lejiakang"],
  },
  // Cafés
  {
    brandId: "starbucks",
    category: "cafe",
    coupondmCategoryId: 680787298,
    aliases: ["星巴克", "Starbucks"],
  },
  {
    brandId: "85c",
    category: "cafe",
    coupondmCategoryId: 680787159,
    aliases: ["85度C", "85°C", "85C"],
  },
  {
    brandId: "louisa",
    category: "cafe",
    coupondmCategoryId: 680787177,
    aliases: ["路易莎咖啡", "路易莎", "Louisa Coffee", "Louisa"],
  },
  {
    brandId: "cama",
    category: "cafe",
    coupondmCategoryId: 680787838,
    aliases: ["cama café", "cama cafe", "cama現烘咖啡專門店", "cama"],
  },
  {
    brandId: "mrbrown",
    category: "cafe",
    coupondmCategoryId: 680788067,
    aliases: ["伯朗咖啡館", "伯朗咖啡", "伯朗", "Mr. Brown"],
  },
  {
    brandId: "dante",
    category: "cafe",
    coupondmCategoryId: 680787155,
    aliases: ["丹堤咖啡", "丹堤", "Dante Coffee", "Dante"],
  },
  {
    brandId: "ikari",
    category: "cafe",
    coupondmCategoryId: 680787274,
    aliases: ["怡客咖啡", "怡客", "Ikari Coffee", "IKARI"],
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
  const queries: Array<{
    key: string;
    coupondmCategoryId: number;
    source: TrackedOfferSource | null;
  }> = [
    ...TRACKED_OFFER_SOURCES.map((source) => ({
      key: source.brandId,
      coupondmCategoryId: source.coupondmCategoryId,
      source,
    })),
    {
      key: "bogo",
      coupondmCategoryId: BOGO_COUPONDM_CATEGORY_ID,
      source: null,
    },
  ];

  return {
    async fetchCategories() {
      const results: CategoryFetchResult[] = [];
      for (const query of queries) {
        const url = buildCategoryUrl(query.coupondmCategoryId);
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
                brandId: query.key,
                categoryId: query.coupondmCategoryId,
                status: res.status,
                errorClass: "HttpError",
              }),
            );
            results.push({
              key: query.key,
              coupondmCategoryId: query.coupondmCategoryId,
              source: query.source,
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
                brandId: query.key,
                categoryId: query.coupondmCategoryId,
                status: res.status,
                errorClass: "InvalidPayloadError",
              }),
            );
            results.push({
              key: query.key,
              coupondmCategoryId: query.coupondmCategoryId,
              source: query.source,
              ok: false,
              posts: [],
            });
            continue;
          }
          results.push({
            key: query.key,
            coupondmCategoryId: query.coupondmCategoryId,
            source: query.source,
            ok: true,
            posts: parsed.data,
          });
        } catch (error) {
          console.error(
            JSON.stringify({
              event: "offers_category_fetch_failed",
              brandId: query.key,
              categoryId: query.coupondmCategoryId,
              errorClass: error instanceof Error ? error.name : "UnknownError",
            }),
          );
          results.push({
            key: query.key,
            coupondmCategoryId: query.coupondmCategoryId,
            source: query.source,
            ok: false,
            posts: [],
          });
        }
      }
      return results;
    },
  };
}
