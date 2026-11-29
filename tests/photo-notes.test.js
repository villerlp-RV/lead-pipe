import test from "node:test";
import assert from "node:assert/strict";
import { captionLines, dropNotePatch, notesOf, setNotePatch, tagLabel } from "../src/lib/photo-notes.js";

const NOW = new Date("2026-11-29T18:00:00Z");
const jo = { full_name: "Jo Okafor" };

test("set, change and clear a photo's caption and tag", () => {
  const photos = ["p1", "p2"];
  let line = { photo_notes: [] };
  line = { ...line, ...setNotePatch(line, photos, "p2", { caption: "  Copper   both sides ", tag: "curb_stop" }, jo, NOW) };
  assert.deepEqual(notesOf(line).p2, { uri: "p2", caption: "Copper both sides", tag: "curb_stop", edited_by: "Jo Okafor", edited_at: NOW.toISOString() });
  line = { ...line, ...setNotePatch(line, photos, "p1", { caption: "x".repeat(400), tag: "bogus" }, jo, NOW) };
  assert.equal(notesOf(line).p1.caption.length, 300);
  assert.equal(notesOf(line).p1.tag, "", "unknown tags are dropped");
  line = { ...line, ...setNotePatch(line, photos, "p1", { caption: "", tag: "" }, jo, NOW) };
  assert.equal(notesOf(line).p1, undefined, "clearing both removes the note");
  assert.throws(() => setNotePatch(line, photos, "p9", { caption: "a" }, jo), /isn't on this line/);
});

test("notes for removed photos go away; report lines", () => {
  const line = { photo_notes: [{ uri: "p1", caption: "Meter pit lid", tag: "meter_pit" }, { uri: "gone", caption: "old" }, { uri: "p3", tag: "tap_card", caption: "" }] };
  assert.deepEqual(setNotePatch(line, ["p1", "p3"], "p3", { caption: "Card from 1962", tag: "tap_card" }, jo, NOW).photo_notes.map((n) => n.uri), ["p1", "p3"]);
  assert.deepEqual(dropNotePatch(line, "p1").photo_notes.map((n) => n.uri), ["gone", "p3"]);
  assert.deepEqual(captionLines(line, ["p1", "p2", "p3"]), ["Photo 1 (Meter pit): Meter pit lid", "Photo 3 (Tap card / record)"]);
  assert.equal(tagLabel("inside"), "Inside the building");
});
