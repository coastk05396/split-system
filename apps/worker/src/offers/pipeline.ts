import { type OfferCategory, sanitizeOfferImageUrl } from "@split/shared";
import {
  BOGO_COUPONDM_CATEGORY_ID,
  type CategoryFetchResult,
  TRACKED_OFFER_SOURCES,
} from "./sources.js";

export interface OfferRow {
  postId: number;
  brand: string;
  category: OfferCategory | "";
  title: string;
  startDate: string;
  endDate: string;
  isBogo: number;
  imageUrl: string;
  runDate: string;
}

const NAMED_HTML_ENTITIES: Readonly<Record<string, string>> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  ndash: "–",
  mdash: "—",
  lsquo: "‘",
  rsquo: "’",
  ldquo: "“",
  rdquo: "”",
  hellip: "…",
};

function decodeNumericEntity(rawDigits: string, radix: number): string {
  const code = Number.parseInt(rawDigits, radix);
  if (
    !Number.isInteger(code) ||
    code <= 0 ||
    code > 0x10ffff ||
    (code >= 0xd800 && code <= 0xdfff)
  ) {
    return "";
  }
  return String.fromCodePoint(code);
}

/** Unescapes HTML numeric and common named entities from WordPress `title.rendered`. */
export function unescapeHtml(raw: string): string {
  return raw.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (full, entity: string) => {
    if (entity.startsWith("#x") || entity.startsWith("#X")) {
      return decodeNumericEntity(entity.slice(2), 16);
    }
    if (entity.startsWith("#")) {
      return decodeNumericEntity(entity.slice(1), 10);
    }
    return NAMED_HTML_ENTITIES[entity.toLowerCase()] ?? full;
  });
}

function isValidCalendarDate(iso: string): boolean {
  const date = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === iso;
}

function toIsoDate(year: number, month: number, day: number): string | null {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return null;
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const iso = `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  return isValidCalendarDate(iso) ? iso : null;
}

/** True for coupondm's daily multi-brand beverage roundup posts (ADR 0019). */
export function isDailyRoundupTitle(unescapedTitle: string): boolean {
  return (
    /^(?:\d{4}\s*)?今天飲料買一送一/.test(unescapedTitle.trim()) &&
    unescapedTitle.includes("每日更新")
  );
}

export interface ParsedOfferDates {
  startDate: string;
  endDate: string;
  matchedBracket: string;
}

/**
 * Extracts validity dates from a coupondm post title:
 * - `【YYYY/M/D-M/D】` (or with explicit end year); gives both dates
 * - `【YYYY/M/D 當日…】` starts and ends that single day
 * - `【YYYY/M/D 止】` (with or without a space); start = post date
 */
export function parseOfferDates(
  unescapedTitle: string,
  postDateRaw: string,
): ParsedOfferDates | null {
  const postDate = postDateRaw.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(postDate) || !isValidCalendarDate(postDate)) return null;

  const range =
    /【\s*(\d{4})\/(\d{1,2})\/(\d{1,2})\s*[-–~]\s*(?:(\d{4})\/)?(\d{1,2})\/(\d{1,2})\s*】/.exec(
      unescapedTitle,
    );
  if (range !== null) {
    const startYear = Number(range[1]);
    const startMonth = Number(range[2]);
    const startDay = Number(range[3]);
    const endMonth = Number(range[5]);
    const endDay = Number(range[6]);
    const endYear =
      range[4] !== undefined
        ? Number(range[4])
        : startMonth >= 11 && endMonth <= 2
          ? startYear + 1
          : startYear;
    const startDate = toIsoDate(startYear, startMonth, startDay);
    const endDate = toIsoDate(endYear, endMonth, endDay);
    if (startDate === null || endDate === null || startDate > endDate) return null;
    return { startDate, endDate, matchedBracket: range[0] };
  }

  const singleDay = /【\s*(\d{4})\/(\d{1,2})\/(\d{1,2})\s*當日[^】]*】/.exec(unescapedTitle);
  if (singleDay !== null) {
    const dayDate = toIsoDate(Number(singleDay[1]), Number(singleDay[2]), Number(singleDay[3]));
    if (dayDate === null) return null;
    return { startDate: dayDate, endDate: dayDate, matchedBracket: singleDay[0] };
  }

  const endOnly = /【\s*(\d{4})\/(\d{1,2})\/(\d{1,2})\s*止\s*】/.exec(unescapedTitle);
  if (endOnly !== null) {
    const endDate = toIsoDate(Number(endOnly[1]), Number(endOnly[2]), Number(endOnly[3]));
    if (endDate === null || endDate < postDate) return null;
    return { startDate: postDate, endDate, matchedBracket: endOnly[0] };
  }

  return null;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function stripBrandAliases(text: string, aliases: readonly string[]): string {
  let result = text;
  const sorted = [...aliases].sort((a, b) => b.length - a.length);
  for (const alias of sorted) {
    if (alias === "") continue;
    const escaped = escapeRegExp(alias);
    const isAscii = /^[\x20-\x7E]+$/.test(alias);
    const pattern = isAscii
      ? new RegExp(`(?<![A-Za-z0-9])${escaped}(?![A-Za-z0-9])`, "gi")
      : new RegExp(escaped, "g");
    result = result.replace(pattern, " ");
  }
  return result;
}

const EMOJI_SEQUENCE_RE =
  /(?:[0-9#*]\uFE0F?\u20E3|\p{Extended_Pictographic}|\p{Emoji_Modifier}|[\u{1F1E6}-\u{1F1FF}]|\u200D|\uFE0F|\u20E3)+/gu;

/**
 * Cleans an Offer title by fixed rules (ADR 0019), never rewriting copy:
 * removes brand before `》`, emoji, the date `【…】`, trailing `促銷目錄 優惠內容`,
 * unwraps other `【…】`, drops `！`/`!`/`～`, turns `》`/`｜` into spaces,
 * straightens curly quotes, strips the Offer's own brand aliases, and spaces Chinese from Latin.
 */
export function cleanOfferTitle(
  unescapedTitle: string,
  matchedBracket: string,
  brandAliases: readonly string[],
): string {
  let title = unescapedTitle.replace(/[“”]/g, '"').replace(/[‘’]/g, "'");

  // Drop the leading `<brand>》` prefix when present.
  title = title.replace(/^[^》]+》/, "");

  // Remove the matched date bracket, then unwrap any remaining `【…】` keeping inner text.
  if (matchedBracket !== "") {
    title = title.replace(matchedBracket, " ");
  }
  title = title.replace(/【([^】]*)】/g, " $1 ");

  // Remove whole emoji sequences (pictographs, skin tones, flags, ZWJ, VS16) without touching ASCII digits.
  title = title.replace(EMOJI_SEQUENCE_RE, "");

  // Remove exclamation marks / tildes and normalize `》` / `｜` separators into spaces.
  title = title.replace(/[！!～》｜|]+/g, " ");

  // Remove trailing `促銷目錄 優惠內容`.
  title = title.replace(/\s*促銷目錄\s*優惠內容\s*$/u, " ");

  // Remove the Offer's own brand name and aliases from the remaining title.
  title = stripBrandAliases(title, brandAliases);

  // Separate Chinese (Han) characters from Unicode Latin letters with a space.
  title = title
    .replace(/(\p{Script=Han})(\p{Script=Latin})/gu, "$1 $2")
    .replace(/(\p{Script=Latin})(\p{Script=Han})/gu, "$1 $2");

  return title.replace(/\s+/g, " ").trim();
}

export interface CollectedOffers {
  runDate: string;
  succeededBrands: string[];
  bogoSucceeded: boolean;
  offers: OfferRow[];
}

function extractOutsideBrand(unescapedTitle: string): string | null {
  const idx = unescapedTitle.indexOf("》");
  if (idx <= 0) return null;
  const raw = unescapedTitle.slice(0, idx).replace(EMOJI_SEQUENCE_RE, "").trim();
  return raw === "" ? null : raw;
}

export function collectOffers(
  results: readonly CategoryFetchResult[],
  today: string,
): CollectedOffers {
  const byPostId = new Map<number, OfferRow>();
  const succeededBrands: string[] = [];
  let bogoSucceeded = false;

  // First pass: tracked brand categories take ownership of any post in them.
  for (const res of results) {
    if (!res.ok || res.source === null) continue;
    succeededBrands.push(res.source.brandId);

    for (const post of res.posts) {
      try {
        const unescaped = unescapeHtml(post.title.rendered);
        if (isDailyRoundupTitle(unescaped)) continue;

        const parsedDates = parseOfferDates(unescaped, post.date);
        if (parsedDates === null) continue;
        if (parsedDates.endDate < today) continue;

        const isBogo = post.categories.includes(BOGO_COUPONDM_CATEGORY_ID);
        const existing = byPostId.get(post.id);
        if (existing !== undefined) {
          if (isBogo) existing.isBogo = 1;
          continue;
        }

        const cleanedTitle = cleanOfferTitle(
          unescaped,
          parsedDates.matchedBracket,
          res.source.aliases,
        );
        if (cleanedTitle === "") continue;

        const imageUrl =
          typeof post.jetpack_featured_media_url === "string"
            ? sanitizeOfferImageUrl(post.jetpack_featured_media_url)
            : "";

        byPostId.set(post.id, {
          postId: post.id,
          brand: res.source.brandId,
          category: res.source.category,
          title: cleanedTitle,
          startDate: parsedDates.startDate,
          endDate: parsedDates.endDate,
          isBogo: isBogo ? 1 : 0,
          imageUrl,
          runDate: today,
        });
      } catch {
        continue;
      }
    }
  }

  // Second pass: 買一送一 marks BOGO on tracked posts (even if that brand's fetch missed/failed)
  // and adds outside brands with category "".
  for (const res of results) {
    if (!res.ok || res.source !== null || res.coupondmCategoryId !== BOGO_COUPONDM_CATEGORY_ID) {
      continue;
    }
    bogoSucceeded = true;

    for (const post of res.posts) {
      try {
        const existing = byPostId.get(post.id);
        if (existing !== undefined) {
          existing.isBogo = 1;
          continue;
        }

        const unescaped = unescapeHtml(post.title.rendered);
        if (isDailyRoundupTitle(unescaped)) continue;

        const parsedDates = parseOfferDates(unescaped, post.date);
        if (parsedDates === null) continue;
        if (parsedDates.endDate < today) continue;

        const trackedSource = TRACKED_OFFER_SOURCES.find((src) =>
          post.categories.includes(src.coupondmCategoryId),
        );
        const brandLabel = trackedSource !== undefined ? null : extractOutsideBrand(unescaped);
        if (trackedSource === undefined && brandLabel === null) continue;

        const aliases = trackedSource !== undefined ? trackedSource.aliases : [brandLabel ?? ""];
        const cleanedTitle = cleanOfferTitle(unescaped, parsedDates.matchedBracket, aliases);
        if (cleanedTitle === "") continue;

        const imageUrl =
          typeof post.jetpack_featured_media_url === "string"
            ? sanitizeOfferImageUrl(post.jetpack_featured_media_url)
            : "";

        byPostId.set(post.id, {
          postId: post.id,
          brand: trackedSource !== undefined ? trackedSource.brandId : (brandLabel ?? ""),
          category: trackedSource !== undefined ? trackedSource.category : "",
          title: cleanedTitle,
          startDate: parsedDates.startDate,
          endDate: parsedDates.endDate,
          isBogo: 1,
          imageUrl,
          runDate: today,
        });
      } catch {
        continue;
      }
    }
  }

  return {
    runDate: today,
    succeededBrands,
    bogoSucceeded,
    offers: [...byPostId.values()],
  };
}
