import "./teach.css";
import {
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type KeyboardEvent,
} from "react";
import { ArrowDown, ArrowUp, Check, Plus, X } from "lucide-react";
import { safeTask } from "../controller/procedure-check.ts";
import { fieldName, named, outline, shift, unclear } from "./demonstration.ts";
import { inputs } from "./procedure.ts";

// Where a lesson is, on each of its screens.
export function Path({
  at,
  shown = true,
}: {
  at: "show" | "check" | "try";
  // Without a computer the steps are told instead.
  shown?: boolean;
}) {
  const stages = [
    ["show", shown ? "Show it" : "Describe it"],
    ["check", "Check the steps"],
    ["try", "Try it"],
  ].filter(([key]) => shown || key !== "check");
  const now = stages.findIndex(([key]) =>
    shown ? key === at : key === (at === "check" ? "show" : at),
  );
  return (
    <ol className="teach-path" aria-label="Teaching a task">
      {stages.map(([key, words], i) => (
        <li
          key={key}
          data-done={i < now || undefined}
          aria-current={i === now ? "step" : undefined}
        >
          <i aria-hidden="true">{i < now ? <Check /> : i + 1}</i>
          {words}
        </li>
      ))}
    </ol>
  );
}

// A step with its fields as words, not as code.
export function Words({ children: text }: { children: string }) {
  return text.split(/(\{\{\w+\}\})/).map((part, i) => {
    const [slot] = inputs(part);
    return slot ? <mark key={i}>{fieldName(slot)}</mark> : part;
  });
}

const secret = "This looks like a password or a key. Take it out.";
// A box that grows with its words.
function Grow({
  value,
  change,
  ...rest
}: {
  value: string;
  change: (value: string) => void;
} & Omit<ComponentProps<"textarea">, "value" | "onChange">) {
  return (
    <span className="teach-grow" data-value={value}>
      <textarea
        rows={1}
        autoComplete="off"
        {...rest}
        value={value}
        onChange={(e) => change(e.target.value)}
      />
    </span>
  );
}

function Row({
  row,
  index,
  number,
  last,
  flagged,
  change,
  move,
  below,
}: {
  row: string;
  index: number;
  number?: number;
  last: boolean;
  flagged: boolean;
  // Nothing removes the line. Several lines become several steps.
  change: (row?: string) => void;
  move: (by: number) => void;
  below: () => void;
}) {
  const [{ tag, words }] = outline(row);
  // What somebody is typing. An emptied line only goes once they leave it, and
  // a click keeps its own box while it gets a name.
  const [typing, type] = useState<{ words: string; click?: string }>();
  const click = typing ? typing.click : unclear(row) ? row : undefined;
  const value = typing?.words ?? (click ? "" : words);
  const fields = inputs(row);
  const which = number
    ? "step " + number
    : (tag ?? "line").toLowerCase() + " on line " + (index + 1);
  const put = (text: string) => (tag ? tag + ": " + text : text);
  return (
    <div
      className="teach-line"
      data-asks={!!click && !value.trim() ? true : undefined}
      data-flagged={flagged || undefined}
    >
      {tag && <b>{tag}</b>}
      {click && <b>{click.split(" ")[0]}</b>}
      <Grow
        aria-label={
          (click ? "What did you click? " : "") +
          which[0].toUpperCase() +
          which.slice(1)
        }
        placeholder={click ? "What was it?" : undefined}
        readOnly={tag === "Requires"}
        value={value}
        change={(next) => {
          type({ words: next, click });
          const said = next.replace(/\s*\n\s*/g, " ").trim();
          if (click) change(said ? named(click, said) : click);
          else if (next.trim())
            change(
              next
                .split("\n")
                .map((line, i) => (i ? line : put(line)))
                .join("\n"),
            );
        }}
        onBlur={() => {
          type(undefined);
          if (!value.trim() && !click) change();
        }}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
          e.preventDefault();
          if (value.trim()) below();
        }}
      />
      <span className="teach-line-tools">
        <button
          type="button"
          data-do="up"
          aria-label={"Move " + which + " up"}
          disabled={!index}
          onClick={() => move(-1)}
        >
          <ArrowUp />
        </button>
        <button
          type="button"
          data-do="down"
          aria-label={"Move " + which + " down"}
          disabled={last}
          onClick={() => move(1)}
        >
          <ArrowDown />
        </button>
        <button
          type="button"
          aria-label={"Remove " + which}
          onClick={() => change()}
        >
          <X />
        </button>
      </span>
      {!safeTask(row) ? (
        <small role="alert">{secret}</small>
      ) : flagged ? (
        <small>You marked this one while trying it.</small>
      ) : fields.length ? (
        <small>
          Asks for {fields.map(fieldName).join(" and ")} each time. If it’s
          always the same, write the words here instead.
        </small>
      ) : null}
    </div>
  );
}

// The same lines that are saved, one box for each.
export function StepList({
  name,
  steps,
  change,
  flagged = [],
  next,
  write,
}: {
  name: string;
  steps: string;
  change: (steps: string) => void;
  // Lines that didn't fit when the task was tried.
  flagged?: string[];
  // What is in the box at the end and not a step yet.
  next: string;
  write: (words: string) => void;
}) {
  const rows = steps ? steps.split("\n") : [];
  const lines = outline(steps);
  const filled = rows.flatMap((row, i) => (row.trim() ? [i] : []));
  const [between, open] = useState<number>();
  const [gone, undo] = useState<{ before: string; after: string }>();
  const list = useRef<HTMLDivElement>(null);
  // Where the keyboard goes once a line has moved or was added.
  const [follow, go] = useState<{ line: number; part: string }>();
  useEffect(() => {
    if (!follow) return;
    const line = list.current?.querySelector(`[data-line="${follow.line}"]`);
    const part =
      line?.querySelector<HTMLElement>(follow.part + ":enabled") ??
      line?.querySelector<HTMLElement>("textarea");
    part?.focus();
    go(undefined);
  }, [follow]);
  function put(at: number, count: number, ...with_: string[]) {
    const all = [...rows];
    all.splice(at, count, ...with_);
    return all.join("\n");
  }
  function insert(at: number, words: string) {
    const added = words.split("\n").filter((w) => w.trim());
    if (!added.length) return;
    change(put(at, 0, ...added));
    return at + added.length;
  }
  return (
    <div className="teach-list" ref={list}>
      {!!filled.length && (
        <ol aria-label="Steps of this task">
          {filled.map((i, at) => (
            <li
              key={i}
              data-line={i}
              data-part={(lines[i].tag && !lines[i].number) || undefined}
            >
              <span aria-hidden="true">{lines[i].number}</span>
              <Row
                row={rows[i]}
                index={i}
                number={lines[i].number}
                last={at === filled.length - 1}
                flagged={flagged.includes(rows[i])}
                change={(row) => {
                  const after = put(i, 1, ...(row === undefined ? [] : [row]));
                  if (row === undefined) undo({ before: steps, after });
                  change(after);
                }}
                move={(by) => {
                  // Past the next line that says something.
                  const to = filled[at + by];
                  change(shift(rows, i, to - i).join("\n"));
                  go({
                    line: to,
                    part: `[data-do="${by < 0 ? "up" : "down"}"]`,
                  });
                }}
                below={() => open(i + 1)}
              />
              {between === i + 1 && (
                <Between
                  add={(words, more) => {
                    const to = insert(i + 1, words);
                    open(more ? to : undefined);
                  }}
                />
              )}
            </li>
          ))}
        </ol>
      )}
      {/* Only while nothing else has changed since. */}
      {gone?.after === steps && (
        <div className="teach-undo" role="status">
          <small>Removed.</small>
          <button type="button" onClick={() => change(gone.before)}>
            Undo
          </button>
        </div>
      )}
      <div className="teach-next">
        <Grow
          aria-label="Add a step"
          placeholder={
            filled.length
              ? "What happens next?"
              : "What does " + name + " do first?"
          }
          value={next}
          change={(words) => {
            // A pasted list is a list.
            if (/\n./.test(words.trim())) {
              insert(rows.length, words);
              write("");
            } else write(words);
          }}
          onKeyDown={(e: KeyboardEvent) => {
            if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
            e.preventDefault();
            insert(rows.length, next);
            write("");
          }}
        />
        <button
          type="button"
          disabled={!next.trim()}
          onClick={() => {
            insert(rows.length, next);
            write("");
          }}
        >
          <Plus />
          Add
        </button>
      </div>
      {!safeTask(next) && <small role="alert">{secret}</small>}
    </div>
  );
}
function Between({ add }: { add: (words: string, more: boolean) => void }) {
  const [words, type] = useState("");
  const done = useRef(false);
  return (
    <div className="teach-line">
      <Grow
        autoFocus
        aria-label="New step"
        placeholder="New step"
        value={words}
        change={type}
        onBlur={() => done.current || add(words, false)}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
          e.preventDefault();
          done.current = !!words.trim();
          add(words, true);
          type("");
        }}
      />
    </div>
  );
}
