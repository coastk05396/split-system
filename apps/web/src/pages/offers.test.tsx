import type { OfferItem } from "@split/shared";
import { act, fireEvent, screen, within } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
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
    const tile = screen.getByRole("button", { name: /7-Eleven/ });
    expect(tile).toHaveTextContent("7-Eleven · Convenience stores");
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
    expect(dialog).toHaveClass("motion-reduce:animate-none");
    expect(within(dialog).getByText("7-ELEVEN · 便利商店")).toBeVisible();
    expect(within(dialog).getByText("快結束 · 12/2")).toBeVisible();
    expect(within(dialog).queryByRole("link")).toBeNull();

    const dialogImg = dialog.querySelector("img");
    expect(dialogImg).not.toBeNull();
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

    // Open again and close via phone back gesture (popstate) -> stays on /offers and returns focus
    await user.click(tile);
    expect(await screen.findByRole("dialog", { name: "大杯拿鐵買一送一" })).toBeVisible();
    act(() => {
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(view.router.state.location.pathname).toBe("/offers");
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
});
