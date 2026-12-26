import { money } from "./usage-data.ts";
import { UsageHistory } from "./usage.tsx";
import { PicksBots } from "./bot-settings.tsx";
import { parsePreset, type extras } from "../controller/preset.ts";
import { keyAuth, modelName } from "../controller/providers.ts";
export { modelName };
import type { Template } from "./settings.tsx";
import { AvatarStyle, savedPortrait } from "./avatar.tsx";
import { useContext, useEffect, useRef, useState } from "react";
import { ArrowUpRight } from "lucide-react";
export function modelOf(bot: {
  auth?: string;
  model?: string;
  remote_model?: string | null;
  auto_model?: boolean;
}) {
  if (bot.auth === "chatgpt" || bot.auth === "claude")
    return modelName(bot.remote_model);
  if (bot.auth && bot.auth !== "none")
    return "Cloud · " + modelName(bot.remote_model);
  // Automatic only picks a size, so the family is the honest name for it.
  return bot.auto_model ? "Qwen 2.5" : modelName(bot.model);
}
export type Inactive = {
  id: string;
  name: string;
  // Absent on an older controller.
  avatar?: number;
  color?: string | null;
  lifecycle: string;
  generation?: number;
  identity_revision?: number;
};
export type Roster = {
  workspace?: string;
  folders?: string[];
  revision?: number;
  featured?: string | null;
  // A new workspace that nobody has used yet.
  welcome?: boolean;
  cleanupPending?: boolean;
  inactive?: Inactive[];
  bots: {
    id: string;
    generation?: number;
    identity_revision?: number;
    preview?: string;
    created?: string;
    name: string;
    avatar: number;
    role_label?: string;
    color?: string | null;
    private_display?: string | null;
    category: string;
    model?: string;
    remote_model?: string | null;
    auto_model?: boolean;
    auth: string;
  }[];
};
export class CatalogFailure extends Error {
  constructor(
    message: string,
    readonly reason?: string,
  ) {
    super(message);
  }
}
export function post(
  route: string,
  bot: string,
  input: object,
  signal?: AbortSignal,
) {
  return fetch("/" + route + "?conversation=" + bot, {
    method: "POST",
    signal,
    headers: {
      "X-Posse-Protocol": "3",
      authorization: "Bearer " + sessionStorage.workspace,
    },
    body: JSON.stringify(input),
  });
}
export async function api(route: string, bot: string, input: object) {
  const r = await post(route, bot, input);
  if (
    route === "preferences" &&
    "op" in input &&
    input.op === "discover" &&
    r.status === 502
  ) {
    const { catalog } = await r.json();
    if (catalog === "access")
      throw new CatalogFailure(
        "provider" in input && input.provider === "chatgpt"
          ? "Sign in with ChatGPT again to see available models."
          : "provider" in input && input.provider === "claude"
            ? "Sign in with Claude again to see available models."
            : "The provider denied access to the model list. Check your API key and account permissions.",
        catalog,
      );
    if (catalog === "limited")
      throw new CatalogFailure(
        "The provider is limiting requests. Try again in a few minutes.",
      );
    if (catalog === "empty")
      throw new CatalogFailure(
        "This account doesn’t list any models Posse can use.",
      );
  }
  if (!r.ok)
    throw Error(
      r.status === 426
        ? "Reopen Posse to update this window."
        : r.status === 428
          ? "Release the shared login in Computer before removing this bot."
          : r.status === 424
            ? "Choose a different main bot before deleting this one."
            : r.status === 423
              ? "This bot is linked to a group, shared memory or delegated work. Remove those links first."
              : r.status === 412
                ? "Save your files, then clear the conversation before deleting this bot."
                : r.status === 422
                  ? "A bot already has that name."
                  : r.status === 403
                    ? "Check your passphrase or sign in again."
                    : r.status === 409
                      ? "This bot changed or is busy. Reopen settings."
                      : "Check the details and try again.",
    );
  return r.json();
}
// A window that was closed by accident opens again with what was in it.
type Unfinished = {
  key?: string;
  name: string;
  avatar: number;
  color: string | null;
  role_label: string;
  instructions: string;
  category: string;
};
let unfinished: Unfinished | undefined;
export function NewBot({
  template,
  start,
  preview,
  portraits,
  created,
  hold,
  cancel,
}: {
  template?: Template;
  // The look to open with when no template sets one.
  start: () => { avatar: number; color: string };
  preview: (id: number, color: string | null) => React.ReactNode;
  portraits: (
    id: number,
    select: (id: number) => void,
    color: string | null,
    tint: (color: string | null) => void,
  ) => React.ReactNode;
  created: (r: Roster, id: string) => void;
  // Keeps the window open while the bot is being made.
  hold: (busy: boolean) => void;
  cancel: () => void;
}) {
  const round = useContext(AvatarStyle);
  const [first] = useState(start);
  const [before] = useState(() => template ?? unfinished);
  // The same bot, however often its creation is sent.
  const [key] = useState(
    () => (template ? undefined : unfinished?.key) ?? crypto.randomUUID?.(),
  );
  const [role_label, role] = useState(before?.role_label ?? ""),
    [color, tint] = useState<string | null>(
      before ? (before.color ?? null) : first.color,
    ),
    [avatar, look] = useState(
      savedPortrait(before?.avatar ?? first.avatar, round),
    ),
    [instructions, write] = useState(before?.instructions ?? ""),
    [name, type] = useState(before?.name ?? ""),
    [category, group] = useState(before?.category ?? "My bots"),
    [busy, lock] = useState(false),
    [error, fail] = useState("");
  const [bundle, review] = useState<ReturnType<typeof extras>>(),
    [include, allow] = useState(false);
  const over = useRef(false);
  useEffect(() => {
    if (template || over.current) return;
    unfinished =
      name.trim() || instructions.trim()
        ? { key, name, avatar, color, role_label, instructions, category }
        : undefined;
  }, [key, name, avatar, color, role_label, instructions, category]);
  function forget() {
    over.current = true;
    if (!template) unfinished = undefined;
  }
  return (
    <form
      className="new-bot"
      data-watching
      onSubmit={async (e) => {
        e.preventDefault();
        if (busy || !name.trim() || !category.trim()) return;
        lock(true);
        hold(true);
        fail("");
        try {
          const r = await api("bots", "main", {
            op: "create",
            key,
            ...(include ? bundle : {}),
            name,
            category,
            avatar,
            color,
            role_label,
            instructions,
          });
          hold(false);
          forget();
          created(r, r.id);
        } catch (err) {
          hold(false);
          fail(
            err instanceof TypeError
              ? "Posse didn’t answer. Try again in a moment. You won’t get the bot twice."
              : (err as Error).message,
          );
          lock(false);
        }
      }}
    >
      {preview(avatar, color)}
      <label className="name">
        Name
        <input
          autoFocus
          autoComplete="off"
          placeholder="Bot name"
          maxLength={40}
          value={name}
          onChange={(e) => type(e.target.value)}
        />
      </label>
      {portraits(avatar, look, color, tint)}
      <details className="bot-advanced" open={!!(template || before?.instructions) || undefined}>
        <summary>More options</summary>
        <div>
          <label>
            Instructions
            <textarea
              value={instructions}
              maxLength={1200}
              rows={4}
              onChange={(event) => write(event.target.value)}
              placeholder="What should this bot focus on?"
            />
          </label>
          <label>
            Import a bot template
            <input
              type="file"
              accept=".json,.md,.txt,application/json"
              disabled={busy}
              onChange={async (event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (!file) return;
                lock(true);
                try {
                  if (file.size > 65536) throw Error();
                  const t = parsePreset(await file.text(), file.name);
                  review({
                    skills: t.skills,
                    capabilities: t.capabilities,
                    memory: t.memory,
                  });
                  allow(false);
                  type(t.name);
                  look(savedPortrait(t.avatar, round));
                  tint(t.color ?? null);
                  role(t.role_label ?? "");
                  write(t.instructions ?? "");
                  fail("");
                } catch {
                  fail(
                    "Check for private credentials or invalid fields. Use JSON, Markdown or text up to 64 KB.",
                  );
                } finally {
                  lock(false);
                }
              }}
            />
            <small>
              Review the instructions before creating this bot. Templates do not
              transfer accounts or permissions.
            </small>
          </label>
          {bundle && (
            <div>
              {bundle.capabilities.length > 0 && (
                <p>
                  Requested connections · {bundle.capabilities.join(", ")}. Only
                  your existing shared defaults apply.
                </p>
              )}
              {bundle.memory && <p>Private memory · {bundle.memory}</p>}
              {bundle.skills.map((skill, i) => (
                <details key={i}>
                  <summary>{skill.name}</summary>
                  <p>{skill.steps}</p>
                </details>
              ))}
              {(bundle.memory || bundle.skills.length > 0) && (
                <label>
                  <input
                    type="checkbox"
                    checked={include}
                    onChange={(e) => allow(e.target.checked)}
                  />
                  Include reviewed memory and tasks
                </label>
              )}
            </div>
          )}
          <label>
            Role for delegation
            <input
              value={role_label}
              maxLength={120}
              onChange={(e) => role(e.target.value)}
              placeholder="Research, writing, design…"
            />
          </label>
          <label>
            Group
            <input
              maxLength={40}
              value={category}
              onChange={(e) => group(e.target.value)}
            />
          </label>
        </div>
      </details>
      {error && <small role="alert">{error}</small>}
      <div className="actions">
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            forget();
            cancel();
          }}
        >
          Cancel
        </button>
        <button
          disabled={busy || !name.trim() || !category.trim()}
          className="white"
        >
          {busy ? "Creating…" : "Create bot"}
        </button>
      </div>
    </form>
  );
}
type Settings = {
  auto_team: boolean;
  auto_handoff: number;
  delegation_limit: number | null;
  contacts: { id: string; name: string }[];
  archived: { id: string; note: string; expires?: string }[];
  facts: {
    expires?: string;
    id: string;
    owner: string;
    name: string;
    note: string;
    recipients: string[];
  }[];
  suggestions: { id: string; note: string; uses: number }[];
  memory: string;
  identity_revision: number;
  auth: string;
  remote_model: string;
  input_rate: string;
  output_rate: string;
  subscription?: boolean;
  usage_alert?: string;
  usage: {
    model: string;
    auth: string;
    input: string;
    output: string;
    cached: string;
    turns: string;
    measured: string;
    estimate: string;
    priced: string;
  }[];
};
export function Preferences({
  workspaceUsage = false,
  bot,
  mode,
  generation,
  close,
}: {
  bot: string;
  mode: string;
  workspaceUsage?: boolean;
  generation?: number;
  close: () => void;
}) {
  const [data, set] = useState<Settings>(),
    [note, setNote] = useState(""),
    [recipients, share] = useState<string[]>([]),
    [memory, edit] = useState(""),
    [error, fail] = useState(""),
    [busy, lock] = useState(false);
  const [days, expire] = useState(0);
  const refresh = async (first = false) => {
    const r = await api("preferences", bot, { op: "list" });
    set(r);
    if (first) edit(r.memory);
  };
  useEffect(() => {
    void refresh(true).catch(() => fail("Reconnect and reopen settings."));
  }, [bot]);
  async function update(input: object) {
    lock(true);
    fail("");
    try {
      await api("preferences", bot, {
        ...input,
        revision: data?.identity_revision,
      });
      await refresh();
      if ("note" in input) {
        expire(0);
        setNote("");
        share([]);
      }
    } catch (e) {
      fail(String(e));
    } finally {
      lock(false);
    }
  }
  async function saveMemory() {
    lock(true);
    fail("");
    try {
      await api("preferences", bot, {
        op: "memory",
        value: memory,
        revision: data?.identity_revision,
      });
      close();
    } catch (e) {
      fail(String(e));
    } finally {
      lock(false);
    }
  }
  // Only a key has a price per message. Posse estimates with it.
  async function saveRates(form: FormData) {
    const rate = (name: string) =>
      form.get(name) ? Number(form.get(name)) : null;
    lock(true);
    fail("");
    try {
      await api("connection", bot, {
        connection: data!.auth,
        remote: data!.remote_model,
        generation,
        inputRate: rate("input"),
        outputRate: rate("output"),
      });
      await refresh();
    } catch (e) {
      fail(String(e));
    } finally {
      lock(false);
    }
  }
  if (!data) return <small>{error || "Loading…"}</small>;
  const spent = data.usage.reduce(
    (sum, u) => sum + Number(u.estimate ?? 0),
    0,
  );
  return (
    <div
      className={"work bot-options" + (mode === "Usage" ? " usage-page" : "")}
    >
      {mode === "Memory" ? (
        <>
          <small>
            This bot uses these notes in regular chats, including with a cloud
            model. Leave blank to erase. Previous replies stay in chat history.
          </small>
          <textarea
            aria-label="Bot memory"
            placeholder="Remember my writing preferences…"
            rows={8}
            maxLength={2000}
            value={memory}
            onChange={(e) => edit(e.target.value)}
          />
          <button
            className="white"
            disabled={busy}
            onClick={() => void saveMemory()}
          >
            Save memory
          </button>
          <h3>Knowledge</h3>
          <small>
            Save a preference from chat or add a fact. Choose who can use it in
            local chats. Up to four facts are selected by matching words in your
            message, with recent facts first on ties. Archiving stops future
            recall for all bots. Previous replies stay in history.
          </small>
          {data.facts.map((f) => (
            <article key={f.id}>
              {f.note}
              <small>
                {f.owner === bot
                  ? f.recipients.length
                    ? "Shared with " +
                      data.contacts
                        .filter((b) => f.recipients.includes(b.id))
                        .map((b) => b.name)
                        .join(", ")
                    : "Private"
                  : "From " + f.name}
              </small>
              {f.expires && (
                <small>Archives {new Date(f.expires).toLocaleString()}</small>
              )}
              {f.owner === bot && (
                <button
                  disabled={busy}
                  onClick={() => void update({ op: "archiveFact", id: f.id })}
                >
                  Archive fact
                </button>
              )}
              {f.owner === bot && (
                <button
                  disabled={busy}
                  onClick={() => void update({ op: "forgetFact", id: f.id })}
                >
                  Forget fact
                </button>
              )}
            </article>
          ))}
          {!!data.archived?.length && (
            <details>
              <summary>Archived facts ({data.archived.length})</summary>
              <small>
                Restore saves a private copy without an expiry. It doesn’t
                resume sharing. Archived facts count toward the 40-fact limit.
              </small>
              {data.archived.map((f) => (
                <article key={f.id}>
                  {f.note}
                  <button
                    disabled={busy}
                    onClick={() => void update({ op: "restoreFact", id: f.id })}
                  >
                    Restore privately
                  </button>
                  <button
                    disabled={busy}
                    onClick={() => void update({ op: "forgetFact", id: f.id })}
                  >
                    Forget fact
                  </button>
                </article>
              ))}
            </details>
          )}
          {data.suggestions.map((s) => (
            <article key={s.id}>
              <button disabled={busy || !!note} onClick={() => setNote(s.note)}>
                Review suggestion · {s.note}
              </button>
              {s.uses > 1 && <small>Seen in {s.uses} messages</small>}
              <button
                disabled={busy}
                onClick={() =>
                  void update({ op: "dismissSuggestion", id: s.id })
                }
              >
                Dismiss
              </button>
            </article>
          ))}
          <input
            aria-label="New fact"
            disabled={busy}
            placeholder="I prefer short weekly updates"
            value={note}
            maxLength={500}
            onChange={(e) => setNote(e.target.value)}
          />
          {note && (
            <>
              <label>
                Archive after
                <select
                  disabled={busy}
                  value={days}
                  onChange={(e) => expire(Number(e.target.value))}
                >
                  <option value={0}>Keep until I remove it</option>
                  {[1, 7, 30, 90].map((n) => (
                    <option key={n} value={n}>
                      {n} {n === 1 ? "day" : "days"}
                    </option>
                  ))}
                </select>
              </label>
              <small>Also share with</small>
              {data.contacts.map((b) => (
                <label key={b.id}>
                  <input
                    type="checkbox"
                    disabled={busy}
                    checked={recipients.includes(b.id)}
                    onChange={(e) =>
                      share(
                        e.target.checked
                          ? [...recipients, b.id]
                          : recipients.filter((id) => id !== b.id),
                      )
                    }
                  />
                  {b.name}
                </label>
              ))}
              <button
                disabled={busy || !note.trim()}
                onClick={() =>
                  void update({ op: "remember", note, recipients, days })
                }
              >
                Remember fact
              </button>
            </>
          )}
          <h3>Teamwork</h3>
          <label>
            <input
              type="checkbox"
              checked={data.auto_team}
              disabled={busy}
              onChange={(e) =>
                void update({ op: "routing", enabled: e.target.checked })
              }
            />
            Choose collaborators automatically
          </label>
          <small>
            Share parts of multi-step requests with other bots. To use this
            once, start a message with “Use your team to…”.
          </small>
          <label>
            Daily limit for all delegated tasks
            <select
              value={data.delegation_limit ?? ""}
              disabled={busy}
              onChange={(e) =>
                void update({
                  op: "delegationLimit",
                  value: e.target.value ? Number(e.target.value) : null,
                })
              }
            >
              <option value="">Unlimited</option>
              {[...new Set([3, 5, 10, 25, 50, 100, data.delegation_limit])]
                .filter((n): n is number => n != null)
                .sort((a, b) => a - b)
                .map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
            </select>
          </label>
          <small>
            Counts tasks this bot asks others to do, including ones you assign
            by name. Resets at midnight UTC.
          </small>
          <PicksBots
            limit={data.auto_handoff}
            busy={busy}
            save={(value) => void update({ op: "choosing", value })}
          />
        </>
      ) : mode === "Usage" ? (
        <>
          <UsageHistory initialAll={workspaceUsage} key={bot} bot={bot} request={api} />
          <h4>This bot’s spending</h4>
          <div className="usage-card">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const n = new FormData(e.currentTarget).get("threshold");
                void update({ op: "usageAlert", value: n ? Number(n) : null });
              }}
            >
              <label htmlFor="usage-threshold">
                Alert at estimated spend
                <small role="status">
                  {data.usage_alert
                    ? (spent >= Number(data.usage_alert)
                        ? "Estimated spend reached "
                        : "Alert set for ") +
                      money(Number(data.usage_alert)) +
                      ". " +
                      money(spent) +
                      " estimated so far."
                    : "Off. " + money(spent) + " estimated so far."}
                </small>
              </label>
              <span className="usage-money">
                $
                <input
                  id="usage-threshold"
                  type="number"
                  step=".01"
                  min=".01"
                  max="1000000"
                  name="threshold"
                  defaultValue={data.usage_alert ?? ""}
                  placeholder="Off"
                />
              </span>
              <button disabled={busy} aria-label="Save alert">
                Save
              </button>
            </form>
            {keyAuth(data.auth) && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void saveRates(new FormData(e.currentTarget));
                }}
              >
                <span className="usage-label">
                  Price per million tokens
                  <small>In US dollars, from your provider</small>
                </span>
                <span className="usage-money" data-rate>
                  In $
                  <input
                    name="input"
                    type="number"
                    min={0}
                    step="any"
                    aria-label="Input rate"
                    placeholder="Input"
                    defaultValue={data.input_rate ?? ""}
                  />
                </span>
                <span className="usage-money" data-rate>
                  Out $
                  <input
                    name="output"
                    type="number"
                    min={0}
                    step="any"
                    aria-label="Output rate"
                    placeholder="Output"
                    defaultValue={data.output_rate ?? ""}
                  />
                </span>
                <button disabled={busy} aria-label="Save prices">
                  Save
                </button>
              </form>
            )}
            {data.subscription && (
              <button
                className="usage-plan"
                disabled={busy}
                onClick={() =>
                  void update({ op: "manageUsage", provider: "chatgpt" })
                }
              >
                Manage ChatGPT usage in browser
                <ArrowUpRight />
              </button>
            )}
          </div>
          <small>
            Based on retained runs with known rates. This alert does not cap
            spending. Clear the amount to turn it off.
          </small>
          <details className="usage-more">
            <summary>All retained runs of this bot</summary>
            {!data.usage.length && <small>No model runs yet.</small>}
            <ul className="usage-models">
              {data.usage.map((u, i) => (
                <li key={i}>
                  <b>
                    {{
                      claude: "Claude · ",
                      grok: "Grok · ",
                      openrouter: "OpenRouter · ",
                      zen: "OpenCode Zen · ",
                      ollama: "Ollama · ",
                      compatible: "Compatible server · ",
                      gemini: "Google · ",
                      anthropic: "Anthropic · ",
                      chatgpt: "ChatGPT · ",
                      "api-key": "OpenAI · ",
                    }[u.auth] ?? ""}
                    {modelName(u.model)}
                  </b>
                  <span>
                    {Number(u.turns).toLocaleString()} runs ·{" "}
                    {Number(u.measured).toLocaleString()} measured
                  </span>
                  <small>
                    {u.input != null &&
                      Number(u.input).toLocaleString() +
                        " input" +
                        (Number(u.cached) > 0
                          ? " (" +
                            Number(u.cached).toLocaleString() +
                            " cached)"
                          : "") +
                        " · " +
                        Number(u.output).toLocaleString() +
                        " output tokens · "}
                    {u.auth === "none"
                      ? "Local, no inference bill"
                      : u.auth === "chatgpt"
                        ? "Counts toward your ChatGPT plan"
                        : u.auth === "claude"
                          ? "Counts toward your Claude plan"
                          : u.estimate != null
                            ? "Estimated " +
                              money(Number(u.estimate)) +
                              " for " +
                              u.priced +
                              " of " +
                              u.turns +
                              " runs"
                            : "API cost unknown"}
                  </small>
                </li>
              ))}
            </ul>
            <small>
              Estimates use your prices and count cached input at the full input
              price. Clearing a private chat removes its runs. Group runs stay
              until you delete that group.
            </small>
          </details>
        </>
      ) : null}
      {error && <small role="alert">{error}</small>}
    </div>
  );
}
