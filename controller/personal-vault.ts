import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { usable } from "./keychain.ts";
import * as backups from "./personal-vault-backup.ts";
import { vaultFile } from "./personal-vault-file.ts";
import { read, type Found } from "./personal-vault-import.ts";
import {
  checkLabels,
  identity,
  isKind,
  kinds,
  names,
  tidy,
  titled,
  unusable,
  VaultError,
  type Kind,
  type Values,
} from "./personal-vault-rules.ts";
import { replaceFile } from "./safe-file.ts";

// The person's own logins, contacts and secrets. All of it, including which bot
// may use what, is in one file that takes both the passphrase and a key from the
// Mac keychain to open. See personal-vault-file.ts. A locked vault and its keys
// aren't in memory. Errors here never repeat what someone typed.
type Grant = { bot: string; since: number; used?: number; generation?: string };
export type Entry = {
  id: string;
  kind: Kind;
  title: string;
  label?: string;
  values: Values;
  revision: string;
  changed: number;
  grants: Grant[];
};
type Kept = { version: 2; minutes: number; entries: Entry[] };
export type Bot = { id: string; name: string };
export const waits = [1, 5, 15, 60];
const limit = 5000;
// How long typing the passphrase counts for what asks for it again.
const fresh = 120000;
// Nothing runs while a Mac sleeps, so a longer silence than this means it did.
const nap = 20000;
// What the page says after unlocking, until the vault is locked again.
export type Notice = "protected" | "older";
function strong(passphrase: unknown): asserts passphrase is string {
  if (
    typeof passphrase !== "string" ||
    passphrase.trim().length < 12 ||
    passphrase.length > 256
  )
    throw new VaultError("Use a passphrase with 12 to 256 characters.");
}
const same = (a: Pick<Entry, "kind" | "title" | "values">) =>
  JSON.stringify([
    a.kind,
    a.title.toLowerCase(),
    a.values.site ?? "",
    (a.values.username ?? a.values.email ?? "").toLowerCase(),
  ]);

export function personalVault(
  file: string,
  now = Date.now,
  clock: () => number = Date.now,
) {
  const box = vaultFile<Kept>(file);
  let open: Kept | undefined;
  let until = 0;
  let timer: NodeJS.Timeout | undefined;
  let beat = 0,
    pulse: NodeJS.Timeout | undefined;
  let misses = 0,
    again = 0,
    confirmed = 0;
  let notice: Notice | undefined;
  // A file someone chose, until they say what to take from it.
  let picked: { token: string; found: Found[]; until: number } | undefined;

  let epoch = 0;
  const cuts = new Map<string, number>();
  // Told whenever something that was allowed may not count anymore, whichever
  // way that happened. The timer and sleep have nobody else to say it.
  let tell = () => {};
  function forget() {
    open = undefined;
    picked = undefined;
    notice = undefined;
    confirmed = 0;
    box.close();
    clearTimeout(timer);
    clearInterval(pulse);
  }
  function lock() {
    epoch++;
    forget();
    tell();
  }
  // Only the person keeps it open. What bots do doesn't count.
  function stay() {
    if (!look()) return;
    const wait = open!.minutes * 60000;
    until = now() + wait;
    clearTimeout(timer);
    timer = setTimeout(lock, wait);
    timer.unref();
  }
  // The window locks it when the Mac sleeps or its screen locks. This notices
  // sleep without the window, once the Mac is awake again. A clock that was set
  // back would keep it open for longer, so that counts too.
  const slept = () => Math.abs(clock() - beat) > nap;
  function begin(kept: Kept) {
    until = now() + kept.minutes * 60000;
    open = kept;
    beat = clock();
    clearInterval(pulse);
    pulse = setInterval(() => {
      if (slept()) lock();
      else beat = clock();
    }, 5000);
    pulse.unref();
    confirmed = now() + fresh;
    stay();
  }
  // A Mac that slept has a late timer, so the clock is asked too.
  function look() {
    if (open && (!box.present() || now() >= until || slept())) lock();
    return open;
  }
  function need() {
    const kept = look();
    if (!kept)
      throw new VaultError("The vault is locked. Unlock it first.", 423);
    return kept;
  }
  // Showing a secret, giving access and staying open longer take the passphrase
  // again, unless it was typed a moment ago.
  function sure() {
    need();
    if (now() >= confirmed)
      throw new VaultError(
        "Enter your passphrase again to do this.",
        428,
        "confirm",
      );
  }
  // Every way to try a passphrase counts, so none of them gets around the wait.
  async function attempt<T>(passphrase: unknown, work: (typed: string) => T) {
    if (now() < again)
      throw new VaultError(
        `Too many tries. Wait ${Math.ceil((again - now()) / 1000)} seconds.`,
        429,
      );
    try {
      if (typeof passphrase !== "string" || passphrase.length > 256)
        throw new VaultError("That isn’t the passphrase.", 403);
      const result = await work(passphrase);
      misses = again = 0;
      return result;
    } catch (e) {
      if (e instanceof VaultError && e.status === 403 && ++misses >= 5)
        again = now() + Math.min(30000 * 2 ** (misses - 5), 900000);
      throw e;
    }
  }

  // A withdrawal applies to every older grant for this bot, even in a vault
  // set aside and put back later. Keep the generation across unlock and setup.
  // Legacy timestamps also invalidate all grants issued before this upgrade.
  const list = file + ".revoked";
  function readList(): Map<string, string> | undefined {
    if (!existsSync(list)) return new Map();
    try {
      const data = JSON.parse(readFileSync(list, "utf8"));
      if (!data || typeof data !== "object" || Array.isArray(data)) return;
      const result = new Map<string, string>();
      for (const [bot, value] of Object.entries(data)) {
        if (typeof value === "number") result.set(bot, "legacy");
        else if (typeof value === "string" && value) result.set(bot, value);
        else return;
      }
      return result;
    } catch {}
  }
  let revoked = readList();
  const generation = (bot: string) => revoked?.get(bot) ?? revoked?.get("*");
  const may = (entry: Entry, bot: string) => {
    const grant = entry.grants.find((g) => g.bot === bot);
    return grant && revoked && grant.generation === generation(bot)
      ? grant
      : undefined;
  };
  async function record(next: Map<string, string>) {
    // The map changes before any await. The sidecar write has no async
    // verification step, so the rename also happens before yielding.
    revoked = next;
    await replaceFile(
      list,
      Buffer.from(JSON.stringify(Object.fromEntries(next))),
    );
  }
  function cut(bot: string) {
    cuts.set(bot, (cuts.get(bot) ?? 0) + 1);
    tell();
  }
  function clean(kept: Kept) {
    let changed = false;
    for (const entry of kept.entries) {
      const left = entry.grants.filter((g) => may(entry, g.bot));
      if (left.length === entry.grants.length) continue;
      changed = true;
      entry.grants = left;
      entry.revision = randomUUID();
    }
    return changed;
  }
  // Persist distinguishing labels. Removing another entry must not renumber
  // this one. If a new title requires a rename, earlier approvals expire.
  function label(kept: Kept) {
    const called = names(kept.entries);
    for (const e of kept.entries) {
      const name = called.get(e.id)!;
      if ((e.label ?? e.title) !== name) e.revision = randomUUID();
      e.label = name;
    }
  }
  // One change at a time. Nothing counts before it is on the disk, and a vault
  // that was locked meanwhile stays locked.
  let last: Promise<unknown> = Promise.resolve();
  function inTurn<T>(work: () => Promise<T>) {
    const started = epoch;
    const next = last.then(async () => {
      if (started !== epoch) throw new VaultError("The vault was locked.", 423);
      const result = await work();
      if (started !== epoch) {
        lock();
        throw new VaultError("The vault was locked.", 423);
      }
      return result;
    });
    last = next.catch(() => {});
    return next;
  }
  const change = <T>(edit: (kept: Kept) => T) =>
    inTurn(async () => {
      const before = need();
      const next = structuredClone(before);
      clean(next);
      const result = edit(next);
      label(next);
      await save(next);
      if (open === before) open = next;
      tell();
      return result;
    });
  async function save(kept: Kept, passphrase?: string, original?: Buffer) {
    try {
      await (passphrase === undefined
        ? box.save(kept)
        : box.create(kept, passphrase, original));
    } catch (e) {
      if (e instanceof VaultError && [409, 423].includes(e.status)) {
        if (e.status === 409) lock();
        throw e;
      }
      throw new VaultError(
        "Couldn’t save the vault. Nothing was changed.",
        503,
      );
    }
  }
  function ready() {
    if (!usable())
      throw new VaultError(
        "The vault needs the keychain of a Mac, which isn’t available here.",
        503,
      );
  }
  async function load(passphrase: string, copy: boolean) {
    const started = epoch;
    const { value: kept, former, older } = await box.open(passphrase, copy);
    if (!Array.isArray(kept.entries) || !waits.includes(kept.minutes))
      throw new VaultError(
        "Couldn’t open the vault. Its file is damaged.",
        503,
      );
    const next: Kept = {
      version: 2,
      minutes: kept.minutes,
      entries: kept.entries,
    };
    // Access may have been taken back since this file was saved. Nobody can tell
    // for one from an earlier version either.
    if (older || !revoked)
      for (const entry of next.entries) {
        if (entry.grants.length) entry.revision = randomUUID();
        entry.grants = [];
      }
    const changed = clean(next);
    label(next);
    if (started !== epoch) throw new VaultError("The vault was locked.", 423);
    if (former) await save(next, passphrase, former);
    // The file says the same from now on. With a full disk someone can still
    // read their passwords, and the next start does this again.
    else if (older || copy || !revoked || changed)
      await save(next).catch((e) => {
        if (copy || !revoked || e.status !== 503) throw e;
      });
    if (!revoked) await record(new Map([["*", randomUUID()]]));
    // A withdrawal can arrive while a repair is waiting for the keychain.
    clean(next);
    return {
      kept: next,
      notice: former ? "protected" : older ? "older" : undefined,
    } as const;
  }
  const find = (kept: Kept, id: unknown) => {
    const entry = kept.entries.find((e) => e.id === id);
    if (!entry) throw new VaultError("This entry isn’t here anymore.", 404);
    return entry;
  };
  const current = (kept: Kept, id: unknown, revision: unknown) => {
    const entry = find(kept, id);
    if (entry.revision !== revision)
      throw new VaultError("This entry changed meanwhile. Open it again.", 409);
    return entry;
  };
  const added = ({ kind, title, values }: Found): Entry => ({
    id: randomUUID(),
    kind,
    title,
    values,
    revision: randomUUID(),
    changed: now(),
    grants: [],
  });
  const room = (kept: Kept, more: number) => {
    if (kept.entries.length + more > limit)
      throw new VaultError(`The vault holds up to ${limit} entries.`, 409);
  };
  // What a list may say. A secret is only named, never shown.
  const listed = ({ values, ...entry }: Entry, name = entry.title) => ({
    ...entry,
    name,
    about:
      entry.kind === "login"
        ? [values.username, values.site.replace(/^https?:\/\//, "")]
            .filter(Boolean)
            .join(" · ")
        : entry.kind === "contact"
          ? values.email
          : values.host,
    has: kinds[entry.kind].fields.flatMap((f) => (values[f.id] ? [f.id] : [])),
    unusable: unusable(entry.kind, values),
  });

  return {
    lock,
    watch: (told: () => void) => void (tell = told),
    // Changes when anything allowed before doesn't count for this bot anymore.
    epoch: (bot: string) => epoch + "." + (cuts.get(bot) ?? 0),
    // Ends what this bot is about to do with it. Access stays as it is.
    cut,
    // For the page. No values, whatever state it is in.
    state() {
      const kept = look();
      const called = kept && names(kept.entries);
      return {
        available: usable(),
        exists: box.exists(),
        locked: !kept,
        ...(kept && {
          minutes: kept.minutes,
          left: until - now(),
          notice,
          degraded: box.degraded(),
          entries: kept.entries.map((e) => ({
            ...listed(e, called!.get(e.id)),
            grants: e.grants.filter((g) => may(e, g.bot)),
          })),
        }),
      };
    },
    stay,
    setup: (passphrase: unknown) =>
      inTurn(async () => {
        ready();
        strong(passphrase);
        if (box.exists())
          throw new VaultError("There is a vault already.", 409);
        const kept: Kept = { version: 2, minutes: 5, entries: [] };
        try {
          await save(kept, passphrase);
          if (!revoked) await record(new Map([["*", randomUUID()]]));
          begin(kept);
        } finally {
          if (!open) forget();
        }
      }),
    // With `copy`, from the second copy, when the file itself is damaged.
    unlock: (passphrase: unknown, copy: unknown = false) =>
      inTurn(async () => {
        ready();
        if (!box.exists()) throw new VaultError("Create a vault first.", 404);
        // Another window may ask while it is open. It then starts over, and a
        // wrong passphrase leaves it locked.
        forget();
        try {
          const { kept, notice: news } = await attempt(passphrase, (typed) =>
            load(typed, copy === true),
          );
          begin(kept);
          notice = news;
        } catch (e) {
          if (!open) {
            forget();
            tell();
          }
          if (
            !copy &&
            e instanceof VaultError &&
            [403, 503].includes(e.status) &&
            !/newer version/.test(e.message) &&
            typeof passphrase === "string" &&
            passphrase.length <= 256 &&
            existsSync(file + ".copy") &&
            (await box.verifiedCopy(passphrase))
          )
            throw new VaultError(
              "Couldn’t open the primary vault. The second copy opens with this passphrase.",
              503,
              "copy",
            );
          throw e;
        }
      }),
    // Typed again for something that asks for it.
    confirm: (passphrase: unknown) =>
      inTurn(async () => {
        need();
        await attempt(passphrase, box.fits);
        confirmed = now() + fresh;
      }),
    rekey: (before: unknown, passphrase: unknown) =>
      inTurn(async () => {
        const kept = need();
        strong(passphrase);
        await attempt(before, box.fits);
        if (need() !== kept) throw new VaultError("Try again.", 409);
        await save(kept, passphrase);
        confirmed = now() + fresh;
      }),
    // Puts a vault that can't be opened out of the way, to start a new one. It is
    // renamed and never deleted.
    aside: () =>
      inTurn(async () => {
        if (look()) throw new VaultError("Lock the vault first.", 409);
        if (!box.exists()) throw new VaultError("There is no vault here.", 404);
        try {
          box.aside();
        } catch {
          throw new VaultError("Couldn’t move the vault’s file.", 503);
        }
      }),
    // A file that opens on any Mac with the code, which is shown once.
    backup: (passphrase: unknown) =>
      inTurn(async () => {
        const kept = need();
        await attempt(passphrase, box.fits);
        return backups.make(need() === kept ? kept.entries : [], now());
      }),
    wait: (minutes: unknown) =>
      change((kept) => {
        if (!waits.includes(minutes as number))
          throw new VaultError("Choose one of the times.");
        if ((minutes as number) > kept.minutes) sure();
        kept.minutes = minutes as number;
      }).then(stay),
    add: (kind: unknown, title: unknown, values: unknown) =>
      change((kept) => {
        if (!isKind(kind)) throw new VaultError("Choose what to add.");
        room(kept, 1);
        const entry = added({
          kind,
          title: titled(kind, title),
          values: tidy(kind, values),
        });
        checkLabels(kind, entry.title, entry.values);
        kept.entries.push(entry);
        return entry.id;
      }),
    edit: (id: unknown, revision: unknown, title: unknown, values: unknown) =>
      change((kept) => {
        const entry = current(kept, id, revision);
        const next = tidy(entry.kind, values, entry.values);
        // A grant belongs to exactly the version the owner saw.
        const revoked = entry.grants.length;
        if (title !== entry.title) delete entry.label;
        Object.assign(entry, {
          title: titled(entry.kind, title),
          values: next,
          revision: randomUUID(),
          changed: now(),
          grants: [],
        });
        checkLabels(entry.kind, entry.title, entry.values);
        return revoked;
      }),
    remove: (id: unknown, revision: unknown) =>
      change((kept) => {
        const entry = current(kept, id, revision);
        kept.entries = kept.entries.filter((e) => e !== entry);
      }),
    // What someone sees while they edit. Secrets are left out.
    details(id: unknown) {
      const { kind, values } = find(need(), id);
      return Object.fromEntries(
        kinds[kind].fields
          .filter((f) => !f.secret)
          .map((f) => [f.id, values[f.id] ?? ""]),
      );
    },
    // One value, because the person pressed Show or Copy.
    reveal(id: unknown, field: unknown) {
      const { kind, values } = find(need(), id);
      const box = kinds[kind].fields.find((f) => f.id === field);
      if (!box) throw new VaultError("There is nothing to show.");
      if (box.secret) sure();
      return values[field as string] ?? "";
    },
    grant: (id: unknown, revision: unknown, bot: Bot) =>
      change((kept) => {
        sure();
        const entry = current(kept, id, revision);
        const no = unusable(entry.kind, entry.values);
        if (no) throw new VaultError(no);
        if (!entry.grants.some((g) => g.bot === bot.id))
          entry.grants.push({
            bot: bot.id,
            since: now(),
            generation: generation(bot.id),
          });
      }),
    // Taking access away never depends on which version someone looked at.
    revoke: (id: unknown, bot: unknown) =>
      change((kept) => {
        const entry = find(kept, id);
        entry.revision = randomUUID();
        entry.grants = entry.grants.filter((g) => g.bot !== bot);
      }),
    // Everything this bot may use, also when the vault is locked and nobody can
    // change the entries. Counts at once and lasts.
    // Says whether there is a vault at all.
    async withdraw(bot: string) {
      cut(bot);
      if (!box.exists()) {
        if (!open) return false;
        lock();
        throw new VaultError(
          "The vault files are missing. Access couldn’t be updated.",
          503,
        );
      }
      const next = new Map(revoked ?? [["*", randomUUID()]]).set(
        bot,
        randomUUID(),
      );
      try {
        await record(next);
      } catch {
        throw new VaultError(
          "This bot can’t use the vault until Posse closes, but that couldn’t be saved. Try again.",
          503,
        );
      }
      // The durable record already counts. Trim the encrypted grants when
      // possible. A later unlock retries if a lock or write failure intervenes.
      if (look()) await change(clean).catch(() => {});
      return true;
    },
    // What one bot may use, for the page with its permissions.
    access(bot: unknown) {
      const kept = look();
      if (!kept)
        return { exists: box.exists(), locked: true, left: 0, entries: [] };
      const called = names(kept.entries);
      return {
        exists: true,
        locked: false,
        left: until - now(),
        entries: kept.entries.flatMap((e) => {
          const grant = may(e, String(bot));
          if (!grant) return [];
          const { id, kind, name, about } = listed(e, called.get(e.id));
          return [{ id, kind, name, about, used: grant.used }];
        }),
      };
    },
    async preview(name: unknown, text: unknown, code?: unknown) {
      need();
      picked = undefined;
      const started = epoch;
      const { found, skipped } = backups.isBackup(text)
        ? await backups.restore(text, code)
        : read(name, text);
      const kept = need();
      if (started !== epoch) throw new VaultError("The vault was locked.", 423);
      const known = new Set(kept.entries.map(same));
      const rows = found.map((entry) => {
        const key = same(entry);
        const twice = known.has(key);
        known.add(key);
        const { about, kind, title } = listed(added(entry));
        return { kind, title, about, twice };
      });
      picked = { token: randomUUID(), found, until: now() + 600000 };
      return { token: picked.token, rows, skipped };
    },
    take: (token: unknown, which: unknown) =>
      change((kept) => {
        const from = picked;
        if (!from || from.token !== token || now() >= from.until)
          throw new VaultError("Choose the file again.", 409);
        if (
          !Array.isArray(which) ||
          !which.length ||
          new Set(which).size !== which.length ||
          !which.every((i) => Number.isSafeInteger(i) && from.found[i])
        )
          throw new VaultError("Choose what to import.");
        room(kept, which.length);
        picked = undefined;
        for (const i of which) kept.entries.push(added(from.found[i]));
        return which.length;
      }),
    drop: () => void (picked = undefined),

    // For trusted code in the controller only, see personal-vault-use.ts. Nothing
    // comes back from a locked vault or without a grant.
    granted(bot: string) {
      const kept = look();
      if (!kept) return [];
      const called = names(kept.entries);
      return kept.entries
        .filter((e) => may(e, bot) && !unusable(e.kind, e.values))
        .map(({ id, kind, revision, values }) => ({
          id,
          kind,
          name: called.get(id)!,
          revision,
          host: values.host ?? "",
          has: kinds[kind].fields.flatMap((f) =>
            !f.secret && values[f.id] ? [f.id] : [],
          ),
        }));
    },
    // Whose entry it is, for the question in the chat. Only for the exact version
    // that would be used.
    card(bot: string, id: string, revision: string): [string, string][] {
      const all = look()?.entries ?? [];
      const entry = all.find((e) => e.id === id && e.revision === revision);
      if (!entry || !may(entry, bot)) return [];
      const rows = identity(entry.kind, entry.values);
      const about = JSON.stringify([entry.kind, rows]);
      const twin = all.some(
        (e) =>
          e !== entry &&
          JSON.stringify([e.kind, identity(e.kind, e.values)]) === about,
      );
      // Nothing else tells these two apart than when they were saved.
      return twin
        ? [...rows, ["Last changed", new Date(entry.changed).toISOString()]]
        : rows;
    },
    // Asked again right before it is used, for the exact version that was
    // allowed. Marks the use first, so there is none without a trace.
    use: (bot: string, id: string, revision: string) =>
      change((kept) => {
        const entry = kept.entries.find(
          (e) => e.id === id && e.revision === revision,
        );
        const grant = entry && may(entry, bot);
        if (!entry || !grant || unusable(entry.kind, entry.values))
          throw new VaultError("This bot may not use this entry anymore.", 403);
        grant.used = now();
        return { kind: entry.kind, values: { ...entry.values } };
      }),
    // Whether that yes still stands, once the use has been written down.
    stands: (bot: string, id: string, revision: string) =>
      !!look()?.entries.some(
        (e) => e.id === id && e.revision === revision && !!may(e, bot),
      ),
  };
}
export type PersonalVault = ReturnType<typeof personalVault>;
