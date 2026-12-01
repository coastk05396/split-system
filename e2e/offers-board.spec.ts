import { expect, type Locator, type Page, test } from "@playwright/test";

// Phone layout and contrast a jsdom test cannot see: the Offers filters and the landing hero.
// Worst-case counts (two and three digits) are what pushed labels out of their buttons before.
const BRANDS = ["7-eleven", "costco", "pxmart", "starbucks"] as const;
const offer = (brand: string, n: number, isBogo: boolean) => ({
  id: `${brand}-${n}`,
  brand,
  category:
    brand === "7-eleven"
      ? "convenience"
      : brand === "costco"
        ? "hypermarket"
        : brand === "pxmart"
          ? "supermarket"
          : "cafe",
  title: `優惠 ${n}`,
  startDate: "2020-01-01",
  endDate: "2099-12-31",
  isBogo,
  imageUrl: "",
});
const OFFERS = {
  date: "2026-12-01",
  updatedAt: "2026-12-01T00:00:00Z",
  items: BRANDS.flatMap((brand) => Array.from({ length: 30 }, (_, n) => offer(brand, n, n < 8))),
};
const EMPTY_FLIGHTS = { date: "2026-12-01", updatedAt: "2026-12-01T00:00:00Z", items: [] };

const WIDTHS = [320, 360, 390] as const;
const LANGUAGES = [
  {
    lang: "zh-TW",
    group: "篩選好康類別",
    all: "全部",
    steps: ["挑機票", "回小芽分帳"],
    flights: "逛機票看板",
    offers: "逛好康",
  },
  {
    lang: "en",
    group: "Filter offers by category",
    all: "All",
    steps: ["Flights", "Split costs"],
    flights: "See flights",
    offers: "See offers",
  },
] as const;

async function open(page: Page, path: string, lang: string, width: number) {
  await page.setViewportSize({ width, height: 844 });
  await page.addInitScript((l) => {
    localStorage.setItem("split.language", l);
  }, lang);
  await page.route("**/api/v1/offers", (route) => route.fulfill({ json: OFFERS }));
  await page.route("**/api/v1/flights/daily", (route) => route.fulfill({ json: EMPTY_FLIGHTS }));
  await page.goto(path);
}

/** Measure once the board font has loaded and colour transitions (a hover) have finished; the mascot's long decorative animations are ignored. */
async function settled(page: Page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all(
      document
        .getAnimations()
        .filter((a) => a instanceof CSSTransition)
        .map((a) => a.finished.catch(() => undefined)),
    );
  });
}

/** WCAG contrast of an element's text against the colour actually painted behind it. */
function contrastOf(el: Locator): Promise<number> {
  return el.evaluate((node) => {
    // Let the browser resolve any colour syntax (rgb, oklab, color(srgb …)) by painting it.
    const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
    if (ctx === null) throw new Error("No 2D canvas");
    const rgba = (c: string) => {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = c;
      ctx.fillRect(0, 0, 1, 1);
      const [r = 0, g = 0, b = 0, a = 0] = ctx.getImageData(0, 0, 1, 1).data;
      return [r, g, b, a / 255] as const;
    };
    const over = (top: readonly number[], under: readonly number[]) =>
      [0, 1, 2].map((i) => (top[i] ?? 0) * (top[3] ?? 1) + (under[i] ?? 0) * (1 - (top[3] ?? 1)));
    // Composite background layers from the element outward, onto white.
    const layers: (readonly number[])[] = [];
    for (let n: Element | null = node; n !== null; n = n.parentElement) {
      const bg = rgba(getComputedStyle(n).backgroundColor);
      if (bg[3] > 0) layers.push(bg);
      if (bg[3] >= 1) break;
    }
    let bg: readonly number[] = [255, 255, 255];
    for (const layer of layers.reverse()) bg = over(layer, bg);
    const fg = over(rgba(getComputedStyle(node).color), bg);
    const lum = (c: readonly number[]) => {
      const [r, g, b] = c.map((v) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0);
    };
    const [hi, lo] = [lum(fg), lum(bg)].sort((a, b) => b - a);
    return ((hi ?? 0) + 0.05) / ((lo ?? 0) + 0.05);
  });
}

for (const width of WIDTHS) {
  for (const l of LANGUAGES) {
    test(`Offers filters at ${width}px (${l.lang}): three per row, nothing spills or clips, white text ≥ 4.5:1`, async ({
      page,
    }) => {
      await open(page, "/offers", l.lang, width);
      const group = page.getByRole("group", { name: l.group });
      await expect(group.getByRole("button", { name: new RegExp(`^${l.all}`) })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      const buttons = group.getByRole("button");
      await expect(buttons).toHaveCount(6);
      await settled(page);

      const m = await group.evaluate((g) => {
        const pills = Array.from(g.querySelectorAll("button"));
        return {
          tops: pills.map((b) => Math.round(b.getBoundingClientRect().top)),
          measured: pills.map((b) => b.querySelectorAll("span").length),
          spills: pills.flatMap((b) => {
            const box = b.getBoundingClientRect();
            return Array.from(b.querySelectorAll("span"))
              .filter((s) => {
                const r = s.getBoundingClientRect();
                const clipped = s.scrollWidth > s.clientWidth + 1 && s.clientWidth > 0;
                return (
                  clipped ||
                  r.left < box.left - 0.5 ||
                  r.right > box.right + 0.5 ||
                  r.top < box.top - 0.5 ||
                  r.bottom > box.bottom + 0.5
                );
              })
              .map((s) => `${b.textContent}: "${s.textContent}"`);
          }),
          overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        };
      });
      expect(m.measured.every((n) => n >= 2)).toBe(true);
      expect(m.spills).toEqual([]);
      expect(new Set(m.tops.slice(0, 3)).size).toBe(1);
      expect(new Set(m.tops.slice(3)).size).toBe(1);
      expect(m.tops[3]).toBeGreaterThan(m.tops[0] ?? 0);
      expect(m.overflowX).toBeLessThanOrEqual(0);

      // White text sits on the red BOGO pill and the selected green pill; hover must keep it legible.
      const bogo = buttons.nth(0);
      const selected = buttons.nth(1);
      let checked = 0;
      for (const pill of [bogo, selected]) {
        for (const text of await pill.locator("span:not([aria-hidden])").all()) {
          if ((await text.textContent())?.trim()) {
            expect(await contrastOf(text)).toBeGreaterThanOrEqual(4.5);
            checked += 1;
          }
        }
      }
      expect(checked).toBeGreaterThanOrEqual(4);
      await bogo.hover();
      await settled(page);
      expect(await contrastOf(bogo.locator("span").last())).toBeGreaterThanOrEqual(4.5);
    });

    test(`landing hero at ${width}px (${l.lang}): steps on one line, both buttons side by side, white text ≥ 4.5:1`, async ({
      page,
    }) => {
      await open(page, "/", l.lang, width);
      const flights = page.getByRole("link", { name: l.flights });
      const offers = page.getByRole("link", { name: l.offers, exact: true });
      await expect(flights).toBeVisible();
      await settled(page);

      // The innermost element holding both the first and last step is the step row.
      const row = page
        .locator("main div")
        .filter({ has: page.getByText(l.steps[0], { exact: true }) })
        .filter({ has: page.getByText(l.steps[1], { exact: true }) })
        .last();
      const steps = await row.evaluate((r) => ({
        tops: Array.from(r.children)
          .filter((c) => c.getAttribute("aria-hidden") !== "true")
          .map((c) => Math.round(c.getBoundingClientRect().top)),
        right: r.getBoundingClientRect().right,
        clipped: r.scrollWidth - r.clientWidth,
      }));
      expect(steps.tops).toHaveLength(3);
      expect(new Set(steps.tops).size).toBe(1);
      expect(steps.right).toBeLessThanOrEqual(width);
      expect(steps.clipped).toBeLessThanOrEqual(0);

      const [a, b] = [await flights.boundingBox(), await offers.boundingBox()];
      if (a === null || b === null) throw new Error("Landing buttons not laid out");
      expect(Math.round(a.y)).toBe(Math.round(b.y));
      expect(b.x + b.width).toBeLessThanOrEqual(width);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        ),
      ).toBeLessThanOrEqual(0);

      const label = flights.locator("span");
      expect(await contrastOf(label)).toBeGreaterThanOrEqual(4.5);
      await flights.hover();
      await settled(page);
      expect(await contrastOf(label)).toBeGreaterThanOrEqual(4.5);
    });
  }
}
