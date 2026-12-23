import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import {
  robuxPage,
  robuxTotals,
  transactionPage,
  transactionTypes,
  type BonusItem,
  type RobuxPackage,
  type RobuxTotals,
  type TimeFrame,
  type Transaction,
} from "../lib/robux";
import { RobloxError, win } from "../lib/ipc";
import { useMe, useNav } from "../app/store";
import { useItemPreview } from "../components/ItemPreview";
import { SendRobuxToFriend } from "../components/SendRobux";
import { ErrorState, Headshot, Icon, Select, Skel, SkeletonRows, Thumb } from "../components/ui";
import { t, fmtDate, fmtNum } from "../lib/i18n";

/** Real-money checkout stays on roblox.com: payment details never go through Ruby. */
const BUY_URL = "https://www.roblox.com/upgrades/robux";
const buy = () => win.showRobloxPage(BUY_URL, t("Buy Robux"));

const DAYS: Record<TimeFrame, number> = { Day: 1, Week: 7, Month: 30, Year: 365 };

/** Roblox limits these calls tightly, so wait and try again instead of showing an empty list. */
const patient = {
  retry: (n: number, e: unknown) => e instanceof RobloxError && e.status === 429 && n < 5,
  retryDelay: 4000,
  staleTime: 60_000,
};

type Kind = {
  /** transactionType for the list. */
  id: string;
  label: string;
  /** Flag in transaction-types that says this account has any. */
  flag: string;
  in?: string;
  out?: string;
  inLabel?: string;
  outLabel?: string;
  /** Always in the summary, even at zero (as on roblox.com). */
  always?: boolean;
};

/** Built at render time so it follows the current language. Same order as roblox.com. */
const kinds = (): Kind[] => [
  { id: "CurrencyPurchase", label: t("Robux bought"), flag: "HasCurrencyPurchase", in: "currencyPurchasesTotal", always: true },
  { id: "GroupPayout", label: t("Community payouts"), flag: "HasGroupPayout", in: "groupPayoutsTotal", always: true },
  { id: "PremiumStipend", label: t("Robux stipends"), flag: "HasPremiumStipend", in: "premiumStipendsTotal", always: true },
  { id: "Purchase", label: t("Purchases"), flag: "HasPurchase", out: "purchasesTotal", always: true },
  { id: "Sale", label: t("Sales"), flag: "HasSale", in: "salesTotal", always: true },
  { id: "TradeRobux", label: t("Trades"), flag: "HasTradeRobux", in: "tradeSystemEarningsTotal", out: "tradeSystemCostsTotal", always: true },
  { id: "PublishingAdvanceRebates", label: t("Publishing advance rebates"), flag: "HasPublishingAdvanceRebates", in: "publishingAdvanceRebatesTotal", always: true },
  {
    id: "CurrencyTransfer",
    label: t("Robux transfers"),
    flag: "HasTransfer",
    in: "incomingRobuxTransferTotal",
    out: "outgoingRobuxTransferTotal",
    inLabel: t("Transfers received"),
    outLabel: t("Transfers sent"),
    always: true,
  },
  { id: "CreatorRewardsPayout", label: t("Creator rewards"), flag: "HasCreatorRewardsPayout", in: "creatorRewardsPayoutsTotal", always: true },
  { id: "EngagementPayout", label: t("Engagement payouts"), flag: "HasEngagementPayout", in: "premiumPayoutsTotal" },
  { id: "AffiliateSale", label: t("Affiliate sales"), flag: "HasAffiliateSale", in: "affiliateSalesTotal" },
  { id: "AffiliatePayout", label: t("Affiliate payouts"), flag: "HasAffiliatePayout", in: "affiliatePayoutTotal" },
  { id: "SubscriptionsRevsharePayout", label: t("Subscriptions"), flag: "HasSubscriptionsRevsharePayout", in: "subscriptionsRevshareTotal", out: "subscriptionsRevshareOutgoingTotal" },
  { id: "AdsRevsharePayout", label: t("Ad payouts"), flag: "HasAdsRevsharePayout", in: "adsRevsharePayoutsTotal" },
  { id: "AdSpend", label: t("Ad spend"), flag: "HasAdSpend", out: "adSpendTotal" },
  { id: "DevEx", label: t("Developer Exchange"), flag: "HasDevEx", out: "developerExchangeTotal" },
  { id: "IndividualToGroup", label: t("Sent to communities"), flag: "HasIndividualToGroup", out: "individualToGroupTotal" },
  { id: "CsAdjustment", label: t("Support adjustments"), flag: "HasCSAdjustment", in: "csAdjustmentTotal" },
  { id: "Gifts", label: t("Gifts"), flag: "HasGifts" },
];

function SummaryRow({ label, amount, onClick }: { label: string; amount: number; onClick?: () => void }) {
  const cls = `rx-sum-row ${amount ? "" : "zero"}`;
  const inner = (
    <>
      <span>{label}</span>
      <b className="pii">{amount < 0 ? `−${fmtNum(-amount)}` : fmtNum(amount)}</b>
    </>
  );
  return onClick ? (
    <button className={cls} onClick={onClick}>
      {inner}
    </button>
  ) : (
    <div className={cls}>{inner}</div>
  );
}

function Summary({ totals, has, open }: { totals: RobuxTotals; has?: Record<string, boolean>; open: (kind: string) => void }) {
  const all = kinds();
  const rows = (side: "in" | "out") =>
    all
      .filter((k) => k[side] && (k.always || totals[k[side]!]))
      .map((k) => ({
        id: k.id,
        label: (side === "in" ? k.inLabel : k.outLabel) ?? k.label,
        amount: totals[k[side]!] ?? 0,
        // Nothing to open if this account never had one.
        link: has ? !!has[k.flag] : true,
      }));
  const list = (side: "in" | "out") => rows(side).map((r) => <SummaryRow key={r.id} label={r.label} amount={r.amount} onClick={r.link ? () => open(r.id) : undefined} />);
  return (
    <div className="rx-sums">
      <section className="rx-sum">
        <h3>
          <span>{t("Incoming")}</span>
          <span className="rx-pos pii">+{fmtNum(totals.incomingRobuxTotal)}</span>
        </h3>
        {list("in")}
        <SummaryRow label={t("Pending")} amount={totals.pendingRobuxTotal} />
      </section>
      <section className="rx-sum">
        <h3>
          <span>{t("Outgoing")}</span>
          <span className="rx-neg pii">−{fmtNum(Math.abs(totals.outgoingRobuxTotal))}</span>
        </h3>
        {list("out")}
      </section>
    </div>
  );
}

function TransactionRow({ tx, label, meId }: { tx: Transaction; label: string; meId: number }) {
  const { go } = useNav();
  const preview = useItemPreview();
  const d = tx.details ?? {};
  // Transfers list Roblox as the source; show the person on the other end instead.
  // "SenderRefund" is Robux you sent that came back because they weren't claimed.
  const returned = d.transferRole === "SenderRefund";
  const sent = d.transferRole === "Sender" || returned;
  const otherId = Number(sent ? d.receiverTargetId : d.senderTargetId);
  const from = d.counterPartyName && otherId ? { id: otherId, name: d.counterPartyName, type: "User" } : tx.agent;
  const isGroup = from?.type === "Group";
  const openFrom = from && from.id !== 1 && from.id !== meId ? () => go(isGroup ? { name: "community", groupId: from.id } : { name: "profile", userId: from.id }) : undefined;

  const item = d.id && (d.type === "Asset" || d.type === "Bundle") ? { itemType: d.type as "Asset" | "Bundle", id: d.id } : null;
  const universeId = d.place?.universeId;
  const openWhat = item ? () => preview(item) : universeId ? () => go({ name: "game", universeId }) : undefined;
  const pic =
    item?.itemType === "Asset" ? (
      <Thumb type="Asset" id={item.id} className="rx-pic" />
    ) : item ? (
      <Thumb type="BundleThumbnail" id={item.id} className="rx-pic" />
    ) : d.imageAssetId ? (
      <Thumb type="Asset" id={d.imageAssetId} className="rx-pic" />
    ) : universeId ? (
      <Thumb type="GameIcon" id={universeId} className="rx-pic" />
    ) : (
      <span className="rx-pic rx-pic-icon">
        <Icon name="robux" size={18} />
      </span>
    );
  const title = d.name ?? (d.transferRole ? (returned ? t("Robux returned") : sent ? t("Robux sent") : t("Robux received")) : d.place?.name ?? label);
  const sub = [d.name ? d.place?.name : null, tx.isPending ? t("Pending") : null].filter(Boolean).join(" · ");
  const n = tx.currency.amount;
  const what = (
    <>
      {pic}
      <span className="rx-cell-text">
        <b className="ellipsis">{title}</b>
        {sub ? <span className="muted small ellipsis">{sub}</span> : null}
      </span>
    </>
  );
  const who = from ? (
    <>
      {isGroup ? <Thumb type="GroupIcon" id={from.id} className="rx-pic" /> : <Headshot userId={from.id} size={36} />}
      <span className="rx-cell-text">
        <b className="ellipsis">{from.name}</b>
      </span>
    </>
  ) : (
    "—"
  );
  return (
    <div className="rx-tr">
      <span className="rx-date">
        <span>{fmtDate(tx.created, { year: "numeric", month: "short", day: "numeric" })}</span>
        <span className="muted">{fmtDate(tx.created, { hour: "numeric", minute: "2-digit" })}</span>
      </span>
      {openFrom ? (
        <button className="rx-cell rx-from" onClick={openFrom}>
          {who}
        </button>
      ) : (
        <span className="rx-cell rx-from">{who}</span>
      )}
      {openWhat ? (
        <button className="rx-cell rx-what" onClick={openWhat}>
          {what}
        </button>
      ) : (
        <span className="rx-cell rx-what">{what}</span>
      )}
      <span className={`rx-amt pii ${n < 0 ? "rx-neg" : "rx-pos"}`}>
        {n < 0 ? "−" : "+"}
        {fmtNum(Math.abs(n))}
      </span>
    </div>
  );
}

function TransactionList({ kind, label, frame, limit, onMore }: { kind: string; label: string; frame: TimeFrame; limit?: number; onMore?: () => void }) {
  const me = useMe();
  const [shown, setShown] = useState(25);
  const q = useInfiniteQuery({
    queryKey: ["transactions", me.id, kind],
    queryFn: ({ pageParam }) => transactionPage(me.id, kind, pageParam || undefined),
    initialPageParam: "",
    getNextPageParam: (last) => last.nextPageCursor ?? undefined,
    ...patient,
  });
  // Roblox has no date filter for the list: it's newest first, so stop where the range ends.
  const since = useMemo(() => Date.now() - DAYS[frame] * 86_400_000, [frame, q.dataUpdatedAt]);
  const all = q.data?.pages.flatMap((p) => p.data) ?? [];
  const inRange = all.filter((x) => Date.parse(x.created) >= since);
  const oldest = all.length ? Date.parse(all[all.length - 1].created) : 0;
  const moreOnRoblox = q.hasNextPage && oldest >= since;
  const rows = inRange.slice(0, limit ?? shown);

  if (q.isLoading) return <SkeletonRows count={limit ?? 6} avatar={36} />;
  if (q.error && !all.length) return <ErrorState error={q.error} retry={() => q.refetch()} />;
  if (!rows.length) return <p className="muted small">{t("Nothing in this time range.")}</p>;
  const more = () => {
    if (inRange.length < shown + 25 && moreOnRoblox) void q.fetchNextPage();
    setShown((s) => s + 25);
  };
  return (
    <>
      <div className="rx-table">
        <div className="rx-tr rx-th">
          <span>{t("Date")}</span>
          <span>{t("From / to")}</span>
          <span>{t("Description")}</span>
          <span>{t("Amount")}</span>
        </div>
        {rows.map((tx, i) => (
          <TransactionRow key={tx.idHash ?? i} tx={tx} label={label} meId={me.id} />
        ))}
      </div>
      {limit ? (
        inRange.length > limit ? (
          <button className="btn btn-secondary btn-small rx-more" onClick={onMore}>
            {t("See all")}
          </button>
        ) : null
      ) : inRange.length > shown || moreOnRoblox ? (
        <button className="btn btn-secondary btn-small rx-more" disabled={q.isFetchingNextPage} onClick={more}>
          {q.isFetchingNextPage ? t("Loading…") : t("Show more")}
        </button>
      ) : null}
    </>
  );
}

function Transactions() {
  const me = useMe();
  const [kind, setKind] = useState("Summary");
  const [frame, setFrame] = useState<TimeFrame>("Month");
  const types = useQuery({ queryKey: ["transactionTypes", me.id], queryFn: () => transactionTypes(me.id), ...patient, staleTime: 10 * 60_000 });
  const totals = useQuery({ queryKey: ["robuxTotals", me.id, frame], queryFn: () => robuxTotals(me.id, frame), ...patient });
  const all = kinds();
  const has = types.data;
  const options = [
    { value: "Summary", label: t("Summary") },
    ...all.filter((k) => k.id === kind || (has ? has[k.flag] : k.always)).map((k) => ({ value: k.id, label: k.label })),
  ];
  const current = all.find((k) => k.id === kind);
  return (
    <section className="rx-panel">
      <div className="rx-panel-head">
        <h2>{t("Transactions")}</h2>
        <Select value={kind} onChange={setKind} options={options} ariaLabel={t("Type of transaction")} />
        <Select
          value={frame}
          onChange={setFrame}
          ariaLabel={t("Date range")}
          options={[
            { value: "Day" as TimeFrame, label: t("Past day") },
            { value: "Week" as TimeFrame, label: t("Past 7 days") },
            { value: "Month" as TimeFrame, label: t("Past 30 days") },
            { value: "Year" as TimeFrame, label: t("Past year") },
          ]}
        />
      </div>
      {current ? (
        <TransactionList key={`${kind}-${frame}`} kind={kind} label={current.label} frame={frame} />
      ) : (
        <>
          {totals.isLoading ? <Skel h={300} r={10} /> : totals.data ? <Summary totals={totals.data} has={has} open={setKind} /> : <ErrorState error={totals.error} retry={() => totals.refetch()} />}
          <div className="rx-panel-head">
            <h2>{t("Recent purchases")}</h2>
          </div>
          <TransactionList key={frame} kind="Purchase" label={t("Purchases")} frame={frame} limit={8} onMore={() => setKind("Purchase")} />
        </>
      )}
    </section>
  );
}

/** One bonus: the game pass that comes free with a package. */
function BonusCard({ b }: { b: BonusItem }) {
  const { go } = useNav();
  return (
    <button className="rx-bonus" onClick={() => b.universeId && go({ name: "game", universeId: b.universeId })}>
      {b.passId ? <Thumb type="GamePass" id={b.passId} className="rx-pic" /> : <Thumb type="GameIcon" id={b.universeId} className="rx-pic" />}
      <span className="rx-cell-text">
        <b className="ellipsis">{t("Free: {name}", { name: b.name })}</b>
        <span className="muted small ellipsis">{b.experience}</span>
      </span>
    </button>
  );
}

function PackageRow({ p }: { p: RobuxPackage }) {
  return (
    <button className="rx-pack" onClick={buy}>
      <span className="rx-pack-text">
        <span className="rx-pack-amount">
          <Icon name="robux" size={18} />
          {fmtNum(p.robux)}
          {p.popular ? <span className="rx-popular">{t("Popular")}</span> : null}
        </span>
        {p.bonus > 0 ? (
          <span className="muted small">
            <s>{fmtNum(p.base)}</s> {t("+{n} bonus", { n: p.bonus })}
          </span>
        ) : null}
      </span>
      <span className={`btn btn-small ${p.popular ? "btn-primary" : "btn-secondary"}`}>{p.price}</span>
    </button>
  );
}

function BuyPanel() {
  const q = useQuery({ queryKey: ["robuxPage"], queryFn: robuxPage, staleTime: 10 * 60_000 });
  const d = q.data;
  return (
    <section className="rx-panel">
      <div className="rx-panel-head">
        <h2>{d?.bonusPercent ? t("Up to {pct}% more Robux", { pct: d.bonusPercent }) : t("Buy Robux")}</h2>
      </div>
      {q.isLoading ? (
        <Skel h={420} r={10} />
      ) : q.error || !d ? (
        <ErrorState error={q.error} retry={() => q.refetch()} />
      ) : (
        <>
          {d.bonusItems.map((b) => (
            <BonusCard key={`${b.rootPlaceId}-${b.name}`} b={b} />
          ))}
          <div className="rx-packs">
            {[...d.picked, ...d.packages].map((p) => (
              <PackageRow key={p.productId} p={p} />
            ))}
          </div>
        </>
      )}
    </section>
  );
}

/** Built at render time so it follows the current language. */
const faqItems = (): [string, string][] => [
  [t("What are Robux?"), t("Roblox's currency, for avatar items, game passes, private servers and more.")],
  [t("Where are my Robux?"), t("Purchases usually arrive within minutes. Robux from sales stay pending for a few days before they're released.")],
  [t("Do Robux expire?"), t("No. They stay on your account until you spend them.")],
  [t("How do I redeem a gift card?"), t("Use Redeem card. Your balance here updates on its own.")],
];

export function RobuxPage() {
  const me = useMe();
  const { go } = useNav();
  const [sending, setSending] = useState(false);
  return (
    <div className="page">
      <div className="robux-page">
        <header className="rx-head">
          <h1 className="rx-balance" title={t("Your balance")}>
            <Icon name="robux" size={30} />
            <span className="pii">{fmtNum(me.robux ?? 0)}</span>
          </h1>
          <div className="rx-actions">
            <button className="btn btn-secondary" onClick={() => setSending(true)}>
              <Icon name="arrow-large-right" size={18} />
              {t("Send")}
            </button>
            <button className="btn btn-secondary" onClick={() => go({ name: "web", url: "https://www.roblox.com/redeem", title: t("Redeem a card") })}>
              <Icon name="gift-card" size={18} />
              {t("Redeem card")}
            </button>
            <button className="btn btn-secondary" onClick={() => go({ name: "settings" })}>
              <Icon name="gear" size={18} />
              {t("Robux settings")}
            </button>
          </div>
        </header>
        <div className="rx-layout">
          <Transactions />
          <div className="rx-side">
            <BuyPanel />
            <section className="rx-panel" style={{ gap: 0 }}>
              <div className="rx-panel-head" style={{ paddingBottom: 12 }}>
                <h2>{t("FAQ")}</h2>
              </div>
              {faqItems().map(([question, answer]) => (
                <details key={question} className="rx-faq">
                  <summary>{question}</summary>
                  <p className="muted small">{answer}</p>
                </details>
              ))}
            </section>
          </div>
        </div>
      </div>
      {sending ? <SendRobuxToFriend onClose={() => setSending(false)} /> : null}
    </div>
  );
}
