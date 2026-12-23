import { listed } from "./official.ts";

// Turns what a tool accepts into boxes a person can fill in. Known services
// have hand-written labels. Others use the publisher's own names. Anything
// that can't be shown as simple boxes returns undefined and stays as JSON.
export type Field = {
  key: string;
  label: string;
  hint?: string;
  kind: "text" | "number" | "check" | "choice" | "list" | "day";
  choices?: string[];
  required: boolean;
  day?: string;
};
type Item = { url?: string; tool?: string; inputs?: unknown };
type Schema = Record<string, any>;
const readable = (key: string) =>
  key
    .replace(/([a-z\d])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim()
    .toLowerCase()
    .replace(/^./, (c) => c.toUpperCase());
// "Text or nothing" is just an optional box.
function plain(schema: Schema): Schema {
  const options = schema.anyOf ?? schema.oneOf;
  if (Array.isArray(options)) {
    const real = options.filter((o: Schema) => o?.type !== "null");
    return real.length === 1 ? { ...schema, ...real[0] } : {};
  }
  if (Array.isArray(schema.type)) {
    const real = schema.type.filter((t: string) => t !== "null");
    return real.length === 1 ? { ...schema, type: real[0] } : {};
  }
  return schema;
}
function kindOf(schema: Schema): Pick<Field, "kind" | "choices"> | undefined {
  if (
    Array.isArray(schema.enum) &&
    schema.enum.every((v: unknown) => typeof v === "string")
  )
    return { kind: "choice", choices: schema.enum };
  if (schema.type === "string")
    return { kind: schema.format === "date" ? "day" : "text" };
  if (schema.type === "number" || schema.type === "integer")
    return { kind: "number" };
  if (schema.type === "boolean") return { kind: "check" };
  if (schema.type === "array" && plain(schema.items ?? {}).type === "string")
    return { kind: "list" };
}
export function fieldsFor(item?: Item): Field[] | undefined {
  if (!item?.tool) return;
  const entry = listed(item.url);
  const schema = (item.inputs ?? {}) as Schema;
  const properties: Schema =
    schema.properties && typeof schema.properties === "object"
      ? schema.properties
      : {};
  if (entry?.tool === item.tool && entry?.ask)
    return Object.entries(entry.ask).map(([key, ask]) => ({
      key,
      label: ask.label,
      hint: ask.hint,
      required: !ask.optional,
      day: ask.day,
      ...(ask.day
        ? { kind: "day" as const }
        : key === "repo_ids"
          ? { kind: "list" as const }
          : { kind: "text" as const }),
    }));
  if (!schema.properties) return;
  const required: string[] = Array.isArray(schema.required)
    ? schema.required
    : [];
  if (required.some((key) => !Object.hasOwn(properties, key))) return;
  const fields: Field[] = [];
  for (const [key, value] of Object.entries(properties)) {
    const known = kindOf(plain(value as Schema));
    if (!known) {
      if (required.includes(key)) return;
      continue;
    }
    const about = (value as Schema).description;
    fields.push({
      key,
      label: readable(key),
      hint:
        typeof about === "string"
          ? about.split(/(?<=[.!?])\s|\n/)[0].slice(0, 120)
          : undefined,
      required: required.includes(key),
      ...known,
    });
  }
  return fields.sort((a, b) => Number(b.required) - Number(a.required));
}
export type Values = Record<string, string>;
export const ready = (fields: Field[], values: Values) =>
  fields.every(
    (f) => !f.required || f.kind === "check" || !!values[f.key]?.trim(),
  );
export function encode(item: Item, fields: Field[], values: Values) {
  const entry = listed(item.url);
  const known = entry?.tool === item.tool ? entry : undefined;
  const args: Record<string, unknown> = { ...known?.fixed };
  for (const f of fields) {
    const value = values[f.key]?.trim();
    if (f.kind === "check") {
      if (value || f.required) args[f.key] = value === "yes";
    } else if (!value) continue;
    else if (f.kind === "number") args[f.key] = Number(value);
    else if (f.kind === "list")
      args[f.key] = value
        .split(",")
        .map((part) => part.trim())
        .filter(Boolean);
    else if (f.kind === "day" && f.day === "31/01/2027")
      args[f.key] = value.split("-").reverse().join("/");
    else args[f.key] = value;
  }
  for (const [to, from] of Object.entries(known?.copy ?? {}))
    args[to] = args[from];
  return JSON.stringify(args);
}

// A flight search answers with pages of data. This keeps what a person, and
// a small local model, can use.
export function tidy(url: string, output: string) {
  if (url !== "https://mcp.kiwi.com/") return output;
  try {
    const { query, itineraries } = JSON.parse(output);
    if (!Array.isArray(itineraries)) return output;
    if (!itineraries.length) return query + "\nNo flights found.";
    const leg = (l: any) =>
      `${l.route.join(" → ")}, ${l.departureTime.slice(0, 16).replace("T", " ")} to ${l.arrivalTime.slice(0, 16).replace("T", " ")}, ${l.stops ? l.stops + (l.stops === 1 ? " stop" : " stops") : "direct"}, ${[...new Set(l.segments.map((s: any) => s.carrierName))].join(" and ")}`;
    return [
      query,
      ...itineraries
        .slice(0, 6)
        .map((trip: any) =>
          [
            trip.priceFormatted,
            leg(trip.outbound),
            trip.inbound && "Return: " + leg(trip.inbound),
            trip.bookingUrl,
          ]
            .filter(Boolean)
            .join("\n"),
        ),
    ].join("\n\n");
  } catch {
    return output;
  }
}
