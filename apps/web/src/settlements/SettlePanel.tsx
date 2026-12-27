import {
  canConfirmSettlement,
  canUndoSettlement,
  type CurrencyCode,
  formatAmount,
  type Group,
  maxPayable,
  type PlannedPayment,
  type Settlement,
} from "@split/shared";
import { createContext, type ReactNode, useContext, useEffect, useRef, useState } from "react";
import * as Menu from "@radix-ui/react-dropdown-menu";
import { ArrowRight, ChevronDown, Copy, MessageCircle, Send } from "lucide-react";
import {
  AvatarTip,
  card,
  failureMessage,
  LoadError,
  Loading,
  secondaryButton,
} from "../groups/ui.js";
import { type MessageId, t } from "../i18n/messages.js";
import { dateHeading, memberPictures } from "../expenses/ExpenseList.js";
import { localName } from "../i18n/format.js";
import { useMembers } from "../groups/api.js";
import { useIsUpdating } from "../groups/cache-persistence.js";
import { lineShareLink, useLinePickerAvailability, useLineShare } from "../platform/line-share.js";
import { CountUp } from "../shell/CountUp.js";
import { SproutMascot, Sparkles } from "../shell/SproutMascot.js";
import { useBalances, useRecordSettlement, useSettlementAction, useSettlements } from "./api.js";
import { BalanceChart, type BalanceRow } from "./BalanceChart.js";
import { ConfirmSettlementDialog } from "./ConfirmSettlementDialog.js";
import {
  buildSettleCard,
  buildSettledCard,
  settledFlexMessage,
  settleShareContent,
  settleText,
} from "./settle-card.js";
import { usePaymentPlan } from "./use-payment-plan.js";

import { SettledStamp } from "./SettledStamp.js";

/** Each Member's picture by id, for the avatars deep inside the payment cards. */
const PictureContext = createContext<(id: string) => string | null>(() => null);

/** How many past Settlements show at first, and how many more each 查看更多 adds. */
const HISTORY_STEP = 5;

/**
 * Screen 5 as amended (decisions 12, 17, 23): my Balance, the Payment plan with its honest
 * label, per-payment confirm actions (確認付款 for the payer, 確認收款 for the receiver or an
 * Admin) and the Settlement history with undo and the 已撤銷 line. Everything is in the Group's
 * Settlement currency, and the Payment plan always matches the confirmed Balances.
 */
export function SettlePanel({ group }: { group: Group }) {
  const balances = useBalances(group.id);
  const settlements = useSettlements(group.id);
  const isUpdating = useIsUpdating(["groups", group.id, "balances"]);
  const plan = usePaymentPlan(
    balances.data?.balances.map((b) => ({ memberId: b.memberId, amountMinor: b.balance })),
  );
  const action = useSettlementAction(group.id);
  // Whether there was anything to settle while this screen was open: only then is "all settled"
  // news worth a ring, rather than the calm state of a group that never owed anything.
  const [sawWork, setSawWork] = useState(false);
  const members = useMembers(group.id);
  const [shareNotice, setShareNotice] = useState<{ text: string; isError: boolean } | null>(null);
  const [toastNotice, setToastNotice] = useState<{ text: string; isError: boolean } | null>(null);
  const [toastLeaving, setToastLeaving] = useState(false);

  useEffect(() => {
    if (!toastNotice) return;
    setToastLeaving(false);
    const leaveTimer = window.setTimeout(() => {
      setToastLeaving(true);
    }, 3820);
    const clearTimer = window.setTimeout(() => {
      setToastNotice(null);
      setToastLeaving(false);
    }, 4000);
    return () => {
      window.clearTimeout(leaveTimer);
      window.clearTimeout(clearTimer);
    };
  }, [toastNotice]);

  if (balances.isError) {
    return <LoadError error={balances.error} onRetry={() => void balances.refetch()} />;
  }
  if (settlements.isError) {
    return <LoadError error={settlements.error} onRetry={() => void settlements.refetch()} />;
  }
  if (balances.isPending || settlements.isPending) return <Loading />;

  const currency = balances.data.settlementCurrency;
  const rows = new Map(balances.data.balances.map((b) => [b.memberId, b]));
  const nameOf = (id: string) => localName(rows.get(id)?.displayName ?? "?");
  const mine = rows.get(group.me.memberId)?.balance ?? 0;
  const all = settlements.data.pages.flatMap((p) => p.settlements);
  const history = all.filter((s) => s.status !== "pending");
  const planned = plan.status === "ready" ? plan.plan.payments : [];
  // Show the full Group Payment plan so it always sums to the Balance chart above; payments
  // involving me sort first, followed by payments between other Members.
  const orderedPlan = [
    ...planned.filter((p) => involvesMe(group, p)),
    ...planned.filter((p) => !involvesMe(group, p)),
  ];
  if (!sawWork && (mine !== 0 || orderedPlan.length > 0)) setSawWork(true);

  return (
    <PictureContext value={memberPictures(members.data)}>
      <div className="flex flex-col gap-4 text-ink">
        <BalanceChart
          rows={balances.data.balances}
          myMemberId={group.me.memberId}
          currency={currency}
          pictureOf={memberPictures(members.data)}
          updating={isUpdating}
        />

        {action.isError && (
          <p role="alert" className="text-red-700">
            {failureMessage(action.error)}
          </p>
        )}

        <section className="settle-stagger-2 flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="mr-auto flex items-baseline gap-2">
              <h2 className="text-lg font-bold">{t("settle.planTitle")}</h2>
              {plan.status === "ready" && orderedPlan.length > 0 && (
                <span className="text-xs font-normal text-ink-muted">
                  {t("settle.smartPlan", { count: orderedPlan.length })}
                </span>
              )}
            </div>
            {/* Only an approximate plan says so; the fewest-payments one needs no label. */}
            {plan.status === "ready" &&
              plan.plan.payments.length > 0 &&
              plan.plan.method !== "exact" && (
                <span className="rounded-full bg-peach px-3 py-1 text-xs font-bold text-sprout-700">
                  {t("settle.label.greedy", { count: plan.plan.maxPayments })}
                </span>
              )}
            {plan.status === "ready" && orderedPlan.length > 0 && (
              <SettleNotifyActions
                group={group}
                payments={orderedPlan}
                currency={currency}
                nameOf={nameOf}
                onNotice={(text, isError = false) => {
                  setShareNotice({ text, isError });
                }}
              />
            )}
          </div>
          {shareNotice !== null && (
            <p
              role={shareNotice.isError ? "alert" : "status"}
              className={`text-right text-xs font-bold ${shareNotice.isError ? "text-red-700" : "text-sprout-700"}`}
            >
              {shareNotice.text}
            </p>
          )}
          {plan.status === "computing" && <Loading />}
          {plan.status === "failed" && (
            <p role="alert" className="text-red-700">
              {t("settle.planFailed")}
            </p>
          )}
          {plan.status === "ready" &&
            (orderedPlan.length === 0 ? (
              <SettledMessage celebrate={sawWork} />
            ) : (
              <ul aria-label={t("settle.planTitle")} className="flex flex-col gap-2">
                {orderedPlan.map((p) => (
                  <li key={`${p.fromMemberId}-${p.toMemberId}`} className={paymentCard()}>
                    <PlannedRow
                      group={group}
                      payment={p}
                      rows={rows}
                      currency={currency}
                      updating={isUpdating}
                      onToast={(text, isError = false) => {
                        setToastNotice({ text, isError });
                      }}
                    />
                  </li>
                ))}
              </ul>
            ))}
        </section>

        {history.length > 0 && (
          <SettlementHistory
            group={group}
            history={history}
            nameOf={nameOf}
            currency={currency}
            undoDisabled={action.isPending}
            onUndo={(settlementId) => {
              action.mutate({ kind: "undo", settlementId });
            }}
            more={
              settlements.hasNextPage ? (
                <button
                  type="button"
                  className={`${secondaryButton} py-3`}
                  disabled={settlements.isFetchingNextPage}
                  onClick={() => void settlements.fetchNextPage()}
                >
                  {t("expense.more")}
                </button>
              ) : null
            }
          />
        )}
        {toastNotice !== null && (
          <div
            role={toastNotice.isError ? "alert" : "status"}
            className={`saved-toast ${toastLeaving ? "is-leaving" : ""} fixed inset-x-0 bottom-24 z-40 mx-auto flex w-fit max-w-[calc(100%-2rem)] items-center gap-3 rounded-full ${toastNotice.isError ? "bg-red-700" : "bg-sprout-900"} px-5 py-3 text-sm font-bold text-white shadow-lg md:bottom-8`}
          >
            {toastNotice.text}
          </div>
        )}
      </div>
    </PictureContext>
  );
}

function SettleNotifyActions({
  group,
  payments,
  currency,
  nameOf,
  onNotice,
}: {
  group: Group;
  payments: readonly PlannedPayment[];
  currency: CurrencyCode;
  nameOf: (id: string) => string;
  onNotice: (text: string, isError?: boolean) => void;
}) {
  const sharing = useLineShare(true);
  const pickerAvailable = useLinePickerAvailability();
  const [busy, setBusy] = useState(false);
  const prepare = () => paymentPlanShare(sharing, payments, group, currency, nameOf);
  const paymentText = () => settleText(buildSettleCard(payments, group, currency, nameOf));
  const itemClass =
    "press-pill flex cursor-pointer items-center gap-2 rounded-xl px-3 py-2 text-left text-xs font-bold text-ink outline-none data-[highlighted]:bg-sprout-100 data-[disabled]:opacity-60";
  const shareLabel = (
    <>
      <MessageCircle aria-hidden="true" className="size-3.5 text-sprout-600" />
      {t("settleShare.shareLine")}
    </>
  );

  async function sendToChat() {
    if (busy) return;
    setBusy(true);
    try {
      await sharing.post((await prepare()).lineMessages);
      onNotice(t("settleShare.sentToChat"));
    } catch {
      onNotice(t("settleShare.chatFailed"), true);
    } finally {
      setBusy(false);
    }
  }

  async function shareLine() {
    if (busy) return;
    setBusy(true);
    try {
      const sent = await sharing.share(await prepare(), "settlement", { nativePickerOnly: true });
      if (sent) onNotice(t("settleShare.sharedLine"));
    } catch {
      onNotice(t("settleShare.pickerFailed"), true);
    } finally {
      setBusy(false);
    }
  }

  async function copyPaymentText() {
    try {
      await navigator.clipboard.writeText(paymentText());
      onNotice(t("settleShare.copied"));
    } catch (error) {
      onNotice(failureMessage(error), true);
    }
  }

  return (
    <Menu.Root>
      <Menu.Trigger
        disabled={busy}
        className="press-pill flex items-center gap-1.5 rounded-full border border-sprout-200 bg-peach px-3.5 py-1.5 text-xs font-bold text-sprout-700 shadow-2xs hover:border-sprout-500 disabled:opacity-60 cursor-pointer"
      >
        <MessageCircle aria-hidden="true" className="size-3.5 text-sprout-700" />
        <span>{t("settleShare.menuTrigger")}</span>
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content
          align="end"
          sideOffset={6}
          className="menu-content glass-dialog surface-card z-20 flex w-40 flex-col gap-1 rounded-2xl border border-sprout-200/90 bg-white/95 p-1.5 shadow-lg"
        >
          {sharing.chatAvailable && (
            <Menu.Item onSelect={() => void sendToChat()} className={itemClass}>
              <Send aria-hidden="true" className="size-3.5 text-sprout-600" />
              {t("settleShare.sendToChat")}
            </Menu.Item>
          )}
          {pickerAvailable !== false ? (
            <Menu.Item
              disabled={pickerAvailable === null}
              onSelect={() => void shareLine()}
              className={itemClass}
            >
              {shareLabel}
            </Menu.Item>
          ) : (
            <Menu.Item asChild className={itemClass}>
              <a href={lineShareLink(paymentText())}>{shareLabel}</a>
            </Menu.Item>
          )}
          <Menu.Item onSelect={() => void copyPaymentText()} className={itemClass}>
            <Copy aria-hidden="true" className="size-3.5 text-sprout-600" />
            {t("settleShare.copyMessage")}
          </Menu.Item>
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  );
}

function SettledMessage({ celebrate }: { celebrate: boolean }) {
  return (
    <div className="relative overflow-hidden flex flex-col items-center justify-center gap-2 rounded-[1.75rem] bg-sprout-150 px-4 py-6 font-bold text-sprout-700">
      {celebrate && (
        <div aria-hidden="true" className="pointer-events-none absolute inset-0">
          <span className="leaf-particle p1" />
          <span className="leaf-particle p2" />
          <span className="leaf-particle p3" />
          <span className="leaf-particle p4" />
          <span className="leaf-particle p5" />
          <span className="leaf-particle p6" />
        </div>
      )}
      <span aria-hidden="true" className="relative inline-flex">
        {celebrate && (
          <span className="settle-ring absolute inset-2 rounded-full border-2 border-sprout-500" />
        )}
        <span className={`relative inline-flex ${celebrate ? "settle-pop" : ""}`}>
          <Sparkles>
            <SproutMascot className="size-24" mood="cheer" />
          </Sparkles>
        </span>
      </span>
      <SettledStamp />
      <p>{t("settle.allSettled")}</p>
    </div>
  );
}

const pad = (n: number) => String(n).padStart(2, "0");

/** When it happened: confirmed, undone or cancelled at; the day it was made as a last resort. */
function eventAt(s: Settlement): Date {
  const at =
    s.status === "confirmed"
      ? (s.confirmedAt ?? s.createdAt)
      : s.status === "undone"
        ? (s.undoneAt ?? s.updatedAt)
        : s.status === "cancelled"
          ? s.updatedAt
          : s.createdAt;
  return new Date(at);
}

function dayOf(s: Settlement): string {
  const d = eventAt(s);
  return `${String(d.getFullYear())}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function timeOf(s: Settlement): string {
  const d = eventAt(s);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** One past Settlement on a single line: who paid whom, the amount, and what may be done. */
function HistoryRow({
  settlement: s,
  group,
  nameOf,
  currency,
  dropped,
  undoDisabled,
  onUndo,
}: {
  settlement: Settlement;
  group: Group;
  nameOf: (id: string) => string;
  currency: CurrencyCode;
  dropped: boolean;
  undoDisabled: boolean;
  onUndo: (id: string) => void;
}) {
  const me = group.me.memberId;
  const payer = nameOf(s.payerMemberId);
  const receiver = nameOf(s.receiverMemberId);
  const label = (id: string, name: string) => (id === me ? t("settle.you") : name);
  return (
    <li
      className={`flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-sprout-150 py-2 last:border-b-0 ${dropped ? "opacity-60" : ""}`}
    >
      <span className="flex min-w-0 flex-1 items-center gap-1.5">
        <Person id={s.payerMemberId} name={payer} isMe={s.payerMemberId === me} />
        <ArrowRight className="size-4 shrink-0 text-ink-muted" />
        <Person id={s.receiverMemberId} name={receiver} isMe={s.receiverMemberId === me} />
      </span>
      <span className="sr-only">
        {t("settle.pays", {
          payer: label(s.payerMemberId, payer),
          receiver: label(s.receiverMemberId, receiver),
        })}
      </span>
      <span
        className={`shrink-0 font-bold tabular-nums ${dropped ? "text-ink-muted line-through" : "text-sprout-600"}`}
      >
        {formatAmount(s.amount, currency)}
      </span>
      {dropped && (
        <span className="rounded-full bg-ink/10 px-2 py-0.5 text-xs font-bold text-ink-muted">
          {t(statusLabel(s))}
        </span>
      )}
      {s.status === "confirmed" && canUndoSettlement(group.me, s) && (
        <button
          type="button"
          className="press-pill rounded-full border border-sprout-200 px-3 py-1 text-xs font-bold"
          disabled={undoDisabled}
          onClick={() => {
            onUndo(s.id);
          }}
        >
          {t("settle.undo")}
        </button>
      )}
      <span className="w-full pl-0.5 text-xs text-ink-muted">{timeOf(s)}</span>
    </li>
  );
}

/**
 * 結算紀錄: one line per confirmed Settlement under a heading for its day, the latest few first
 * with 查看更多 for the rest; the cancelled and undone ones, which move no Balance, stay folded.
 */
function SettlementHistory({
  group,
  history,
  nameOf,
  currency,
  undoDisabled,
  onUndo,
  more,
}: {
  group: Group;
  history: readonly Settlement[];
  nameOf: (id: string) => string;
  currency: CurrencyCode;
  undoDisabled: boolean;
  onUndo: (id: string) => void;
  more: ReactNode;
}) {
  const [visible, setVisible] = useState(HISTORY_STEP);
  const [droppedVisible, setDroppedVisible] = useState(HISTORY_STEP);
  const [showDropped, setShowDropped] = useState(false);
  const confirmed = history.filter((s) => s.status === "confirmed");
  const dropped = history.filter((s) => s.status !== "confirmed");
  const rowProps = { group, nameOf, currency, undoDisabled, onUndo };

  /** One grey heading per day, and a one-line row for each Settlement of that day. */
  const byDay = (list: readonly Settlement[], isDropped: boolean): ReactNode[] => {
    const items: ReactNode[] = [];
    let lastDay = "";
    for (const s of list) {
      const day = dayOf(s);
      if (day !== lastDay) {
        lastDay = day;
        items.push(
          <li key={`day-${day}-${s.id}`} role="presentation" className="pt-3 first:pt-0">
            <h3 className="rounded-xl bg-sprout-150 px-3 py-1 text-sm font-bold text-ink-muted">
              {dateHeading(day)}
            </h3>
          </li>,
        );
      }
      items.push(<HistoryRow key={s.id} settlement={s} dropped={isDropped} {...rowProps} />);
    }
    return items;
  };

  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-lg font-bold">{t("settle.historyTitle")}</h2>
      <ul aria-label={t("settle.historyTitle")} className="flex flex-col">
        {byDay(confirmed.slice(0, visible), false)}
      </ul>
      {confirmed.length > visible && (
        <button
          type="button"
          className={`${secondaryButton} py-3`}
          onClick={() => {
            setVisible(visible + HISTORY_STEP);
          }}
        >
          {t("settle.historyMore")}
        </button>
      )}
      {dropped.length > 0 && (
        <>
          <button
            type="button"
            aria-expanded={showDropped}
            className="press-pill flex items-center gap-1 self-start text-sm font-bold text-ink-muted"
            onClick={() => {
              setShowDropped(!showDropped);
            }}
          >
            {t("settle.droppedToggle", { count: dropped.length })}
            <ChevronDown
              aria-hidden="true"
              className={`size-4 transition-transform motion-reduce:transition-none ${showDropped ? "rotate-180" : ""}`}
            />
          </button>
          {showDropped && (
            <>
              <ul aria-label={t("settle.droppedTitle")} className="collapse-enter flex flex-col">
                {byDay(dropped.slice(0, droppedVisible), true)}
              </ul>
              {dropped.length > droppedVisible && (
                <button
                  type="button"
                  className={`${secondaryButton} py-3`}
                  onClick={() => {
                    setDroppedVisible(droppedVisible + HISTORY_STEP);
                  }}
                >
                  {t("settle.historyMore")}
                </button>
              )}
            </>
          )}
        </>
      )}
      {more}
    </section>
  );
}

/** The Payment plan card for `payments` as LINE content, with the Group's Invite when one is had. */
async function paymentPlanShare(
  sharing: Pick<ReturnType<typeof useLineShare>, "inviteToken">,
  payments: readonly PlannedPayment[],
  group: Group,
  currency: CurrencyCode,
  nameOf: (id: string) => string,
) {
  return settleShareContent(payments, group, currency, nameOf, await sharing.inviteToken(group.id));
}

function involvesMe(group: Group, p: PlannedPayment): boolean {
  return p.fromMemberId === group.me.memberId || p.toMemberId === group.me.memberId;
}

function statusLabel(s: Settlement): MessageId {
  if (s.status === "undone") return "settle.status.undone";
  if (s.status === "cancelled") return "settle.status.cancelled";
  return "settle.status.confirmed";
}

/** A payment card; faded once withdrawn or undone. */
function paymentCard(faded = false): string {
  return `${card} flex flex-col gap-3 p-4 ${faded ? "opacity-70" : ""}`;
}

const STATUS_TONE: Partial<Record<MessageId, string>> = {
  "settle.status.pending": "bg-amber-100 text-amber-800",
  "settle.status.confirmed": "bg-sprout-100 text-sprout-700",
};

function Person({ id, name, isMe }: { id: string; name: string; isMe: boolean }) {
  const pictureOf = useContext(PictureContext);
  return (
    <AvatarTip name={name} pictureUrl={pictureOf(id)} isMe={isMe} className="size-10 text-base" />
  );
}

/** Connected arrow track between payer and receiver avatars. */
function TransferTrack({ tone }: { tone: "pay" | "get" | "neutral" }) {
  const badge =
    tone === "pay"
      ? "border-terracotta/25 bg-terracotta-soft text-terracotta-ink"
      : tone === "get"
        ? "border-sprout-200 bg-sprout-100 text-sprout-600"
        : "border-sprout-200 bg-sprout-50 text-ink-muted";
  return (
    <span aria-hidden="true" className="flex shrink-0 items-center">
      <span className="h-0.5 w-2 bg-sprout-200" />
      <span
        className={`flex size-6 items-center justify-center rounded-full border shadow-2xs ${badge}`}
      >
        <ArrowRight className="size-3.5" />
      </span>
      <span className="h-0.5 w-2 bg-sprout-200" />
    </span>
  );
}

/** Says why a card matters to me: my share or an incoming payment. */
function RoleTag({ paying }: { paying: boolean }) {
  return (
    <span
      className={`rounded-full px-3 py-0.5 text-xs font-bold ${
        paying ? "bg-terracotta-soft text-terracotta-ink" : "bg-sprout-600 text-white"
      }`}
    >
      {t(paying ? "settle.rolePay" : "settle.roleGet")}
    </span>
  );
}

function PaymentLine({
  payer,
  receiver,
  payerId,
  receiverId,
  myMemberId,
  amount,
  currency,
  badge,
  showRole = false,
  struck = false,
  updating = false,
}: {
  /** Real display names; the line itself says 你 for me. */
  payer: string;
  receiver: string;
  payerId: string;
  receiverId: string;
  myMemberId: string;
  amount: number;
  currency: CurrencyCode;
  badge?: MessageId;
  /** Tag the card 你要付 or 你可收 when it is mine to pay or collect. */
  showRole?: boolean;
  struck?: boolean;
  updating?: boolean | undefined;
}) {
  const label = (id: string, name: string) => (id === myMemberId ? t("settle.you") : name);
  const mine = payerId === myMemberId || receiverId === myMemberId;
  const tone = !mine ? "neutral" : payerId === myMemberId ? "pay" : "get";
  return (
    <>
      <div className="flex items-center gap-3">
        <span className="flex min-w-0 flex-1 items-center gap-1">
          <Person id={payerId} name={payer} isMe={payerId === myMemberId} />
          <TransferTrack tone={tone} />
          <Person id={receiverId} name={receiver} isMe={receiverId === myMemberId} />
        </span>
        <span className="sr-only">
          {t("settle.pays", {
            payer: label(payerId, payer),
            receiver: label(receiverId, receiver),
          })}
        </span>
        <CountUp
          value={amount}
          format={(n) => formatAmount(n, currency)}
          goodWhen={tone === "pay" ? "down" : "up"}
          updating={updating}
          className={`shrink-0 text-lg font-bold tabular-nums ${
            struck
              ? "text-ink-muted line-through"
              : tone === "pay"
                ? "text-terracotta-ink"
                : "text-sprout-600"
          }`}
        />
      </div>
      {((showRole && mine) || badge !== undefined) && (
        <div className="flex flex-wrap items-center gap-2">
          {showRole && mine && <RoleTag paying={payerId === myMemberId} />}
          {badge !== undefined && (
            <span
              className={`rounded-full px-3 py-0.5 text-xs font-bold ${STATUS_TONE[badge] ?? "bg-ink/10 text-ink-muted"}`}
            >
              {t(badge)}
            </span>
          )}
        </div>
      )}
    </>
  );
}

/** One suggested payment with what I may do about it. */
function PlannedRow({
  group,
  payment,
  rows,
  currency,
  updating,
  onToast,
}: {
  group: Group;
  payment: PlannedPayment;
  rows: ReadonlyMap<string, BalanceRow>;
  currency: CurrencyCode;
  updating?: boolean | undefined;
  onToast?: (text: string, isError?: boolean) => void;
}) {
  const sharing = useLineShare();
  const pictureOf = useContext(PictureContext);
  const record = useRecordSettlement(group.id);
  // Reuse a key only while retrying the same submitted content.
  const key = useRef({ body: "", key: crypto.randomUUID() });
  const payer = rows.get(payment.fromMemberId);
  const receiver = rows.get(payment.toMemberId);
  if (payer === undefined || receiver === undefined) return null;
  const input = (amount: number) => ({
    payerMemberId: payer.memberId,
    receiverMemberId: receiver.memberId,
    amount,
  });
  const submission = (amount: number) => {
    const body = input(amount);
    const serialized = JSON.stringify(body);
    if (key.current.body !== serialized)
      key.current = { body: serialized, key: crypto.randomUUID() };
    return { input: body, idempotencyKey: key.current.key };
  };
  const saved = () => {
    key.current = { body: "", key: crypto.randomUUID() };
  };
  const iPay = group.me.memberId === payer.memberId;
  const iReceive = group.me.memberId === receiver.memberId;
  const tone = iPay ? "pay" : iReceive ? "receive" : "behalf";
  const triggerLabel = iPay
    ? "settle.markPaid"
    : iReceive
      ? "settle.markReceived"
      : "settle.markBehalf";

  async function notifyPeer() {
    try {
      const content = await paymentPlanShare(
        sharing,
        [payment],
        group,
        currency,
        (id) => rows.get(id)?.displayName ?? "?",
      );
      const sent = await sharing.share(content, "settlement");
      if (sent) onToast?.(t("settleShare.sharedLine"));
    } catch (err: unknown) {
      onToast?.(failureMessage(err), true);
    }
  }

  async function sendSettledNotice(
    payerName: string,
    receiverName: string,
    amount: number,
    payerPictureUrl?: string | null,
    receiverPictureUrl?: string | null,
  ) {
    try {
      const token = await sharing.inviteToken(group.id);
      const card = buildSettledCard(
        {
          payer: payerName,
          receiver: receiverName,
          amount,
          payerPictureUrl,
          receiverPictureUrl,
        },
        group,
        currency,
        token,
      );
      try {
        await sharing.post([settledFlexMessage(card)]);
      } catch {
        // Outside LINE there is no chat to send to.
      }
    } catch {
      // Non-blocking notification
    }
  }

  return (
    <>
      <PaymentLine
        payer={localName(payer.displayName)}
        receiver={localName(receiver.displayName)}
        showRole
        payerId={payer.memberId}
        receiverId={receiver.memberId}
        myMemberId={group.me.memberId}
        amount={payment.amountMinor}
        currency={currency}
        updating={updating}
      />
      {canConfirmSettlement(group.me, payer.memberId, receiver.memberId) &&
        (tone === "behalf" ? (
          <ConfirmSettlementDialog
            trigger={t(triggerLabel)}
            tone={tone}
            currency={currency}
            target={{
              payerName: localName(payer.displayName),
              receiverName: localName(receiver.displayName),
              suggested: payment.amountMinor,
              max: maxPayable(payer.balance, receiver.balance),
            }}
            submit={async (amount, options) => {
              try {
                await record.mutateAsync(submission(amount));
                saved();
                if (options?.notifyChat) {
                  void sendSettledNotice(
                    localName(payer.displayName),
                    localName(receiver.displayName),
                    amount,
                    pictureOf(payer.memberId),
                    pictureOf(receiver.memberId),
                  );
                }
              } catch (err: unknown) {
                onToast?.(failureMessage(err), true);
                throw err;
              }
            }}
          />
        ) : (
          <div className="grid grid-cols-2 gap-2.5">
            <ConfirmSettlementDialog
              trigger={t(triggerLabel)}
              tone={tone}
              currency={currency}
              target={{
                payerName: localName(payer.displayName),
                receiverName: localName(receiver.displayName),
                suggested: payment.amountMinor,
                max: maxPayable(payer.balance, receiver.balance),
              }}
              submit={async (amount, options) => {
                try {
                  await record.mutateAsync(submission(amount));
                  saved();
                  if (options?.notifyChat) {
                    void sendSettledNotice(
                      localName(payer.displayName),
                      localName(receiver.displayName),
                      amount,
                      pictureOf(payer.memberId),
                      pictureOf(receiver.memberId),
                    );
                  }
                } catch (err: unknown) {
                  onToast?.(failureMessage(err), true);
                  throw err;
                }
              }}
            />
            <button
              type="button"
              onClick={() => void notifyPeer()}
              className="press-pill flex cursor-pointer items-center justify-center gap-1.5 rounded-full border border-sprout-200 bg-white px-3 py-2 text-sm font-bold text-sprout-700 shadow-2xs hover:border-sprout-500 hover:bg-sprout-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sprout-600"
            >
              {t("settle.notifyPeer")}
            </button>
          </div>
        ))}
    </>
  );
}
