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
    fare("cdg", "CDG", 142800, 2, "2027-03-01", "2027-03-10", 99),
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
              const translateYOf = (transform: unknown) => {
                if (typeof transform !== "string" || transform === "" || transform === "none") {
                  return 0;
                }
                return new DOMMatrix(transform).m42;
              };
              const startTranslateY = translateYOf(frames[0]?.transform);
              const endTranslateY = translateYOf(frames[frames.length - 1]?.transform);

              const prevTime = a.currentTime;
              const wasPaused = a.playState === "paused";
              a.pause();
              a.currentTime = 0;
              const startTop = el.getBoundingClientRect().top;
              a.currentTime = typeof timing?.endTime === "number" ? timing.endTime : 560;
              const endTop = el.getBoundingClientRect().top;
              a.currentTime = prevTime;
              if (!wasPaused) a.play();

              return {
                playState: a.playState,
                duration: typeof timing?.duration === "number" ? timing.duration : 0,
                frameCount: frames.length,
                startTranslateY,
                endTranslateY,
                movedPx: startTop - endTop,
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
      expect(rise.frameCount).toBeGreaterThanOrEqual(2);
      expect(Math.abs(rise.startTranslateY - rise.endTranslateY)).toBeGreaterThanOrEqual(4);
      expect(Math.abs(rise.movedPx)).toBeGreaterThanOrEqual(4);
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
      {
        id: "tpe-cdg-steal",
        origin: "TPE",
        dest: "CDG",
        region: "longhaul",
        outDate: "2027-03-01",
        inDate: "2027-03-10",
        priceTwd: 142800,
        discountPct: 99,
        tag: "steal",
        airlines: ["CI"],
        transfers: 2,
      },
    ],
  };

  const PARIS_34800_BOARD = {
    date: "2026-11-26",
    updatedAt: "2026-11-26T00:00:00Z",
    items: [
      {
        id: "tpe-cdg-17",
        origin: "TPE",
        dest: "CDG",
        region: "longhaul",
        outDate: "2027-03-01",
        inDate: "2027-03-10",
        priceTwd: 34800,
        discountPct: 17,
        tag: "below_market",
        airlines: ["CI"],
        transfers: 1,
      },
    ],
  };

  const PARIS_THREE_FARE_TWO_STOP_BOARD = {
    date: "2026-11-26",
    updatedAt: "2026-11-26T00:00:00Z",
    items: [
      {
        id: "tpe-cdg-3f-1",
        origin: "TPE",
        dest: "CDG",
        region: "longhaul",
        outDate: "2027-03-01",
        inDate: "2027-03-10",
        priceTwd: 142800,
        discountPct: 99,
        tag: "steal",
        airlines: ["CI"],
        transfers: 2,
      },
      {
        id: "tpe-cdg-3f-2",
        origin: "TPE",
        dest: "CDG",
        region: "longhaul",
        outDate: "2027-03-05",
        inDate: "2027-03-15",
        priceTwd: 150000,
        discountPct: 0,
        tag: "normal",
        airlines: ["CI"],
        transfers: 2,
      },
      {
        id: "tpe-cdg-3f-3",
        origin: "TPE",
        dest: "CDG",
        region: "longhaul",
        outDate: "2027-03-08",
        inDate: "2027-03-18",
        priceTwd: 160000,
        discountPct: 0,
        tag: "normal",
        airlines: ["CI"],
        transfers: 2,
      },
    ],
  };

  async function readLoadedBoardFonts(page: Page) {
    return page.evaluate(async () => {
      await document.fonts.ready;
      const faces: FontFace[] = [];
      document.fonts.forEach((f) => {
        faces.push(f);
      });
      const hasLoaded = (name: string) =>
        faces.some((f) => f.family.replace(/["']/g, "") === name && f.status === "loaded");
      return {
        notoSansTc: hasLoaded("Noto Sans TC"),
        ibmPlexMono: hasLoaded("IBM Plex Mono"),
      };
    });
  }

  async function measureNarrowHeader(page: Page, city: string) {
    await page.evaluate(() => document.fonts.ready);
    const card = page.locator(".flight-card").filter({ hasText: city });
    await expect(card).toBeVisible();

    const inspect = () =>
      card.evaluate((cardEl) => {
        const headBtn = cardEl.querySelector(".flight-head");
        const mainCol = headBtn?.children.item(0);
        const stub = cardEl.querySelector(".flight-stub");
        const cityEl = cardEl.querySelector(".flight-card-city");
        const routeEl = cardEl.querySelector(".flight-card-route");
        const carrierEl = cardEl.querySelector(".flight-card-carrier");
        const stopsEl = cardEl.querySelector(".flight-card-stops");
        const countEl = cardEl.querySelector(".flight-card-count");
        if (
          !(mainCol instanceof HTMLElement) ||
          !(stub instanceof HTMLElement) ||
          !(cityEl instanceof HTMLElement) ||
          !(routeEl instanceof HTMLElement) ||
          !(carrierEl instanceof HTMLElement) ||
          !(stopsEl instanceof HTMLElement) ||
          !(countEl instanceof HTMLElement)
        ) {
          throw new Error("Missing boarding-pass header elements");
        }

        // Intersect an element's rect against every overflow:hidden/clip ancestor up to <body>.
        const visibleRectOf = (el: HTMLElement) => {
          const rect = el.getBoundingClientRect();
          let left = rect.left;
          let top = rect.top;
          let right = rect.right;
          let bottom = rect.bottom;
          let ancestor = el.parentElement;
          while (ancestor !== null && ancestor !== document.documentElement) {
            const cs = getComputedStyle(ancestor);
            const clipsX = cs.overflowX === "hidden" || cs.overflowX === "clip";
            const clipsY = cs.overflowY === "hidden" || cs.overflowY === "clip";
            if (clipsX || clipsY) {
              const aRect = ancestor.getBoundingClientRect();
              const clipLeft = aRect.left + ancestor.clientLeft;
              const clipTop = aRect.top + ancestor.clientTop;
              const clipRight = clipLeft + ancestor.clientWidth;
              const clipBottom = clipTop + ancestor.clientHeight;
              if (clipsX) {
                left = Math.max(left, clipLeft);
                right = Math.min(right, clipRight);
              }
              if (clipsY) {
                top = Math.max(top, clipTop);
                bottom = Math.min(bottom, clipBottom);
              }
            }
            ancestor = ancestor.parentElement;
          }
          const width = Math.max(0, right - left);
          const height = Math.max(0, bottom - top);
          return {
            rect,
            width,
            height,
            fullyVisible:
              rect.width > 0 &&
              rect.height > 0 &&
              el.scrollWidth <= el.clientWidth + 1 &&
              width >= rect.width - 0.5 &&
              height >= rect.height - 0.5,
            hidden: width <= 0.5 || height <= 0.5,
          };
        };

        const codeSpans = Array.from(routeEl.querySelectorAll("span"));
        const stubRect = stub.getBoundingClientRect();
        const intersects = (a: DOMRect, b: DOMRect) =>
          !(
            a.right <= b.left + 0.5 ||
            b.right <= a.left + 0.5 ||
            a.bottom <= b.top + 0.5 ||
            b.bottom <= a.top + 0.5
          );

        const cityRect = cityEl.getBoundingClientRect();
        const routeRect = routeEl.getBoundingClientRect();
        const carrierRect = carrierEl.getBoundingClientRect();
        const stopsVis = visibleRectOf(stopsEl);
        const countVis = visibleRectOf(countEl);
        const stopsRect = stopsVis.rect;
        const countVisible = getComputedStyle(countEl).display !== "none" && !countVis.hidden;
        const countRect = countVis.rect;

        const visibleItems = [cityRect, routeRect, carrierRect, stopsRect];
        if (countVisible) visibleItems.push(countRect);

        const headerLines = visibleItems.reduce<number[]>((centers, r) => {
          const cy = (r.top + r.bottom) / 2;
          if (!centers.some((c) => Math.abs(c - cy) <= 6)) centers.push(cy);
          return centers;
        }, []).length;

        const textLineCenters: number[] = [];
        const walker = document.createTreeWalker(mainCol, NodeFilter.SHOW_TEXT);
        let node = walker.nextNode();
        while (node !== null) {
          const parentEl = node.parentElement;
          const hidden =
            parentEl !== null &&
            (getComputedStyle(parentEl).display === "none" || visibleRectOf(parentEl).hidden);
          if (!hidden && node.textContent && node.textContent.trim().length > 0) {
            const range = document.createRange();
            range.selectNodeContents(node);
            for (const rect of Array.from(range.getClientRects())) {
              if (rect.width === 0 || rect.height === 0) continue;
              const cy = (rect.top + rect.bottom) / 2;
              if (!textLineCenters.some((c) => Math.abs(c - cy) <= 6)) {
                textLineCenters.push(cy);
              }
            }
          }
          node = walker.nextNode();
        }

        const round1 = (n: number) => Math.round(n * 10) / 10;
        const mainStyle = getComputedStyle(mainCol);
        const headMainContentWidth = round1(
          mainCol.clientWidth -
            parseFloat(mainStyle.paddingLeft) -
            parseFloat(mainStyle.paddingRight),
        );
        const originEl = codeSpans[0];
        const destEl = codeSpans[1];
        const originVis = originEl instanceof HTMLElement ? visibleRectOf(originEl) : null;
        const destVis = destEl instanceof HTMLElement ? visibleRectOf(destEl) : null;
        return {
          cardWidth: round1(cardEl.getBoundingClientRect().width),
          headMainContentWidth,
          cityWidth: round1(cityRect.width),
          carrierWidth: round1(carrierRect.width),
          originWidth: originVis ? round1(originVis.width) : 0,
          destWidth: destVis ? round1(destVis.width) : 0,
          codesFullyVisible:
            codeSpans.length === 2 &&
            originVis !== null &&
            destVis !== null &&
            originVis.fullyVisible &&
            destVis.fullyVisible,
          carrierOverflow: getComputedStyle(carrierEl).textOverflow,
          anyIntersectsStub: visibleItems.some((r) => intersects(r, stubRect)),
          anyRightPastStub: visibleItems.some((r) => r.right > stubRect.left + 0.5),
          line1SameRow: cityRect.top < routeRect.bottom && routeRect.top < cityRect.bottom,
          line2SameRow:
            carrierRect.top < stopsRect.bottom &&
            stopsRect.top < carrierRect.bottom &&
            (!countVisible ||
              (carrierRect.top < countRect.bottom && countRect.top < carrierRect.bottom)),
          routeCountSameRow:
            !countVisible || (routeRect.top < countRect.bottom && countRect.top < routeRect.bottom),
          carrierStopsSameRow:
            carrierRect.top < stopsRect.bottom && stopsRect.top < carrierRect.bottom,
          cityAboveRoute: cityRect.bottom <= routeRect.top + 1,
          routeAboveCarrier: routeRect.bottom <= carrierRect.top + 1,
          countVisible,
          countWhole: !countVisible || countVis.fullyVisible,
          stopsWhole: stopsVis.fullyVisible,
          headerLines,
          textLineCount: textLineCenters.length,
          overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        };
      });

    const closed = await inspect();
    await card.getByRole("button").click();
    await expect(card).toHaveAttribute("data-open", "true");
    const open = await inspect();
    await card.getByRole("button").click();
    await expect(card).toHaveAttribute("data-open", "false");
    return { closed, open };
  }

  async function measureExpandedFareLinks(page: Page, city: string, expectedCount: number) {
    const card = page.locator(".flight-card").filter({ hasText: city });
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
    await expect(page.getByTestId("flights-count")).toHaveText("4 筆");
    await expect(page.getByRole("heading", { name: /濟州島/ })).toBeVisible();

    for (const m of await measureExpandedFareLinks(page, "濟州島", 3)) {
      expect(m.lineCount).toBe(2);
      expect(m.dateIntersectsPill).toBe(false);
      expect(m.dateIntersectsPrice).toBe(false);
      expect(m.pillIntersectsPrice).toBe(false);
      expect(m.detailIntersectsPrice).toBe(false);
      expect(m.priceIntersectsArrow).toBe(false);
      expect(m.detailBelowDate).toBe(true);
      expect(m.overflowX).toBeLessThanOrEqual(0);
    }

    const zhHeader390 = await measureNarrowHeader(page, "巴黎");
    for (const state of [zhHeader390.closed, zhHeader390.open]) {
      expect(state.anyIntersectsStub).toBe(false);
      expect(state.anyRightPastStub).toBe(false);
      expect(state.cityWidth).toBeGreaterThan(0);
      expect(state.carrierWidth).toBeGreaterThan(0);
      expect(state.line1SameRow).toBe(true);
      expect(state.line2SameRow).toBe(true);
      expect(state.headerLines).toBe(2);
      expect(state.textLineCount).toBe(2);
      expect(state.overflowX).toBeLessThanOrEqual(0);
    }

    await page.getByRole("button", { name: "切換為英文" }).click();
    await expect(page.getByRole("heading", { name: /Jeju/ })).toBeVisible();

    for (const m of await measureExpandedFareLinks(page, "Jeju", 3)) {
      expect(m.lineCount).toBe(2);
      expect(m.dateIntersectsPill).toBe(false);
      expect(m.dateIntersectsPrice).toBe(false);
      expect(m.pillIntersectsPrice).toBe(false);
      expect(m.detailIntersectsPrice).toBe(false);
      expect(m.priceIntersectsArrow).toBe(false);
      expect(m.detailBelowDate).toBe(true);
      expect(m.overflowX).toBeLessThanOrEqual(0);
    }

    const enHeader390 = await measureNarrowHeader(page, "Paris");
    for (const state of [enHeader390.closed, enHeader390.open]) {
      expect(state.anyIntersectsStub).toBe(false);
      expect(state.anyRightPastStub).toBe(false);
      expect(state.cityWidth).toBeGreaterThan(0);
      expect(state.carrierWidth).toBeGreaterThan(0);
      expect(state.carrierOverflow).toBe("ellipsis");
      expect(state.line1SameRow).toBe(true);
      expect(state.line2SameRow).toBe(true);
      expect(state.headerLines).toBe(2);
      expect(state.textLineCount).toBe(2);
      expect(state.overflowX).toBeLessThanOrEqual(0);
    }

    // Ordinary Paris card at 390px phone keeps the fare-count pill visible with board fonts.
    await page.unroute("**/api/v1/flights/daily");
    await page.route("**/api/v1/flights/daily", (route) =>
      route.fulfill({ json: PARIS_34800_BOARD }),
    );
    await page.goto("/flights");
    await expect(page.getByRole("heading", { name: /Paris/ })).toBeVisible();
    const enParis34800At390 = await measureNarrowHeader(page, "Paris");
    for (const state of [enParis34800At390.closed, enParis34800At390.open]) {
      expect(state.countVisible).toBe(true);
      expect(state.countWhole).toBe(true);
      expect(state.codesFullyVisible).toBe(true);
      expect(state.stopsWhole).toBe(true);
      expect(state.anyIntersectsStub).toBe(false);
      expect(state.overflowX).toBeLessThanOrEqual(0);
    }
  });

  for (const width of [320, 360, 375, 390] as const) {
    for (const fontMode of ["board", "fallback"] as const) {
      test(`at ${width}px (${fontMode} fonts), Paris headers preserve codes, stops, readable city/carrier, and line cap in zh and en`, async ({
        page,
      }) => {
        await page.setViewportSize({ width, height: 844 });
        if (fontMode === "fallback") {
          await page.route(/^https:\/\/fonts\.(googleapis|gstatic)\.com\//, (route) =>
            route.abort(),
          );
        }

        const fixtures = [
          { label: "NT$34,800 17% 1-stop", board: PARIS_34800_BOARD, ordinary: true },
          { label: "NT$142,800 99% 2-stop", board: PHONE_BOARD, ordinary: false },
          {
            label: "NT$142,800 99% 2-stop 3-fare",
            board: PARIS_THREE_FARE_TWO_STOP_BOARD,
            ordinary: false,
          },
        ] as const;

        const maxLines = width < 360 ? 3 : 2;
        const assertHeader = (
          state: Awaited<ReturnType<typeof measureNarrowHeader>>["closed"],
          expectCountVisible: boolean,
        ) => {
          expect(state.anyIntersectsStub).toBe(false);
          expect(state.anyRightPastStub).toBe(false);
          expect(state.codesFullyVisible).toBe(true);
          expect(state.stopsWhole).toBe(true);
          expect(state.cityWidth).toBeGreaterThanOrEqual(20);
          expect(state.carrierWidth).toBeGreaterThanOrEqual(20);
          expect(state.carrierOverflow).toBe("ellipsis");
          expect(state.countWhole).toBe(true);
          if (expectCountVisible) {
            expect(state.countVisible).toBe(true);
          }
          if (width < 360) {
            expect(state.routeCountSameRow).toBe(true);
            expect(state.carrierStopsSameRow).toBe(true);
            expect(state.cityAboveRoute).toBe(true);
            expect(state.routeAboveCarrier).toBe(true);
          } else {
            expect(state.line1SameRow).toBe(true);
            expect(state.line2SameRow).toBe(true);
          }
          expect(state.headerLines).toBe(maxLines);
          expect(state.textLineCount).toBe(maxLines);
          expect(state.overflowX).toBeLessThanOrEqual(0);
        };

        for (const fixture of fixtures) {
          await page.unroute("**/api/v1/flights/daily");
          await page.route("**/api/v1/flights/daily", (route) =>
            route.fulfill({ json: fixture.board }),
          );
          await page.goto("/flights");
          await expect(page.getByRole("heading", { name: /巴黎/ })).toBeVisible();

          if (fontMode === "fallback") {
            expect(await readLoadedBoardFonts(page)).toEqual({
              notoSansTc: false,
              ibmPlexMono: false,
            });
          } else {
            await expect(async () => {
              expect(await readLoadedBoardFonts(page)).toEqual({
                notoSansTc: true,
                ibmPlexMono: true,
              });
            }).toPass();
          }

          const expectOrdinaryCount = width >= 390 && fontMode === "board" && fixture.ordinary;
          const zhHeader = await measureNarrowHeader(page, "巴黎");
          assertHeader(zhHeader.closed, expectOrdinaryCount);
          assertHeader(zhHeader.open, expectOrdinaryCount);

          await page.getByRole("button", { name: "切換為英文" }).click();
          await expect(page.getByRole("heading", { name: /Paris/ })).toBeVisible();
          if (fontMode === "board") {
            await expect(async () => {
              expect(await readLoadedBoardFonts(page)).toEqual({
                notoSansTc: true,
                ibmPlexMono: true,
              });
            }).toPass();
          } else {
            expect(await readLoadedBoardFonts(page)).toEqual({
              notoSansTc: false,
              ibmPlexMono: false,
            });
          }

          const enHeader = await measureNarrowHeader(page, "Paris");
          assertHeader(enHeader.closed, expectOrdinaryCount);
          assertHeader(enHeader.open, expectOrdinaryCount);

          if (fontMode === "fallback") {
            console.log(
              `[${width}px ${fontMode} en ${fixture.label}] card=${enHeader.closed.cardWidth} headMain=${enHeader.closed.headMainContentWidth} codes=${enHeader.closed.originWidth}/${enHeader.closed.destWidth} city=${enHeader.closed.cityWidth} carrier=${enHeader.closed.carrierWidth} countVisible=${enHeader.closed.countVisible} countWhole=${enHeader.closed.countWhole}`,
            );
          }

          // Switch back to zh-TW before loading the next fixture so heading/locale match.
          await page.getByRole("button", { name: "Switch to Traditional Chinese" }).click();
          await expect(page.getByRole("heading", { name: /巴黎/ })).toBeVisible();
        }
      });
    }
  }

  test("at 320px signed in, date and stop pill never intersect the price block", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 844 });
    await page.goto("/sign-in");
    // Own test user: these specs save an English locale, which must not leak into golden-paths' 小宇.
    const testForm = page.locator('form[aria-label="測試登入（僅限本機）"]');
    await testForm.getByLabel("顯示名稱").fill("機票小芽");
    await testForm.getByRole("button", { name: "測試登入" }).click();
    await expect(page.getByRole("heading", { name: /機票小芽/ })).toBeVisible();

    await page.route("**/api/v1/flights/daily", (route) => route.fulfill({ json: PHONE_BOARD }));
    await page.goto("/flights");
    await expect(page.getByRole("navigation", { name: "底部導覽" })).toBeVisible();
    await expect(page.getByTestId("flights-count")).toHaveText("4 筆");
    await expect(page.getByRole("heading", { name: /濟州島/ })).toBeVisible();

    for (const m of await measureExpandedFareLinks(page, "濟州島", 3)) {
      expect(m.dateIntersectsPill).toBe(false);
      expect(m.dateIntersectsPrice).toBe(false);
      expect(m.pillIntersectsPrice).toBe(false);
      expect(m.detailIntersectsPrice).toBe(false);
      expect(m.priceIntersectsArrow).toBe(false);
      expect(m.detailBelowDate).toBe(true);
      expect(m.overflowX).toBeLessThanOrEqual(0);
    }

    const signedInHeader320 = await measureNarrowHeader(page, "巴黎");
    for (const state of [signedInHeader320.closed, signedInHeader320.open]) {
      expect(state.anyIntersectsStub).toBe(false);
      expect(state.anyRightPastStub).toBe(false);
      expect(state.codesFullyVisible).toBe(true);
      expect(state.cityWidth).toBeGreaterThanOrEqual(20);
      expect(state.carrierWidth).toBeGreaterThanOrEqual(20);
      expect(state.routeCountSameRow).toBe(true);
      expect(state.carrierStopsSameRow).toBe(true);
      expect(state.countWhole).toBe(true);
      expect(state.stopsWhole).toBe(true);
      expect(state.headerLines).toBe(3);
      expect(state.textLineCount).toBeLessThanOrEqual(3);
      expect(state.overflowX).toBeLessThanOrEqual(0);
    }
  });

  for (const authMode of ["signedOut", "signedIn"] as const) {
    for (const fontMode of ["board", "fallback"] as const) {
      test(`at tablet/desktop transitions (${authMode}, ${fontMode} fonts), cards stay >= 360px and preserve codes, stops, readable labels, and no stub overlap`, async ({
        page,
      }) => {
        if (fontMode === "fallback") {
          await page.route(/^https:\/\/fonts\.(googleapis|gstatic)\.com\//, (route) =>
            route.abort(),
          );
        }
        if (authMode === "signedIn") {
          await page.goto("/sign-in");
          const testForm = page.locator('form[aria-label="測試登入（僅限本機）"]');
          await testForm.getByLabel("顯示名稱").fill("機票小芽");
          await testForm.getByRole("button", { name: "測試登入" }).click();
          await expect(page.getByRole("heading", { name: /機票小芽/ })).toBeVisible();
          await page.goto("/settings");
          const langSelect = page
            .getByRole("region", { name: /語言|Language/ })
            .getByRole("combobox");
          if ((await langSelect.inputValue()) !== "zh-TW") {
            await langSelect.selectOption("zh-TW");
            await expect(page.getByRole("heading", { name: "設定" })).toBeVisible();
          }
        }

        const assertDesktopHeader = (
          state: Awaited<ReturnType<typeof measureNarrowHeader>>["closed"],
          opts?: { expectCount?: boolean },
        ) => {
          expect(state.cardWidth).toBeGreaterThanOrEqual(360);
          expect(state.anyIntersectsStub).toBe(false);
          expect(state.anyRightPastStub).toBe(false);
          expect(state.codesFullyVisible).toBe(true);
          expect(state.stopsWhole).toBe(true);
          expect(state.cityWidth).toBeGreaterThanOrEqual(20);
          expect(state.carrierWidth).toBeGreaterThanOrEqual(20);
          expect(state.carrierOverflow).toBe("ellipsis");
          expect(state.countWhole).toBe(true);
          if (opts?.expectCount) {
            expect(state.countVisible).toBe(true);
          }
          expect(state.overflowX).toBeLessThanOrEqual(0);
        };

        const widths =
          authMode === "signedOut"
            ? ([768, 772, 812, 1024] as const)
            : ([768, 1024, 1028, 1068] as const);

        const runLocalePass = async (lang: "zh-TW" | "en") => {
          const parisHeading = lang === "en" ? /Paris/ : /巴黎/;
          const parisName = lang === "en" ? "Paris" : "巴黎";

          for (const width of widths) {
            await page.setViewportSize({ width, height: 900 });
            for (const fixture of [
              { label: "NT$34,800", board: PARIS_34800_BOARD, ordinary: true },
              {
                label: "NT$142,800 3-fare",
                board: PARIS_THREE_FARE_TWO_STOP_BOARD,
                ordinary: false,
              },
            ] as const) {
              await page.unroute("**/api/v1/flights/daily");
              await page.route("**/api/v1/flights/daily", (route) =>
                route.fulfill({ json: fixture.board }),
              );
              await page.goto("/flights");
              await expect(page.getByRole("heading", { name: /巴黎|Paris/ })).toBeVisible();
              if (authMode === "signedOut") {
                const toggleBtn = page.getByRole("button", {
                  name: lang === "en" ? "切換為英文" : "Switch to Traditional Chinese",
                });
                if (await toggleBtn.isVisible()) {
                  await toggleBtn.click();
                }
              }
              await expect(page.getByRole("heading", { name: parisHeading })).toBeVisible();
              if (fontMode === "board") {
                await expect(async () => {
                  expect(await readLoadedBoardFonts(page)).toEqual({
                    notoSansTc: true,
                    ibmPlexMono: true,
                  });
                }).toPass();
              } else {
                expect(await readLoadedBoardFonts(page)).toEqual({
                  notoSansTc: false,
                  ibmPlexMono: false,
                });
              }
              const header = await measureNarrowHeader(page, parisName);
              assertDesktopHeader(header.closed, {
                expectCount: fixture.ordinary && fontMode === "board",
              });
              assertDesktopHeader(header.open, {
                expectCount: fixture.ordinary && fontMode === "board",
              });
              if (fontMode === "fallback" && lang === "en") {
                console.log(
                  `[${width}px ${authMode} ${fontMode} ${lang} ${fixture.label}] card=${header.closed.cardWidth} headMain=${header.closed.headMainContentWidth} codes=${header.closed.originWidth}/${header.closed.destWidth} carrier=${header.closed.carrierWidth} countVisible=${header.closed.countVisible}`,
                );
              }
            }
          }
        };

        await runLocalePass("zh-TW");
        if (authMode === "signedIn") {
          await page.goto("/settings");
          await page.getByRole("region", { name: "語言" }).getByRole("combobox").selectOption("en");
          await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
        }
        await runLocalePass("en");
      });
    }
  }

  for (const fontMode of ["board", "fallback"] as const) {
    test(`on landing board (${fontMode} fonts), phone 391-392px and desktop 1024px preserve codes, stops, and whole-or-hidden count pill`, async ({
      page,
    }) => {
      if (fontMode === "fallback") {
        await page.route(/^https:\/\/fonts\.(googleapis|gstatic)\.com\//, (route) => route.abort());
      }

      const widths = fontMode === "fallback" ? ([391, 392, 1024] as const) : ([391, 1024] as const);
      for (const width of widths) {
        await page.setViewportSize({ width, height: 900 });
        for (const fixture of [
          { label: "NT$34,800", board: PARIS_34800_BOARD, ordinary: true },
          { label: "NT$142,800 3-fare", board: PARIS_THREE_FARE_TWO_STOP_BOARD, ordinary: false },
        ] as const) {
          await page.unroute("**/api/v1/flights/daily");
          await page.route("**/api/v1/flights/daily", (route) =>
            route.fulfill({ json: fixture.board }),
          );
          await page.goto("/");
          await expect(page.getByRole("heading", { name: /巴黎/ })).toBeVisible();

          if (fontMode === "board") {
            await expect(async () => {
              expect(await readLoadedBoardFonts(page)).toEqual({
                notoSansTc: true,
                ibmPlexMono: true,
              });
            }).toPass();
          } else {
            expect(await readLoadedBoardFonts(page)).toEqual({
              notoSansTc: false,
              ibmPlexMono: false,
            });
          }

          const checkLanding = async (city: string) => {
            const header = await measureNarrowHeader(page, city);
            for (const state of [header.closed, header.open]) {
              expect(state.anyIntersectsStub).toBe(false);
              expect(state.anyRightPastStub).toBe(false);
              expect(state.codesFullyVisible).toBe(true);
              expect(state.stopsWhole).toBe(true);
              expect(state.cityWidth).toBeGreaterThanOrEqual(20);
              expect(state.carrierWidth).toBeGreaterThanOrEqual(20);
              expect(state.carrierOverflow).toBe("ellipsis");
              expect(state.countWhole).toBe(true);
              if (fixture.ordinary && fontMode === "board") {
                expect(state.countVisible).toBe(true);
              }
              expect(state.headerLines).toBe(2);
              expect(state.textLineCount).toBe(2);
              expect(state.overflowX).toBeLessThanOrEqual(0);
            }
            return header;
          };

          await checkLanding("巴黎");
          await page.getByRole("button", { name: "切換為英文" }).click();
          await expect(page.getByRole("heading", { name: /Paris/ })).toBeVisible();
          const enHeader = await checkLanding("Paris");
          if (fontMode === "fallback") {
            console.log(
              `[landing ${width}px ${fontMode} en ${fixture.label}] card=${enHeader.closed.cardWidth} codes=${enHeader.closed.originWidth}/${enHeader.closed.destWidth} countVisible=${enHeader.closed.countVisible} countWhole=${enHeader.closed.countWhole}`,
            );
          }
          await page.getByRole("button", { name: "Switch to Traditional Chinese" }).click();
          await expect(page.getByRole("heading", { name: /巴黎/ })).toBeVisible();
        }
      }
    });
  }
});
