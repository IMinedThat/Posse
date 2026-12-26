// What may be kept in the personal vault, for the page and Posse alike. It has
// nothing to do with the keys for ChatGPT, Claude or voices in accounts.ts.
export type Kind = "login" | "contact" | "env";
export type Values = Record<string, string>;
export type Field = {
  id: string;
  label: string;
  // Never part of a list, a search or what a bot gets to read.
  secret?: boolean;
  long?: boolean;
  hint?: string;
  max: number;
};
const notes: Field = {
  id: "notes",
  label: "Notes",
  secret: true,
  long: true,
  max: 4000,
};
export const kinds: Record<
  Kind,
  { one: string; many: string; title: string; fields: Field[] }
> = {
  login: {
    one: "Login",
    many: "Logins",
    title: "Name",
    fields: [
      { id: "site", label: "Website", hint: "example.com", max: 400 },
      { id: "username", label: "Username or email", max: 320 },
      { id: "password", label: "Password", secret: true, max: 1000 },
      notes,
    ],
  },
  contact: {
    one: "Contact",
    many: "Contacts",
    title: "Name",
    fields: [
      { id: "email", label: "Email", max: 320 },
      { id: "phone", label: "Phone", max: 60 },
      { id: "address", label: "Address", long: true, max: 500 },
      notes,
    ],
  },
  env: {
    one: "Secret",
    many: "Environment secrets",
    title: "Variable name",
    fields: [
      { id: "value", label: "Value", secret: true, long: true, max: 16000 },
      {
        id: "host",
        label: "Only for this host",
        hint: "api.example.com",
        max: 253,
      },
      { id: "header", label: "Sent as", max: 42 },
      notes,
    ],
  },
};
export const isKind = (x: unknown): x is Kind =>
  typeof x === "string" && Object.hasOwn(kinds, x);
export const bearer = "Authorization";
export const titleMax = 80;
// How a backup file begins, whatever it is called.
export const backupStarts = '{"posse-vault-backup":';
// What the page can offer next: the passphrase once more, the second copy of a
// damaged file, or a new vault beside one that can’t be opened.
export type Next = "confirm" | "copy";
export class VaultError extends Error {
  readonly status: number;
  readonly next?: Next;
  constructor(text: string, status = 400, next?: Next) {
    super(text);
    this.status = status;
    this.next = next;
  }
}

// Card numbers don't belong here. Thirteen to nineteen digits that pass the
// check every card number passes are refused, whatever box they are in.
function passes(digits: string) {
  let sum = 0;
  [...digits].reverse().forEach((d, i) => {
    const n = Number(d) * (i % 2 ? 2 : 1);
    sum += n > 9 ? n - 9 : n;
  });
  return sum % 10 === 0;
}
// How the numbers of common cards start, and how long they are. A part of a
// longer number has to look like one of these, or too many others are refused.
const networks: [RegExp, number][] = [
  [/^4/, 16],
  [/^(?:5[1-5]|2(?:2[2-9]|[3-6]|7[01]|720))/, 16],
  [/^3[47]/, 15],
  [/^3(?:0[0-5]|[689])/, 14],
  [/^(?:35(?:2[89]|[3-8])|6011|64[4-9]|65|62)/, 16],
];
const between = "[\\s.,/|·•_\\u2010-\\u2015-]";
const runs = new RegExp(
  `(?<![\\w+])\\d(?:${between}{0,3}\\d){12,}(?![\\p{L}\\d])`,
  "gu",
);
export function cardNumber(raw: string) {
  const text = raw.normalize("NFKC").replace(/\p{Cf}/gu, "");
  // The whole of it, with nothing but spaces or dashes.
  for (const found of text.match(/(?<![\w+])\d(?:[ -]?\d){12,18}(?![\w])/g) ??
    []) {
    const digits = found.replace(/\D/g, "");
    if (/^[2-6]/.test(digits) && passes(digits)) return true;
  }
  // A date, a code or anything else can stand right before or after it. The card
  // then starts or ends where a group of digits does.
  for (const found of text.match(runs) ?? []) {
    const digits = found.replace(/\D/g, "");
    const edges = new Set([0]);
    let n = 0;
    for (const group of found.split(/\D+/)) edges.add((n += group.length));
    for (const [start, length] of networks)
      for (const edge of edges)
        for (const at of [edge, edge - length]) {
          const part = digits.slice(Math.max(at, 0), at + length);
          if (part.length === length && start.test(part) && passes(part))
            return true;
        }
  }
  return false;
}
export const noCards =
  "This looks like a payment card number. Posse doesn’t store payment cards.";

const line = (text: string) =>
  text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, " ").trim();
export function website(raw: string) {
  if (!raw) return "";
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(raw) ? raw : "https://" + raw);
  } catch {
    throw new VaultError("Enter a website such as example.com.");
  }
  if (!/^https?:$/.test(url.protocol) || !url.hostname)
    throw new VaultError("Enter a website such as example.com.");
  if (url.username || url.password)
    throw new VaultError("Leave the username and password out of the website.");
  // A query can hold a session, so only the place itself is kept.
  return url.origin;
}
export function hostname(raw: string) {
  const host = raw.toLowerCase();
  if (!host) return "";
  if (
    host.length > 253 ||
    !/^(?:[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?\.)+[a-z][a-z\d-]*[a-z\d]$/.test(
      host,
    ) ||
    /\.(?:local|localhost|internal|home|lan)$/.test(host)
  )
    throw new VaultError(
      "Enter a public host such as api.example.com, without https:// or a path.",
    );
  return host;
}
function checked(kind: Kind, field: Field, raw: unknown) {
  if (typeof raw !== "string") throw new VaultError("Check the details.");
  // A password can start or end with a space. A value can have several lines.
  const text = field.secret
    ? raw.replace(/\r\n?/g, "\n")
    : field.long
      ? raw.replace(/\r\n?/g, "\n").trim()
      : line(raw);
  if (text.length > field.max)
    throw new VaultError(
      `${field.label} can have at most ${field.max.toLocaleString("en-US")} characters.`,
    );
  if (text.includes("\0") || (field.id === "password" && /\n/.test(text)))
    throw new VaultError(`${field.label} has characters that can’t be kept.`);
  if (cardNumber(text)) throw new VaultError(noCards);
  if (field.id === "site") return website(text);
  if (field.id === "host") return hostname(text);
  if (field.id === "email" && text && !/^[^\s@]+@[^\s@]+$/.test(text))
    throw new VaultError("Enter an email address such as ana@example.com.");
  if (field.id === "header") {
    if (kind === "env" && text && text !== bearer && !/^X-API-Key$/i.test(text))
      throw new VaultError("Use Authorization or X-API-Key.");
    return text || bearer;
  }
  return text;
}
export function titled(kind: Kind, raw: unknown) {
  const title = typeof raw === "string" ? line(raw) : "";
  if (!title || title.length > titleMax)
    throw new VaultError(
      `Enter a ${kinds[kind].title.toLowerCase()} with up to ${titleMax} characters.`,
    );
  if (kind === "env" && !/^[A-Za-z_]\w*$/.test(title))
    throw new VaultError(
      "A variable name has letters, digits and underscores, such as API_TOKEN.",
    );
  if (cardNumber(title)) throw new VaultError(noCards);
  return title;
}
// The boxes of one entry. With `before`, a box that isn't there stays as it is,
// so a page never needs an old password to save a new name.
export function tidy(kind: Kind, input: unknown, before?: Values): Values {
  if (!input || typeof input !== "object" || Array.isArray(input))
    throw new VaultError("Check the details.");
  const given = input as Record<string, unknown>;
  const { fields } = kinds[kind];
  if (Object.keys(given).some((key) => !fields.some((f) => f.id === key)))
    throw new VaultError("Check the details.");
  const values = Object.fromEntries(
    fields.map((field) => [
      field.id,
      Object.hasOwn(given, field.id)
        ? checked(kind, field, given[field.id])
        : (before?.[field.id] ?? checked(kind, field, "")),
    ]),
  );
  if (kind === "env" && !values.value)
    throw new VaultError("Enter the value of this secret.");
  if (kind === "login" && !values.password && !values.username)
    throw new VaultError("Enter a username or password.");
  if (kind === "contact" && !values.email && !values.phone && !values.address)
    throw new VaultError("Enter an email, phone number or address.");
  return values;
}
// What a bot could do with an entry once it is allowed to, or why it can't.
export function unusable(kind: Kind, values: Values) {
  if (kind !== "env")
    return kinds[kind].fields.some((f) => !f.secret && values[f.id])
      ? ""
      : "Add a shareable detail first.";
  if (!values.host) return "Add the host it is for first.";
  if (!/^[\x21-\x7e]{8,4096}$/.test(values.value))
    return "Bots can only use a value with at least 8 plain characters on one line.";
  return "";
}

// A malformed export may repeat the password as its public account label.
export function checkLabels(kind: Kind, title: string, values: Values) {
  const credential = kind === "env" ? values.value : values.password;
  if (!credential) return;
  const labels = [
    title,
    ...kinds[kind].fields.filter((f) => !f.secret).map((f) => values[f.id]),
  ];
  if (
    labels.some(
      (label) =>
        label === credential ||
        (credential.length >= 6 && label.includes(credential)),
    )
  )
    throw new VaultError(
      "Keep the password or secret out of names and public details.",
    );
}

// What a bot, Settings and the question in the chat all call an entry. Two with
// the same name both get a number, and never one that is a name itself.
const plain = (title: string) =>
  title.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
export function names(
  entries: { id: string; title: string; label?: string }[],
) {
  const times = new Map<string, number>();
  for (const { title } of entries)
    times.set(plain(title), (times.get(plain(title)) ?? 0) + 1);
  const taken = new Set(times.keys());
  const stable = new Map<string, string>();
  for (const { id, title, label } of entries) {
    if (label && label !== title && !taken.has(plain(label))) {
      stable.set(id, label);
      taken.add(plain(label));
    }
  }
  return new Map(
    entries.map(({ id, title }) => {
      if (stable.has(id)) return [id, stable.get(id)!];
      let name = title;
      if (times.get(plain(title))! > 1)
        for (let n = 1; taken.has(plain(name)); n++) name = `${title} (${n})`;
      taken.add(plain(name));
      return [id, name];
    }),
  );
}
// Whose it is, for the person who decides about it. Read from the entry itself.
export function identity(kind: Kind, values: Values): [string, string][] {
  const { site, username, email, phone, address, host, header } = values;
  const rows: [string, string][] =
    kind === "login"
      ? [
          ["Website", site.replace(/^https:\/\//, "")],
          ["Username", username],
        ]
      : kind === "contact"
        ? [
            email
              ? ["Email", email]
              : phone
                ? ["Phone", phone]
                : ["Address", address.split("\n")[0]],
          ]
        : [
            ["Only for", host],
            ["Sent as", header],
          ];
  return rows.filter(([, value]) => value);
}
