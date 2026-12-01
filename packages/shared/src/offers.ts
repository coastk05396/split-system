import type { Language } from "./labels.js";

export const OFFER_CATEGORIES = ["convenience", "hypermarket", "supermarket", "cafe"] as const;
export type OfferCategory = (typeof OFFER_CATEGORIES)[number];

export interface OfferBrandMeta {
  id: string;
  category: OfferCategory;
  zhTW: string;
  en: string;
}

export const OFFER_BRANDS: readonly OfferBrandMeta[] = [
  // Convenience stores
  { id: "7-eleven", category: "convenience", zhTW: "7-ELEVEN", en: "7-Eleven" },
  { id: "familymart", category: "convenience", zhTW: "全家", en: "FamilyMart" },
  { id: "hilife", category: "convenience", zhTW: "萊爾富", en: "Hi-Life" },
  { id: "okmart", category: "convenience", zhTW: "OK mart", en: "OK mart" },
  // Hypermarkets
  { id: "wanjiafu", category: "hypermarket", zhTW: "萬家福", en: "Wanjiafu" },
  { id: "costco", category: "hypermarket", zhTW: "好市多", en: "Costco" },
  { id: "amart", category: "hypermarket", zhTW: "愛買", en: "a.mart" },
  { id: "daquanlian", category: "hypermarket", zhTW: "大全聯", en: "Daquanlian" },
  // Supermarkets
  { id: "pxmart", category: "supermarket", zhTW: "全聯", en: "PX Mart" },
  { id: "lejiakang", category: "supermarket", zhTW: "樂家康", en: "Lejiakang" },
  // Cafés
  { id: "starbucks", category: "cafe", zhTW: "星巴克", en: "Starbucks" },
  { id: "85c", category: "cafe", zhTW: "85°C", en: "85°C" },
  { id: "louisa", category: "cafe", zhTW: "路易莎", en: "Louisa" },
  { id: "cama", category: "cafe", zhTW: "cama", en: "cama" },
  { id: "mrbrown", category: "cafe", zhTW: "伯朗", en: "Mr. Brown" },
  { id: "dante", category: "cafe", zhTW: "丹堤", en: "Dante" },
  { id: "ikari", category: "cafe", zhTW: "怡客", en: "IKARI" },
] as const;

const BRAND_BY_ID = new Map<string, OfferBrandMeta>(OFFER_BRANDS.map((b) => [b.id, b]));

export function getOfferBrandMeta(brand: string): OfferBrandMeta | null {
  return BRAND_BY_ID.get(brand) ?? null;
}

export function getOfferBrandName(brand: string, lang: Language): string {
  const meta = getOfferBrandMeta(brand);
  if (meta === null) return brand;
  return lang === "en" ? meta.en : meta.zhTW;
}

export interface OfferItem {
  id: string;
  brand: string;
  /** Empty string for outside (BOGO-only) brands; one of OFFER_CATEGORIES for tracked brands. */
  category: OfferCategory | "";
  title: string;
  startDate: string;
  endDate: string;
  isBogo: boolean;
  imageUrl: string;
}

export interface OffersResponse {
  date: string;
  updatedAt: string | null;
  items: OfferItem[];
}

const TAIPEI_OFFSET_MS = 8 * 3_600_000;
const DAY_MS = 86_400_000;

/** Current YYYY-MM-DD in Asia/Taipei (UTC+8). */
export function taipeiTodayDate(now = Date.now()): string {
  return new Date(now + TAIPEI_OFFSET_MS).toISOString().slice(0, 10);
}

/** Whole calendar days from `today` until `endDate` (0 when `endDate === today`). */
export function daysUntilOfferEnd(endDate: string, today: string): number {
  const endMs = Date.parse(`${endDate}T00:00:00Z`);
  const todayMs = Date.parse(`${today}T00:00:00Z`);
  if (!Number.isFinite(endMs) || !Number.isFinite(todayMs)) return Number.POSITIVE_INFINITY;
  return Math.round((endMs - todayMs) / DAY_MS);
}

/** Ending Soon: validity ends within 3 days, today included (0, 1, or 2 days remaining). */
export function isOfferEndingSoon(endDate: string, today: string): boolean {
  const diff = daysUntilOfferEnd(endDate, today);
  return diff >= 0 && diff < 3;
}

/** Formats `YYYY-MM-DD` as `M/D` without leading zeros. */
export function formatOfferMonthDay(iso: string): string {
  const match = /^\d{4}-(\d{2})-(\d{2})$/.exec(iso);
  if (match === null) return iso;
  return `${String(Number(match[1]))}/${String(Number(match[2]))}`;
}

const COUPONDM_CDN_HOSTS = new Set(["i0.wp.com", "i1.wp.com", "i2.wp.com", "i3.wp.com"]);

/**
 * Allows only HTTPS coupondm upload URLs (direct `coupondm.com/wp-content/uploads/...` or Jetpack
 * `i0..i3.wp.com/coupondm.com/wp-content/uploads/...`); returns `""` for everything else.
 */
export function sanitizeOfferImageUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (trimmed === "") return "";
  try {
    const url = new URL(trimmed);
    if (
      url.protocol !== "https:" ||
      url.username !== "" ||
      url.password !== "" ||
      url.port !== ""
    ) {
      return "";
    }
    const host = url.hostname.toLowerCase();
    if (
      (COUPONDM_CDN_HOSTS.has(host) &&
        url.pathname.startsWith("/coupondm.com/wp-content/uploads/")) ||
      (host === "coupondm.com" && url.pathname.startsWith("/wp-content/uploads/"))
    ) {
      return url.toString();
    }
    return "";
  } catch {
    return "";
  }
}

/** Validates and appends `?w=<px>&ssl=1` to a coupondm/Jetpack CDN image URL; returns `""` when invalid or empty. */
export function resizedOfferImageUrl(rawUrl: string, width: number): string {
  const safe = sanitizeOfferImageUrl(rawUrl);
  if (safe === "") return "";
  const url = new URL(safe);
  url.searchParams.set("w", String(width));
  url.searchParams.set("ssl", "1");
  return url.toString();
}

function isOfferCategoryOrEmpty(value: unknown): value is OfferCategory | "" {
  return (
    value === "" ||
    (typeof value === "string" && (OFFER_CATEGORIES as readonly string[]).includes(value))
  );
}

/** Lightweight runtime check for `GET /api/v1/offers` (keeps Zod out of the first-load bundle). */
export function parseOffersResponse(raw: unknown): OffersResponse | null {
  if (typeof raw !== "object" || raw === null) return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.date !== "string") return null;
  if (obj.updatedAt !== null && typeof obj.updatedAt !== "string") return null;
  if (!Array.isArray(obj.items)) return null;
  const items: OfferItem[] = [];
  for (const entry of obj.items) {
    if (typeof entry !== "object" || entry === null) return null;
    const item = entry as Record<string, unknown>;
    if (
      typeof item.id !== "string" ||
      typeof item.brand !== "string" ||
      !isOfferCategoryOrEmpty(item.category) ||
      typeof item.title !== "string" ||
      typeof item.startDate !== "string" ||
      typeof item.endDate !== "string" ||
      typeof item.isBogo !== "boolean" ||
      typeof item.imageUrl !== "string"
    ) {
      return null;
    }
    items.push({
      id: item.id,
      brand: item.brand,
      category: item.category,
      title: item.title,
      startDate: item.startDate,
      endDate: item.endDate,
      isBogo: item.isBogo,
      imageUrl: sanitizeOfferImageUrl(item.imageUrl),
    });
  }
  return { date: obj.date, updatedAt: obj.updatedAt, items };
}

/** Filters Offers to those currently valid in Asia/Taipei (`startDate <= today <= endDate`). */
export function filterValidOffers(items: readonly OfferItem[], today: string): OfferItem[] {
  return items.filter((item) => item.startDate <= today && today <= item.endDate);
}

/** Picks Today's Offer for Home: Ending Soon first, else newest, never outside BOGO-only brands. */
export function selectTodaysOffer(items: readonly OfferItem[], today: string): OfferItem | null {
  const tracked = filterValidOffers(items, today).filter((item) => item.category !== "");
  const endingSoon = tracked.find((item) => isOfferEndingSoon(item.endDate, today));
  return endingSoon ?? tracked[0] ?? null;
}

/** Picks the newest valid Offer per Offer Category (up to 4), ordered newest start first. */
export function selectCategoryOfferSamples(items: readonly OfferItem[]): OfferItem[] {
  const sorted = items
    .filter((item): item is OfferItem & { category: OfferCategory } => item.category !== "")
    .sort((a, b) => b.startDate.localeCompare(a.startDate));
  const seen = new Set<OfferCategory>();
  const samples: OfferItem[] = [];
  for (const item of sorted) {
    if (seen.has(item.category)) continue;
    seen.add(item.category);
    samples.push(item);
  }
  return samples;
}
