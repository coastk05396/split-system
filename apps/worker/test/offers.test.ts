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

  it("parses 7-Eleven posts, cleans titles, drops roundups and undated posts, and returns valid Offers newest start first", async () => {
    const calls = stubCoupondm(() => [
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
        jetpack_featured_media_url:
          "https://i0.wp.com/coupondm.com/wp-content/uploads/2026/11/roundup.jpg",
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
    ]);

    await runScheduled(OFFERS_CRON, env, clock.now);

    expect(calls).toHaveLength(1);
    expect(calls[0]?.categoryId).toBe(680787152);
    expect(calls[0]?.userAgent).toBeTruthy();

    const body = await readOffers();
    expect(body.date).toBe("2026-11-30");
    expect(body.updatedAt).toBe(new Date(clock.now).toISOString());
    expect(body.items).toEqual([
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

    expect(errSpy).toHaveBeenCalledTimes(3);
    for (const [line] of errSpy.mock.calls) {
      expect(String(line)).not.toContain("coupondm.com");
      expect(String(line)).toContain("offers_category_fetch_failed");
    }

    const body = await readOffers();
    expect(body.updatedAt).toBe(new Date(initialTime).toISOString());
    expect(body.items.map((item) => item.id)).toEqual(["301"]);
  });
});
