import { useVaultLock } from "./vault-lock.ts";
import { useEffect, useRef, useState } from "react";
import {
  LockKeyhole,
  KeyRound,
  Contact,
  Braces,
  ChevronRight,
  Plus,
  FileUp,
} from "lucide-react";
import {
  backupStarts,
  kinds,
  titleMax,
  type Kind,
  type Next,
  type Values,
} from "../controller/personal-vault-rules.ts";
import type { PersonalVault, Bot } from "../controller/personal-vault.ts";
import "./personal-vault.css";

type State = ReturnType<PersonalVault["state"]>;
type Item = NonNullable<State["entries"]>[number];
type Preview = Awaited<ReturnType<PersonalVault["preview"]>>;
type Backup = Awaited<ReturnType<PersonalVault["backup"]>>;
type ResponseData = State & {
  error?: string;
  // What can be done about it.
  next?: Next;
  backup?: Backup;
  details?: Values;
  preview?: Preview;
  value?: string;
};
const icons = { login: KeyRound, contact: Contact, env: Braces };
const types = Object.keys(kinds) as Kind[];
const locked = { locked: true, exists: true, available: true };
export async function request(input: object) {
  const res = await fetch("/personal-vault", {
    method: "POST",
    headers: {
      "X-Posse-Protocol": "3",
      authorization: "Bearer " + sessionStorage.workspace,
    },
    body: JSON.stringify(input),
  });
  const data: ResponseData = await res.json();
  return { data, status: res.status };
}

export function PersonalVaultPanel({ bots }: { bots: Bot[] }) {
  const generation = useVaultLock();
  return generation.startsWith("pending-") ? (
    <small role="status">
      Waiting for Posse to confirm the vault is locked…
    </small>
  ) : (
    <VaultPanel key={generation} bots={bots} />
  );
}
function VaultPanel({ bots }: { bots: Bot[] }) {
  const [state, set] = useState<State>();
  const [error, warn] = useState("");
  const [busy, working] = useState(false);
  const [query, search] = useState("");
  const [filter, show] = useState<Kind | "">("");
  const [editor, edit] = useState<{
    kind: Kind;
    id?: string;
    details?: Values;
  }>();
  const [preview, review] = useState<Preview>();
  const [remove, confirm] = useState(false);
  const [changing, change] = useState<"passphrase" | "backup">();
  // What waits for the passphrase to be typed once more.
  const [held, hold] = useState<() => void>();
  // A backup someone chose, until its code is there.
  const [chosen, choose] = useState<{ name: string; text: string }>();
  const [backup, keep] = useState<Backup>();
  // The file is damaged and there is a second copy of it.
  const [copy, offer] = useState(false);
  const [starting, start] = useState(false);
  const [visible, reveal] = useState<{ field: string; value: string }>();
  const serial = useRef(0);
  const block = useRef<HTMLDivElement>(null);
  const entries = state?.entries ?? [];
  const item = entries.find((x) => x.id === editor?.id);
  function reset() {
    edit(undefined);
    review(undefined);
    confirm(false);
    change(undefined);
    hold(undefined);
    choose(undefined);
    keep(undefined);
    start(false);
    reveal(undefined);
    warn("");
  }
  function hide() {
    reset();
    set(locked);
    search("");
    show("");
  }
  async function run(
    op: string,
    body: object = {},
    then?: (data: ResponseData) => void,
  ) {
    const n = ++serial.current;
    working(true);
    warn("");
    try {
      const { data, status } = await request({ op, ...body });
      if (n !== serial.current) return;
      if (status !== 200) {
        if (status === 423) hide();
        if (data.next === "confirm")
          return hold(() => () => void run(op, body, then));
        if (data.next === "copy") offer(true);
        warn(data.error || "Couldn’t open the vault. Try again.");
        return;
      }
      if (op === "reveal")
        // Without this the page would lock before the vault does, and lose
        // what someone is typing.
        set((old) => old && { ...old, left: data.left });
      else {
        const {
          entries,
          exists,
          available,
          locked,
          minutes,
          left,
          notice,
          degraded,
        } = data;
        set({
          entries,
          exists,
          available,
          locked,
          minutes,
          left,
          notice,
          degraded,
        });
        if (locked) reset();
      }
      then?.(data);
    } catch {
      if (n === serial.current)
        warn(
          op === "lock"
            ? "Couldn’t confirm the lock. Reopen Vault and check its status."
            : "Couldn’t reach the vault. Try again.",
        );
    } finally {
      if (n === serial.current) working(false);
    }
  }
  useEffect(() => {
    void run("state");
    return () => {
      serial.current++;
    };
  }, []);
  useEffect(() => {
    if (!state || state.locked) return;
    const deadline = Date.now() + (state.left ?? 0);
    const expire = () => {
      if (Date.now() >= deadline) {
        hide();
        void run("state");
      }
    };
    const timer = setTimeout(expire, Math.max(0, deadline - Date.now()) + 10);
    const check = () => {
      reveal(undefined);
      expire();
    };
    // The Mac went to sleep or its screen is locked, and the vault is too.
    const away = () => {
      hide();
      void run("state");
    };
    window.addEventListener("posse-vault-locked", away);
    window.addEventListener("focus", check);
    window.addEventListener("blur", check);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("posse-vault-locked", away);
      window.removeEventListener("focus", check);
      window.removeEventListener("blur", check);
    };
  }, [state]);
  useEffect(() => {
    if (!visible) return;
    const timer = setTimeout(() => reveal(undefined), 15000);
    return () => clearTimeout(timer);
  }, [visible]);
  useEffect(() => {
    if (remove) return;
    block.current?.querySelector<HTMLElement>("[data-start]")?.focus();
  }, [editor, preview, changing, state?.locked, remove, held, chosen, backup]);
  const matching = entries.filter(
    (x) =>
      (!filter || filter === x.kind) &&
      [
        x.name,
        x.about,
        ...bots
          .filter((b) => x.grants.some((g) => g.bot === b.id))
          .map((b) => b.name),
      ]
        .join(" ")
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  );
  const back = (
    <button
      type="button"
      onClick={() => {
        if (preview) void run("drop");
        reset();
      }}
    >
      Back to vault
    </button>
  );
  const ref = item && { id: item.id, revision: item.revision };
  const pass = (label: string, name: string, current = false) => (
    <label>
      {label}
      <input
        data-start
        type="password"
        autoComplete={current ? "current-password" : "new-password"}
        required
        name={name}
        minLength={current ? 1 : 12}
        maxLength={256}
      />
    </label>
  );
  return (
    <div className="personal-vault" ref={block} aria-busy={busy}>
      {state && !state.locked && (
        <div className="pv-bar">
          {editor || preview || changing || held || chosen || backup ? (
            back
          ) : (
            <strong>
              {entries.length} {entries.length === 1 ? "entry" : "entries"}
            </strong>
          )}
          <button
            type="button"
            onClick={() => {
              // Locking doesn't wait, so a change that was being saved may not
              // have counted.
              const unsure = busy;
              hide();
              void run("lock", {}, () => {
                if (unsure)
                  warn(
                    "Posse was still busy when you locked the vault. Unlock it and check whether your last change is there.",
                  );
              });
            }}
          >
            <LockKeyhole size={15} />
            Lock now
          </button>
        </div>
      )}
      {held && state && !state.locked && (
        <fieldset disabled={busy}>
          <form
            autoComplete="off"
            onSubmit={(e) => {
              e.preventDefault();
              const passphrase = new FormData(e.currentTarget).get(
                "passphrase",
              );
              void run("confirm", { passphrase }, () => {
                hold(undefined);
                held();
              });
            }}
          >
            <div className="pv-intro">
              <LockKeyhole size={23} />
              <div>
                <strong>Enter your passphrase again</strong>
                <small>
                  Posse asks before it shows a secret, gives a bot access or
                  stays open longer.
                </small>
              </div>
            </div>
            {pass("Passphrase", "passphrase", true)}
            <div className="pv-line">
              <button className="pv-primary">Continue</button>
              <button type="button" onClick={() => hold(undefined)}>
                Cancel
              </button>
            </div>
          </form>
        </fieldset>
      )}
      {/* It stays while the passphrase is typed, with everything in its boxes. */}
      <fieldset disabled={busy} hidden={!!held}>
        {!state ? (
          busy ? (
            <small>Checking vault…</small>
          ) : (
            <button onClick={() => run("state")}>Try again</button>
          )
        ) : !state.available ? (
          <small>This vault needs the Mac Keychain.</small>
        ) : backup ? (
          <>
            <strong tabIndex={-1} data-start>
              Write down this code
            </strong>
            <pre data-code>{backup.code}</pre>
            <small>
              Only this code opens the backup, on any Mac. Posse shows it once
              and doesn’t keep it. Keep it away from the file, such as on paper.
              The backup doesn’t change when you change the vault. The code
              disappears when the vault locks. If you missed it, make another
              backup.
            </small>
            <button
              className="pv-primary"
              onClick={() => {
                const a = document.createElement("a");
                a.href = URL.createObjectURL(
                  new Blob([backup.file], { type: "application/octet-stream" }),
                );
                a.download = "Posse.posse-vault";
                a.click();
                setTimeout(() => URL.revokeObjectURL(a.href), 60000);
              }}
            >
              Save backup file
            </button>
          </>
        ) : chosen && !state.locked ? (
          <form
            autoComplete="off"
            onSubmit={(e) => {
              e.preventDefault();
              const code = new FormData(e.currentTarget).get("code");
              void run("preview", { ...chosen, code }, (d) => {
                choose(undefined);
                review(d.preview);
              });
            }}
          >
            <label>
              Code of this backup
              <input
                data-start
                required
                name="code"
                maxLength={80}
                autoComplete="off"
                spellCheck={false}
              />
            </label>
            <button className="pv-primary">Open backup</button>
          </form>
        ) : state.locked || changing ? (
          <form
            key={String(state.exists)}
            autoComplete="off"
            onSubmit={(e) => {
              e.preventDefault();
              const data = new FormData(e.currentTarget);
              if (changing === "backup")
                return void run(
                  "backup",
                  { before: data.get("before") },
                  (d) => {
                    change(undefined);
                    keep(d.backup);
                  },
                );
              if (
                (changing || !state.exists) &&
                data.get("passphrase") !== data.get("repeat")
              )
                return warn("The passphrases don’t match.");
              void run(
                changing ? "rekey" : state.exists ? "unlock" : "setup",
                {
                  passphrase: data.get("passphrase"),
                  before: data.get("before"),
                  copy,
                },
                () => {
                  offer(false);
                  reset();
                },
              );
            }}
          >
            <div className="pv-intro">
              <LockKeyhole size={23} />
              <div>
                <strong>
                  {changing
                    ? changing === "backup"
                      ? "Make a backup"
                      : "Change passphrase"
                    : state.exists
                      ? "Your vault is locked"
                      : "Keep private details on this Mac"}
                </strong>
                <small>
                  {changing === "backup"
                    ? "This makes a file with all entries that opens without this Mac’s keychain. Without a backup, losing this Mac or its keychain loses the vault."
                    : changing
                      ? "Copies of the vault from before, such as in Time Machine, can’t be opened anymore. Backups made here keep their own code."
                      : state.exists
                        ? "Bots can’t use saved entries while the vault is locked."
                        : "The vault only opens with your passphrase and a key in this Mac’s keychain together. Choose at least 12 characters. Posse can’t recover a forgotten passphrase, so make a backup later."}
                </small>
              </div>
            </div>
            {changing && pass("Current passphrase", "before", true)}
            {changing !== "backup" &&
              pass(
                changing ? "New passphrase" : "Passphrase",
                "passphrase",
                state.exists && !changing,
              )}
            {changing !== "backup" &&
              (changing || !state.exists) &&
              pass("Repeat passphrase", "repeat")}
            {copy && !changing && (
              <small>
                Posse keeps a second copy of the vault. Unlock opens that one
                now, and the damaged file is kept beside it.
              </small>
            )}
            <button className="pv-primary">
              {changing
                ? changing === "backup"
                  ? "Continue"
                  : "Save passphrase"
                : state.exists
                  ? copy
                    ? "Open second copy"
                    : "Unlock"
                  : "Create vault"}
            </button>
            {state.exists &&
              !changing &&
              (starting ? (
                <div className="pv-box">
                  <small>
                    Posse renames this vault’s files and deletes nothing. You
                    then create an empty vault and can import a backup. The old
                    one only opens again with its passphrase and this Mac’s
                    keychain.
                  </small>
                  <div className="pv-line">
                    <button
                      type="button"
                      onClick={() =>
                        run("aside", {}, () => {
                          offer(false);
                          reset();
                        })
                      }
                    >
                      Set aside and start new
                    </button>
                    <button type="button" onClick={() => start(false)}>
                      Cancel
                    </button>
                  </div>
                </div>
              ) : (
                <button type="button" onClick={() => start(true)}>
                  Can’t open it?
                </button>
              ))}
          </form>
        ) : preview ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const which = new FormData(e.currentTarget)
                .getAll("pick")
                .map(Number);
              void run("import", { token: preview.token, which }, () => {
                reset();
                search("");
                show("");
              });
            }}
          >
            <strong tabIndex={-1} data-start>
              Review import
            </strong>
            <small>
              Duplicates start unchecked. Importing adds entries and never
              replaces an existing one.
            </small>
            {preview.skipped.some((s) => s.column) && (
              <div className="pv-intro" role="note">
                <div>
                  <strong>Not everything in this file is imported</strong>
                  {preview.skipped
                    .filter((s) => s.column)
                    .map((s) => (
                      <small key={s.column}>{s.why}</small>
                    ))}
                  {preview.skipped.some((s) => s.codes) && (
                    <strong>
                      Move your two-factor codes to another app before you
                      delete them from the old one. Without them you can lose
                      access to those accounts.
                    </strong>
                  )}
                </div>
              </div>
            )}
            {preview.rows.map((row, i) => (
              <label key={i} className="pv-row">
                <input
                  type="checkbox"
                  name="pick"
                  value={i}
                  defaultChecked={!row.twice}
                />
                <span>
                  {row.title}
                  <small>
                    {kinds[row.kind].one}
                    {row.twice ? " · Possible duplicate" : ""} {row.about}
                  </small>
                </span>
              </label>
            ))}
            {preview.skipped
              .filter((s) => !s.column)
              .map((s) => (
                <small key={s.line}>
                  Skipped line {s.line} · {s.why}
                </small>
              ))}
            <small>
              A password export can be read by anyone who opens it. Check the
              imported entries first. Then delete the file and empty the Trash.
            </small>
            {!!preview.rows.length && (
              <button className="pv-primary">Import selected</button>
            )}
          </form>
        ) : editor ? (
          <>
            <form
              key={editor.id ?? editor.kind}
              autoComplete="off"
              onSubmit={(e) => {
                e.preventDefault();
                const data = new FormData(e.currentTarget);
                const values: Values = {};
                for (const f of kinds[editor.kind].fields) {
                  const value = String(data.get(f.id) ?? "");
                  if (item && f.secret && !value && !data.has("clear-" + f.id))
                    continue;
                  values[f.id] = value;
                }
                void run(
                  item ? "edit" : "add",
                  {
                    ...ref,
                    title: data.get("title"),
                    kind: editor.kind,
                    values,
                  },
                  () => {
                    reset();
                    search("");
                    show("");
                  },
                );
              }}
            >
              <strong>
                {item ? "Edit" : "New"} {kinds[editor.kind].one.toLowerCase()}
              </strong>
              {item && item.name !== item.title && (
                <small>
                  Another entry has the same name. Bots and their questions call
                  this one “{item.name}”.
                </small>
              )}
              <label>
                {kinds[editor.kind].title}
                <input
                  data-start
                  required
                  name="title"
                  defaultValue={item?.title}
                  maxLength={titleMax}
                />
              </label>
              {kinds[editor.kind].fields.map((f) => {
                const saved = f.secret && item?.has.includes(f.id);
                const props = {
                  name: f.id,
                  defaultValue: editor.details?.[f.id],
                  maxLength: f.max,
                  autoComplete: "off",
                  spellCheck: false,
                  placeholder: saved
                    ? "Leave blank to keep saved value"
                    : f.hint,
                };
                return (
                  <div key={f.id}>
                    <label>
                      {f.label}
                      {f.long ? (
                        <textarea {...props} rows={3} />
                      ) : (
                        <input
                          {...props}
                          type={f.secret ? "password" : "text"}
                        />
                      )}
                    </label>
                    {f.id === "site" && (
                      <small>Only the website origin is saved.</small>
                    )}
                    {f.id === "header" && (
                      <small>
                        Leave blank for Authorization (Bearer), or enter
                        X-API-Key.
                      </small>
                    )}
                    {saved && (
                      <div className="pv-line">
                        <button
                          type="button"
                          onClick={() =>
                            visible?.field === f.id
                              ? reveal(undefined)
                              : run("reveal", { ...ref, field: f.id }, (d) =>
                                  reveal({ field: f.id, value: d.value ?? "" }),
                                )
                          }
                        >
                          {visible?.field === f.id ? "Hide" : "Show"} saved{" "}
                          {f.label.toLowerCase()}
                        </button>
                        {f.id !== "value" && (
                          <label className="pv-row">
                            <input type="checkbox" name={"clear-" + f.id} />
                            Clear saved {f.label.toLowerCase()}
                          </label>
                        )}
                      </div>
                    )}
                    {visible?.field === f.id && <pre>{visible.value}</pre>}
                  </div>
                );
              })}
              {!!item?.grants.length && (
                <small>
                  Saving this entry removes all bot access. Grant access again
                  after saving.
                </small>
              )}
              <div className="pv-line">
                <button className="pv-primary">Save entry</button>
                {item && (
                  <button type="button" onClick={() => confirm(true)}>
                    Delete…
                  </button>
                )}
              </div>
            </form>
            {item && remove && (
              <div className="pv-box">
                <strong>Permanently delete {item.name}?</strong>
                <div className="pv-line">
                  <button autoFocus onClick={() => confirm(false)}>
                    Cancel
                  </button>
                  <button onClick={() => run("remove", ref, reset)}>
                    Delete entry
                  </button>
                </div>
              </div>
            )}
            {item && (
              <div className="pv-box">
                <strong>Bot access</strong>
                <small>
                  {item.unusable ||
                    (item.kind === "env"
                      ? "Each use needs your approval in chat. Posse sends the saved value to an address on " +
                        editor.details?.host +
                        " and returns only success or failure. Some services change something even then."
                      : "The bot sees the saved name. The question in the chat also shows whose entry it is. Each detail you approve goes to the bot’s model and chat history, and revoking access doesn’t erase it there. Passwords and notes stay private.")}
                </small>
                {item.grants.map((g) => (
                  <div className="pv-bar" key={g.bot}>
                    <span>
                      {bots.find((b) => b.id === g.bot)?.name ?? "Inactive bot"}
                      {g.used && (
                        <small>
                          Last approved {new Date(g.used).toLocaleString()}
                        </small>
                      )}
                    </span>
                    <button
                      onClick={() => run("revoke", { ...ref, bot: g.bot })}
                    >
                      Revoke
                    </button>
                  </div>
                ))}
                {!item.unusable && (
                  <form
                    key={item.grants.length}
                    onSubmit={(e) => {
                      e.preventDefault();
                      void run("grant", {
                        ...ref,
                        bot: new FormData(e.currentTarget).get("bot"),
                      });
                    }}
                  >
                    {bots.some(
                      (b) => !item.grants.some((g) => g.bot === b.id),
                    ) && (
                      <div className="pv-line">
                        <select
                          required
                          aria-label="Bot"
                          name="bot"
                          defaultValue=""
                        >
                          <option value="" disabled>
                            Choose a bot
                          </option>
                          {bots
                            .filter(
                              (b) => !item.grants.some((g) => g.bot === b.id),
                            )
                            .map((b) => (
                              <option key={b.id} value={b.id}>
                                {b.name}
                              </option>
                            ))}
                        </select>
                        <button>Grant access</button>
                      </div>
                    )}
                  </form>
                )}
              </div>
            )}
          </>
        ) : (
          <>
            <div className="pv-line">
              <input
                type="search"
                data-start
                aria-label="Search vault"
                placeholder="Search by name, website or bot"
                value={query}
                onChange={(e) => search(e.target.value)}
              />
              <select
                aria-label="Entry type"
                value={filter}
                onChange={(e) => show(e.target.value as Kind | "")}
              >
                <option value="">All types</option>
                {types.map((k) => (
                  <option key={k} value={k}>
                    {kinds[k].many}
                  </option>
                ))}
              </select>
            </div>
            <div className="pv-line">
              {types.map((kind) => (
                <button key={kind} onClick={() => edit({ kind })}>
                  <Plus size={14} />
                  {kinds[kind].one}
                </button>
              ))}
              <label className="pv-import">
                <FileUp size={15} />
                Import
                <input
                  type="file"
                  aria-label="Import file"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    e.target.value = "";
                    if (!file) return;
                    if (file.size > 2000000)
                      return warn("This file is too large.");
                    const n = serial.current;
                    try {
                      const text = await file.text();
                      if (n !== serial.current) return;
                      // A copy of a backup can have any name.
                      if (text.startsWith(backupStarts))
                        return choose({ name: file.name, text });
                      void run("preview", { name: file.name, text }, (d) =>
                        review(d.preview),
                      );
                    } catch {
                      warn("Couldn’t read this file.");
                    }
                  }}
                />
              </label>
            </div>
            <small>
              Import password CSV, .env, vCard or Posse backup files locally.
              Don’t save payment details.
            </small>
            {state.degraded && (
              <div role="alert">
                The second copy is missing or out of date. Make a backup and
                unlock again to retry the repair.
              </div>
            )}
            {state.notice && (
              <div className="pv-intro" role="status">
                <LockKeyhole size={20} />
                <span>
                  {state.notice === "protected"
                    ? "Your vault now needs both your passphrase and this Mac’s keychain. Bots start without access, so give it again where you want it. Copies from before, such as in Time Machine, still open with the keychain alone."
                    : "This copy may be out of date. Recent changes may be missing. Check your entries and give bots access again where you want it."}
                </span>
              </div>
            )}
            {!matching.length && (
              <div className="pv-intro">
                <KeyRound size={20} />
                {entries.length
                  ? "No matching entries."
                  : "Add a login, contact or environment secret to get started."}
              </div>
            )}
            {matching.map((x) => {
              const Icon = icons[x.kind];
              return (
                <button
                  key={x.id}
                  className="pv-row"
                  onClick={() =>
                    run("details", { id: x.id }, (d) =>
                      edit({ kind: x.kind, id: x.id, details: d.details }),
                    )
                  }
                >
                  <Icon size={18} />
                  <span>
                    {x.name}
                    <small>
                      {[
                        kinds[x.kind].one,
                        x.about,
                        x.grants.length
                          ? x.grants.length + " granted"
                          : "Only you",
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </small>
                  </span>
                  <ChevronRight size={15} />
                </button>
              );
            })}
            <div className="pv-box">
              <label>
                Lock after
                <select
                  value={state.minutes}
                  onChange={(e) =>
                    run("wait", { minutes: Number(e.target.value) })
                  }
                >
                  {[1, 5, 15, 60].map((m) => (
                    <option key={m} value={m}>
                      {m} minute{m === 1 ? "" : "s"}
                    </option>
                  ))}
                </select>
              </label>
              <small>
                The vault also locks when your Mac sleeps or its screen locks.
                Closing Settings leaves it open until then.
              </small>
              <div className="pv-line">
                <button onClick={() => change("passphrase")}>
                  Change passphrase
                </button>
                <button onClick={() => change("backup")}>Make a backup…</button>
              </div>
            </div>
          </>
        )}
      </fieldset>
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
