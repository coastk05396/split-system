import { type OffersResponse, parseOffersResponse } from "@split/shared";
import { useEffect, useState } from "react";
import { useDeps } from "../app/AppProviders.js";

const EMPTY_OFFERS: OffersResponse = {
  date: "",
  updatedAt: null,
  items: [],
};

/**
 * Loads today's valid store Offers from `GET /api/v1/offers` without touching React Query's
 * authenticated cache, so public browsing stays isolated from sign-out cleanup.
 */
export function useOffers(): { data: OffersResponse; isPending: boolean; isError: boolean } {
  const deps = useDeps();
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
    const controller = new AbortController();
    let active = true;

    async function load() {
      try {
        const res = await deps.fetch("/api/v1/offers", { signal: controller.signal });
        if (!res.ok) {
          if (active) setState({ data: EMPTY_OFFERS, isPending: false, isError: true });
          return;
        }
        const parsed = parseOffersResponse(await res.json());
        if (!active) return;
        if (parsed === null) {
          setState({ data: EMPTY_OFFERS, isPending: false, isError: true });
          return;
        }
        setState({ data: parsed, isPending: false, isError: false });
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") return;
        if (active) setState({ data: EMPTY_OFFERS, isPending: false, isError: true });
      }
    }

    void load();
    return () => {
      active = false;
      controller.abort();
    };
  }, [deps]);

  return state;
}
