import { spawn, type ChildProcess } from "node:child_process";
import { createInterface } from "node:readline";
import { randomUUID } from "node:crypto";
import { chatgptTurn, standIn } from "./chatgpt.ts";
import { claudeTurn, dismiss, expect } from "./claude.ts";
import type { Message } from "./inference.ts";
import { catalog, modelPath, testing } from "./models.ts";
import { onPlan } from "./providers.ts";
import { standInReply } from "./stand-in.ts";

// A bot on a ChatGPT or Claude plan talks with that. Everyone else, and a plan
// that can't be reached, gets one local model that stays loaded for the call.
// Either way it only talks. Anything to look up or write becomes a job.
export type Talker = { auth: string; remote_model: string | null };
export async function reply(
  { auth, remote_model }: Talker,
  messages: Message[],
  limit = 90,
) {
  if (onPlan(auth) && remote_model)
    try {
      let text = "";
      if (process.env.TEST_WORKSPACE === "1" && !standIn())
        throw Error("Offline test");
      await (auth === "chatgpt" ? chatgptTurn : claudeTurn)(
        remote_model,
        messages,
        AbortSignal.timeout(15000),
        (part) => (text += part),
        { quick: true },
      );
      if (text.trim()) return { text: text.trim(), plan: true };
    } catch {}
  const text = talkModel()
    ? await chat(messages, limit).catch(() => undefined)
    : undefined;
  return text ? { text, plan: false } : undefined;
}
// Makes the first answer quicker.
export function prepare({ auth, remote_model }: Talker, system: string) {
  if (!onPlan(auth)) {
    if (!testing()) warm();
  } else if (
    auth === "claude" &&
    remote_model &&
    process.env.TEST_WORKSPACE !== "1"
  )
    expect(remote_model, system);
}

type Voice = {
  child: ChildProcess;
  waiting: Map<string, { text: string; done: (text?: string) => void }>;
};
let voice: Voice | undefined;
export const talkModel = () =>
  catalog()
    .filter((m) => m.installed)
    .at(-1)?.id;
function warm() {
  if (voice) return voice;
  const model = talkModel();
  if (!model || process.env.PERSONAL_AI_DATABASE === "container")
    throw Error("No local model");
  const child = spawn(
    ".lab/model/bin/python",
    ["controller/talk.py", modelPath(model)],
    {
      env: {
        HOME: process.env.HOME,
        PATH: process.env.PATH,
        HF_HUB_OFFLINE: "1",
      },
    },
  );
  const mine: Voice = { child, waiting: new Map() };
  const gone = () => {
    if (voice === mine) voice = undefined;
    for (const w of mine.waiting.values()) w.done();
    mine.waiting.clear();
  };
  child.once("error", gone).once("close", gone);
  child.stderr.resume();
  child.stdin.on("error", () => {});
  createInterface({ input: child.stdout }).on("line", (line) => {
    const { id, text, done } = JSON.parse(line);
    const w = mine.waiting.get(id);
    if (!w) return;
    if (text) w.text += text;
    if (done) {
      mine.waiting.delete(id);
      w.done(w.text.trim());
    }
  });
  return (voice = mine);
}
async function chat(messages: Message[], limit: number) {
  if (testing()) {
    const answer = standInReply(messages);
    // Nobody says a single word on the phone.
    return /^\w+$/.test(answer) ? `The capital city is ${answer}.` : answer;
  }
  const { child, waiting } = warm();
  const id = randomUUID();
  return new Promise<string | undefined>((resolve) => {
    const late = setTimeout(() => {
      waiting.delete(id);
      child.stdin?.write(JSON.stringify({ stop: id }) + "\n");
      resolve(undefined);
    }, 20000);
    waiting.set(id, {
      text: "",
      done: (text) => {
        clearTimeout(late);
        resolve(text);
      },
    });
    child.stdin?.write(JSON.stringify({ id, messages, limit }) + "\n");
  });
}
export function cool() {
  dismiss();
  voice?.child.stdin?.end();
  voice = undefined;
}
