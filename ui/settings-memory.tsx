import { useEffect, useRef, useState } from "react";
import { api, type Roster } from "./bots.tsx";

const languages = [
  "English",
  "Spanish",
  "French",
  "German",
  "Italian",
  "Portuguese",
  "Dutch",
  "Arabic",
  "Hindi",
  "Chinese",
  "Japanese",
  "Korean",
];
const styles = ["Brief", "Conversational", "Detailed", "Formal"];
const limit = 2000;
const line = (label: string, value: string) => label + " · " + value;
const append = (...parts: string[]) =>
  parts
    .map((x) => x.trim())
    .filter(Boolean)
    .join("\n");

export function Personalization({
  bots,
  active,
}: {
  bots: Roster["bots"];
  active: string;
}) {
  const [selected, choose] = useState(active);
  const target = bots.find((b) => b.id === selected);
  return (
    <>
      <label className="setting-row">
        Personalize for
        <select
          value={target?.id ?? ""}
          onChange={(e) => choose(e.target.value)}
        >
          {!target && <option value="">Choose a bot</option>}
          {bots.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </select>
      </label>
      {target ? (
        <MemoryEditor key={target.id} bot={target.id} name={target.name} />
      ) : (
        <small>Choose an active bot to edit its memory.</small>
      )}
    </>
  );
}
function MemoryEditor({ bot, name }: { bot: string; name: string }) {
  const [saved, setSaved] = useState<{
      memory: string;
      identity_revision: number;
    }>(),
    [draft, edit] = useState(""),
    [source, paste] = useState(""),
    [review, preview] = useState<string[]>(),
    [error, fail] = useState(""),
    [busy, lock] = useState(false),
    [success, say] = useState(""),
    [reload, retry] = useState(0);
  const fileRun = useRef(0);
  useEffect(() => {
    let current = true;
    api("preferences", bot, { op: "list" })
      .then((r) => {
        if (
          typeof r.memory !== "string" ||
          !Number.isSafeInteger(r.identity_revision)
        )
          throw Error();
        if (current) {
          setSaved(r);
          edit(r.memory);
        }
      })
      .catch(() => {
        if (current) fail("Couldn’t load memory.");
      });
    return () => {
      current = false;
      fileRun.current++;
    };
  }, [bot, reload]);
  if (!saved)
    return error ? (
      <>
        <small role="alert">{error}</small>
        <button
          onClick={() => {
            fail("");
            retry(reload + 1);
          }}
        >
          Retry
        </button>
      </>
    ) : (
      <small role="status">Loading memory…</small>
    );
  function update(value: string) {
    edit(value);
    say("");
    fail("");
  }
  function pick(label: string, choices: string[]) {
    const lines = draft.split("\n");
    const value = choices.find((v) => lines.includes(line(label, v))) ?? "";
    return (
      <label className="setting-row">
        {label}
        <select
          value={value}
          onChange={(e) => {
            const remaining = lines
              .filter((x) => !choices.some((v) => line(label, v) === x))
              .join("\n");
            const preference = e.target.value
              ? line(label, e.target.value)
              : "";
            update(append(remaining, preference));
            preview(review?.filter((note) => note !== preference));
          }}
        >
          <option value="">No preference</option>
          {choices.map((v) => (
            <option key={v}>{v}</option>
          ))}
        </select>
      </label>
    );
  }
  async function read(file: File) {
    const request = ++fileRun.current;
    say("");
    fail("");
    if (file.size > 65536) {
      fail("Choose a text file up to 64 KB.");
      return;
    }
    try {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(
        await file.arrayBuffer(),
      );
      if (request !== fileRun.current) return;
      if (!text.trim() || text.includes("\0")) throw Error();
      paste(text);
    } catch {
      if (request === fileRun.current)
        fail("Choose a nonempty UTF-8 text file.");
    }
  }
  const existing = new Set(draft.split("\n").map((x) => x.trim()));
  const additions = [
    ...new Set(
      source
        .split(/\r\n?|\n/)
        .map((x) => x.trim())
        .filter(Boolean),
    ),
  ].filter((x) => !existing.has(x));
  const value = append(draft, ...(review ?? []));
  const excess = value.length - limit;
  return (
    <>
      <small>
        {name} uses these notes in regular chats, including with cloud models.
        Reply preferences are part of this bot’s memory. They leave the app
        language unchanged.
      </small>
      <fieldset className="settings-memory" disabled={busy}>
        <div className="preference-group">
          {pick("Reply language", languages)}
          {pick("Writing style", styles)}
        </div>
        <label>
          Memory for {name}
          <textarea
            rows={5}
            value={draft}
            onChange={(e) => {
              update(e.target.value);
              preview(undefined);
            }}
          />
        </label>
        <details
          onToggle={(e) => {
            if (!e.currentTarget.open) {
              paste("");
              preview(undefined);
              fileRun.current++;
            }
          }}
        >
          <summary>Import memory</summary>
          <small>
            Paste one note per line or choose a text file. Remove secrets and
            instructions you don’t trust. Nothing is imported until you save.
          </small>
          <input
            aria-label="Choose memory file"
            type="file"
            accept=".txt,.md,text/plain,text/markdown"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (f) {
                preview(undefined);
                paste("");
                void read(f);
              }
            }}
          />
          <textarea
            rows={3}
            aria-label="Notes to import"
            maxLength={65536}
            value={source}
            onChange={(e) => {
              fileRun.current++;
              paste(e.target.value);
              preview(undefined);
              say("");
              fail("");
            }}
          />
          {review === undefined ? (
            <button
              disabled={
                !additions.length ||
                additions.length > 100 ||
                source.includes("\0")
              }
              onClick={() => preview([])}
            >
              Review notes
            </button>
          ) : (
            <>
              <h4>Choose notes for {name}</h4>
              {additions.map((x) => (
                <label key={x}>
                  <input
                    type="checkbox"
                    checked={review.includes(x)}
                    onChange={(e) => {
                      preview(
                        e.target.checked
                          ? additions.filter(
                              (y) => y === x || review.includes(y),
                            )
                          : review.filter((y) => y !== x),
                      );
                      say("");
                    }}
                  />
                  {x}
                </label>
              ))}
              {!!review.length && (
                <>
                  <h4>After saving</h4>
                  <pre>{value}</pre>
                </>
              )}
            </>
          )}
          {source.trim() && !additions.length && (
            <small>These lines are already in memory.</small>
          )}
          {additions.length > 100 && (
            <small>Review up to 100 new lines at once.</small>
          )}
        </details>
        <small role="status">
          {excess > 0
            ? excess + " characters over the limit"
            : value.length + " / " + limit + " characters"}
        </small>
        {error && <small role="alert">{error}</small>}
        {success && <small role="status">{success}</small>}
        <div>
          <button
            className="white"
            disabled={
              value === saved.memory ||
              excess > 0 ||
              value.includes("\0") ||
              (!!source.trim() && !review?.length)
            }
            onClick={async () => {
              lock(true);
              fail("");
              say("");
              try {
                await api("preferences", bot, {
                  op: "memory",
                  value,
                  revision: saved.identity_revision,
                });
                fileRun.current++;
                paste("");
                preview(undefined);
                setSaved(undefined);
                retry((n) => n + 1);
                say("Memory saved for " + name + ".");
              } catch (e) {
                fail((e as Error).message);
              } finally {
                lock(false);
              }
            }}
          >
            {busy ? "Saving…" : value ? "Save memory" : "Erase memory"}
          </button>
          <button
            onClick={() => {
              fileRun.current++;
              update(saved.memory);
              paste("");
              preview(undefined);
            }}
          >
            Reset changes
          </button>
        </div>
      </fieldset>
    </>
  );
}
