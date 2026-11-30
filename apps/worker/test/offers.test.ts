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

async function readOffers(): Promise<OffersResponse> {
  const res = await setupApp().request("https://split.test/api/v1/offers", {}, env);
  expect(res.status).toBe(200);
  return res.json<OffersResponse>();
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
    expect(calls[0]?.userAgent).toBeTruthy();

    const body = await readOffers();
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

    // Next run: 7-Eleven updates to 403, FamilyMart fails with 500 -> 402 stays!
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
    expect(after.items.map((i) => i.id)).toEqual(["403", "402"]);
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

  it("logs failures without secrets or URLs and keeps previous Offers on failed runs", async () => {
    stubCoupondm(() => [
      {
        id: 301,
        date: "2026-11-29T09:00:00",
        title: { rendered: "7-ELEVEN》咖啡優惠【2026/12/5 止】" },
        categories: [680787152],
      },
    ]);
    await runScheduled(OFFERS_CRON, env, clock.now);
    const initialTime = clock.now;

    const errSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);

    // Non-200 response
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
  });
});
