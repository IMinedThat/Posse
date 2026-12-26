import { useReaction } from "./chat-reactions.tsx";
import { plain } from "./plain.ts";
import { api } from "./bots.tsx";
import { say, voiceOf } from "./speech.ts";
import { speakable } from "./voice.ts";
import { taskAccess } from "./integrations.tsx";
import type { Skill } from "./teach.tsx";
import { openAnswerInfo } from "./answer-info.tsx";
import { Menu, messageContext, type Anchor } from "./bot-menu.tsx";
import { Face } from "./avatar.tsx";
import type { Roster } from "./bots.tsx";
import {
  memo,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type RefObject,
  type ReactNode,
} from "react";
import {
  Volume2,
  Square,
  GitBranch,
  Heart,
  SmilePlus,
  Link2,
  Check,
  ChevronDown,
  Copy,
  CornerUpLeft,
  Ellipsis,
  Info,
  Pin,
  PinOff,
  X,
} from "lucide-react";
import { Mentions } from "./mentions.tsx";

const small = matchMedia("(max-width: 640px)");
export const usePhone = () =>
  useSyncExternalStore(
    (change) => {
      small.addEventListener("change", change);
      return () => small.removeEventListener("change", change);
    },
    () => small.matches,
  );
let playing: (() => void) | undefined;
// The app was called AnyBot until December 2026. These stored names stay, or
// drafts, chat appearance and preferences would be lost.
export function saved(key: string) {
  try {
    return localStorage.getItem("anybot." + key);
  } catch {
    return null;
  }
}
export function save(key: string, value: string) {
  try {
    localStorage.setItem("anybot." + key, value);
  } catch {
    /* Window-only preference. */
  }
}

export function Divider({ side }: { side: "left" | "right" }) {
  const key = side + "-width";
  const [width, set] = useState(() => Number(saved(key)) || 0);
  const [actual, measure] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);
  const min = side === "left" ? 208 : 264,
    max = side === "left" ? 400 : 490;
  useLayoutEffect(() => {
    const pane = ref
      .current!.closest("main")
      ?.querySelector(side === "left" ? "aside" : ".details");
    if (!pane) return;
    const observer = new ResizeObserver(() =>
      measure(Math.round(pane.getBoundingClientRect().width)),
    );
    observer.observe(pane);
    return () => observer.disconnect();
  }, [side]);
  function resize(n: number) {
    const next = n ? Math.max(min, Math.min(max, n)) : 0;
    set(next);
    save(key, String(next));
  }
  useLayoutEffect(() => {
    const root = ref.current!.closest("main")!;
    if (width) root.style.setProperty("--" + key, width + "px");
    // Anything that measures the panes, such as the docked computer.
    window.dispatchEvent(new Event("resize"));
    return () => {
      root.style.removeProperty("--" + key);
    };
  }, [width, key]);
  return (
    <div
      ref={ref}
      role="separator"
      aria-label={side === "left" ? "Bot list width" : "Details width"}
      aria-orientation="vertical"
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={actual || width || min}
      className={"divider " + side}
      tabIndex={0}
      title="Drag to resize · Double-click to reset"
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        dragging.current = true;
      }}
      onLostPointerCapture={() => (dragging.current = false)}
      onPointerMove={(e) => {
        if (dragging.current)
          resize(side === "left" ? e.clientX : innerWidth - e.clientX);
      }}
      onDoubleClick={() => resize(0)}
      onKeyDown={(e) => {
        if (e.key === "Home") {
          resize(0);
          return;
        }
        if (!["ArrowLeft", "ArrowRight"].includes(e.key)) return;
        e.preventDefault();
        const x = e.currentTarget.getBoundingClientRect().x + 3;
        resize(
          (side === "left" ? x : innerWidth - x) +
            (e.key === "ArrowLeft" ? -12 : 12) * (side === "left" ? 1 : -1),
        );
      }}
    />
  );
}

export function RosterGroup({
  manage,
  name,
  count,
  searching,
  children,
}: {
  manage?: () => void;
  name: string;
  count: number;
  searching: boolean;
  children: ReactNode;
}) {
  const key = "fold." + name;
  const [folded, toggle] = useState(() => saved(key) === "true");
  const open = searching || !folded;
  return (
    <div className="roster-section">
      <h4 style={{ margin: 0 }}>
        <button
          className="section-title"
          aria-expanded={open}
          disabled={searching}
          onClick={() => {
            toggle(!folded);
            save(key, String(!folded));
          }}
        >
          {name}
          {!open && <span>{count}</span>}
          <ChevronDown />
        </button>
        {manage && (
          <button
            className="manage-section"
            aria-label={"Manage " + name}
            onClick={manage}
          >
            •••
          </button>
        )}
      </h4>
      {open && children}
    </div>
  );
}

export function MessageField({
  bot,
  groups,
  enter,
  members,
  field,
  value,
  name,
  change,
  limit,
  disabled,
  hint,
}: {
  // Shown in the empty box instead of the bot's name.
  hint?: string;
  members?: Roster["bots"];
  bot?: string;
  groups?: { id: string; name: string }[];
  enter?: (key: string) => void;
  field?: RefObject<HTMLTextAreaElement | null>;
  value: string;
  name: string;
  change: (s: string) => void;
  limit: number;
  disabled?: boolean;
}) {
  const phone = usePhone();
  const fallback = useRef<HTMLTextAreaElement>(null);
  const ref = field ?? fallback;
  useLayoutEffect(() => {
    const el = ref.current!;
    function fit() {
      el.style.height = "auto";
      el.style.height = el.scrollHeight + "px";
    }
    fit();
    let width = el.clientWidth;
    const observer = new ResizeObserver(() => {
      if (el.clientWidth !== width) {
        width = el.clientWidth;
        fit();
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [value, ref]);
  const [index, highlight] = useState(0),
    [hidden, hide] = useState(false);
  // Where someone is typing. Text that came from elsewhere is read to its end.
  const [spot, point] = useState({ value, at: value.length });
  const at = spot.value === value ? spot.at : value.length;
  const match =
    members && /(?:^|\s)@([^@,;:.!?\n]{0,40})$/.exec(value.slice(0, at));
  // Set once the completed name is in the box.
  const next = useRef<number>(undefined);
  useLayoutEffect(() => {
    if (next.current === undefined) return;
    ref.current!.setSelectionRange(next.current, next.current);
    next.current = undefined;
  }, [value, ref]);
  const slash = members && /^\/([^/\n]{0,80})$/.exec(value);
  type Suggestion = {
    id: string;
    name: string;
    avatar?: number;
    color?: string | null;
    description?: string;
    kind?: "Group" | "App" | "Routine" | "Task";
  };
  const [results, update] = useState<Suggestion[]>([]);
  const mode = hidden
    ? ""
    : slash
      ? "tasks"
      : // An app or a group takes the place of everything that was typed.
        match && !match.index && value.startsWith("@") && at === value.length
        ? "targets"
        : "";
  useEffect(() => {
    let active = true;
    update([]);
    if (!bot || !mode) return;
    const load = async () => {
      if (mode === "tasks") {
        const { skills }: { skills: Skill[] } = await api("skills", bot, {
          op: "list",
        });
        if (active)
          update(
            skills
              .filter((s, i) => skills.findIndex((t) => t.id === s.id) === i)
              .map((s) => ({
                id: s.id,
                name: s.name,
                description: s.steps,
                kind: "Task",
              })),
          );
      } else {
        const [links, timing] = await Promise.all([
          api("integrations", bot, { action: "list" }),
          api("routines", bot, { op: "list" }),
        ]);
        if (active)
          update(
            [...new Set(taskAccess(links.items).filter(Boolean))]
              .map<Suggestion>((name) => ({
                id: "app-" + name,
                name,
                kind: "App",
              }))
              .concat(
                timing.routines.map((r: { id: string; name: string }) => ({
                  id: r.id,
                  name: r.name,
                  kind: "Routine",
                })),
              ),
          );
      }
    };
    void load().catch(() => {});
    return () => {
      active = false;
    };
  }, [bot, mode]);
  const query = (slash || match)?.[1]?.toLowerCase() ?? "";
  const pool: Suggestion[] = slash
    ? results.filter((r) => r.kind === "Task")
    : [
        ...(members ?? []),
        ...(mode === "targets"
          ? [
              ...(groups ?? []).map((g) => ({
                id: g.id,
                name: g.name,
                kind: "Group" as const,
              })),
              ...results.filter((r) => r.kind !== "Task"),
            ]
          : []),
      ];
  const choices =
    (slash || match) && !hidden
      ? pool
          .filter(
            (m) =>
              m.name.toLowerCase().includes(query) ||
              m.description?.toLowerCase().includes(query),
          )
          // What starts with these letters comes before what contains them.
          .sort(
            (a, b) =>
              Number(b.name.toLowerCase().startsWith(query)) -
              Number(a.name.toLowerCase().startsWith(query)),
          )
          .slice(0, 6)
      : [];
  const active = index % Math.max(1, choices.length);
  function complete(i: number) {
    const option = choices[i];
    if (option.kind === "Group") {
      enter?.(option.id);
      return;
    }
    const start = value.lastIndexOf("@", at - 1) + 1;
    const rest = value.slice(at);
    const mention = option.name + (/^\s/.test(rest) ? "" : " ");
    const text =
      option.kind === "Task"
        ? "Use my task " + option.name
        : option.kind === "App"
          ? "Use " + option.name + " "
          : option.kind === "Routine"
            ? "Test routine " + option.name
            : value.slice(0, start) + mention + rest;
    if (text.length > limit) return;
    if (!option.kind && rest) next.current = start + mention.length;
    change(text);
    hide(true);
    ref.current?.focus();
  }
  return (
    <>
      {!!choices.length && (
        <div
          id="mentions"
          className="mentions"
          role="listbox"
          aria-label={slash ? "Taught tasks" : "Mention a bot"}
        >
          {choices.map((member, i) => (
            <button
              type="button"
              tabIndex={-1}
              role="option"
              aria-selected={i === active}
              id={"mention-" + member.id}
              key={member.id}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => complete(i)}
            >
              {member.avatar !== undefined ? (
                <Face
                  id={member.avatar}
                  color={member.color}
                  animated={false}
                />
              ) : (
                <small>{member.kind}</small>
              )}
              {member.name}
            </button>
          ))}
        </div>
      )}
      <textarea
        aria-autocomplete={members ? "list" : undefined}
        aria-haspopup={members ? "listbox" : undefined}
        aria-controls={choices.length ? "mentions" : undefined}
        aria-activedescendant={
          choices.length ? "mention-" + choices[active].id : undefined
        }
        ref={ref}
        rows={1}
        placeholder={hint ?? (phone ? "Ask " : "Message ") + name}
        aria-label={"Message " + name}
        value={value}
        maxLength={limit}
        disabled={disabled}
        onBlur={() => hide(true)}
        onChange={(e) => {
          point({ value: e.target.value, at: e.target.selectionEnd });
          hide(false);
          highlight(0);
          change(e.target.value);
        }}
        onSelect={(e) => {
          // Going somewhere else in the text isn't writing a name.
          const { selectionStart, selectionEnd } = e.currentTarget;
          if (selectionStart !== selectionEnd || selectionEnd !== at)
            hide(true);
        }}
        onKeyDown={(e) => {
          if (
            choices.length &&
            !e.nativeEvent.isComposing &&
            e.nativeEvent.keyCode !== 229
          ) {
            if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              hide(true);
              return;
            }
            if (e.key === "ArrowUp" || e.key === "ArrowDown") {
              e.preventDefault();
              highlight(
                (active + choices.length + (e.key === "ArrowDown" ? 1 : -1)) %
                  choices.length,
              );
              return;
            }
            if ((e.key === "Enter" || e.key === "Tab") && !e.shiftKey) {
              e.preventDefault();
              complete(active);
              return;
            }
            if (["ArrowLeft", "Home"].includes(e.key)) hide(true);
          }
          if (
            e.key !== "Enter" ||
            e.shiftKey ||
            e.nativeEvent.isComposing ||
            e.nativeEvent.keyCode === 229
          )
            return;
          if (
            (matchMedia("(pointer:coarse)").matches ||
              e.currentTarget.closest("main")?.dataset.enter === "false") &&
            !e.ctrlKey &&
            !e.metaKey
          )
            return;
          e.preventDefault();
          const form = e.currentTarget.form;
          if (form?.querySelector('[aria-label="Send"]:enabled'))
            form.requestSubmit();
        }}
      />
    </>
  );
}

// Suspense can keep its fallback on screen for 300 ms after the chunk arrives.
// Share one import and tell every waiting reply when it can draw its current text.
let formatter: typeof import("./formatted.tsx").default | undefined;
let loading = false;
let waiting: Set<() => void> | undefined;
function loadFormatter(update: () => void) {
  if (formatter) return () => {};
  const replies = (waiting ??= new Set());
  replies.add(update);
  if (!loading) {
    loading = true;
    import("./formatted.tsx").then(
      (module) => {
        formatter = module.default;
        loading = false;
        for (const notify of replies) notify();
        replies.clear();
      },
      () => {
        // Keep the words visible. A new Markdown reply can try again.
        loading = false;
      },
    );
  }
  return () => replies.delete(update);
}

function words(text: string) {
  return (
    <p className="reply">
      <Mentions text={text} />
    </p>
  );
}
function MarkdownReply({ text }: { text: string }) {
  const Formatted = useSyncExternalStore(loadFormatter, () => formatter);
  return Formatted ? <Formatted text={text} /> : words(text);
}

// Render only text and formatting. No HTML, embeds, automatic image loads or navigation.
export const ReplyBody = memo(function ReplyBody({ text }: { text: string }) {
  if (!/[\n*_~#`>|\[]|https?:/.test(text)) return words(text);
  return <MarkdownReply text={text} />;
});

export function ReplyBubble({
  bot,
  message,
  branch,
  text,
  quote,
  complete,
  pin,
  pinned,
}: {
  bot?: string;
  message?: string;
  branch?: () => void;
  pin?: () => void;
  pinned?: boolean;
  text: string;
  quote: (s: string) => void;
  complete: boolean;
}) {
  const [status, set] = useState("");
  const reaction = useReaction(message, set);
  const liked = reaction.liked;
  const [menu, openMenu] = useState<Anchor>();
  const wasOpen = useRef(false);
  const response = useRef<HTMLDivElement>(null);
  function passage() {
    const selection = window.getSelection();
    const body = response.current?.querySelector(".reply");
    if (
      selection?.rangeCount &&
      body?.contains(selection.getRangeAt(0).commonAncestorContainer)
    )
      return selection.toString().trim() || text;
    return text;
  }
  const [reading, read] = useState(false);
  const own = useRef<() => void>(undefined);
  useEffect(() => () => own.current?.(), [text]);
  function speak() {
    if (own.current) return own.current();
    // One reply at a time.
    playing?.();
    const stop = () => {
      quiet();
      own.current = undefined;
      if (playing === stop) playing = undefined;
      read(false);
    };
    const quiet = say(
      speakable(text, true),
      voiceOf(bot ?? "main"),
      Number(voiceOf("speed")) || 1,
      { problem: set, end: stop },
    );
    own.current = playing = stop;
    read(true);
  }
  useEffect(() => {
    if (status) {
      const id = setTimeout(() => set(""), 2200);
      return () => clearTimeout(id);
    }
  }, [status]);
  async function copy(value: string, done: string, failed: string) {
    try {
      await navigator.clipboard.writeText(value);
      set(done);
    } catch {
      set(failed);
    }
  }
  const more: (readonly [string, typeof Pin])[] = [
    ...(message && bot ? [["Reply details", Info] as const] : []),
    ...(branch ? [["Ask a side question", GitBranch] as const] : []),
    ...(pin
      ? [[pinned ? "Unpin reply" : "Pin reply", pinned ? PinOff : Pin] as const]
      : []),
    ...(message
      ? [
          ["React to reply", SmilePlus] as const,
          [liked ? "Unlike reply" : "Like reply", Heart] as const,
          ["Copy message link", Link2] as const,
        ]
      : []),
    ["Quote reply", CornerUpLeft],
    ["Copy reply", Copy],
    [reading ? "Stop reading" : "Read aloud", Volume2],
  ];
  function choose(action: string) {
    if (action === "Reply details") openAnswerInfo(message!);
    if (action === "Ask a side question") branch?.();
    if (action === "Pin reply" || action === "Unpin reply") pin?.();
    if (action === "Like reply" || action === "Unlike reply") {
      reaction.choose("Like");
    } else reaction.choose(action);
    if (action === "Copy message link")
      void copy(
        "posse:message/" + message,
        "Paste in Posse to open",
        "Clipboard unavailable",
      );
    if (action === "Read aloud" || action === "Stop reading") speak();
    if (action === "Quote reply") quote(text);
    if (action === "Copy reply")
      void copy(text, "Copied", "Select text to copy");
  }
  // The strip keeps its place while a reply streams, so finishing a reply or
  // moving the pointer over it never rewraps the text.
  return (
    <div
      className="response"
      ref={response}
      data-open={!!menu || undefined}
      {...(complete && !menu && messageContext(openMenu, ".more-reply"))}
    >
      <ReplyBody text={text} />
      <div className="response-actions" inert={!complete}>
        <button
          aria-label="Reply"
          title="Quote reply or selection"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => quote(passage())}
        >
          <CornerUpLeft />
        </button>
        <button
          aria-label="Copy reply"
          title="Copy reply"
          onClick={() => void copy(text, "Copied", "Select text to copy")}
        >
          {status === "Copied" ? <Check /> : <Copy />}
        </button>
        {more.length > 0 && (
          <button
            className="more-reply"
            aria-label="More reply actions"
            title="More"
            aria-haspopup="menu"
            aria-expanded={!!menu}
            onPointerDown={() => (wasOpen.current = !!menu)}
            onClick={(e) => {
              if (wasOpen.current) {
                wasOpen.current = false;
                return;
              }
              const source = e.currentTarget;
              const { left, top, bottom } = source.getBoundingClientRect();
              openMenu({
                key: "reply",
                source,
                x: left,
                y: bottom + 4,
                above: top - 4,
              });
            }}
          >
            <Ellipsis />
          </button>
        )}
        {reading && (
          <button
            className="kept"
            title="Stop reading"
            aria-label="Stop reading"
            onClick={speak}
          >
            <Square />
          </button>
        )}
        {complete && reaction.mark}
        {complete && pinned && (
          <span className="reply-marks kept" title="Pinned">
            {pinned && <Pin fill="currentColor" />}
          </span>
        )}
        {status && <span role="status">{status}</span>}
      </div>
      {menu && (
        <Menu
          root="Reply actions"
          pages={{ "Reply actions": more, "React to reply": reaction.items }}
          anchor={menu}
          action={choose}
          close={() => openMenu(undefined)}
        />
      )}
    </div>
  );
}

export function Quote({ text, clear }: { text: string; clear: () => void }) {
  return (
    <div className="quote">
      <CornerUpLeft />
      {/* What is sent keeps every mark of the original. */}
      <span>{plain(text, 400)}</span>
      <button type="button" aria-label="Remove quote" onClick={clear}>
        <X />
      </button>
    </div>
  );
}

// An unread badge is actionable only if a matching row is outside the viewport.
export function UnreadJump() {
  const button = useRef<HTMLButtonElement>(null);
  const target = useRef<HTMLButtonElement | null>(null);
  const [direction, set] = useState("");
  useEffect(() => {
    const list = button.current!.previousElementSibling as HTMLElement;
    let frame = 0;
    function update() {
      frame = 0;
      const { top, bottom } = list.getBoundingClientRect();
      const rows = [
        ...list.querySelectorAll<HTMLButtonElement>("button[data-update]"),
      ];
      const below = rows.find(
        (row) => row.getBoundingClientRect().top >= bottom,
      );
      const above = rows
        .reverse()
        .find((row) => row.getBoundingClientRect().bottom <= top);
      target.current = below ?? above ?? null;
      set(below ? "down" : above ? "up" : "");
    }
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    const changes = new MutationObserver(schedule);
    changes.observe(list, {
      subtree: true,
      childList: true,
      attributeFilter: ["data-update"],
    });
    const size = new ResizeObserver(schedule);
    size.observe(list);
    list.addEventListener("scroll", schedule);
    schedule();
    return () => {
      changes.disconnect();
      size.disconnect();
      list.removeEventListener("scroll", schedule);
      cancelAnimationFrame(frame);
    };
  }, []);
  return (
    <button
      ref={button}
      className="more-unread"
      hidden={!direction}
      data-direction={direction}
      onClick={() => {
        const row = target.current;
        row?.focus({ preventScroll: true });
        row?.scrollIntoView({ block: "center" });
      }}
    >
      <ChevronDown />
      More unreads
    </button>
  );
}
