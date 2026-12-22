import { parsePreset, type extras } from "../controller/preset.ts";
import type { Template } from "./settings.tsx";
import { useEffect, useState } from "react";
// What answers a bot's messages, in the words people chose it by.
const models: Record<string, string> = {
  "qwen-0.5b": "Qwen 2.5 0.5B",
  "qwen-1.5b": "Qwen 2.5 1.5B",
};
export const modelName = (id?: string | null) => (id && models[id]) || id || "";
export function modelOf(bot: {
  auth?: string;
  model?: string;
  remote_model?: string | null;
  auto_model?: boolean;
}) {
  if (bot.auth && bot.auth !== "none")
    return "Cloud · " + (bot.remote_model ?? "");
  return "Local · " + (bot.auto_model ? "Automatic" : modelName(bot.model));
}
export type Inactive = {
  id: string;
  name: string;
  lifecycle: string;
  generation?: number;
  identity_revision?: number;
};
export type Roster = {
  workspace?: string;
  folders?: string[];
  revision?: number;
  featured?: string | null;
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
class CatalogFailure extends Error {}
export async function api(route: string, bot: string, input: object) {
  const r = await fetch("/" + route + "?conversation=" + bot, {
    method: "POST",
    headers: {
      "X-Posse-Protocol": "3",
      authorization: "Bearer " + sessionStorage.workspace,
    },
    body: JSON.stringify(input),
  });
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
          : "The provider denied access to the model list. Check your API key and account permissions.",
      );
    if (catalog === "limited")
      throw new CatalogFailure(
        "The provider is limiting requests. Try again in a few minutes.",
      );
    if (catalog === "empty")
      throw new CatalogFailure(
        "No compatible models were listed. Check your account or enter a model ID manually.",
      );
  }
  if (!r.ok)
    throw Error(
      r.status === 426
        ? "Reopen Posse to update this window."
        : r.status === 428
          ? "Release the shared login in Computer before removing this bot."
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
export function NewBot({
  template,
  portraits,
  created,
}: {
  template?: Template;
  portraits: (
    id: number,
    select: (id: number) => void,
    color: string | null,
    tint: (color: string | null) => void,
  ) => React.ReactNode;
  created: (r: Roster, id: string) => void;
}) {
  const [role_label, role] = useState(template?.role_label ?? ""),
    [color, tint] = useState<string | null>(template?.color ?? null),
    [avatar, look] = useState(template?.avatar ?? 2),
    [instructions, write] = useState(template?.instructions ?? ""),
    [name, type] = useState(template?.name ?? ""),
    [category, group] = useState(template?.category ?? "My bots"),
    [busy, lock] = useState(false),
    [error, fail] = useState("");
  const [bundle, review] = useState<ReturnType<typeof extras>>(),
    [include, allow] = useState(false);
  return (
    <form
      className="work bot-options"
      onSubmit={async (e) => {
        e.preventDefault();
        lock(true);
        try {
          const r = await api("bots", "main", {
            op: "create",
            ...(include ? bundle : {}),
            name,
            category,
            avatar,
            color,
            role_label,
            instructions,
          });
          created(r, r.id);
        } catch (err) {
          fail(String(err));
          lock(false);
        }
      }}
    >
      {portraits(avatar, look, color, tint)}
      <label>
        Name
        <input
          autoFocus
          placeholder="Bot name"
          maxLength={40}
          value={name}
          onChange={(e) => type(e.target.value)}
        />
      </label>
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
      <details className="bot-advanced">
        <summary>More options</summary>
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
                look(t.avatar);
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
      </details>
      {error && <small role="alert">{error}</small>}
      <button
        disabled={busy || !name.trim() || !category.trim()}
        className="white"
      >
        Create bot
      </button>
    </form>
  );
}
type Settings = {
  auto_team: boolean;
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
  stored: boolean;
  geminiStored: boolean;
  geminiUnlocked: boolean;
  anthropicStored: boolean;
  anthropicUnlocked: boolean;
  unlocked: boolean;
  canLogin: boolean;
  subscription: boolean;
  signing: boolean;
  input_rate: string;
  output_rate: string;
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
  bot,
  mode,
  generation,
  close,
}: {
  bot: string;
  mode: string;
  generation?: number;
  close: () => void;
}) {
  const [data, set] = useState<Settings>(),
    [note, setNote] = useState(""),
    [recipients, share] = useState<string[]>([]),
    [memory, edit] = useState(""),
    [error, fail] = useState(""),
    [busy, lock] = useState(false),
    [models, listModels] = useState<string[]>([]),
    [auth, select] = useState("none"),
    [model, type] = useState(""),
    [key, enter] = useState(""),
    [password, pass] = useState(""),
    [inputRate, input] = useState(""),
    [outputRate, output] = useState("");
  const [days, expire] = useState(0);
  const refresh = async (first = false) => {
    const r = await api("preferences", bot, { op: "list" });
    set(r);
    if (first) {
      edit(r.memory);
      select(r.auth);
      type(r.remote_model ?? "");
      input(r.input_rate ?? "");
      output(r.output_rate ?? "");
    }
  };
  useEffect(() => {
    void refresh(true).catch(() => fail("Reconnect and reopen settings."));
  }, [bot]);
  useEffect(() => {
    if (!data?.signing) return;
    const timer = setInterval(
      () => void refresh().catch(() => fail("Reconnect to check sign-in.")),
      2500,
    );
    return () => clearInterval(timer);
  }, [data?.signing, bot]);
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
  async function act(op: string) {
    lock(true);
    fail("");
    try {
      if (op === "discover") {
        listModels([]);
        listModels(
          (await api("preferences", bot, { op, provider: auth })).models,
        );
      } else if (op === "connect")
        await api("connection", bot, {
          connection: auth,
          generation,
          remote: model.trim(),
          inputRate: inputRate ? Number(inputRate) : null,
          outputRate: outputRate ? Number(outputRate) : null,
        });
      else
        await api("preferences", bot, {
          op,
          provider: auth,
          value: op === "memory" ? memory : op === "store" ? key : undefined,
          passphrase: ["unlock", "store"].includes(op) ? password : undefined,
          revision: data?.identity_revision,
        });
      if (["lock", "forget", "signout"].includes(op)) listModels([]);
      enter("");
      pass("");
      if (op === "memory" || op === "connect") close();
      else await refresh();
    } catch (e) {
      fail(
        e instanceof CatalogFailure
          ? e.message
          : op === "discover"
            ? "Couldn’t load models. Check the connection or enter a model ID manually."
            : String(e),
      );
    } finally {
      lock(false);
    }
  }
  const byKey = auth === "gemini" || auth === "api-key" || auth === "anthropic",
    stored =
      auth === "gemini"
        ? data?.geminiStored
        : auth === "anthropic"
          ? data?.anthropicStored
          : data?.stored,
    unlocked =
      auth === "gemini"
        ? data?.geminiUnlocked
        : auth === "anthropic"
          ? data?.anthropicUnlocked
          : data?.unlocked;
  if (!data) return <small>{error || "Loading…"}</small>;
  return (
    <div className="work bot-options">
      {mode === "Memory" ? (
        <>
          <small>
            This bot uses these notes in regular chats, including approved cloud
            sends. Leave blank to erase. Previous replies stay in chat history.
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
            onClick={() => void act("memory")}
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
            Share parts of multi-step requests with other local bots. To use
            this once, start a message with “Use your team to…”.
          </small>
        </>
      ) : mode === "Usage" ? (
        <>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const n = new FormData(e.currentTarget).get("threshold");
              void update({ op: "usageAlert", value: n ? Number(n) : null });
            }}
          >
            <label>
              Alert at estimated spend (USD)
              <input
                type="number"
                step=".01"
                min=".01"
                max="1000000"
                name="threshold"
                defaultValue={data.usage_alert ?? ""}
                placeholder="Off"
              />
            </label>
            <button disabled={busy}>Save alert</button>
            <small>
              Based on retained runs with known rates. This alert does not cap
              spending. Clear the amount to turn it off.
            </small>
            {data.usage_alert && (
              <small role="status">
                {data.usage.reduce(
                  (sum, r) => sum + Number(r.estimate ?? 0),
                  0,
                ) >= Number(data.usage_alert)
                  ? "Estimated spend reached"
                  : "Alert set for"}{" "}
                ${data.usage_alert}
              </small>
            )}
          </form>
          {!data.usage.length && <p>No model runs yet.</p>}
          {data.usage.map((u, i) => (
            <article key={i}>
              <b>
                {u.auth === "gemini"
                  ? "Google · "
                  : u.auth === "anthropic"
                    ? "Anthropic · "
                    : u.auth === "api-key"
                      ? "OpenAI · "
                      : ""}
                {modelName(u.model)}
              </b>
              <p>
                {u.turns} runs · {u.measured} measured
              </p>
              {u.input != null && (
                <p>
                  {Number(u.input).toLocaleString()} input ·{" "}
                  {Number(u.output).toLocaleString()} output tokens
                </p>
              )}
              {Number(u.cached) > 0 && (
                <small>{u.cached} cached input tokens</small>
              )}
              <small>
                {u.auth === "none"
                  ? "Local · No inference bill"
                  : u.auth === "chatgpt"
                    ? "ChatGPT · Subscription cost unknown"
                    : u.estimate != null
                      ? "Estimated $" +
                        Number(u.estimate).toFixed(6) +
                        " for " +
                        u.priced +
                        " runs"
                      : "API cost unknown"}
              </small>
            </article>
          ))}
          <small>
            Based on retained runs. Estimates use your rates, with cached input
            counted at the full input rate. Clearing a private chat removes its
            counts. Group usage remains until you delete that group.
          </small>
        </>
      ) : (
        <>
          <label>
            Connection
            <select
              value={auth}
              disabled={busy}
              onChange={(e) => {
                select(e.target.value);
                type("");
                enter("");
                pass("");
                input("");
                output("");
                fail("");
                listModels([]);
              }}
            >
              <option value="none">Local · No account</option>
              <option value="api-key">OpenAI API key</option>
              <option value="gemini">Google Gemini API key</option>
              <option value="anthropic">Anthropic API key</option>
              {(data.canLogin || data.subscription) && (
                <option value="chatgpt">ChatGPT subscription</option>
              )}
            </select>
          </label>
          <small aria-live="polite">
            {auth === "none"
              ? data.auth === "none"
                ? "You’re using a local model. Close this window to keep chatting."
                : "Choose Apply connection to return to the local model."
              : (byKey ? unlocked : data.subscription)
                ? model.trim()
                  ? "Review the model and apply when you’re ready."
                  : "Find available models or enter the model ID from your account."
                : byKey
                  ? stored
                    ? "Unlock the saved key for this bot."
                    : "Enter your provider key and choose a passphrase to protect it."
                  : "Sign in to your account to continue."}
          </small>
          {byKey && (
            <>
              {stored ? (
                <div>
                  <small>
                    {unlocked
                      ? "Key unlocked for this session"
                      : "Encrypted key locked"}
                  </small>
                  {unlocked && (
                    <button disabled={busy} onClick={() => void act("lock")}>
                      Lock
                    </button>
                  )}
                  <button disabled={busy} onClick={() => void act("forget")}>
                    Forget key
                  </button>
                </div>
              ) : (
                <input
                  type="password"
                  autoComplete="off"
                  placeholder={
                    auth === "gemini"
                      ? "Google Gemini API key"
                      : auth === "anthropic"
                        ? "Anthropic API key"
                        : "OpenAI API key"
                  }
                  value={key}
                  onChange={(e) => enter(e.target.value)}
                />
              )}
              {!unlocked && (
                <>
                  <input
                    type="password"
                    autoComplete="new-password"
                    placeholder="Vault passphrase · 12+ characters"
                    value={password}
                    onChange={(e) => pass(e.target.value)}
                  />
                  <small>
                    Encrypted on this controller. Unlock again after restarting.
                    The passphrase cannot be recovered.
                  </small>
                  <button
                    disabled={busy || password.length < 12 || (!key && !stored)}
                    onClick={() => void act(stored ? "unlock" : "store")}
                  >
                    {stored ? "Unlock" : "Save encrypted key"}
                  </button>
                </>
              )}
              <details>
                <summary>Optional pricing · USD per million tokens</summary>
                <input
                  type="number"
                  min={0}
                  step="any"
                  placeholder="Input rate"
                  value={inputRate}
                  onChange={(e) => input(e.target.value)}
                />
                <input
                  type="number"
                  min={0}
                  step="any"
                  placeholder="Output rate"
                  value={outputRate}
                  onChange={(e) => output(e.target.value)}
                />
              </details>
            </>
          )}
          {auth === "chatgpt" && (
            <>
              <small>
                {data.subscription
                  ? "Signed in with ChatGPT"
                  : data.signing
                    ? "Finish sign-in in your browser. This updates automatically."
                    : "Use a separate ChatGPT sign-in for this bot. Requires macOS Keychain."}
              </small>
              <div>
                {data.subscription ? (
                  <button disabled={busy} onClick={() => void act("signout")}>
                    Sign out
                  </button>
                ) : (
                  <button
                    disabled={!data.canLogin || busy || data.signing}
                    onClick={() => void act("signin")}
                  >
                    Sign in with ChatGPT
                  </button>
                )}
                <button
                  onClick={() =>
                    void refresh().catch(() => fail("Couldn’t check sign-in."))
                  }
                >
                  Check sign-in
                </button>
              </div>
            </>
          )}
          {((byKey && unlocked) ||
            (auth === "chatgpt" && data.subscription)) && (
            <>
              <button disabled={busy} onClick={() => void act("discover")}>
                {busy ? "Please wait…" : "Find models"}
              </button>
              {models.length > 0 && (
                <>
                  <select
                    aria-label="Available models"
                    value={models.includes(model) ? model : ""}
                    onChange={(e) => type(e.target.value)}
                  >
                    <option value="">Choose a model</option>
                    {models.map((m) => (
                      <option key={m}>{m}</option>
                    ))}
                  </select>
                  <small>
                    Provider listings may include models that don’t support
                    chat.
                  </small>
                </>
              )}
            </>
          )}
          {auth !== "none" && (
            <>
              <input
                aria-label="Remote model ID"
                placeholder="Model ID available on your account"
                value={model}
                onChange={(e) => type(e.target.value)}
              />
              <small>
                Each remote send requires approval. Automatic runs and paired
                sends wait or are refused. API use may incur charges.
              </small>
            </>
          )}
          <small>
            Applying starts a fresh session and disables integration and file
            grants. Switching to local keeps saved credentials until you forget
            them or sign out.
          </small>
          <button
            className="white"
            disabled={
              busy ||
              (auth !== "none" && !model.trim()) ||
              (byKey && !unlocked) ||
              (auth === "chatgpt" && !data.subscription) ||
              (auth === "none" && data.auth === "none")
            }
            onClick={() => void act("connect")}
          >
            Apply connection
          </button>
        </>
      )}
      {error && <small role="alert">{error}</small>}
    </div>
  );
}
