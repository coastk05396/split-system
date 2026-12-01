import {
  daysUntilOfferEnd,
  formatOfferMonthDay,
  getOfferBrandName,
  isOfferEndingSoon,
  type OfferCategory,
  type OfferItem,
  resizedOfferImageUrl,
} from "@split/shared";
import { Clock } from "lucide-react";
import { useState } from "react";
import { getLocale, type MessageId, t } from "../i18n/messages.js";
import { BrandChip } from "./BrandChip.js";

const CATEGORY_KEYS: Record<OfferCategory, MessageId> = {
  convenience: "offers.category.convenience",
  hypermarket: "offers.category.hypermarket",
  supermarket: "offers.category.supermarket",
  cafe: "offers.category.cafe",
};

export function offerCategoryLabel(category: OfferCategory | ""): string {
  return category === "" ? "" : t(CATEGORY_KEYS[category]);
}

export function formatOfferValidity(
  offer: Pick<OfferItem, "startDate" | "endDate">,
  today: string,
): { text: string; endingSoon: boolean } {
  if (isOfferEndingSoon(offer.endDate, today)) {
    const days = daysUntilOfferEnd(offer.endDate, today);
    return {
      text:
        days === 0
          ? t("offers.endsToday")
          : t("offers.endingSoon", { date: formatOfferMonthDay(offer.endDate) }),
      endingSoon: true,
    };
  }
  const start = formatOfferMonthDay(offer.startDate);
  const end = formatOfferMonthDay(offer.endDate);
  return {
    text: start === end ? start : `${start} – ${end}`,
    endingSoon: false,
  };
}

/** Single Offer tile on `/offers` and landing page. Always a button so keyboard and pointer navigation match. */
export function OfferTile({
  offer,
  today,
  onOpen,
}: {
  offer: OfferItem;
  today: string;
  onOpen?: (offer: OfferItem, trigger: HTMLButtonElement) => void;
}) {
  const locale = getLocale();
  const [imageBroken, setImageBroken] = useState(false);
  const brandName = getOfferBrandName(offer.brand, locale);
  const catLabel = offerCategoryLabel(offer.category);
  const validity = formatOfferValidity(offer, today);
  const thumbUrl = resizedOfferImageUrl(offer.imageUrl, 440);
  const showImage = thumbUrl !== "" && !imageBroken;

  return (
    <button
      type="button"
      onClick={(event) => {
        onOpen?.(offer, event.currentTarget);
      }}
      aria-label={`${brandName} ${offer.title} ${validity.text}`}
      className="press-card group flex cursor-pointer flex-col overflow-hidden rounded-[20px] border border-fl-hair bg-white text-left transition-[border-color,box-shadow] duration-150 hover:border-sprout-500/50 hover:shadow-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fl-green motion-reduce:transition-none"
    >
      <div className="flex aspect-square w-full items-center justify-center overflow-hidden bg-[#F1F6F3] p-2">
        {showImage ? (
          <img
            src={thumbUrl}
            alt=""
            loading="lazy"
            onError={() => {
              setImageBroken(true);
            }}
            className="size-full object-contain"
          />
        ) : (
          <BrandChip brand={offer.brand} size="lg" />
        )}
      </div>

      <div className="flex flex-1 flex-col gap-1.5 p-3">
        <div className="flex min-w-0 items-center gap-1.5 text-xs text-fl-sub">
          <BrandChip brand={offer.brand} />
          <span className="truncate font-medium">
            {brandName}
            {catLabel !== "" ? ` · ${catLabel}` : ""}
          </span>
        </div>

        <p className="line-clamp-2 text-[14px] leading-[1.35] font-semibold [text-wrap:pretty] text-fl-ink">
          {offer.title}
        </p>

        <div className="mt-auto flex flex-wrap items-center gap-1.5 pt-1">
          {validity.endingSoon ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-[#FFEDD5] px-2 py-0.5 text-[11px] font-bold text-[#9A3412]">
              <Clock aria-hidden="true" className="size-3 shrink-0" />
              <span>{validity.text}</span>
            </span>
          ) : (
            <span className="text-xs font-medium text-ink-muted">{validity.text}</span>
          )}
          {offer.isBogo && (
            <span className="inline-flex items-center rounded-full bg-[#FDE8E6] px-2 py-0.5 text-[11px] font-bold text-[#A3221D]">
              {t("offers.bogoTag")}
            </span>
          )}
        </div>
      </div>
    </button>
  );
}
