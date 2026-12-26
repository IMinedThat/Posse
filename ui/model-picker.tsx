import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { Check, ChevronDown, Laptop, Plus, Search, Star } from "lucide-react";
import type { Model } from "../controller/providers.ts";
import { onPlan, loopback, keyProviders } from "../controller/providers.ts";
import {
  brands,
  connected,
  KeyAccount,
  PlanAccount,
  useAccounts,
  type Brand,
  type Keyed,
} from "./accounts.tsx";
import { Mark } from "./brand-marks.tsx";
import { api, modelName } from "./bots.tsx";

export type Answering = {
  auth?: string;
  remote?: string | null;
  // How long it thinks. Empty is the model's own choice.
  effort?: string;
  // OpenAI's Trusted Access for Cyber. Empty is the standard level.
  cyber?: string;
  // What this Mac would use, even while another service answers.
  model?: string;
  auto?: boolean;
  economy?: boolean;
  options?: { id: string; label: string; installed: boolean }[];
  generation?: number;
  revision?: number;
  files?: boolean;
};
type Item = {
  brand: Brand;
  id: string;
  name: string;
  // Said in the row, for models whose names say too little.
  hint?: string;
  about?: string;
  missing?: boolean;
  older?: boolean;
  efforts?: string[];
  usual?: string;
  cyber?: string[];
};
type Listing = { models?: Model[]; problem?: string };
// Kept between openings, so the menu is there at once. It is refreshed after.
const remembered = new Map<string, Model[]>();
const order: Brand[] = [
  "none",
  "chatgpt",
  "claude",
  ...keyProviders,
  "ollama",
  "compatible",
];
const levels: Record<string, string> = {
  none: "Off",
  xhigh: "Extra high",
};
export const levelName = (level: string) =>
  levels[level] ??
  level.replace(/_/g, " ").replace(/\b[a-z]/g, (x) => x.toUpperCase());
const about: Record<Brand, string> = {
  none: "Local AI. Free, and nothing leaves this Mac.",
  chatgpt: "ChatGPT plan. Sent to OpenAI.",
  claude: "Claude plan. Sent to Anthropic with your email.",
  "api-key": "OpenAI bills you for each message.",
  anthropic: "Anthropic bills you for each message.",
  grok: "xAI may bill for each message.",
  zen: "OpenCode Zen API. Usage charges may apply.",
  openrouter: "OpenRouter may bill for each message.",
  ollama: "Ollama on port 11434. Check whether the model uses cloud services.",
  compatible: "Local server on port 1234. Check its routing and fees.",
  gemini: "Google bills you for each message.",
};
const apple = /Mac|iPhone|iPad/.test(navigator.platform);
export const command = (keys: string) => (apple ? "⌘" : "Ctrl ") + keys;
const kept = "anybot.favorite-models";
const favoriteLimit = 50;
function favorites(): string[] {
  try {
    const saved = JSON.parse(localStorage.getItem(kept) ?? "[]");
    return Array.isArray(saved)
      ? saved.filter((x) => typeof x === "string").slice(-favoriteLimit)
      : [];
  } catch {
    return [];
  }
}
// The logo of whoever made the model that answers.
export function ModelMark({ brand }: { brand?: string }) {
  if (!brand || brand === "none") return <Mark of="qwen" />;
  const { icon: Icon } = brands[brand as Brand] ?? {};
  return Icon ? <Icon /> : <Laptop />;
}

export function ModelPicker({
  bot,
  name,
  now,
  busy,
  local,
  refresh,
  accounts,
  done,
}: {
  bot: string;
  name: string;
  now: Answering;
  busy: boolean;
  // Switches to one of this Mac's own models.
  local: (id: string) => Promise<boolean>;
  // Looks again at which of them are installed.
  refresh: () => void;
  accounts: () => void;
  done: () => void;
}) {
  const hook = useAccounts(bot);
  const { state } = hook;
  const current = (now.auth || "none") as Brand;
  // Most computers have no model of their own, and then there is no Local AI.
  const own = !!now.options?.some((m) => m.installed);
  const first = order.filter(
    (b) => b !== "none" && !loopback(b) && connected(state, b),
  )[0];
  const [seen, look] = useState<Brand | "favorites">(current);
  const tab = seen === "none" && !own ? (first ?? "chatgpt") : seen;
  const [query, filter] = useState(""),
    [at, point] = useState(-1),
    [saving, save] = useState(""),
    [problem, fail] = useState(""),
    [stars, star] = useState(favorites),
    [all, showAll] = useState(false),
    // What was just pressed, until the chat says so too.
    [pressed, press] = useState<{ effort?: string; cyber?: string }>({}),
    [lists, list] = useState<Partial<Record<Brand, Listing>>>({});
  const box = useRef<HTMLDivElement>(null),
    search = useRef<HTMLInputElement>(null),
    thinking = useRef<HTMLDivElement>(null);
  const cacheKey = (b: Brand) =>
    b + (b in (state?.keys ?? {}) && state!.keys[b as Keyed].own ? bot : "");
  useEffect(refresh, []);
  const ready = order.filter(
    (b) => b !== "none" && (!loopback(b) || b === tab) && connected(state, b),
  );
  useEffect(() => {
    for (const b of ready) {
      const key = cacheKey(b);
      const show = (x: Listing) => list((old) => ({ ...old, [b]: x }));
      show({ models: remembered.get(key) });
      api("preferences", bot, { op: "discover", provider: b }).then(
        ({ models }: { models: Model[] }) => {
          remembered.set(key, models);
          show({ models });
        },
        (e: Error) => show({ models: remembered.get(key), problem: e.message }),
      );
    }
  }, [ready.join()]);

  const named = (b: Brand, id: string): Item => ({
    brand: b,
    id,
    name: modelName(id).replace(/^Claude /, ""),
    about:
      "Not in the list from " + brands[b].name + ". Used by its full name.",
  });
  const items = (b: Brand): Item[] =>
    b === "none"
      ? [
          { brand: b, id: "auto", name: "Qwen 2.5", hint: "Best size" },
          { brand: b, id: "economy", name: "Qwen 2.5", hint: "Lighter" },
          ...(now.options ?? []).map((m) => ({
            brand: b,
            id: m.id,
            name: modelName(m.id),
            hint: m.installed ? undefined : "Not installed",
            missing: !m.installed,
          })),
        ]
      : [
          ...(lists[b]?.models ?? []).map((m) => ({
            ...m,
            brand: b,
            name: m.name ?? modelName(m.id),
          })),
          // Ones the service doesn't list, in use or a favorite by name.
          ...(lists[b]?.models
            ? [
                ...new Set([
                  ...(b === current && now.remote ? [now.remote] : []),
                  ...stars
                    .filter((x) => x.startsWith(b + ":"))
                    .map((x) => x.slice(b.length + 1)),
                ]),
              ]
                .filter((id) => lists[b]!.models!.every((m) => m.id !== id))
                .map((id) => named(b, id))
            : []),
        ];
  const every = ([...(own ? ["none"] : []), ...ready] as Brand[]).flatMap(
    items,
  );
  const chosen = (m: Item) =>
    m.brand === current &&
    (m.brand === "none"
      ? m.id === (now.auto ? (now.economy ? "economy" : "auto") : now.model)
      : m.id === now.remote);
  const inUse = every.find(chosen);
  const wanted = query.toLowerCase().split(/\s+/).filter(Boolean);
  const found = wanted.length
    ? every.filter((m) =>
        wanted.every((w) =>
          [m.name, m.hint, m.id, brands[m.brand].name]
            .join(" ")
            .toLowerCase()
            .includes(w),
        ),
      )
    : tab === "favorites"
      ? every.filter((m) => stars.includes(m.brand + ":" + m.id))
      : items(tab);
  // Any other model can still be had by its full name.
  const typed = query.trim().toLowerCase();
  const maker: Brand | undefined = /^claude-[a-z0-9-]*\d[a-z0-9-]*$/.test(typed)
    ? "claude"
    : /^(gpt-|o\d)[a-z0-9.-]*$/.test(typed)
      ? "chatgpt"
      : undefined;
  if (maker && ready.includes(maker) && !every.some((m) => m.id === typed))
    found.push(named(maker, typed));
  // Models with a newer version wait below, unless one of them is in use.
  const folded =
    !wanted.length && tab !== "favorites" && !all && !(inUse?.older ?? false)
      ? found.filter((m) => m.older).length
      : 0;
  const shown = folded ? found.filter((m) => !m.older) : found;
  // The arrow keys start from what the bot uses now.
  useLayoutEffect(() => {
    const i = shown.findIndex(chosen);
    point(wanted.length ? (shown.length ? 0 : -1) : i);
  }, [tab, query, shown.length]);
  useLayoutEffect(() => {
    box.current
      ?.querySelector('[data-at="true"]')
      ?.scrollIntoView({ block: "nearest" });
  }, [at]);
  // What was just chosen comes back through the chat a moment later.
  const answers = current + ":" + (now.remote ?? "");
  useEffect(() => {
    save("");
    press({});
  }, [answers]);
  useEffect(() => press({}), [now.effort, now.cyber]);

  function open(next: Brand | "favorites") {
    filter("");
    fail("");
    showAll(false);
    look(next);
  }
  function favor(m: Item) {
    const id = m.brand + ":" + m.id;
    const next = stars.includes(id)
      ? stars.filter((x) => x !== id)
      : [...stars, id].slice(-favoriteLimit);
    star(next);
    try {
      localStorage.setItem(kept, JSON.stringify(next));
    } catch {}
  }
  const effortNow = pressed.effort ?? now.effort ?? "";
  async function choose(m?: Item) {
    if (!m || m.missing || busy || saving) return;
    if (chosen(m)) return done();
    save(m.brand + m.id);
    fail("");
    const link = (connection: Brand, remote?: string) =>
      api("connection", bot, {
        connection,
        remote,
        // A level the person chose stays, where the next model has it too.
        effort: m.efforts?.includes(effortNow) ? effortNow : null,
        generation: now.generation,
      });
    try {
      if (m.brand !== "none") await link(m.brand, m.id);
      else if (m.id === "auto" || m.id === "economy") {
        if (current !== "none") await link("none");
        await api("preferences", bot, {
          op: "automaticModel",
          enabled: true,
          economy: m.id === "economy",
          revision: now.revision,
        });
      } else if (current !== "none" && m.id === now.model && !now.auto)
        await link("none");
      else if (!(await local(m.id))) throw Error();
      // A model that can think longer stays open, to choose that next.
      if (!m.efforts && !m.cyber) return done();
      // Normally the chat says so first.
      setTimeout(() => save(""), 3000);
    } catch {
      fail(
        "Couldn’t switch. If this bot is still replying or working with a team, wait for it to finish and try again.",
      );
      save("");
    }
  }
  async function set(op: "effort" | "cyber", value: string) {
    if (!inUse || saving) return;
    press({ ...pressed, [op]: value });
    fail("");
    try {
      await api("preferences", bot, {
        op,
        value: value || null,
        remote: inUse.id,
      });
      done();
    } catch {
      press({});
      fail("Couldn’t change that. Try again.");
    }
  }
  function key(e: KeyboardEvent) {
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    const typing = e.target === search.current;
    const number = Number(e.key);
    if ((e.metaKey || e.ctrlKey) && number >= 1 && number <= 9) {
      // In here the numbers choose a model. Elsewhere they choose a bot.
      e.preventDefault();
      e.stopPropagation();
      void choose(shown[number - 1]);
    } else if (thinking.current?.contains(e.target as Node)) {
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        search.current?.focus();
      }
      if (!step) return;
      e.preventDefault();
      const radios = [...thinking.current.querySelectorAll("button")];
      const i = radios.indexOf(e.target as HTMLButtonElement);
      radios[(i + step + radios.length) % radios.length]?.focus();
    } else if (typing && step && shown.length) {
      e.preventDefault();
      point((at + step + shown.length) % shown.length);
    } else if (
      typing &&
      e.key === "ArrowRight" &&
      search.current!.selectionStart === query.length &&
      thinking.current
    ) {
      e.preventDefault();
      thinking.current
        .querySelector<HTMLElement>('[aria-checked="true"]')
        ?.focus();
    } else if (typing && e.key === "Enter") {
      e.preventDefault();
      void choose(shown[at]);
    }
  }
  const brand = tab === "favorites" ? undefined : tab;
  const highlighted = wanted.length || !brand ? shown[at]?.brand : undefined;
  const connecting = !wanted.length && !!brand && !connected(state, brand);
  const choices = connecting
    ? []
    : [
        ...(inUse?.efforts
          ? [
              {
                op: "effort" as const,
                label: "Thinking",
                // A default nobody names has its own row.
                rows: inUse.usual ? inUse.efforts : ["", ...inUse.efforts],
                usual: inUse.usual ?? "",
                now: effortNow,
              },
            ]
          : []),
        ...(inUse?.cyber
          ? [
              {
                op: "cyber" as const,
                label: "Cyber access",
                rows: [...new Set(["standard", ...inUse.cyber])],
                usual: "standard",
                now: pressed.cyber ?? now.cyber ?? "",
              },
            ]
          : []),
      ];
  const tabs = order.filter(
    (b) =>
      (b === "none" && own) ||
      onPlan(b) ||
      loopback(b) ||
      (b === current && b !== "none") ||
      state?.keys[b as Keyed]?.stored,
  );
  return (
    <div
      className="model-picker"
      data-thinking={!!choices.length || undefined}
      onKeyDown={key}
    >
      <div className="rail" role="tablist" aria-orientation="vertical">
        <button
          type="button"
          role="tab"
          aria-label="Favorites"
          title="Favorites"
          aria-selected={!wanted.length && tab === "favorites"}
          onClick={() => open("favorites")}
        >
          <Star className="filled" />
        </button>
        <hr />
        {tabs.map((b) => {
          const { name, icon: Icon } = brands[b];
          return (
            <button
              key={b}
              type="button"
              role="tab"
              aria-label={name}
              title={
                state && !connected(state, b) ? name + ", not connected" : name
              }
              aria-selected={!wanted.length && b === tab}
              data-off={(state && !connected(state, b)) || undefined}
              onClick={() => open(b)}
            >
              <Icon />
              {b !== "none" && !onPlan(b) && !loopback(b) && <i>API</i>}
            </button>
          );
        })}
        <button
          type="button"
          className="more-accounts"
          aria-label="Add account"
          title="Add account"
          onClick={accounts}
        >
          <Plus />
        </button>
      </div>
      <div className="models">
        <label className="find">
          <Search />
          <input
            ref={search}
            role="combobox"
            aria-expanded="true"
            aria-controls="model-list"
            aria-activedescendant={at >= 0 ? "model-" + at : undefined}
            aria-label="Search models"
            placeholder="Search models…"
            autoComplete="off"
            spellCheck={false}
            value={query}
            onChange={(e) => filter(e.target.value)}
          />
        </label>
        {connecting ? (
          state ? (
            onPlan(brand) ? (
              <PlanAccount brand={brand as "chatgpt" | "claude"} hook={hook} />
            ) : (
              <KeyAccount brand={brand as Keyed} hook={hook} start />
            )
          ) : (
            <small role="status">Checking…</small>
          )
        ) : (
          <>
            <div className="model-rows">
              <div
                id="model-list"
                ref={box}
                role="listbox"
                aria-label={"Model for " + name}
                aria-busy={!!saving}
              >
                {shown.map((m, i) => {
                  const id = m.brand + ":" + m.id,
                    starred = stars.includes(id);
                  return (
                    <div
                      key={id}
                      role="presentation"
                      data-at={i === at}
                      onPointerMove={() => i !== at && point(i)}
                    >
                      <button
                        id={"model-" + i}
                        type="button"
                        role="option"
                        tabIndex={-1}
                        aria-selected={chosen(m)}
                        data-model={m.id}
                        disabled={m.missing || busy}
                        title={m.about}
                        onClick={() => void choose(m)}
                      >
                        <ModelMark brand={m.brand} />
                        <b>{m.name}</b>
                        {m.hint && <small>{m.hint}</small>}
                        {saving === m.brand + m.id ? (
                          <i className="spin" aria-label="Switching" />
                        ) : (
                          chosen(m) && <Check />
                        )}
                      </button>
                      {!m.missing && (
                        <button
                          type="button"
                          className="favor"
                          tabIndex={i === at ? 0 : -1}
                          aria-pressed={starred}
                          aria-label={
                            (starred ? "Remove from" : "Add to") +
                            " favorites, " +
                            m.name
                          }
                          title={
                            starred
                              ? "Remove from favorites"
                              : "Add to favorites"
                          }
                          onClick={() => favor(m)}
                        >
                          <Star />
                        </button>
                      )}
                      {i < 9 && !m.missing && <kbd>{command(`${i + 1}`)}</kbd>}
                    </div>
                  );
                })}
              </div>
              {folded > 0 && (
                <button
                  type="button"
                  className="show-older"
                  onClick={() => {
                    showAll(true);
                    search.current?.focus();
                  }}
                >
                  Show {folded} older
                  <ChevronDown />
                </button>
              )}
            </div>
            {!shown.length && (
              <small role="status">
                {wanted.length
                  ? "No model with that name."
                  : !brand
                    ? "Point at a model and press its star to keep it here."
                    : (lists[brand]?.problem ?? "Loading models…")}
              </small>
            )}
          </>
        )}
      </div>
      {choices.length > 0 && (
        <div className="thinking" ref={thinking}>
          {choices.map(({ op, label, rows, usual, now }) => (
            <div key={op} role="radiogroup" aria-label={label}>
              <h4>{label}</h4>
              {rows.map((x) => {
                const on = x === (now || usual);
                return (
                  <button
                    key={x}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    tabIndex={on ? 0 : -1}
                    disabled={!!saving}
                    onClick={() => void set(op, x === usual ? "" : x)}
                  >
                    {x ? levelName(x) : "Default"}
                    {x && x === usual && op === "effort" && (
                      <small>Default</small>
                    )}
                    {on && <Check />}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      )}
      <small className="model-note" role={problem ? "alert" : undefined}>
        {problem ||
          (busy
            ? "Wait for this reply to finish before switching."
            : (current === "none" && !own && !brand && !highlighted
                ? "Connect ChatGPT or Claude to start."
                : about[highlighted ?? brand ?? current]) +
              (now.files
                ? " Switching turns off saving replies as files."
                : ""))}
      </small>
    </div>
  );
}

// Beside the button that opened it, above or below, wherever it fits.
export function ModelPopover({
  source,
  close,
  children,
}: {
  source: HTMLElement;
  close: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const over = useRef(close);
  over.current = close;
  useLayoutEffect(() => {
    const node = ref.current!;
    node.showPopover();
    const from = source.getBoundingClientRect();
    // Kept by its right side, so it grows to the left when a model that can
    // think longer adds a column.
    const widest = Math.min(434, innerWidth - 16);
    node.style.right =
      Math.max(8, Math.min(innerWidth - from.right, innerWidth - widest - 8)) +
      "px";
    const edge = (
      source.closest(".composer") ?? source
    ).getBoundingClientRect();
    const above = edge.top - node.offsetHeight - 8;
    if (above >= 8) node.style.bottom = innerHeight - edge.top + 8 + "px";
    else
      node.style.top =
        Math.min(from.bottom + 8, innerHeight - node.offsetHeight - 8) + "px";
    node.dataset.from = above >= 8 ? "below" : "above";
    node.querySelector<HTMLElement>('[role="combobox"]')?.focus();
    const closed = (e: Event) => {
      if ((e as ToggleEvent).newState !== "closed") return;
      if (
        node.contains(document.activeElement) ||
        document.activeElement === document.body
      )
        source.focus({ preventScroll: true });
      over.current();
    };
    const hide = () => node.hidePopover();
    node.addEventListener("toggle", closed);
    window.addEventListener("resize", hide);
    return () => {
      if (node.contains(document.activeElement))
        source.focus({ preventScroll: true });
      node.removeEventListener("toggle", closed);
      window.removeEventListener("resize", hide);
    };
  }, [source]);
  return (
    <div
      ref={ref}
      popover="auto"
      className="model-popover"
      role="dialog"
      aria-label="Choose a model"
    >
      {children}
    </div>
  );
}
