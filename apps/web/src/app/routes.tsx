import { type ComponentType, lazy, Suspense, useState } from "react";
import {
  Link,
  Navigate,
  Outlet,
  redirect,
  type RouteObject,
  useLocation,
  useSearchParams,
} from "react-router";
import { useAuth } from "../auth/AuthProvider.js";
import { PublicHeader } from "../flights/PublicHeader.js";
import { RouteError } from "./RouteError.js";
import { Loading } from "../groups/ui.js";
import { t } from "../i18n/messages.js";
import { AppShell } from "../shell/AppShell.js";
import { HomePage } from "../pages/HomePage.js";
import { NotFoundPage } from "../pages/NotFoundPage.js";
import { Splash } from "../shell/Splash.js";
import { TRIP_ENABLED } from "../trip/enabled.js";

const LandingPage = lazy(() =>
  import("../pages/LandingPage.js").then((m) => ({ default: m.LandingPage })),
);
const FlightsPage = lazy(() =>
  import("../pages/FlightsPage.js").then((m) => ({ default: m.FlightsPage })),
);
const OffersPage = lazy(() =>
  import("../pages/OffersPage.js").then((m) => ({ default: m.OffersPage })),
);
const SignInPage = lazy(() =>
  import("../pages/SignInPage.js").then((m) => ({ default: m.SignInPage })),
);
const MergePage = lazy(() =>
  import("../pages/MergePage.js").then((m) => ({ default: m.MergePage })),
);

/** Trip pages while the Trip module is under maintenance: back to the Group. */
function tripOnly({ params }: { params: { id?: string } }) {
  return TRIP_ENABLED ? null : redirect(`/groups/${params.id ?? ""}`);
}

/** Where to go after sign-in: only same-site paths, never another origin. */
export function safeNext(next: string | null): string {
  if (next === null || !next.startsWith("/") || next.startsWith("//")) return "/";
  try {
    return new URL(next, location.origin).origin === location.origin ? next : "/";
  } catch {
    return "/";
  }
}

/** Signed in: the app. Signed out: the landing page at `/`, sign-in everywhere else. */
function Gate() {
  const { state } = useAuth();
  const location = useLocation();
  if (state.status === "loading") return <Splash />;
  if (state.status === "signedOut") {
    // A chosen sign-out anywhere returns to the landing page, not to sign-in.
    if (state.byChoice === true && location.pathname !== "/") return <Navigate to="/" replace />;
    if (location.pathname === "/") {
      return (
        <Suspense fallback={<Splash />}>
          <LandingPage />
        </Suspense>
      );
    }
    const next = encodeURIComponent(location.pathname + location.search);
    return <Navigate to={`/sign-in?next=${next}`} replace />;
  }
  return (
    <AppShell>
      <Suspense fallback={<Loading />}>
        <Outlet />
      </Suspense>
    </AppShell>
  );
}

function SignInRoute() {
  const { state } = useAuth();
  const [params] = useSearchParams();
  if (state.status === "loading") return <Splash />;
  if (state.status === "signedIn") return <Navigate to={safeNext(params.get("next"))} replace />;
  return (
    <Suspense fallback={<Splash />}>
      <SignInPage />
    </Suspense>
  );
}

function MergeFrame({ signedIn }: { signedIn: boolean }) {
  // Latch the outer chrome on arrival so confirming on the Link-code path does not swap
  // wrappers and unmount MergePage while it displays partial-merge status.
  const [withShell] = useState(signedIn);
  const content = (
    <Suspense fallback={<Loading />}>
      <MergePage />
    </Suspense>
  );
  if (withShell) return <AppShell>{content}</AppShell>;
  return <main className="mx-auto w-full max-w-5xl px-5 pt-6 md:px-12 md:pt-12">{content}</main>;
}

function MergeRoute() {
  const { state } = useAuth();
  if (state.status === "loading") return <Splash />;
  return <MergeFrame signedIn={state.status === "signedIn"} />;
}

function FlightsRoute() {
  const { state } = useAuth();
  if (state.status === "loading") return <Splash />;
  const content = (
    <Suspense fallback={<Loading />}>
      <FlightsPage standalone={state.status !== "signedIn"} />
    </Suspense>
  );
  if (state.status === "signedIn") {
    return <AppShell>{content}</AppShell>;
  }
  return (
    <div className="flights-paper flex min-h-dvh flex-col">
      <PublicHeader flightsTitle />
      <main className="mx-auto w-full min-w-0 max-w-5xl flex-1 px-5 pt-2 md:px-10 md:pt-4">
        {content}
      </main>
      <footer className="border-t border-sprout-900/10">
        <div className="mx-auto flex max-w-6xl flex-col gap-3 px-5 py-6 text-xs text-ink-muted md:flex-row md:items-center md:justify-between md:px-10">
          <span className="flex gap-4">
            <Link to="/terms" className="hover:text-sprout-900">
              {t("signIn.terms")}
            </Link>
            <Link to="/privacy" className="hover:text-sprout-900">
              {t("signIn.privacy")}
            </Link>
          </span>
        </div>
      </footer>
    </div>
  );
}

function OffersRoute() {
  const { state } = useAuth();
  if (state.status === "loading") return <Splash />;
  const content = (
    <Suspense fallback={<Loading />}>
      <OffersPage />
    </Suspense>
  );
  if (state.status === "signedIn") {
    return <AppShell>{content}</AppShell>;
  }
  return (
    <div className="flex min-h-dvh flex-col bg-sprout-50">
      <PublicHeader />
      <main className="mx-auto w-full min-w-0 max-w-5xl flex-1 px-5 pt-3 md:px-10 md:pt-6">
        {content}
      </main>
      <footer className="border-t border-sprout-900/10">
        <div className="mx-auto flex max-w-6xl flex-col gap-3 px-5 py-6 text-xs text-ink-muted md:flex-row md:items-center md:justify-between md:px-10">
          <span className="flex gap-4">
            <Link to="/terms" className="hover:text-sprout-900">
              {t("signIn.terms")}
            </Link>
            <Link to="/privacy" className="hover:text-sprout-900">
              {t("signIn.privacy")}
            </Link>
          </span>
        </div>
      </footer>
    </div>
  );
}

function page<K extends string>(load: () => Promise<Record<K, ComponentType>>, name: K) {
  return async () => ({ Component: (await load())[name] });
}

export const routes: RouteObject[] = [
  {
    path: "/landing",
    lazy: page(() => import("../pages/LandingPage.js"), "LandingPage"),
    ErrorBoundary: RouteError,
  },
  { path: "/flights", Component: FlightsRoute, ErrorBoundary: RouteError },
  { path: "/offers", Component: OffersRoute, ErrorBoundary: RouteError },
  { path: "/stats", loader: () => redirect("/offers") },
  { path: "/sign-in", Component: SignInRoute, ErrorBoundary: RouteError },
  // Opened in the phone's own browser from LINE, so it must work signed out.
  {
    path: "/link",
    lazy: page(() => import("../pages/LinkPage.js"), "LinkPage"),
    ErrorBoundary: RouteError,
  },
  // Where Google's account chooser sends the page back: signed out or in, so it is public.
  {
    path: "/google-return",
    lazy: page(() => import("../pages/GoogleReturnPage.js"), "GoogleReturnPage"),
    ErrorBoundary: RouteError,
  },
  { path: "/merge", Component: MergeRoute, ErrorBoundary: RouteError },
  // Policy pages are public: linked from sign-in, readable signed in or out.
  {
    path: "/privacy",
    lazy: page(() => import("../pages/LegalPage.js"), "PrivacyPage"),
    ErrorBoundary: RouteError,
  },
  {
    path: "/terms",
    lazy: page(() => import("../pages/LegalPage.js"), "TermsPage"),
    ErrorBoundary: RouteError,
  },
  {
    path: "/",
    Component: Gate,
    ErrorBoundary: RouteError,
    children: [
      { index: true, Component: HomePage },
      { path: "groups", lazy: page(() => import("../pages/GroupsPage.js"), "GroupsPage") },
      { path: "groups/new", lazy: page(() => import("../pages/NewGroupPage.js"), "NewGroupPage") },
      { path: "groups/:id", lazy: page(() => import("../pages/GroupPage.js"), "GroupPage") },
      {
        path: "groups/:id/members",
        lazy: page(() => import("../pages/MembersPage.js"), "MembersPage"),
      },
      {
        path: "groups/:id/invite",
        loader: ({ params }) => redirect(`/groups/${params.id ?? ""}/members`),
      },
      {
        path: "groups/:id/expenses/new",
        lazy: page(() => import("../pages/NewExpensePage.js"), "NewExpensePage"),
      },
      {
        path: "groups/:id/expenses/:eid",
        lazy: page(() => import("../pages/ExpenseDetailPage.js"), "ExpenseDetailPage"),
      },
      {
        path: "groups/:id/expenses/:eid/edit",
        lazy: page(() => import("../pages/EditExpensePage.js"), "EditExpensePage"),
      },
      {
        path: "groups/:id/trip",
        loader: tripOnly,
        lazy: page(() => import("../pages/TripSettingsPage.js"), "TripSettingsPage"),
      },
      {
        path: "groups/:id/stops/new",
        loader: tripOnly,
        lazy: page(() => import("../pages/StopPage.js"), "NewStopPage"),
      },
      {
        path: "groups/:id/stops/:sid",
        loader: tripOnly,
        lazy: page(() => import("../pages/StopPage.js"), "EditStopPage"),
      },
      { path: "join/:token", lazy: page(() => import("../pages/JoinPage.js"), "JoinPage") },
      { path: "new", lazy: page(() => import("../pages/NewEntryPage.js"), "NewEntryPage") },
      { path: "settings", lazy: page(() => import("../pages/SettingsPage.js"), "SettingsPage") },
    ],
  },
  { path: "*", Component: NotFoundPage },
];
