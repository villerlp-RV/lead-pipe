import { useEffect, useState } from "react";
import { Monitor, Moon, Sun } from "lucide-react";
import { applyTheme, nextTheme, readTheme, saveTheme } from "@/lib/theme";

const LABEL = { auto: "Theme: auto (follows your device)", light: "Theme: light", dark: "Theme: dark" };
const ICON = { auto: Monitor, light: Sun, dark: Moon };

// Cycles auto → light → dark. In auto, follows the device as it changes.
export default function ThemeToggle({ className = "icon-btn" }) {
  const [theme, setTheme] = useState("auto");
  useEffect(() => {
    setTheme(readTheme());
    const mq = window.matchMedia?.("(prefers-color-scheme: dark)");
    const onChange = () => readTheme() === "auto" && applyTheme("auto");
    mq?.addEventListener?.("change", onChange);
    return () => mq?.removeEventListener?.("change", onChange);
  }, []);
  const Icon = ICON[theme];
  const next = nextTheme(theme);
  return (
    <button
      type="button"
      className={className}
      onClick={() => {
        saveTheme(next);
        setTheme(next);
      }}
      aria-label={`${LABEL[theme]}. Switch to ${next}.`}
      title={`${LABEL[theme]} · click for ${next}`}
    >
      <Icon size={17} />
    </button>
  );
}
