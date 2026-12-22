import { useEffect, useState } from "react";
import { Moon, Sun, Monitor } from "lucide-react";
const modes = ["Dark", "Light", "System"] as const;
const icons = [Moon, Sun, Monitor];
type Mode = (typeof modes)[number];
const key = "personal-ai.appearance";
const system = matchMedia("(prefers-color-scheme: light)");
function read(): Mode {
  try {
    const saved = localStorage.getItem(key);
    return modes.find((mode) => mode === saved) ?? "Dark";
  } catch {
    return "Dark";
  }
}
let mode = read();
function apply() {
  const light = mode === "Light" || (mode === "System" && system.matches);
  document.documentElement.dataset.appearance = light ? "light" : "dark";
  document.documentElement.style.colorScheme = light ? "light" : "dark";
}
apply();
system.addEventListener("change", apply);
window.addEventListener("storage", (e) => {
  if (e.key === key || e.key === null) {
    mode = read();
    apply();
  }
});
export function Appearance() {
  const [selected, select] = useState(mode);
  useEffect(() => {
    const sync = () => select(mode);
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);
  return (
    <fieldset className="appearance">
      <legend>Appearance</legend>
      {modes.map((item, i) => {
        const Icon = icons[i];
        return (
          <label key={item}>
            <input
              type="radio"
              name="appearance"
              value={item}
              checked={selected === item}
              onChange={() => {
                mode = item;
                select(item);
                apply();
                try {
                  localStorage.setItem(key, item);
                } catch {
                  /* A private window may only retain this tab's choice. */
                }
              }}
            />
            <span>
              <Icon />
              {item}
            </span>
          </label>
        );
      })}
    </fieldset>
  );
}
