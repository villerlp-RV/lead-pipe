// Weekly digest: builds each recipient's email from their team's (or personal
// account's) systems and lines, and sends it. Runs with the service role from
// the Monday workflow (all teams) or for one signed-in user on request.
import { digestEmail, digestRecipients } from "./notifications.js";
import { teamIdOf } from "./team.js";

const unwrap = (res) => (Array.isArray(res) ? res : res?.items ?? []);

async function scopeData(admin, scope) {
  const q = scope.teamId ? { team_id: scope.teamId } : { team_id: null, created_by_id: scope.userId };
  const [systems, lines, profiles] = await Promise.all([
    admin.entities.WaterSystem.filter(q, { limit: 1000 }).then(unwrap),
    admin.entities.ServiceLine.filter(q, { limit: 5000 }).then(unwrap),
    admin.entities.CompanyProfile.filter({ team_id: scope.teamId ?? null, ...(scope.teamId ? {} : { created_by_id: scope.userId }) }, { limit: 1 }).then(unwrap).catch(() => []),
  ]);
  return { systems, lines, profile: profiles[0] || null };
}

// Every digest to send this week: one per opted-in owner/Edit member, plus
// personal accounts with systems.
export async function planDigests(admin, { appUrl, now = new Date() }) {
  const out = [];
  const teams = await admin.entities.Team.list({ limit: 1000 }).then(unwrap);
  for (const team of teams) {
    const recipients = digestRecipients(await admin.entities.User.filter({ team_id: team.id }, { limit: 500 }).then(unwrap));
    if (!recipients.length) continue;
    const data = await scopeData(admin, { teamId: team.id });
    if (!data.systems.length) continue;
    for (const r of recipients) out.push({ to: r.email, ...digestEmail({ ...data, recipient: r, appUrl, now }) });
  }
  const solo = digestRecipients(await admin.entities.User.filter({ team_id: null }, { limit: 1000 }).then(unwrap).catch(() => []));
  for (const u of solo) {
    const data = await scopeData(admin, { userId: u.id });
    if (data.systems.length) out.push({ to: u.email, ...digestEmail({ ...data, recipient: u, appUrl, now }) });
  }
  return out;
}

export async function sendAll(sender, emails, fromName = "LineTally") {
  const result = { sent: 0, failed: 0, errors: [] };
  for (const e of emails) {
    try {
      await sender.integrations.Core.SendEmail({ to: e.to, subject: e.subject, html: e.html, text: e.text, from_name: fromName });
      result.sent += 1;
    } catch (err) {
      result.failed += 1;
      result.errors.push(`${e.to}: ${String(err?.message || err).slice(0, 200)}`);
    }
  }
  return result;
}

// "Email me this week's digest": the caller's own scope, sent to them.
export async function myDigest(admin, sender, me, { appUrl, now = new Date() }) {
  if (!me?.email) throw new Error("Your account has no email address.");
  const teamId = teamIdOf(me);
  const data = await scopeData(admin, teamId ? { teamId } : { userId: me.id });
  if (!data.systems.length) throw new Error("Add a water system first; the digest summarises your systems.");
  const email = { to: me.email, ...digestEmail({ ...data, recipient: me, appUrl, now }) };
  const r = await sendAll(sender, [email], data.profile?.business_name || "LineTally");
  if (r.failed) throw new Error(r.errors[0] || "Couldn't send the digest.");
  return { to: me.email, subject: email.subject };
}
