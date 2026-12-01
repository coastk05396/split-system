import {
  filterValidOffers,
  type OffersResponse,
  parseOffersResponse,
  taipeiTodayDate,
} from "@split/shared";
import { useEffect, useState } from "react";
import { useDeps } from "../app/AppProviders.js";

const EMPTY_OFFERS: OffersResponse = {
  date: "",
  updatedAt: null,
  items: [],
};

const TAIPEI_OFFSET_MS = 8 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

function msUntilNextTaipeiMidnight(now: number): number {
  const taipeiMs = now + TAIPEI_OFFSET_MS;
  const msIntoDay = ((taipeiMs % DAY_MS) + DAY_MS) % DAY_MS;
  return Math.max(1000, DAY_MS - msIntoDay + 50);
}

/**
 * Loads today's valid store Offers from `GET /api/v1/offers` without touching React Query's
 * authenticated cache, so public browsing stays isolated from sign-out cleanup.
 * Always filters rendered Offers against current Asia/Taipei time and revalidates on focus,
 * visibility resume, and Taipei midnight rollover.
 */
export function useOffers(): {
  data: OffersResponse;
  today: string;
  isPending: boolean;
  isError: boolean;
} {
  const deps = useDeps();
  const [, setMidnightTick] = useState(0);
  const [state, setState] = useState<{
    data: OffersResponse;
    isPending: boolean;
    isError: boolean;
  }>({
    data: EMPTY_OFFERS,
    isPending: true,
    isError: false,
  });

  useEffect(() => {
    let active = true;
    let inFlight: AbortController | null = null;
    let hasLoaded = false;
    let midnightTimer: number | undefined;

    async function load() {
      inFlight?.abort();
      const controller = new AbortController();
      inFlight = controller;
      const isCancelled = () => !active || controller.signal.aborted;
      try {
        const res = await deps.fetch("/api/v1/offers", { signal: controller.signal });
        if (isCancelled()) return;
        if (!res.ok) {
          if (!hasLoaded) setState({ data: EMPTY_OFFERS, isPending: false, isError: true });
          return;
        }
        const parsed = parseOffersResponse(await res.json());
        if (isCancelled()) return;
        if (parsed === null) {
          if (!hasLoaded) setState({ data: EMPTY_OFFERS, isPending: false, isError: true });
          return;
        }
        hasLoaded = true;
        setState({ data: parsed, isPending: false, isError: false });
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") return;
        if (active && !hasLoaded) {
          setState({ data: EMPTY_OFFERS, isPending: false, isError: true });
        }
      }
    }

    function scheduleMidnight() {
      midnightTimer = window.setTimeout(() => {
        if (!active) return;
        setMidnightTick((n) => n + 1);
        void load();
        scheduleMidnight();
      }, msUntilNextTaipeiMidnight(Date.now()));
    }

    function handleResume() {
      if (!active) return;
      setMidnightTick((n) => n + 1);
      void load();
    }

    function handleVisibility() {
      if (document.visibilityState === "visible") {
        handleResume();
      }
    }

    void load();
    scheduleMidnight();
    window.addEventListener("focus", handleResume);
    document.addEventListener("visibilitychange", handleVisibility);

    return () => {
      active = false;
      inFlight?.abort();
      if (midnightTimer !== undefined) window.clearTimeout(midnightTimer);
      window.removeEventListener("focus", handleResume);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [deps]);

  const today = taipeiTodayDate();
  const validItems = filterValidOffers(state.data.items, today);

  return {
    data: { ...state.data, items: validItems },
    today,
    isPending: state.isPending,
    isError: state.isError,
  };
}
