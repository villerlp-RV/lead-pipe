import { Link, useRouterState } from "@tanstack/react-router";

// Trial countdown (last 14 days), a lapsed trial or subscription, or a failed card.
export default function BillingBanner({ billing, canManage }) {
  const path = useRouterState({ select: (s) => s.location.pathname });
  const s = billing?.state;
  if (!s || path === "/billing") return null;
  const cta = canManage ? <Link to="/billing">{s.locked ? "Choose a plan" : "See plans"}</Link> : null;
  if (s.locked) {
    return (
      <div className="bill-banner bill-banner--locked" role="status">
        <b>{s.status === "canceled" ? "Your subscription has ended." : "Your free trial has ended."}</b> LineTally is read-only: you can view everything and download reports.{" "}
        {cta || "Ask your team owner to choose a plan."}
      </div>
    );
  }
  if (s.status === "past_due") {
    return (
      <div className="bill-banner bill-banner--warn" role="status">
        <b>Payment failed.</b> Stripe will retry the card. {canManage ? <Link to="/billing">Billing</Link> : "Your team owner has been asked to update it."}
      </div>
    );
  }
  if (s.status === "trialing" && s.daysLeft <= 14) {
    return (
      <div className="bill-banner" role="status">
        <b>{s.daysLeft} {s.daysLeft === 1 ? "day" : "days"} left in your free trial.</b> {cta || "Your team owner can choose a plan."}
      </div>
    );
  }
  return null;
}
