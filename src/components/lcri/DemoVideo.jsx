import { useState } from "react";
import { PlayCircle } from "lucide-react";
import { Modal } from "@/components/lcri/bits";

// The narrated product demo, hosted with the website so there's one copy.
export const DEMO_VIDEO = "https://linetally.com/assets/linetally-demo.mp4?v=3";
export const DEMO_POSTER = "https://linetally.com/assets/demo-poster.jpg?v=3";

export function DemoPlayer() {
  const [failed, setFailed] = useState(false);
  if (failed) {
    return (
      <p className="muted">
        The video couldn&apos;t load here. <a href={DEMO_VIDEO} target="_blank" rel="noreferrer">Open it in a new tab</a>.
      </p>
    );
  }
  return (
    <video className="demo-video" controls autoPlay playsInline preload="metadata" poster={DEMO_POSTER} onError={() => setFailed(true)}>
      <source src={DEMO_VIDEO} type="video/mp4" onError={() => setFailed(true)} />
    </video>
  );
}

// A button (or link) that opens the demo in a modal. Closing it stops playback.
export default function DemoVideoButton({ variant = "btn", label = "Watch the demo" }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={variant === "link" ? "linkbtn" : "btn"} onClick={() => setOpen(true)}>
        {variant !== "link" && <PlayCircle size={16} />} {label}
      </button>
      <Modal open={open} title="LineTally demo · 2 minutes, narrated" onClose={() => setOpen(false)} wide>
        <div className="demo-wrap">
          <DemoPlayer />
          <p className="muted demo-note">Shows example data, not real water systems. Captions are built into the video.</p>
        </div>
      </Modal>
    </>
  );
}
