import { talkModel, type Talker } from "./talk.ts";
import { included, modelName, onPlan } from "./providers.ts";

// Where the words of a call go, said before anyone is asked to speak. It reads
// the same things as reply() in talk.ts and begin() in calls.ts, so it changes
// when they do.
export type CallRoute = {
  // Whether anything could answer at all.
  ready: boolean;
  // Who talks: a plan, or the model on this computer. The same one names the
  // call afterwards and writes what was asked for.
  talk: "chatgpt" | "claude" | "none";
  model: string;
  // The model on this computer takes over when the plan can't be reached. There
  // is no other fallback: words never go to a second service.
  backup: boolean;
  // Who does work that is asked for on the call.
  work: string;
  // That work is billed for each request, on the person's own key.
  billed: boolean;
};
export function callRoute({ auth, remote_model }: Talker): CallRoute {
  const local = talkModel();
  const plan = onPlan(auth) && !!remote_model;
  return {
    ready: onPlan(auth) || !!local,
    talk: plan ? (auth as "chatgpt" | "claude") : "none",
    model: modelName(plan ? remote_model : local),
    backup: plan && !!local,
    work: auth || "none",
    billed: !included(auth),
  };
}
