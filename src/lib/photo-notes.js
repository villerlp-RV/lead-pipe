// Captions and tags for a line's photos. Stored beside the photo (the printed
// stamp — date, time, address, GPS, who — is part of the image and never edited).
// line.photo_notes: [{ uri, caption, tag, edited_by, edited_at }]. Pure, tested.
export const PHOTO_TAGS = [
  { value: "curb_stop", label: "Curb stop" },
  { value: "meter_pit", label: "Meter pit" },
  { value: "inside", label: "Inside the building" },
  { value: "service_line", label: "Service line" },
  { value: "tap_card", label: "Tap card / record" },
  { value: "excavation", label: "Excavation" },
  { value: "other", label: "Other" },
];
export const MAX_CAPTION = 300;

export const tagLabel = (v) => PHOTO_TAGS.find((t) => t.value === v)?.label || "";

export function notesOf(line) {
  const out = {};
  for (const n of Array.isArray(line?.photo_notes) ? line.photo_notes : []) if (n?.uri) out[n.uri] = n;
  return out;
}

// Set (or clear) one photo's caption and tag. Notes for photos no longer on the line are dropped.
export function setNotePatch(line, photoUris, uri, { caption, tag }, user, now = new Date()) {
  if (!photoUris.includes(uri)) throw new Error("That photo isn't on this line any more.");
  const clean = String(caption || "").replace(/\s+/g, " ").trim().slice(0, MAX_CAPTION);
  const t = PHOTO_TAGS.some((x) => x.value === tag) ? tag : "";
  const rest = Object.values(notesOf(line)).filter((n) => n.uri !== uri && photoUris.includes(n.uri));
  const note = clean || t ? [{ uri, caption: clean, tag: t, edited_by: user?.full_name || user?.email || "", edited_at: now.toISOString() }] : [];
  return { photo_notes: [...rest, ...note] };
}

export const dropNotePatch = (line, uri) => ({ photo_notes: Object.values(notesOf(line)).filter((n) => n.uri !== uri) });

// "Photo 2 (Curb stop): copper both sides" lines for reports.
export function captionLines(line, photoUris) {
  const notes = notesOf(line);
  return photoUris
    .map((u, i) => {
      const n = notes[u];
      if (!n || (!n.caption && !n.tag)) return null;
      return `Photo ${i + 1}${n.tag ? ` (${tagLabel(n.tag)})` : ""}${n.caption ? `: ${n.caption}` : ""}`;
    })
    .filter(Boolean);
}
