// Plans, the free trial and what they allow. Pure functions, unit-tested.
// Prices match linetally.com/#pricing. Every price ends in 9; annual saves about 16%.
export const TRIAL_DAYS = 30;
const DAY = 864e5;

export const PLANS = [
  { key: "starter", label: "Starter", limit: 5, month: 14900, year: 149900, fit: "A single district, or an operator starting out." },
  { key: "operator", label: "Operator", limit: 20, month: 39900, year: 399900, fit: "A typical contract operator or engineering firm." },
  { key: "regional", label: "Regional", limit: 50, month: 69900, year: 699900, fit: "Growing operators and multi-county portfolios." },
  { key: "portfolio", label: "Portfolio", limit: 149, month: 99900, year: 999900, fit: "Rural water associations and large client portfolios." },
];
export const TRIAL_LIMIT = 50;
export const planOf = (key) => PLANS.find((p) => p.key === key) || null;
// What annual billing saves against twelve monthly payments.
export const annualSaving = (plan) => plan.month * 12 - plan.year;
export const dollars = (cents) => `$${(cents / 100).toLocaleString("en-US", { maximumFractionDigits: 0 })}`;

// Example data never counts toward the plan.
export const billableSystems = (systems) => (systems || []).filter((s) => !s.is_example).length;

// Where an account stands. record: the Billing entity (null = not started yet).
export function billingState(record, now = new Date()) {
  if (!record) return { status: "trialing", daysLeft: TRIAL_DAYS, limit: TRIAL_LIMIT, locked: false, plan: null };
  const plan = planOf(record.plan);
  switch (record.status) {
    case "active":
      return { status: "active", plan, period: record.period, limit: plan?.limit ?? TRIAL_LIMIT, locked: false, cancelAtPeriodEnd: !!record.cancel_at_period_end };
    case "past_due":
      // Payment failed: keep working while Stripe retries the card.
      return { status: "past_due", plan, period: record.period, limit: plan?.limit ?? TRIAL_LIMIT, locked: false };
    case "canceled":
      return { status: "canceled", plan, limit: 0, locked: true };
    default: {
      const ends = new Date(record.trial_ends_at || now);
      const daysLeft = Math.max(0, Math.ceil((ends - now) / DAY));
      if (daysLeft <= 0) return { status: "expired", daysLeft: 0, limit: 0, locked: true, plan: null };
      return { status: "trialing", daysLeft, trialEndsAt: record.trial_ends_at, limit: TRIAL_LIMIT, locked: false, plan: null };
    }
  }
}

// Can another system be added under the current plan?
export function canAddSystem(state, systems) {
  if (state.locked) return false;
  return billableSystems(systems) < state.limit;
}

// Days of the free trial still to run, carried into Stripe so subscribing early costs nothing extra.
export function remainingTrialDays(record, now = new Date()) {
  const s = billingState(record, now);
  return s.status === "trialing" ? Math.max(1, s.daysLeft) : 0;
}

export function newTrialRecord(scope, now = new Date()) {
  return {
    scope_key: scope.key,
    team_id: scope.teamId,
    owner_user_id: scope.ownerId,
    status: "trialing",
    trial_started_at: now.toISOString(),
    trial_ends_at: new Date(now.getTime() + TRIAL_DAYS * DAY).toISOString(),
  };
}

export function checkoutParams({ plan, period, record, buyer, scope, now = new Date() }) {
  const p = planOf(plan);
  if (!p) throw new Error("Choose a plan.");
  if (period !== "month" && period !== "year") throw new Error("Choose monthly or annual billing.");
  const trial = remainingTrialDays(record, now);
  return {
    items: [
      {
        name: `LineTally ${p.label} (${period === "year" ? "annual" : "monthly"})`,
        amount: p[period],
        recurring: {
          frequency: period,
          ...(trial ? { free_trial: { frequency: "day", interval: trial } } : {}),
          title: `LineTally ${p.label}`,
          description: `Up to ${p.limit} water systems, unlimited users. ${period === "year" ? "Billed yearly." : "Billed monthly."}`,
        },
      },
    ],
    currency: "usd",
    success_path: "/billing",
    cancel_path: "/billing",
    buyer: buyer?.email ? { email: buyer.email } : undefined,
    metadata: { scope_key: scope.key, team_id: scope.teamId || "", user_id: buyer?.id || "", plan: p.key, period },
    presentation: "redirect",
  };
}

// Map a Stripe purchase (via Base44 payments) to our status.
export function statusFromPurchase(purchase) {
  if (!purchase) return null;
  switch (purchase.status) {
    case "paid":
      return "active";
    case "pending":
      // A subscription that starts with a free trial charges nothing now.
      return purchase.subscription_id ? "active" : "pending";
    case "failed":
      return "past_due";
    case "canceled":
    case "refunded":
      return "canceled";
    default:
      return null;
  }
}
