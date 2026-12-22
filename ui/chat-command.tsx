import { useEffect, useState } from "react";
import { api } from "./bots.tsx";
type Fact = { id: string; owner: string; note: string; recipients: string[] };
export function memoryCommand(text: string) {
  const correct =
    /^(?:please )?(?:correct|update) (?:your )?memory(?: about)?[ :]+(.+?) to (.+)$/i.exec(
      text.trim(),
    );
  if (correct)
    return {
      action: "correct",
      value: correct[1].trim(),
      replacement: correct[2].trim(),
    };
  const m =
    /^(?:hey[, ]+)?(?:please )?(remember|forget|show me what you remember)(?: that)?\b[ :]*(.*)$/i.exec(
      text.trim(),
    );
  if (!m || /^(?:to |me |how to )/i.test(m[2])) return;
  return { action: m[1].toLowerCase(), value: m[2].trim() };
}
export function MemoryCard({
  bot,
  source,
  revision,
  close,
}: {
  bot: string;
  source: string;
  revision?: number;
  close: (s: string) => void;
}) {
  const { action, value, replacement } = memoryCommand(source)!;
  const [error, fail] = useState(""),
    [busy, set] = useState(false),
    [facts, show] = useState<Fact[]>();
  useEffect(() => {
    let active = true;
    if (action !== "remember")
      api("preferences", bot, { op: "list" })
        .then((data) => {
          if (active)
            show(
              data.facts.filter(
                (f: Fact) =>
                  (!["correct", "forget"].includes(action) ||
                    f.owner === bot) &&
                  f.note.toLowerCase().includes(value.toLowerCase()),
              ),
            );
        })
        .catch(() => fail("Couldn’t load memory."));
    return () => {
      active = false;
    };
  }, [bot, action, value]);
  async function apply(id?: string) {
    set(true);
    try {
      await api("preferences", bot, {
        op: replacement ? "correctFact" : id ? "forgetFact" : "remember",
        id,
        revision,
        note: replacement ?? value,
        recipients: [],
      });
      close(
        replacement
          ? "Updated privately"
          : id
            ? "Memory removed"
            : "Saved to this bot’s memory",
      );
    } catch (e) {
      fail((e as Error).message);
      set(false);
    }
  }
  return (
    <>
      <p className="mine">{source}</p>
      <div className="action-card">
        {action === "remember" ? (
          <>
            <p>{value}</p>
            <small>
              Save only for this bot. Don’t include passwords or private keys.
            </small>
            <button
              disabled={busy || !value || value.length > 500}
              onClick={() => apply()}
            >
              Remember this
            </button>
          </>
        ) : facts?.length === 0 ? (
          <span>No matching memories.</span>
        ) : (
          facts?.map((f) => (
            <div className="choice" key={f.id}>
              <p>{f.note}</p>
              <small>
                {f.owner === bot
                  ? f.recipients.length
                    ? "Shared with " + f.recipients.length + " other bots"
                    : "Private to this bot"
                  : "Shared by another bot"}
              </small>
              {replacement && (
                <>
                  <p>{replacement}</p>
                  <small>
                    The new version stays private and keeps the original expiry.
                    Earlier messages stay in chat.
                  </small>
                  <button
                    disabled={busy || replacement.length > 500}
                    onClick={() => apply(f.id)}
                  >
                    Replace this memory
                  </button>
                </>
              )}
              {action === "forget" && (
                <button disabled={busy} onClick={() => apply(f.id)}>
                  Forget this
                </button>
              )}
            </div>
          ))
        )}
        <button disabled={busy} onClick={() => close("")}>
          Close
        </button>
        {error && <small role="alert">{error}</small>}
      </div>
    </>
  );
}
