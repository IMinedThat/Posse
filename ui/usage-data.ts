import { keyAuth, modelName } from "../controller/providers.ts";
export const windows = ["Day", "Week", "Month"] as const;
export type Span = (typeof windows)[number];
export const groups = [
  "Source",
  "Bot",
  "Routine",
  "Provider",
  "Model",
] as const;
export type Group = (typeof groups)[number];
export const metrics = ["Runs", "Tokens", "API cost"] as const;
export type Metric = (typeof metrics)[number];
export type Row = {
  bucket: number;
  bot: string;
  name: string;
  routine: string | null;
  title: string | null;
  source: string;
  model: string;
  auth: string;
  runs: number;
  measured: number;
  priced: number;
  input: string | null;
  output: string | null;
  cached: string | null;
  cost: string | null;
};

export function calendar(span: Span, anchor: number, offset = 0) {
  const d = new Date(anchor);
  d.setHours(0, 0, 0, 0);
  if (span === "Month") d.setMonth(d.getMonth() + offset, 1);
  else
    d.setDate(
      d.getDate() +
        (span === "Week" ? 7 * offset - ((d.getDay() + 6) % 7) : offset),
    );
  const end = new Date(d);
  if (span === "Month") end.setMonth(end.getMonth() + 1);
  else end.setDate(end.getDate() + (span === "Week" ? 7 : 1));
  const edges: number[] = [];
  for (const point = new Date(d); point < end;) {
    edges.push(+point);
    if (span === "Day") point.setTime(+point + 3600000);
    else point.setDate(point.getDate() + 1);
  }
  edges.push(+end);
  const last = new Date(+end - 1);
  const year = new Date().getFullYear();
  const fmt = new Intl.DateTimeFormat(undefined, {
    year:
      d.getFullYear() === year && last.getFullYear() === year
        ? undefined
        : "numeric",
    weekday: span === "Day" ? "short" : undefined,
    month: span === "Month" ? "long" : "short",
    day: span === "Month" ? undefined : "numeric",
  });
  const title = span === "Week" ? fmt.formatRange(d, last) : fmt.format(d);
  const tick = new Intl.DateTimeFormat(
    undefined,
    span === "Day" ? { hour: "numeric" } : { month: "short", day: "numeric" },
  );
  const labels = edges.slice(0, -1).map((time) => tick.format(time));
  const detail = edges.slice(0, -1).map((time, i) =>
    span === "Day"
      ? labels[i] +
        (labels.indexOf(labels[i]) !== labels.lastIndexOf(labels[i])
          ? " " +
            new Intl.DateTimeFormat(undefined, {
              timeZoneName: "shortOffset",
            })
              .formatToParts(time)
              .find((p) => p.type === "timeZoneName")?.value
          : "")
      : new Date(time).toLocaleDateString(undefined, {
          weekday: "short",
          month: "short",
          day: "numeric",
        }),
  );
  return { edges, title, labels, detail };
}
const people: Record<string, string> = {
  Person: "You",
  Delegated: "Bots",
  "Other / unknown": "Other",
};
const providers: Record<string, string> = {
  none: "Local",
  grok: "Grok API",
  openrouter: "OpenRouter",
  zen: "OpenCode Zen",
  ollama: "Ollama",
  compatible: "Compatible server",
  chatgpt: "ChatGPT",
  claude: "Claude",
  gemini: "Google API",
  anthropic: "Anthropic API",
  "api-key": "OpenAI API",
};
function identify(row: Row, group: Group) {
  switch (group) {
    case "Bot":
      return [row.bot, row.name];
    case "Routine":
      return [row.routine ?? "", row.title ?? "Outside routines"];
    case "Model":
      return [row.model, modelName(row.model)];
    case "Provider":
      return [row.auth, providers[row.auth] ?? row.auth];
    case "Source":
      return [row.source, people[row.source] ?? row.source];
  }
}
function empty() {
  return {
    runs: 0,
    input: 0,
    output: 0,
    cached: 0,
    measured: 0,
    api: 0,
    priced: 0,
    cost: 0,
  };
}
export type Total = ReturnType<typeof empty>;
function add(t: Total, r: Row) {
  t.runs += r.runs;
  t.measured += r.measured;
  t.input += Number(r.input);
  t.output += Number(r.output);
  t.cached += Number(r.cached);
  if (keyAuth(r.auth)) {
    t.api += r.runs;
    t.priced += r.priced;
    t.cost += Number(r.cost);
  }
}
export function amount(t: Total, m: Metric) {
  return m === "Runs" ? t.runs : m === "Tokens" ? t.input + t.output : t.cost;
}
export function coverage(t: Total, m: Metric) {
  return m === "Tokens"
    ? [t.measured, t.runs]
    : m === "API cost"
      ? [t.priced, t.api]
      : [t.runs, t.runs];
}
export function money(value: number) {
  return value > 0 && value < 0.000001
    ? "<$0.000001"
    : value.toLocaleString("en-US", {
        style: "currency",
        currency: "USD",
        maximumFractionDigits: 6,
      });
}
export function display(t: Total, m: Metric) {
  const [known, total] = coverage(t, m);
  if (!known && total) return "Unknown";
  if (m === "API cost" && !total) return "—";
  return (
    (m === "API cost" ? money(t.cost) : amount(t, m).toLocaleString()) +
    (known < total ? "*" : "")
  );
}
export function series(rows: Row[], size: number, group: Group) {
  const make = () => ({
    sum: empty(),
    bins: Array.from({ length: size }, empty),
  });
  const total = make();
  const stacks = new Map<
    string,
    ReturnType<typeof make> & { id: string; name: string }
  >();
  for (const r of rows) {
    const [id, name] = identify(r, group);
    if (!stacks.has(id)) stacks.set(id, { ...make(), id, name });
    const s = stacks.get(id)!;
    s.name = name;
    for (const entry of [total, s]) {
      add(entry.sum, r);
      add(entry.bins[r.bucket], r);
    }
  }
  const list = [...stacks.values()].sort(
    (a, b) => b.sum.runs - a.sum.runs || a.name.localeCompare(b.name),
  );
  const names = list.map((s) => s.name);
  list.forEach((s, i) => {
    if (names.indexOf(s.name) !== names.lastIndexOf(s.name))
      s.name += " · " + (group === "Model" ? s.id : s.id.slice(0, 6) || i + 1);
  });
  return { total, list };
}

type Stack = ReturnType<typeof series>["list"][number];
export type Band = Stack & { slot: number };
// The last slot is a neutral gray for everything without a color of its own.
export const rest = 5;
const sources: Record<string, number> = {
  Person: 0,
  Routines: 1,
  Delegated: 2,
  "Other / unknown": rest,
};
// Five names get a color and the others share one gray band, so no color has
// to be told apart from a lookalike. `seen` keeps a name on its color in every
// period and metric. The order follows the colors, so a band also keeps its
// place in the stack.
export function bands(
  list: Stack[],
  metric: Metric,
  seen: Map<string, number>,
): Band[] {
  const ranked = list
    .filter((s) => {
      const [known, count] = coverage(s.sum, metric);
      return known < count || amount(s.sum, metric) > 0;
    })
    .sort((a, b) => amount(b.sum, metric) - amount(a.sum, metric));
  const named = ranked.slice(0, rest);
  const others = ranked.slice(rest);
  const taken = new Map<number, string>();
  for (const { id } of named) {
    const slot = seen.get(id);
    if (slot !== undefined && !taken.has(slot)) taken.set(slot, id);
  }
  const result = named.map((s) => {
    let slot = seen.get(s.id);
    if (slot === undefined || taken.get(slot) !== s.id) {
      slot = 0;
      while (taken.has(slot)) slot++;
      taken.set(slot, s.id);
      seen.set(s.id, slot);
    }
    return { ...s, slot };
  });
  if (others.length)
    result.push({
      id: "\0others",
      name: others.length > 1 ? others.length + " others" : others[0].name,
      sum: join(others.map((s) => s.sum)),
      bins: others[0].bins.map((_, k) => join(others.map((s) => s.bins[k]))),
      slot: rest,
    });
  return result.sort((a, b) => a.slot - b.slot);
}
export const remembered = (group: Group) =>
  new Map(group === "Source" ? Object.entries(sources) : []);
function join(parts: Total[]) {
  const sum = empty();
  for (const part of parts)
    for (const key of Object.keys(sum) as (keyof Total)[])
      sum[key] += part[key];
  return sum;
}

// At most four even steps from zero to at least the highest value. Runs and
// tokens are whole, so their steps are too.
export function ticks(max: number, metric: Metric) {
  const whole = metric !== "API cost";
  const least = Math.max(max / 4, whole ? 1 : 1e-7);
  const power = 10 ** Math.floor(Math.log10(least));
  const step =
    [1, 2, 2.5, 5, 10]
      .map((n) => n * power)
      .find((n) => n >= least * 0.999999 && (!whole || Number.isInteger(n))) ??
    10 * power;
  const count = Math.max(1, Math.ceil(max / step - 1e-6));
  return Array.from({ length: count + 1 }, (_, i) => i * step);
}
export function tickLabel(value: number, all: number[], metric: Metric) {
  if (metric !== "API cost")
    return all.at(-1)! < 10000
      ? value.toLocaleString()
      : new Intl.NumberFormat(undefined, {
          notation: "compact",
          maximumFractionDigits: 2,
        }).format(value);
  if (!value) return "$0";
  // As many decimals as the steps need, and cents at the least.
  let digits = 0;
  while (digits < 9 && Math.abs(+all[1].toFixed(digits) / all[1] - 1) > 1e-6)
    digits++;
  if (digits) digits = Math.max(2, digits);
  return value.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

// Edges of the stack, from zero up. Each one adds the next band.
export function edges(stacks: number[][]) {
  const all = [Array<number>(stacks[0]?.length ?? 0).fill(0)];
  for (const values of stacks)
    all.push(all.at(-1)!.map((v, i) => v + values[i]));
  return all;
}
