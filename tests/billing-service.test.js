import test from "node:test";
import assert from "node:assert/strict";
import * as billing from "../src/lib/billing-service.js";

const NOW = new Date("2026-11-29T12:00:00Z");
const owner = { id: "o", email: "dana@x.com", team_id: "t", team_role: "owner" };
const member = { id: "m", email: "jo@x.com", team_id: "t", team_role: "member", perm_edit: true };
const solo = { id: "s", email: "sam@x.com" };

function fakeAdmin() {
  const db = { Billing: [] };
  const purchases = [];
  const calls = [];
  let n = 0;
  const match = (r, q) => Object.entries(q).every(([k, v]) => (r[k] ?? null) === v);
  return {
    db, purchases, calls,
    entities: {
      Billing: {
        filter: async (q) => ({ items: db.Billing.filter((r) => match(r, q)) }),
        create: async (d) => { const r = { ...d, id: `b${++n}` }; db.Billing.push(r); return r; },
        update: async (id, d) => Object.assign(db.Billing.find((r) => r.id === id), d),
      },
    },
    payments: {
      createCheckout: async (p) => { calls.push(["createCheckout", p]); return { checkout_id: `cs_${++n}`, redirect_url: "https://checkout.stripe.com/c/pay/x", amount_total: 0 }; },
      listPurchases: async (q) => ({ items: purchases.filter((p) => match(p, q)) }),
      cancelSubscription: async (id, o) => { calls.push(["cancel", id, o]); return { subscription_id: id, status: "active", cancel_at_period_end: true }; },
    },
  };
}

test("first visit starts a 30-day trial for the team, read by everyone", async () => {
  const admin = fakeAdmin();
  const a = await billing.overview(admin, owner, NOW);
  assert.deepEqual([a.state.status, a.state.daysLeft, a.canManage], ["trialing", 30, true]);
  const b = await billing.overview(admin, member, NOW);
  assert.deepEqual([b.state.status, b.canManage, admin.db.Billing.length], ["trialing", false, 1], "same team record, not a second trial");
  await billing.overview(admin, solo, NOW);
  assert.deepEqual(admin.db.Billing.map((r) => r.scope_key), ["team:t", "user:s"]);
});

test("only the owner can buy; checkout carries the rest of the trial", async () => {
  const admin = fakeAdmin();
  await assert.rejects(billing.startCheckout(admin, member, { plan: "operator", period: "month" }, NOW), /Only the team owner/);
  const r = await billing.startCheckout(admin, owner, { plan: "operator", period: "month" }, NOW);
  assert.equal(r.url, "https://checkout.stripe.com/c/pay/x");
  const params = admin.calls[0][1];
  assert.deepEqual(params.items[0].recurring.free_trial, { frequency: "day", interval: 30 });
  assert.equal(params.metadata.scope_key, "team:t");
  assert.equal(admin.db.Billing[0].checkout_id, "cs_2");
});

test("confirming a checkout: verified with Stripe and tied to this account", async () => {
  const admin = fakeAdmin();
  await billing.startCheckout(admin, owner, { plan: "operator", period: "year" }, NOW);
  admin.purchases.push({ checkout_id: "cs_other", status: "paid", metadata: { scope_key: "team:zzz", plan: "portfolio", period: "year" } });
  await assert.rejects(billing.confirm(admin, owner, { checkoutId: "cs_other" }, NOW), /different account/);
  await assert.rejects(billing.confirm(admin, owner, { checkoutId: "nope" }, NOW), /couldn't find that checkout/);
  admin.purchases.push({ checkout_id: "cs_2", status: "pending", subscription_id: "sub_1", buyer_email: "billing@tri.com", metadata: { scope_key: "team:t", plan: "operator", period: "year" } });
  const ok = await billing.confirm(admin, owner, { checkoutId: "cs_2" }, NOW);
  assert.deepEqual([ok.status, ok.state.status, ok.state.limit], ["active", "active", 20]);
  const rec = admin.db.Billing[0];
  assert.deepEqual([rec.plan, rec.period, rec.subscription_id, rec.buyer_email], ["operator", "year", "sub_1", "billing@tri.com"]);
  await assert.rejects(billing.startCheckout(admin, owner, { plan: "portfolio", period: "month" }, NOW), /already have a subscription/);
});

test("cancellations and failed cards are picked up; cancel at period end", async () => {
  const admin = fakeAdmin();
  await billing.ensureRecord(admin, owner, NOW);
  Object.assign(admin.db.Billing[0], { status: "active", plan: "starter", period: "month", subscription_id: "sub_9", last_checked_at: "2026-11-01T00:00:00Z" });
  admin.purchases.push({ subscription_id: "sub_9", status: "canceled" });
  const o = await billing.overview(admin, owner, NOW);
  assert.deepEqual([o.state.status, o.state.locked], ["canceled", true]);
  Object.assign(admin.db.Billing[0], { status: "active", last_checked_at: NOW.toISOString() });
  admin.purchases[0].status = "failed";
  assert.equal((await billing.overview(admin, owner, NOW)).state.status, "active", "not re-checked within 6 hours");
  const later = new Date(NOW.getTime() + 7 * 3600 * 1000);
  assert.equal((await billing.overview(admin, owner, later)).state.status, "past_due");
  const c = await billing.cancel(admin, owner, later);
  assert.deepEqual([c.cancelAtPeriodEnd, admin.calls.at(-1)], [true, ["cancel", "sub_9", { at_period_end: true }]]);
  await assert.rejects(billing.cancel(admin, member, later), /Only the team owner/);
});
