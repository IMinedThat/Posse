import { useVaultLock } from "./vault-lock.ts";
import { useEffect, useRef, useState } from "react";
import { kinds, type VaultError } from "../controller/personal-vault-rules.ts";
import type { PersonalVault } from "../controller/personal-vault.ts";
import { request } from "./personal-vault.tsx";

type Seen = ReturnType<PersonalVault["access"]>;
// What one bot may use from the vault, in Settings under Permissions. Looking at
// it doesn't keep the vault open. Access is given on the entry itself.
export function VaultAccess({ bot }: { bot: string }) {
  const generation = useVaultLock();
  return generation.startsWith("pending-") ? (
    <small role="status">
      Waiting for Posse to confirm the vault is locked…
    </small>
  ) : (
    <AccessList key={generation} bot={bot} />
  );
}
function AccessList({ bot }: { bot: string }) {
  const [seen, set] = useState<Seen>();
  const [busy, wait] = useState(false);
  const [error, warn] = useState("");
  const seq = useRef(0);
  async function load(revoke?: string) {
    const mine = ++seq.current;
    wait(true);
    warn("");
    let problem = "";
    try {
      if (revoke) {
        const { data, status } = await request({
          op: "revoke",
          id: revoke,
          bot,
        });
        if (status !== 200)
          problem =
            (data as Partial<VaultError> & { error?: string }).error ??
            "Couldn’t change this. Try again.";
      }
      const { data, status } = await request({ op: "access", bot });
      if (mine !== seq.current) return;
      const next = data as unknown as Seen;
      if (status !== 200 || !Array.isArray(next.entries)) throw Error();
      set(next);
    } catch {
      problem ||= "Couldn’t read this. Try again.";
    } finally {
      if (mine === seq.current) {
        warn(problem);
        wait(false);
      }
    }
  }
  useEffect(() => {
    const again = () => void load();
    again();
    for (const news of ["focus", "posse-vault-locked"])
      window.addEventListener(news, again);
    return () => {
      ++seq.current;
      for (const news of ["focus", "posse-vault-locked"])
        window.removeEventListener(news, again);
    };
  }, [bot]);
  // The vault locks by itself, and then nothing in it stays on screen.
  useEffect(() => {
    if (!seen || seen.locked || !Number.isFinite(seen.left)) return;
    const timer = setTimeout(
      () => {
        set(undefined);
        void load();
      },
      Math.max(0, seen.left) + 10,
    );
    return () => clearTimeout(timer);
  }, [seen]);
  return (
    <>
      {!!seen?.entries.length && (
        <div className="preference-group" data-vault-private>
          {seen.entries.map((entry) => (
            <div className="permission-line" key={entry.id}>
              <div>
                {entry.name}
                <small>
                  {[
                    kinds[entry.kind].one,
                    entry.about,
                    entry.used &&
                      "Last approved " + new Date(entry.used).toLocaleString(),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </small>
              </div>
              <button
                type="button"
                disabled={busy}
                aria-label={"Revoke " + entry.name}
                onClick={() => void load(entry.id)}
              >
                Revoke
              </button>
            </div>
          ))}
        </div>
      )}
      {error ? (
        <small role="alert">{error}</small>
      ) : (
        <small>
          {!seen
            ? "Checking the vault…"
            : !seen.exists
              ? "You don’t have a vault."
              : seen.locked
                ? "The vault is locked, so this bot can’t use it. Unlock it in Settings, under Vault, to see what this bot has access to."
                : seen.entries.length
                  ? "Each use still asks you in the chat."
                  : "This bot has no access to entries in your vault."}
        </small>
      )}
    </>
  );
}
