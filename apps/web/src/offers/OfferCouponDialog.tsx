import { getOfferBrandName, type OfferItem, resizedOfferImageUrl } from "@split/shared";
import * as Dialog from "@radix-ui/react-dialog";
import { Clock, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { getLocale, t } from "../i18n/messages.js";
import { BrandChip } from "./BrandChip.js";
import { formatOfferValidity, offerCategoryLabel } from "./OfferTile.js";

function OfferCouponBody({ offer, today }: { offer: OfferItem; today: string }) {
  const locale = getLocale();
  const [imageBroken, setImageBroken] = useState(false);
  const brandName = getOfferBrandName(offer.brand, locale);
  const categoryLabel = offerCategoryLabel(offer.category);
  const validity = formatOfferValidity(offer, today);
  const largeUrl = resizedOfferImageUrl(offer.imageUrl, 900);
  const showImage = largeUrl !== "" && !imageBroken;

  return (
    <>
      <header className="flex shrink-0 items-center justify-between gap-3 border-b border-fl-hair bg-sprout-50 px-4 py-3 md:rounded-t-3xl md:px-6">
        <div className="flex min-w-0 items-center gap-2">
          <BrandChip brand={offer.brand} />
          <span className="truncate text-sm font-bold text-fl-ink">
            {brandName}
            {categoryLabel !== "" ? ` · ${categoryLabel}` : ""}
          </span>
        </div>
        <Dialog.Close
          aria-label={t("offers.closeDialog")}
          className="inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-full border border-fl-hair bg-white text-fl-ink transition-colors hover:bg-sprout-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fl-green motion-reduce:transition-none"
        >
          <X aria-hidden="true" className="size-5" />
        </Dialog.Close>
      </header>

      <div
        data-testid="offer-dialog-body"
        tabIndex={0}
        role="region"
        aria-label={offer.title}
        className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 py-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fl-green md:px-6 md:py-5"
      >
        <div className="w-full shrink-0 overflow-hidden rounded-2xl border border-fl-hair bg-white p-3">
          {showImage ? (
            <img
              src={largeUrl}
              alt=""
              onError={() => {
                setImageBroken(true);
              }}
              className="block h-auto w-full"
            />
          ) : (
            <div className="flex min-h-48 items-center justify-center py-8">
              <BrandChip brand={offer.brand} size="lg" />
            </div>
          )}
        </div>

        <div className="flex shrink-0 flex-col gap-2">
          <Dialog.Title className="text-[19px] leading-snug font-black text-fl-ink">
            {offer.title}
          </Dialog.Title>
          <div className="flex flex-wrap items-center gap-2">
            {validity.endingSoon ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-[#FFEDD5] px-2.5 py-1 text-xs font-bold text-[#9A3412]">
                <Clock aria-hidden="true" className="size-3.5 shrink-0" />
                <span>{validity.text}</span>
              </span>
            ) : (
              <span className="text-sm font-medium text-ink-muted">{validity.text}</span>
            )}
            {offer.isBogo && (
              <span className="inline-flex items-center rounded-full bg-[#FDE8E6] px-2.5 py-1 text-xs font-bold text-[#A3221D]">
                {t("offers.bogoTag")}
              </span>
            )}
          </div>
        </div>
      </div>
    </>
  );
}

function isCouponHistoryEntry(offerId: string): boolean {
  return (
    typeof window.history.state === "object" &&
    window.history.state !== null &&
    (window.history.state as { offerDialog?: unknown }).offerDialog === offerId
  );
}

function restoreOfferDialogFocus(trigger: HTMLElement | null) {
  if (trigger !== null && trigger.isConnected) {
    trigger.focus();
    return;
  }
  const offersFilterLabel = t("offers.filterLabel");
  const filterGroup = [...document.querySelectorAll<HTMLElement>('[role="group"]')].find(
    (el) => el.getAttribute("aria-label") === offersFilterLabel,
  );
  const activeFilterButton =
    filterGroup?.querySelector<HTMLElement>('button[aria-pressed="true"]') ?? null;
  if (activeFilterButton !== null) {
    activeFilterButton.focus();
    return;
  }

  const landingOffersLabel = t("landing.offers.title");
  const landingOffersSection = [...document.querySelectorAll<HTMLElement>("section")].find(
    (el) => el.getAttribute("aria-label") === landingOffersLabel,
  );
  const landingFallback =
    landingOffersSection?.querySelector<HTMLElement>('a[href="/offers"]') ??
    document.querySelector<HTMLElement>('main a[href="/offers"]');
  landingFallback?.focus();
}

/** Full-screen coupon sheet on phones, centred 560px modal on desktop; Esc, close, scrim and back gesture close it. */
export function OfferCouponDialog({
  offer,
  today,
  returnFocusTo,
  onClose,
}: {
  offer: OfferItem | null;
  today: string;
  returnFocusTo: HTMLElement | null;
  onClose: () => void;
}) {
  const pushedOfferIdRef = useRef<string | null>(null);
  const wasOpenRef = useRef(false);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  const open = offer !== null;
  const offerId = offer?.id ?? null;

  function popCouponHistory() {
    const pushedId = pushedOfferIdRef.current;
    if (pushedId === null) return;
    pushedOfferIdRef.current = null;
    if (isCouponHistoryEntry(pushedId)) {
      window.history.back();
    }
  }

  useEffect(() => {
    if (open) {
      returnFocusRef.current = returnFocusTo;
    } else if (wasOpenRef.current) {
      restoreOfferDialogFocus(returnFocusRef.current);
    }
    wasOpenRef.current = open;
  }, [open, returnFocusTo]);

  useEffect(() => {
    if (!open || offerId === null) {
      popCouponHistory();
      return;
    }
    if (!isCouponHistoryEntry(offerId)) {
      const currentState =
        typeof window.history.state === "object" && window.history.state !== null
          ? (window.history.state as Record<string, unknown>)
          : {};
      window.history.pushState({ ...currentState, offerDialog: offerId }, "");
    }
    pushedOfferIdRef.current = offerId;

    function handlePopState() {
      if (pushedOfferIdRef.current !== offerId) return;
      pushedOfferIdRef.current = null;
      onCloseRef.current();
    }

    window.addEventListener("popstate", handlePopState);
    return () => {
      window.removeEventListener("popstate", handlePopState);
    };
  }, [open, offerId]);

  function handleOpenChange(nextOpen: boolean) {
    if (nextOpen) return;
    popCouponHistory();
    onClose();
  }

  return (
    <Dialog.Root open={open} modal onOpenChange={handleOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay
          data-testid="offer-dialog-scrim"
          className="dialog-overlay offer-dialog-static fixed inset-0 z-40 bg-[#0F1F17]/52 motion-reduce:animate-none"
        />
        <Dialog.Content
          aria-modal="true"
          aria-describedby={undefined}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            restoreOfferDialogFocus(returnFocusRef.current ?? returnFocusTo);
          }}
          className="dialog-content dialog-sheet offer-dialog-static fixed inset-0 z-50 flex flex-col bg-sprout-50 text-fl-ink outline-none motion-reduce:animate-none md:inset-auto md:top-1/2 md:left-1/2 md:max-h-[90dvh] md:w-[calc(100%-2rem)] md:max-w-[560px] md:-translate-x-1/2 md:-translate-y-1/2 md:rounded-3xl md:border md:border-fl-hair md:shadow-2xl"
        >
          {offer !== null && <OfferCouponBody key={offer.id} offer={offer} today={today} />}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
