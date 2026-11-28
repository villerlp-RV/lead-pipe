import test from "node:test";
import assert from "node:assert/strict";
import { assignedNote, derivedAlerts, digestEmail, digestRecipients, emailFailedNote, missingAlerts, permissionsNote, prefsOf, unreadCount, visitNote, wants } from "../src/lib/notifications.js";

const NOW = new Date("2026-11-27T12:00:00");
const owner = { id: "o", full_name: "Dana Ops", email: "dana@x.com", team_id: "t", team_role: "owner" };
const tech = { id: "u2", full_name: "Jo Okafor", email: "jo@x.com", team_id: "t", team_role: "member", perm_read: true, perm_write: true, perm_edit: false };
const sys = (o) => ({ id: "s", name: "Cedar", state: "OH", lead_count: 38, grr_count: 22, unknown_count: 131, nonlead_count: 312, last_notice_date: "2026-03-12", ...o });

test("preferences default on and can be turned off", () => {
  assert.equal(prefsOf({}).assigned, true);
  assert.equal(prefsOf({}).digest, true);
  const u = { notify_prefs: { pace: false, digest: false } };
  assert.equal(wants(u, "pace"), false);
  assert.equal(wants(u, "deadline"), true);
  assert.equal(prefsOf({ data: { notify_prefs: { email: false } } }).email, false);
});

test("event notifications", () => {
  const a = assignedNote({ teamId: "t", assignee: tech, assigner: owner, system: sys({}), count: 3 });
  assert.deepEqual([a.user_id, a.kind, a.title, a.link, a.read], ["u2", "assigned", "3 lines assigned to you", "/field", false]);
  assert.match(a.body, /Dana Ops assigned 3 service lines in Cedar/);
  const v = visitNote({ teamId: "t", line: { id: "l", system_id: "s", address: "9 Main", assigned_by: "o" }, system: sys({}), recorderName: "Jo Okafor", material: "Non-lead" });
  assert.deepEqual([v.user_id, v.title, v.link], ["o", "Visit recorded: 9 Main", "/systems/s"]);
  assert.match(v.body, /Jo Okafor recorded Non-lead at 9 Main \(Cedar\)/);
  const p = permissionsNote({ teamId: "t", target: tech, fields: { perm_read: true, perm_write: false, perm_edit: true }, by: owner });
  assert.match(p.body, /REV \(View, Read, Edit\)/);
  const e = emailFailedNote({ teamId: "t", user: owner, failed: 3, total: 10, limited: true, kindLabel: "Annual notices" });
  assert.equal(e.title, "Email sending limit reached");
});

test("deadline and pace alerts, de-duplicated", () => {
  const systems = [sys({}), sys({ id: "h", name: "Harlan", last_notice_date: null })];
  const alerts = derivedAlerts(systems, owner, "t", NOW);
  const dl = alerts.filter((a) => a.kind === "deadline");
  assert.deepEqual(dl.map((a) => a.title), ["Overdue: Annual notice (none on record)"]);
  assert.equal(dl[0].dedupe_key, "deadline:h:notice:overdue:2026-11-27");
  const pace = alerts.filter((a) => a.kind === "pace");
  assert.equal(pace.length, 1, "one summary pace alert, not one per system");
  assert.equal(pace[0].title, "2 systems still short of 95% known");
  assert.match(pace[0].body, /^212 unknown lines to identify before 1 Nov 2027: Cedar, Harlan\.$/);
  assert.equal(pace[0].dedupe_key, "pace:unknown:2026-11");
  assert.deepEqual(derivedAlerts(systems, tech, "t", NOW), [], "members without Edit get none");
  assert.deepEqual(missingAlerts(alerts, [{ dedupe_key: dl[0].dedupe_key }]).map((a) => a.kind), ["pace"]);
  assert.equal(unreadCount([{ kind: "pace", read: false }, { kind: "deadline", read: false }, { kind: "deadline", read: true }], { notify_prefs: { pace: false } }), 1);
});

test("weekly digest", () => {
  const lines = [
    { id: "1", system_id: "s", address: "1 A", assignment_status: "done", assigned_to: "u2", assigned_to_name: "Jo Okafor", completed_at: "2026-11-25T10:00:00Z" },
    { id: "2", system_id: "s", address: "2 A", assignment_status: "open", assigned_to: "u2", assigned_to_name: "Jo Okafor", assigned_at: "2026-11-01T10:00:00Z" },
  ];
  const d = digestEmail({ systems: [sys({}), sys({ id: "h", name: "Harlan <b>", last_notice_date: null })], lines, recipient: owner, profile: { business_name: "Tri-County" }, appUrl: "https://app.linetally.com", now: NOW });
  assert.equal(d.subject, "LineTally weekly: 1 overdue, 0 due soon · week of Nov 27, 2026");
  assert.match(d.html, /Hi Dana/);
  assert.match(d.html, /Harlan &lt;b&gt;/);
  assert.match(d.html, /1 visit<\/li>|1 visit recorded/);
  assert.match(d.html, /Jo Okafor: 1 recorded, 1 open/);
  assert.match(d.html, /href="https:\/\/app.linetally.com\/compliance"/);
  assert.match(d.text, /Overdue · Harlan/);
  assert.deepEqual(digestRecipients([owner, tech, { ...owner, id: "x", notify_prefs: { digest: false } }]).map((u) => u.id), ["o"]);
});

import { myDigest, planDigests, sendAll } from "../src/lib/digest-service.js";

test("plans digests for opted-in owners/Edit members and personal accounts", async () => {
  const db = {
    Team: [{ id: "t" }, { id: "empty" }],
    User: [owner, tech, { id: "e", email: "e@x.com", team_id: "t", team_role: "member", perm_edit: true, notify_prefs: { digest: false } },
      { id: "solo", email: "solo@x.com", full_name: "Sam Solo", team_id: null }, { id: "solo2", email: "s2@x.com", team_id: null }],
    WaterSystem: [sys({ team_id: "t" }), sys({ id: "p", name: "Pine", team_id: null, created_by_id: "solo" })],
    ServiceLine: [],
    CompanyProfile: [{ team_id: "t", business_name: "Tri-County" }],
  };
  const match = (r, q) => Object.entries(q).every(([k, v]) => (r[k] ?? null) === v);
  const admin = { entities: new Proxy({}, { get: (_, n) => ({ list: async () => ({ items: db[n] }), filter: async (q) => ({ items: db[n].filter((r) => match(r, q)) }) }) }) };
  const plan = await planDigests(admin, { appUrl: "https://app.linetally.com", now: NOW });
  assert.deepEqual(plan.map((p) => p.to), ["dana@x.com", "solo@x.com"]);
  const sent = [];
  const sender = { integrations: { Core: { SendEmail: async (m) => { if (m.to === "solo@x.com") throw new Error("nope"); sent.push(m); } } } };
  const r = await sendAll(sender, plan);
  assert.deepEqual([r.sent, r.failed, sent[0].from_name], [1, 1, "LineTally"]);
  const mine = await myDigest(admin, { integrations: { Core: { SendEmail: async () => {} } } }, tech, { appUrl: "x", now: NOW });
  assert.equal(mine.to, "jo@x.com");
  await assert.rejects(myDigest(admin, sender, { id: "solo2", email: "s2@x.com" }, { appUrl: "x" }), /Add a water system first/);
});
