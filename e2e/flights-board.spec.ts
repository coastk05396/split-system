import { expect, type Page, test } from "@playwright/test";

// Layout a jsdom test cannot see: the board's desktop grid and the Nonstop Fare line, on a fixed board.
const fare = (
  id: string,
  dest: string,
  priceTwd: number,
  transfers: number,
  outDate: string,
  inDate: string,
) => ({
  id,
  origin: "TPE",
  dest,
  region: "longhaul",
  outDate,
  inDate,
  priceTwd,
  discountPct: 20,
  tag: "below_market",
  airlines: ["UA"],
  transfers,
});

const BOARD = {
  date: "2026-11-26",
  updatedAt: "2026-11-26T00:00:00Z",
  items: [
    fare("spn", "SPN", 17836, 1, "2026-12-05", "2026-12-12"),
    fare("sea", "SEA", 21924, 1, "2026-12-10", "2026-12-17"),
    fare("sea-nonstop", "SEA", 22654, 0, "2027-02-18", "2027-02-24"),
  ],
};

const cardBox = async (page: Page, city: string) => {
  const box = await page.locator(".flight-card").filter({ hasText: city }).boundingBox();
  if (box === null) throw new Error(`No City Card for ${city}`);
  return { top: Math.round(box.y), bottom: Math.round(box.y + box.height) };
};

test.describe("Daily Flights board (desktop)", () => {
  test.use({ viewport: { width: 1280, height: 900 } });

  test.beforeEach(async ({ page }) => {
    await page.route("**/api/v1/flights/daily", (route) => route.fulfill({ json: BOARD }));
    await page.goto("/flights");
    await expect(page.getByRole("heading", { name: /西雅圖/ })).toBeVisible();
  });

  test("collapsed cards in a row share a height; an open card's neighbour keeps its own", async ({
    page,
  }) => {
    // Seattle's Nonstop Fare line makes it the taller card; Saipan beside it stretches to match.
    let seattle = await cardBox(page, "西雅圖");
    await expect(async () => {
      seattle = await cardBox(page, "西雅圖");
      expect(await cardBox(page, "塞班")).toEqual(seattle);
    }).toPass();

    await page.getByRole("button", { name: /塞班/ }).click();
    await expect(async () => {
      const saipanOpen = await cardBox(page, "塞班");
      expect(saipanOpen.bottom).toBeGreaterThan(seattle.bottom);
      expect(await cardBox(page, "西雅圖")).toEqual(seattle);
    }).toPass();
  });

  test("the Nonstop Fare line opens Trip.com filtered to nonstop flights on its own dates", async ({
    page,
  }) => {
    const href = await page.getByRole("link", { name: /^直飛 NT\$22,654/ }).getAttribute("href");
    const url = new URL(href ?? "", page.url());
    expect(url.origin).toBe(new URL(page.url()).origin);
    expect(url.pathname).toBe("/api/v1/flights/go");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      origin: "TPE",
      dest: "SEA",
      outDate: "2027-02-18",
      inDate: "2027-02-24",
      lang: "zh-TW",
      nonstopOnly: "1",
    });
  });
});

test.describe("Daily Flights board (phone 390px)", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("keeps each expanded fare to two lines in Chinese and English", async ({ page }) => {
    const phoneBoard = {
      date: "2026-11-26",
      updatedAt: "2026-11-26T00:00:00Z",
      items: [
        {
          id: "khh-cju",
          origin: "KHH",
          dest: "CJU",
          region: "kr",
          outDate: "2026-12-05",
          inDate: "2026-12-12",
          priceTwd: 4308,
          discountPct: 31,
          tag: "steal",
          airlines: ["IT", "SQ"],
          transfers: 0,
        },
        {
          id: "tpe-cju",
          origin: "TPE",
          dest: "CJU",
          region: "kr",
          outDate: "2027-01-07",
          inDate: "2027-01-13",
          priceTwd: 5100,
          discountPct: 18,
          tag: "below_market",
          airlines: ["TW"],
          transfers: 1,
        },
      ],
    };
    await page.route("**/api/v1/flights/daily", (route) => route.fulfill({ json: phoneBoard }));
    await page.goto("/flights");
    await expect(page.getByRole("heading", { name: /濟州島/ })).toBeVisible();

    const assertTwoLineFares = async () => {
      const card = page.locator(".flight-card").first();
      await card.getByRole("button").click();
      const rows = card.locator(".fare-row-date");
      await expect(rows).toHaveCount(2);
      for (const selector of [".fare-row-date", ".fare-row-detail"]) {
        const els = card.locator(selector);
        const count = await els.count();
        for (let i = 0; i < count; i++) {
          const metrics = await els.nth(i).evaluate((el) => {
            const style = getComputedStyle(el);
            const lh = Number.parseFloat(style.lineHeight);
            const h = el.getBoundingClientRect().height;
            return { h, lh };
          });
          expect(metrics.h).toBeLessThanOrEqual(metrics.lh + 2);
        }
      }
    };

    await assertTwoLineFares();
    await page.getByRole("button", { name: "切換為英文" }).click();
    await expect(page.getByRole("heading", { name: /Jeju/ })).toBeVisible();
    await assertTwoLineFares();
  });
});
