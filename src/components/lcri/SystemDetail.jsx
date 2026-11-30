import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { Check, Pencil, Plus, Trash2, UserPlus } from "lucide-react";
import { base44 } from "@/api/base44Client";
import { useAuth } from "@/lib/AuthContext";
import { linesFor, useData } from "@/lib/DataContext";
import { notify } from "@/components/lcri/notify";
import { MaterialBar, Modal, ReadinessPill } from "@/components/lcri/bits";
import SystemForm from "@/components/lcri/SystemForm";
import ReportButton from "@/components/lcri/ReportButton";
import ImportLines from "@/components/lcri/ImportLines";
import { LineAttachments } from "@/components/lcri/Attachments";
import { FilterBar } from "@/components/lcri/FilterBar";
import { EMPTY_LINE_FILTER, LINE_FILTER_OPTIONS, filterLines, isFiltered } from "@/lib/filters";
import { ConnectorCell, LineDetails, MaterialCell, NonLeadTypeSelect } from "@/components/lcri/pipe-bits";
import { connectorSummary } from "@/lib/pipes";
import { pageSlice } from "@/lib/paging";
import { assignedNote } from "@/lib/notifications";
import { replacementPlan, systemReport } from "@/lib/report";
import { AddLinePhotos, AssignmentCell, PhotoGallery } from "@/components/lcri/field-bits";
import { useMembers } from "@/components/lcri/useMembers";
import { assignPatch, photosOf, unassignPatch } from "@/lib/fieldwork";
import {
  ID_METHODS, MATERIALS, checklist, counts, countsAfterChange, fmt, readiness,
  replacementPool, todayIso, totalLines, yearOneTarget,
} from "@/lib/lcri";

function VerifyControls({ line, onSave }) {
  const [material, setMaterial] = useState("");
  const [method, setMethod] = useState(ID_METHODS[0]);
  const [type, setType] = useState("");
  const [saving, setSaving] = useState(false);
  const save = async () => {
    setSaving(true);
    try {
      await onSave(line, material, method, material === "non_lead" ? type : "");
    } finally {
      setSaving(false);
    }
  };
  return (
    <span className="inline-form">
      <select id={`mat-${line.id}`} aria-label={`Material found at ${line.address}`} value={material} onChange={(e) => setMaterial(e.target.value)}>
        <option value="">Material found…</option>
        {MATERIALS.filter((m) => m.value !== "unknown").map((m) => (
          <option key={m.value} value={m.value}>{m.label}</option>
        ))}
      </select>
      {material === "non_lead" && <NonLeadTypeSelect id={`type-${line.id}`} value={type} onChange={setType} />}
      <select id={`meth-${line.id}`} aria-label="How it was identified" value={method} onChange={(e) => setMethod(e.target.value)}>
        {ID_METHODS.map((m) => <option key={m}>{m}</option>)}
      </select>
      <button type="button" className="btn btn--sm btn--primary" disabled={!material || saving} onClick={save}>
        {saving ? "Saving…" : "Save"}
      </button>
    </span>
  );
}

function AddLineForm({ onAdd }) {
  const [address, setAddress] = useState("");
  const [material, setMaterial] = useState("unknown");
  const [method, setMethod] = useState("");
  const [type, setType] = useState("");
  const [saving, setSaving] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    if (!address.trim()) return;
    setSaving(true);
    try {
      await onAdd({
        address: address.trim(),
        material,
        ...(material === "non_lead" && type ? { material_type: type } : {}),
        identification_method: material === "unknown" ? "" : method || ID_METHODS[0],
      });
      setAddress("");
      setMaterial("unknown");
      setMethod("");
      setType("");
    } finally {
      setSaving(false);
    }
  };
  return (
    <form className="inline-form add-line" onSubmit={submit}>
      <input id="new-line-address" aria-label="Service address" placeholder="Service address" value={address} onChange={(e) => setAddress(e.target.value)} />
      <select id="new-line-material" aria-label="Material" value={material} onChange={(e) => setMaterial(e.target.value)}>
        {MATERIALS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
      </select>
      {material === "non_lead" && <NonLeadTypeSelect id="new-line-type" value={type} onChange={setType} />}
      {material !== "unknown" && (
        <select id="new-line-method" aria-label="How it was identified" value={method || ID_METHODS[0]} onChange={(e) => setMethod(e.target.value)}>
          {ID_METHODS.map((m) => <option key={m}>{m}</option>)}
        </select>
      )}
      <button type="submit" className="btn btn--sm" disabled={!address.trim() || saving}>
        <Plus size={14} /> Add line
      </button>
    </form>
  );
}

// "101–200 of 2,350 · ‹ Prev  Page 2 of 24  Next ›"
function Pager({ view, total, onPage }) {
  return (
    <nav className="card-sub pager" aria-label="Service line pages">
      <span className="muted">
        {fmt(view.from)}–{fmt(view.to)} of {fmt(total)}
      </span>
      <span className="row-actions">
        <button type="button" className="btn btn--sm" disabled={view.page === 1} onClick={() => onPage(1)} aria-label="First page">«</button>
        <button type="button" className="btn btn--sm" disabled={view.page === 1} onClick={() => onPage(view.page - 1)}>‹ Prev</button>
        <label className="pager-jump">
          Page{" "}
          <select value={view.page} onChange={(e) => onPage(Number(e.target.value))} aria-label="Go to page">
            {Array.from({ length: view.pages }, (_, i) => <option key={i + 1} value={i + 1}>{i + 1}</option>)}
          </select>{" "}
          of {fmt(view.pages)}
        </label>
        <button type="button" className="btn btn--sm" disabled={view.page === view.pages} onClick={() => onPage(view.page + 1)}>Next ›</button>
        <button type="button" className="btn btn--sm" disabled={view.page === view.pages} onClick={() => onPage(view.pages)} aria-label="Last page">»</button>
      </span>
    </nav>
  );
}

export default function SystemDetail({ id }) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { systems, loading, updateSystem, reload, teamId, lineVersion, can } = useData();
  const members = useMembers();
  const [selected, setSelected] = useState(() => new Set());
  const [assignee, setAssignee] = useState("");
  const [assigning, setAssigning] = useState(false);
  const system = (systems || []).find((s) => s.id === id);
  const [lines, setLines] = useState(null);
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [scheduled, setScheduled] = useState("");
  const [completed, setCompleted] = useState("");
  const [lineFilter, setLineFilter] = useState(EMPTY_LINE_FILTER);
  const [page, setPage] = useState(1);
  const [loadingMore, setLoadingMore] = useState(false);
  const setF = (k) => (v) => {
    setLineFilter((f) => ({ ...f, [k]: v }));
    setPage(1);
  };
  const shownFor = useRef(null);
  const tableTop = useRef(null);

  // Every line, a page at a time. The first time a system opens, rows show as
  // they arrive; later refreshes swap in the full list once it's loaded.
  const loadLines = useCallback(async () => {
    const first = shownFor.current !== id;
    if (first) setLines(null);
    setLoadingMore(true);
    try {
      const all = await linesFor(id, { onPage: first ? (rows) => setLines(rows) : undefined });
      shownFor.current = id;
      setLines(all);
    } catch {
      setLines((prev) => (first ? [] : prev ?? []));
      notify("Couldn't load service lines.", "error");
    } finally {
      setLoadingMore(false);
    }
  }, [id]);

  useEffect(() => setPage(1), [id]);

  // lineVersion changes when lines change on any device (see DataContext).
  useEffect(() => {
    loadLines();
  }, [loadLines, lineVersion]);

  useEffect(() => {
    if (system) setScheduled(String(system.replacements_scheduled || 0));
  }, [system?.id, system?.replacements_scheduled]);

  useEffect(() => {
    if (system) setCompleted(String(system.replacements_completed || 0));
  }, [system?.id, system?.replacements_completed]);

  if (loading) return <div className="spinner spinner--inline" aria-label="Loading" />;
  if (!system) {
    return (
      <div className="empty">
        <h2>System not found</h2>
        <p className="muted">It may have been deleted.</p>
        <Link className="btn" to="/">Back to portfolio</Link>
      </div>
    );
  }

  const c = counts(system);
  const target = yearOneTarget(system);
  const sched = system.replacements_scheduled || 0;
  const items = checklist(system);
  const shownLines = filterLines(lines || [], lineFilter);
  const filtering = isFiltered(lineFilter);
  const view = pageSlice(shownLines, page);
  const goPage = (p) => {
    setPage(p);
    tableTop.current?.scrollIntoView({ block: "start", behavior: "smooth" });
  };
  const allShownSelected = shownLines.length > 0 && shownLines.every((l) => selected.has(l.id));
  const toggleShown = () =>
    setSelected((prev) => {
      const next = new Set(prev);
      for (const l of shownLines) (allShownSelected ? next.delete(l.id) : next.add(l.id));
      return next;
    });

  const save = async (patch, message) => {
    try {
      await updateSystem(system.id, patch);
      if (message) notify(message);
    } catch {
      notify("Couldn't save. Try again.", "error");
    }
  };

  const saveScheduled = () => {
    const n = Math.max(0, Math.min(replacementPool(system), parseInt(scheduled, 10) || 0));
    setScheduled(String(n));
    if (n !== sched) save({ replacements_scheduled: n }, "Scheduled replacements saved");
  };

  // Completed replacements leave the pool, so move them out of the lead and GRR counts separately (Edit the system).
  const saveCompleted = () => {
    const n = Math.max(0, Math.min(99999, parseInt(completed, 10) || 0));
    setCompleted(String(n));
    if (n !== (system.replacements_completed || 0)) save({ replacements_completed: n }, "Completed replacements saved");
  };

  const verifyLine = async (line, material, method, materialType) => {
    try {
      await base44.entities.ServiceLine.update(line.id, {
        material,
        material_type: materialType || null,
        identification_method: method,
        verified_date: todayIso(),
        verified_by: user?.full_name || user?.email || "",
      });
      await updateSystem(system.id, countsAfterChange(system, line.material, material));
      await loadLines();
      notify(`${line.address} recorded as ${MATERIALS.find((m) => m.value === material).label}`);
    } catch {
      notify("Couldn't save the verification. Try again.", "error");
      await loadLines();
    }
  };

  // A new line record is a new line in the inventory, so its count goes up.
  const addLine = async (data) => {
    try {
      await base44.entities.ServiceLine.create({ ...data, team_id: system.team_id ?? teamId, system_id: system.id, verified_date: data.material === "unknown" ? undefined : todayIso() });
      const field = MATERIALS.find((m) => m.value === data.material).field;
      await updateSystem(system.id, { [field]: (system[field] || 0) + 1 });
      await loadLines();
      notify(`${data.address} added`);
    } catch {
      notify("Couldn't add the line. Try again.", "error");
    }
  };

  const toggle = (lineId) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(lineId)) next.delete(lineId);
      else next.add(lineId);
      return next;
    });

  const assignSelected = async (unassign = false) => {
    const member = members.find((m) => m.id === assignee);
    if (!unassign && !member) return notify("Choose who should visit these lines.", "error");
    setAssigning(true);
    try {
      const patch = unassign ? unassignPatch() : assignPatch(member, user);
      for (const lineId of selected) await base44.entities.ServiceLine.update(lineId, patch);
      if (!unassign && member.id !== user?.id) {
        await base44.entities.Notification.create(assignedNote({ teamId: system.team_id ?? teamId ?? null, assignee: member, assigner: user, system, count: selected.size })).catch(() => {});
      }
      notify(unassign ? `${selected.size} lines unassigned` : `${selected.size} lines assigned to ${member.name}`);
      setSelected(new Set());
      await loadLines();
    } catch {
      notify("Couldn't update the assignments. Try again.", "error");
      await loadLines();
    } finally {
      setAssigning(false);
    }
  };

  const saveEdit = async (data) => {
    await updateSystem(system.id, data);
    setEditing(false);
    notify("System updated");
  };

  const deleteSystem = async () => {
    try {
      const all = await linesFor(system.id);
      for (let i = 0; i < all.length; i += 10) await Promise.all(all.slice(i, i + 10).map((l) => base44.entities.ServiceLine.delete(l.id)));
      await base44.entities.WaterSystem.delete(system.id);
      await reload();
      notify(`${system.name} deleted`);
      navigate({ to: "/" });
    } catch {
      notify("Couldn't delete the system. Try again.", "error");
    }
  };

  return (
    <div className="stack">
      <div className="crumb"><Link to="/">Portfolio</Link> / {system.name}</div>
      <div className="page-head">
        <div>
          <div className="eyebrow">
            {[system.pwsid, system.state, system.population ? `pop. ${fmt(system.population)}` : null, system.field_tech ? `field tech ${system.field_tech}` : null].filter(Boolean).join(" · ")}
          </div>
          <h1>{system.name}</h1>
        </div>
        <div className="actions">
          <ReadinessPill status={readiness(system)} />
          {can.read && <ReportButton build={(profile, opts) => systemReport(system, lines || [], profile, opts)} disabled={lines === null} />}
          {can.read && <ReportButton label="Replacement plan" done="Draft replacement plan downloaded" build={(profile, opts) => replacementPlan(system, lines || [], profile, opts)} disabled={lines === null} />}
          {can.edit && <button type="button" className="btn" onClick={() => setEditing(true)}><Pencil size={15} /> Edit</button>}
        </div>
      </div>

      <div className="grid2">
        <section className="card pad" aria-labelledby="inv-h">
          <div className="eyebrow" id="inv-h">Service-line inventory · {fmt(totalLines(system))} lines</div>
          <MaterialBar system={system} big />
          <div className="counts">
            {[["m-lead", "Lead", c.lead], ["m-grr", "GRR", c.grr], ["m-unk", "Unknown", c.unknown], ["m-ok", "Non-lead", c.nonLead]].map(([cls, label, v]) => (
              <div key={label}>
                <b>{fmt(v)}</b>
                <span><i className={cls} />{label}</span>
              </div>
            ))}
          </div>
          <p className="note con-sum">
            <b>Connectors on file:</b> {lines ? connectorSummary(lines) : "…"}
          </p>
        </section>

        <section className="card pad" aria-labelledby="ready-h">
          <div className="eyebrow" id="ready-h">Ready for 1 Nov 2027</div>
          <ul className="checklist">
            {items.map((it) => (
              <li key={it.key}>
                <span className={it.done ? "tick tick--y" : "tick"} aria-hidden="true">{it.done && <Check size={12} />}</span>
                <div>
                  {it.label}
                  <small>{it.detail}</small>
                </div>
                {it.key === "connectors" && can.edit && (
                  <button type="button" className="btn btn--sm" onClick={() => save({ connectors_inventoried: !system.connectors_inventoried }, system.connectors_inventoried ? "Marked as not done" : "Connectors marked as inventoried")}>
                    {system.connectors_inventoried ? "Undo" : "Mark done"}
                  </button>
                )}
                {it.key === "plan" && (can.edit || can.read) && (
                  <span className="row-actions">
                    {!system.plan_drafted && can.read && (
                      <ReportButton small label="Draft plan" done="Draft replacement plan downloaded" build={(profile, opts) => replacementPlan(system, lines || [], profile, opts)} disabled={lines === null} />
                    )}
                    {can.edit && (
                      <button type="button" className="btn btn--sm" onClick={() => save({ plan_drafted: !system.plan_drafted }, system.plan_drafted ? "Marked as not drafted" : "Replacement plan marked as drafted")}>
                        {system.plan_drafted ? "Undo" : "Mark drafted"}
                      </button>
                    )}
                  </span>
                )}
                {it.key === "notice" && !it.done && can.write && <Link className="btn btn--sm" to="/notices">Send</Link>}
              </li>
            ))}
          </ul>
        </section>
      </div>

      <section className="card pad pace" aria-labelledby="pace-h">
        <div className="eyebrow" id="pace-h">Replacement pace · year 1</div>
        <div className="pace-row">
          <span>
            Pool <b className="num">{fmt(replacementPool(system))}</b> lines → year-1 target <b className="num">{fmt(target)}</b> replacements
          </span>
          <span className="inline-form">
            <label htmlFor="scheduled">Scheduled</label>
            <input id="scheduled" type="number" disabled={!can.edit} min="0" className="num-input" value={scheduled} onChange={(e) => setScheduled(e.target.value)} onBlur={saveScheduled} onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} />
            <label htmlFor="completed">Completed</label>
            <input id="completed" type="number" disabled={!can.edit} min="0" className="num-input" value={completed} onChange={(e) => setCompleted(e.target.value)} onBlur={saveCompleted} onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} />
          </span>
        </div>
        <div className="pace-track" role="progressbar" aria-valuemin={0} aria-valuemax={target} aria-valuenow={Math.min(sched, target)} aria-label="Scheduled against year-1 target">
          <i style={{ width: `${target ? Math.min(100, (sched / target) * 100) : 100}%` }} />
        </div>
        <p className="note">
          {sched >= target
            ? "Scheduled replacements meet the year-1 target."
            : `Schedule ${fmt(target - sched)} more to meet the year-1 target.`}{" "}
          Every unknown line identified as non-lead shrinks the pool.
        </p>
      </section>

      <section className="card" aria-labelledby="lines-h">
        <div className="card-h">
          <b id="lines-h">Service lines</b>
          <span className="muted" aria-live="polite">{lines ? `${loadingMore && !shownFor.current ? "Loading… " : ""}${fmt(lines.length)} on file of ${fmt(totalLines(system))} in inventory` : "Loading…"}</span>
        </div>
        {can.write && (
          <div className="card-sub add-row">
            <AddLineForm onAdd={addLine} />
            <ImportLines system={system} teamId={teamId} updateSystem={updateSystem} onDone={loadLines} />
          </div>
        )}
        {lines && lines.length > 0 && (
          <div className="card-sub">
            <FilterBar
              label="Filter service lines"
              query={lineFilter.q}
              onQuery={setF("q")}
              placeholder="Search address or person"
              selects={[
                { id: "f-material", label: "Material", value: lineFilter.material, onChange: setF("material"), options: [["", "Any material"], ...MATERIALS.map((m) => [m.value, m.label])] },
                { id: "f-connector", label: "Connector", value: lineFilter.connector, onChange: setF("connector"), options: LINE_FILTER_OPTIONS.connector },
                { id: "f-visit", label: "Field status", value: lineFilter.visit, onChange: setF("visit"), options: LINE_FILTER_OPTIONS.visit },
                { id: "f-has", label: "Photos, files and more", value: lineFilter.has, onChange: setF("has"), options: LINE_FILTER_OPTIONS.has },
              ]}
              shown={fmt(shownLines.length)}
              total={fmt(lines.length)}
              noun="lines"
              active={filtering}
              onClear={() => {
                setLineFilter(EMPTY_LINE_FILTER);
                setPage(1);
              }}
            />
          </div>
        )}
        {selected.size > 0 && can.edit && (
          <div className="card-sub assign-bar" role="region" aria-label="Assign selected lines">
            <b>{selected.size} selected</b>
            <span className="inline-form">
              <label htmlFor="assignee">Assign to</label>
              <select id="assignee" value={assignee} onChange={(e) => setAssignee(e.target.value)}>
                <option value="">Choose a person…</option>
                {members.map((m) => <option key={m.id} value={m.id}>{m.name}{m.id === user?.id ? " (me)" : ""}</option>)}
              </select>
              <button type="button" className="btn btn--sm btn--primary" disabled={!assignee || assigning} onClick={() => assignSelected(false)}>
                <UserPlus size={14} /> Assign
              </button>
              <button type="button" className="btn btn--sm" disabled={assigning} onClick={() => assignSelected(true)}>Unassign</button>
              <button type="button" className="btn btn--sm btn--ghost" onClick={() => setSelected(new Set())}>Clear</button>
            </span>
          </div>
        )}
        <div className="tbl-wrap" ref={tableTop}>
          <table>
            <thead>
              <tr>
                {can.edit && (
                  <th className="sel">
                    <input
                      type="checkbox"
                      checked={allShownSelected}
                      onChange={toggleShown}
                      disabled={!shownLines.length}
                      aria-label={filtering ? `Select all ${fmt(shownLines.length)} matching lines` : `Select all ${fmt(shownLines.length)} lines`}
                      title={view.pages > 1 ? `Selects all ${fmt(shownLines.length)} lines, on every page` : undefined}
                    />
                  </th>
                )}
                <th>Address</th><th>Material</th><th>Connector</th><th>How identified</th><th>Field visit</th><th>Photos &amp; files</th><th>Record here</th>
              </tr>
            </thead>
            <tbody>
              {view.rows.map((l) => (
                <tr key={l.id} className={selected.has(l.id) ? "is-selected" : undefined}>
                  {can.edit && (
                    <td className="sel">
                      <input type="checkbox" id={`sel-${l.id}`} checked={selected.has(l.id)} onChange={() => toggle(l.id)} aria-label={`Select ${l.address}`} />
                    </td>
                  )}
                  <td>{l.address}{l.is_example && <span className="tag">Example</span>}</td>
                  <td><MaterialCell line={l} /><LineDetails line={l} system={system} canEdit={can.edit} onSaved={loadLines} updateSystem={updateSystem} user={user} /></td>
                  <td><ConnectorCell line={l} /></td>
                  <td>{l.identification_method || "—"}{l.verified_by ? <small className="muted block">{l.verified_by}</small> : null}</td>
                  <td><AssignmentCell line={l} /></td>
                  <td><span className="photo-cell"><PhotoGallery line={l} title={`Photos · ${l.address}`} canRemove={can.admin} onChanged={loadLines} canEdit={can.edit || (can.write && l.assigned_to === user?.id)} />{can.edit && <AddLinePhotos line={l} onSaved={loadLines} />}<LineAttachments line={l} canAdd={can.edit} canRemove={can.edit} onChanged={loadLines} /></span></td>
                  <td>{l.material === "unknown" && can.edit ? <VerifyControls line={l} onSave={verifyLine} /> : <span className="muted">—</span>}</td>
                </tr>
              ))}
              {filtering && lines?.length > 0 && shownLines.length === 0 && (
                <tr>
                  <td colSpan={can.edit ? 8 : 7} className="muted">
                    No lines match these filters.{" "}
                    <button type="button" className="linkbtn" onClick={() => setLineFilter(EMPTY_LINE_FILTER)}>Clear filters</button>
                  </td>
                </tr>
              )}
              {lines && lines.length === 0 && (
                <tr><td colSpan={can.edit ? 8 : 7} className="muted">No individual lines on file yet. Add lines as you visit them in the field.</td></tr>
              )}
            </tbody>
          </table>
        </div>
        {view.pages > 1 && <Pager view={view} total={shownLines.length} onPage={goPage} />}
      </section>

      {can.edit && <div className="danger-zone">
        {confirmDelete ? (
          <span className="inline-form">
            <span>Delete {system.name} and its {fmt(lines?.length || 0)} line records?</span>
            <button type="button" className="btn btn--danger btn--sm" disabled={loadingMore} onClick={deleteSystem}>Delete system</button>
            <button type="button" className="btn btn--sm" onClick={() => setConfirmDelete(false)}>Keep it</button>
          </span>
        ) : (
          <button type="button" className="btn btn--sm btn--ghost" onClick={() => setConfirmDelete(true)}><Trash2 size={14} /> Delete system</button>
        )}
      </div>}

      <Modal open={editing} title="Edit water system" onClose={() => setEditing(false)}>
        <SystemForm initial={system} submitLabel="Save changes" onSubmit={saveEdit} onCancel={() => setEditing(false)} />
      </Modal>
    </div>
  );
}
