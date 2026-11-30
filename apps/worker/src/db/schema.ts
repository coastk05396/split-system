/**
 * D1 schema (Release 2): Retained tables and read models for the Group Ledger architecture.
 * Legacy tables (groups, members, expenses, expense_payers, expense_splits, settlements, stops)
 * have been dropped in migration 0008. Group authority lives exclusively in GroupLedger Durable Objects.
 */
import {
  CURRENCY_CODES,
  DEAL_TAGS,
  FLIGHT_ORIGINS,
  LANGUAGES,
  MEMBER_ROLES,
  MEMBER_STATUSES,
  PROVIDERS,
  SETTLEMENT_STATUSES,
} from "@split/shared";
import { type SQL, sql } from "drizzle-orm";
import {
  type AnySQLiteColumn,
  check,
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

export { MEMBER_ROLES, MEMBER_STATUSES, PROVIDERS, SETTLEMENT_STATUSES };
export const SPLIT_TYPES = ["equal", "exact", "shares"] as const;

/** `column IN ('a', 'b')` for a fixed list of literals. */
function oneOf(column: AnySQLiteColumn, values: readonly string[]): SQL {
  return sql`${column} IN (${sql.raw(values.map((v) => `'${v}'`).join(", "))})`;
}

const currency = (name: string) => text(name, { enum: CURRENCY_CODES });

export const users = sqliteTable(
  "users",
  {
    id: text("id").primaryKey(),
    displayName: text("display_name").notNull(),
    pictureUrl: text("picture_url"),
    /** The provider of the latest sign-in, whose name and picture the profile shows. */
    lastProvider: text("last_provider", { enum: PROVIDERS }),
    preferredCurrency: currency("preferred_currency").notNull().default("TWD"),
    language: text("language", { enum: LANGUAGES }).notNull().default("zh-TW"),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (t) => [
    check("users_preferred_currency_check", oneOf(t.preferredCurrency, CURRENCY_CODES)),
    check("users_language_check", oneOf(t.language, LANGUAGES)),
  ],
);

export const identities = sqliteTable(
  "identities",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    provider: text("provider", { enum: PROVIDERS }).notNull(),
    providerSub: text("provider_sub").notNull(),
    /** Only Google shares a verified email; LINE never does. */
    email: text("email"),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [
    uniqueIndex("identities_provider_sub_unique").on(t.provider, t.providerSub),
    uniqueIndex("identities_user_provider_unique").on(t.userId, t.provider),
    check("identities_provider_check", oneOf(t.provider, PROVIDERS)),
  ],
);

export const sessions = sqliteTable("sessions", {
  id: text("id").primaryKey(),
  userId: text("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  refreshTokenHash: text("refresh_token_hash").notNull().unique(),
  /** The Identity this session signed in with; null for sessions made before it was recorded. */
  provider: text("provider", { enum: PROVIDERS }),
  userAgent: text("user_agent"),
  expiresAt: integer("expires_at").notNull(),
  createdAt: integer("created_at").notNull(),
});

/** One-time code that lets a signed-in User attach a Google Identity from an outside browser. */
export const linkCodes = sqliteTable("link_codes", {
  codeHash: text("code_hash").primaryKey(),
  userId: text("user_id")
    .notNull()
    .unique()
    .references(() => users.id, { onDelete: "cascade" }),
  expiresAt: integer("expires_at").notNull(),
});

/** Short-lived, single-use pending Merge bound to the confirming Session. */
export const pendingMerges = sqliteTable(
  "pending_merges",
  {
    id: text("id").primaryKey(),
    keptUserId: text("kept_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    otherUserId: text("other_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    sessionId: text("session_id")
      .notNull()
      .references(() => sessions.id, { onDelete: "cascade" }),
    path: text("path", { enum: ["linkCode", "settings"] }).notNull(),
    otherProvider: text("other_provider", { enum: PROVIDERS }).notNull(),
    otherEmail: text("other_email"),
    expiresAt: integer("expires_at").notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [index("pending_merges_expires_idx").on(t.expiresAt)],
);

/** Durable per-Group Merge cleanup tasks pushed to each GroupLedger DO. */
export const mergeCleanups = sqliteTable(
  "merge_cleanups",
  {
    keptUserId: text("kept_user_id").notNull(),
    otherUserId: text("other_user_id").notNull(),
    groupId: text("group_id").notNull(),
    nextRetryAt: integer("next_retry_at").notNull(),
    pendingReservationAt: integer("pending_reservation_at"),
  },
  (t) => [
    primaryKey({ columns: [t.otherUserId, t.groupId] }),
    index("merge_cleanups_group_idx").on(t.groupId),
    index("merge_cleanups_retry_idx").on(t.nextRetryAt),
  ],
);

/** Invite token lookup (retained). */
export const invites = sqliteTable("invites", {
  id: text("id").primaryKey(),
  groupId: text("group_id").notNull(),
  token: text("token").notNull().unique(),
  expiresAt: integer("expires_at").notNull(),
  createdAt: integer("created_at").notNull(),
});

/** Durable Settlement ID to Group lookup (retained). */
export const settlementRoutes = sqliteTable(
  "settlement_routes",
  {
    settlementId: text("settlement_id").primaryKey(),
    groupId: text("group_id").notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [index("settlement_routes_group_id_idx").on(t.groupId)],
);

/** Reference exchange rates. */
export const fxRates = sqliteTable(
  "fx_rates",
  {
    rateDate: text("rate_date").notNull(),
    baseCurrency: currency("base_currency").notNull(),
    quoteCurrency: currency("quote_currency").notNull(),
    rateScaled: integer("rate_scaled").notNull(),
    publishedDate: text("published_date"),
    fetchedAt: integer("fetched_at").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.rateDate, t.baseCurrency, t.quoteCurrency] }),
    check("fx_rates_rate_check", sql`${t.rateScaled} > 0`),
  ],
);

/** Per-User write counters behind signed-in rate limits (decision 27). */
export const rateCounters = sqliteTable(
  "rate_counters",
  {
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    routeGroup: text("route_group").notNull(),
    windowStart: integer("window_start").notNull(),
    count: integer("count").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.userId, t.routeGroup, t.windowStart] })],
);

/** Group Directory read model (decision 16). */
export const groupDirectory = sqliteTable("group_directory", {
  groupId: text("group_id").primaryKey(),
  name: text("name").notNull(),
  settlementCurrency: text("settlement_currency", { enum: CURRENCY_CODES }).notNull(),
  isTrip: integer("is_trip").notNull().default(0),
  tripDestination: text("trip_destination"),
  tripStartDate: text("trip_start_date"),
  tripEndDate: text("trip_end_date"),
  tripNotes: text("trip_notes"),
  settlementCurrencyLocked: integer("settlement_currency_locked").notNull().default(0),
  memberCount: integer("member_count").notNull().default(1),
  memberPreview: text("member_preview").notNull().default("[]"),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
  rev: integer("rev").notNull().default(0),
  deleted: integer("deleted").notNull().default(0),
  membershipReprojected: integer("membership_reprojected").notNull().default(0),
  membershipBackfillRetryAt: integer("membership_backfill_retry_at").notNull().default(0),
});

/** Group Member Summary read model (decision 16). */
export const groupMemberSummary = sqliteTable(
  "group_member_summary",
  {
    userId: text("user_id").notNull(),
    groupId: text("group_id").notNull(),
    memberId: text("member_id").notNull(),
    role: text("role", { enum: MEMBER_ROLES }).notNull(),
    netBalance: integer("net_balance").notNull().default(0),
    rev: integer("rev").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.userId, t.groupId] })],
);

/** Group Reservations for membership reservation & account deletion guard (decision 16). */
export const groupReservations = sqliteTable(
  "group_reservations",
  {
    userId: text("user_id").notNull(),
    groupId: text("group_id").notNull(),
    status: text("status", { enum: ["pending", "active"] })
      .notNull()
      .default("pending"),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.groupId] })],
);

/** Ledger-maintained membership index (active and Former Members) for Merge discovery. */
export const groupMemberships = sqliteTable(
  "group_memberships",
  {
    userId: text("user_id").notNull(),
    groupId: text("group_id").notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.groupId] })],
);

/** Daily round-trip flight fares departing Taiwan. */
export const dailyFlights = sqliteTable(
  "daily_flights",
  {
    id: text("id").primaryKey(),
    digestDate: text("digest_date").notNull(),
    origin: text("origin", { enum: FLIGHT_ORIGINS }).notNull(),
    destination: text("destination").notNull(),
    outDate: text("out_date").notNull(),
    inDate: text("in_date").notNull(),
    priceTwd: integer("price_twd").notNull(),
    discountPct: integer("discount_pct").notNull(),
    tag: text("tag", { enum: DEAL_TAGS }).notNull(),
    airlinesJson: text("airlines_json").notNull(),
    transfers: integer("transfers").notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [index("daily_flights_digest_price_idx").on(t.digestDate, t.priceTwd)],
);

/** Single row (id 1): the last daily run that discovered fares and completed, even with zero admissible fares. */
export const dailyFlightsRuns = sqliteTable("daily_flights_runs", {
  id: integer("id").primaryKey(),
  digestDate: text("digest_date").notNull(),
  completedAt: integer("completed_at").notNull(),
});

/** Google Flights `typical_price_range` per Route, reused for 30 days (ADR 0013). */
export const flightBaselines = sqliteTable(
  "flight_baselines",
  {
    origin: text("origin", { enum: FLIGHT_ORIGINS }).notNull(),
    destination: text("destination").notNull(),
    typicalLowTwd: integer("typical_low_twd").notNull(),
    typicalHighTwd: integer("typical_high_twd").notNull(),
    fetchedAt: integer("fetched_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.origin, t.destination] })],
);

/** Daily store promotions from coupondm (ADR 0019). */
export const offers = sqliteTable(
  "offers",
  {
    postId: integer("post_id").primaryKey(),
    brand: text("brand").notNull(),
    category: text("category").notNull().default(""),
    title: text("title").notNull(),
    startDate: text("start_date").notNull(),
    endDate: text("end_date").notNull(),
    isBogo: integer("is_bogo").notNull().default(0),
    imageUrl: text("image_url").notNull().default(""),
    runDate: text("run_date").notNull(),
  },
  (t) => [index("offers_dates_idx").on(t.startDate, t.endDate)],
);

/** Single row (id 1): the last Offers refresh run that completed at least one category. */
export const offersRuns = sqliteTable("offers_runs", {
  id: integer("id").primaryKey(),
  runDate: text("run_date").notNull(),
  completedAt: integer("completed_at").notNull(),
});
