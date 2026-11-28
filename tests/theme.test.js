import test from "node:test";
import assert from "node:assert/strict";
import { THEME_BOOT_SCRIPT, effectiveTheme, nextTheme, normalizeTheme } from "../src/lib/theme.js";

test("theme choice", () => {
  assert.equal(normalizeTheme("purple"), "auto");
  assert.deepEqual(["auto", "light", "dark"].map(nextTheme), ["light", "dark", "auto"]);
  assert.equal(effectiveTheme("auto", true), "dark");
  assert.equal(effectiveTheme("auto", false), "light");
  assert.equal(effectiveTheme("light", true), "light");
  assert.equal(effectiveTheme("dark", false), "dark");
  assert.doesNotThrow(() => new Function(THEME_BOOT_SCRIPT), "boot script is valid JavaScript");
});
