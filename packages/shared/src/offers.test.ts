import { describe, expect, it } from "vitest";
import {
  type OfferItem,
  parseOffersResponse,
  resizedOfferImageUrl,
  sanitizeOfferImageUrl,
  selectCategoryOfferSamples,
  selectTodaysOffer,
} from "./offers.js";

function offer(id: string, over: Partial<OfferItem> = {}): OfferItem {
  return {
    id,
    brand: "7-eleven",
    category: "convenience",
    title: "優惠",
    startDate: "2026-11-30",
    endDate: "2026-12-10",
    isBogo: false,
    imageUrl: "https://i0.wp.com/coupondm.com/wp-content/uploads/2026/11/tea.jpg",
    ...over,
  };
}

describe("offers shared helpers", () => {
  it("validates coupondm and Jetpack image URLs and rejects untrusted ones", () => {
    expect(
      sanitizeOfferImageUrl("https://i0.wp.com/coupondm.com/wp-content/uploads/2026/11/a.jpg"),
    ).toBe("https://i0.wp.com/coupondm.com/wp-content/uploads/2026/11/a.jpg");
    expect(
      sanitizeOfferImageUrl("https://i3.wp.com/coupondm.com/wp-content/uploads/2026/11/b.jpg"),
    ).toBe("https://i3.wp.com/coupondm.com/wp-content/uploads/2026/11/b.jpg");
    expect(sanitizeOfferImageUrl("https://coupondm.com/wp-content/uploads/2026/11/c.jpg")).toBe(
      "https://coupondm.com/wp-content/uploads/2026/11/c.jpg",
    );

    const rejected = [
      "",
      "http://coupondm.com/wp-content/uploads/2026/11/a.jpg",
      "https://evil.example/coupondm.com/wp-content/uploads/a.jpg",
      "https://i4.wp.com/coupondm.com/wp-content/uploads/a.jpg",
      "https://i0.wp.com/other.example/wp-content/uploads/a.jpg",
      "https://i0.wp.com/coupondm.com/wp-content/uploads/../../other/a.jpg",
      "https://coupondm.com/other/a.jpg",
      "https://user:pass@coupondm.com/wp-content/uploads/a.jpg",
      "https://coupondm.com:8443/wp-content/uploads/a.jpg",
      "javascript:alert(1)",
    ];
    for (const bad of rejected) {
      expect(sanitizeOfferImageUrl(bad)).toBe("");
      expect(resizedOfferImageUrl(bad, 440)).toBe("");
    }

    const resized = new URL(
      resizedOfferImageUrl("https://coupondm.com/wp-content/uploads/2026/11/c.jpg", 900),
    );
    expect(resized.origin).toBe("https://coupondm.com");
    expect(resized.pathname).toBe("/wp-content/uploads/2026/11/c.jpg");
    expect(resized.searchParams.get("w")).toBe("900");
    expect(resized.searchParams.get("ssl")).toBe("1");

    const parsed = parseOffersResponse({
      date: "2026-11-30",
      updatedAt: null,
      items: [offer("1", { imageUrl: "https://evil.example/x.jpg" })],
    });
    expect(parsed?.items[0]?.imageUrl).toBe("");
  });

  it("selects landing category samples newest start first, one per Offer Category", () => {
    const picked = selectCategoryOfferSamples([
      offer("outside", { brand: "麥當勞", category: "", startDate: "2026-12-01" }),
      offer("cafe-new", { brand: "starbucks", category: "cafe", startDate: "2026-11-30" }),
      offer("conv-older", { brand: "7-eleven", category: "convenience", startDate: "2026-11-28" }),
      offer("super-mid", { brand: "pxmart", category: "supermarket", startDate: "2026-11-29" }),
      offer("conv-oldest", {
        brand: "familymart",
        category: "convenience",
        startDate: "2026-11-25",
      }),
    ]);

    expect(picked.map((p) => p.id)).toEqual(["cafe-new", "super-mid", "conv-older"]);
  });

  it("picks Ending Soon first for Today's Offer on Home and skips outside BOGO brands", () => {
    const picked = selectTodaysOffer(
      [
        offer("bogo-only", { category: "", endDate: "2026-11-30" }),
        offer("new", { id: "new", startDate: "2026-11-30", endDate: "2026-12-10" }),
        offer("soon", { id: "soon", startDate: "2026-11-27", endDate: "2026-12-01" }),
      ],
      "2026-11-30",
    );
    expect(picked?.id).toBe("soon");
  });
});
