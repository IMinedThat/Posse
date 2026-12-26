import { useEffect, useRef, useState, type ReactNode } from "react";
import { AudioLines, Laptop, Terminal, Network, Server } from "lucide-react";
import { hasMark, Mark } from "./brand-marks.tsx";
import {
  googleKey,
  fitsKey,
  loopback,
  keyProviders,
  type KeyProvider,
} from "../controller/providers.ts";
import { api, CatalogFailure } from "./bots.tsx";
import { repeat } from "./repeat.ts";
import { type Sources, sources, speech } from "./speech.ts";
import { visit } from "./visit.ts";

// Sign-ins and keys belong to the person, not to one bot, so they live in one
// place and every bot can use them.
export type Plan = "chatgpt" | "claude";
export type Keyed = KeyProvider;
export type Accounts = {
  canLogin: boolean;
  // This computer keeps keys by itself, without a passphrase.
  remembers: boolean;
  subscription: boolean;
  codex: boolean;
  signing: boolean;
  chatgptNote: string;
  claude: boolean;
  claudeFound?: boolean;
  claudePlan?: string;
  claudeInstalled: boolean;
  claudeSigning: boolean;
  claudeFailed: boolean;
  keys: Record<Keyed, { own: boolean; stored: boolean; unlocked: boolean }>;
};
const marked = (of: string) => () => <Mark of={of} />;
export const brands = {
  grok: { name: "Grok API", company: "xAI", icon: marked("grok") },
  openrouter: {
    name: "OpenRouter",
    company: "OpenRouter",
    icon: () => <Network />,
  },
  zen: { name: "OpenCode Zen", company: "OpenCode", icon: () => <Terminal /> },
  ollama: { name: "Ollama", company: "Ollama", icon: () => <Laptop /> },
  compatible: {
    name: "OpenAI compatible",
    company: "Local server",
    icon: () => <Server />,
  },
  none: { name: "Local AI", company: "", icon: () => <Laptop /> },
  chatgpt: { name: "ChatGPT", company: "OpenAI", icon: marked("openai") },
  claude: { name: "Claude", company: "Anthropic", icon: marked("claude") },
  "api-key": { name: "OpenAI API", company: "OpenAI", icon: marked("openai") },
  anthropic: {
    name: "Anthropic API",
    company: "Anthropic",
    icon: marked("anthropic"),
  },
  gemini: {
    name: "Google Gemini API",
    company: "Google",
    icon: marked("gemini"),
  },
};
export type Brand = keyof typeof brands;
export const keyed: Record<
  Keyed,
  { url: string; where: string; looks: (key: string) => boolean; hint: string }
> = {
  grok: {
    url: "https://console.x.ai",
    where: "xAI’s website",
    looks: (k) => fitsKey("grok", k),
    hint: "xAI keys start with “xai-”.",
  },
  openrouter: {
    url: "https://openrouter.ai/keys",
    where: "OpenRouter",
    looks: (k) => fitsKey("openrouter", k),
    hint: "OpenRouter keys start with “sk-or-v1-”.",
  },
  zen: {
    url: "https://opencode.ai/zen",
    where: "OpenCode Zen",
    looks: (k) => fitsKey("zen", k),
    hint: "Use the API key from Zen.",
  },
  "api-key": {
    url: "https://platform.openai.com/api-keys",
    where: "OpenAI’s website",
    looks: (k) => fitsKey("api-key", k),
    hint: "OpenAI keys start with “sk-”.",
  },
  anthropic: {
    url: "https://platform.claude.com/settings/keys",
    where: "Anthropic’s website",
    looks: (k) => fitsKey("anthropic", k),
    hint: "Anthropic keys start with “sk-ant-”.",
  },
  gemini: {
    url: "https://aistudio.google.com/apikey",
    where: "Google AI Studio",
    looks: googleKey,
    hint: "Google keys start with “AIza” or “AQ.”.",
  },
};
export const voiceKeys: Record<string, { url: string; where: string }> = {
  elevenlabs: {
    url: "https://elevenlabs.io/app/developers/api-keys",
    where: "ElevenLabs’ website",
  },
  google: {
    url: "https://aistudio.google.com/apikey",
    where: "Google AI Studio",
  },
  cartesia: { url: "https://play.cartesia.ai/keys", where: "Cartesia’s site" },
  deepgram: { url: "https://console.deepgram.com", where: "Deepgram’s site" },
  grok: { url: "https://console.x.ai", where: "xAI’s website" },
};
export const connected = (state: Accounts | undefined, brand: Brand) =>
  brand === "none" ||
  loopback(brand) ||
  (!!state &&
    (brand === "chatgpt"
      ? state.subscription
      : brand === "claude"
        ? state.claude
        : !!state.keys[brand]?.unlocked));

// Someone can close the page they started a sign-in from while they finish it in
// the browser. Bots only take over the plan once Posse is asked about it, so
// this goes on asking until that is over.
let following: (() => void) | undefined;
function follow(bot: string) {
  following?.();
  // A plan can need a moment before it lists its models.
  let left = 5;
  const latest = Date.now() + 16 * 60_000;
  const stop = repeat(async () => {
    const now: Accounts | undefined = await api("preferences", bot, {
      op: "accounts",
    }).catch(() => undefined);
    if (now && !now.signing && !now.claudeSigning) left--;
    if (left <= 0 || Date.now() > latest) stop();
  }, 3000);
  following = stop;
}

// `eager` keeps looking, for something that changes outside this window.
export function useAccounts(bot: string, eager = false, enabled = true) {
  const [state, set] = useState<Accounts>(),
    [busy, lock] = useState(false),
    // The last question went unanswered.
    [lost, lose] = useState(false),
    [problem, fail] = useState<{ brand: Brand; text: string }>();
  const asked = useRef(0),
    signing = useRef(false);
  const refresh = async () => {
    const turn = ++asked.current;
    try {
      const next: Accounts = await api("preferences", bot, { op: "accounts" });
      if (turn !== asked.current) return;
      signing.current = next.signing || next.claudeSigning;
      set(next);
      lose(false);
      fail((old) => (old?.brand === "none" ? undefined : old));
    } catch (e) {
      if (turn === asked.current) lose(true);
      throw e;
    }
  };
  useEffect(() => {
    if (!enabled) return;
    following?.();
    void refresh().catch(() =>
      fail({
        brand: "none",
        text: "Couldn’t check your accounts. Trying again…",
      }),
    );
    // Something may have been installed or signed in to elsewhere.
    const back = () => void refresh().catch(() => {});
    window.addEventListener("focus", back);
    return () => {
      asked.current++;
      window.removeEventListener("focus", back);
      if (signing.current) follow(bot);
    };
  }, [bot, enabled]);
  // A sign-in finishes in the browser, so look until it does.
  const looking =
    enabled && (eager || lost || !!(state?.signing || state?.claudeSigning));
  useEffect(() => {
    if (looking) return repeat(() => refresh().catch(() => {}), 2000);
  }, [looking, bot]);
  async function act(brand: Brand, op: string, more: object = {}) {
    lock(true);
    fail(undefined);
    try {
      await api("preferences", bot, { op, provider: brand, ...more });
      if (op === "signin") signing.current = true;
      await refresh();
      return true;
    } catch (e) {
      fail({
        brand,
        text:
          e instanceof TypeError
            ? "Posse didn’t answer. Try again in a moment."
            : op === "signin"
              ? "The sign-in page didn’t open. Try again."
              : (e as Error).message,
      });
      void refresh().catch(() => {});
      return false;
    } finally {
      lock(false);
    }
  }
  // A key is tried out before it is called connected.
  async function connect(brand: Keyed, key: string, passphrase?: string) {
    lock(true);
    fail(undefined);
    try {
      const { stored, own } = state!.keys[brand];
      await api("preferences", bot, {
        op: stored ? "unlock" : "store",
        provider: brand,
        everyone: !own,
        value: stored ? undefined : key,
        passphrase,
      });
      try {
        if (!stored)
          await api("preferences", bot, { op: "discover", provider: brand });
      } catch (e) {
        if (e instanceof CatalogFailure && e.reason === "access") {
          await api("preferences", bot, {
            op: "forget",
            provider: brand,
            everyone: true,
          });
          throw Error("That key wasn’t accepted. Check it and try again.");
        }
      }
      await refresh();
      return true;
    } catch (e) {
      void refresh().catch(() => {});
      fail({ brand, text: (e as Error).message });
      return false;
    } finally {
      lock(false);
    }
  }
  return { state, busy, lost, problem, act, connect, refresh };
}
type Hook = ReturnType<typeof useAccounts>;

export function KeyForm({
  name,
  url,
  where,
  looks = (k) => /^[\w.-]{16,512}$/.test(k),
  hint = "",
  saved,
  passphrase,
  busy,
  problem,
  submit,
}: {
  name: string;
  url: string;
  where: string;
  looks?: (key: string) => boolean;
  hint?: string;
  // The key is there and only needs its passphrase.
  saved?: boolean;
  passphrase?: boolean;
  busy: boolean;
  problem?: string;
  submit: (key: string, passphrase?: string) => Promise<unknown>;
}) {
  const [key, enter] = useState(""),
    [secret, protect] = useState("");
  const typed = key.trim();
  const odd = !saved && typed.length > 12 && !looks(typed);
  return (
    <form
      className="key-form"
      onSubmit={async (e) => {
        e.preventDefault();
        await submit(typed, passphrase ? secret : undefined);
        enter("");
        protect("");
      }}
    >
      {!saved && (
        <>
          <p>
            <b>1</b>
            <span>Get a key from {where}.</span>
            <button type="button" onClick={() => void visit(url)}>
              Open website
            </button>
          </p>
          <p>
            <b>2</b>
            <span>Paste it here.</span>
          </p>
          <input
            type="password"
            autoComplete="off"
            aria-label={name + " API key"}
            placeholder={name + " API key"}
            value={key}
            onChange={(e) => enter(e.target.value)}
          />
        </>
      )}
      {passphrase && (
        <input
          type="password"
          autoComplete="new-password"
          aria-label="Passphrase"
          placeholder="Passphrase, 12 or more characters"
          value={secret}
          onChange={(e) => protect(e.target.value)}
        />
      )}
      {(problem || (odd && hint)) && (
        <small role="alert">{problem || hint}</small>
      )}
      <button
        className="white"
        disabled={
          busy ||
          (!saved && !looks(typed)) ||
          (passphrase && secret.length < 12)
        }
      >
        {busy ? "Checking…" : saved ? "Unlock" : "Connect " + name}
      </button>
      <small>
        {passphrase
          ? saved
            ? "The passphrase you chose when you saved this key."
            : "Your key is encrypted with this passphrase. You’ll need it after each restart."
          : "Your Mac keeps the key in its keychain. It works for all your bots."}
      </small>
    </form>
  );
}

function Row({
  icon,
  name,
  status,
  on,
  children,
  actions,
}: {
  icon: ReactNode;
  name: string;
  status: ReactNode;
  on?: boolean;
  actions?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="account" role="group" aria-label={name}>
      <span className="account-icon">{icon}</span>
      <div>
        <b>
          {name}
          {on && <i>Connected</i>}
        </b>
        <small>{status}</small>
      </div>
      {actions && <div className="account-actions">{actions}</div>}
      {children}
    </div>
  );
}
export function PlanAccount({ brand, hook }: { brand: Plan; hook: Hook }) {
  const { state, busy, problem, act } = hook;
  const [switching, confirmSwitch] = useState(false);
  const { name, icon: Icon } = brands[brand];
  if (!state) return null;
  const error = problem?.brand === brand ? problem.text : "";
  const signin = (more = {}) => void act(brand, "signin", more);
  const plan = state.claudePlan ? state.claudePlan + " plan" : "Claude plan";
  const off = !state.canLogin || busy;
  const chat = brand === "chatgpt";
  const switchPlan = switching ? (
    <div className="settings-switch-plan">
      <small role="status">
        {chat
          ? "This disconnects ChatGPT before opening OpenAI’s sign-in page. If you cancel there, you’ll need to reconnect."
          : "This also changes the account in Claude Code on this Mac."}{" "}
        All bots using {name} will use the new plan. Chats and memory stay in
        this workspace and may be sent with future requests.
      </small>
      <button
        disabled={off}
        onClick={async () => {
          confirmSwitch(false);
          if (chat && !(await act(brand, "signout"))) return;
          signin(chat ? {} : { another: true });
        }}
      >
        {chat ? "Disconnect and sign in" : "Continue to Claude"}
      </button>
      <button disabled={busy} onClick={() => confirmSwitch(false)}>
        Cancel
      </button>
    </div>
  ) : (
    <button disabled={off} onClick={() => confirmSwitch(true)}>
      Switch account
    </button>
  );
  if (brand === "chatgpt")
    return (
      <Row
        icon={<Icon />}
        name={name}
        on={state.subscription}
        status={
          state.signing
            ? "Finish on OpenAI’s page in your browser. This updates by itself."
            : state.codex
              ? "Signed in through Codex. Continue with ChatGPT to connect your plan directly."
              : state.subscription
                ? "Uses your plan, for all your bots. No extra cost."
                : state.canLogin
                  ? "Use the ChatGPT plan you already have. You sign in on OpenAI’s page."
                  : "Sign in from Posse on your Mac."
        }
        actions={
          <>
            {(!state.subscription || state.codex) && (
              <button
                className={state.subscription ? undefined : "white"}
                disabled={off}
                onClick={() => signin()}
              >
                {state.signing
                  ? "Open the page again"
                  : "Continue with ChatGPT"}
              </button>
            )}
            {state.signing && (
              <button
                disabled={busy}
                onClick={() => void act(brand, "cancelSignin")}
              >
                Cancel
              </button>
            )}
            {state.subscription &&
              !state.signing &&
              state.canLogin &&
              switchPlan}
            {state.subscription && (
              <>
                <button
                  disabled={busy}
                  onClick={() => void act(brand, "manageUsage")}
                >
                  Manage usage
                </button>
                <button
                  disabled={busy}
                  onClick={() => void act(brand, "signout")}
                >
                  Disconnect
                </button>
              </>
            )}
          </>
        }
      >
        {(error || state.chatgptNote) && (
          <small role="alert">{error || state.chatgptNote}</small>
        )}
      </Row>
    );
  return (
    <Row
      icon={<Icon />}
      name={name}
      on={state.claude}
      status={
        state.claudeSigning
          ? "Finish on Anthropic’s page in your browser. This updates by itself."
          : state.claude
            ? `Uses your ${plan} through Claude Code, for all your bots. No extra cost.`
            : state.claudeFound
              ? `Claude Code on this Mac is already signed in, on a ${plan}. Should your bots use it?`
              : state.claudeFailed
                ? "That sign-in didn’t finish. Try again."
                : state.claudeInstalled
                  ? "Use the Claude plan you already have. You sign in on Anthropic’s page."
                  : "Use the Claude plan you already have. It needs Claude Code on this Mac first."
      }
      actions={
        <>
          {state.claude ? (
            <button disabled={busy} onClick={() => void act(brand, "signout")}>
              Disconnect
            </button>
          ) : !state.claudeInstalled ? (
            <button
              className="white"
              onClick={() => void visit("https://claude.com/code")}
            >
              Get Claude Code
            </button>
          ) : state.claudeFound ? (
            <button className="white" disabled={off} onClick={() => signin()}>
              Use this account
            </button>
          ) : (
            <button
              className="white"
              disabled={off || state.claudeSigning}
              onClick={() => signin()}
            >
              Sign in with Claude
            </button>
          )}
          {state.claudeSigning && (
            <button
              disabled={busy}
              onClick={() => void act(brand, "cancelSignin")}
            >
              Cancel
            </button>
          )}
          {state.claudeFound &&
            !state.claudeSigning &&
            (state.claude ? (
              switchPlan
            ) : (
              <button
                disabled={off}
                title="Claude Code on this Mac switches to that account too"
                onClick={() => signin({ another: true })}
              >
                Use another account
              </button>
            ))}
        </>
      }
    >
      {error && <small role="alert">{error}</small>}
    </Row>
  );
}
export function KeyAccount({
  brand,
  hook,
  start = false,
}: {
  brand: Keyed;
  hook: Hook;
  start?: boolean;
}) {
  const [open, expand] = useState(start);
  const { state, busy, problem, act, connect } = hook;
  if (!state?.keys[brand]) return null;
  const { name, icon: Icon } = brands[brand],
    { stored, unlocked, own } = state.keys[brand],
    locked = stored && !unlocked;
  const error = problem?.brand === brand ? problem.text : "";
  return (
    <Row
      icon={<Icon />}
      name={name}
      on={unlocked}
      status={
        locked
          ? state.remembers
            ? "Unlock this key one last time. After that, your Mac remembers it."
            : "Locked since the last restart."
          : unlocked
            ? own
              ? "This key was saved for one bot only."
              : "Key saved, for all your bots."
            : "Billed for each message, separate from any plan."
      }
      actions={
        <>
          {!unlocked && (
            <button aria-expanded={open} onClick={() => expand(!open)}>
              {locked ? "Unlock" : "Add key"}
            </button>
          )}
          {stored && (
            <button
              disabled={busy}
              onClick={() => void act(brand, "forget", { everyone: !own })}
            >
              Remove key
            </button>
          )}
        </>
      }
    >
      {open && !unlocked ? (
        <KeyForm
          {...keyed[brand]}
          name={name.replace(/ API$/, "")}
          saved={locked}
          passphrase={locked || !state.remembers}
          busy={busy}
          problem={error}
          submit={(key, secret) => connect(brand, key, secret)}
        />
      ) : (
        error && <small role="alert">{error}</small>
      )}
    </Row>
  );
}

const reasons: Record<string, string> = {
  access: "That key wasn’t accepted. Check it and try again.",
  limited: "You’ve reached this service’s limit. Try again later.",
};
export const voiceProblem = (e: unknown, fallback: string) =>
  reasons[(e as Error).message] ?? fallback;
export function VoiceKeyForm({
  source,
  name,
  done,
}: {
  source: string;
  name: string;
  done: () => void;
}) {
  const [busy, lock] = useState(false),
    [problem, fail] = useState("");
  return (
    <KeyForm
      {...voiceKeys[source]}
      name={name}
      busy={busy}
      problem={problem}
      submit={async (key) => {
        lock(true);
        fail("");
        try {
          await speech({ op: "connect", source, key });
          done();
        } catch (e) {
          fail(
            voiceProblem(
              e,
              "Couldn’t connect. Check the key and your internet, then try again.",
            ),
          );
        } finally {
          lock(false);
        }
      }}
    />
  );
}
export const voiceMark = (id: string) => {
  const of = id === "google" ? "gemini" : id;
  return hasMark(of) ? <Mark of={of} /> : undefined;
};
function VoiceAccounts() {
  const [found, set] = useState<Sources>(),
    [open, expand] = useState(""),
    [problem, fail] = useState("");
  const refresh = () => void sources(true).then(set);
  useEffect(refresh, []);
  return (
    <>
      {found?.services.map((s) => (
        <Row
          key={s.id}
          icon={voiceMark(s.id) ?? <AudioLines />}
          name={s.name}
          on={s.connected}
          status={
            s.connected
              ? "Pick one of its voices on a bot’s Voice page."
              : "Reads replies aloud on calls. They may charge you."
          }
          actions={
            s.connected ? (
              <button
                onClick={() =>
                  void speech({ op: "disconnect", source: s.id }).then(
                    () => {
                      fail((old) => (old === s.id ? "" : old));
                      refresh();
                    },
                    () => fail(s.id),
                  )
                }
              >
                Remove key
              </button>
            ) : (
              <button
                aria-expanded={open === s.id}
                onClick={() => expand(open === s.id ? "" : s.id)}
              >
                Add key
              </button>
            )
          }
        >
          {open === s.id && !s.connected && (
            <VoiceKeyForm
              source={s.id}
              name={s.name}
              done={() => {
                expand("");
                refresh();
              }}
            />
          )}
          {problem === s.id && (
            <small role="alert">Couldn’t remove the key. Try again.</small>
          )}
        </Row>
      ))}
    </>
  );
}
export function AccountsPage({ bot }: { bot: string }) {
  const hook = useAccounts(bot);
  return (
    <div className="accounts">
      <small>
        These connections serve all bots in this workspace. Switching a plan
        keeps the same chats and memory.
      </small>
      {hook.problem?.brand === "none" && (
        <small role="alert">{hook.problem.text}</small>
      )}
      <h4>Plans you already pay for</h4>
      {!hook.state && <small>Checking…</small>}
      <PlanAccount brand="chatgpt" hook={hook} />
      <PlanAccount brand="claude" hook={hook} />
      <h4>Voices</h4>
      <VoiceAccounts />
      <h4>API keys for models</h4>
      {keyProviders.map((brand) => (
        <KeyAccount key={brand} brand={brand} hook={hook} />
      ))}
      <small>
        For Ollama or a compatible local server, choose its tab in the model
        menu. No key is sent.
      </small>
    </div>
  );
}
