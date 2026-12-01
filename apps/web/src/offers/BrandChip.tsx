import { getOfferBrandName } from "@split/shared";
import { getLocale } from "../i18n/messages.js";

interface ChipStyle {
  mark: string;
  bg: string;
  fg: string;
}

const TRACKED_CHIPS: Readonly<Record<string, ChipStyle>> = {
  "7-eleven": { mark: "7", bg: "#E6F6EE", fg: "#007A43" },
  familymart: { mark: "F", bg: "#E6F3FB", fg: "#0074B7" },
  hilife: { mark: "H", bg: "#FCE8EA", fg: "#C62828" },
  okmart: { mark: "OK", bg: "#FFF1E6", fg: "#C2410C" },
  wanjiafu: { mark: "萬", bg: "#EAF2FB", fg: "#1D4ED8" },
  costco: { mark: "C", bg: "#FCE8EA", fg: "#B91C1C" },
  amart: { mark: "愛", bg: "#FEF3C7", fg: "#92400E" },
  daquanlian: { mark: "大", bg: "#E6F3FB", fg: "#0369A1" },
  pxmart: { mark: "全", bg: "#E6F3FB", fg: "#1E40AF" },
  lejiakang: { mark: "樂", bg: "#ECFDF5", fg: "#047857" },
  starbucks: { mark: "★", bg: "#E6F6EE", fg: "#006241" },
  "85c": { mark: "85", bg: "#FCE8EA", fg: "#9F1239" },
  louisa: { mark: "L", bg: "#FFF1E6", fg: "#9A3412" },
  cama: { mark: "c", bg: "#FEF3C7", fg: "#92400E" },
  mrbrown: { mark: "伯", bg: "#F3EAE2", fg: "#6B3E26" },
  dante: { mark: "D", bg: "#FCE8EA", fg: "#991B1B" },
  ikari: { mark: "I", bg: "#FEF3C7", fg: "#854D0E" },
};

const NEUTRAL_CHIP_BG = "#E4EFE9";
const NEUTRAL_CHIP_FG = "#163D2A";

function chipStyleFor(brand: string): ChipStyle {
  const tracked = TRACKED_CHIPS[brand];
  if (tracked !== undefined) return tracked;
  const label = getOfferBrandName(brand, getLocale()).trim();
  const firstChar = Array.from(label)[0] ?? "?";
  return { mark: firstChar, bg: NEUTRAL_CHIP_BG, fg: NEUTRAL_CHIP_FG };
}

/** Brand mark chip on a tinted rounded square; also serves as fallback when an Offer image fails or is missing. */
export function BrandChip({ brand, size = "sm" }: { brand: string; size?: "sm" | "lg" }) {
  const style = chipStyleFor(brand);
  const sizeClass =
    size === "lg"
      ? "size-16 rounded-2xl text-2xl font-extrabold"
      : "size-6 rounded-[7px] text-[11px] font-extrabold";

  return (
    <span
      aria-hidden="true"
      data-brand-chip={brand}
      style={{ backgroundColor: style.bg, color: style.fg }}
      className={`inline-flex shrink-0 items-center justify-center leading-none select-none ${sizeClass}`}
    >
      {style.mark}
    </span>
  );
}
