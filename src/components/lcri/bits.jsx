import { useEffect, useRef } from "react";
import { X } from "lucide-react";
import { MATERIALS, READINESS, counts, totalLines } from "@/lib/lcri";

export function MaterialBar({ system, big = false }) {
  const c = counts(system);
  const t = totalLines(system);
  const parts = [["m-lead", c.lead], ["m-grr", c.grr], ["m-unk", c.unknown], ["m-ok", c.nonLead]].filter(([, v]) => v > 0);
  return (
    <div
      className={big ? "mbar mbar--big" : "mbar"}
      role="img"
      aria-label={`${c.lead} lead, ${c.grr} GRR, ${c.unknown} unknown, ${c.nonLead} non-lead`}
    >
      {t > 0 && parts.map(([cls, v]) => <i key={cls} className={cls} style={{ width: `${(v / t) * 100}%` }} />)}
    </div>
  );
}

export function Legend() {
  return (
    <div className="legend">
      {MATERIALS.map((m) => (
        <span key={m.value}>
          <i className={m.cls} />
          {m.long || m.label}
        </span>
      ))}
    </div>
  );
}

export function Swatch({ material }) {
  const m = MATERIALS.find((x) => x.value === material) || MATERIALS[2];
  return (
    <span className="swatch">
      <i className={m.cls} />
      {m.label}
    </span>
  );
}

export function ReadinessPill({ status }) {
  const r = READINESS[status];
  return <span className={`pill ${r.cls}`}>{r.label}</span>;
}

// A headline number. With onClick it becomes a button (e.g. jump to the detail).
export function Kpi({ value, label, tone, onClick, hint }) {
  const cls = `kpi${tone ? ` kpi--${tone}` : ""}${onClick ? " kpi--btn" : ""}`;
  const body = (
    <>
      <div className="kpi-v">{value}</div>
      <div className="kpi-l">{label}</div>
    </>
  );
  if (!onClick) return <div className={cls}>{body}</div>;
  return (
    <button type="button" className={cls} onClick={onClick} title={hint} aria-label={`${value} ${label}. ${hint || "Show details"}`}>
      {body}
    </button>
  );
}

// Accessible modal built on <dialog>.
export function Modal({ open, title, onClose, children, wide = false }) {
  const ref = useRef(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog ref={ref} className={wide ? "modal modal--wide" : "modal"} onClose={onClose} aria-labelledby="modal-title">
      <div className="modal-h">
        <h3 id="modal-title">{title}</h3>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
          <X size={18} />
        </button>
      </div>
      {open && children}
    </dialog>
  );
}
