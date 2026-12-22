import { useState } from "react";
import { api } from "./bots.tsx";
import type { Identity } from "./live.tsx";
import type { extras } from "../controller/preset.ts";
export function ProfileReview({
  bot,
  value,
  restore,
}: {
  bot: string;
  value: Identity;
  restore: (i: Identity) => void;
}) {
  const [versions, list] = useState<(Identity & { saved: string })[]>(),
    [manifest, preview] = useState<ReturnType<typeof extras>>(),
    [error, fail] = useState(""),
    [selected, choose] = useState<number[]>([]);
  async function load(history: boolean) {
    fail("");
    try {
      const response = await api("preferences", bot, {
        op: history ? "profileHistory" : "manifest",
      });
      if (history) list(response);
      else preview(response);
    } catch {
      fail("Couldn’t load bot details.");
    }
  }
  function download() {
    const { name, avatar, color, instructions, role_label } = value;
    const data = {
      name,
      avatar,
      color,
      instructions,
      role_label,
      skills: manifest?.skills.filter((_, i) => selected.includes(i)),
      capabilities: manifest?.capabilities,
    };
    const blob = new Blob([JSON.stringify(data, null, 2)], {
      type: "application/json",
    });
    if (blob.size > 65536)
      return fail("Choose fewer tasks to fit the 64 KB limit.");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "bot-template.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  return (
    <>
      <button type="button" onClick={() => load(true)}>
        Previous versions
      </button>
      {versions?.length === 0 && <small>No earlier versions</small>}
      {versions?.map(
        ({ saved, name, avatar, color, role_label, instructions }, i) => (
          <details key={i}>
            <summary>
              {name} · {new Date(saved).toLocaleString()}
            </summary>
            <p>{role_label}</p>
            <p>{instructions}</p>
            <button
              type="button"
              onClick={() =>
                restore({
                  ...value,
                  name,
                  avatar,
                  color,
                  role_label,
                  instructions,
                })
              }
            >
              Preview this version
            </button>
          </details>
        ),
      )}
      {!manifest ? (
        <button type="button" onClick={() => load(false)}>
          Export template
        </button>
      ) : (
        <>
          <small>
            Check instructions and selected tasks for private data. Memory and
            sign-ins stay here.
          </small>
          {manifest.capabilities.length > 0 && (
            <p>Requested connections · {manifest.capabilities.join(", ")}</p>
          )}
          {manifest.skills.map((s, i) => (
            <details key={i}>
              <summary>{s.name}</summary>
              <p>{s.steps}</p>
              <label>
                <input
                  type="checkbox"
                  checked={selected.includes(i)}
                  onChange={(e) =>
                    choose(
                      e.target.checked
                        ? [...selected, i]
                        : selected.filter((j) => j !== i),
                    )
                  }
                />
                Include task
              </label>
            </details>
          ))}
          <button type="button" onClick={download}>
            Download template
          </button>
        </>
      )}
      {error && <small role="alert">{error}</small>}
    </>
  );
}
