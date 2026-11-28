// Light / dark / auto (follow the device). The choice is kept on this device
// and applied before the page paints (THEME_BOOT_SCRIPT), so there is no flash.
export const THEMES = ["auto", "light", "dark"];
export const THEME_KEY = "lt-theme";

export const normalizeTheme = (t) => (THEMES.includes(t) ? t : "auto");
export const nextTheme = (t) => THEMES[(THEMES.indexOf(normalizeTheme(t)) + 1) % THEMES.length];
export const effectiveTheme = (t, systemDark) => (normalizeTheme(t) === "auto" ? (systemDark ? "dark" : "light") : normalizeTheme(t));

// Inline in <head>: sets data-theme (forced choice) and the shadcn "dark" class.
export const THEME_BOOT_SCRIPT = `(function(){try{var t=localStorage.getItem("${THEME_KEY}");var d=document.documentElement;if(t==="light"||t==="dark"){d.setAttribute("data-theme",t);}var dark=t==="dark"||(t!=="light"&&window.matchMedia("(prefers-color-scheme: dark)").matches);d.classList.toggle("dark",dark);d.style.colorScheme=dark?"dark":"light";}catch(e){}})();`;

export function readTheme() {
  try {
    return normalizeTheme(localStorage.getItem(THEME_KEY));
  } catch {
    return "auto";
  }
}

export function applyTheme(t) {
  const d = document.documentElement;
  const theme = normalizeTheme(t);
  if (theme === "auto") d.removeAttribute("data-theme");
  else d.setAttribute("data-theme", theme);
  const dark = effectiveTheme(theme, window.matchMedia?.("(prefers-color-scheme: dark)").matches) === "dark";
  d.classList.toggle("dark", dark);
  d.style.colorScheme = dark ? "dark" : "light";
}

export function saveTheme(t) {
  try {
    if (normalizeTheme(t) === "auto") localStorage.removeItem(THEME_KEY);
    else localStorage.setItem(THEME_KEY, t);
  } catch {
    /* storage blocked: the choice lasts for this page only */
  }
  applyTheme(t);
}
