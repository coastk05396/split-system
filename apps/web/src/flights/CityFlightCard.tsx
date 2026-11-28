import {
  type DailyFlightItem,
  getAirlineCardName,
  type Language,
  type TripComAffiliateConfig,
} from "@split/shared";
import { ArrowUpRight, ChevronDown, ChevronUp, Flame } from "lucide-react";
import {
  type CSSProperties,
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { t } from "../i18n/messages.js";
import { scrollBehavior } from "../shell/motion.js";
import { CountryFlag } from "./CountryFlag.js";
import type { CityGroup } from "./groups.js";
import {
  FlightBookAnchor,
  flightCityLabel,
  flightDestinationLabel,
  flightOriginCityLabel,
  formatFareDates,
} from "./ui.js";

/** Expanded cards list this many fares (cheapest first); the rest sit behind `看全部 N 筆`. */
const COLLAPSED_FARES = 5;

/** Discount display: stamp from 30%, plain `省 X%` for 15-29%, nothing below 15%. */
const STAMP_MIN_PCT = 30;
const SIGNAL_MIN_PCT = 15;

export function routeText(item: DailyFlightItem): string {
  return `${item.origin} ⇄ ${item.dest}`;
}

function airlineLabel(item: DailyFlightItem, lang: Language): string {
  return item.airlines.map((code) => getAirlineCardName(code, lang)).join(" + ");
}

export function RouteChip({ item, className = "" }: { item: DailyFlightItem; className?: string }) {
  return (
    <span
      className={`flight-card-route shrink-0 rounded-full px-2 py-0.5 text-xs font-bold tracking-[0.04em] whitespace-nowrap tabular-nums bg-[#ffedd5] text-[#9a3412] ${className}`}
    >
      {routeText(item)}
    </span>
  );
}

function BoardingRouteChip({ item }: { item: DailyFlightItem }) {
  return (
    <span
      aria-label={t("flights.routeAria", { origin: item.origin, dest: item.dest })}
      className="flight-card-route font-fl-mono inline-flex max-w-full min-w-0 items-center gap-[3px] overflow-hidden rounded-full bg-[#ffedd5] px-2 text-xs leading-5 tracking-[0.04em] whitespace-nowrap text-[#9a3412] min-[360px]:shrink-0 sm:px-[9px]"
    >
      <span className="min-w-0 truncate font-medium">{item.origin}</span>
      <svg
        aria-hidden="true"
        viewBox="0 0 14 10"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.4}
        strokeLinecap="round"
        strokeLinejoin="round"
        className="flight-arrow h-2.5 w-3.5 shrink-0 text-[#c2410c]"
      >
        <path d="M1 5h11.5" />
        <path d="M9 1.5 12.5 5 9 8.5" />
      </svg>
      <span className="min-w-0 truncate font-semibold">{item.dest}</span>
    </span>
  );
}

const DEAL_PILL = {
  card: { solid: "px-2 py-0.5 text-[11px]", text: "text-[11px]" },
  row: { solid: "px-[9px] py-px text-[11px]", text: "text-[11px]" },
} as const;

const DEAL_STAMP = {
  card: {
    stamp:
      "px-1.5 text-xs leading-[20px] max-[359px]:gap-0.5 max-[359px]:px-1 max-[359px]:text-[11px] max-[359px]:leading-[18px]",
    flame: "size-3.5 max-[359px]:size-3",
    text: "text-xs leading-[19px]",
  },
  row: {
    stamp: "px-[5px] text-[11px] leading-[18px]",
    flame: "size-3",
    text: "text-[11px] leading-4",
  },
} as const;

export function DealBadge({
  item,
  size = "card",
  variant = "pill",
  className = "",
}: {
  item: DailyFlightItem;
  size?: keyof typeof DEAL_PILL;
  variant?: "pill" | "stamp";
  className?: string;
}) {
  const pct = item.discountPct;
  if (pct < SIGNAL_MIN_PCT) return null;
  const text = t("flights.deal.save", { pct });

  if (variant === "stamp") {
    const styles = DEAL_STAMP[size];
    if (pct >= STAMP_MIN_PCT) {
      return (
        <span
          className={`flight-stamp inline-flex -rotate-3 items-center gap-1 rounded-[4px] bg-fl-green font-bold whitespace-nowrap text-white tabular-nums ${styles.stamp} ${className}`}
        >
          <Flame
            aria-hidden="true"
            strokeWidth={2}
            className={`${styles.flame} shrink-0 rounded-full bg-white p-0.5 text-fl-green`}
          />
          {text}
        </span>
      );
    }
    return (
      <span
        className={`inline-block font-bold whitespace-nowrap text-fl-green tabular-nums ${styles.text} ${className}`}
      >
        {text}
      </span>
    );
  }

  if (pct >= STAMP_MIN_PCT) {
    return (
      <span
        className={`inline-flex items-center gap-1 rounded-full bg-fl-green font-bold whitespace-nowrap text-white tabular-nums ${DEAL_PILL[size].solid} ${className}`}
      >
        <Flame
          aria-hidden="true"
          strokeWidth={2}
          className="size-3.5 shrink-0 rounded-full bg-white p-0.5 text-fl-green"
        />
        {text}
      </span>
    );
  }
  return (
    <span
      className={`inline-block font-semibold whitespace-nowrap text-fl-green tabular-nums ${DEAL_PILL[size].text} ${className}`}
    >
      {text}
    </span>
  );
}

const PRICE_STYLE = {
  card: {
    nt: "text-[11px] text-fl-sub",
    num: "font-fl-mono text-[22px] leading-[26px] font-semibold tracking-[-0.02em] text-fl-ink max-[359px]:text-[18px] max-[359px]:leading-[22px]",
  },
  row: {
    nt: "font-fl-mono text-[15px] font-semibold text-fl-ink",
    num: "font-fl-mono text-[15px] font-semibold text-fl-ink",
  },
  // Home marquee tile: kept from v2 (serif numerals).
  tile: {
    nt: "mr-1 text-[11px] font-medium text-fl-muted",
    num: "font-num text-[28px] leading-8 font-semibold tracking-[-0.01em] text-fl-ink lining-nums",
  },
} as const;

export function Price({
  item,
  size,
  className = "",
}: {
  item: DailyFlightItem;
  size: keyof typeof PRICE_STYLE;
  className?: string;
}) {
  const style = PRICE_STYLE[size];
  return (
    <span className={`flex items-baseline gap-0.5 whitespace-nowrap tabular-nums ${className}`}>
      <span className={style.nt}>NT$</span>
      <span className={style.num}>{item.priceTwd.toLocaleString("en-US")}</span>
    </span>
  );
}

/** `直飛` or `轉 N`, N being the fare's stop count. */
function stopsText(fare: DailyFlightItem): string {
  const stops = fare.transfers;
  if (stops === 0) return t("flights.badge.direct");
  return t(stops === 1 ? "flights.badge.stops" : "flights.badge.stops.many", { count: stops });
}

function fareCountText(count: number): string {
  return t(count === 1 ? "flights.count.one" : "flights.count", { count });
}

const NARROW_HEADER_QUERY = "(max-width: 359px)";

function subscribeNarrowHeader(onStoreChange: () => void): () => void {
  if (typeof window.matchMedia !== "function") return () => {};
  const mql: Partial<MediaQueryList> = window.matchMedia(NARROW_HEADER_QUERY);
  if (typeof mql.addEventListener !== "function") return () => {};
  const listener = mql.addEventListener.bind(mql);
  const unlisten = mql.removeEventListener?.bind(mql);
  listener("change", onStoreChange);
  return () => {
    unlisten?.("change", onStoreChange);
  };
}

function getNarrowHeaderSnapshot(): boolean {
  if (typeof window.matchMedia !== "function") return false;
  const mql: Partial<MediaQueryList> = window.matchMedia(NARROW_HEADER_QUERY);
  return mql.matches ?? false;
}

/** One destination: boarding-pass ticket with a right-side stub; tap to tear open its fares. */
export function CityFlightCard({
  group,
  lang,
  affiliate,
  index = 0,
}: {
  group: CityGroup;
  lang: Language;
  affiliate?: TripComAffiliateConfig | undefined;
  index?: number;
}) {
  const [open, setOpen] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const isNarrow = useSyncExternalStore(
    subscribeNarrowHeader,
    getNarrowHeaderSnapshot,
    () => false,
  );
  const panelId = useId();
  const cardRef = useRef<HTMLDivElement>(null);
  const { cheapest, fares } = group;
  const dest = flightDestinationLabel(cheapest, lang);
  const shown = showAll ? fares : fares.slice(0, COLLAPSED_FARES);
  // Nonstop Fare (ADR 0016): the cheapest 0-stop fare, when the card leads with a connection and it
  // costs at most 20% more (`fares` is price-ascending, so the first match is the cheapest).
  const nonstop =
    cheapest.transfers > 0
      ? fares.find((f) => f.transfers === 0 && f.priceTwd * 5 <= cheapest.priceTwd * 6)
      : undefined;

  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => {
      const card = cardRef.current;
      if (card === null) return;
      const bottomNav = document.querySelector<HTMLElement>("[data-bottom-nav]");
      const navRect = bottomNav?.getBoundingClientRect();
      const navVisible =
        bottomNav !== null &&
        navRect !== undefined &&
        navRect.height > 0 &&
        window.getComputedStyle(bottomNav).display !== "none";
      const viewportBottom = navVisible
        ? Math.max(0, window.innerHeight - navRect.height)
        : window.innerHeight;
      if (card.getBoundingClientRect().bottom > viewportBottom) {
        card.scrollIntoView({ block: "nearest", behavior: scrollBehavior() });
      }
    }, 330);
    return () => {
      window.clearTimeout(timer);
    };
  }, [open]);

  const cityEl = (
    <span className="flight-card-city max-w-full min-w-0 truncate text-[20px] leading-[26px] font-bold text-fl-ink max-[359px]:text-[18px] max-[359px]:leading-[24px]">
      {flightCityLabel(cheapest, lang)}
    </span>
  );
  const routeEl = <BoardingRouteChip item={cheapest} />;
  const carrierEl = (
    <span className="flight-card-carrier max-w-full min-w-0 truncate">
      {airlineLabel(cheapest, lang)}
    </span>
  );
  const stopsEl =
    cheapest.transfers > 0 ? (
      <span className="flight-card-stops shrink-0 font-bold whitespace-nowrap text-[#92400e]">
        {stopsText(cheapest)}
      </span>
    ) : null;
  const countEl = (
    <span className="flight-card-count shrink-0 rounded-full bg-[#f1eeea] px-1.5 text-[11px] leading-[18px] font-semibold whitespace-nowrap text-fl-sub sm:px-2">
      {fareCountText(fares.length)}
    </span>
  );

  return (
    <div
      ref={cardRef}
      style={{ "--n": Math.min(index, 6) } as CSSProperties}
      data-open={open ? "true" : "false"}
      className={`flight-card relative overflow-hidden rounded-[14px] bg-white ${
        open
          ? "shadow-[0_0_0_1px_#c4e3d3,0_1px_2px_rgb(16_60_42/0.05),0_16px_30px_-12px_rgb(4_120_87/0.26)]"
          : "shadow-[0_0_0_1px_#e6efea,0_1px_2px_rgb(16_60_42/0.05),0_10px_22px_-10px_rgb(16_60_42/0.16)]"
      }`}
    >
      <h2 className="m-0">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={() => {
            setOpen((prev) => !prev);
          }}
          className="flight-head grid w-full min-w-0 cursor-pointer grid-cols-[minmax(0,1fr)_minmax(118px,auto)] text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-fl-green"
        >
          <span className="flex min-w-0 items-center gap-2.5 overflow-hidden py-3.5 pr-2 pl-3 max-[359px]:gap-2 max-[359px]:pl-2.5 sm:gap-3 sm:py-4 sm:pr-3 sm:pl-3.5">
            <CountryFlag countryCode={dest.countryCode} className="size-10 shrink-0" />
            <span className="flex min-w-0 flex-1 flex-col gap-1.5 overflow-hidden max-[359px]:gap-1">
              {isNarrow ? (
                <>
                  <span className="flex min-w-0 flex-nowrap items-center overflow-hidden whitespace-nowrap">
                    {cityEl}
                  </span>
                  <span className="flex min-w-0 flex-nowrap items-center gap-1.5 overflow-hidden whitespace-nowrap">
                    {routeEl}
                    {countEl}
                  </span>
                  <span className="flight-card-meta flex min-w-0 flex-nowrap items-center gap-1.5 overflow-hidden text-[13px] leading-[18px] whitespace-nowrap text-fl-sub">
                    {carrierEl}
                    {stopsEl}
                  </span>
                </>
              ) : (
                <>
                  <span className="flex min-w-0 flex-nowrap items-center gap-1.5 overflow-hidden whitespace-nowrap sm:gap-2">
                    {cityEl}
                    {routeEl}
                  </span>
                  <span className="flight-card-meta flex min-w-0 flex-nowrap items-center gap-1.5 overflow-hidden text-[13px] leading-[18px] whitespace-nowrap text-fl-sub sm:gap-2">
                    {carrierEl}
                    {stopsEl}
                    {countEl}
                  </span>
                </>
              )}
            </span>
          </span>
          <span className="flight-stub relative flex flex-col items-end justify-between gap-1.5 border-l-[1.5px] border-dashed border-[#c9dad1] py-3.5 pr-3 pb-[13px] pl-2.5 max-[359px]:pr-2.5 max-[359px]:pl-2 sm:py-4 sm:pr-3.5 sm:pl-3">
            <span
              aria-hidden="true"
              className="pointer-events-none absolute -top-2 -left-2 size-3.5 rounded-full bg-fl-paper"
            />
            <span
              aria-hidden="true"
              className="pointer-events-none absolute -bottom-2 -left-2 size-3.5 rounded-full bg-fl-paper"
            />
            <Price item={cheapest} size="card" />
            <span className="flex w-full items-center justify-end gap-1.5 max-[359px]:gap-1">
              <DealBadge item={cheapest} variant="stamp" />
              <ChevronDown
                aria-hidden="true"
                strokeWidth={2.2}
                className="flight-chev size-[18px] shrink-0 text-fl-muted max-[359px]:size-4"
              />
            </span>
          </span>
        </button>
      </h2>

      {nonstop !== undefined && (
        <FlightBookAnchor
          item={nonstop}
          lang={lang}
          affiliate={affiliate}
          nonstopOnly
          className="-mt-1.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 pr-4 pb-3 pl-[66px] text-[13px] leading-[18px] transition-colors hover:bg-fl-ink/[0.03] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-fl-green"
        >
          <span className="font-bold whitespace-nowrap text-fl-green">
            {t("flights.badge.direct")}
          </span>{" "}
          <span className="font-fl-mono font-semibold whitespace-nowrap text-fl-ink tabular-nums">
            NT${nonstop.priceTwd.toLocaleString("en-US")}
          </span>{" "}
          <DealBadge item={nonstop} size="row" variant="stamp" />
          <ArrowUpRight
            aria-hidden="true"
            className="size-3.5 shrink-0 text-fl-green"
            strokeWidth={2.2}
          />
        </FlightBookAnchor>
      )}

      <div
        id={panelId}
        aria-hidden={!open}
        className={`flight-panel grid ${open ? "grid-rows-[1fr]" : "grid-rows-[0fr]"}`}
      >
        <div className="min-h-0 overflow-hidden">
          <div aria-hidden="true" className="flight-tear relative h-0">
            <span className="flight-notch pointer-events-none absolute -top-2 -left-2 size-3.5 rounded-full bg-fl-paper" />
            <span className="flight-notch pointer-events-none absolute -top-2 -right-2 size-3.5 rounded-full bg-fl-paper" />
          </div>
          <ul className="m-0 list-none py-1">
            {shown.map((fare, fareIndex) => (
              <li
                key={fare.id}
                className={`min-w-0 ${fareIndex > 0 ? "border-t border-dotted border-fl-hair" : ""}`}
              >
                <div
                  style={
                    {
                      "--i": fareIndex,
                      ...(fareIndex >= COLLAPSED_FARES
                        ? { "--extra-i": fareIndex - COLLAPSED_FARES }
                        : {}),
                    } as CSSProperties
                  }
                  className={fareIndex >= COLLAPSED_FARES ? "flight-row-extra" : undefined}
                >
                  <FlightBookAnchor
                    item={fare}
                    lang={lang}
                    affiliate={affiliate}
                    tabIndex={open ? 0 : -1}
                    className="flight-row grid w-full min-w-0 grid-cols-[minmax(0,1fr)_auto_32px] items-start gap-2.5 py-3 pr-3 pl-3.5 text-fl-ink no-underline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-fl-green sm:gap-3 sm:pr-3.5 sm:pl-4"
                  >
                    <span className="flex min-w-0 flex-col gap-[5px]">
                      <span className="fare-row-date flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                        <span className="font-fl-mono text-[14px] leading-[18px] font-semibold tracking-[0.02em] whitespace-nowrap text-fl-ink">
                          {formatFareDates(fare.outDate, fare.inDate)}
                        </span>
                        <span
                          className={`shrink-0 rounded-full px-2 py-px text-[11px] leading-4 font-bold whitespace-nowrap ${
                            fare.transfers === 0
                              ? "bg-fl-tint text-fl-green"
                              : "bg-[#fef3c7] text-[#92400e]"
                          }`}
                        >
                          {stopsText(fare)}
                        </span>
                      </span>
                      <span className="fare-row-detail flex min-w-0 flex-nowrap items-center text-[12.5px] leading-[17px] whitespace-nowrap text-fl-sub">
                        <span className="shrink-0">{flightOriginCityLabel(fare.origin, lang)}</span>
                        <span aria-hidden="true" className="shrink-0 whitespace-pre">
                          {" · "}
                        </span>
                        <span className="min-w-0 truncate">{airlineLabel(fare, lang)}</span>
                      </span>
                    </span>
                    <span className="flex shrink-0 flex-col items-end gap-[3px]">
                      <Price item={fare} size="row" />
                      <DealBadge item={fare} size="row" variant="stamp" />
                    </span>
                    <span
                      aria-hidden="true"
                      className="flight-go flex size-8 shrink-0 items-center justify-center self-center rounded-full border border-[#c9dad1] text-fl-ink"
                    >
                      <ArrowUpRight className="size-3.5" strokeWidth={2.2} />
                    </span>
                  </FlightBookAnchor>
                </div>
              </li>
            ))}
          </ul>
          {fares.length > COLLAPSED_FARES && (
            <button
              type="button"
              aria-expanded={showAll}
              tabIndex={open ? 0 : -1}
              onClick={() => {
                setShowAll((prev) => !prev);
              }}
              className="flex min-h-12 w-full cursor-pointer items-center justify-center gap-1 border-t border-dotted border-fl-hair bg-white text-sm font-bold text-fl-green focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-fl-green"
            >
              {showAll ? t("flights.showLess") : t("flights.showAll", { count: fares.length })}
              {showAll ? (
                <ChevronUp aria-hidden="true" className="size-4" />
              ) : (
                <ChevronDown aria-hidden="true" className="size-4" />
              )}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
