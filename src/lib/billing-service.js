// Billing on the server: the free trial record, Stripe checkout through Base44
// payments, confirming a purchase before granting access, checking the
// subscription now and then, and cancelling. `admin` is the service-role client
// (entities + payments). Users can't write Billing records themselves.
import { billingState, checkoutParams, newTrialRecord, statusFromPurchase } from "./billing.js";
import { permissionsOf } from "./permissions.js";
import { teamIdOf } from "./team.js";

const unwrap = (res) => (Array.isArray(res) ? res : res?.items ?? []);
const RECHECK_MS = 6 * 3600 * 1000;

export class BillingError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

export function scopeOf(me) {
  const teamId = teamIdOf(me);
  return teamId ? { key: `team:${teamId}`, teamId, ownerId: null } : { key: `user:${me.id}`, teamId: null, ownerId: me.id };
}

async function findRecord(admin, scope) {
  return unwrap(await admin.entities.Billing.filter({ scope_key: scope.key }, { limit: 1 }))[0] || null;
}

// The account's billing record, starting the free trial the first time.
export async function ensureRecord(admin, me, now = new Date()) {
  const scope = scopeOf(me);
  const found = await findRecord(admin, scope);
  if (found) return found;
  return admin.entities.Billing.create(newTrialRecord(scope, now));
}

// Re-read an active subscription from Stripe now and then (cancellations, failed cards).
async function refresh(admin, record, now) {
  if (!record.subscription_id || !["active", "past_due"].includes(record.status)) return record;
  if (record.last_checked_at && now - new Date(record.last_checked_at) < RECHECK_MS) return record;
  try {
    const { items } = await admin.payments.listPurchases({ subscription_id: record.subscription_id });
    const status = statusFromPurchase(items?.[0]);
    const patch = { last_checked_at: now.toISOString(), ...(status && status !== "pending" && status !== record.status ? { status } : {}) };
    return (await admin.entities.Billing.update(record.id, patch)) || { ...record, ...patch };
  } catch {
    return record;
  }
}

export async function overview(admin, me, now = new Date()) {
  const record = await refresh(admin, await ensureRecord(admin, me, now), now);
  return { record: publicRecord(record), state: billingState(record, now), canManage: permissionsOf(me).admin };
}

const publicRecord = (r) => ({
  status: r.status, plan: r.plan || null, period: r.period || null, trial_ends_at: r.trial_ends_at || null,
  buyer_email: r.buyer_email || null, cancel_at_period_end: !!r.cancel_at_period_end, has_subscription: !!r.subscription_id,
});

function requireOwner(me) {
  if (!permissionsOf(me).admin) throw new BillingError("Only the team owner can manage billing.", 403);
}

export async function startCheckout(admin, me, { plan, period }, now = new Date()) {
  requireOwner(me);
  const record = await ensureRecord(admin, me, now);
  if (["active", "past_due"].includes(record.status) && record.subscription_id) {
    throw new BillingError("You already have a subscription. To change plans, email support@linetally.com.", 409);
  }
  const params = checkoutParams({ plan, period, record, buyer: { id: me.id, email: me.email }, scope: scopeOf(me), now });
  const checkout = await admin.payments.createCheckout(params);
  await admin.entities.Billing.update(record.id, { checkout_id: checkout.checkout_id });
  if (!checkout.redirect_url) throw new BillingError("Stripe didn't return a checkout page. Try again.", 502);
  return { url: checkout.redirect_url };
}

// After Stripe sends the buyer back (?session_id=...): confirm with Stripe before granting access.
export async function confirm(admin, me, { checkoutId }, now = new Date()) {
  const scope = scopeOf(me);
  const record = await ensureRecord(admin, me, now);
  const { items } = await admin.payments.listPurchases({ checkout_id: checkoutId });
  const purchase = items?.[0];
  if (!purchase) throw new BillingError("We couldn't find that checkout. If you were charged, email support@linetally.com.", 404);
  if (purchase.metadata?.scope_key !== scope.key) throw new BillingError("That checkout belongs to a different account.", 403);
  const status = statusFromPurchase(purchase);
  if (status !== "active") return { status: status || "pending", state: billingState(record, now) };
  const patch = {
    status: "active",
    plan: purchase.metadata.plan,
    period: purchase.metadata.period,
    subscription_id: purchase.subscription_id || record.subscription_id || null,
    checkout_id: checkoutId,
    buyer_email: purchase.buyer_email || me.email || null,
    cancel_at_period_end: false,
    last_checked_at: now.toISOString(),
  };
  const saved = (await admin.entities.Billing.update(record.id, patch)) || { ...record, ...patch };
  return { status: "active", state: billingState(saved, now) };
}

export async function cancel(admin, me, now = new Date()) {
  requireOwner(me);
  const record = await ensureRecord(admin, me, now);
  if (!record.subscription_id) throw new BillingError("There's no subscription to cancel.", 404);
  const res = await admin.payments.cancelSubscription(record.subscription_id, { at_period_end: true });
  const patch = { cancel_at_period_end: !!res?.cancel_at_period_end, ...(res?.status === "canceled" ? { status: "canceled" } : {}), last_checked_at: now.toISOString() };
  await admin.entities.Billing.update(record.id, patch);
  return { cancelAtPeriodEnd: patch.cancel_at_period_end };
}
