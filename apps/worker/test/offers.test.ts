import type { OffersResponse } from "@split/shared";
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { OFFERS_CRON, runScheduled } from "../src/maintenance.js";
import { silentReplyClient } from "../src/line/reply-client.js";
import type { RateSource } from "../src/rates/rate-source.js";
import { clock, fakeVerifier } from "./auth-harness.js";

const noopRateSource: RateSource = {
  fetchRate: () => Promise.reject(new Error("unused in offers tests")),
};

function setupApp() {
  return createApp({
    verifier: () => fakeVerifier,
    now: () => clock.now,
    rateSource: noopRateSource,
    lineReplyClient: () => silentReplyClient,
  });
}

interface WpFixture {
  id: number;
  date: string;
  title: { rendered: string };
  categories: number[];
  jetpack_featured_media_url?: string;
}

function stubCoupondm(
  handler: (categoryId: number, url: URL, headers: Headers) => WpFixture[] | Response,
) {
  const calls: { categoryId: number; url: URL; userAgent: string | null }[] = [];
  vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : input.toString());
    expect(url.origin).toBe("https://coupondm.com");
    expect(url.pathname).toBe("/wp-json/wp/v2/posts");
    const categoryId = Number(url.searchParams.get("categories"));
    const headers = new Headers(init?.headers);
    calls.push({ categoryId, url, userAgent: headers.get("User-Agent") });
    const answer = handler(categoryId, url, headers);
    return Promise.resolve(answer instanceof Response ? answer : Response.json(answer));
  });
  return calls;
}

async function readOffersWithHeaders(): Promise<{
  body: OffersResponse;
  cacheControl: string | null;
}> {
  const res = await setupApp().request("https://split.test/api/v1/offers", {}, env);
  expect(res.status).toBe(200);
  return {
    body: await res.json<OffersResponse>(),
    cacheControl: res.headers.get("Cache-Control"),
  };
}

async function readOffers(): Promise<OffersResponse> {
  return (await readOffersWithHeaders()).body;
}

describe("coupondm Offers cron through the public route", () => {
  beforeEach(async () => {
    // 2026-11-30 06:00:00 Asia/Taipei = 2026-11-29T22:00:00Z
    clock.now = Date.parse("2026-11-29T22:00:00.000Z");
    await env.DB.prepare("DELETE FROM offers").run();
    await env.DB.prepare("DELETE FROM offers_runs").run();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("parses all tracked brands and date forms, cleans titles, drops roundups and undated posts, and dedupes multi-category posts", async () => {
    const calls = stubCoupondm((categoryId) => {
      if (categoryId === 680787152) {
        return [
          {
            id: 101,
            date: "2026-11-28T09:00:00",
            title: {
              rendered:
                "7-ELEVEN》☕好茶不打烊 HAPPY HOURS！指定時間、指定品項買一送一！！【2026/12/2 止】",
            },
            categories: [680787152, 680788733],
            jetpack_featured_media_url:
              "https://i0.wp.com/coupondm.com/wp-content/uploads/2026/11/tea.jpg",
          },
          {
            id: 102,
            date: "2026-11-30T05:00:00",
            title: {
              rendered:
                "7-ELEVEN》&#8220;7-11&#8221;【會員日】統一超商咖啡第2杯半價｜促銷目錄 優惠內容【2026/12/10止】",
            },
            categories: [680787152],
            jetpack_featured_media_url:
              "https://i0.wp.com/coupondm.com/wp-content/uploads/2026/11/coffee.jpg",
          },
          {
            id: 103,
            date: "2026-11-30T04:00:00",
            title: {
              rendered:
                "2026 今天飲料買一送一、第二杯半價》11月30日 星巴克、7-11（每日更新）【2026/11/30 止】",
            },
            categories: [680787152],
          },
          {
            id: 104,
            date: "2026-11-30T04:00:00",
            title: { rendered: "7-ELEVEN》沒有結束日期的文章" },
            categories: [680787152],
          },
          {
            id: 105,
            date: "2026-11-20T09:00:00",
            title: { rendered: "7-ELEVEN》已過期優惠【2026/11/29 止】" },
            categories: [680787152],
          },
        ];
      }
      if (categoryId === 680787174) {
        return [
          {
            id: 106,
            date: "2026-11-29T08:00:00",
            title: { rendered: "好市多》好市多會員護照【2026/11/30-12/18】" },
            categories: [680787174],
          },
        ];
      }
      if (categoryId === 680787298) {
        return [
          {
            id: 107,
            date: "2026-11-25T08:00:00",
            title: { rendered: "星巴克》星巴克好友分享日【2026/11/30 當日11:00-20:00】" },
            categories: [680787298],
          },
          // Also filed under FamilyMart (108 below): stored only once.
          {
            id: 108,
            date: "2026-11-29T08:00:00",
            title: { rendered: "跨店優惠【2026/11/30 當日】" },
            categories: [680787160, 680787298],
          },
        ];
      }
      if (categoryId === 680787160) {
        return [
          {
            id: 108,
            date: "2026-11-29T08:00:00",
            title: { rendered: "跨店優惠【2026/11/30 當日】" },
            categories: [680787160, 680787298],
          },
        ];
      }
      return [];
    });

    await runScheduled(OFFERS_CRON, env, clock.now);

    expect(calls).toHaveLength(18);
    expect(new Set(calls.map((c) => c.categoryId)).size).toBe(18);
    expect(calls[0]?.url.searchParams.get("per_page")).toBe("100");
    expect(calls[0]?.userAgent).toBeTruthy();

    const { body, cacheControl } = await readOffersWithHeaders();
    expect(cacheControl).toBe("public, max-age=300");
    expect(body.date).toBe("2026-11-30");
    expect(body.updatedAt).toBe(new Date(clock.now).toISOString());
    expect(body.items).toEqual([
      {
        id: "108",
        brand: "familymart",
        category: "convenience",
        title: "跨店優惠",
        startDate: "2026-11-30",
        endDate: "2026-11-30",
        isBogo: false,
        imageUrl: "",
      },
      {
        id: "107",
        brand: "starbucks",
        category: "cafe",
        title: "好友分享日",
        startDate: "2026-11-30",
        endDate: "2026-11-30",
        isBogo: false,
        imageUrl: "",
      },
      {
        id: "106",
        brand: "costco",
        category: "hypermarket",
        title: "會員護照",
        startDate: "2026-11-30",
        endDate: "2026-12-18",
        isBogo: false,
        imageUrl: "",
      },
      {
        id: "102",
        brand: "7-eleven",
        category: "convenience",
        title: '" " 會員日 咖啡第2杯半價',
        startDate: "2026-11-30",
        endDate: "2026-12-10",
        isBogo: false,
        imageUrl: "https://i0.wp.com/coupondm.com/wp-content/uploads/2026/11/coffee.jpg",
      },
      {
        id: "101",
        brand: "7-eleven",
        category: "convenience",
        title: "好茶不打烊 HAPPY HOURS 指定時間、指定品項買一送一",
        startDate: "2026-11-28",
        endDate: "2026-12-02",
        isBogo: true,
        imageUrl: "https://i0.wp.com/coupondm.com/wp-content/uploads/2026/11/tea.jpg",
      },
    ]);
  });

  it("keeps a failing category's previous Offers while succeeded categories update", async () => {
    stubCoupondm((categoryId) => {
      if (categoryId === 680787152) {
        return [
          {
            id: 401,
            date: "2026-11-29T09:00:00",
            title: { rendered: "7-ELEVEN》舊活動【2026/12/5 止】" },
            categories: [680787152],
          },
        ];
      }
      if (categoryId === 680787160) {
        return [
          {
            id: 402,
            date: "2026-11-29T09:00:00",
            title: { rendered: "全家》霜淇淋買一送一【2026/12/5 止】" },
            categories: [680787160],
          },
        ];
      }
      return [];
    });
    await runScheduled(OFFERS_CRON, env, clock.now);
    expect((await readOffers()).items.map((i) => i.id)).toEqual(["402", "401"]);

    // Next run: 7-Eleven updates to 403 (omitting unexpired 401), FamilyMart fails 500 -> both 401 & 402 stay!
    clock.now += 3_600_000;
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    stubCoupondm((categoryId) => {
      if (categoryId === 680787160) return new Response("upstream error", { status: 500 });
      if (categoryId === 680787152) {
        return [
          {
            id: 403,
            date: "2026-11-30T09:00:00",
            title: { rendered: "7-ELEVEN》新活動【2026/12/6 止】" },
            categories: [680787152],
          },
        ];
      }
      return [];
    });
    await runScheduled(OFFERS_CRON, env, clock.now);
    expect(errSpy).toHaveBeenCalledTimes(1);

    const after = await readOffers();
    expect(after.items.map((i) => i.id)).toEqual(["403", "402", "401"]);
  });

  it("drops Offers that ended before today in Asia/Taipei on subsequent runs", async () => {
    stubCoupondm(() => [
      {
        id: 201,
        date: "2026-11-28T09:00:00",
        title: { rendered: "7-ELEVEN》今日最後一天【2026/11/30 止】" },
        categories: [680787152],
      },
    ]);
    await runScheduled(OFFERS_CRON, env, clock.now);
    expect((await readOffers()).items).toHaveLength(1);

    // Advance to 2026-12-01 06:00 Taipei (2026-11-30T22:00:00Z)
    clock.now = Date.parse("2026-11-30T22:00:00.000Z");
    stubCoupondm(() => []);
    await runScheduled(OFFERS_CRON, env, clock.now);

    const body = await readOffers();
    expect(body.date).toBe("2026-12-01");
    expect(body.items).toEqual([]);
  });

  it("logs failures without secrets or URLs, prunes expired Offers even when all fail, and keeps valid Offers + updatedAt", async () => {
    stubCoupondm(() => [
      {
        id: 301,
        date: "2026-11-29T09:00:00",
        title: { rendered: "7-ELEVEN》咖啡優惠【2026/12/5 止】" },
        categories: [680787152],
      },
      {
        id: 302,
        date: "2026-11-28T09:00:00",
        title: { rendered: "7-ELEVEN》昨日到期【2026/11/30 止】" },
        categories: [680787152],
      },
    ]);
    await runScheduled(OFFERS_CRON, env, clock.now);
    const initialTime = clock.now;

    const errSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);

    // Non-200 response next day (2026-12-01 Taipei)
    clock.now += 86_400_000;
    stubCoupondm(() => new Response("blocked", { status: 403 }));
    await runScheduled(OFFERS_CRON, env, clock.now);

    // Invalid JSON response
    stubCoupondm(() => new Response("not-json", { status: 200 }));
    await runScheduled(OFFERS_CRON, env, clock.now);

    // Network failure
    vi.stubGlobal("fetch", () => Promise.reject(new TypeError("network down")));
    await runScheduled(OFFERS_CRON, env, clock.now);

    expect(errSpy).toHaveBeenCalledTimes(3 * 18);
    for (const [line] of errSpy.mock.calls) {
      expect(String(line)).not.toContain("coupondm.com");
      expect(String(line)).toContain("offers_category_fetch_failed");
    }

    const body = await readOffers();
    expect(body.updatedAt).toBe(new Date(initialTime).toISOString());
    expect(body.items.map((item) => item.id)).toEqual(["301"]);
  });

  it("collects Today's BOGO for tracked and outside brands, dedupes tracked overlap, and preserves prior BOGO-only rows on fetch failure", async () => {
    stubCoupondm((categoryId) => {
      if (categoryId === 680787152) {
        return [
          {
            id: 501,
            date: "2026-11-30T08:00:00",
            // Does not include 680788733 on categories array, yet appears in 買一送一 feed below.
            title: { rendered: "7-ELEVEN》美式咖啡優惠【2026/12/4 止】" },
            categories: [680787152],
          },
        ];
      }
      if (categoryId === 680788733) {
        return [
          {
            id: 501,
            date: "2026-11-30T08:00:00",
            title: { rendered: "7-ELEVEN》美式咖啡優惠【2026/12/4 止】" },
            categories: [680787152, 680788733],
          },
          {
            id: 502,
            date: "2026-11-30T09:00:00",
            title: { rendered: "麥當勞》大薯買一送一【2026/12/3 止】" },
            categories: [680788733],
            jetpack_featured_media_url:
              "https://i0.wp.com/coupondm.com/wp-content/uploads/2026/11/fries.jpg",
          },
        ];
      }
      return [];
    });

    await runScheduled(OFFERS_CRON, env, clock.now);
    const first = await readOffers();
    expect(first.items).toEqual([
      {
        id: "502",
        brand: "麥當勞",
        category: "",
        title: "大薯買一送一",
        startDate: "2026-11-30",
        endDate: "2026-12-03",
        isBogo: true,
        imageUrl: "https://i0.wp.com/coupondm.com/wp-content/uploads/2026/11/fries.jpg",
      },
      {
        id: "501",
        brand: "7-eleven",
        category: "convenience",
        title: "美式咖啡優惠",
        startDate: "2026-11-30",
        endDate: "2026-12-04",
        isBogo: true,
        imageUrl: "",
      },
    ]);

    // If 買一送一 fails on the next run while tracked succeeds, outside-brand 502 stays.
    clock.now += 3_600_000;
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    stubCoupondm((categoryId) => {
      if (categoryId === 680788733) return new Response("boom", { status: 502 });
      if (categoryId === 680787152) {
        return [
          {
            id: 501,
            date: "2026-11-30T08:00:00",
            title: { rendered: "7-ELEVEN》美式咖啡優惠【2026/12/4 止】" },
            categories: [680787152],
          },
        ];
      }
      return [];
    });

    await runScheduled(OFFERS_CRON, env, clock.now);
    expect(errSpy).toHaveBeenCalledTimes(1);
    const afterFailure = await readOffers();
    expect(afterFailure.items.map((item) => item.id)).toEqual(["502", "501"]);
    // Tracked 501 preserves known true isBogo even when 買一送一 feed fails and tracked feed omits 680788733.
    expect(afterFailure.items.find((item) => item.id === "501")?.isBogo).toBe(true);
  });

  it("validates image URLs, decodes/strips keycaps & invalid HTML entities, enforces New-Year-only date rollover, caps Cache-Control at Taipei midnight, and preserves failed-brand BOGO overlap", async () => {
    // Seed an existing 7-Eleven row with its tracked brand and category.
    stubCoupondm((categoryId) =>
      categoryId === 680787152
        ? [
            {
              id: 601,
              date: "2026-11-29T08:00:00",
              title: { rendered: "7-ELEVEN》舊咖啡活動【2026/12/5 止】" },
              categories: [680787152],
            },
          ]
        : [],
    );
    await runScheduled(OFFERS_CRON, env, clock.now);

    // Next run: 7-Eleven fails 500 while 買一送一 returns existing 601, keycap + Latin post 602, rollover 606, direct coupondm URL 607, and rejected items.
    clock.now += 3_600_000;
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    stubCoupondm((categoryId) => {
      if (categoryId === 680787152) return new Response("fail", { status: 500 });
      if (categoryId === 680788733) {
        return [
          {
            id: 601,
            date: "2026-11-29T08:00:00",
            title: { rendered: "7-ELEVEN》被買一送一帶到【2026/12/5 止】" },
            categories: [680787152, 680788733],
          },
          {
            id: 602,
            date: "2026-11-30T09:00:00",
            title: {
              rendered:
                "全家》買café👍🏽🇹🇼👨‍👩‍👧‍👦第2️⃣送1️⃣優惠&#9999999;&#55296;&#x110000;【2026/12/4 止】",
            },
            categories: [680787160, 680788733],
            jetpack_featured_media_url:
              "https://evil.example/coupondm.com/wp-content/uploads/x.jpg",
          },
          {
            id: 603,
            date: "2026-11-30T09:00:00",
            title: { rendered: "星巴克》結束早於發文日【2026/11/28 止】" },
            categories: [680787298, 680788733],
          },
          {
            id: 604,
            date: "2026-11-30T09:00:00",
            title: { rendered: "星巴克》非跨年倒置區間【2026/4/15-3/20】" },
            categories: [680787298, 680788733],
          },
          {
            id: 605,
            date: "2026-11-30T09:00:00",
            title: { rendered: "星巴克》跨年倒置區間【2026/12/10-2026/12/01】" },
            categories: [680787298, 680788733],
          },
          {
            id: 606,
            date: "2026-11-30T08:00:00",
            title: { rendered: "星巴克》年底跨新年檔期【2026/11/30-1/5】" },
            categories: [680787298, 680788733],
            jetpack_featured_media_url:
              "https://i3.wp.com/coupondm.com/wp-content/uploads/2026/11/newyear.jpg",
          },
          {
            id: 607,
            date: "2026-11-30T07:00:00",
            title: { rendered: "好市多》直接圖床網址【2026/12/5 止】" },
            categories: [680787174, 680788733],
            jetpack_featured_media_url:
              "https://coupondm.com/wp-content/uploads/2026/11/direct.jpg",
          },
          {
            id: 608,
            date: "2026-11-30T06:00:00",
            title: { rendered: "好市多》拒絕遍歷圖床【2026/12/5 止】" },
            categories: [680787174, 680788733],
            jetpack_featured_media_url:
              "https://i0.wp.com/coupondm.com/wp-content/uploads/../../other/bad.jpg",
          },
        ];
      }
      return [];
    });

    await runScheduled(OFFERS_CRON, env, clock.now);
    // 23:58:00 Asia/Taipei on 2026-11-30 (= 15:58:00Z): Cache-Control caps at 120 seconds until midnight.
    clock.now = Date.parse("2026-11-30T15:58:00.000Z");
    const { body: after, cacheControl } = await readOffersWithHeaders();
    expect(cacheControl).toBe("public, max-age=120");
    expect(after.items).toEqual([
      {
        id: "608",
        brand: "costco",
        category: "hypermarket",
        title: "拒絕遍歷圖床",
        startDate: "2026-11-30",
        endDate: "2026-12-05",
        isBogo: true,
        imageUrl: "",
      },
      {
        id: "607",
        brand: "costco",
        category: "hypermarket",
        title: "直接圖床網址",
        startDate: "2026-11-30",
        endDate: "2026-12-05",
        isBogo: true,
        imageUrl: "https://coupondm.com/wp-content/uploads/2026/11/direct.jpg",
      },
      {
        id: "606",
        brand: "starbucks",
        category: "cafe",
        title: "年底跨新年檔期",
        startDate: "2026-11-30",
        endDate: "2027-01-05",
        isBogo: true,
        imageUrl: "https://i3.wp.com/coupondm.com/wp-content/uploads/2026/11/newyear.jpg",
      },
      {
        id: "602",
        brand: "familymart",
        category: "convenience",
        title: "買 café 第2送1優惠",
        startDate: "2026-11-30",
        endDate: "2026-12-04",
        isBogo: true,
        imageUrl: "",
      },
      {
        id: "601",
        brand: "7-eleven",
        category: "convenience",
        title: "舊咖啡活動",
        startDate: "2026-11-29",
        endDate: "2026-12-05",
        isBogo: true,
        imageUrl: "",
      },
    ]);
  });
});
