import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type KeyboardEvent,
} from "react";
import { createPortal } from "react-dom";
import {
  Bold,
  Italic,
  Link,
  List,
  ListOrdered,
  Strikethrough,
} from "lucide-react";
import {
  html,
  literal,
  parse,
  target,
  write,
} from "../controller/mail-format.ts";
import { readBack } from "./mail-body.ts";
import { linkTo } from "./mail-link.ts";
import {
  endOf,
  History,
  placeIn,
  rangeIn,
  select,
  type Place,
} from "./mail-place.ts";
import { afterPress, isPressed } from "./steady.ts";

const apple = () => /Mac|iPhone|iPad/.test(navigator.platform);
// The window of the Mac app has no menu for these, so they work right here.
const tools = [
  { label: "Bold", command: "bold", Icon: Bold, key: "b" },
  { label: "Italic", command: "italic", Icon: Italic, key: "i" },
  {
    label: "Strikethrough",
    command: "strikeThrough",
    Icon: Strikethrough,
    key: "x",
    shift: true,
  },
  {
    label: "Bulleted list",
    command: "insertUnorderedList",
    Icon: List,
    key: "8",
    shift: true,
  },
  {
    label: "Numbered list",
    command: "insertOrderedList",
    Icon: ListOrdered,
    key: "7",
    shift: true,
  },
] as const;
type Tool = (typeof tools)[number];
const hint = (tool: Tool) =>
  tool.label +
  (apple()
    ? ` (${"shift" in tool ? "⇧" : ""}⌘${tool.key.toUpperCase()})`
    : ` (Ctrl+${"shift" in tool ? "Shift+" : ""}${tool.key.toUpperCase()})`);

// The same for a screen reader.
const shortcut = (tool: Tool) =>
  (apple() ? "Meta+" : "Control+") +
  ("shift" in tool ? "Shift+" : "") +
  tool.key.toUpperCase();

const inline = (markup: string) =>
  /^<div>((?:(?!<div>|<[uo]l).)*)<\/div>$/s.exec(markup)?.[1] ?? markup;
const kindOf = (inputType = "") =>
  /^insert(?:Text|CompositionText)$/.test(inputType)
    ? "type"
    : /^delete/.test(inputType)
      ? "delete"
      : "";
// The link someone is in, or has selected a part of.
function linkAt(page: Element) {
  const selected = getSelection();
  if (!selected?.rangeCount || !page.contains(selected.anchorNode)) return;
  const range = selected.getRangeAt(0);
  return [...page.querySelectorAll("a")].find((a) => {
    if (range.collapsed) return a.contains(range.startContainer);
    if (!range.intersectsNode(a)) return false;
    // Not one that only touches the end of what they selected.
    const part = range.cloneRange();
    if (a.contains(range.startContainer)) part.setEnd(a, a.childNodes.length);
    else if (a.contains(range.endContainer)) part.setStart(a, 0);
    return !!part.toString();
  });
}

// Pressing a button leaves the focus and the selected words where they are.
const stay = (e: { preventDefault: () => void }) => e.preventDefault();
type Linking = {
  place: Place;
  // Where it goes now, and what it says.
  href: string;
  // An address that is written out is always a link.
  fixed: boolean;
};
// Asks where a link goes. It lies in front of the toolbar, so nothing moves.
function LinkBox({
  linking,
  apply,
  close,
}: {
  linking: Linking;
  // Nothing takes the link away.
  apply: (href?: string) => void;
  close: () => void;
}) {
  const id = useId();
  const [text, type] = useState(linking.href.replace(/^mailto:/i, ""));
  const [wrong, tell] = useState(false);
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => box.current?.select(), []);
  const done = () => {
    const href = linkTo(text);
    if (href) apply(href);
    else {
      tell(true);
      box.current?.focus();
    }
  };
  return (
    <div
      className="link-box"
      role="group"
      aria-label="Link"
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          close();
        } else if (
          e.key === "Enter" &&
          e.target === box.current &&
          !e.nativeEvent.isComposing
        ) {
          e.preventDefault();
          done();
        }
      }}
    >
      <input
        ref={box}
        autoFocus
        inputMode="url"
        aria-label="Link address"
        placeholder="https://example.com"
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
        aria-invalid={wrong || undefined}
        aria-describedby={wrong ? id : undefined}
        value={text}
        onChange={(e) => {
          type(e.target.value);
          tell(false);
        }}
      />
      {linking.href && !linking.fixed && (
        <button type="button" onMouseDown={stay} onClick={() => apply()}>
          Remove
        </button>
      )}
      <button type="button" onMouseDown={stay} onClick={done}>
        {linking.href ? "Save" : "Add"}
      </button>
      {wrong && (
        <small id={id} role="alert">
          Enter a web or email address, such as https://example.com.
        </small>
      )}
    </div>
  );
}

// Where the text is typed. It holds exactly the HTML that would be sent, and
// what someone does to it is read back into the words behind that.
export function MailEditor({
  value,
  change,
  leave,
  name,
  about,
  busy,
  slot,
}: {
  value: string;
  change: (value: string) => void;
  leave: () => void;
  name: string;
  about?: string;
  busy: boolean;
  // The formatting has its place on the line of Discard and Send. It only shows
  // while someone is in the text, and nothing moves when it comes or goes.
  slot: HTMLElement | null;
}) {
  const bar = useRef<HTMLDivElement>(null);
  const [here, enter] = useState(false);
  const page = useRef<HTMLDivElement>(null);
  const whole = useRef<HTMLDivElement>(null);
  const has = useRef<string>(undefined);
  // Where they were when they left the text.
  const place = useRef<Place>(undefined);
  // WebKit forgets what was selected before it says that they are leaving.
  const range = useRef<Range>(undefined);
  const [history] = useState(() => new History({ body: value }));
  // What is on where they are, such as bold.
  const [on, light] = useState("");
  const [linking, link] = useState<Linking>();
  const [first, rove] = useState(0);

  const draw = (body: string) => {
    const next = html(parse(body));
    if (page.current!.innerHTML !== next) page.current!.innerHTML = next;
    has.current = body;
  };
  const inText = () => document.activeElement === page.current;
  // Only words from somewhere else are drawn. Its own are already there.
  useLayoutEffect(() => {
    if (value === has.current) return;
    const at = inText() ? placeIn(page.current!) : undefined;
    draw(value);
    if (at) select(page.current!, at);
    history.reset(value);
    place.current = undefined;
  }, [value]);

  const look = () => {
    const at = inText() && rangeIn(page.current!);
    if (!at) return;
    range.current = at.cloneRange();
    light(
      [
        ...tools.flatMap(({ command }) =>
          document.queryCommandState(command) ? command : [],
        ),
        ...(linkAt(page.current!) ? ["link"] : []),
      ].join(" "),
    );
  };
  const read = (kind = "") => {
    const lines = readBack(page.current!);
    const next = lines.some((l) => l.parts.length || l.kind !== "text")
      ? write(lines)
      : "";
    if (next === has.current) return;
    has.current = next;
    history.change(next, kind, performance.now());
    change(next);
  };
  // The text as it arrives, with them where they were.
  function back(at = place.current) {
    page.current!.focus({ preventScroll: true });
    draw(has.current!);
    select(page.current!, at ?? endOf(parse(has.current!)));
    place.current = undefined;
  }
  function run(command: string, more?: string) {
    if (!inText()) back();
    link(undefined);
    history.pause();
    history.stand(placeIn(page.current!));
    document.execCommand(command, false, more);
    read();
    look();
  }
  function step(way: "undo" | "redo") {
    if (!inText()) back();
    history.stand(placeIn(page.current!));
    const next = history[way]();
    if (!next) return;
    draw(next.body);
    select(page.current!, next.place ?? endOf(parse(next.body)));
    change(next.body);
    look();
  }
  // The listeners below stay the same ones, and always do what is current.
  const now = useRef({ step, look });
  now.current = { step, look };
  useEffect(() => {
    const at = page.current!;
    const before = (e: InputEvent) => {
      if (/^history/.test(e.inputType)) {
        // From the Edit menu. What the browser remembers can be about a text
        // that was drawn anew since.
        e.preventDefault();
        now.current.step(e.inputType === "historyUndo" ? "undo" : "redo");
        return;
      }
      // Formatting that wouldn't be sent doesn't show up either.
      if (
        /^format(?!Bold|Italic|StrikeThrough|Indent|Outdent)|^insertFromDrop/.test(
          e.inputType,
        )
      )
        return e.preventDefault();
      if (history.starts(kindOf(e.inputType), performance.now()))
        history.stand(placeIn(at));
    };
    const moved = () => now.current.look();
    at.addEventListener("beforeinput", before);
    document.addEventListener("selectionchange", moved);
    return () => {
      at.removeEventListener("beforeinput", before);
      document.removeEventListener("selectionchange", moved);
    };
  }, []);

  function keys(e: KeyboardEvent) {
    if (/^(?:Arrow|Home|End|Page)/.test(e.key)) history.pause();
    const held = apple() ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
    if (!held || e.altKey || e.nativeEvent.isComposing) return;
    // With Shift, a digit is another character.
    const key = /^Digit(\d)$/.exec(e.code)?.[1] ?? e.key.toLowerCase();
    const way =
      key === "z"
        ? e.shiftKey
          ? "redo"
          : "undo"
        : key === "y" && !apple() && !e.shiftKey
          ? "redo"
          : undefined;
    const tool = tools.find(
      (t) => t.key === key && "shift" in t === e.shiftKey,
    );
    if (!way && !tool) return;
    // It is about this text, and about nothing else in the window.
    e.preventDefault();
    e.stopPropagation();
    if (way) step(way);
    else if (!e.repeat) run(tool!.command);
  }
  function paste(e: ClipboardEvent) {
    e.preventDefault();
    const rich = e.clipboardData.getData("text/html");
    const words = rich
      ? write(
          readBack(
            new DOMParser().parseFromString(rich, "text/html").body,
            true,
          ),
        )
      : literal(e.clipboardData.getData("text/plain"));
    if (!words) return;
    history.pause();
    history.stand(placeIn(page.current!));
    document.execCommand("insertHTML", false, inline(html(parse(words))));
    read();
  }
  function begin() {
    if (linking) return finish();
    const at = inText() ? placeIn(page.current!) : place.current;
    back(at);
    const old = linkAt(page.current!);
    if (old) {
      // All of it changes, wherever in it they are.
      const range = document.createRange();
      range.selectNodeContents(old);
      getSelection()!.removeAllRanges();
      getSelection()!.addRange(range);
    }
    const href = old?.getAttribute("href") ?? "";
    link({
      place: placeIn(page.current!)!,
      href,
      fixed: !!old && target(old.textContent!) === href,
    });
  }
  function finish(at = linking?.place) {
    link(undefined);
    back(at);
  }
  function applied(href?: string) {
    const { place: at } = linking!;
    finish();
    if (!href) return run("unlink");
    if (JSON.stringify(at.from) === JSON.stringify(at.to))
      run("insertText", href.replace(/^mailto:/i, ""));
    else run("createLink", href);
    getSelection()?.collapseToEnd();
  }
  // One stop for the Tab key, and the arrows go from tool to tool.
  function move(e: KeyboardEvent) {
    const all = [
      ...e.currentTarget.querySelectorAll<HTMLElement>(":scope > button"),
    ];
    const at = all.indexOf(e.target as HTMLElement);
    const to = {
      ArrowRight: at + 1,
      ArrowLeft: at - 1,
      Home: 0,
      End: all.length - 1,
    }[e.key];
    if (at < 0 || to === undefined) return;
    e.preventDefault();
    const next = (to + all.length) % all.length;
    rove(next);
    all[next].focus();
  }
  const lit = on.split(" ");
  const inside = (node: Element | null) =>
    !!node &&
    (!!whole.current?.contains(node) || !!bar.current?.contains(node));
  const toolbar = (
    <div
      ref={bar}
      className="mail-tools"
      role="toolbar"
      aria-label="Formatting"
      data-away={busy || !here || undefined}
      onKeyDown={move}
    >
      {tools.map((tool, i) => (
        <button
          key={tool.command}
          type="button"
          aria-label={tool.label}
          title={hint(tool)}
          aria-keyshortcuts={shortcut(tool)}
          aria-pressed={lit.includes(tool.command)}
          tabIndex={first === i ? 0 : -1}
          onFocus={() => rove(i)}
          onMouseDown={stay}
          onClick={() => run(tool.command)}
        >
          <tool.Icon aria-hidden />
        </button>
      ))}
      <button
        type="button"
        aria-label="Link"
        title="Link"
        aria-expanded={!!linking}
        data-on={lit.includes("link") || undefined}
        tabIndex={first === tools.length ? 0 : -1}
        onFocus={() => rove(tools.length)}
        onMouseDown={stay}
        onClick={begin}
      >
        <Link aria-hidden />
      </button>
      {linking && (
        <LinkBox linking={linking} apply={applied} close={() => finish()} />
      )}
    </div>
  );
  return (
    <div
      ref={whole}
      className="mail-page"
      onFocus={() => enter(true)}
      onBlur={(e) => {
        if (e.target === page.current)
          place.current = placeIn(page.current, range.current);
        if (inside(e.relatedTarget)) return;
        // Another program is in front, and they may go on right here.
        if (!document.hasFocus()) return leave();
        afterPress(() => {
          if (!whole.current || inside(document.activeElement)) return;
          // From here on it looks the way it arrives.
          draw(has.current ?? value);
          link(undefined);
          light("");
          enter(false);
        });
        leave();
      }}
    >
      <div
        ref={page}
        className="change-text mail-text mail-box"
        contentEditable
        suppressContentEditableWarning
        role="textbox"
        aria-multiline
        aria-label={name}
        aria-invalid={!!about || undefined}
        aria-describedby={about}
        dir="auto"
        data-empty={!value.trim() || undefined}
        data-placeholder="Write the email"
        onFocus={() => {
          document.execCommand("defaultParagraphSeparator", false, "div");
          // They came back with the keyboard, and go on where they were.
          if (place.current && !isPressed()) back();
          place.current = undefined;
        }}
        onPointerDown={() => history.pause()}
        onKeyDown={keys}
        onInput={(e) => {
          read(kindOf((e.nativeEvent as InputEvent).inputType));
          look();
        }}
        onPaste={paste}
        onDrop={(e) => e.preventDefault()}
      />
      {slot && createPortal(toolbar, slot)}
    </div>
  );
}
