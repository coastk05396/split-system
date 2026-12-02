import { act, screen, waitFor, within } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeUser } from "../../test/fake-api.js";
import { renderApp } from "../../test/render-app.js";

describe("public landing route", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: Date.parse("2026-11-30T02:00:00.000Z"), shouldAdvanceTime: true });
  });

  afterEach(() => {
    vi.useRealTimers();
  });
  it.each([false, true])("shows the editorial page when signed in is %s", async (signedIn) => {
    const { router } = renderApp({
      path: "/landing",
      ...(signedIn ? { cookieUser: makeUser("小宇") } : {}),
    });
    expect(
      await screen.findByRole("heading", {
        level: 1,
        name: "搶低價機票、撿日常好康，出遊好分帳。",
      }),
    ).toBeVisible();
    expect(router.state.location.pathname).toBe("/landing");
    expect(screen.queryByRole("navigation", { name: "側邊導覽" })).toBeNull();
    expect(screen.getByRole("link", { name: /逛機票看板/ })).toHaveAttribute("href", "/flights");
    expect(screen.getByRole("link", { name: /^逛好康$/ })).toHaveAttribute("href", "/offers");
    expect(screen.getByRole("region", { name: "今日浮動特價機票" })).toBeVisible();

    // Hero flight + offers CTAs & one sign-in entry (top header)
    expect(screen.getAllByRole("link", { name: "登入" })).toHaveLength(1);
    expect(screen.queryByRole("link", { name: "登入開始使用" })).toBeNull();
    expect(screen.queryByRole("link", { name: "低價機票" })).toBeNull();
    expect(screen.queryByText(/低價機票雷達 × 出遊分帳/)).toBeNull();
    expect(screen.queryByText(/不用註冊就能逛/)).toBeNull();

    // Concise 3-step visual guide on one line without Trip.com text
    expect(screen.getByText("挑機票")).toBeVisible();
    expect(screen.getByText("撿好康")).toBeVisible();
    expect(screen.getByText("回小芽分帳")).toBeVisible();
    const stepsRow = screen.getByText("挑機票").closest("div");
    expect(stepsRow).toHaveClass("whitespace-nowrap");
    expect(screen.queryByRole("heading", { level: 3, name: "每日低價雷達" })).toBeNull();
    expect(document.body.textContent).not.toMatch(/Trip\.com/i);

    // Hero uses the app's sans heading font, and the footer drops the tagline
    const hero = screen.getByRole("heading", { level: 1 });
    expect(hero.className).not.toContain("font-serif");
    expect(hero.className).toContain("font-black");
    expect(screen.queryByText(/不經手任何款項/)).toBeNull();
    expect(screen.getByRole("link", { name: "服務條款" })).toBeVisible();
  });

  it("shows the same v3 city cards as /flights: city-only name, route chip, fare-count pill, no directness, solid pill from 40%", async () => {
    const { api } = renderApp({ path: "/landing" });
    const board = await screen.findByRole("region", { name: "今日浮動特價機票" });
    const cards = await within(board).findAllByRole("heading", { level: 2 });
    expect(cards.length).toBeLessThanOrEqual(5); // shared title + at most 4 cards
    for (const card of cards.slice(1)) {
      expect(card.textContent).not.toMatch(/東京成田|大阪關西|首爾仁川|直飛/);
      expect(card.textContent).toMatch(/\d+ 筆/);
    }
    // Same shared title block as /flights, as an h2 under the page's h1
    const title = within(board).getByRole("heading", { level: 2, name: "今天想飛去哪？" });
    expect(within(title).getByText("去哪")).toBeVisible();
    expect(within(board).getByText("BETA").className).toContain("bg-[#fef3c7]");
    expect(within(board).getByText("每天 08:00 更新")).toBeVisible();
    expect(board.textContent).not.toMatch(/•/);
    // Default fallback fares carry no typical-low Baseline and therefore render no Deal Signal
    expect(within(board).queryByText(/省 \d+%/)).toBeNull();
    expect(api.dailyFlights).toBeDefined();
  });

  it("renders v3 Deal Signal tiers on /landing when live deals carry discounts", async () => {
    const { api } = renderApp({ path: "/landing" });
    api.dailyFlights = {
      date: "2026-11-16",
      updatedAt: "2026-11-16T00:00:00.000Z",
      isFallback: false,
      items: [
        {
          id: "steal-1",
          origin: "TPE",
          dest: "NRT",
          region: "jp",
          outDate: "2026-12-01",
          inDate: "2026-12-05",
          priceTwd: 5000,
          discountPct: 45,
          tag: "steal",
          airlines: ["MM"],
          transfers: 0,
        },
        {
          id: "below-1",
          origin: "TPE",
          dest: "KIX",
          region: "jp",
          outDate: "2026-12-03",
          inDate: "2026-12-07",
          priceTwd: 6200,
          discountPct: 20,
          tag: "below_market",
          airlines: ["IT"],
          transfers: 0,
        },
        {
          id: "normal-1",
          origin: "TPE",
          dest: "ICN",
          region: "kr",
          outDate: "2026-12-10",
          inDate: "2026-12-14",
          priceTwd: 7100,
          discountPct: 12,
          tag: "normal",
          airlines: ["KE"],
          transfers: 0,
        },
      ],
    };

    const board = await screen.findByRole("region", { name: "今日浮動特價機票" });
    const tokyoToggle = await within(board).findByRole("button", { name: /東京/ });
    const osakaToggle = within(board).getByRole("button", { name: /大阪/ });
    const seoulToggle = within(board).getByRole("button", { name: /首爾/ });

    const stealBadge = within(tokyoToggle).getByText("省 45%");
    expect(stealBadge).toBeVisible();
    expect(stealBadge).toHaveClass("flight-stamp");
    const belowBadge = within(osakaToggle).getByText("省 20%");
    expect(belowBadge).toBeVisible();
    expect(within(seoulToggle).queryByText(/省/)).toBeNull();
  });

  it("lets visitors filter live floating deals and toggle to English on the landing page", async () => {
    const user = userEvent.setup();
    const { api } = renderApp({ path: "/landing" });
    api.dailyFlights = { ...api.dailyFlights, isFallback: true };

    const board = await screen.findByRole("region", { name: "今日浮動特價機票" });
    const heroSection = board.closest("main")?.querySelector("section");
    expect(heroSection).toHaveClass("grid-cols-1", "lg:grid-cols-[0.95fr_1.05fr]");
    expect(board).toHaveClass("min-w-0");
    expect(board.querySelector("li")).toHaveClass("min-w-0");
    expect(board.querySelectorAll("svg[data-country]").length).toBeGreaterThan(0);
    expect(board.textContent).not.toMatch(/Trip\.com/i);

    await user.click(within(board).getByRole("button", { name: "日本" }));
    expect(within(board).getAllByText(/東京|大阪|沖繩|札幌|福岡/)[0]).toBeVisible();

    await user.click(screen.getByRole("button", { name: "切換為英文" }));
    expect(
      await screen.findByRole("heading", {
        level: 1,
        name: "Find flights, snag daily offers, split trips easily.",
      }),
    ).toBeVisible();
    expect(screen.getByText("Flights").closest("div")).toHaveClass("whitespace-nowrap");
    expect(screen.getByRole("link", { name: /See flights/ }).parentElement).toHaveClass(
      "flex-nowrap",
    );
    expect(screen.getByRole("link", { name: /See offers/ })).toHaveAttribute("href", "/offers");
    expect(screen.getByText("Sprout")).toBeVisible();
    expect(await screen.findByText("Sample fares. Live deals arrive daily at 8 AM.")).toBeVisible();
  });

  it("shows Today's Offers per Offer Category after the flight board, opens a coupon dialog on tap, and hides when empty", async () => {
    const user = userEvent.setup();
    const { api } = renderApp({ path: "/landing" });
    api.offers = {
      date: "2026-11-30",
      updatedAt: "2026-11-29T22:00:00.000Z",
      items: [
        {
          id: "outside-bogo",
          brand: "麥當勞",
          category: "",
          title: "大薯買一送一",
          startDate: "2026-11-30",
          endDate: "2026-12-03",
          isBogo: true,
          imageUrl: "",
        },
        {
          id: "conv-new",
          brand: "7-eleven",
          category: "convenience",
          title: "美式買一送一較早",
          startDate: "2026-11-28",
          endDate: "2026-12-05",
          isBogo: true,
          imageUrl: "https://i0.wp.com/coupondm.com/wp-content/uploads/2026/11/tea.jpg",
        },
        {
          id: "conv-old",
          brand: "familymart",
          category: "convenience",
          title: "霜淇淋更舊",
          startDate: "2026-11-26",
          endDate: "2026-12-05",
          isBogo: false,
          imageUrl: "",
        },
        {
          id: "hyper-1",
          brand: "costco",
          category: "hypermarket",
          title: "會員護照中",
          startDate: "2026-11-29",
          endDate: "2026-12-10",
          isBogo: false,
          imageUrl: "https://evil.example/bad.jpg",
        },
        {
          id: "cafe-1",
          brand: "starbucks",
          category: "cafe",
          title: "好友分享日最新",
          startDate: "2026-11-30",
          endDate: "2026-12-02",
          isBogo: false,
          imageUrl: "",
        },
      ],
    };

    const offersSection = await screen.findByRole("region", { name: "今日好康" });
    const flightBoard = screen.getByRole("region", { name: "今日浮動特價機票" });
    const splitCard = screen.getByText("一筆開銷，自動算清");
    expect(
      flightBoard.compareDocumentPosition(offersSection) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      offersSection.compareDocumentPosition(splitCard) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    expect(within(offersSection).getByRole("link", { name: /逛全部好康/ })).toHaveAttribute(
      "href",
      "/offers",
    );

    const tiles = within(offersSection).getAllByRole("button");
    expect(tiles).toHaveLength(3);
    // Ordered newest start first: cafe (11-30) -> hypermarket (11-29) -> convenience (11-28)
    expect(tiles[0]).toHaveTextContent("好友分享日最新");
    expect(tiles[1]).toHaveTextContent("會員護照中");
    expect(tiles[1]?.querySelector("img")).toBeNull();
    expect(tiles[2]).toHaveTextContent("美式買一送一較早");
    expect(within(offersSection).queryByRole("button", { name: /霜淇淋更舊/ })).toBeNull();
    expect(within(offersSection).queryByRole("button", { name: /大薯買一送一/ })).toBeNull();

    // Tap tile -> opens coupon dialog, close -> returns focus
    const firstTile = tiles[0];
    if (firstTile === undefined) throw new Error("Expected Offer sample tile");
    await user.click(firstTile);
    const dialog = await screen.findByRole("dialog", { name: "好友分享日最新" });
    await user.click(within(dialog).getByRole("button", { name: "關閉優惠券" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(firstTile).toHaveFocus();
  });

  it("hides Today's Offers section on /landing when there are no category Offers", async () => {
    renderApp({ path: "/landing" });
    expect(await screen.findByRole("region", { name: "今日浮動特價機票" })).toBeVisible();
    await Promise.resolve();
    expect(screen.queryByRole("region", { name: "今日好康" })).toBeNull();
  });

  it("hides expired Offers on /landing when Taipei midnight passes and dismisses open dialog without reopening on refetch", async () => {
    const user = userEvent.setup();
    vi.setSystemTime(Date.parse("2026-11-30T15:59:55.000Z"));
    const { api } = renderApp({ path: "/landing" });
    api.offers = {
      date: "2026-11-30",
      updatedAt: "2026-11-29T22:00:00.000Z",
      items: [
        {
          id: "ending-1130",
          brand: "7-eleven",
          category: "convenience",
          title: "今日到期優",
          startDate: "2026-11-29",
          endDate: "2026-11-30",
          isBogo: false,
          imageUrl: "",
        },
      ],
    };

    const tile = await screen.findByRole("button", { name: /今日到期優/ });
    await user.click(tile);
    expect(await screen.findByRole("dialog", { name: "今日到期優" })).toBeVisible();
    expect(window.history.state).toMatchObject({ offerDialog: "ending-1130" });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(6_000);
    });
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(screen.queryByRole("region", { name: "今日好康" })).toBeNull();
    });
    // Trigger tile & Today's Offers unmounted together -> falls back to Hero Offers CTA rather than <body>
    expect(screen.getByRole("link", { name: /^逛好康$/ })).toHaveFocus();
    await waitFor(() => {
      expect(
        (window.history.state as { offerDialog?: string } | null)?.offerDialog,
      ).toBeUndefined();
    });

    api.offers = {
      date: "2026-12-01",
      updatedAt: "2026-11-30T22:00:00.000Z",
      items: [
        {
          id: "ending-1130",
          brand: "7-eleven",
          category: "convenience",
          title: "今日到期優",
          startDate: "2026-11-29",
          endDate: "2026-12-05",
          isBogo: false,
          imageUrl: "",
        },
      ],
    };
    act(() => {
      window.dispatchEvent(new Event("focus"));
    });
    expect(await screen.findByRole("button", { name: /今日到期優/ })).toBeVisible();
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
