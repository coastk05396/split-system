import { act, render, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { Fragment, useState, useSyncExternalStore } from "react";
import { Link, MemoryRouter, Route, Routes } from "react-router";
import { afterEach, describe, expect, it } from "vitest";
import { getLocale, setLocale, subscribeLocale } from "../i18n/messages.js";
import { resetFlightIntros, useFlightBoardIntro } from "./ui.js";

function TestLocaleShell({ children }: { children: React.ReactNode }) {
  const locale = useSyncExternalStore(subscribeLocale, getLocale, getLocale);
  return <Fragment key={locale}>{children}</Fragment>;
}

function IntroHarness({ initialReady = true }: { initialReady?: boolean }) {
  const [ready, setReady] = useState(initialReady);
  const [introActive, stopIntro] = useFlightBoardIntro("flights", ready);

  return (
    <div>
      <span>{introActive ? "intro" : "settled"}</span>
      <button
        type="button"
        onClick={() => {
          setReady(true);
        }}
      >
        ready
      </button>
      <button type="button" onClick={stopIntro}>
        stop
      </button>
      <Link to="/groups">leave</Link>
    </div>
  );
}

function renderHarness(initialReady = true) {
  return render(
    <TestLocaleShell>
      <MemoryRouter initialEntries={["/flights"]}>
        <Routes>
          <Route path="/flights" element={<IntroHarness initialReady={initialReady} />} />
          <Route path="/groups" element={<Link to="/flights">return</Link>} />
        </Routes>
      </MemoryRouter>
    </TestLocaleShell>,
  );
}

describe("useFlightBoardIntro", () => {
  afterEach(() => {
    resetFlightIntros();
    setLocale("zh-TW");
  });

  it("stays suppressed across filter and locale changes within one visit, then resets after leaving the route", async () => {
    const user = userEvent.setup();
    renderHarness(false);

    // Waiting for live data does not start or burn the intro
    expect(screen.getByText("settled")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "ready" }));
    expect(screen.getByText("intro")).toBeVisible();

    // Flush the post-commit markTimer before changing locale
    await act(async () => {
      await new Promise((resolve) => {
        window.setTimeout(resolve, 10);
      });
    });

    // Locale change remounts LocaleProvider subtree without resetting the active visit
    act(() => {
      setLocale("en");
    });
    expect(screen.getByText("settled")).toBeVisible();

    act(() => {
      setLocale("zh-TW");
    });
    expect(screen.getByText("settled")).toBeVisible();

    // Explicit filter stop also keeps intro settled within the visit
    await user.click(screen.getByRole("button", { name: "stop" }));
    expect(screen.getByText("settled")).toBeVisible();

    // Navigating away and returning starts a fresh visit that plays the entrance again once ready
    await user.click(screen.getByRole("link", { name: "leave" }));
    await user.click(screen.getByRole("link", { name: "return" }));
    expect(screen.getByText("settled")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "ready" }));
    expect(screen.getByText("intro")).toBeVisible();
  });

  it("replays immediately on return when data is already ready (cached live board)", async () => {
    const user = userEvent.setup();
    renderHarness(true);
    expect(screen.getByText("intro")).toBeVisible();

    await act(async () => {
      await new Promise((resolve) => {
        window.setTimeout(resolve, 10);
      });
    });

    act(() => {
      setLocale("en");
    });
    expect(screen.getByText("settled")).toBeVisible();

    await user.click(screen.getByRole("link", { name: "leave" }));
    await user.click(screen.getByRole("link", { name: "return" }));
    expect(screen.getByText("intro")).toBeVisible();
  });
});
