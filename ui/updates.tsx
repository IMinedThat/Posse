import { useEffect, useState } from "react";
import { visit } from "./visit.ts";

type Updates = {
  available: boolean;
  auto: boolean;
  state: "current" | "checking" | "downloading" | "ready" | "failed";
  version?: string;
  percent: number;
  checked?: number;
  manual: boolean;
};
export const page = "https://github.com/IMinedThat/Posse/releases";

export function useUpdates() {
  const [info, set] = useState<Updates>(),
    [note, say] = useState(""),
    [restarting, leave] = useState(false);
  async function ask(input: object) {
    const r = await fetch("/updates", {
      method: "POST",
      headers: {
        "X-Posse-Protocol": "3",
        authorization: "Bearer " + sessionStorage.workspace,
      },
      body: JSON.stringify(input),
    });
    if (r.ok) set(await r.json());
    return r.status;
  }
  const moving = info?.state === "checking" || info?.state === "downloading";
  const none = info?.available === false;
  useEffect(() => {
    if (none) return;
    const look = () => void ask({ op: "status" }).catch(() => {});
    look();
    const timer = setInterval(look, moving ? 1500 : 60000);
    return () => clearInterval(timer);
  }, [moving, none]);
  return {
    info,
    note,
    restarting,
    ask: (input: object) => {
      say("");
      const failed = () => say("Posse didn’t answer. Try again.");
      void ask(input).then((status) => {
        if (status < 200 || status >= 300) failed();
      }, failed);
    },
    restart() {
      say("");
      leave(true);
      void ask({ op: "restart" })
        .then((status) => {
          if (status === 200) return;
          leave(false);
          say(
            status === 423
              ? "A bot is still working. Try again when it’s done."
              : "Couldn’t restart. Quit Posse and open it again.",
          );
        })
        // The answer can lose the race with Posse closing.
        .catch(() => {});
    },
  };
}
// Sits above the account button, only while there is something to press.
export function UpdateReady() {
  const { info, note, restarting, restart } = useUpdates();
  if (!info?.available || info.state !== "ready") return null;
  return (
    <div className="update-ready" role="status">
      <span>{note || "Update ready"}</span>
      <button
        disabled={restarting}
        onClick={() => (info.manual ? void visit(page) : restart())}
      >
        {restarting ? "Restarting…" : info.manual ? "Download" : "Restart"}
      </button>
    </div>
  );
}
function words({ state, auto, manual, version, percent, checked }: Updates) {
  if (state === "checking") return "Looking for a newer version…";
  if (state === "downloading")
    return `Downloading Posse ${version}… ${percent}%`;
  if (state === "failed")
    return "Couldn’t get the update. Check your internet, then try again.";
  if (state === "ready")
    return manual
      ? `Posse ${version} is out, but this copy can’t replace itself. Download it and drag it into Applications. Your chats stay.`
      : `Posse ${version ?? ""} is ready. Restart now, or it installs when you quit. Your chats stay.`;
  if (checked) return "You have the newest version.";
  return auto
    ? "New versions download in the background and install when you quit. Your chats stay."
    : "Posse only looks for a new version when you ask.";
}
export function UpdateSettings({
  updates,
}: {
  updates: ReturnType<typeof useUpdates>;
}) {
  const { info, note, restarting, ask, restart } = updates;
  if (!info?.available) return null;
  const ready = info.state === "ready";
  return (
    <>
      <div className="preference-group">
        <button
          role="switch"
          aria-checked={info.auto}
          className="setting-row"
          onClick={() => ask({ op: "automatic", on: !info.auto })}
        >
          Update automatically
          <i />
        </button>
        <div className="setting-row update-row">
          <span role="status">{note || words(info)}</span>
          <button
            disabled={
              restarting ||
              info.state === "checking" ||
              info.state === "downloading"
            }
            onClick={() =>
              !ready
                ? ask({ op: "check" })
                : info.manual
                  ? void visit(page)
                  : restart()
            }
          >
            {restarting
              ? "Restarting…"
              : !ready
                ? "Check now"
                : info.manual
                  ? "Download"
                  : "Restart"}
          </button>
        </div>
      </div>
    </>
  );
}
