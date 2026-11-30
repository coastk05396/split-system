import {
  OFFER_CATEGORIES,
  type OfferCategory,
  type OfferItem,
  taipeiTodayDate,
} from "@split/shared";
import { useRef, useState } from "react";
import { Loading } from "../groups/ui.js";
import { type MessageId, t } from "../i18n/messages.js";
import { useOffers } from "../offers/api.js";
import { OfferCouponDialog } from "../offers/OfferCouponDialog.js";
import { OfferTile } from "../offers/OfferTile.js";

type OfferFilter = "all" | OfferCategory;

const FILTER_LABELS: Record<OfferFilter, MessageId> = {
  all: "offers.filter.all",
  convenience: "offers.category.convenience",
  hypermarket: "offers.category.hypermarket",
  supermarket: "offers.category.supermarket",
  cafe: "offers.category.cafe",
};

const CATEGORY_FILTERS: readonly OfferFilter[] = ["all", ...OFFER_CATEGORIES];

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
  const [filter, setFilter] = useState<OfferFilter>("all");
  const [selectedOffer, setSelectedOffer] = useState<OfferItem | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);

  if (query.isPending) return <Loading />;

  const { date, updatedAt, items } = query.data;
  const today = date !== "" ? date : taipeiTodayDate();
  const categoryOffers = items.filter((item) => item.category !== "");
  const counts: Record<OfferFilter, number> = {
    all: categoryOffers.length,
    convenience: categoryOffers.filter((o) => o.category === "convenience").length,
    hypermarket: categoryOffers.filter((o) => o.category === "hypermarket").length,
    supermarket: categoryOffers.filter((o) => o.category === "supermarket").length,
    cafe: categoryOffers.filter((o) => o.category === "cafe").length,
  };
  const visibleOffers =
    filter === "all" ? categoryOffers : categoryOffers.filter((item) => item.category === filter);
  const updated = updatedAt !== null ? formatUpdatedAt(updatedAt) : null;
  const activeFilterLabel = t(FILTER_LABELS[filter]);

  return (
    <div className="flex min-w-0 flex-col gap-4 pb-8">
      <h1 className="sr-only">{t("offers.title")}</h1>

      <div className="flex flex-col gap-2 md:flex-row md:flex-wrap md:items-center md:justify-between">
        <div
          role="group"
          aria-label={t("offers.filterLabel")}
          className="grid grid-cols-3 gap-1.5 md:flex md:flex-wrap md:items-center md:gap-2"
        >
          {CATEGORY_FILTERS.map((key) => {
            const active = filter === key;
            const label = t(FILTER_LABELS[key]);
            return (
              <button
                key={key}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  setFilter((prev) => (prev === key ? "all" : key));
                }}
                className={`press-pill inline-flex min-h-10 min-w-0 cursor-pointer items-center justify-center gap-1.5 rounded-full border px-2 py-1.5 text-xs font-bold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fl-green motion-reduce:transition-none md:px-3.5 md:text-[13px] ${
                  active
                    ? "border-sprout-500 bg-sprout-500 text-white"
                    : "border-fl-hair bg-white text-fl-sub hover:border-sprout-500/50"
                }`}
              >
                <span className="truncate">{label}</span>
                <span className={active ? "text-white/90" : "text-ink-muted"}>{counts[key]}</span>
              </button>
            );
          })}
        </div>

        {updated !== null && (
          <p className="text-right text-xs font-medium text-ink-muted">
            {t("offers.updatedAt", { date: updated.date, time: updated.time })}
          </p>
        )}
      </div>

      <p className="sr-only" aria-live="polite">
        {t("offers.filterAnnounce", { filter: activeFilterLabel, count: visibleOffers.length })}
      </p>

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
