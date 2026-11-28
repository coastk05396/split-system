import { expect, type Page, test } from "@playwright/test";

// Layout a jsdom test cannot see: the board's desktop grid and the Nonstop Fare line, on a fixed board.
const fare = (
  id: string,
  dest: string,
  priceTwd: number,
  transfers: number,
  outDate: string,
  inDate: string,
  discountPct = 20,
) => ({
  id,
  origin: "TPE",
  dest,
  region: "longhaul",
  outDate,
  inDate,
  priceTwd,
  discountPct,
  tag: discountPct >= 30 ? "steal" : discountPct >= 15 ? "below_market" : "normal",
  airlines: ["UA"],
  transfers,
});

const BOARD = {
  date: "2026-11-26",
  updatedAt: "2026-11-26T00:00:00Z",
  items: [
    fare("spn", "SPN", 17836, 1, "2026-12-05", "2026-12-12", 30),
    fare("sea", "SEA", 21924, 1, "2026-12-10", "2026-12-17", 29),
    fare("sea-nonstop", "SEA", 22654, 0, "2027-02-18", "2027-02-24", 20),
    fare("cdg", "CDG", 142800, 1, "2027-03-01", "2027-03-10", 99),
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

  test("the stub deal badge aligns on the chevron line, distinguishes 29% vs 30% styles, and card entrance plays per visit only", async ({
    page,
  }) => {
    const cardRiseAnimations = () =>
      page
        .locator(".flight-card")
        .first()
        .evaluate((el) =>
          el
            .getAnimations()
            .filter(
              (a): a is CSSAnimation =>
                a instanceof CSSAnimation && a.animationName === "flight-card-rise",
            )
            .map((a) => {
              const timing = a.effect?.getComputedTiming();
              const frames = a.effect instanceof KeyframeEffect ? a.effect.getKeyframes() : [];
              const firstTransform = frames[0]?.transform;
              const lastTransform = frames[frames.length - 1]?.transform;
              return {
                playState: a.playState,
                duration: typeof timing?.duration === "number" ? timing.duration : 0,
                firstTransform: typeof firstTransform === "string" ? firstTransform : "",
                lastTransform: typeof lastTransform === "string" ? lastTransform : "",
              };
            }),
        );

    const expectPlayingCardRise = async () => {
      const anims = await cardRiseAnimations();
      expect(anims).toHaveLength(1);
      const rise = anims[0];
      if (!rise) throw new Error("Missing flight-card-rise animation");
      expect(rise.playState).toBe("running");
      expect(rise.duration).toBeGreaterThan(0);
      expect(rise.firstTransform).not.toBe("");
      expect(rise.lastTransform).not.toBe("");
      expect(rise.firstTransform).not.toBe(rise.lastTransform);
    };

    const inspectStubBadge = (city: string, badgeText: string) =>
      page
        .locator(".flight-card")
        .filter({ hasText: city })
        .evaluate((card, expectedText) => {
          const stub = card.querySelector(".flight-stub");
          const badge = Array.from(stub?.querySelectorAll("span") ?? []).find(
            (s) =>
              s.querySelector(".flight-chev") === null && s.textContent.trim() === expectedText,
          );
          const chev = stub?.querySelector(".flight-chev");
          if (
            !(stub instanceof HTMLElement) ||
            !(badge instanceof HTMLElement) ||
            !(chev instanceof SVGElement)
          ) {
            throw new Error(`Missing stub, deal badge (${expectedText}), or chevron`);
          }
          const stubRect = stub.getBoundingClientRect();
          const badgeRect = badge.getBoundingClientRect();
          const chevRect = chev.getBoundingClientRect();
          const style = getComputedStyle(badge);
          return {
            backgroundColor: style.backgroundColor,
            color: style.color,
            badgeInsideStub:
              badgeRect.left >= stubRect.left - 1 &&
              badgeRect.right <= stubRect.right + 1 &&
              badgeRect.top >= stubRect.top - 1 &&
              badgeRect.bottom <= stubRect.bottom + 1,
            chevInsideStub:
              chevRect.left >= stubRect.left - 1 &&
              chevRect.right <= stubRect.right + 1 &&
              chevRect.top >= stubRect.top - 1 &&
              chevRect.bottom <= stubRect.bottom + 1,
            verticalOverlap: badgeRect.top < chevRect.bottom && chevRect.top < badgeRect.bottom,
            badgeLeftOfChev: badgeRect.right <= chevRect.left + 1,
          };
        }, badgeText);

    // First load plays a real card-rise entrance animation
    await expectPlayingCardRise();

    // 30% and 99% render filled green stamp with white text; 29% renders plain green text with transparent bg (zh).
    // Wait for the stamp's landing scale animation to settle without a fixed sleep.
    await expect(async () => {
      expect(await inspectStubBadge("塞班", "省 30%")).toEqual({
        backgroundColor: "rgb(4, 120, 87)",
        color: "rgb(255, 255, 255)",
        badgeInsideStub: true,
        chevInsideStub: true,
        verticalOverlap: true,
        badgeLeftOfChev: true,
      });
      expect(await inspectStubBadge("巴黎", "省 99%")).toEqual({
        backgroundColor: "rgb(4, 120, 87)",
        color: "rgb(255, 255, 255)",
        badgeInsideStub: true,
        chevInsideStub: true,
        verticalOverlap: true,
        badgeLeftOfChev: true,
      });
    }).toPass({ timeout: 5_000 });
    expect(await inspectStubBadge("西雅圖", "省 29%")).toEqual({
      backgroundColor: "rgba(0, 0, 0, 0)",
      color: "rgb(4, 120, 87)",
      badgeInsideStub: true,
      chevInsideStub: true,
      verticalOverlap: true,
      badgeLeftOfChev: true,
    });

    // Switching locale keeps entrance suppressed within the same /flights visit, and 29%/30%/99% styling & stub fit hold in en
    await page.getByRole("button", { name: "切換為英文" }).click();
    await expect(page.getByRole("heading", { name: /Seattle/ })).toBeVisible();
    expect(await cardRiseAnimations()).toEqual([]);

    expect(await inspectStubBadge("Saipan", "Save 30%")).toEqual({
      backgroundColor: "rgb(4, 120, 87)",
      color: "rgb(255, 255, 255)",
      badgeInsideStub: true,
      chevInsideStub: true,
      verticalOverlap: true,
      badgeLeftOfChev: true,
    });
    expect(await inspectStubBadge("Paris", "Save 99%")).toEqual({
      backgroundColor: "rgb(4, 120, 87)",
      color: "rgb(255, 255, 255)",
      badgeInsideStub: true,
      chevInsideStub: true,
      verticalOverlap: true,
      badgeLeftOfChev: true,
    });
    expect(await inspectStubBadge("Seattle", "Save 29%")).toEqual({
      backgroundColor: "rgba(0, 0, 0, 0)",
      color: "rgb(4, 120, 87)",
      badgeInsideStub: true,
      chevInsideStub: true,
      verticalOverlap: true,
      badgeLeftOfChev: true,
    });

    // Navigating away to / and returning to /flights replays the entrance
    await page.getByRole("link", { name: "Sprout" }).click();
    await expect(page.getByRole("link", { name: "See all deals" })).toBeVisible();
    await page.getByRole("link", { name: "See all deals" }).click();
    await expect(page.getByRole("heading", { name: /Seattle/ })).toBeVisible();
    await expectPlayingCardRise();

    // Changing a filter inside the visit stops the entrance from replaying
    await page.getByRole("button", { name: /Filters/ }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: /Direct only/ }).click();
    await dialog.getByRole("button", { name: /Show \d+ deals?/ }).click();
    await expect(page.getByRole("heading", { name: /Seattle/ })).toBeVisible();
    expect(await cardRiseAnimations()).toEqual([]);
  });
});

test.describe("Daily Flights board (phone geometry)", () => {
  const PHONE_BOARD = {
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
      {
        id: "tpe-cju-plain",
        origin: "TPE",
        dest: "CJU",
        region: "kr",
        outDate: "2027-02-01",
        inDate: "2027-02-07",
        priceTwd: 16400,
        discountPct: 0,
        tag: "normal",
        airlines: ["CI"],
        transfers: 0,
      },
    ],
  };

  async function measureExpandedFareLinks(page: Page, expectedCount: number) {
    const card = page.locator(".flight-card").first();
    await card.getByRole("button").click();
    const links = card.locator("ul a[href]");
    await expect(links).toHaveCount(expectedCount);

    const results: Array<{
      lineCount: number;
      dateIntersectsPill: boolean;
      dateIntersectsPrice: boolean;
      pillIntersectsPrice: boolean;
      detailIntersectsPrice: boolean;
      priceIntersectsArrow: boolean;
      detailBelowDate: boolean;
      overflowX: number;
    }> = [];

    for (let i = 0; i < expectedCount; i++) {
      const m = await links.nth(i).evaluate((anchor) => {
        const lineCenters: number[] = [];
        const walker = document.createTreeWalker(anchor, NodeFilter.SHOW_TEXT);
        let node = walker.nextNode();
        while (node !== null) {
          if (node.textContent && node.textContent.trim().length > 0) {
            const range = document.createRange();
            range.selectNodeContents(node);
            for (const rect of Array.from(range.getClientRects())) {
              if (rect.width === 0 || rect.height === 0) continue;
              const cy = (rect.top + rect.bottom) / 2;
              if (!lineCenters.some((c) => Math.abs(c - cy) <= 6)) {
                lineCenters.push(cy);
              }
            }
          }
          node = walker.nextNode();
        }

        const intersects = (a: DOMRect, b: DOMRect) =>
          !(
            a.right <= b.left + 0.5 ||
            b.right <= a.left + 0.5 ||
            a.bottom <= b.top + 0.5 ||
            b.bottom <= a.top + 0.5
          );

        const dateLine = anchor.querySelector(".fare-row-date");
        const detailLine = anchor.querySelector(".fare-row-detail");
        const arrowEl = anchor.querySelector(".flight-go");
        const priceBlock = anchor.children.item(1);
        const dateTextSpan = dateLine?.children.item(0);
        const stopPillSpan = dateLine?.children.item(1);
        if (
          !(dateLine instanceof HTMLElement) ||
          !(detailLine instanceof HTMLElement) ||
          !(arrowEl instanceof HTMLElement) ||
          !(priceBlock instanceof HTMLElement) ||
          !(dateTextSpan instanceof HTMLElement) ||
          !(stopPillSpan instanceof HTMLElement)
        ) {
          throw new Error("Unexpected expanded fare link structure");
        }

        const dateRect = dateTextSpan.getBoundingClientRect();
        const pillRect = stopPillSpan.getBoundingClientRect();
        const detailRect = detailLine.getBoundingClientRect();
        const priceRect = priceBlock.getBoundingClientRect();
        const arrowRect = arrowEl.getBoundingClientRect();
        const dateGroupBottom = Math.max(dateRect.bottom, pillRect.bottom);

        return {
          lineCount: lineCenters.length,
          dateIntersectsPill: intersects(dateRect, pillRect),
          dateIntersectsPrice: intersects(dateRect, priceRect),
          pillIntersectsPrice: intersects(pillRect, priceRect),
          detailIntersectsPrice: intersects(detailRect, priceRect),
          priceIntersectsArrow: intersects(priceRect, arrowRect),
          detailBelowDate: detailRect.top >= dateGroupBottom - 1,
          overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        };
      });
      results.push(m);
    }
    return results;
  }

  test("at 390px, all text in every expanded fare link forms 2 lines with no overlaps in Chinese and English", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.route("**/api/v1/flights/daily", (route) => route.fulfill({ json: PHONE_BOARD }));
    await page.goto("/flights");
    await expect(page.getByRole("heading", { name: /濟州島/ })).toBeVisible();

    for (const m of await measureExpandedFareLinks(page, 3)) {
      expect(m.lineCount).toBe(2);
      expect(m.dateIntersectsPill).toBe(false);
      expect(m.dateIntersectsPrice).toBe(false);
      expect(m.pillIntersectsPrice).toBe(false);
      expect(m.detailIntersectsPrice).toBe(false);
      expect(m.priceIntersectsArrow).toBe(false);
      expect(m.detailBelowDate).toBe(true);
      expect(m.overflowX).toBeLessThanOrEqual(0);
    }

    await page.getByRole("button", { name: "切換為英文" }).click();
    await expect(page.getByRole("heading", { name: /Jeju/ })).toBeVisible();

    for (const m of await measureExpandedFareLinks(page, 3)) {
      expect(m.lineCount).toBe(2);
      expect(m.dateIntersectsPill).toBe(false);
      expect(m.dateIntersectsPrice).toBe(false);
      expect(m.pillIntersectsPrice).toBe(false);
      expect(m.detailIntersectsPrice).toBe(false);
      expect(m.priceIntersectsArrow).toBe(false);
      expect(m.detailBelowDate).toBe(true);
      expect(m.overflowX).toBeLessThanOrEqual(0);
    }
  });

  test("at 320px signed in, date and stop pill never intersect the price block", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 844 });
    await page.goto("/sign-in");
    const testForm = page.locator('form[aria-label="測試登入（僅限本機）"]');
    await testForm.getByLabel("顯示名稱").fill("小宇");
    await testForm.getByRole("button", { name: "測試登入" }).click();
    await expect(page.getByRole("heading", { name: /小宇/ })).toBeVisible();

    await page.route("**/api/v1/flights/daily", (route) => route.fulfill({ json: PHONE_BOARD }));
    await page.goto("/flights");
    await expect(page.getByRole("navigation", { name: "底部導覽" })).toBeVisible();
    await expect(page.getByRole("heading", { name: /濟州島/ })).toBeVisible();

    for (const m of await measureExpandedFareLinks(page, 3)) {
      expect(m.dateIntersectsPill).toBe(false);
      expect(m.dateIntersectsPrice).toBe(false);
      expect(m.pillIntersectsPrice).toBe(false);
      expect(m.detailIntersectsPrice).toBe(false);
      expect(m.priceIntersectsArrow).toBe(false);
      expect(m.detailBelowDate).toBe(true);
      expect(m.overflowX).toBeLessThanOrEqual(0);
    }
  });
});
