import {
  checkRequirements,
  dependencies,
  requirements,
  safeTask,
} from "../controller/procedure-check.ts";
import { useIntegrations, taskAccess } from "./integrations.tsx";
import {
  inputs,
  procedure,
  changes,
  readSkill,
  bundleSkill,
} from "./procedure.ts";
import { useEffect, useState } from "react";
import { api, type Roster } from "./bots.tsx";
export type Skill = {
  origin?: "Personal" | "Imported" | "Shared copy";
  source_version?: number | null;
  id: string;
  name: string;
  steps: string;
  version: number;
};
export function emptySkill() {
  return { id: crypto.randomUUID() as string, name: "", steps: "", version: 0 };
}
export function TaskInputs({
  test,
  bot,
  skill,
  insert,
}: {
  test?: (steps: string[]) => void;
  bot: string;
  skill: Skill;
  insert: (s: string) => void;
}) {
  const [values, set] = useState(new Map<string, string>());
  const result = procedure(skill, values);
  const links = useIntegrations(bot, !!requirements(skill.steps).length);
  const checks = checkRequirements(skill.steps, taskAccess(links.items));
  const blocked = checks.some((c) => !c.ready);
  const [issue, fail] = useState("");
  const [checking, wait] = useState(false);
  return (
    <form
      className="identity"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!result || result.length > 4000 || blocked || checking) return;
        const rehearsal =
          (e.nativeEvent as SubmitEvent).submitter?.getAttribute("value") ===
          "test";
        wait(true);
        try {
          if (skill.version) {
            const { skills } = await api("skills", bot, { op: "list" });
            if (
              skills.find((s: Skill) => s.id === skill.id)?.version !==
              skill.version
            )
              throw Error();
          }
          if (checks.length) {
            const { items } = await api("integrations", bot, {
              action: "list",
            });
            if (
              checkRequirements(skill.steps, taskAccess(items)).some(
                (c) => !c.ready,
              )
            )
              throw Error();
          }
          if (test && rehearsal)
            test(
              result
                .split("\n")
                .slice(2)
                .map((s) => s.trim())
                .filter((s) => s && !/^(Example|Requires):/i.test(s)),
            );
          else insert(result);
        } catch {
          fail("The task or its access changed. Reopen it from Library.");
        } finally {
          wait(false);
        }
      }}
    >
      <strong>
        {skill.name} · {skill.version ? "v" + skill.version : "draft"}
      </strong>
      {inputs(skill.steps).map((key) => (
        <label key={key}>
          {key}
          <input
            autoComplete="off"
            maxLength={500}
            required
            value={values.get(key) ?? ""}
            onChange={(e) => set(new Map(values).set(key, e.target.value))}
          />
        </label>
      ))}
      <small>
        Use sample values to check the steps. Leave passwords out. Nothing runs
        until you send the message.
      </small>
      {result && <div className="procedure-diff">{result}</div>}
      {result && result.length > 4000 && (
        <small>Shorten the inputs to fit the message.</small>
      )}
      {checks.map((c) => (
        <small key={c.name}>
          {c.name} ·{" "}
          {c.ready
            ? "Verified"
            : "Choose one verified connection in Marketplace"}
        </small>
      ))}
      {issue && <small role="alert">{issue}</small>}
      <button disabled={!result || result.length > 4000 || blocked || checking}>
        Preview in chat
      </button>
      {test && (
        <button
          value="test"
          disabled={!result || result.length > 4000 || blocked || checking}
        >
          Test on computer
        </button>
      )}
    </form>
  );
}
function Compare({
  previous,
  current,
  restore,
}: {
  previous: Skill;
  current: Skill;
  restore: () => void;
}) {
  const diff = changes(
    previous.name + "\n" + previous.steps,
    current.name + "\n" + current.steps,
  );
  return (
    <details>
      <summary>
        Compare v{previous.version} with v{current.version}
      </summary>
      <div className="procedure-diff">
        {diff.prefix}
        <del>{diff.removed}</del>
        <ins>{diff.added}</ins>
        {diff.suffix}
      </div>
      <button onClick={restore}>Review v{previous.version}</button>
    </details>
  );
}
function CopyTask({
  bot,
  skill,
  bots,
}: {
  bot: string;
  skill: Skill;
  bots: Roster["bots"];
}) {
  const [recipient, pick] = useState<Roster["bots"][number]>(),
    [status, note] = useState(""),
    [busy, wait] = useState(false);
  return (
    <details>
      <summary>Copy to another bot</summary>
      <select
        aria-label="Copy task to"
        value={recipient?.id ?? ""}
        onChange={(e) => {
          pick(bots.find((b) => b.id === e.target.value));
          note("");
        }}
      >
        <option value="">Choose a bot</option>
        {bots
          .filter((b) => b.id !== bot)
          .map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
      </select>
      {recipient && (
        <>
          <small>
            Copy the instructions above to {recipient.name}. Access and past
            inputs stay here. Removing the original keeps the copy.
          </small>
          <button
            disabled={busy}
            onClick={async () => {
              wait(true);
              try {
                await api("skills", bot, {
                  ...skill,
                  op: "copy",
                  approved: true,
                  target: recipient.id,
                  generation: recipient.generation,
                  revision: recipient.identity_revision,
                });
                note("Copied to " + recipient.name);
                pick(undefined);
              } catch {
                note(
                  "Check the existing copy and reopen Library before trying again.",
                );
              } finally {
                wait(false);
              }
            }}
          >
            Copy v{skill.version}
          </button>
        </>
      )}
      {status && <small role="status">{status}</small>}
    </details>
  );
}
export function Skills({
  bots,
  test,
  bot,
  edit,
  insert,
}: {
  bot: string;
  bots: Roster["bots"];
  test?: (skill: Skill) => void;
  edit: (skill: Skill) => void;
  insert: (s: Skill) => void;
}) {
  const [rows, set] = useState<Skill[]>([]),
    [error, fail] = useState("");
  useEffect(() => {
    let active = true;
    api("skills", bot, { op: "list" })
      .then((r) => {
        if (active) set(r.skills);
      })
      .catch(() => fail("Couldn’t load tasks."));
    return () => {
      active = false;
    };
  }, [bot]);
  const [filter, choose] = useState("");
  const latest = rows.filter(
    (s, i) => rows.findIndex((t) => t.id === s.id) === i,
  );
  const origins = [...new Set(latest.map((s) => s.origin))];
  if (!rows.length) return error ? <small>{error}</small> : null;
  return (
    <>
      <h5>Taught tasks</h5>
      <div className="block">
        {origins.length > 1 && (
          <select
            aria-label="Task source"
            value={filter}
            onChange={(e) => choose(e.target.value)}
          >
            <option value="">All tasks</option>
            {origins.map((origin) => (
              <option key={origin}>{origin}</option>
            ))}
          </select>
        )}
        {latest
          .filter(
            (s) =>
              !origins.includes(filter as Skill["origin"]) ||
              filter === s.origin,
          )
          .map(({ id }) => {
            const versions = rows.filter((s) => s.id === id),
              s = versions[0];
            return (
              <details key={id} className="skill">
                <summary>{s.name}</summary>
                <small>
                  {s.origin} · v{s.version}
                  {s.source_version ? " · from v" + s.source_version : ""}
                </small>
                <p>{s.steps}</p>
                {bots.length > 1 && (
                  <CopyTask key={s.version} bot={bot} skill={s} bots={bots} />
                )}
                <button onClick={() => insert(s)}>Use in chat</button>
                {test && <button onClick={() => test(s)}>Test task</button>}
                <button onClick={() => edit(s)}>Edit</button>
                <button
                  onClick={() => {
                    if (!safeTask(s.name + "\n" + s.steps)) {
                      fail("Remove private values before export.");
                      return;
                    }
                    const file = new Blob(["# " + s.name + "\n\n" + s.steps], {
                      type: "text/markdown",
                    });
                    const a = document.createElement("a");
                    a.href = URL.createObjectURL(file);
                    a.download = "SKILL.md";
                    a.click();
                    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
                  }}
                >
                  Export
                </button>
                <button
                  onClick={() => {
                    let data;
                    try {
                      data = bundleSkill(s);
                    } catch {
                      fail(
                        "Review the task for private values and unsupported connections before exporting.",
                      );
                      return;
                    }
                    const a = document.createElement("a");
                    a.href = URL.createObjectURL(
                      new Blob([JSON.stringify(data)], {
                        type: "application/json",
                      }),
                    );
                    a.download = "task.json";
                    a.click();
                    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
                  }}
                >
                  Export bundle
                </button>
                {versions.slice(1).map((v) => (
                  <Compare
                    key={v.version}
                    previous={v}
                    current={s}
                    restore={() => edit({ ...v, version: s.version })}
                  />
                ))}
                <details>
                  <summary>Remove</summary>
                  <button
                    onClick={async () => {
                      try {
                        await api("skills", bot, { ...s, op: "remove" });
                        set(rows.filter((r) => r.id !== id));
                      } catch {
                        fail("Reopen Library and try again.");
                      }
                    }}
                  >
                    Delete all versions
                  </button>
                </details>
              </details>
            );
          })}
        {error}
      </div>
    </>
  );
}
export function Teach({
  bot,
  skill,
  change,
  observe,
  saved,
  insert,
}: {
  bot: string;
  skill: Skill;
  change: (s: Skill) => void;
  observe?: () => void;
  saved: () => void;
  insert: (s: Skill) => void;
}) {
  const [origin, source] = useState<number>();
  const [busy, lock] = useState(false),
    [error, fail] = useState("");
  return (
    <form
      className="identity"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!safeTask(skill.name + "\n" + skill.steps)) {
          fail("Replace private values with variables before saving.");
          return;
        }
        if (requirements(skill.steps).some((k) => !dependencies.includes(k))) {
          fail("Choose a supported connection under Task checks.");
          return;
        }
        lock(true);
        try {
          await api("skills", bot, { ...skill, op: "save" });
          saved();
        } catch (e) {
          fail((e as Error).message);
          lock(false);
        }
      }}
    >
      <label>
        Import instructions
        <input
          type="file"
          accept=".md,.txt,.json"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            if (!f) return;
            if (f.size > 12000 || !/[.](md|txt|json)$/i.test(f.name)) {
              fail("Choose Markdown, text or a task bundle under 12 KB.");
              return;
            }
            try {
              const content = new TextDecoder("utf8", { fatal: true }).decode(
                await f.arrayBuffer(),
              );
              const { name, steps, origin } = readSkill(content, f.name);
              source(origin);
              change({
                ...skill,
                name: name || skill.name,
                steps,
                origin: "Imported",
                source_version: origin ?? null,
              });
              fail("");
            } catch {
              fail(
                "Use plain instructions up to 3,000 characters. Choose a single SKILL.md with reviewed connections and no scripts or secrets.",
              );
            }
          }}
        />
      </label>
      <label>
        Task name
        <input
          required
          value={skill.name}
          maxLength={80}
          onChange={(e) => change({ ...skill, name: e.target.value })}
          placeholder="Export a weekly report"
        />
      </label>
      <label>
        Steps
        <textarea
          aria-label="Steps"
          rows={7}
          required
          maxLength={3000}
          value={skill.steps}
          onChange={(e) => change({ ...skill, steps: e.target.value })}
          placeholder="Describe what to do, when to stop and what to return."
        />
      </label>
      <small>
        Use double braces around a field like {"{{date}}"} to ask for a new
        value each time.
      </small>
      {/^((?:Right-)?Click) at \d+, \d+ — describe the target$/im.test(
        skill.steps,
      ) && (
        <details>
          <summary>Review unclear targets</summary>
          <small>
            Screen positions can change. Replace them with a check and a pause
            for manual confirmation.
          </small>
          <button
            type="button"
            onClick={() =>
              change({
                ...skill,
                steps: skill.steps.replace(
                  /^(?:Right-)?Click at \d+, \d+ — describe the target$/gim,
                  "Check: Confirm the page and control label.\nStop before clicking an unverified target.",
                ),
              })
            }
          >
            Apply to draft
          </button>
        </details>
      )}
      {origin && (
        <small>
          Imported from a Posse bundle · v{origin}. Verify the source and review
          the steps before saving.
        </small>
      )}
      <details>
        <summary>Task checks</summary>
        <small>
          Use {"{{date}}"} for inputs. Add checks and examples on their own
          lines. Saving grants no access.
        </small>
        <select
          aria-label="Required connection"
          value=""
          onChange={(e) => {
            const name = e.target.value;
            if (name && !requirements(skill.steps).includes(name))
              change({
                ...skill,
                steps: [skill.steps, "Requires: " + name]
                  .filter(Boolean)
                  .join("\n"),
              });
          }}
        >
          <option value="">Add required connection…</option>
          {dependencies.map((k) => (
            <option key={k}>{k}</option>
          ))}
        </select>
        {["Check: ", "Stop before: ", "Example: "].map((label) => (
          <button
            type="button"
            key={label}
            onClick={() =>
              change({
                ...skill,
                steps: [skill.steps, label].filter(Boolean).join("\n"),
              })
            }
          >
            {label.slice(0, -2)}
          </button>
        ))}
      </details>
      {skill.steps.trim() && (
        <details>
          <summary>Arrange steps</summary>
          {skill.steps.split("\n").map((row, i, rows) => {
            function move(delta: number) {
              const list = rows.slice();
              list.splice(i, 1);
              if (delta) list.splice(i + delta, 0, row);
              change({ ...skill, steps: list.join("\n") });
            }
            return (
              <div
                key={i}
                style={{ display: "flex", alignItems: "center", gap: 6 }}
              >
                <span style={{ flex: 1, overflowWrap: "anywhere" }}>
                  {i + 1}. {row}
                </span>
                <button
                  type="button"
                  aria-label={"Move step " + (i + 1) + " up"}
                  disabled={!i}
                  onClick={() => move(-1)}
                >
                  ↑
                </button>
                <button
                  type="button"
                  aria-label={"Move step " + (i + 1) + " down"}
                  disabled={i === rows.length - 1}
                  onClick={() => move(1)}
                >
                  ↓
                </button>
                <button
                  type="button"
                  aria-label={"Remove step " + (i + 1)}
                  onClick={() => move(0)}
                >
                  ×
                </button>
              </div>
            );
          })}
        </details>
      )}
      {observe && (
        <>
          <button type="button" onClick={observe}>
            Demonstrate on computer
          </button>
          <small>
            Take control to record common control labels, click locations and
            navigation keys. Text, clipboard and screen images are excluded.
            Pause before signing in.
          </small>
        </>
      )}
      <small>
        Remove sensitive details. Saved tasks appear in Library and run only
        when you send them.
      </small>
      {error && <small role="alert">{error}</small>}
      <button
        type="button"
        disabled={!skill.steps.trim()}
        onClick={() => insert({ ...skill, version: 0 })}
      >
        Preview in chat
      </button>
      <button className="white" disabled={busy}>
        Save task
      </button>
    </form>
  );
}
