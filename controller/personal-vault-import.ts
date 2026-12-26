import {
  checkLabels,
  tidy,
  titled,
  titleMax,
  VaultError,
  type Kind,
  type Values,
} from "./personal-vault-rules.ts";

// Reads what another password manager, a .env file or an address book wrote.
// Everything happens on this computer and nothing in a file is ever run.
export const importLimit = 1_000_000;
const most = 1000;
export type Found = { kind: Kind; title: string; values: Values };
// `column` is something that a file has and the vault doesn't take, by its name.
// `codes` marks the ones that make sign-in codes, which are lost with the file.
export type Skipped = {
  line: number;
  why: string;
  column?: string;
  codes?: boolean;
};
export type Read = { found: Found[]; skipped: Skipped[] };
function left(line: number, name: string, entries: number): Skipped {
  const column =
    name
      .replace(/[\p{Cc}\p{Cf}\s]+/gu, " ")
      .trim()
      .slice(0, 60) || "Without a name";
  const codes = /otp|2fa|mfa|two.?factor|authenticator/i.test(name);
  return {
    line,
    column,
    codes,
    why: `“${column}” isn’t imported. ${entries} ${entries === 1 ? "entry has" : "entries have"} something there.${codes ? " It can hold the codes for two-factor sign-in." : ""}`,
  };
}

// RFC 4180: commas, quotes, doubled quotes, and line breaks inside quotes.
export function csv(text: string) {
  const rows: { line: number; cells: string[] }[] = [];
  let cells: string[] = [],
    cell = "",
    quoted = false,
    closed = false,
    at = 1,
    began = 1;
  const end = () => {
    if (cells.length >= 100) throw new VaultError("Too many columns.");
    cells.push(cell);
    cell = "";
    closed = false;
  };
  const row = () => {
    end();
    if (cells.some((c) => c.trim())) rows.push({ line: began, cells });
    cells = [];
    if (rows.length > most + 1) throw tooMany();
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "\n") at++;
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') {
        cell += c;
        i++;
      } else {
        quoted = false;
        closed = true;
      }
    } else if (c === '"' && !cell && !closed) quoted = true;
    else if (c === ",") end();
    else if (c === "\n") {
      row();
      began = at;
    } else if (closed)
      throw new VaultError(`Line ${at} of this file has a stray quote.`);
    else cell += c;
  }
  if (quoted) throw new VaultError("This file ends in the middle of a quote.");
  if (cell || cells.length) row();
  return rows;
}
const tooMany = () =>
  new VaultError(`Import at most ${most} entries at a time.`, 413);
const columns: Record<string, string[]> = {
  title: ["name", "title", "account"],
  site: ["url", "login_uri", "website", "urls", "web site"],
  username: ["username", "login_username", "user name", "login", "email"],
  password: ["password", "login_password"],
  notes: ["note", "notes", "extra", "comments"],
  type: ["type"],
};
const siteOf = (raw: string) => {
  // Bitwarden puts several addresses in one cell, and phones add app addresses.
  const first = raw.split(/[,\n]/)[0].trim();
  return /^(?!https?:)[a-z][a-z\d+.-]*:/i.test(first) &&
    !/^[\w.-]+:\d/.test(first)
    ? ""
    : first;
};
function entry(kind: Kind, title: string, values: Values): Found {
  const found = {
    kind,
    title: titled(kind, title),
    values: tidy(kind, values),
  };
  checkLabels(kind, found.title, found.values);
  return found;
}
function fromCsv(text: string): Read {
  const [head, ...rows] = csv(text);
  const names = head?.cells.map((c) => c.trim().toLowerCase()) ?? [];
  if (new Set(names).size !== names.length)
    throw new VaultError("Duplicate CSV column.");
  const column = Object.fromEntries(
    Object.entries(columns).map(([key, known]) => [
      key,
      known.map((n) => names.indexOf(n)).find((i) => i >= 0) ?? -1,
    ]),
  );
  if (column.password < 0 || (column.username < 0 && column.site < 0))
    throw new VaultError(
      "The first line of this CSV has to name its columns, such as name, url, username and password.",
    );
  const taken = new Set(Object.values(column));
  const has = (test: (cells: string[]) => boolean) =>
    rows.filter(({ cells }) => test(cells)).length;
  const more = names.flatMap((_, i) => {
    const entries = taken.has(i) ? 0 : has((cells) => !!cells[i]?.trim());
    return entries ? [left(head.line, head.cells[i], entries)] : [];
  });
  const sites = has(
    (cells) =>
      (cells[column.site] ?? "").split(/[,\n]/).filter((x) => x.trim()).length >
      1,
  );
  if (sites) more.push(left(head.line, "Further website addresses", sites));
  const read = gather(rows, ({ cells }) => {
    if (cells.length !== names.length)
      throw new VaultError("Unexpected number of columns");
    const get = (key: string) => cells[column[key]] ?? "";
    const type = get("type").trim().toLowerCase();
    if (type && type !== "login") throw new VaultError("Not a login");
    const site = siteOf(get("site"));
    const username = get("username");
    const title =
      get("title").trim() ||
      site.replace(/^https?:\/\/(?:www\.)?/i, "").split(/[/?#]/)[0] ||
      username;
    if (!get("password") && !username.trim())
      throw new VaultError("No username or password");
    return entry("login", title.slice(0, titleMax), {
      site,
      username,
      password: get("password"),
      notes: get("notes"),
    });
  });
  return { ...read, skipped: [...more, ...read.skipped] };
}
function gather<T extends { line: number }>(
  rows: T[],
  make: (row: T) => Found,
) {
  const read: Read = { found: [], skipped: [] };
  if (rows.length > most) throw tooMany();
  for (const row of rows)
    try {
      read.found.push(make(row));
    } catch (e) {
      if (!(e instanceof VaultError)) throw e;
      // It says what is wrong and never what was in there.
      read.skipped.push({ line: row.line, why: e.message });
    }
  return read;
}
function fromEnv(text: string): Read {
  const lines = text.split("\n");
  const rows: { line: number; name: string; value: string; bad?: string }[] =
    [];
  for (let i = 0; i < lines.length; i++) {
    if (rows.length >= most) throw tooMany();
    const line = i + 1;
    if (!lines[i].trim() || /^\s*#/.test(lines[i])) continue;
    const [, name, rest] =
      /^\s*(?:export\s+)?([A-Za-z_]\w*)\s*=\s*(.*)$/.exec(lines[i]) ?? [];
    if (!name) {
      rows.push({ line, name: "", value: "", bad: "Not NAME=value" });
      continue;
    }
    const quote = /^["']/.exec(rest)?.[0];
    if (!quote) {
      rows.push({ line, name, value: rest.split(/\s#/, 1)[0].trim() });
      continue;
    }
    let body = rest.slice(1);
    let at = 0;
    const close = () => {
      for (; at < body.length; at++) {
        if (quote === '"' && body[at] === "\\") at++;
        else if (body[at] === quote) return at;
      }
      return -1;
    };
    let end = close();
    while (end < 0 && i + 1 < lines.length) {
      if (body.length > 16000) throw new VaultError("Quoted value too long.");
      body += "\n" + lines[++i];
      end = close();
    }
    if (end < 0)
      throw new VaultError(
        `The quote that opens on line ${line} never closes.`,
      );
    if (!/^\s*(?:#.*)?$/.test(body.slice(end + 1)))
      throw new VaultError("Unexpected text after a quote.");
    const value = body.slice(0, end);
    // Nothing is filled in: ${OTHER} stays exactly as it is written.
    rows.push({
      line,
      name,
      value:
        quote === '"'
          ? value.replace(
              /\\([nrt"\\$])/g,
              (_, c) => ({ n: "\n", r: "\r", t: "\t" })[c as string] ?? c,
            )
          : value,
    });
  }
  return gather(rows, ({ name, value, bad }) => {
    if (bad) throw new VaultError(bad);
    return entry("env", name, { value });
  });
}
function fromCards(text: string): Read {
  // A long line goes on in the next one, which then starts with a space.
  const lines = text.replace(/\n[ \t]/g, "").split("\n");
  const rows: { line: number; has: Record<string, string> }[] = [];
  let has: Record<string, string> | undefined;
  // What else the cards have, and in how many of them.
  const others = new Map<string, Set<object>>();
  const plain = (s: string) =>
    s.replace(/\\([nN,;\\])/g, (_, c) => (/n/i.test(c) ? "\n" : c));
  lines.forEach((raw, i) => {
    const line = raw.trim();
    if (/^BEGIN:VCARD$/i.test(line)) {
      if (has || rows.length >= most)
        throw new VaultError(
          "Check the number and boundaries of address cards.",
        );
      rows.push({ line: i + 1, has: (has = {}) });
    } else if (/^END:VCARD$/i.test(line)) has = undefined;
    else if (has) {
      if (!line.includes(":")) return;
      const [, name, value] =
        /^(?:[\w-]+\.)?([\w-]+)(?:;[^:]*)?:(.*)$/.exec(line) ?? [];
      const key = name?.toUpperCase();
      // The first of each is the main one. Photos and the rest stay out.
      const known = ["FN", "EMAIL", "TEL", "ADR", "NOTE"].includes(key);
      if (known && has[key] === undefined) has[key] = value;
      else if (
        key &&
        value?.trim() &&
        !["VERSION", "N", "PRODID", "REV", "UID"].includes(key)
      ) {
        const name = known ? "Further " + key : key;
        others.set(name, (others.get(name) ?? new Set()).add(has));
      }
    }
  });
  if (has) throw new VaultError("This address card ends too early.");
  const read = gather(rows, ({ has }) =>
    entry("contact", plain(has.FN ?? has.EMAIL ?? "").slice(0, titleMax), {
      email: plain(has.EMAIL ?? ""),
      phone: plain(has.TEL ?? "").replace(/^tel:/i, ""),
      address: (has.ADR ?? "")
        .split(/(?<!\\);/)
        .map((part) => plain(part).trim())
        .filter(Boolean)
        .join("\n"),
      notes: plain(has.NOTE ?? ""),
    }),
  );
  const more = [...others].map(([name, cards]) => left(1, name, cards.size));
  return { ...read, skipped: [...more, ...read.skipped] };
}
export function read(name: unknown, raw: unknown): Read {
  if (typeof raw !== "string" || typeof name !== "string")
    throw new VaultError("Choose a file.");
  if (Buffer.byteLength(raw) > importLimit)
    throw new VaultError("Choose a file of up to 1 MB.", 413);
  const text = raw.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  if (/[\0\uFFFD]/.test(text))
    throw new VaultError("This isn’t a plain text file.");
  if (!text.trim()) throw new VaultError("This file is empty.");
  const result = /^\s*BEGIN:VCARD/i.test(text)
    ? fromCards(text)
    : /\.csv$/i.test(name)
      ? fromCsv(text)
      : /(?:^|[./])env(?:\.[\w-]+)*$|\.env$/i.test(name)
        ? fromEnv(text)
        : undefined;
  if (!result)
    throw new VaultError(
      "Choose a .csv export of passwords, a .env file or a .vcf address card.",
    );
  if (!result.found.length && !result.skipped.length)
    throw new VaultError("There is nothing to import in this file.");
  return result;
}
