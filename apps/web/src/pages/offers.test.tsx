import type { OfferItem } from "@split/shared";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeUser } from "../../test/fake-api.js";
import { renderApp } from "../../test/render-app.js";

function offer(id: string, over: Partial<OfferItem> = {}): OfferItem {
  return {
    id,
    brand: "7-eleven",
    category: "convenience",
    title: "好茶不打烊 HAPPY HOURS 指定時間、指定品項買一送一",
    startDate: "2026-11-28",
    endDate: "2026-12-10",
    isBogo: false,
    imageUrl: "https://i0.wp.com/coupondm.com/wp-content/uploads/2026/11/tea.jpg",
    ...over,
  };
}

describe("public offers board (/offers)", () => {
  beforeEach(() => {
    // 2026-11-30 10:00:00 Asia/Taipei
    vi.useFakeTimers({ now: Date.parse("2026-11-30T02:00:00.000Z"), shouldAdvanceTime: true });
  });

  afterEach(() => {
    vi.useRealTimers();
    window.history.replaceState(null, "", "/");
  });
  it("renders signed out with sr-only heading, resized image tiles, Ending Soon / Ends today pills, and update timestamp", async () => {
    const view = renderApp({ path: "/offers" });
    view.api.offers = {
      date: "2026-11-30",
      // 06:00 Taipei on 2026-11-30
      updatedAt: "2026-11-29T22:00:00.000Z",
      items: [
        offer("1", {
          title: "咖啡買一送一超值優惠",
          startDate: "2026-11-30",
          endDate: "2026-12-18",
        }),
        offer("2", {
          title: "霜淇淋買二送一",
          startDate: "2026-11-29",
          endDate: "2026-12-02",
        }),
        offer("3", {
          title: "思樂冰最後一天優惠",
          startDate: "2026-11-25",
          endDate: "2026-11-30",
        }),
      ],
    };

    const heading = await screen.findByRole("heading", { level: 1, name: "好康" });
    expect(heading).toHaveClass("sr-only");
    expect(screen.getByText("更新於 11/30 06:00")).toBeVisible();

    const tiles = screen.getAllByRole("button", { name: /7-ELEVEN/ });
    expect(tiles).toHaveLength(3);
    expect(tiles[0]).toHaveTextContent("7-ELEVEN · 便利商店");
    expect(tiles[0]).toHaveTextContent("咖啡買一送一超值優惠");
    expect(tiles[0]).toHaveTextContent("11/30 – 12/18");

    expect(tiles[1]).toHaveTextContent("快結束 · 12/2");
    expect(tiles[2]).toHaveTextContent("今天結束");

    const img = tiles[0]?.querySelector("img");
    expect(img).not.toBeNull();
    const imgUrl = new URL(img?.getAttribute("src") ?? "");
    expect(imgUrl.origin).toBe("https://i0.wp.com");
    expect(imgUrl.pathname).toBe("/coupondm.com/wp-content/uploads/2026/11/tea.jpg");
    expect(imgUrl.searchParams.get("w")).toBe("440");
    expect(imgUrl.searchParams.get("ssl")).toBe("1");

    // No external links out of 小芽
    for (const tile of tiles) {
      expect(within(tile).queryByRole("link")).toBeNull();
    }
  });

  it("keeps Offer titles in Chinese when switched to English, while localising brand and labels", async () => {
    const user = userEvent.setup();
    const enUser = { ...makeUser("Alex"), language: "en" as const };
    const view = renderApp({ path: "/offers", cookieUser: enUser });
    view.api.offers = {
      date: "2026-11-30",
      updatedAt: "2026-11-29T22:00:00.000Z",
      items: [
        offer("10", {
          title: "大杯美式咖啡第2杯半價",
          startDate: "2026-11-28",
          endDate: "2026-12-01",
        }),
      ],
    };

    const heading = await screen.findByRole("heading", { level: 1, name: "Offers" });
    expect(heading).toBeInTheDocument();
    expect(screen.getByText("Updated 11/30 06:00")).toBeVisible();
    const tile = await screen.findByRole("button", { name: /7-Eleven/ });
    expect(tile).toHaveTextContent("7-Eleven · Convenience");
    expect(tile).toHaveTextContent("大杯美式咖啡第2杯半價");
    expect(tile).toHaveTextContent("Ending soon · 12/1");

    // Both sidebar and bottom navigation show Offers
    const offersLinks = screen.getAllByRole("link", { name: "Offers" });
    expect(offersLinks.length).toBeGreaterThanOrEqual(1);
    const [firstOfferLink] = offersLinks;
    if (firstOfferLink === undefined) throw new Error("Expected Offers nav link");
    await user.click(firstOfferLink);
    expect(view.router.state.location.pathname).toBe("/offers");
  });

  it("redirects signed-out /stats to /offers", async () => {
    const { router } = renderApp({ path: "/stats" });
    expect(await screen.findByRole("heading", { level: 1, name: "好康" })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/offers");
  });

  it("opens an Offer as a modal coupon dialog with larger image, closes via button/Esc/back gesture, and returns focus", async () => {
    const user = userEvent.setup();
    const view = renderApp({ path: "/offers" });
    view.api.offers = {
      date: "2026-11-30",
      updatedAt: "2026-11-29T22:00:00.000Z",
      items: [
        offer("1", {
          title: "大杯拿鐵買一送一",
          startDate: "2026-11-28",
          endDate: "2026-12-02",
        }),
        offer("2", {
          title: "沒有圖片的優惠",
          imageUrl: "",
        }),
      ],
    };

    const tile = await screen.findByRole("button", { name: /大杯拿鐵買一送一/ });
    await user.click(tile);

    const dialog = await screen.findByRole("dialog", { name: "大杯拿鐵買一送一" });
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(dialog).toHaveClass("motion-reduce:animate-none", "offer-dialog-static");
    expect(screen.getByTestId("offer-dialog-scrim")).toHaveClass("offer-dialog-static");
    expect(within(dialog).getByText("7-ELEVEN · 便利商店")).toBeVisible();
    expect(within(dialog).getByText("快結束 · 12/2")).toBeVisible();
    expect(within(dialog).queryByRole("link")).toBeNull();

    const dialogBody = within(dialog).getByTestId("offer-dialog-body");
    expect(dialogBody).toHaveClass(
      "overflow-y-auto",
      "min-h-0",
      "flex-1",
      "focus-visible:outline-2",
      "focus-visible:outline-offset-2",
      "focus-visible:outline-fl-green",
    );
    expect(dialogBody).toHaveAttribute("tabindex", "0");
    expect(dialogBody).toHaveAttribute("aria-label", "大杯拿鐵買一送一");

    // Keyboard: Close starts focused, Tab reaches the scrollable body, next Tab wraps back inside dialog
    const closeBtn = within(dialog).getByRole("button", { name: "關閉優惠券" });
    expect(closeBtn).toHaveFocus();
    await user.tab();
    expect(dialogBody).toHaveFocus();
    await user.tab();
    expect(closeBtn).toHaveFocus();
    const dialogImg = dialog.querySelector("img");
    expect(dialogImg).not.toBeNull();
    expect(dialogImg?.parentElement).toHaveClass("shrink-0", "w-full");
    expect(dialogImg).toHaveClass("w-full", "h-auto");
    expect(dialogImg).not.toHaveClass("max-h-[64dvh]");
    const dialogImgUrl = new URL(dialogImg?.getAttribute("src") ?? "");
    expect(dialogImgUrl.origin).toBe("https://i0.wp.com");
    expect(dialogImgUrl.pathname).toBe("/coupondm.com/wp-content/uploads/2026/11/tea.jpg");
    expect(Number(dialogImgUrl.searchParams.get("w"))).toBeGreaterThan(440);
    expect(dialogImgUrl.searchParams.get("w")).toBe("900");

    // Close via close button -> returns focus to tile
    await user.click(within(dialog).getByRole("button", { name: "關閉優惠券" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(tile).toHaveFocus();

    // Open again and close via Esc -> returns focus
    await user.click(tile);
    expect(await screen.findByRole("dialog", { name: "大杯拿鐵買一送一" })).toBeVisible();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(tile).toHaveFocus();

    // Open again and close via scrim click -> returns focus
    await user.click(tile);
    expect(await screen.findByRole("dialog", { name: "大杯拿鐵買一送一" })).toBeVisible();
    await user.click(screen.getByTestId("offer-dialog-scrim"));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(tile).toHaveFocus();

    // Missing image falls back to brand chip in both tile and dialog
    const noImgTile = screen.getByRole("button", { name: /沒有圖片的優惠/ });
    expect(noImgTile.querySelector("img")).toBeNull();
    expect(noImgTile.querySelector('[data-brand-chip="7-eleven"]')).not.toBeNull();
    await user.click(noImgTile);
    const noImgDialog = await screen.findByRole("dialog", { name: "沒有圖片的優惠" });
    expect(noImgDialog.querySelector("img")).toBeNull();
    expect(noImgDialog.querySelector('[data-brand-chip="7-eleven"]')).not.toBeNull();

    // Broken image falls back to brand chip
    const firstTileImg = tile.querySelector("img");
    if (firstTileImg !== null) fireEvent.error(firstTileImg);
    expect(tile.querySelector("img")).toBeNull();
  });

  it("filters by Offer Category with pressed state, counts, live announcement, and empty state", async () => {
    const user = userEvent.setup();
    const view = renderApp({ path: "/offers" });
    view.api.offers = {
      date: "2026-11-30",
      updatedAt: "2026-11-29T22:00:00.000Z",
      items: [
        offer("1", { brand: "7-eleven", category: "convenience", title: "超商咖啡優惠" }),
        offer("2", { brand: "costco", category: "hypermarket", title: "會員護照" }),
        offer("3", { brand: "starbucks", category: "cafe", title: "好友分享日" }),
      ],
    };

    const filterGroup = await screen.findByRole("group", { name: "篩選好康類別" });
    const buttons = within(filterGroup).getAllByRole("button");
    expect(buttons[0]).toHaveTextContent("今天買一送一");
    const bogoBtn = within(filterGroup).getByRole("button", { name: /今天買一送一/ });
    const allBtn = within(filterGroup).getByRole("button", { name: /全部/ });
    const convBtn = within(filterGroup).getByRole("button", { name: /便利商店/ });
    const hyperBtn = within(filterGroup).getByRole("button", { name: /量販店/ });
    const superBtn = within(filterGroup).getByRole("button", { name: /超市/ });
    const cafeBtn = within(filterGroup).getByRole("button", { name: /咖啡廳/ });

    expect(bogoBtn).toHaveAttribute("aria-pressed", "false");
    expect(bogoBtn).toHaveTextContent("0");
    expect(bogoBtn).toHaveClass("bg-[#C8312B]");
    expect(allBtn).toHaveAttribute("aria-pressed", "true");
    expect(allBtn).toHaveTextContent("3");
    expect(convBtn).toHaveAttribute("aria-pressed", "false");
    expect(convBtn).toHaveTextContent("1");
    expect(hyperBtn).toHaveTextContent("1");
    expect(superBtn).toHaveTextContent("0");
    expect(cafeBtn).toHaveTextContent("1");

    // Filter to hypermarket
    await user.click(hyperBtn);
    expect(hyperBtn).toHaveAttribute("aria-pressed", "true");
    expect(allBtn).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("button", { name: /會員護照/ })).toBeVisible();
    expect(screen.queryByRole("button", { name: /超商咖啡優惠/ })).toBeNull();
    expect(screen.getByText("已切換至「量販店」，共 1 筆好康")).toBeInTheDocument();

    // Filter to empty supermarket category -> empty state
    await user.click(superBtn);
    expect(superBtn).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("今天還沒有這類好康，明天早上 06:00 再來看看！")).toBeVisible();

    // Clicking active filter again resets to All
    await user.click(superBtn);
    expect(allBtn).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: /好友分享日/ })).toBeVisible();
  });

  it("shows Today's BOGO with tracked + outside brands, renders outside brand neutrally in English, and excludes outside brands from All", async () => {
    const user = userEvent.setup();
    const enUser = { ...makeUser("Alex"), language: "en" as const };
    renderApp({ path: "/offers", cookieUser: enUser }).api.offers = {
      date: "2026-11-30",
      updatedAt: "2026-11-29T22:00:00.000Z",
      items: [
        offer("1", {
          brand: "7-eleven",
          category: "convenience",
          title: "大杯美式買一送一",
          isBogo: true,
        }),
        offer("2", {
          brand: "麥當勞",
          category: "",
          title: "大薯買一送一",
          isBogo: true,
          imageUrl: "",
        }),
        offer("3", {
          brand: "costco",
          category: "hypermarket",
          title: "會員護照特價",
          isBogo: false,
        }),
      ],
    };

    const filterGroup = await screen.findByRole("group", { name: "Filter offers by category" });
    const buttons = within(filterGroup).getAllByRole("button");
    expect(buttons.map((b) => b.textContent)).toEqual([
      "BOGO2",
      "All2",
      "Convenience1",
      "Hypermarket1",
      "Supermarket0",
      "Café0",
    ]);
    for (const btn of buttons) {
      expect(btn.querySelector(".truncate")).toBeNull();
    }
    const bogoBtn = within(filterGroup).getByRole("button", { name: /BOGO/ });
    const allBtn = within(filterGroup).getByRole("button", { name: /All/ });

    // 3 columns even at 320px without truncate clipping
    expect(filterGroup).toHaveClass("grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)_minmax(0,1fr)]");
    // Opaque white count text on #24845E and #C8312B for WCAG AA contrast
    expect(allBtn.querySelector(":scope > span:last-child")).toHaveClass("text-white");
    expect(allBtn.querySelector(":scope > span:last-child")).not.toHaveClass("text-white/90");
    expect(bogoBtn.querySelector(":scope > span:last-child")).toHaveClass("text-white");

    // All excludes outside BOGO-only brands
    expect(allBtn).toHaveTextContent("2");
    expect(bogoBtn).toHaveTextContent("2");
    expect(screen.queryByRole("button", { name: /大薯買一送一/ })).toBeNull();

    const elevenTile = screen.getByRole("button", { name: /大杯美式買一送一/ });
    expect(within(elevenTile).getByText("BOGO")).toBeVisible();
    // Image area does not wrap the BOGO badge
    const imageWrapper = elevenTile.querySelector("img")?.parentElement;
    expect(imageWrapper).not.toBeNull();
    if (imageWrapper != null) {
      expect(within(imageWrapper).queryByText("BOGO")).toBeNull();
    }

    // Switch to BOGO -> red pressed ring, shows both tracked + outside BOGO
    await user.click(bogoBtn);
    expect(bogoBtn).toHaveAttribute("aria-pressed", "true");
    expect(bogoBtn).toHaveClass("bg-[#9B1C1C]");

    const outsideTile = screen.getByRole("button", { name: /大薯買一送一/ });
    expect(outsideTile).toBeVisible();
    // Outside brand keeps its Chinese source brand name even in English and has neutral chip
    expect(outsideTile).toHaveTextContent("麥當勞");
    expect(outsideTile.querySelector('[data-brand-chip="麥當勞"]')).not.toBeNull();
    expect(within(outsideTile).getByText("BOGO")).toBeVisible();
    expect(screen.queryByRole("button", { name: /會員護照特價/ })).toBeNull();
  });

  it("sanitizes untrusted imageUrls across schemes, hosts, paths, userinfo, and ports while keeping allowed coupondm uploads", async () => {
    const user = userEvent.setup();
    renderApp({ path: "/offers" }).api.offers = {
      date: "2026-11-30",
      updatedAt: "2026-11-29T22:00:00.000Z",
      items: [
        offer("evil-host", {
          title: "惡意網域測試",
          imageUrl: "https://evil.example/coupondm.com/wp-content/uploads/a.jpg",
        }),
        offer("evil-cdn", {
          title: "未信任圖床節點",
          imageUrl: "https://i4.wp.com/coupondm.com/wp-content/uploads/a.jpg",
        }),
        offer("evil-scheme", {
          title: "非加密協定",
          imageUrl: "http://coupondm.com/wp-content/uploads/a.jpg",
        }),
        offer("evil-auth", {
          title: "含帳密圖床",
          imageUrl: "https://user:pass@coupondm.com/wp-content/uploads/a.jpg",
        }),
        offer("evil-port", {
          title: "非標準埠",
          imageUrl: "https://coupondm.com:8443/wp-content/uploads/a.jpg",
        }),
        offer("evil-js", {
          title: "偽協定測試",
          imageUrl: "javascript:alert(1)",
        }),
        offer("valid-direct", {
          title: "官方正圖床",
          imageUrl: "https://coupondm.com/wp-content/uploads/2026/11/ok.jpg",
        }),
      ],
    };

    const rejectedTitles = [
      "惡意網域測試",
      "未信任圖床節點",
      "非加密協定",
      "含帳密圖床",
      "非標準埠",
      "偽協定測試",
    ];
    for (const title of rejectedTitles) {
      const badTile = await screen.findByRole("button", { name: new RegExp(title) });
      expect(badTile.querySelector("img")).toBeNull();
      expect(badTile.querySelector('[data-brand-chip="7-eleven"]')).not.toBeNull();
    }

    const goodTile = screen.getByRole("button", { name: /官方正圖床/ });
    const goodImg = goodTile.querySelector("img");
    expect(goodImg).not.toBeNull();
    const goodUrl = new URL(goodImg?.getAttribute("src") ?? "");
    expect(goodUrl.origin).toBe("https://coupondm.com");
    expect(goodUrl.pathname).toBe("/wp-content/uploads/2026/11/ok.jpg");
    expect(goodUrl.searchParams.get("w")).toBe("440");

    const evilTile = screen.getByRole("button", { name: /惡意網域測試/ });
    await user.click(evilTile);
    const dialog = await screen.findByRole("dialog", { name: "惡意網域測試" });
    expect(dialog.querySelector("img")).toBeNull();
  });

  it("closes coupon on first browser Back without leaving /offers, then navigates to previous route on second Back", async () => {
    const user = userEvent.setup();
    window.history.replaceState(null, "", "/landing");
    window.history.pushState(null, "", "/offers");
    const view = renderApp({ history: "browser" });
    view.api.offers = {
      date: "2026-11-30",
      updatedAt: "2026-11-29T22:00:00.000Z",
      items: [offer("1", { title: "瀏覽器返回優惠測試" })],
    };

    const tile = await screen.findByRole("button", { name: /瀏覽器返回優惠測試/ });
    await user.click(tile);
    expect(await screen.findByRole("dialog", { name: "瀏覽器返回優惠測試" })).toBeVisible();
    expect(window.history.state).toMatchObject({ offerDialog: "1" });

    // First Back: closes coupon dialog, stays on /offers, returns focus
    act(() => {
      window.history.back();
    });
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(view.router.state.location.pathname).toBe("/offers");
    expect(window.location.pathname).toBe("/offers");
    expect(tile).toHaveFocus();

    // Second Back: reaches /landing
    act(() => {
      window.history.back();
    });
    await waitFor(() => {
      expect(view.router.state.location.pathname).toBe("/landing");
    });
    expect(window.location.pathname).toBe("/landing");
  });

  it("hides expired Offers at Taipei midnight rollover even on cached data and revalidates on focus/visibility", async () => {
    // 2026-11-30 23:59:55 Asia/Taipei (= 15:59:55Z)
    vi.setSystemTime(Date.parse("2026-11-30T15:59:55.000Z"));
    const view = renderApp({ path: "/offers" });
    view.api.offers = {
      date: "2026-11-30",
      updatedAt: "2026-11-29T22:00:00.000Z",
      items: [
        offer("today-only", {
          title: "今日最後一天咖啡",
          startDate: "2026-11-29",
          endDate: "2026-11-30",
        }),
        offer("still-valid", {
          title: "十二月繼續特價",
          startDate: "2026-11-29",
          endDate: "2026-12-03",
        }),
      ],
    };

    expect(await screen.findByRole("button", { name: /今日最後一天咖啡/ })).toHaveTextContent(
      "今天結束",
    );
    const callsAfterMount = view.api.calls.filter((c) => c === "GET /api/v1/offers").length;

    // Roll past Taipei midnight -> stale API payload is immediately filtered out and revalidation fires
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6_000);
    });
    await waitFor(() => {
      expect(screen.queryByRole("button", { name: /今日最後一天咖啡/ })).toBeNull();
    });
    expect(screen.getByRole("button", { name: /十二月繼續特價/ })).toBeVisible();
    const callsAfterMidnight = view.api.calls.filter((c) => c === "GET /api/v1/offers").length;
    expect(callsAfterMidnight).toBeGreaterThan(callsAfterMount);

    // Focus / visibility resume also revalidates
    act(() => {
      window.dispatchEvent(new Event("focus"));
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await waitFor(() => {
      expect(view.api.calls.filter((c) => c === "GET /api/v1/offers").length).toBeGreaterThan(
        callsAfterMidnight,
      );
    });
  });

  it("cleans up history entry and clears selected Offer when open coupon expires, so first Back leaves /offers and refetch never reopens it", async () => {
    const user = userEvent.setup();
    vi.setSystemTime(Date.parse("2026-11-30T15:59:55.000Z"));
    window.history.replaceState(null, "", "/landing");
    window.history.pushState(null, "", "/offers");
    const view = renderApp({ history: "browser" });
    view.api.offers = {
      date: "2026-11-30",
      updatedAt: "2026-11-29T22:00:00.000Z",
      items: [
        offer("today-only", {
          title: "即將過期優惠券",
          startDate: "2026-11-29",
          endDate: "2026-11-30",
        }),
      ],
    };

    const tile = await screen.findByRole("button", { name: /即將過期優惠券/ });
    await user.click(tile);
    expect(await screen.findByRole("dialog", { name: "即將過期優惠券" })).toBeVisible();
    expect(window.history.state).toMatchObject({ offerDialog: "today-only" });

    // Roll past Taipei midnight while coupon dialog is open
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6_000);
    });
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    // Trigger tile was removed, so focus falls back to the active filter button rather than <body>
    const activeAllFilter = within(screen.getByRole("group", { name: "篩選好康類別" })).getByRole(
      "button",
      { name: /全部/ },
    );
    expect(activeAllFilter).toHaveFocus();
    await waitFor(() => {
      expect(
        (window.history.state as { offerDialog?: string } | null)?.offerDialog,
      ).toBeUndefined();
    });
    expect(view.router.state.location.pathname).toBe("/offers");

    // Later refetch returning the same Offer id must NOT reopen the dismissed dialog
    view.api.offers = {
      date: "2026-12-01",
      updatedAt: "2026-11-30T22:00:00.000Z",
      items: [
        offer("today-only", {
          title: "即將過期優惠券",
          startDate: "2026-11-29",
          endDate: "2026-12-05",
        }),
      ],
    };
    act(() => {
      window.dispatchEvent(new Event("focus"));
    });
    expect(await screen.findByRole("button", { name: /即將過期優惠券/ })).toBeVisible();
    expect(screen.queryByRole("dialog")).toBeNull();

    // First Back after automatic dismissal immediately leaves /offers for /landing
    act(() => {
      window.history.back();
    });
    await waitFor(() => {
      expect(view.router.state.location.pathname).toBe("/landing");
    });
    expect(window.location.pathname).toBe("/landing");
  });
});
