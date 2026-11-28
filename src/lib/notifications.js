// Notifications: in-app alerts (the bell) and the weekly email digest.
// Pure functions, unit-tested. Records are created where the event happens
// (assigning, syncing a visit, changing permissions, a failed email batch);
// deadline and pace alerts are derived from the data, de-duplicated by key.
import { deadlines, fieldActivity, programYear, replacementPace, unknownPace } from "./compliance.js";
import { escapeHtml, wrapHtml } from "./email.js";
import { formatDate, todayIso } from "./lcri.js";
import { permissionCode, permissionsOf } from "./permissions.js";

export const NOTIFY_KINDS = [
  { key: "assigned", label: "Lines assigned to me" },
  { key: "visit", label: "Visits recorded on lines I assigned" },
  { key: "deadline", label: "Requirements overdue or due within 14 days" },
  { key: "pace", label: "Systems falling behind pace" },
  { key: "permissions", label: "Changes to my permissions" },
  { key: "email", label: "Email batches that failed" },
  { key: "sync", label: "Visits stuck on this phone" },
];
export const ALERT_DAYS = 14;

const raw = (u, k) => u?.[k] ?? u?.data?.[k];

// Everything on unless the user turned it off; the digest is on by default.
export function prefsOf(user) {
  const saved = raw(user, "notify_prefs") || {};
  const out = Object.fromEntries(NOTIFY_KINDS.map((k) => [k.key, saved[k.key] !== false]));
  out.digest = saved.digest !== false;
  return out;
}
export const wants = (user, kind) => prefsOf(user)[kind] !== false;

const note = (o) => ({ read: false, ...o });
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function assignedNote({ teamId, assignee, assigner, system, count }) {
  return note({
    team_id: teamId, user_id: assignee.id, kind: "assigned",
    title: `${plural(count, "line")} assigned to you`,
    body: `${assigner?.full_name || assigner?.email || "The office"} assigned ${plural(count, "service line")} in ${system.name}.`,
    link: "/field", system_id: system.id,
  });
}

export function visitNote({ teamId, line, system, recorderName, material }) {
  return note({
    team_id: teamId, user_id: line.assigned_by, kind: "visit",
    title: `Visit recorded: ${line.address}`,
    body: `${recorderName || "A field tech"} recorded ${material ? `${material} at ` : ""}${line.address}${system ? ` (${system.name})` : ""}.`,
    link: `/systems/${line.system_id}`, system_id: line.system_id, line_id: line.id,
  });
}

export function permissionsNote({ teamId, target, fields, by }) {
  const p = { view: true, read: !!fields.perm_read, write: !!fields.perm_write, edit: !!fields.perm_edit };
  return note({
    team_id: teamId, user_id: target.id, kind: "permissions",
    title: "Your permissions changed",
    body: `${by?.full_name || "The team owner"} set your access to ${permissionCode(p)} (View${p.read ? ", Read" : ""}${p.write ? ", Write" : ""}${p.edit ? ", Edit" : ""}).`,
    link: "/",
  });
}

export function emailFailedNote({ teamId, user, failed, total, limited, kindLabel }) {
  return note({
    team_id: teamId, user_id: user.id, kind: "email",
    title: limited ? "Email sending limit reached" : `${plural(failed, "email")} failed`,
    body: limited
      ? `${kindLabel}: Base44's sending limit stopped the batch. ${failed} of ${total} weren't sent; send them again later.`
      : `${kindLabel}: ${failed} of ${total} couldn't be sent. See Email → History for the reasons.`,
    link: "/email",
  });
}

// Deadline and pace alerts for someone who manages the systems (owner/Edit).
export function derivedAlerts(systems, user, teamId, now = new Date()) {
  if (!permissionsOf(user).edit) return [];
  const out = [];
  for (const d of deadlines(systems, now)) {
    if (d.status === "done" || d.days > ALERT_DAYS) continue;
    const overdue = d.status === "overdue";
    out.push(note({
      team_id: teamId, user_id: user.id, kind: "deadline",
      title: `${overdue ? "Overdue" : `Due ${d.days === 0 ? "today" : `in ${plural(d.days, "day")}`}`}: ${d.label}`,
      body: `${d.systemName} · ${d.cite} · ${d.neverSent ? "never sent" : `due ${formatDate(d.date)}`}`,
      link: "/compliance", system_id: d.systemId,
      dedupe_key: `deadline:${d.systemId}:${d.key}:${overdue ? "overdue" : "soon"}:${d.date}`,
    }));
  }
  // Pace: one summary alert per month for each kind, naming the systems.
  const month = todayIso(now).slice(0, 7);
  const names = (list) => (list.length <= 3 ? list.join(", ") : `${list.slice(0, 3).join(", ")} and ${list.length - 3} more`);
  const replaceBehind = programYear(now) ? systems.filter((s) => replacementPace(s, now).status === "behind") : [];
  if (replaceBehind.length) {
    out.push(note({
      team_id: teamId, user_id: user.id, kind: "pace",
      title: `${plural(replaceBehind.length, "system")} behind on replacements`,
      body: `${names(replaceBehind.map((s) => s.name))} ${replaceBehind.length === 1 ? "is" : "are"} below a 10% a year average.`,
      link: "/compliance", dedupe_key: `pace:replace:${month}`,
    }));
  }
  const unknowns = systems
    .map((s) => ({ s, u: unknownPace(s, [], now) }))
    .filter(({ u }) => u.status !== "done" && u.status !== "no_unknowns" && u.monthsLeft <= 12 && u.toGo > 0);
  if (unknowns.length) {
    const total = unknowns.reduce((a, { u }) => a + u.toGo, 0);
    out.push(note({
      team_id: teamId, user_id: user.id, kind: "pace",
      title: `${plural(unknowns.length, "system")} still short of 95% known`,
      body: `${total.toLocaleString("en-US")} unknown lines to identify before 1 Nov 2027: ${names(unknowns.map(({ s }) => s.name))}.`,
      link: "/compliance", dedupe_key: `pace:unknown:${month}`,
    }));
  }
  return out;
}

// Only alerts that haven't been created before (by dedupe key).
export function missingAlerts(candidates, existing) {
  const have = new Set(existing.map((n) => n.dedupe_key).filter(Boolean));
  return candidates.filter((c) => !c.dedupe_key || !have.has(c.dedupe_key));
}

export const unreadCount = (list, user) => list.filter((n) => !n.read && wants(user, n.kind)).length;

// ---- Weekly digest
export function digestEmail({ systems, lines, recipient, profile, appUrl, now = new Date() }) {
  const dl = deadlines(systems, now).filter((d) => d.status === "overdue" || (d.status !== "done" && d.days <= ALERT_DAYS));
  const act = fieldActivity(lines, systems, now);
  const unknownBehind = systems.map((s) => unknownPace(s, lines.filter((l) => l.system_id === s.id), now)).filter((p) => p.status === "behind");
  const yr = programYear(now);
  const replaceBehind = yr ? systems.map((s) => replacementPace(s, now)).filter((p) => p.status === "behind") : [];
  const first = (recipient.full_name || "").split(" ")[0] || "there";
  const subject = `LineTally weekly: ${dl.filter((d) => d.status === "overdue").length} overdue, ${dl.filter((d) => d.status !== "overdue").length} due soon · week of ${formatDate(todayIso(now))}`;
  const li = (items) => `<ul style="margin:0 0 14px;padding-left:20px;">${items.join("")}</ul>`;
  const h = (t) => `<h2 style="font-size:16px;margin:18px 0 8px;">${escapeHtml(t)}</h2>`;
  const parts = [
    `<p style="margin:0 0 12px;">Hi ${escapeHtml(first)}, here's where your ${systems.length} water ${systems.length === 1 ? "system stands" : "systems stand"} this week.</p>`,
    h(dl.length ? "Overdue and due in the next 14 days" : "Nothing overdue or due in the next 14 days"),
    dl.length ? li(dl.map((d) => `<li><b>${escapeHtml(d.status === "overdue" ? "Overdue" : formatDate(d.date))}</b> · ${escapeHtml(d.systemName)}: ${escapeHtml(d.label)} <span style="color:#5b6770;">(${escapeHtml(d.cite)})</span></li>`)) : "",
    h("Field work last week"),
    li([
      `<li>${plural(act.week, "visit")} recorded, ${act.open} open</li>`,
      act.oldest ? `<li>Oldest open: ${escapeHtml(act.oldest.address)} (${escapeHtml(act.oldest.systemName)}), ${plural(act.oldest.days, "day")}, ${escapeHtml(act.oldest.tech || "unassigned")}</li>` : "",
      ...act.techs.map((t) => `<li>${escapeHtml(t.name)}: ${t.week} recorded, ${t.open} open</li>`),
    ]),
    ...(unknownBehind.length ? [h("Behind on identifying unknown lines"), li(unknownBehind.map((p) => `<li>${escapeHtml(p.systemName)}: ${p.toGo} to go, about ${p.perMonth} a month needed; ${p.recent} identified in the last 30 days</li>`))] : []),
    ...(replaceBehind.length ? [h("Behind on replacements"), li(replaceBehind.map((p) => `<li>${escapeHtml(p.systemName)}: ${p.completed} completed, ${p.dueByNow} due by now</li>`))] : []),
    `<p style="margin:16px 0 0;"><a href="${escapeHtml(appUrl)}/compliance" style="display:inline-block;background:#1f6f99;color:#ffffff;text-decoration:none;padding:10px 16px;border-radius:6px;font-weight:bold;">Open the compliance dashboard</a></p>`,
    `<p style="margin:14px 0 0;color:#5b6770;font-size:13px;">You get this weekly digest as a LineTally team member. Turn it off from the bell → Settings.</p>`,
  ];
  const text = [
    `Hi ${first}, here's where your ${systems.length} water systems stand this week.`, "",
    dl.length ? "Overdue and due in the next 14 days:" : "Nothing overdue or due in the next 14 days.",
    ...dl.map((d) => `- ${d.status === "overdue" ? "Overdue" : formatDate(d.date)} · ${d.systemName}: ${d.label} (${d.cite})`), "",
    `Field work last week: ${act.week} visits recorded, ${act.open} open.`,
    ...unknownBehind.map((p) => `- Behind on unknowns: ${p.systemName}, ${p.toGo} to go`),
    ...replaceBehind.map((p) => `- Behind on replacements: ${p.systemName}`), "",
    `Compliance dashboard: ${appUrl}/compliance`,
  ].join("\n");
  return { subject, html: wrapHtml(profile, "Your week in LineTally", parts.join("")), text, counts: { due: dl.length, visits: act.week } };
}

// Who gets a team's digest: owner and Edit members who haven't turned it off.
export const digestRecipients = (users) => users.filter((u) => permissionsOf(u).edit && prefsOf(u).digest && u.email);
