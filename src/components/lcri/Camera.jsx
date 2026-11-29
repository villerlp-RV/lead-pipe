import { useEffect, useRef, useState } from "react";
import { Camera as CameraIcon, ImagePlus, X } from "lucide-react";
import { notify } from "@/components/lcri/notify";
import { continuousFocus, pictureRect, tapFocus, tapToPicturePoint } from "@/lib/camera-focus";
import { exifInfo, formatCoords, stampLayout, stampLines } from "@/lib/photo-stamp";

const MAX_EDGE = 1600; // px; keeps photos readable and uploads small on a weak signal
const QUALITY = 0.82;
const MAX_SOURCE_BYTES = 25 * 1024 * 1024;

// The timestamp goes in its own band added below the photo, so it never
// covers any of the picture. h is the photo's height; the band starts there.
function drawStamp(ctx, w, h, lines, band) {
  const { font, pad, lineH } = stampLayout(w, h, lines.length);
  ctx.fillStyle = "#14191d";
  ctx.fillRect(0, h, w, band);
  ctx.fillStyle = "#fff";
  ctx.textBaseline = "top";
  lines.forEach((line, i) => {
    ctx.font = `${i === 0 ? 700 : 500} ${font}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
    ctx.fillText(line, pad, h + pad + i * lineH + Math.round((lineH - font) / 2), w - pad * 2);
  });
}

// Downscale any image (camera frame or picked file) to a JPEG Blob, stamped
// with `stampText` lines when given.
async function toJpeg(source, width, height, stampText) {
  const scale = Math.min(1, MAX_EDGE / Math.max(width, height));
  const canvas = document.createElement("canvas");
  const w = Math.round(width * scale);
  const h = Math.round(height * scale);
  const band = stampText?.length ? stampLayout(w, h, stampText.length).band : 0;
  canvas.width = w;
  canvas.height = h + band;
  const ctx = canvas.getContext("2d");
  ctx.drawImage(source, 0, 0, w, h);
  if (band) drawStamp(ctx, w, h, stampText, band);
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Couldn't process the photo"))), "image/jpeg", QUALITY));
}

// The phone's position, as { lat, lng, accuracy } or null.
const toGps = (pos) => (pos?.coords ? { lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy } : null);

function positionOnce() {
  if (typeof navigator === "undefined" || !navigator.geolocation) return Promise.resolve(null);
  return new Promise((resolve) =>
    navigator.geolocation.getCurrentPosition((p) => resolve(toGps(p)), () => resolve(null), { enableHighAccuracy: true, maximumAge: 60000, timeout: 8000 })
  );
}

// Watches the position while the camera is open. status: locating | ok | off.
function useLiveLocation() {
  const [state, setState] = useState({ status: "locating", gps: null });
  useEffect(() => {
    if (!navigator.geolocation) {
      setState({ status: "off", gps: null });
      return undefined;
    }
    const id = navigator.geolocation.watchPosition(
      (p) => setState({ status: "ok", gps: toGps(p) }),
      () => setState((s) => (s.gps ? s : { status: "off", gps: null })),
      { enableHighAccuracy: true, maximumAge: 10000, timeout: 20000 }
    );
    return () => navigator.geolocation.clearWatch(id);
  }, []);
  return state;
}

// A picked photo is stamped with when and where it was taken (EXIF). Without an
// EXIF date the file date is used, labelled. Without EXIF GPS, only a photo
// just taken with the phone's camera app (liveGps) gets the current position.
async function fileToJpeg(file, stamp, liveGps = null) {
  if (file.size > MAX_SOURCE_BYTES) throw new Error("That photo is over 25 MB.");
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) return file; // unknown format: keep the original
  try {
    let text = null;
    if (stamp) {
      const info = /jpe?g/i.test(file.type) ? exifInfo(await file.slice(0, 256 * 1024).arrayBuffer()) : { date: null, gps: null };
      const taken = info.date;
      text = stampLines({ ...stamp, takenAt: taken || new Date(file.lastModified || Date.now()), source: taken ? "exif" : "file", gps: info.gps || liveGps });
    }
    return await toJpeg(bitmap, bitmap.width, bitmap.height, text);
  } finally {
    bitmap.close?.();
  }
}

// What will be printed under the photo, shown over the bottom-left of the live
// picture so the tech sees it while framing. The saved photo still carries it in
// a band below the picture, so nothing in the shot is covered.
function StampPreview({ stamp, location, style }) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 15000);
    return () => clearInterval(id);
  }, []);
  const [when, ...rest] = stampLines({ ...stamp, takenAt: now, source: "camera", gps: location.gps });
  if (!location.gps) rest.splice(rest.length - 1, 0, location.status === "off" ? "GPS off · allow location to add coordinates" : "Finding GPS location…");
  return (
    <div className="camera-stamp" style={style} aria-label="Printed below each photo">
      <b>{when}</b>
      {rest.map((l) => <span key={l}>{l}</span>)}
    </div>
  );
}

// Full-screen live camera. Falls back to the phone's own camera app when the
// browser can't open the camera here (no permission, no getUserMedia).
function CameraSheet({ onShot, onClose, onFallback, stamp }) {
  const video = useRef(null);
  const track = useRef(null);
  const caps = useRef(null);
  const [ready, setReady] = useState(false);
  const location = useLiveLocation();
  const gpsRef = useRef(null);
  gpsRef.current = location.gps;
  const [ring, setRing] = useState(null); // { left, top, key } where the tech tapped
  const refocusTimer = useRef(null);
  const [taken, setTaken] = useState(0);
  // Where the live picture sits in the stage (letterboxed), so the details sit on the image.
  const stage = useRef(null);
  const [rect, setRect] = useState(null);
  useEffect(() => {
    const measure = () => {
      const s = stage.current;
      const v = video.current;
      if (!s || !v) return;
      setRect(pictureRect({ width: s.clientWidth, height: s.clientHeight }, v.videoWidth, v.videoHeight));
    };
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    if (ro && stage.current) ro.observe(stage.current);
    const v = video.current;
    v?.addEventListener("loadedmetadata", measure);
    v?.addEventListener("resize", measure);
    window.addEventListener("resize", measure);
    measure();
    return () => {
      ro?.disconnect();
      v?.removeEventListener("loadedmetadata", measure);
      v?.removeEventListener("resize", measure);
      window.removeEventListener("resize", measure);
    };
  }, [ready]);
  // Keep the latest callback without restarting the camera on every render.
  const fallbackRef = useRef(onFallback);
  fallbackRef.current = onFallback;

  useEffect(() => {
    let stream;
    let cancelled = false;
    (async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error("no camera api");
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 } }, audio: false });
        if (cancelled) return;
        video.current.srcObject = stream;
        await video.current.play();
        // Autofocus: keep refocusing as the phone moves, where the camera allows it.
        track.current = stream.getVideoTracks()[0] || null;
        caps.current = track.current?.getCapabilities?.() || null;
        const cont = continuousFocus(caps.current);
        if (cont) await track.current.applyConstraints(cont).catch(() => {});
        setReady(true);
      } catch {
        if (!cancelled) fallbackRef.current();
      }
    })();
    return () => {
      cancelled = true;
      clearTimeout(refocusTimer.current);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  // Tap to focus on a spot; then return to continuous autofocus.
  const focusAt = async (e) => {
    const v = video.current;
    if (!ready || !v) return;
    const box = v.getBoundingClientRect();
    const tapX = e.clientX - box.left;
    const tapY = e.clientY - box.top;
    const point = tapToPicturePoint(tapX, tapY, box, v.videoWidth, v.videoHeight);
    if (!point) return;
    setRing({ left: tapX, top: tapY, key: Date.now() });
    const plan = tapFocus(caps.current, point.x, point.y);
    if (plan) await track.current?.applyConstraints(plan).catch(() => {});
    clearTimeout(refocusTimer.current);
    refocusTimer.current = setTimeout(() => {
      setRing(null);
      const cont = continuousFocus(caps.current);
      if (cont) track.current?.applyConstraints(cont).catch(() => {});
    }, 2500);
  };

  const shoot = async () => {
    const v = video.current;
    if (!v?.videoWidth) return;
    try {
      onShot(await toJpeg(v, v.videoWidth, v.videoHeight, stamp ? stampLines({ ...stamp, takenAt: new Date(), source: "camera", gps: gpsRef.current }) : null));
      setTaken((n) => n + 1);
    } catch {
      notify("Couldn't take the photo. Try again.", "error");
    }
  };

  return (
    <div className="camera" role="dialog" aria-modal="true" aria-label="Camera">
      <div className="camera-stage" ref={stage} onPointerUp={focusAt}>
        <video ref={video} playsInline muted className="camera-view" />
        {ring && <span key={ring.key} className="focus-ring" style={{ left: ring.left, top: ring.top }} aria-hidden="true" />}
        {ready && <p className="camera-hint" style={rect ? { top: rect.top + 10 } : undefined}>Tap to focus</p>}
        {stamp && ready && (
          <StampPreview
            stamp={stamp}
            location={location}
            style={rect ? { left: rect.left + 10, bottom: Math.max(10, stage.current.clientHeight - (rect.top + rect.height) + 10), maxWidth: Math.max(160, rect.width - 20) } : undefined}
          />
        )}
      </div>
      {!ready && <p className="camera-wait">Opening camera…</p>}
      <div className="camera-bar">
        <button type="button" className="camera-btn" onClick={onClose} aria-label="Close camera"><X size={26} /></button>
        <button type="button" className="shutter" onClick={shoot} disabled={!ready} aria-label="Take photo" />
        <button type="button" className="camera-btn camera-done" onClick={onClose}>{taken ? `Done (${taken})` : "Done"}</button>
      </div>
    </div>
  );
}

// Photo picker for one entry: take photos with the camera or choose from the
// library; shows thumbnails that can be removed. `photos` is an array of Blobs.
// `stamp` ({ address, systemName, by }) burns a timestamp into every photo.
export function PhotoPicker({ photos, onChange, max = 5, idPrefix, stamp }) {
  const [cameraOpen, setCameraOpen] = useState(false);
  const fallbackInput = useRef(null);
  const libraryInput = useRef(null);
  const [urls, setUrls] = useState([]);

  useEffect(() => {
    const next = photos.map((p) => URL.createObjectURL(p));
    setUrls(next);
    return () => next.forEach((u) => URL.revokeObjectURL(u));
  }, [photos]);

  const room = max - photos.length;
  const add = (blobs) => {
    const accepted = blobs.slice(0, Math.max(0, max - photos.length));
    if (blobs.length > accepted.length) notify(`Up to ${max} photos per entry.`, "error");
    if (accepted.length) onChange([...photos, ...accepted]);
  };

  // justTaken: from the phone's own camera app, so the current position applies.
  const addFiles = async (e, justTaken = false) => {
    const files = [...(e.target.files || [])];
    e.target.value = "";
    const out = [];
    const liveGps = justTaken && stamp && files.length ? await positionOnce() : null;
    for (const f of files) {
      try {
        out.push(await fileToJpeg(f, stamp, liveGps));
      } catch (err) {
        notify(err.message || "Couldn't use that photo.", "error");
      }
    }
    add(out);
  };

  return (
    <div className="photos">
      {photos.length > 0 && (
        <ul className="thumbs" aria-label="Photos for this entry">
          {urls.map((u, i) => (
            <li key={u}>
              <img src={u} alt={`Photo ${i + 1}`} />
              <button type="button" className="thumb-x" onClick={() => onChange(photos.filter((_, j) => j !== i))} aria-label={`Remove photo ${i + 1}`}>
                <X size={14} />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="photo-row">
        <button type="button" className="btn btn--big" disabled={room <= 0} onClick={() => setCameraOpen(true)}>
          <CameraIcon size={18} /> {photos.length ? "Take another" : "Take photo"}
        </button>
        <button type="button" className="btn btn--big btn--ghost" disabled={room <= 0} onClick={() => libraryInput.current?.click()}>
          <ImagePlus size={18} /> From library
        </button>
        <span className="muted photo-count">{photos.length}/{max}</span>
      </div>
      <input ref={fallbackInput} id={`${idPrefix}-capture`} type="file" accept="image/*" capture="environment" onChange={(e) => addFiles(e, true)} hidden />
      <input ref={libraryInput} id={`${idPrefix}-library`} type="file" accept="image/*" multiple onChange={addFiles} hidden />
      {cameraOpen && (
        <CameraSheet
          onShot={(b) => add([b])}
          stamp={stamp}
          onClose={() => setCameraOpen(false)}
          onFallback={() => {
            setCameraOpen(false);
            fallbackInput.current?.click();
          }}
        />
      )}
    </div>
  );
}

