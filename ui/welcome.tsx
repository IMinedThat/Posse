import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { brands, useAccounts, type Plan } from "./accounts.tsx";
import { api, CatalogFailure } from "./bots.tsx";
import { visit } from "./visit.ts";
import {
  firstRequest,
  keepProgress,
  progress,
  stepOf,
  type Progress,
} from "./welcome-steps.ts";
import { Cloud, Laptop, Server } from "lucide-react";
import { RemoteSetup } from "./remote-setup.tsx";
import { ProviderSetup } from "./welcome-provider.tsx";
import {
  keyAuth,
  keyProviders,
  type Provider,
} from "../controller/providers.ts";
import "./welcome.css";

const network = (changed: () => void) => {
  window.addEventListener("online", changed);
  window.addEventListener("offline", changed);
  return () => {
    window.removeEventListener("online", changed);
    window.removeEventListener("offline", changed);
  };
};
const company: Record<Plan, string> = {
  chatgpt: "OpenAI",
  claude: "Anthropic",
};

// From a new Posse to a chat that is ready for its first message. One page
// with one thing to do at a time. It also comes back for anyone whose bots have
// nothing to answer with.
export function Setup({
  workspace,
  bot,
  name,
  answers,
  online,
  ready: available,
  first,
  face,
  rename,
  finish,
  later,
  generation,
  hostChoice,
  local,
}: {
  workspace: string;
  bot: string;
  name: string;
  // What the bot answers with, once there is something.
  answers: { auth?: string; model?: string };
  online: boolean;
  ready: boolean;
  // Nobody has used this bot, so it is introduced before the chat opens.
  first: boolean;
  face: (busy: boolean) => ReactNode;
  // Says what is wrong with the name, or nothing.
  rename: (name: string) => Promise<string | undefined>;
  finish: (request?: string) => Promise<void>;
  later: () => void;
  generation?: number;
  hostChoice: boolean;
  local: boolean;
}) {
  const id = useId();
  const [kept, change] = useState<Progress>(() => progress(workspace));
  const keep = (next: Partial<Progress>) =>
    change((old) => ({ ...old, ...next }));
  useEffect(() => keepProgress(workspace, kept), [workspace, kept]);
  const [skip, avoid] = useState<Plan>();
  // Losing the connection for a moment changes nothing about the bot.
  const known = useRef({ ready: false, first });
  if (online) known.current = { ready: available, first };
  const { ready } = known.current;
  const [eager, look] = useState(false);
  const [selectedPlan, selectPlan] = useState<Plan>();
  const provider = selectedPlan ?? kept.provider;
  function select(next?: Provider | Plan) {
    if (next === "chatgpt" || next === "claude") selectPlan(next);
    else {
      selectPlan(undefined);
      keep({ provider: next });
    }
  }
  const [changing, switching] = useState(false);
  const [showHost, setHost] = useState(
    () =>
      hostChoice &&
      !kept.host &&
      !kept.pick &&
      !kept.waiting &&
      !kept.chosen &&
      kept.name === undefined &&
      kept.request === undefined,
  );
  const [remote, setRemote] = useState(
    () => hostChoice && kept.host === "remote",
  );
  const hook = useAccounts(bot, eager, !showHost && !remote);
  const { state, busy, lost, problem, act, refresh } = hook;
  const current =
    ready && ((!!answers.auth && answers.auth !== "none") || kept.chosen);
  const route = stepOf({
    state,
    ready: !!current && !changing,
    pick: kept.pick,
    skip,
  });

  // Installed models stop automatic plan adoption. Pick a model explicitly
  // when switching away from one, or changing the first bot's answer.
  const manual = ready && route.step === "starting" && route.brand;
  const active =
    provider && (!keyAuth(provider) || state?.keys[provider])
      ? provider
      : manual || undefined;
  const step = remote
    ? "remote"
    : showHost
      ? "host"
      : !state
        ? "opening"
        : active
          ? "provider"
          : route.step;
  const brand = route.brand;
  function host() {
    select(undefined);
    setRemote(false);
    setHost(true);
    keep({
      host: undefined,
      pick: undefined,
      waiting: undefined,
      chosen: undefined,
    });
  }
  function changeAI() {
    switching(true);
    avoid(
      answers.auth === "chatgpt" || answers.auth === "claude"
        ? answers.auth
        : undefined,
    );
  }
  function back() {
    select(undefined);
    if (brand) avoid(brand);
    keep({ pick: undefined, waiting: undefined });
  }
  async function useModel(
    connection: Provider | Plan | "none",
    model?: string,
  ) {
    if (connection !== (answers.auth ?? "none") || model)
      await api("connection", bot, { connection, remote: model, generation });
    keep({ chosen: true, waiting: undefined, pick: undefined });
    select(undefined);
    switching(false);
  }
  const [stalled, stall] = useState<{ text: string; access?: boolean }>();
  const [saving, save] = useState(false),
    [refused, refuse] = useState("");
  const connected = useSyncExternalStore(network, () => navigator.onLine);

  // Installing Claude Code and loading the models both happen elsewhere.
  const missing = step === "claude" && !state?.claudeInstalled;
  useEffect(() => look(step === "starting" || missing), [step, missing]);
  useEffect(() => {
    if (step === "starting" || step === "meet")
      change((old) =>
        old.waiting || old.pick
          ? { ...old, waiting: undefined, pick: undefined }
          : old,
      );
  }, [step]);
  // Someone who already uses this bot only wanted the connection.
  const over = step === "meet" && !known.current.first;
  useEffect(() => {
    if (over)
      void finish()
        .then(() => keepProgress(workspace))
        .catch(() => {});
  }, [over]);

  // A plan that is connected but lists no models needs a reason.
  async function ask() {
    if (!brand) return;
    try {
      await api("preferences", bot, { op: "discover", provider: brand });
      return undefined;
    } catch (e) {
      return e instanceof CatalogFailure
        ? { text: e.message, access: e.reason === "access" }
        : {
            text: `Posse can’t reach ${brands[brand].name} right now. Check your internet. It keeps trying.`,
          };
    }
  }
  useEffect(() => {
    stall(undefined);
    if (step !== "starting") return;
    let gone = false,
      timer: ReturnType<typeof setTimeout>;
    const again = async () => {
      const found = await ask();
      if (gone) return;
      stall(found);
      timer = setTimeout(again, 8000);
    };
    timer = setTimeout(again, 4000);
    return () => {
      gone = true;
      clearTimeout(timer);
    };
  }, [step, brand]);

  // The rest of the window waits behind this page.
  const page = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const rest = [...page.current!.parentElement!.children].filter(
      (el): el is HTMLElement =>
        el instanceof HTMLElement && el !== page.current,
    );
    const before = rest.map((el) => el.inert);
    for (const el of rest) el.inert = true;
    return () => rest.forEach((el, i) => (el.inert = before[i]));
  }, []);
  // Return goes on. Where there is nothing to press, the words are read out.
  const typing = useRef(false);
  const place = step + (active || "") + (missing ? "-missing" : "") + !!stalled;
  useLayoutEffect(() => {
    const next =
      page.current!.querySelector<HTMLElement>("[data-next]:enabled") ??
      page.current!.querySelector<HTMLElement>("h1");
    // The ring around it is for people who use the keys.
    next?.focus({
      preventScroll: true,
      ...{ focusVisible: typing.current },
    });
    page.current!.scrollTop = 0;
  }, [place]);

  async function signin(plan: Plan, more: object = {}) {
    keep({ waiting: plan });
    if (await act(plan, "signin", more)) avoid(undefined);
    else keep({ waiting: undefined });
  }
  async function start() {
    if (saving) return;
    save(true);
    refuse("");
    try {
      const wanted = (kept.name ?? name).trim();
      const wrong = wanted && wanted !== name && (await rename(wanted));
      if (wrong) return refuse(wrong);
      await finish((kept.request ?? firstRequest).trim());
      keepProgress(workspace);
    } catch {
      refuse("Posse didn’t answer. Nothing is lost, so try again in a moment.");
    } finally {
      save(false);
    }
  }

  const unfinished =
    (kept.waiting || (step === "claude" && state?.claudeFailed)) &&
    !busy &&
    (step === "choose" || (step === "claude" && !state?.claudeFound))
      ? `The ${brands[kept.waiting ?? "claude"].name} sign-in didn’t finish. Nothing changed, so you can try again.`
      : "";
  const note =
    (lost && "Posse isn’t answering. Trying again…") ||
    (!connected &&
      (step === "choose" || step === "claude" || step === "waiting") &&
      "You’re offline. Online services need an internet connection.") ||
    (step === "starting" && stalled?.text) ||
    (step === "choose" && state?.chatgptNote) ||
    (["choose", "claude", "waiting"].includes(step) &&
      problem?.brand === (brand ?? "chatgpt") &&
      problem.text) ||
    unfinished ||
    refused;
  const off = busy || lost;
  const plan = state?.claudePlan ? `a ${state.claudePlan} plan` : "a plan";

  const quit = (
    <button type="button" className="quiet" onClick={later}>
      Set up later
    </button>
  );
  const other = (
    <button
      type="button"
      className="quiet"
      onClick={() => {
        keep({ pick: undefined, waiting: undefined });
        avoid(brand);
      }}
    >
      Use something else
    </button>
  );
  const alert = (
    <p className="setup-note" role="alert">
      {note}
    </p>
  );
  const pages: Record<typeof step, () => ReactNode> = {
    host: () => (
      <>
        <h1 tabIndex={-1}>Where should Posse run?</h1>
        <p>
          Choose where your bots, chats and files live. You can give a bot its
          own computer later.
        </p>
        <button
          className="setup-go location"
          data-next
          onClick={() => {
            keep({ host: "here" });
            setHost(false);
          }}
        >
          <Laptop /> This Mac <span>Recommended</span>
        </button>
        <button
          className="setup-go location other"
          onClick={() => {
            keep({ host: "remote" });
            setRemote(true);
          }}
        >
          <Server /> Another computer or server
        </button>
        <button className="setup-go location other cloud" disabled>
          <Cloud /> Posse Cloud <span>Coming soon</span>
        </button>
        {quit}
      </>
    ),
    remote: () => <RemoteSetup onBack={host} />,
    provider: () => (
      <ProviderSetup
        key={active}
        provider={active!}
        bot={bot}
        hook={hook}
        choose={(model) => useModel(active!, model)}
        back={back}
      />
    ),
    opening: () => (
      <>
        <h1 tabIndex={-1}>Welcome to Posse</h1>
        <p role="status">{lost ? "" : "Checking your choices…"}</p>
        {alert}
      </>
    ),
    choose: () => (
      <>
        <h1 tabIndex={-1}>Choose your AI</h1>
        {alert}
        {state!.canLogin && !sessionStorage.webOwner && (
          <>
            <p>
              Use a plan you already have. Your requests and the context needed
              to answer go to the service you choose and count toward your plan.
            </p>
            <button
              className="setup-go"
              data-next
              disabled={off}
              onClick={() =>
                state!.subscription ? select("chatgpt") : void signin("chatgpt")
              }
            >
              <brands.chatgpt.icon />
              Continue with ChatGPT
            </button>
            <button
              className="setup-go other"
              disabled={off}
              onClick={() => {
                if (state!.claude) return select("claude");
                keep({ pick: "claude", waiting: undefined });
                if (skip === "claude") avoid(undefined);
              }}
            >
              <brands.claude.icon />
              Continue with Claude
            </button>
          </>
        )}
        <small>
          API keys · Usage charges may apply
          {sessionStorage.webOwner ? " · Keys are saved on your server" : ""}
        </small>
        <div className="setup-grid">
          {keyProviders
            .filter((p) => state!.keys[p])
            .map((p) => {
              const { icon: Icon, name } = brands[p];
              return (
                <button
                  className="setup-go other"
                  key={p}
                  disabled={off}
                  onClick={() => select(p)}
                >
                  <Icon />
                  {name.replace("Google ", "").replace(/ API$/, "")}
                </button>
              );
            })}
        </div>
        <small>
          On {sessionStorage.webOwner ? "your server" : "this computer"}
        </small>
        {local && (
          <button
            className="setup-go other"
            disabled={off}
            onClick={() =>
              void useModel("none").catch(() =>
                refuse("Couldn’t switch. Try again."),
              )
            }
          >
            Use installed Qwen
          </button>
        )}
        <div className="setup-grid">
          {(["ollama", "compatible"] as const).map((p) => {
            const { icon: Icon, name } = brands[p];
            return (
              <button
                className="setup-go other"
                key={p}
                disabled={off}
                onClick={() => select(p)}
              >
                <Icon />
                {name}
              </button>
            );
          })}
        </div>
        <div className="setup-more">
          {hostChoice && (
            <button className="quiet" disabled={off} onClick={host}>
              Back
            </button>
          )}
          {quit}
        </div>
      </>
    ),
    claude: () => (
      <>
        <h1 tabIndex={-1}>
          {!state!.claudeInstalled
            ? "First, get Claude Code"
            : state!.claudeFound
              ? "Use the Claude account on this Mac?"
              : "Sign in to Claude"}
        </h1>
        <p>
          {!state!.claudeInstalled
            ? "Posse reaches your Claude plan through Claude Code, Anthropic’s own app. Install it from their website, then come back. Posse notices by itself."
            : state!.claudeFound
              ? `Claude Code is already signed in here, on ${plan}. Your bots can use it right away.`
              : "Anthropic’s page opens in your browser. Sign in there, then come back."}
        </p>
        {alert}
        {!state!.claudeInstalled ? (
          <button
            type="button"
            className="setup-go"
            data-next
            onClick={() => void visit("https://claude.com/code")}
          >
            Get Claude Code
          </button>
        ) : (
          <button
            type="button"
            className="setup-go"
            data-next
            disabled={off}
            onClick={() => void signin("claude")}
          >
            <brands.claude.icon />
            {state!.claudeFound ? "Use this account" : "Sign in with Claude"}
          </button>
        )}
        {state!.claudeInstalled && (
          <small>
            What you ask your bots, and what they need to answer, goes to
            Anthropic. Claude Code adds your account’s email address. It counts
            toward your plan.
          </small>
        )}
        <div className="setup-more">
          {state!.claudeFound && (
            <button
              type="button"
              className="quiet"
              disabled={off}
              title="Claude Code on this Mac switches to that account too"
              onClick={() => void signin("claude", { another: true })}
            >
              Use another account
            </button>
          )}
          <button
            type="button"
            className="quiet"
            onClick={() => keep({ pick: undefined, waiting: undefined })}
          >
            Back
          </button>
        </div>
      </>
    ),
    waiting: () => (
      <>
        <h1 tabIndex={-1}>Finish in your browser</h1>
        <p role="status">
          {company[brand!]}’s page is open. Sign in
          {brand === "chatgpt" ? " and let Posse use your plan" : ""}, then come
          back here. Posse goes on by itself.
        </p>
        {alert}
        <div className="setup-more">
          {brand === "chatgpt" && (
            <button
              type="button"
              className="quiet"
              disabled={off}
              onClick={() => void signin("chatgpt")}
            >
              Open the page again
            </button>
          )}
          <button
            type="button"
            className="quiet"
            disabled={off}
            onClick={() => {
              keep({ waiting: undefined });
              void act(brand!, "cancelSignin");
            }}
          >
            Cancel
          </button>
        </div>
      </>
    ),
    starting: () => (
      <>
        <h1 tabIndex={-1}>{brands[brand!].name} is connected</h1>
        <p role="status">{stalled ? "" : "Getting your bot ready…"}</p>
        {alert}
        {stalled && (
          <>
            <button
              type="button"
              className="setup-go"
              data-next
              disabled={off}
              onClick={async () => {
                if (stalled.access)
                  return void signin(
                    brand!,
                    brand === "claude" ? { another: true } : {},
                  );
                await refresh().catch(() => {});
                stall(await ask());
              }}
            >
              {stalled.access ? "Sign in again" : "Try again"}
            </button>
            <div className="setup-more">
              {other}
              {quit}
            </div>
          </>
        )}
      </>
    ),
    meet: () => (
      <>
        <h1 tabIndex={-1}>Meet your first bot</h1>
        <p>
          {answers.auth === "chatgpt" || answers.auth === "claude"
            ? `It’s ready, and answers with ${answers.model} on your ${brands[answers.auth].name} plan.`
            : answers.auth && answers.auth !== "none"
              ? `It will use ${answers.model} via ${brands[answers.auth as Provider]?.name ?? "your provider"}.`
              : sessionStorage.webOwner
                ? "It’s ready to chat using the model on your server."
                : "It’s ready to chat using the model on this computer."}
        </p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void start();
          }}
        >
          <label>
            Name
            <input
              maxLength={40}
              autoComplete="off"
              placeholder={name}
              value={kept.name ?? name}
              onChange={(e) => keep({ name: e.target.value })}
            />
          </label>
          <label>
            What should it help with first?
            <textarea
              rows={3}
              maxLength={2000}
              aria-describedby={id + "unsent"}
              placeholder="Anything you’d ask a helpful person"
              value={kept.request ?? firstRequest}
              onChange={(e) => keep({ request: e.target.value })}
              onKeyDown={(e) => {
                if (
                  e.key !== "Enter" ||
                  e.shiftKey ||
                  e.nativeEvent.isComposing
                )
                  return;
                e.preventDefault();
                e.currentTarget.form!.requestSubmit();
              }}
            />
          </label>
          <small id={id + "unsent"}>
            This waits in the message box. Nothing is sent until you press Send.
          </small>
          {alert}
          <button className="setup-go" data-next disabled={saving || !online}>
            {saving ? "Opening…" : "Start chatting"}
          </button>
        </form>
        <small>You can change its look and add more bots and apps later.</small>
        <button className="quiet" disabled={saving} onClick={changeAI}>
          Back
        </button>
      </>
    ),
  };
  if (over) return <div className="setup" ref={page} />;
  return (
    <div
      className="setup"
      ref={page}
      role="region"
      aria-label="Set up Posse"
      data-step={step}
      onPointerDownCapture={() => {
        typing.current = false;
      }}
      onKeyDownCapture={() => {
        typing.current = true;
      }}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || e.nativeEvent.isComposing) return;
        // Nothing behind this page may close instead.
        e.stopPropagation();
        if (off || saving) return;
        if (step === "remote" || (step === "choose" && hostChoice)) host();
        if (step === "meet") changeAI();
        if (step === "provider" || step === "claude") back();
      }}
    >
      <div className="setup-bar" data-tauri-drag-region="deep" />
      <div className="setup-page" key={step + missing + (active || "")}>
        {step !== "remote" && face(step === "waiting" || step === "starting")}
        {pages[step]()}
      </div>
    </div>
  );
}
