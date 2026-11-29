import { useEffect, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { CheckCircle2, CreditCard, Lock } from "lucide-react";
import { useData } from "@/lib/DataContext";
import { notify } from "@/components/lcri/notify";
import { cancelSubscription, confirmCheckout, startCheckout } from "@/lib/server-fns";
import { PLANS, TRIAL_DAYS, annualSaving, billableSystems, dollars } from "@/lib/billing";
import { formatDate } from "@/lib/lcri";

const SUPPORT = "support@linetally.com";

function StatusCard({ billing, systems }) {
  const s = billing.state;
  const used = billableSystems(systems);
  const head = {
    trialing: `Free trial · ${s.daysLeft} ${s.daysLeft === 1 ? "day" : "days"} left`,
    expired: "Your free trial has ended",
    active: `${s.plan?.label || "Paid"} plan · ${s.period === "year" ? "billed yearly" : "billed monthly"}`,
    past_due: "Payment failed",
    canceled: "Subscription canceled",
  }[s.status];
  const body = {
    trialing: `Every feature, up to 50 water systems, until ${formatDate((billing.record.trial_ends_at || "").slice(0, 10))}. No card needed until you choose a plan; if you subscribe now, the first charge waits until the trial ends.`,
    expired: "LineTally is read-only: you and your team can still view everything and download reports and exports. Choose a plan to add and edit again.",
    active: s.cancelAtPeriodEnd ? "Cancels at the end of the current billing period. Until then everything keeps working." : `Covers up to ${s.limit} water systems, unlimited users.`,
    past_due: `Stripe couldn't charge the card on file and will retry. Everything keeps working meanwhile. To update the card, email ${SUPPORT}.`,
    canceled: "LineTally is read-only: view and downloads still work. Choose a plan to add and edit again.",
  }[s.status];
  const tone = s.locked ? "billing-status--locked" : s.status === "past_due" ? "billing-status--warn" : "";
  return (
    <section className={`card pad billing-status ${tone}`} aria-labelledby="bill-h">
      <div className="billing-status-h">
        {s.locked ? <Lock size={20} /> : s.status === "active" ? <CheckCircle2 size={20} /> : <CreditCard size={20} />}
        <h2 id="bill-h">{head}</h2>
      </div>
      <p>{body}</p>
      <p className="muted">
        {used} of {s.locked ? "—" : s.limit} water systems in use (example data doesn&apos;t count)
        {billing.record.buyer_email ? ` · billing email ${billing.record.buyer_email}` : ""}
      </p>
    </section>
  );
}

export default function Billing() {
  const { billing, reloadBilling, systems } = useData();
  const start = useServerFn(startCheckout);
  const confirmFn = useServerFn(confirmCheckout);
  const cancelFn = useServerFn(cancelSubscription);
  const [period, setPeriod] = useState("year");
  const [busy, setBusy] = useState(null);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const checked = useRef(false);

  // Back from Stripe: confirm the purchase on the server before anything unlocks.
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("session_id");
    if (!id || checked.current) return;
    checked.current = true;
    setBusy("confirm");
    confirmFn({ data: { checkoutId: id } })
      .then(async (r) => {
        await reloadBilling();
        if (r.status === "active") notify("Thanks! Your subscription is active.");
        else notify("Stripe is still processing the payment. This page will update shortly.");
      })
      .catch((e) => notify(e?.message || "Couldn't confirm the payment.", "error"))
      .finally(() => {
        setBusy(null);
        window.history.replaceState(null, "", "/billing");
      });
  }, [confirmFn, reloadBilling]);

  if (!billing) return <div className="spinner spinner--inline" aria-label="Loading billing" />;
  const s = billing.state;
  const canBuy = billing.canManage && (s.status !== "active" || !billing.record.has_subscription) && s.status !== "past_due";

  const subscribe = async (plan) => {
    setBusy(plan);
    try {
      const { url } = await start({ data: { plan, period } });
      window.location.assign(url);
    } catch (e) {
      notify(e?.message || "Couldn't open checkout. Try again.", "error");
      setBusy(null);
    }
  };
  const cancel = async () => {
    setBusy("cancel");
    try {
      await cancelFn();
      await reloadBilling();
      notify("Your subscription will end at the close of this billing period.");
      setConfirmCancel(false);
    } catch (e) {
      notify(e?.message || "Couldn't cancel. Try again.", "error");
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="stack billing">
      <div className="page-head">
        <div>
          <div className="eyebrow">Billing</div>
          <h1>Plans and billing</h1>
        </div>
      </div>
      {busy === "confirm" && <div className="alert alert--info">Confirming your payment with Stripe…</div>}
      <StatusCard billing={billing} systems={systems} />

      {!billing.canManage && <p className="muted">Only the team owner can choose or change the plan.{s.locked ? " Ask them to pick one so you can add and edit again." : ""}</p>}

      {canBuy && (
        <section className="card pad" aria-labelledby="plans-h">
          <div className="plans-h">
            <h2 id="plans-h">{s.status === "trialing" ? "Choose a plan" : "Pick a plan to continue"}</h2>
            <div className="seg" role="group" aria-label="Billing period">
              <button type="button" aria-pressed={period === "month"} onClick={() => setPeriod("month")}>Monthly</button>
              <button type="button" aria-pressed={period === "year"} onClick={() => setPeriod("year")}>Annual · save 16%</button>
            </div>
          </div>
          <div className="bill-plans">
            {PLANS.map((p) => {
              const tooSmall = billableSystems(systems) > p.limit;
              return (
                <div key={p.key} className={p.key === "operator" ? "bill-plan bill-plan--pick" : "bill-plan"}>
                  <h3>{p.label}</h3>
                  <div className="bill-price">
                    <b>{dollars(period === "year" ? p.year : p.month)}</b>
                    <span>{period === "year" ? "/ year" : "/ month"}</span>
                  </div>
                  <small className="muted block">{period === "year" ? `Save ${dollars(annualSaving(p))} vs monthly` : "Billed monthly"}</small>
                  <p>Up to {p.limit} water systems · unlimited users</p>
                  <p className="muted">{p.fit}</p>
                  <button type="button" className={p.key === "operator" ? "btn btn--primary" : "btn"} disabled={!!busy || tooSmall} onClick={() => subscribe(p.key)}>
                    {busy === p.key ? "Opening checkout…" : tooSmall ? `You have more than ${p.limit} systems` : `Subscribe to ${p.label}`}
                  </button>
                </div>
              );
            })}
          </div>
          <p className="note">
            Secure checkout by Stripe. {s.status === "trialing" ? `Your ${TRIAL_DAYS}-day free trial carries over: the first charge is on the day it would have ended. ` : ""}
            More than 149 systems? Email {SUPPORT} for a plan sized to your portfolio.
          </p>
        </section>
      )}

      {billing.canManage && billing.record.has_subscription && ["active", "past_due"].includes(s.status) && (
        <section className="card pad" aria-labelledby="manage-h">
          <h2 id="manage-h">Manage your subscription</h2>
          <p className="muted">
            To change plans or update the card on file, email <a href={`mailto:${SUPPORT}`}>{SUPPORT}</a> and we&apos;ll switch it for you.
          </p>
          {!s.cancelAtPeriodEnd && (
            confirmCancel ? (
              <span className="row-actions">
                <span>Cancel at the end of the current billing period?</span>
                <button type="button" className="btn btn--danger btn--sm" disabled={busy === "cancel"} onClick={cancel}>{busy === "cancel" ? "Canceling…" : "Yes, cancel"}</button>
                <button type="button" className="btn btn--sm" onClick={() => setConfirmCancel(false)}>Keep my plan</button>
              </span>
            ) : (
              <button type="button" className="btn btn--sm btn--ghost" onClick={() => setConfirmCancel(true)}>Cancel subscription</button>
            )
          )}
        </section>
      )}
    </div>
  );
}
