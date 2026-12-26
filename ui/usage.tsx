import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent,
} from "react";
import { ChevronLeft, ChevronRight, RotateCw } from "lucide-react";
import {
  amount,
  bands,
  calendar,
  coverage,
  display,
  edges,
  groups,
  metrics,
  remembered,
  series,
  tickLabel,
  ticks,
  windows,
  type Band,
  type Group,
  type Metric,
  type Row,
  type Span,
  type Total,
} from "./usage-data.ts";
import "./usage.css";

type Request = (
  route: string,
  bot: string,
  input: object,
) => Promise<{ rows: Row[] }>;
type Range = ReturnType<typeof calendar>;
type Answer = {
  query: object;
  range: Range;
  span: Span;
  all: boolean;
  time: number;
  rows?: Row[];
};
type Shown = Answer & { rows: Row[] };
const main = ["Source", "Bot", "Routine"] as const;
type Main = (typeof main)[number];
const label = (m: Metric) => (m === "API cost" ? "Est. API cost" : m);

// First one number and one graph that anyone can read. What it was made of,
// other periods, tokens and cost follow below.
export function UsageHistory({
  initialAll = false,
  bot,
  request,
}: {
  bot: string;
  initialAll?: boolean;
  request: Request;
}) {
  const [span, period] = useState<Span>("Week"),
    [anchor, go] = useState(Date.now),
    [group, split] = useState<Main>("Source"),
    [all, scope] = useState(initialAll),
    [metric, measure] = useState<Metric>("Runs"),
    [version, reload] = useState(0);
  const colors = useRef<Partial<Record<Group, Map<string, number>>>>({});
  const range = useMemo(() => calendar(span, anchor), [span, anchor]);
  const query = useMemo(
    () => ({ op: "usageHistory", all, edges: range.edges }),
    [all, range, version],
  );
  const [result, set] = useState<Answer>();
  useEffect(() => {
    let current = true;
    const answer = (rows?: Row[]) => {
      if (current) set({ query, range, span, all, time: Date.now(), rows });
    };
    request("preferences", bot, query).then(
      (r) => answer(r.rows),
      () => answer(),
    );
    return () => {
      current = false;
    };
  }, [query, bot, request]);
  // The last answer stays up, faded, until the next one is here.
  const waiting = result?.query !== query;
  const shown = result?.rows ? { ...result, rows: result.rows } : undefined;
  const refresh = () => reload((v) => v + 1);
  const today = Date.now();
  return (
    <section className="usage" aria-label="Run history" aria-busy={waiting}>
      {shown ? (
        <Overview
          shown={shown}
          group={group}
          split={(g) => {
            split(g);
            // One bot has nothing to compare. The line under the number says
            // what is counted.
            if (g === "Bot") scope(true);
          }}
          metric={metric}
          colors={(colors.current[group] ??= remembered(group))}
        />
      ) : (
        <div className="usage-overview">
          <div className="usage-empty" role="status">
            {waiting ? (
              "Loading usage…"
            ) : (
              <>
                Couldn’t load usage.
                <button onClick={refresh}>Try again</button>
              </>
            )}
          </div>
        </div>
      )}
      <header className="usage-heading">
        <h4>Details</h4>
        <select
          aria-label="Usage scope"
          value={all ? "all" : "one"}
          onChange={(e) => scope(e.target.value === "all")}
        >
          <option value="one">This bot</option>
          <option value="all">All bots</option>
        </select>
      </header>
      <div className="usage-when">
        <div className="usage-segments" role="group" aria-label="Period">
          {windows.map((w) => (
            <button key={w} aria-pressed={span === w} onClick={() => period(w)}>
              {w}
            </button>
          ))}
        </div>
        <div className="usage-dates">
          {!within(range, today) && (
            <button onClick={() => go(Date.now())}>Today</button>
          )}
          <button
            className="usage-step"
            aria-label={"Previous " + span.toLowerCase()}
            onClick={() => go(calendar(span, anchor, -1).edges[0])}
          >
            <ChevronLeft />
          </button>
          <strong aria-live="polite">{range.title}</strong>
          <button
            className="usage-step"
            aria-label={"Next " + span.toLowerCase()}
            disabled={range.edges.at(-1)! > today}
            onClick={() => go(calendar(span, anchor, 1).edges[0])}
          >
            <ChevronRight />
          </button>
        </div>
      </div>
      {shown && (
        <Specifics
          shown={shown}
          metric={metric}
          measure={measure}
          refresh={refresh}
        />
      )}
    </section>
  );
}
const within = (range: Range, time: number) =>
  time >= range.edges[0] && time < range.edges.at(-1)!;

// What is missing from a number.
function missing(total: Total, metric: Metric) {
  const [known, count] = coverage(total, metric);
  if (known === count) return;
  return (
    (known ? "* " : "") +
    (count - known).toLocaleString() +
    " of " +
    count.toLocaleString() +
    (metric === "Tokens"
      ? " runs didn’t report tokens"
      : " API runs have no price or token count")
  );
}

function Overview({
  shown: { rows, range, span, all },
  group,
  split,
  metric,
  colors,
}: {
  shown: Shown;
  group: Main;
  split: (group: Main) => void;
  metric: Metric;
  colors: Map<string, number>;
}) {
  const { total, list } = useMemo(
    () => series(rows, range.labels.length, group),
    [rows, range, group],
  );
  const stack = useMemo(
    () => bands(list, metric, colors),
    [list, metric, colors],
  );
  const [over, point] = useState<string>(),
    [kept, keep] = useState<string>();
  const lit = [over, kept].find((id) => stack.some((s) => s.id === id));
  const gap = missing(total.sum, metric);
  const what =
    metric === "API cost"
      ? "estimated API cost"
      : metric === "Runs" && total.sum.runs === 1
        ? "run"
        : metric.toLowerCase();
  const when = !within(range, Date.now())
    ? " · " + range.title
    : span === "Day"
      ? " today"
      : " this " + span.toLowerCase();
  return (
    <div className="usage-overview">
      <div className="usage-top">
        <div className="usage-total">
          <output aria-label={label(metric)}>
            {display(total.sum, metric)}
          </output>
          <p>
            {what + when}
            {all && " · all bots"}
          </p>
          {gap && <small>{gap}</small>}
        </div>
        <div className="usage-segments" role="group" aria-label="Break down by">
          {main.map((g) => (
            <button key={g} aria-pressed={group === g} onClick={() => split(g)}>
              By {g.toLowerCase()}
            </button>
          ))}
        </div>
      </div>
      {stack.length > 0 && (
        <>
          <div className="usage-bar" aria-hidden="true">
            {stack.map((s) =>
              amount(s.sum, metric) ? (
                <i
                  key={s.id}
                  data-slot={s.slot}
                  data-dim={(lit && lit !== s.id) || undefined}
                  style={{
                    flexGrow:
                      (100 * amount(s.sum, metric)) / amount(total.sum, metric),
                  }}
                  onPointerEnter={() => point(s.id)}
                  onPointerLeave={() => point(undefined)}
                />
              ) : null,
            )}
          </div>
          <div className="usage-legend">
            {stack.map((s) => (
              <button
                key={s.id}
                title={s.name}
                aria-pressed={kept === s.id}
                data-dim={(lit && lit !== s.id) || undefined}
                onClick={() => keep(kept === s.id ? undefined : s.id)}
                onPointerEnter={() => point(s.id)}
                onPointerLeave={() => point(undefined)}
              >
                <i data-slot={s.slot} />
                <span>{s.name}</span>
                <b>{display(s.sum, metric)}</b>
              </button>
            ))}
          </div>
        </>
      )}
      <Plot
        key={range.edges[0] + span}
        stack={stack}
        total={total}
        range={range}
        span={span}
        metric={metric}
        lit={lit}
      />
    </div>
  );
}

function Specifics({
  shown: { rows, range, time },
  metric,
  measure,
  refresh,
}: {
  shown: Shown;
  metric: Metric;
  measure: (metric: Metric) => void;
  refresh: () => void;
}) {
  const [group, split] = useState<Group>("Model");
  const { total, list } = useMemo(
    () => series(rows, range.labels.length, group),
    [rows, range, group],
  );
  const sum = total.sum;
  return (
    <div className="usage-specifics">
      <div className="usage-tiles" role="group" aria-label="Show in the graph">
        {metrics.map((m) => (
          <button
            key={m}
            aria-pressed={metric === m}
            onClick={() => measure(m)}
          >
            <span>{label(m)}</span>
            <b>{display(sum, m)}</b>
          </button>
        ))}
      </div>
      {sum.runs > 0 && (
        <>
          <div className="usage-table">
            <table>
              <caption className="usage-hidden">
                Usage by {group.toLowerCase()}, {range.title}
              </caption>
              <thead>
                <tr>
                  <th>
                    <select
                      aria-label="List by"
                      value={group}
                      onChange={(e) => split(e.target.value as Group)}
                    >
                      {[...groups].reverse().map((g) => (
                        <option key={g}>{g}</option>
                      ))}
                    </select>
                  </th>
                  {metrics.map((m) => (
                    <th key={m} scope="col">
                      {m === "API cost" ? "Est. cost" : m}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {list.map((s) => (
                  <tr key={s.id}>
                    <th scope="row">{s.name}</th>
                    {metrics.map((m) => (
                      <td key={m}>{display(s.sum, m)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {sum.measured > 0 && (
            <small>
              {sum.input.toLocaleString()} input tokens
              {sum.cached > 0 &&
                " (" + sum.cached.toLocaleString() + " cached)"}{" "}
              · {sum.output.toLocaleString()} output tokens
            </small>
          )}
          <small>
            Runs include failed attempts.
            {(sum.measured < sum.runs || sum.priced < sum.api) &&
              " * Some runs reported no tokens or have no price, so the real number is higher. Dotted marks under the graph show where."}
            {list.some((s) => !s.sum.api) &&
              " A dash means no runs with an API key. Plans and local models have no cost here."}
          </small>
        </>
      )}
      <small className="usage-updated">
        Your local time · Updated{" "}
        {new Date(time).toLocaleTimeString(undefined, {
          hour: "numeric",
          minute: "2-digit",
        })}
        <button aria-label="Refresh usage" onClick={refresh}>
          <RotateCw />
        </button>
      </small>
    </div>
  );
}

const height = 204,
  top = 10,
  base = height - 26,
  inset = 18;
function Plot({
  stack,
  total,
  range,
  span,
  metric,
  lit,
}: {
  stack: Band[];
  total: { sum: Total; bins: Total[] };
  range: Range;
  span: Span;
  metric: Metric;
  lit?: string;
}) {
  const [hover, point] = useState<number>(),
    [pin, select] = useState<number>(),
    [width, size] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  // Drawn at its real size, so text and lines are never stretched.
  useLayoutEffect(() => {
    const el = box.current!;
    const measure = () => size(el.clientWidth);
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  const now = Date.now();
  const n = total.bins.length;
  const last = range.edges.slice(0, -1).findLastIndex((time) => time <= now);
  const max = Math.max(0, ...total.bins.map((b) => amount(b, metric)));
  const steps = ticks(max, metric);
  const names = steps.map((v) => tickLabel(v, steps, metric));
  const left = max ? Math.max(...names.map((l) => l.length)) * 6.6 + 12 : 0;
  const gap = Math.max(0, width - left - 2 * inset) / (n - 1);
  const x = (i: number) => left + inset + i * gap;
  const y = (v: number) => base - (v / steps.at(-1)!) * (base - top);
  const shape = useMemo(
    () =>
      edges(
        stack.map((s) =>
          s.bins.slice(0, last + 1).map((b) => amount(b, metric)),
        ),
      ),
    [stack, last, metric],
  );
  const line = (values: number[], back = false) => {
    const points = values.map(
      (v, i) => x(i).toFixed(2) + " " + y(v).toFixed(2),
    );
    return (back ? points.reverse() : points).join("L");
  };
  const [known, count] = coverage(total.sum, metric);
  if (!max || last < 0)
    return (
      <div className="usage-plot" ref={box}>
        <p className="usage-empty">
          {!total.sum.runs
            ? "No runs this " + span.toLowerCase() + "."
            : !count
              ? "No runs on an API key this " + span.toLowerCase() + "."
              : !known
                ? metric === "Tokens"
                  ? "These runs didn’t report tokens."
                  : "These runs have no price or token count."
                : "Nothing to show this " + span.toLowerCase() + "."}
        </p>
      </div>
    );
  const index = hover ?? pin;
  const current = Math.min(index ?? last, last);
  const bin = total.bins[current];
  const named = stack.filter(
    (s) => s.bins[current].runs && coverage(s.bins[current], metric)[1],
  );
  const [seen, all] = coverage(bin, metric);
  const partial =
    seen < all &&
    `${all - seen} of ${all} runs ${metric === "Tokens" ? "without tokens" : "without a price"}`;
  const when =
    range.detail[current] +
    (now >= range.edges[current] && now < range.edges[current + 1]
      ? ", so far"
      : "");
  // Room for each name, on round steps.
  const room = (Math.max(...range.labels.map((l) => l.length)) + 2) * 6.6;
  const every =
    { Day: [1, 2, 3, 4, 6], Week: [1, 2, 3], Month: [1, 2, 5, 7, 10] }[
      span
    ].find((s) => s * gap >= room) ?? 12;
  function locate(e: PointerEvent<HTMLElement>) {
    const at = e.clientX - e.currentTarget.getBoundingClientRect().left;
    const i = gap ? Math.round((at - left - inset) / gap) : 0;
    return Math.max(0, i);
  }
  const mark = x(current);
  return (
    <div
      className="usage-plot"
      ref={box}
      role="slider"
      aria-label={label(metric) + " over time"}
      aria-valuemin={0}
      aria-valuemax={last}
      aria-valuenow={current}
      aria-valuetext={[
        when,
        all ? display(bin, metric) + " " + label(metric) : "No runs to count",
        ...named.map((s) => s.name + " " + display(s.bins[current], metric)),
        partial,
      ]
        .filter(Boolean)
        .join(", ")}
      tabIndex={0}
      onPointerMove={(e) => {
        const i = locate(e);
        if (e.pointerType === "mouse") point(i > last ? undefined : i);
        else if (e.buttons) select(Math.min(i, last));
      }}
      onPointerLeave={() => point(undefined)}
      onPointerDown={(e) => {
        select(Math.min(locate(e), last));
        point(undefined);
      }}
      onFocus={() => select((v) => v ?? last)}
      onBlur={() => select(undefined)}
      onKeyDown={(e) => {
        const keys: Record<string, number> = {
          ArrowLeft: current - 1,
          ArrowRight: current + 1,
          ArrowUp: current + 1,
          ArrowDown: current - 1,
          Home: 0,
          End: last,
        };
        if (!Object.hasOwn(keys, e.key)) return;
        e.preventDefault();
        point(undefined);
        select(Math.min(last, Math.max(0, keys[e.key])));
      }}
    >
      {width > 0 && (
        <svg width={width} height={height} aria-hidden="true">
          {steps.map((v, i) => (
            <g key={v} className="usage-grid" data-base={!i || undefined}>
              <line x1={left} x2={width} y1={y(v)} y2={y(v)} />
              <text x={left - 8} y={y(v) + 4} textAnchor="end">
                {names[i]}
              </text>
            </g>
          ))}
          {range.labels.map((l, i) =>
            i % every === 0 ? (
              <text key={i} x={x(i)} y={height - 5} textAnchor="middle">
                {l}
              </text>
            ) : null,
          )}
          {index !== undefined && (
            <line
              className="usage-cross"
              x1={mark}
              x2={mark}
              y1={top}
              y2={base}
            />
          )}
          {last === 0
            ? // One moment is no line yet.
              stack.map((s, i) => (
                <rect
                  key={s.id}
                  data-slot={s.slot}
                  data-dim={(lit && lit !== s.id) || undefined}
                  x={x(0) - 6}
                  width={12}
                  y={y(shape[i + 1][0])}
                  height={y(shape[i][0]) - y(shape[i + 1][0])}
                />
              ))
            : stack
                .map((s, i) => (
                  <g
                    key={s.id}
                    data-slot={s.slot}
                    data-dim={(lit && lit !== s.id) || undefined}
                  >
                    <path
                      className="usage-fill"
                      d={`M${line(shape[i + 1])}L${line(shape[i], true)}Z`}
                    />
                    <path className="usage-line" d={"M" + line(shape[i + 1])} />
                  </g>
                ))
                // An empty band lies on the one below it, whose line stays
                // visible.
                .reverse()}
          {total.bins.slice(0, last + 1).map((b, i) => {
            const [a, z] = coverage(b, metric);
            const half = Math.min(10, Math.max(3, gap * 0.35));
            return a < z ? (
              <line
                key={i}
                className="usage-missing"
                x1={x(i) - half}
                x2={x(i) + half}
                y1={base + 4}
                y2={base + 4}
              />
            ) : null;
          })}
          {index !== undefined &&
            last > 0 &&
            stack.map((s, i) =>
              amount(s.bins[current], metric) ? (
                <circle
                  key={s.id}
                  data-slot={s.slot}
                  cx={mark}
                  cy={y(shape[i + 1][current])}
                  r={4}
                />
              ) : null,
            )}
        </svg>
      )}
      {index !== undefined && (
        <div
          className="usage-tip"
          aria-hidden="true"
          style={
            mark < left + (width - left) / 2
              ? { left: mark + 12 }
              : { right: width - mark + 12 }
          }
        >
          <strong>{when}</strong>
          {named.map((s) => (
            <span key={s.id}>
              <i data-slot={s.slot} />
              <em>{s.name}</em>
              <b>{display(s.bins[current], metric)}</b>
            </span>
          ))}
          <span className="usage-sum">
            <em>{all ? "Total" : bin.runs ? "No API runs" : "No runs"}</em>
            {all > 0 && <b>{display(bin, metric)}</b>}
          </span>
          {partial && <small>{partial}</small>}
        </div>
      )}
    </div>
  );
}
