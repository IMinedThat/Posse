import { keyAuth, loopback, type Provider } from "../controller/providers.ts";
import type { Accounts, Plan } from "./accounts.tsx";

// Where someone is between opening a new Posse and their first message. It
// follows from what Posse knows, so a closed window or a restart in between
// comes back to the same place.
export type Step =
  "opening" | "choose" | "claude" | "waiting" | "starting" | "meet";
export function stepOf({
  state,
  ready,
  pick,
  skip,
}: {
  state?: Accounts;
  // The open bot has something to answer with.
  ready: boolean;
  // Claude needs a question of its own first.
  pick?: Plan;
  // A plan that is connected but doesn't work, so another one is wanted.
  skip?: Plan;
}): { step: Step; brand?: Plan } {
  if (ready) return { step: "meet" };
  if (!state) return { step: "opening" };
  if (state.signing) return { step: "waiting", brand: "chatgpt" };
  if (state.claudeSigning) return { step: "waiting", brand: "claude" };
  if (state.subscription && skip !== "chatgpt")
    return { step: "starting", brand: "chatgpt" };
  if (state.claude && skip !== "claude")
    return { step: "starting", brand: "claude" };
  return pick === "claude"
    ? { step: "claude", brand: "claude" }
    : { step: "choose" };
}

// One request that is useful without any app connected. It only waits in the
// message box, and the person can write something else.
export const firstRequest =
  "Help me plan my day. Start by asking what’s already fixed and what matters most to me.";

// What someone chose or typed before they were done.
export type Progress = {
  host?: "here" | "remote";
  chosen?: boolean;
  provider?: Provider;
  name?: string;
  request?: string;
  pick?: Plan;
  // A sign-in that was started and has not come back.
  waiting?: Plan;
};
const key = (workspace: string) => "posse.setup." + workspace;
export function progress(workspace: string): Progress {
  if (!workspace) return {};
  try {
    const found = JSON.parse(localStorage.getItem(key(workspace)) ?? "{}");
    const words = (value: unknown, most: number) =>
      typeof value === "string" ? value.slice(0, most) : undefined;
    const plan = (value: unknown) =>
      value === "chatgpt" || value === "claude" ? value : undefined;
    return {
      host:
        found.host === "here" || found.host === "remote"
          ? found.host
          : undefined,
      provider:
        keyAuth(found.provider) || loopback(found.provider)
          ? found.provider
          : undefined,
      chosen: found.chosen === true ? true : undefined,
      name: words(found.name, 40),
      request: words(found.request, 2000),
      pick: plan(found.pick),
      waiting: plan(found.waiting),
    };
  } catch {
    return {};
  }
}
export function keepProgress(workspace: string, now?: Progress) {
  if (!workspace) return;
  try {
    if (now && Object.values(now).some((x) => x !== undefined))
      localStorage.setItem(key(workspace), JSON.stringify(now));
    else localStorage.removeItem(key(workspace));
  } catch {}
}
