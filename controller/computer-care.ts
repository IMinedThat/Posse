import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";

export type CareAction = "save" | "restore" | "reset" | "erase";
export type CareRequest = {
  op: CareAction | "show" | "delete" | "updates";
  account: string;
  id?: string;
  name?: string;
};
// Erasing can't be undone, so it takes a typed word as well as a press.
export const careWords: Record<
  CareAction | "delete",
  { doing: string; done: string; word?: string }
> = {
  save: { doing: "Saving a snapshot…", done: "Snapshot saved." },
  restore: {
    doing: "Restoring a snapshot…",
    done: "Snapshot restored. What was there before is saved as “Before restore”.",
  },
  reset: {
    doing: "Resetting this computer…",
    done: "This computer starts fresh. What was there before is saved as “Before reset”.",
  },
  erase: {
    doing: "Erasing this computer…",
    done: "This computer and its snapshots are erased.",
    word: "ERASE",
  },
  delete: { doing: "Deleting a snapshot…", done: "Snapshot deleted." },
};
const problems: Record<string, string> = {
  busy: "Another change to this computer is still running. Try again in a minute.",
  running: "This computer is still closing. Nothing was changed. Try again.",
  paused:
    "Control of this computer was never returned. Start it, return control, then try again. Nothing was changed.",
  full: "There are already 5 snapshots. Delete one first.",
  space: "There isn’t enough room for a safe copy, so nothing was changed.",
  large:
    "This computer holds more than 4 GB, which is too much for a snapshot. Nothing was changed.",
  missing: "That computer or snapshot is no longer there. Nothing was changed.",
  damaged:
    "This snapshot is damaged and can’t be restored. Nothing was changed.",
  unsafe: "This computer’s folder doesn’t look right, so nothing was changed.",
  leftover:
    "The change was made, but some old files are still being cleared. Open this page again to finish.",
  updates:
    "Couldn’t check for updates. Check the internet connection and try again.",
};

type Asked = {
  bot: string;
  what: CareAction | "delete";
  id?: string;
  generation: string;
};
// A yes counts once, for this bot, this change and the computer as it was
// shown, and only for two minutes.
export class Tickets {
  private open = new Map<string, Asked & { until: number }>();
  constructor(private now = () => Date.now()) {}
  issue(asked: Asked) {
    for (const [ticket, { bot, until }] of this.open)
      if (bot === asked.bot || until <= this.now()) this.open.delete(ticket);
    const ticket = randomUUID();
    this.open.set(ticket, { ...asked, until: this.now() + 120000 });
    return ticket;
  }
  redeem(ticket: unknown, bot: string): Asked | undefined {
    if (typeof ticket !== "string") return;
    const asked = this.open.get(ticket);
    if (!asked || asked.bot !== bot) return;
    this.open.delete(ticket);
    return asked.until > this.now() ? asked : undefined;
  }
}

// One request to the keeper. Names and IDs only travel on standard input.
export async function care(
  request: CareRequest,
  [program, ...args]: string[],
  guest: boolean,
): Promise<Record<string, unknown>> {
  if (guest) {
    const keeper = readFileSync(
      new URL("./keeper.py", import.meta.url),
    ).toString("base64");
    args.push(
      "sudo",
      "-n",
      "python3",
      "-I",
      "-c",
      `"import base64;exec(compile(base64.b64decode('${keeper}'),'keeper.py','exec'))"`,
    );
  }
  const answer = await new Promise<string>((done, fail) => {
    const child = spawn(program, args, { stdio: ["pipe", "pipe", "ignore"] });
    const timeout = setTimeout(() => child.kill(), 15 * 60000);
    let out = "";
    child.stdout.setEncoding("utf8").on("data", (part) => {
      if (out.length < 100000) out += part;
    });
    child.on("error", fail);
    child.on("close", () => {
      clearTimeout(timeout);
      done(out);
    });
    child.stdin.on("error", () => {});
    child.stdin.end(JSON.stringify(request));
  }).catch(() => "");
  let result;
  try {
    result = JSON.parse(answer);
  } catch {
    result = { problem: "" };
  }
  if (typeof result.problem === "string")
    throw Error(
      problems[result.problem] ??
        "The Linux computer couldn’t finish this. Look at its snapshots before trying again.",
    );
  return result;
}
