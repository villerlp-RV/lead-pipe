import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { Bell, CheckCheck, Settings } from "lucide-react";
import { base44 } from "@/api/base44Client";
import { useAuth } from "@/lib/AuthContext";
import { unwrap, useData } from "@/lib/DataContext";
import { useOffline } from "@/lib/OfflineQueue";
import { Modal } from "@/components/lcri/bits";
import { notify } from "@/components/lcri/notify";
import { NOTIFY_KINDS, derivedAlerts, missingAlerts, prefsOf, wants } from "@/lib/notifications";
import { sendMyDigest } from "@/lib/server-fns";
import { todayIso } from "@/lib/lcri";

function ago(iso) {
  if (!iso) return "";
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  return d < 7 ? `${d} d ago` : new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

// Loads my notifications, keeps them live, and adds deadline/pace alerts once a day.
function useNotifications() {
  const { user } = useAuth();
  const { systems, teamId } = useData();
  const [list, setList] = useState([]);
  const userId = user?.id;

  const load = useCallback(async () => {
    if (!userId) return;
    try {
      setList(unwrap(await base44.entities.Notification.filter({ user_id: userId }, { sort: "-created_date", limit: 100 })));
    } catch {
      /* keep what we have */
    }
  }, [userId]);

  useEffect(() => {
    load();
    let off = null;
    let timer;
    try {
      off = base44.entities.Notification.subscribe(() => {
        clearTimeout(timer);
        timer = setTimeout(load, 300);
      });
    } catch {
      /* realtime unavailable: the interval below still refreshes */
    }
    const poll = setInterval(load, 120000);
    return () => {
      clearInterval(poll);
      clearTimeout(timer);
      try {
        off?.();
      } catch {
        /* closed */
      }
    };
  }, [load]);

  // Deadline and pace alerts, checked once per day per person on this device.
  useEffect(() => {
    if (!userId || !systems?.length) return;
    const key = `lt-alerts-${userId}-${todayIso()}`;
    try {
      if (sessionStorage.getItem(key)) return;
      sessionStorage.setItem(key, "1");
    } catch {
      /* storage blocked: check anyway */
    }
    (async () => {
      const candidates = derivedAlerts(systems, user, teamId ?? null);
      if (!candidates.length) return;
      const existing = unwrap(await base44.entities.Notification.filter({ user_id: userId }, { limit: 500 }).catch(() => []));
      const todo = missingAlerts(candidates, existing);
      for (const n of todo) await base44.entities.Notification.create(n).catch(() => {});
      if (todo.length) load();
    })();
  }, [userId, systems, teamId, user, load]);

  const markRead = useCallback(async (ids) => {
    setList((l) => l.map((n) => (ids.includes(n.id) ? { ...n, read: true } : n)));
    for (const id of ids) await base44.entities.Notification.update(id, { read: true }).catch(() => {});
  }, []);

  return { list, markRead, reload: load };
}

function NotificationSettings({ open, onClose }) {
  const { user, refresh } = useAuth();
  const [prefs, setPrefs] = useState(() => prefsOf(user));
  const [saving, setSaving] = useState(false);
  const [sending, setSending] = useState(false);
  const sendDigest = useServerFn(sendMyDigest);
  useEffect(() => {
    if (open) setPrefs(prefsOf(user));
  }, [open, user]);

  const save = async () => {
    setSaving(true);
    try {
      await base44.auth.updateMe({ notify_prefs: prefs });
      await refresh();
      notify("Notification settings saved");
      onClose();
    } catch {
      notify("Couldn't save your settings. Try again.", "error");
    } finally {
      setSaving(false);
    }
  };
  const digestNow = async () => {
    setSending(true);
    try {
      const r = await sendDigest();
      notify(`This week's digest was sent to ${r.to}`);
    } catch (e) {
      notify(e?.message || "Couldn't send the digest.", "error");
    } finally {
      setSending(false);
    }
  };

  return (
    <Modal open={open} title="Notification settings" onClose={onClose}>
      <div className="form">
        <fieldset className="plain">
          <legend className="field-label">Show these alerts under the bell</legend>
          {NOTIFY_KINDS.map((k) => (
            <label key={k.key} className="check">
              <input type="checkbox" checked={prefs[k.key]} onChange={(e) => setPrefs((p) => ({ ...p, [k.key]: e.target.checked }))} /> {k.label}
            </label>
          ))}
        </fieldset>
        <fieldset className="plain">
          <legend className="field-label">Weekly digest</legend>
          <label className="check">
            <input type="checkbox" checked={prefs.digest} onChange={(e) => setPrefs((p) => ({ ...p, digest: e.target.checked }))} />
            Email me a summary every Monday morning (team owners and members with Edit access)
          </label>
          <div>
            <button type="button" className="btn btn--sm" onClick={digestNow} disabled={sending}>{sending ? "Sending…" : "Email me this week's digest now"}</button>
          </div>
        </fieldset>
        <div className="actions">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="button" className="btn btn--primary" onClick={save} disabled={saving}>{saving ? "Saving…" : "Save"}</button>
        </div>
      </div>
    </Modal>
  );
}

// The bell in the header: unread count, a list of recent alerts, settings.
export default function NotificationBell() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const { list, markRead } = useNotifications();
  const { summary, online } = useOffline();
  const [open, setOpen] = useState(false);
  const [settings, setSettings] = useState(false);
  const [top, setTop] = useState(null); // phone: pin the panel below the bell, full width
  const box = useRef(null);
  const toggle = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    setTop(window.innerWidth < 640 ? r.bottom + 6 : null);
    setOpen((o) => !o);
  };

  // Local alert: visits that couldn't upload from this device.
  const local = useMemo(
    () => (wants(user, "sync") && summary.failed
      ? [{ id: "local-sync", kind: "sync", read: false, title: `${summary.failed} ${summary.failed === 1 ? "visit" : "visits"} couldn't upload`, body: online ? "Open Field work to retry or discard them." : "You're offline. They'll retry when you're back online.", link: "/field" }]
      : []),
    [user, summary.failed, online]
  );
  const shown = [...local, ...list.filter((n) => wants(user, n.kind))].slice(0, 40);
  const unread = shown.filter((n) => !n.read).length;

  useEffect(() => {
    if (!open) return undefined;
    const close = (e) => {
      if (box.current && !box.current.contains(e.target)) setOpen(false);
    };
    const esc = (e) => e.key === "Escape" && setOpen(false);
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);

  const go = (n) => {
    if (!n.read && !n.id.startsWith("local-")) markRead([n.id]);
    setOpen(false);
    if (n.link) navigate({ to: n.link });
  };

  return (
    <div className="bell" ref={box}>
      <button type="button" className="icon-btn bell-btn" onClick={toggle} aria-label={unread ? `Notifications, ${unread} unread` : "Notifications"} aria-expanded={open}>
        <Bell size={18} />
        {unread > 0 && <span className="bell-badge" aria-hidden="true">{unread > 9 ? "9+" : unread}</span>}
      </button>
      {open && (
        <div className={top === null ? "bell-panel" : "bell-panel bell-panel--pinned"} style={top === null ? undefined : { top }} role="dialog" aria-label="Notifications">
          <div className="bell-h">
            <b>Notifications</b>
            <span className="bell-actions">
              {unread > 0 && (
                <button type="button" className="linkbtn" onClick={() => markRead(shown.filter((n) => !n.read && !n.id.startsWith("local-")).map((n) => n.id))}>
                  <CheckCheck size={14} /> Mark all read
                </button>
              )}
              <button type="button" className="icon-btn" onClick={() => { setOpen(false); setSettings(true); }} aria-label="Notification settings"><Settings size={16} /></button>
            </span>
          </div>
          {shown.length ? (
            <ul className="bell-list">
              {shown.map((n) => (
                <li key={n.id}>
                  <button type="button" className={n.read ? "bell-item" : "bell-item is-unread"} onClick={() => go(n)}>
                    <span className={`bell-kind bell-kind--${n.kind}`} aria-hidden="true" />
                    <span className="bell-text">
                      <b>{n.title}</b>
                      {n.body && <span>{n.body}</span>}
                      {n.created_date && <small className="muted">{ago(n.created_date)}</small>}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted bell-empty">You&apos;re all caught up.</p>
          )}
        </div>
      )}
      <NotificationSettings open={settings} onClose={() => setSettings(false)} />
    </div>
  );
}
