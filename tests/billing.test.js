import test from "node:test";
import assert from "node:assert/strict";
import { PLANS, annualSaving, billableSystems, billingState, canAddSystem, checkoutParams, dollars, newTrialRecord, remainingTrialDays, statusFromPurchase } from "../src/lib/billing.js";

const NOW = new Date("2026-11-29T12:00:00Z");
const scope = { key: "team:t", teamId: "t", ownerId: "o" };

test("plans match the website", () => {
  assert.deepEqual(PLANS.map((p) => [p.key, p.limit, dollars(p.month), dollars(p.year)]), [
    ["starter", 5, "$149", "$1,499"],
    ["operator", 20, "$399", "$3,999"],
    ["regional", 50, "$699", "$6,999"],
    ["portfolio", 149, "$999", "$9,999"],
  ]);
  assert.deepEqual(PLANS.map((p) => dollars(annualSaving(p))), ["$289", "$789", "$1,389", "$1,989"]);
  for (const p of PLANS) for (const c of [p.month, p.year, annualSaving(p)]) assert.equal(String(c / 100).at(-1), "9", "every price ends in 9");
});

test("free trial, then read-only", () => {
  const rec = newTrialRecord(scope, NOW);
  assert.equal(rec.trial_ends_at, "2026-12-29T12:00:00.000Z");
  assert.deepEqual(billingState(rec, NOW), { status: "trialing", daysLeft: 30, trialEndsAt: rec.trial_ends_at, limit: 50, locked: false, plan: null });
  assert.equal(billingState(rec, new Date("2026-12-28T13:00:00Z")).daysLeft, 1);
  const ended = billingState(rec, new Date("2026-12-29T12:00:01Z"));
  assert.deepEqual([ended.status, ended.locked, ended.limit], ["expired", true, 0]);
  assert.equal(billingState(null, NOW).status, "trialing");
});

test("plan limits ignore example data", () => {
  const active = billingState({ status: "active", plan: "starter", period: "month" }, NOW);
  const systems = [1, 2, 3, 4, 5].map((i) => ({ id: i })).concat([{ id: "x", is_example: true }]);
  assert.equal(billableSystems(systems), 5);
  assert.equal(canAddSystem(active, systems), false);
  assert.equal(canAddSystem(active, systems.slice(1)), true);
  assert.equal(canAddSystem(billingState({ status: "canceled" }, NOW), []), false);
  assert.equal(billingState({ status: "past_due", plan: "operator" }, NOW).locked, false, "grace while Stripe retries");
});

test("checkout carries the rest of the trial", () => {
  const rec = newTrialRecord(scope, new Date("2026-11-19T12:00:00Z")); // 10 days in
  assert.equal(remainingTrialDays(rec, NOW), 20);
  const p = checkoutParams({ plan: "operator", period: "year", record: rec, buyer: { id: "o", email: "dana@x.com" }, scope, now: NOW });
  assert.deepEqual(p.items[0].recurring.free_trial, { frequency: "day", interval: 20 });
  assert.equal(p.items[0].amount, 399900);
  assert.equal(p.items[0].name, "LineTally Operator (annual)");
  assert.deepEqual(p.metadata, { scope_key: "team:t", team_id: "t", user_id: "o", plan: "operator", period: "year" });
  assert.equal(p.success_path, "/billing");
  const after = checkoutParams({ plan: "starter", period: "month", record: { ...rec, trial_ends_at: "2026-01-01T00:00:00Z" }, buyer: {}, scope, now: NOW });
  assert.equal(after.items[0].recurring.free_trial, undefined, "no trial once it has run out");
  assert.throws(() => checkoutParams({ plan: "gold", period: "month", record: rec, scope }), /Choose a plan/);
  assert.throws(() => checkoutParams({ plan: "starter", period: "week", record: rec, scope }), /monthly or annual/);
});

test("purchase status", () => {
  assert.equal(statusFromPurchase({ status: "paid", subscription_id: "sub" }), "active");
  assert.equal(statusFromPurchase({ status: "pending", subscription_id: "sub" }), "active", "trial subscriptions charge nothing now");
  assert.equal(statusFromPurchase({ status: "pending" }), "pending");
  assert.equal(statusFromPurchase({ status: "failed" }), "past_due");
  assert.equal(statusFromPurchase({ status: "canceled" }), "canceled");
  assert.equal(statusFromPurchase(null), null);
});
