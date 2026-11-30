import {
  getOfferBrandName,
  resizedOfferImageUrl,
  selectTodaysOffer,
  taipeiTodayDate,
} from "@split/shared";
import { ChevronRight, Clock } from "lucide-react";
import { useState } from "react";
import { getLocale, t } from "../i18n/messages.js";
import { PressableLink } from "../shell/PressableLink.js";
import { useOffers } from "./api.js";
import { BrandChip } from "./BrandChip.js";
import { formatOfferValidity } from "./OfferTile.js";

/** Compact Today's Offer teaser rendered on the signed-in Home below the Group list. */
export function TodaysOfferCard() {
  const { data, isPending, isError } = useOffers();
  const [brokenUrl, setBrokenUrl] = useState<string | null>(null);

  if (isPending || isError) return null;

  const today = data.date !== "" ? data.date : taipeiTodayDate();
  const offer = selectTodaysOffer(data.items, today);
  if (offer === null) return null;

  const locale = getLocale();
  const brandName = getOfferBrandName(offer.brand, locale);
  const validity = formatOfferValidity(offer, today);
  const thumbUrl = resizedOfferImageUrl(offer.imageUrl, 160);
  const showImage = thumbUrl !== "" && brokenUrl !== thumbUrl;

  return (
    <section aria-label={t("home.offers.title")}>
      <PressableLink
        to="/offers"
        className="surface-card group flex items-center gap-3.5 rounded-2xl border border-fl-hair bg-white p-3.5 shadow-2xs transition-colors hover:border-sprout-500/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fl-green motion-reduce:transition-none"
      >
        <div className="flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-fl-hair bg-[#F1F6F3] p-1">
          {showImage ? (
            <img
              src={thumbUrl}
              alt=""
              loading="lazy"
              onError={() => {
                setBrokenUrl(thumbUrl);
              }}
              className="size-full object-contain"
            />
          ) : (
            <BrandChip brand={offer.brand} />
          )}
        </div>

        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs font-bold text-sprout-700">{t("home.offers.title")}</span>
            {validity.endingSoon && (
              <span className="inline-flex items-center gap-1 rounded-full bg-[#FFEDD5] px-2 py-0.5 text-[11px] font-bold text-[#9A3412]">
                <Clock aria-hidden="true" className="size-3 shrink-0" />
                <span>{validity.text}</span>
              </span>
            )}
          </div>
          <p className="truncate text-sm font-semibold text-ink">
            {brandName} · {offer.title}
          </p>
        </div>

        <span className="flex shrink-0 items-center gap-0.5 text-xs font-bold text-sprout-600 group-hover:text-sprout-700">
          <span>{t("home.offers.viewAll")}</span>
          <ChevronRight aria-hidden="true" className="hover-nudge-x size-4" />
        </span>
      </PressableLink>
    </section>
  );
}
