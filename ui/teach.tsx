import {
  checkRequirements,
  dependencies,
  requirements,
  safeTask,
} from "../controller/procedure-check.ts";
import {
  ask,
  fieldName,
  limit,
  rehearsal,
  tidy,
  unclear,
} from "./demonstration.ts";
import { Path, StepList } from "./teach-steps.tsx";
import { emptySkill, type Task as Skill } from "./teaching.ts";
import "./teach.css";
import { useIntegrations, taskAccess } from "./integrations.tsx";
import {
  fill,
  inputs,
  procedure,
  changes,
  readSkill,
  bundleSkill,
} from "./procedure.ts";
import { useEffect, useState } from "react";
import { api, type Roster } from "./bots.tsx";
export { emptySkill, type Skill };
export function TaskInputs({
  test,
  bot,
  name,
  skill,
  insert,
  done,
  shown,
}: {
  name: string;
  shown?: boolean;
  // Right after a lesson was saved. Leaves without trying it.
  done?: () => void;
  test?: (steps: string[]) => void;
  bot: string;
  skill: Skill;
  insert: (s: string) => void;
}) {
  const [values, set] = useState(new Map<string, string>());
  const fields = inputs(skill.steps);
  const result = procedure(skill, values);
  const links = useIntegrations(bot, !!requirements(skill.steps).length);
  const checks = checkRequirements(skill.steps, taskAccess(links.items));
  const blocked = checks.some((c) => !c.ready);
  const [issue, fail] = useState("");
  const [checking, wait] = useState(false);
  return (
    <form
      className="identity teach-try"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!result || result.length > 4000 || blocked || checking) return;
        wait(true);
        fail("");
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
          insert(result);
        } catch (e) {
          fail(
            // Nobody answered, which says nothing about the task.
            e instanceof TypeError
              ? "Posse didn’t answer. Nothing went to the chat. Try again in a moment."
              : "The task or its access changed. Reopen it from Library.",
          );
        } finally {
          wait(false);
        }
      }}
    >
      {done && <Path at="try" shown={!!shown} />}
      {done && (
        <p className="teach-lead" role="status">
          Saved in {name}’s Library. Nothing has run yet.
        </p>
      )}
      <strong>
        {skill.name}
        {skill.version ? " · v" + skill.version : " · draft"}
      </strong>
      {!!fields.length && (
        <small>
          {name} asks for {fields.length === 1 ? "this" : "these"} each time.
          Use a sample now, and leave passwords out.
        </small>
      )}
      {fields.map((key) => (
        <label key={key}>
          {fieldName(key)}
          <input
            autoComplete="off"
            maxLength={500}
            required
            value={values.get(key) ?? ""}
            onChange={(e) => set(new Map(values).set(key, e.target.value))}
          />
        </label>
      ))}
      <details>
        <summary>What {name} gets</summary>
        <div className="procedure-diff">
          {result ?? fill(skill.steps, values)}
        </div>
      </details>
      {result && result.length > 4000 && (
        <small role="alert">Shorten the inputs to fit the message.</small>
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
      {test && (
        <div className="teach-way">
          <span>
            Go through the steps yourself first. Nothing is clicked, typed or
            sent.
          </span>
          <button
            type="button"
            className={done ? "white" : ""}
            onClick={() => test(rehearsal(fill(skill.steps, values)))}
          >
            Walk through it
          </button>
        </div>
      )}
      <div className="teach-way">
        <span>
          Put it in your message box. {name} starts only after you press Send,
          with the permissions it has now. Its computer needs another yes.
        </span>
        <button
          disabled={!result || result.length > 4000 || blocked || checking}
        >
          Preview in chat
        </button>
      </div>
      {done && (
        <div className="teach-actions">
          <button type="button" onClick={done}>
            Done
          </button>
        </div>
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
// Forgets something on purpose, and never by one press.
function Throw({
  open,
  words,
  yes,
  act,
}: {
  open: string;
  words: string;
  yes: string;
  act: () => void;
}) {
  const [asking, ask] = useState(false);
  return asking ? (
    <>
      <small>{words}</small>
      <button type="button" onClick={act}>
        {yes}
      </button>
      <button type="button" autoFocus onClick={() => ask(false)}>
        Keep it
      </button>
    </>
  ) : (
    <button type="button" onClick={() => ask(true)}>
      {open}
    </button>
  );
}
export function Teach({
  bot,
  name,
  skill,
  change: update,
  shown,
  resumed,
  flagged,
  restart,
  observe,
  saved,
  insert,
}: {
  bot: string;
  name: string;
  skill: Skill;
  change: (s: Skill) => void;
  // The steps come from a demonstration.
  shown?: boolean;
  // An unsaved task from before, which can be thrown away.
  resumed?: boolean;
  // Steps that didn't fit when the task was tried.
  flagged?: string[];
  restart?: () => void;
  observe?: () => void;
  saved: (task: Skill) => void;
  insert: (s: Skill) => void;
}) {
  const [origin, source] = useState<number>();
  const [busy, lock] = useState(false),
    [error, fail] = useState(""),
    // Somebody else saved this task in the meantime.
    [clash, meet] = useState(false);
  const [next, write] = useState(""),
    [plain, type] = useState(false);
  const rows = skill.steps.split("\n");
  const vague = rows.filter(unclear).length;
  // Whatever is still in the last box counts too.
  const whole = {
    ...skill,
    name: skill.name.trim(),
    steps: tidy([skill.steps, next.trim()].filter(Boolean).join("\n")).trim(),
  };
  const left = limit - whole.steps.length;
  // What was wrong may be right now.
  const change = (task: Skill) => {
    fail("");
    update(task);
  };
  const add = (line: string) =>
    change({
      ...skill,
      steps: [skill.steps, line].filter(Boolean).join("\n"),
    });
  // Without an answer the task may be saved all the same.
  async function arrived() {
    const { skills } = await api("skills", bot, { op: "list" });
    const now = skills.find((s: Skill) => s.id === whole.id);
    if (
      now?.version === whole.version + 1 &&
      now.name === whole.name &&
      now.steps === whole.steps
    )
      return true;
    meet((now?.version ?? 0) !== whole.version);
    return false;
  }
  return (
    <form
      className="identity teach-review"
      onSubmit={async (e) => {
        e.preventDefault();
        if (busy) return;
        meet(false);
        if (!whole.steps) {
          fail("Add at least one step before saving.");
          return;
        }
        if (left < 0) {
          fail("Shorten the steps to 3,000 characters before saving.");
          return;
        }
        if (!safeTask(whole.name + "\n" + whole.steps)) {
          fail("Take passwords and keys out before saving.");
          return;
        }
        if (requirements(whole.steps).some((k) => !dependencies.includes(k))) {
          fail("Choose a supported connection under More options.");
          return;
        }
        lock(true);
        fail("");
        try {
          await api("skills", bot, { ...whole, op: "save" });
          saved(whole);
        } catch {
          try {
            if (await arrived()) return saved(whole);
            fail("The task wasn’t saved. Your steps are still here.");
          } catch {
            fail(
              "Posse didn’t answer. Your steps are still here, so try again in a moment.",
            );
          }
          lock(false);
        }
      }}
    >
      {!skill.version && <Path at="check" shown={!!shown} />}
      {resumed && restart && (
        <div className="teach-notice">
          <small>
            {skill.version
              ? "You changed this task before and didn’t save it yet."
              : "This task isn’t saved yet. You can go on where you left."}
          </small>
          <div className="teach-actions">
            <Throw
              open={skill.version ? "Go back to the saved one" : "Start over"}
              words={
                skill.version
                  ? "Your changes will be gone."
                  : "These steps will be gone."
              }
              yes="Throw them away"
              act={restart}
            />
          </div>
        </div>
      )}
      <p className="teach-lead">
        {shown
          ? "This is what " +
            name +
            " will follow. Correct anything that’s off."
          : skill.steps.trim()
            ? "This is what " + name + " will follow."
            : "Tell " +
              name +
              " what to do, one step at a time. Say when to stop and what to give back."}
      </p>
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
      {vague > 0 && (
        <div className="teach-notice">
          <small>
            {vague === 1
              ? "One click has no name yet."
              : vague + " clicks have no name yet."}{" "}
            Places on a screen move, so say what it was, like “the blue Export
            button”.
          </small>
          <div className="teach-actions">
            <button
              type="button"
              onClick={() =>
                change({
                  ...skill,
                  steps: rows
                    .map((row) => (unclear(row) ? ask : row))
                    .join("\n"),
                })
              }
            >
              Have {name} ask me instead
            </button>
          </div>
        </div>
      )}
      <div className="teach-steps-head">
        <span>Steps</span>
        <button
          type="button"
          onClick={() => {
            if (!plain) {
              if (next.trim()) add(next.trim());
              write("");
            }
            type(!plain);
          }}
        >
          {plain ? "Edit as a list" : "Edit as text"}
        </button>
      </div>
      {plain ? (
        <textarea
          aria-label="Steps"
          rows={Math.min(14, Math.max(7, rows.length + 1))}
          value={skill.steps}
          onChange={(e) => change({ ...skill, steps: e.target.value })}
          placeholder="Describe what to do, when to stop and what to return."
        />
      ) : (
        <StepList
          name={name}
          steps={skill.steps}
          change={(steps) => change({ ...skill, steps })}
          flagged={flagged}
          next={next}
          write={write}
        />
      )}
      {left < 300 && (
        <small role="status">
          {left < 0
            ? -left + " characters too long to save."
            : left + " characters left."}
        </small>
      )}
      {!!origin && (
        <small>
          Imported from a Posse bundle · v{origin}. Verify the source and review
          the steps before saving.
        </small>
      )}
      <details>
        <summary>More options</summary>
        <small>
          {"{{date}}"} in a step asks for a new date each time. Any word works.
        </small>
        <div className="teach-actions">
          {[
            ["Check: ", "Add a check"],
            ["Stop before: ", "Add a stop"],
            ["Example: ", "Add an example"],
          ].map(([line, words]) => (
            <button
              type="button"
              key={line}
              onClick={(e) => {
                const form = e.currentTarget.form;
                add(line);
                requestAnimationFrame(() =>
                  form
                    ?.querySelector<HTMLElement>("li:last-child textarea")
                    ?.focus(),
                );
              }}
            >
              {words}
            </button>
          ))}
        </div>
        <select
          aria-label="Required connection"
          value=""
          onChange={(e) => {
            const name = e.target.value;
            if (name && !requirements(skill.steps).includes(name))
              add("Requires: " + name);
          }}
        >
          <option value="">Add required connection…</option>
          {dependencies.map((k) => (
            <option key={k}>{k}</option>
          ))}
        </select>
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
                write("");
                change({
                  ...skill,
                  name: name || skill.name,
                  steps,
                  origin: "Imported",
                  source_version: origin ?? null,
                });
              } catch {
                fail(
                  "Use plain instructions up to 3,000 characters. Choose a single SKILL.md with reviewed connections and no scripts or secrets.",
                );
              }
            }}
          />
        </label>
        <small>
          An import replaces the steps above. Saving grants no access.
        </small>
        <button
          type="button"
          disabled={!whole.steps}
          onClick={() => insert({ ...whole, version: 0 })}
        >
          Use once without saving
        </button>
      </details>
      <div className="teach-foot">
        {error && <small role="alert">{error}</small>}
        {clash && (
          <div className="teach-actions">
            <small>Somebody changed this task somewhere else.</small>
            <button
              type="button"
              onClick={() => {
                change({ ...skill, id: emptySkill().id, version: 0 });
                meet(false);
              }}
            >
              Keep mine as a new task
            </button>
          </div>
        )}
        <div className="teach-actions">
          <button className="white" disabled={busy}>
            {busy ? "Saving…" : "Save task"}
          </button>
          {observe && (
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                if (next.trim()) add(next.trim());
                observe();
              }}
            >
              {skill.steps.trim()
                ? "Show more on the computer"
                : "Show it on the computer instead"}
            </button>
          )}
        </div>
        <small>Goes to {name}’s Library and only runs when you send it.</small>
      </div>
    </form>
  );
}
