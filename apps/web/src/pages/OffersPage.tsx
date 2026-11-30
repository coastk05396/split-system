import { type OfferItem, taipeiTodayDate } from "@split/shared";
import { useRef, useState } from "react";
import { Loading } from "../groups/ui.js";
import { t } from "../i18n/messages.js";
import { useOffers } from "../offers/api.js";
import { OfferCouponDialog } from "../offers/OfferCouponDialog.js";
import { OfferTile } from "../offers/OfferTile.js";

function formatUpdatedAt(iso: string): { date: string; time: string } {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return { date: iso, time: "" };
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Taipei",
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(parsed);
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((p) => p.type === type)?.value ?? "";
  return {
    date: `${get("month")}/${get("day")}`,
    time: `${get("hour")}:${get("minute")}`,
  };
}

/** Public + authed store Offers board (`/offers`). */
export function OffersPage() {
  const query = useOffers();
  const [selectedOffer, setSelectedOffer] = useState<OfferItem | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);

  if (query.isPending) return <Loading />;

  const { date, updatedAt, items } = query.data;
  const today = date !== "" ? date : taipeiTodayDate();
  const visibleOffers = items.filter((item) => item.category !== "");
  const updated = updatedAt !== null ? formatUpdatedAt(updatedAt) : null;

  return (
    <div className="flex min-w-0 flex-col gap-4 pb-8">
      <h1 className="sr-only">{t("offers.title")}</h1>

      {updated !== null && (
        <div className="flex justify-end">
          <p className="text-xs font-medium text-ink-muted">
            {t("offers.updatedAt", { date: updated.date, time: updated.time })}
          </p>
        </div>
      )}

      {visibleOffers.length === 0 ? (
        <div className="rounded-3xl border border-fl-hair bg-white px-6 py-12 text-center">
          <p className="text-sm font-semibold text-fl-sub">{t("offers.empty")}</p>
        </div>
      ) : (
        <ul className="grid grid-cols-2 gap-2.5 sm:grid-cols-[repeat(auto-fill,minmax(220px,1fr))] sm:gap-4">
          {visibleOffers.map((offer) => (
            <li key={offer.id} className="min-w-0 flex">
              <div className="flex w-full min-w-0 flex-col [&>button]:flex-1">
                <OfferTile
                  offer={offer}
                  today={today}
                  onOpen={(opened, trigger) => {
                    triggerRef.current = trigger;
                    setSelectedOffer(opened);
                  }}
                />
              </div>
            </li>
          ))}
        </ul>
      )}

      <OfferCouponDialog
        offer={selectedOffer}
        today={today}
        returnFocusTo={triggerRef.current}
        onClose={() => {
          setSelectedOffer(null);
        }}
      />
    </div>
  );
}
