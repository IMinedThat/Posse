import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import {
  AppWindow,
  ArrowUp,
  Eraser,
  ImagePlus,
  LoaderCircle,
  Mic,
  Monitor,
  RefreshCw,
  Undo2,
  X,
} from "lucide-react";
import { useEscape } from "./escape.ts";
import { beside, goes, type Edges, type Place } from "./point-place.ts";
import { refusal, type Room } from "./point-mac.ts";
import {
  PointReply,
  progress,
  unanswered,
  waiting,
  type Asked,
  type Turn,
} from "./point-reply.tsx";
import { PointRest, seen } from "./point-rest.tsx";
import { useSpokenQuestion } from "./point-voice.ts";
import { PointStage, type Tool } from "./point-stage.tsx";
import {
  everything,
  isArea,
  longestQuestion,
  picture,
  wording,
  type Area,
  type Mark,
} from "./point.ts";
import {
  botScreen,
  botScreenNow,
  canShare,
  discard,
  looksLikePicture,
  sharedScreen,
  upload,
} from "./point-sources.ts";
import "./point-chat.css";

export type PointChatProps = {
  bot: string;
  name: string;
  // The bot has a computer of its own to look at.
  computer: boolean;
  previews?: boolean;
  // A model on this Mac only reads the words in a picture.
  local: boolean;
  listens: boolean;
  // Why nothing can be sent right now.
  blocked?: string;
  remaining?: number;
  full?: boolean;
  billed?: boolean;
  // The messages of this chat. With them the answer shows up beside what it is
  // about, and more can be asked. Without them the window closes after Ask.
  turns?: readonly Turn[];
  // Ends the answer that is being written.
  stop?: () => void;
  // The bot's own color.
  color?: string;
  // Sends one message with files that were already uploaded.
  ask: (id: string, text: string, files: string[]) => Promise<boolean>;
  // Puts both into the message box instead.
  add: (file: File, question: string) => void;
  close: () => void;
};
// The screen itself instead of a picture: it is clear until someone points, and
// only then a picture is taken.
export type Screen = {
  still: () => Promise<string>;
  // Password fields on it.
  secrets: (area: Area) => Promise<Area[]>;
  room: (room: Room) => Promise<void>;
};
type Origin = "computer" | "screen" | "picture";
type Shown = { source: string; mark: Mark; covers: Area[]; whole: boolean };
type Attempt = {
  id: string;
  text: string;
  file?: File;
  upload?: string;
  // The message may be on its way, so its picture has to stay.
  posted?: boolean;
};
// The question keeps off the edges of the screen, the menu bar and the Dock.
const margin = 16;
const usual: Edges = { top: 40, right: 0, bottom: 84, left: 0 };
const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const same = (a: Shown | undefined, b: Shown) =>
  !!a &&
  a.source === b.source &&
  a.mark === b.mark &&
  a.covers === b.covers &&
  a.whole === b.whole;
const mac = () => /Mac/.test(navigator.platform);
const clock = () =>
  new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
// Words that were typed and never sent, until Posse is closed. Pictures are not
// kept: they are gone with the window.
export const kept = new Map<string, string>();

// Point at something in a still picture and ask about it right there. The
// picture stays in this window until someone presses Ask or Add to message.
export function PointPicture({
  bot,
  name,
  computer,
  previews = true,
  remaining = 4000,
  local,
  listens,
  blocked,
  full,
  billed,
  turns,
  stop,
  ask,
  add,
  close,
  screen,
  edges,
  words: outside,
  pick: back,
  other,
  refused,
}: PointChatProps & {
  screen?: Screen;
  // What the menu bar and the Dock take of the screen.
  edges?: Edges;
  // Keeps the words where they outlive this page.
  words?: { first: string; keep: (words: string) => void };
  // Picks something for the message instead.
  pick?: () => void;
  other?: () => void;
  // Shows what to do when macOS gives no picture.
  refused?: () => void;
}) {
  const [source, show] = useState("");
  const [origin, from] = useState<Origin>("computer");
  const [taken, stamp] = useState("");
  const [opening, wait] = useState<"" | "now" | Origin>(
    computer && previews ? "now" : "",
  );
  const [error, fail] = useState("");
  const [over, drop] = useState(false);
  const image = useRef<HTMLImageElement>(null),
    chooser = useRef<HTMLInputElement>(null),
    view = useRef<HTMLDivElement>(null),
    box = useRef<HTMLFormElement>(null),
    field = useRef<HTMLTextAreaElement>(null);
  const [ready, load] = useState(false);
  const [tool, pick] = useState<Tool>("mark");
  const [mark, setMark] = useState<Mark>();
  const [covers, setCovers] = useState<Area[]>([]);
  // Password fields. They are painted over and stay that way.
  const [hidden, keepOut] = useState<Area[]>([]);
  const [whole, include] = useState(false);
  const [drawing, draw] = useState(false);
  const [question, write] = useState(
    () => outside?.first ?? kept.get(bot) ?? "",
  );
  const [result, prepare] = useState<{ file: File; look: string }>();
  const [closer, enlarge] = useState(false);
  const [sending, send] = useState(false);
  // Everything that was asked here, with what it was about.
  const [exchanges, exchange] = useState<(Asked & { shown: Shown })[]>([]);
  const asked = exchanges.at(-1);
  // One try is one message, also when it is pressed again after a failure.
  // Other words are another message, and another picture another upload.
  const attempt = useRef<Attempt>(undefined);
  // Nothing has been taken yet: this is the live screen.
  const live = !!screen && !source;
  const [resting, rest] = useState(false);
  // On the screen everything comes up once the layer is there.
  const [up, rise] = useState(!screen);
  const alive = useRef(true),
    taking = useRef(0),
    working = useRef(false),
    opened = useRef<AbortController>(undefined);
  const voice = useSpokenQuestion(bot, (words) =>
    write((old) =>
      [old.trimEnd(), words]
        .filter(Boolean)
        .join(" ")
        .slice(0, longestQuestion),
    ),
  );
  // What is left when the window closes, unless it was sent or passed on.
  const words = useRef(question),
    used = useRef(false);
  words.current = question;
  useEffect(() => outside?.keep(question), [question]);
  function forget() {
    const last = attempt.current;
    attempt.current = undefined;
    if (last?.upload && !last.posted) discard(bot, last.upload);
  }
  // A picture from a file is only borrowed from the disk while it is shown.
  const borrowed = useRef("");
  function replace(next: string) {
    if (borrowed.current) URL.revokeObjectURL(borrowed.current);
    borrowed.current = next.startsWith("blob:") ? next : "";
    load(false);
    setMark(undefined);
    setCovers([]);
    keepOut([]);
    include(false);
    enlarge(false);
    draw(false);
    pick("mark");
    stamp(clock());
    show(next);
  }
  async function take(
    what: "now" | Origin,
    get: (s: AbortSignal) => Promise<string>,
  ) {
    opened.current?.abort();
    const mine = (opened.current = new AbortController());
    wait(what);
    fail("");
    try {
      const next = await get(mine.signal);
      if (!alive.current || mine.signal.aborted || !next) return;
      from(what === "now" ? "computer" : what);
      replace(next);
    } catch (e) {
      // Nobody asked for the first look, so nobody hears that it failed.
      if (alive.current && !mine.signal.aborted && what !== "now")
        fail((e as Error).message);
    } finally {
      if (alive.current && opened.current === mine) wait("");
    }
  }
  const look = () => take("computer", (signal) => botScreen(bot, signal));
  useEffect(() => {
    alive.current = true;
    // The bot's own computer is what most questions are about.
    if (screen) come();
    else if (computer && previews)
      void take("now", (signal) => botScreenNow(bot, signal));
    return () => {
      alive.current = false;
      opened.current?.abort();
      if (borrowed.current) URL.revokeObjectURL(borrowed.current);
      forget();
      if (!used.current && words.current.trim()) kept.set(bot, words.current);
      else {
        kept.delete(bot);
        outside?.keep("");
      }
    };
  }, []);
  function use(files?: FileList | null) {
    const file = [...(files ?? [])].find(looksLikePicture);
    if (!file) {
      if (files?.length) fail("Choose a picture, such as a PNG or JPEG.");
      return !!files?.length;
    }
    opened.current?.abort();
    wait("");
    fail("");
    from("picture");
    replace(URL.createObjectURL(file));
    return true;
  }
  const paste = useRef(use);
  paste.current = use;
  useEffect(() => {
    if (source || screen) return;
    const pasted = (e: ClipboardEvent) => {
      if (paste.current(e.clipboardData?.files)) e.preventDefault();
    };
    document.addEventListener("paste", pasted);
    return () => document.removeEventListener("paste", pasted);
  }, [source]);
  // Escape takes back one thing at a time: listening, the mark, the window.
  // Inside Posse the window closes by itself. On the screen this does it.
  useEscape(!!screen, close);
  useEscape(!sending && (voice.on || closer || !!mark), () =>
    voice.on ? voice.cancel() : closer ? enlarge(false) : unmark(),
  );
  const stage = () =>
    view.current?.querySelector<HTMLElement>(".point-stage") ?? undefined;
  function come() {
    void screen!.room("screen").then(
      () => {
        if (!alive.current) return;
        rise(true);
        stage()?.focus({ preventScroll: true });
      },
      () => alive.current && close(),
    );
  }
  // One picture of the screen for what was just pointed at. From here on it
  // stands still, so what is seen is what is sent.
  async function freeze() {
    const mine = ++taking.current;
    fail("");
    try {
      const [next, secret] = await Promise.all([
        screen!.still(),
        screen!.secrets(everything),
      ]);
      if (!alive.current || taking.current !== mine) return;
      from("screen");
      size(innerWidth + "x" + innerHeight);
      load(false);
      keepOut(secret);
      show(next);
      await screen!.room("still");
    } catch (e) {
      if (!alive.current || taking.current !== mine) return;
      thaw();
      fail(
        typeof e === "string" ? e : "Couldn’t take a picture of your screen.",
      );
    }
  }
  // The live screen again, without anything that was drawn on the picture.
  function thaw(room: Room = "screen") {
    taking.current++;
    replace("");
    void screen!.room(room).catch(() => {});
  }
  // A still only fits the screen it was taken of. When that one is unplugged or
  // changes its size, the mark would lie over something else.
  const [sized, size] = useState("");
  const moved = useRef(() => {});
  moved.current = () => {
    if (!source || sending || sized === innerWidth + "x" + innerHeight) return;
    voice.cancel();
    thaw();
    fail("The screen changed. Point again.");
  };
  useEffect(() => {
    if (!screen) return;
    const changed = () => moved.current();
    window.addEventListener("resize", changed);
    return () => window.removeEventListener("resize", changed);
  }, []);
  // One that changed while the question was on its way is looked at after that.
  useEffect(() => {
    if (screen && !sending) moved.current();
  }, [sending]);
  function unmark() {
    if (screen) thaw();
    setMark(undefined);
    stage()?.focus({ preventScroll: true });
  }
  const shown: Shown | undefined = mark && { source, mark, covers, whole };
  useEffect(() => {
    forget();
    prepare(undefined);
    if (!ready || !mark || !image.current) return;
    let current = true,
      address = "";
    // Holding an arrow key would otherwise draw every step.
    const timer = setTimeout(() => {
      picture(image.current!, mark, [...hidden, ...covers], whole).then(
        (file) => {
          if (!current) return;
          address = URL.createObjectURL(file);
          prepare({ file, look: address });
        },
        () => current && fail("Couldn’t prepare this picture. Try another."),
      );
    }, 90);
    return () => {
      current = false;
      clearTimeout(timer);
      if (address) URL.revokeObjectURL(address);
    };
  }, [ready, mark, covers, hidden, whole]);

  // The question moves to what was marked. It is measured, since its height
  // follows the words in it.
  const [spot, place] = useState<Place>();
  const last = useRef<{ mark?: Mark; spot?: Place }>({});
  useLayoutEffect(() => {
    if (!screen && (!source || !ready)) return place(undefined);
    const measure = () => {
      const room = view.current,
        form = box.current,
        shot = stage();
      if (!room || !form || !shot) return;
      const about = tool === "mark" ? mark : undefined;
      const free = edges ?? usual;
      const next = beside(
        about,
        {
          x: shot.offsetLeft,
          y: shot.offsetTop,
          w: shot.offsetWidth,
          h: shot.offsetHeight,
        },
        { w: form.offsetWidth, h: form.offsetHeight },
        { w: room.clientWidth, h: room.clientHeight },
        {
          edges: screen && {
            top: free.top + margin,
            right: free.right + margin,
            bottom: free.bottom + margin,
            left: free.left + margin,
          },
          // Another mark is another place to look at.
          before:
            last.current.mark === about ? last.current.spot?.side : undefined,
        },
      );
      const { spot: from, mark: old } = last.current;
      last.current = { mark: about, spot: next };
      // It glides to another mark, and lets every press through on the way. It
      // never moves by itself while someone reads or types.
      if (
        from &&
        old !== about &&
        !still() &&
        getComputedStyle(form).position === "absolute"
      ) {
        const { pointerEvents } = form.style;
        if (!pointerEvents) form.style.pointerEvents = "none";
        const glide = form.animate(
          [from, next].map((p) => ({
            transform: `translate(${p.x}px,${p.y}px)`,
          })),
          { duration: 170, easing: "cubic-bezier(.2,.8,.2,1)" },
        );
        glide.onfinish = glide.oncancel = () => (form.style.pointerEvents = "");
      }
      place((old) =>
        old?.x === next.x && old.y === next.y && old.side === next.side
          ? old
          : next,
      );
    };
    measure();
    const watch = new ResizeObserver(measure);
    for (const part of [view.current, box.current, stage()])
      if (part) watch.observe(part);
    return () => watch.disconnect();
  }, [source, mark, tool, ready, resting, edges]);

  const turn = asked && turns?.find((t) => t.id === asked.id);
  const answering = !!asked && waiting(turn);
  // The bot already has this picture, so a follow-up is only words. After a
  // failure nobody knows whether it ever saw it.
  const known =
    !!shown && !!asked && same(asked.shown, shown) && !unanswered(turn);
  const canAsk =
    !!mark &&
    !!ready &&
    !sending &&
    !blocked &&
    !answering &&
    !voice.on &&
    (known ? !!question.trim() : !!result);
  async function submit() {
    // Enter ends the listening first, so nobody sends words they haven't seen.
    if (voice.state === "writing") return;
    if (voice.on) return voice.toggle();
    if (voice.unread()) return;
    if (!canAsk || !shown || working.current) return;
    working.current = true;
    send(true);
    fail("");
    let now: Attempt | undefined;
    try {
      const text = known
        ? question.trim()
        : wording(question, shown.mark, shown.whole);
      now = attempt.current ?? {
        id: crypto.randomUUID(),
        text,
        file: known ? undefined : result!.file,
      };
      if (now.text !== text) {
        now.id = crypto.randomUUID();
        now.text = text;
      }
      attempt.current = now;
      if (now.file && !now.upload) {
        const id = await upload(bot, now.file);
        // The window closed on the way. Nothing was asked.
        if (!alive.current || attempt.current !== now) return discard(bot, id);
        now.upload = id;
      }
      now.posted = true;
      const sent = await ask(now.id, text, now.upload ? [now.upload] : []);
      if (sent) {
        attempt.current = undefined;
        if (!alive.current) return void kept.delete(bot);
        if (!turns) {
          used.current = true;
          return close();
        }
        write("");
        enlarge(false);
        voice.seen();
        const { id } = now;
        exchange((old) => [
          ...old,
          { id, question: question.trim() || "What is this?", shown },
        ]);
      } else {
        now.posted = false;
        if (alive.current)
          fail(
            "Couldn’t confirm delivery. Check the chat before trying again.",
          );
      }
    } catch (e) {
      if (now) now.posted = false;
      if (alive.current)
        fail(
          e instanceof TypeError
            ? "Posse isn’t answering. Your question is still here."
            : (e as Error).message,
        );
    } finally {
      working.current = false;
      if (alive.current) send(false);
    }
  }
  // The Mac is free meanwhile, also while an answer is on its way.
  function away() {
    voice.cancel();
    thaw("bar");
    rest(true);
  }
  if (resting)
    return (
      <PointRest
        label={asked ? "Go back" : undefined}
        close={close}
        back={() => {
          rest(false);
          rise(false);
          come();
        }}
      >
        {asked ? progress(name, turn) : "Get your screen ready first."}
      </PointRest>
    );
  if (!source && !screen)
    return (
      <div
        className="point-chat"
        data-first={opening === "now" || undefined}
        data-over={over || undefined}
        onDragOver={(e) => {
          if (![...e.dataTransfer.types].includes("Files")) return;
          e.preventDefault();
          drop(true);
        }}
        onDragLeave={() => drop(false)}
        onDrop={(e) => {
          drop(false);
          if (!e.dataTransfer.files.length) return;
          e.preventDefault();
          use(e.dataTransfer.files);
        }}
      >
        <p className="point-lead">
          What should {name} look at? Nothing is sent until you ask.
        </p>
        <div className="point-sources">
          {computer && (
            <button
              type="button"
              disabled={opening === "computer" || opening === "screen"}
              onClick={look}
            >
              {opening === "computer" ? (
                <LoaderCircle className="point-spin" />
              ) : (
                <Monitor />
              )}
              <span>
                <b>{name}’s computer</b>
                <small>
                  {opening === "computer"
                    ? "Getting its screen. Starting can take a minute."
                    : "Starts it if it’s off, and takes one still"}
                </small>
              </span>
            </button>
          )}
          {canShare() && (
            <button
              type="button"
              disabled={opening === "computer" || opening === "screen"}
              onClick={() => take("screen", sharedScreen)}
            >
              {opening === "screen" ? (
                <LoaderCircle className="point-spin" />
              ) : (
                <AppWindow />
              )}
              <span>
                <b>A window or screen</b>
                <small>
                  You choose which one. Sharing ends after one still.
                </small>
              </span>
            </button>
          )}
          <button type="button" onClick={() => chooser.current?.click()}>
            <ImagePlus />
            <span>
              <b>A picture</b>
              <small>
                {mac()
                  ? "Choose, drop or paste one. ⌃⇧⌘4 copies part of your screen."
                  : "Choose, drop or paste one"}
              </small>
            </span>
          </button>
          <input
            ref={chooser}
            hidden
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif,image/heic,image/tiff"
            onChange={(e) => {
              use(e.target.files);
              e.target.value = "";
            }}
          />
        </div>
        {opening === "computer" && (
          <button
            type="button"
            className="point-quiet"
            onClick={() => {
              opened.current?.abort();
              wait("");
            }}
          >
            Stop waiting
          </button>
        )}
        {error && <small role="alert">{error}</small>}
      </div>
    );
  const areaMarked = mark && isArea(mark) ? mark : undefined;
  const all = areaMarked?.w === 1 && areaMarked.h === 1;
  const tooLong = !!mark && wording(question, mark, whole).length > remaining;
  const natural = image.current;
  const bright =
    mark && ready && natural
      ? goes(mark, natural.naturalWidth, natural.naturalHeight, whole)
      : undefined;
  const held = sending || voice.on;
  const everywhere = all || whole;
  const thing = screen ? "screen" : "picture";
  const consent = (
    <small className="point-consent">
      {tool === "cover"
        ? "Drag over anything private. It’s painted over in the picture itself."
        : !mark
          ? screen
            ? "Click anything or drag around it. Your apps don’t notice, and nothing is sent until you ask."
            : "Click a spot or drag around something. This is a still, so nothing on it is pressed."
          : known
            ? `${name} already has this part. Only your words are sent now.`
            : `${
                everywhere
                  ? screen
                    ? "This whole screen"
                    : "The whole picture"
                  : "Only the bright part"
              } ${
                local
                  ? `is read on this Mac, and ${name} gets the words found in it.`
                  : `goes to ${name}’s AI service, with your question and this chat.`
              }`}
      {billed && mark && " Your API provider bills for it."}
    </small>
  );
  const cover = (
    <button
      type="button"
      aria-label="Hide something private"
      title="Hide something private"
      aria-pressed={tool === "cover"}
      disabled={sending}
      onClick={() => pick(tool === "cover" ? "mark" : "cover")}
    >
      <Eraser />
    </button>
  );
  const uncover = covers.length > 0 && (
    <button
      type="button"
      aria-label="Undo hiding"
      title="Undo hiding"
      disabled={sending}
      onClick={() => setCovers(covers.slice(0, -1))}
    >
      <Undo2 />
    </button>
  );
  return (
    <div
      className={"point-chat point-open" + (screen ? " point-screen" : "")}
      data-up={up || undefined}
      data-soft={seen() || undefined}
    >
      {!screen && (
        <div className="point-tools" role="toolbar" aria-label="Picture">
          <span className="point-what">
            <b>
              {origin === "computer"
                ? name + "’s computer"
                : origin === "screen"
                  ? "Your window or screen"
                  : "Your picture"}
            </b>
            {origin !== "picture" && <small>Still from {taken}</small>}
          </span>
          {origin === "computer" && (
            <button
              type="button"
              aria-label="Take a new still"
              title="Take a new still"
              disabled={held || !!opening}
              onClick={look}
            >
              <RefreshCw
                className={opening === "computer" ? "point-spin" : undefined}
              />
            </button>
          )}
          {cover}
          {uncover}
          <button
            type="button"
            aria-label="Look at something else"
            title="Look at something else"
            disabled={held}
            onClick={() => {
              opened.current?.abort();
              wait("");
              fail("");
              replace("");
            }}
          >
            <ImagePlus />
          </button>
        </div>
      )}
      <div
        ref={view}
        className="point-view"
        data-drawing={drawing || undefined}
      >
        <PointStage
          source={source}
          image={image}
          tool={tool}
          mark={mark}
          covers={[...hidden, ...covers]}
          bright={bright}
          scope={
            known
              ? `${name} has this`
              : `${name} gets ${everywhere ? "the whole " + thing : "only this part"}`
          }
          pressed={(on) => {
            // This screen it is, wherever the pointer goes from here.
            if (live && !mark)
              void screen!.room(on ? "still" : "screen").catch(() => {});
          }}
          drawing={draw}
          write={() => field.current?.focus({ preventScroll: true })}
          setMark={(next, byHand) => {
            if (sending) return;
            setMark(next);
            if (live && !mark) void freeze();
            if (byHand) field.current?.focus({ preventScroll: true });
          }}
          cover={(area) => !sending && setCovers((old) => [...old, area])}
          loaded={() => {
            load(true);
            // Arrows point and letters ask, without reaching for the mouse.
            if (!box.current?.contains(document.activeElement))
              stage()?.focus({ preventScroll: true });
          }}
          failed={() => {
            if (screen) {
              thaw();
              return fail("Couldn’t take a picture of your screen. Try again.");
            }
            replace("");
            fail("This picture can’t be opened. Choose a PNG or JPEG.");
          }}
        />
        <form
          ref={box}
          className="point-ask"
          data-placed={!!spot}
          style={
            {
              "--x": (spot?.x ?? 0) + "px",
              "--y": (spot?.y ?? 0) + "px",
            } as CSSProperties
          }
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          {asked && (
            <PointReply
              name={name}
              asked={exchanges}
              turns={turns}
              stop={stop}
              again={(text) => {
                write(text);
                field.current?.focus({ preventScroll: true });
              }}
              close={close}
            />
          )}
          {screen && (
            <button
              type="button"
              className="point-shut"
              aria-label="Stop pointing"
              title="Stop pointing"
              onClick={close}
            >
              <X />
            </button>
          )}
          {closer && result && !known && (
            <img
              className="point-closer"
              src={result.look}
              alt={"What " + name + " gets"}
            />
          )}
          <div
            className="point-question"
            data-listening={voice.state === "listening" || undefined}
          >
            {mark && !known && (
              <button
                type="button"
                className="point-thumb"
                aria-label={
                  closer ? "Close the preview" : "See what goes along"
                }
                title={closer ? "Close the preview" : "See what goes along"}
                aria-expanded={closer}
                disabled={!result}
                onClick={() => enlarge(!closer)}
              >
                {result ? (
                  <img src={result.look} alt="" />
                ) : (
                  <LoaderCircle className="point-spin" />
                )}
              </button>
            )}
            <textarea
              ref={field}
              aria-label={"Question for " + name}
              rows={1}
              maxLength={longestQuestion}
              placeholder={
                known
                  ? "Ask more, or point again"
                  : mark
                    ? "What is this?"
                    : "Point at something, then ask"
              }
              value={question}
              readOnly={sending}
              onChange={(e) => {
                voice.seen();
                write(e.target.value);
              }}
              onKeyDown={(e) => {
                if (
                  e.key !== "Enter" ||
                  e.shiftKey ||
                  e.altKey ||
                  e.repeat ||
                  e.nativeEvent.isComposing
                )
                  return;
                e.preventDefault();
                void submit();
              }}
            />
            {listens && (
              <button
                type="button"
                ref={voice.button}
                className="point-mic"
                aria-label={voice.on ? "Stop voice typing" : "Ask by voice"}
                title={voice.on ? "Stop" : "Ask by voice"}
                aria-pressed={voice.on}
                disabled={sending || voice.state === "writing"}
                onClick={() => {
                  // The words are read and corrected in the box.
                  field.current?.focus({ preventScroll: true });
                  voice.toggle();
                }}
              >
                <Mic />
              </button>
            )}
            <button
              className="white point-send"
              aria-label={"Ask " + name}
              title={"Ask " + name}
              disabled={!canAsk}
            >
              {sending ? <LoaderCircle className="point-spin" /> : <ArrowUp />}
            </button>
          </div>
          {mark ? (
            known ? (
              screen && (
                <div className="point-more">
                  <button type="button" disabled={held} onClick={unmark}>
                    Point at something else
                  </button>
                  <button type="button" disabled={held} onClick={away}>
                    Use my Mac
                  </button>
                </div>
              )
            ) : (
              <div className="point-more">
                {!all && (
                  <span
                    className="point-scope"
                    role="group"
                    aria-label={"What " + name + " gets"}
                  >
                    {[false, true].map((every) => (
                      <button
                        key={String(every)}
                        type="button"
                        aria-pressed={whole === every}
                        disabled={sending}
                        onClick={() => include(every)}
                      >
                        {every ? "Whole " + thing : "Only this part"}
                      </button>
                    ))}
                  </span>
                )}
                <button
                  type="button"
                  disabled={!result || held || full || tooLong}
                  onClick={() => {
                    if (!result) return;
                    used.current = true;
                    // It leaves this window without its preview.
                    add(result.file, wording(question, mark, whole));
                  }}
                >
                  Add to message
                </button>
                {screen && ready && cover}
                {screen && uncover}
              </div>
            )
          ) : (
            <div className="point-more">
              <button
                type="button"
                disabled={sending}
                onClick={() => {
                  pick("mark");
                  setMark(everything);
                  if (live) void freeze();
                  field.current?.focus({ preventScroll: true });
                }}
              >
                {screen
                  ? "Ask about the whole screen"
                  : "Ask about the whole picture"}
              </button>
              {live && (
                <>
                  <button
                    type="button"
                    title="Open or move something before you point"
                    onClick={away}
                  >
                    Use my Mac first
                  </button>
                  {back && (
                    <button type="button" onClick={back}>
                      Add to message
                    </button>
                  )}
                  {other && (
                    <button type="button" onClick={other}>
                      Use a picture
                    </button>
                  )}
                </>
              )}
            </div>
          )}
          {(voice.on || voice.fresh) && (
            <small role="status">
              {voice.state === "opening"
                ? "Turning on the microphone…"
                : voice.state === "listening"
                  ? "Listening. Return stops, and nothing is sent yet."
                  : voice.state === "writing"
                    ? "Writing down your last words…"
                    : "Check the words, then press Return to ask."}
            </small>
          )}
          {voice.problem && <small role="alert">{voice.problem}</small>}
          {(full || tooLong) && mark && !known && (
            <small>There’s no room for this in your message right now.</small>
          )}
          {blocked && !answering && !sending && (
            <small role="status">{blocked}</small>
          )}
          {error && <small role="alert">{error}</small>}
          {refused && refusal(error) && (
            <div className="point-more">
              <button type="button" onClick={refused}>
                See what to do
              </button>
            </div>
          )}
          {screen && consent}
        </form>
      </div>
      {!screen && consent}
    </div>
  );
}
