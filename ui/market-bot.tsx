import { useEffect, useState, type ReactNode } from "react";
import { ChevronRight, Plus } from "lucide-react";
import { levels, type AppState } from "../controller/app-actions.ts";
import { apps } from "../controller/app-catalog.ts";
import {
  dependencies,
  requirements,
  safeTask,
} from "../controller/procedure-check.ts";
import { api, type Roster } from "./bots.tsx";
import { troubled } from "./connected-apps.tsx";
import { Mark } from "./connector-logos.tsx";
import { useEscape } from "./escape.ts";
import { readSkill } from "./procedure.ts";
import { starters } from "./starter-skills.ts";
import type { Skill } from "./teach.tsx";

const said = (e: unknown) =>
  e instanceof Error && e.message
    ? e.message
    : "Reconnect to the workspace and try again.";
export type Plugin = {
  id: string;
  enabled: boolean;
  status: string;
  issue: string | null;
};
// Everything one bot can reach, in one place: tools that only read, accounts in
// other apps and the skills it was taught. Each part is changed where it was
// always checked, so nothing here has rules of its own.
export function BotShelf<P extends Plugin>({
  bot,
  bots,
  pick,
  plugins,
  loaded,
  look,
  manage,
  toggle,
  project,
  openApp,
  browse,
  suggestions,
  changed,
  useSkill,
}: {
  bot: string;
  bots: Record<string, { name: string }>;
  pick: (bot: string) => void;
  plugins: P[];
  loaded: boolean;
  look: (plugin: P) => { title: string; logo: ReactNode; from: string };
  manage: (plugin: P) => void;
  toggle: (plugin: P) => Promise<void>;
  // Missing while it loads, null when it could not be reached.
  project?: AppState | null;
  openApp: (id: string) => void;
  browse: () => void;
  suggestions: ReactNode;
  changed: () => void;
  useSkill?: (skill: Skill) => void;
}) {
  const [busy, lock] = useState(false);
  const [issue, fail] = useState("");
  const name = bots[bot].name;
  const accounts = (project?.grants ?? [])
    .filter((g) => g.conversation === bot && g.level !== "off")
    .flatMap((g) => {
      const account = project!.accounts.find((a) => a.id === g.account);
      const app = apps.find((a) => a.id === account?.app);
      return account && app ? [{ ...g, account, app }] : [];
    });
  return (
    <div className="bot-shelf">
      <label className="shelf-bot">
        Bot
        <select
          value={bot}
          onChange={(e) => {
            fail("");
            pick(e.target.value);
          }}
        >
          {Object.entries(bots).map(([id, b]) => (
            <option key={id} value={id}>
              {b.name}
            </option>
          ))}
        </select>
      </label>
      {issue && <small role="alert">{issue}</small>}
      <section aria-label={"Plugins for " + name}>
        <h4>Plugins</h4>
        {!loaded ? (
          <small role="status">Checking…</small>
        ) : !plugins.length ? (
          <small>
            {name} has no plugins yet.{" "}
            <button className="inline" onClick={browse}>
              Browse Marketplace
            </button>
          </small>
        ) : (
          <ul className="shelf-list">
            {plugins.map((p) => {
              const { title, logo, from } = look(p);
              return (
                <li key={p.id}>
                  <button className="shelf-open" onClick={() => manage(p)}>
                    {logo}
                    <span>
                      <b>{title}</b>
                      <small data-problem={!!p.issue || undefined}>
                        {p.enabled ? (p.issue ?? p.status) : "Off"} · {from}
                      </small>
                    </span>
                  </button>
                  <button
                    role="switch"
                    aria-checked={p.enabled}
                    aria-label={title + " for " + name}
                    disabled={busy}
                    onClick={async () => {
                      lock(true);
                      fail("");
                      try {
                        await toggle(p);
                      } catch (e) {
                        fail(said(e));
                      } finally {
                        lock(false);
                      }
                    }}
                  >
                    <i />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>
      <section aria-label={"Connected apps for " + name}>
        <h4>Connected apps</h4>
        {project === undefined ? (
          <small role="status">Checking…</small>
        ) : !project ? (
          <small role="alert">
            Couldn’t check connected apps. Reopen Marketplace to try again.
          </small>
        ) : accounts.length ? (
          <ul className="shelf-list">
            {accounts.map(({ account, app, level }) => (
              <li key={account.id}>
                <button className="shelf-open" onClick={() => openApp(app.id)}>
                  <Mark name={app.name} />
                  <span>
                    <b>
                      {app.name} · {account.label}
                    </b>
                    <small
                      data-problem={
                        !account.active || !!troubled(account) || undefined
                      }
                    >
                      {troubled(account) ||
                        (account.active
                          ? levels[level]
                          : "Needs a new sign-in")}
                    </small>
                  </span>
                  <ChevronRight />
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <small>
            {name} can’t use any account yet.{" "}
            <button className="inline" onClick={() => openApp("all")}>
              Choose an app
            </button>
          </small>
        )}
      </section>
      <BotSkills
        changed={changed}
        key={bot}
        bot={bot}
        name={name}
        useSkill={useSkill}
      />
      {suggestions}
    </div>
  );
}

function BotSkills({
  bot,
  name,
  changed,
  useSkill,
}: {
  bot: string;
  name: string;
  changed: () => void;
  useSkill?: (skill: Skill) => void;
}) {
  const [skills, set] = useState<Skill[]>();
  const [draft, edit] = useState<Skill>();
  const [removing, ask] = useState("");
  const [copying, copy] = useState("");
  const [others, offer] = useState<Roster["bots"]>([]);
  const [busy, lock] = useState(false);
  const [issue, fail] = useState("");
  const [info, note] = useState("");
  useEscape(!!draft, () => {
    if (!busy) edit(undefined);
  });
  useEscape(!!removing, () => ask(""));
  useEscape(!!copying, () => copy(""));
  async function load() {
    const { skills }: { skills: Skill[] } = await api("skills", bot, {
      op: "list",
    });
    // All versions come, with the newest first.
    set(
      skills
        .filter(
          (s) => !skills.some((t) => t.id === s.id && t.version > s.version),
        )
        .sort((a, b) => a.name.localeCompare(b.name)),
    );
  }
  useEffect(() => {
    let active = true;
    load().catch(() => active && fail("Couldn’t load skills."));
    return () => {
      active = false;
    };
  }, [bot]);
  async function run(work: () => Promise<unknown>, done: string) {
    lock(true);
    fail("");
    note("");
    try {
      await work();
      changed();
      try {
        await load();
      } catch {
        fail("The change was saved. Reopen Marketplace to refresh this list.");
        return true;
      }
      note(done);
      return true;
    } catch {
      fail(
        "This wasn’t saved. The skill or bot may have changed. Reopen this page and try again.",
      );
      return false;
    } finally {
      lock(false);
    }
  }
  const save = (skill: Skill) =>
    run(
      () => api("skills", bot, { ...skill, op: "save" }),
      `Saved “${skill.name.trim()}” for ${name}.`,
    );
  if (draft)
    return (
      <SkillEditor
        skill={draft}
        busy={busy}
        issue={issue}
        cancel={() => {
          fail("");
          edit(undefined);
        }}
        save={async (s) => {
          if (await save(s)) edit(undefined);
        }}
      />
    );
  const has = (starter: string) =>
    skills?.some((s) => s.name.toLowerCase() === starter.toLowerCase());
  const fresh = starters.filter((s) => !has(s.name));
  return (
    <section aria-label={"Skills for " + name}>
      <h4>
        Skills
        <button
          onClick={() => {
            fail("");
            note("");
            edit({ id: crypto.randomUUID(), name: "", steps: "", version: 0 });
          }}
        >
          <Plus />
          New skill
        </button>
      </h4>
      <small>
        A skill is a way of working you teach a bot. It’s also in its Library
        under Taught tasks, and brings no access of its own.
      </small>
      {issue && <small role="alert">{issue}</small>}
      {info && <small role="status">{info}</small>}
      {!skills && !issue && <small role="status">Checking…</small>}
      {!!skills?.length && (
        <ul className="shelf-list">
          {skills.map((s) => (
            <li key={s.id} className="shelf-skill">
              <details>
                <summary>
                  <span>
                    <b>{s.name}</b>
                    <small>
                      {s.origin ?? "Personal"} · v{s.version}
                    </small>
                  </span>
                </summary>
                <p>{s.steps}</p>
                <div className="actions">
                  {useSkill && (
                    <button onClick={() => useSkill(s)}>Use in chat</button>
                  )}
                  <button
                    disabled={busy}
                    onClick={() => {
                      note("");
                      edit(s);
                    }}
                  >
                    Edit
                  </button>
                  <button
                    disabled={busy}
                    onClick={async () => {
                      fail("");
                      ask("");
                      try {
                        const roster: Roster = await api("bots", "main", {
                          op: "list",
                        });
                        offer(roster.bots.filter((b) => b.id !== bot));
                        copy(s.id);
                      } catch {
                        fail("Couldn’t load your other bots. Try again.");
                      }
                    }}
                  >
                    Copy to…
                  </button>
                  <button
                    disabled={busy}
                    onClick={() => {
                      copy("");
                      ask(s.id);
                    }}
                  >
                    Remove…
                  </button>
                </div>
                {copying === s.id && (
                  <div className="shelf-ask">
                    <small>
                      {others.length
                        ? "The other bot gets its own copy. Access stays here."
                        : "There is no other bot yet."}
                    </small>
                    {others.map((b) => (
                      <button
                        key={b.id}
                        disabled={busy}
                        onClick={async () => {
                          if (
                            await run(
                              () =>
                                api("skills", bot, {
                                  ...s,
                                  op: "copy",
                                  approved: true,
                                  target: b.id,
                                  generation: b.generation,
                                  revision: b.identity_revision,
                                }),
                              `Copied “${s.name}” to ${b.name}.`,
                            )
                          )
                            copy("");
                        }}
                      >
                        {b.name}
                      </button>
                    ))}
                    <button onClick={() => copy("")}>Cancel</button>
                  </div>
                )}
                {removing === s.id && (
                  <div className="shelf-ask">
                    <small>
                      Remove “{s.name}” and its earlier versions from {name}?
                      Copies in other bots stay.
                    </small>
                    <button
                      disabled={busy}
                      onClick={async () => {
                        await run(
                          () => api("skills", bot, { ...s, op: "remove" }),
                          `Removed “${s.name}”.`,
                        );
                        ask("");
                      }}
                    >
                      Remove skill
                    </button>
                    <button onClick={() => ask("")}>Cancel</button>
                  </div>
                )}
              </details>
            </li>
          ))}
        </ul>
      )}
      {skills && fresh.length > 0 && (
        <details className="starters">
          <summary>Add a ready-made skill</summary>
          <ul className="shelf-list">
            {fresh.map((s) => (
              <li key={s.name}>
                <span className="shelf-text">
                  <b>{s.name}</b>
                  <small>
                    {s.about} · Works with {s.with.join(", ")}
                  </small>
                </span>
                {/* They see every word before it is saved. */}
                <button
                  aria-label={"Review " + s.name}
                  onClick={() => {
                    note("");
                    edit({
                      id: crypto.randomUUID(),
                      name: s.name,
                      steps: s.steps,
                      version: 0,
                    });
                  }}
                >
                  Review
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

function SkillEditor({
  skill,
  busy,
  issue,
  cancel,
  save,
}: {
  skill: Skill;
  busy: boolean;
  issue: string;
  cancel: () => void;
  save: (skill: Skill) => void;
}) {
  const [now, change] = useState(skill);
  const [problem, fail] = useState("");
  return (
    <form
      className="skill-editor"
      onSubmit={(e) => {
        e.preventDefault();
        const unknown = requirements(now.steps).filter(
          (k) => !dependencies.includes(k),
        );
        if (!safeTask(now.name + "\n" + now.steps))
          fail(
            "This looks like it has a password or key in it. Take it out first.",
          );
        else if (unknown.length)
          fail(
            `Posse has no service called “${unknown[0]}”. Check “Requires:”.`,
          );
        else {
          fail("");
          save(now);
        }
      }}
    >
      <h4>{skill.version ? "Edit skill" : "New skill"}</h4>
      <label>
        Name
        <input
          autoFocus
          required
          maxLength={80}
          disabled={busy}
          value={now.name}
          placeholder="Prepare a weekly report"
          onChange={(e) => change({ ...now, name: e.target.value })}
        />
      </label>
      <label>
        Steps
        <textarea
          required
          rows={9}
          maxLength={3000}
          disabled={busy}
          value={now.steps}
          placeholder="Say what to do, when to stop and what to return."
          onChange={(e) => change({ ...now, steps: e.target.value })}
        />
      </label>
      <small>
        Write {"{{topic}}"} where you want to be asked for something each time.
        Leave out passwords.
      </small>
      {!skill.version && (
        <label>
          Or open a SKILL.md, text or task file
          <input
            disabled={busy}
            type="file"
            accept=".md,.txt,.json"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              try {
                if (file.size > 12000 || !/[.](md|txt|json)$/i.test(file.name))
                  throw Error();
                const read = readSkill(
                  new TextDecoder("utf8", { fatal: true }).decode(
                    await file.arrayBuffer(),
                  ),
                  file.name,
                );
                change({
                  ...now,
                  name: read.name || now.name,
                  steps: read.steps,
                  origin: "Imported",
                  source_version: read.origin ?? null,
                });
                fail("");
              } catch {
                fail(
                  "Posse can’t use this file. Choose plain instructions of up to 3,000 characters, without scripts or keys.",
                );
              }
            }}
          />
        </label>
      )}
      {(problem || issue) && <small role="alert">{problem || issue}</small>}
      <div className="actions">
        <button type="button" disabled={busy} onClick={cancel}>
          Cancel
        </button>
        <button
          className="white"
          disabled={busy || !now.name.trim() || !now.steps.trim()}
        >
          {busy ? "Saving…" : "Save skill"}
        </button>
      </div>
    </form>
  );
}
