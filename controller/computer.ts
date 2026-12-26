import { createConnection } from "node:net";
import { spawn, execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import {
  care,
  careWords,
  Tickets,
  type CareAction,
  type CareRequest,
} from "./computer-care.ts";

type Action = {
  op: string;
  step?: string;
  url?: string;
  index?: number;
  generation?: string;
  token?: string;
  shared?: boolean;
  remote?: boolean;
  app?: string;
  text?: string;
  name?: string;
  id?: string;
  care?: string;
  ticket?: string;
  typed?: string;
};
const data = process.env.PERSONAL_AI_DATA;
const pointer = data && resolve(data, "computer-runtime");
const lab =
  pointer && existsSync(pointer)
    ? readFileSync(pointer, "utf8").trim()
    : resolve(".lab");
const test = process.env.TEST_WORKSPACE === "1";
// Checks talk to a pretend screen on a socket of their own.
const pretend = test ? process.env.TEST_DISPLAY : undefined;
const hostSocket = pretend || "/run/posse/display.sock";
const hosted =
  (!!pretend || process.env.PERSONAL_AI_DATABASE === "container") &&
  existsSync(hostSocket);
const enabled =
  hosted ||
  (!process.env.PERSONAL_AI_DATABASE?.startsWith("compose") &&
    existsSync(lab + "/computers-enabled") &&
    (!test || process.env.CHECK_COMPUTERS === "1"));
const keeperPath = fileURLToPath(new URL("./keeper.py", import.meta.url));
const ssh = lab + "/lima/trial/ssh.config";
const remoteConfig = resolve(data || lab, "remote-computer.conf");
const remoteEnabled = test
  ? enabled && process.env.TEST_SECOND_DISPLAY === "1"
  : existsSync(remoteConfig);
const remoteArgs = [
  "-F",
  test ? ssh : remoteConfig,
  "-T",
  "-o",
  "BatchMode=yes",
  "-o",
  "StrictHostKeyChecking=yes",
  "-o",
  "ForwardAgent=no",
  "-o",
  "ClearAllForwardings=yes",
  "-o",
  "ConnectTimeout=8",
  // The first name of the app. Owners have it in their SSH configuration.
  test ? "lima-trial" : "anybot-computer",
];
let boot: Promise<void> | undefined;
async function start() {
  const env = {
    ...process.env,
    LIMA_HOME: lab + "/lima",
    PATH: lab + "/bin:" + process.env.PATH,
  };
  const run = promisify(execFile);
  try {
    await run("limactl", ["shell", "trial", "--", "true"], {
      env,
      timeout: 6000,
    });
  } catch {
    await run("limactl", ["start", "--tty=false", "trial"], {
      env,
      timeout: 100000,
    });
  }
}

class Problem extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
const expired = () =>
  new Problem(409, "The controls changed. Refresh the screen and try again.");
// A single request can be in flight on each SSH pipe. No work is replayed.
const customRole = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const validRole = (id: string) =>
  id === "main" || id === "scout" || customRole.test(id);
function guestAccount(role: string) {
  const suffix = test ? "-test" : data ? "-preview" : "";
  if (role !== "shared" && !validRole(role)) throw expired();
  const label = customRole.test(role)
    ? "b" + createHash("sha256").update(role).digest("hex").slice(0, 16)
    : role;
  return { account: "pai" + suffix + "-" + label, group: "pai-files" + suffix };
}
// First explicit open creates one login-disabled account in the private Linux
// guest. Never derive SSH arguments from user-entered names or categories.
async function prepare(role: string) {
  if (!customRole.test(role)) return;
  const { account, group } = guestAccount(role);
  const script = [
    "set -eu",
    "if ! id " + account + " >/dev/null 2>&1; then",
    "sudo -n useradd -K SUB_UID_COUNT=0 -K SUB_GID_COUNT=0 -K HOME_MODE=0700 --create-home --user-group --groups " +
      group +
      " --shell /usr/sbin/nologin " +
      account,
    "fi",
    "test $(stat -c %a /home/" + account + ") = 700",
    "test $(stat -c %U /home/" + account + ") = " + account,
  ].join("\n");
  await promisify(execFile)("ssh", ["-F", ssh, "-T", "lima-trial", script], {
    timeout: 15000,
  });
}
function channel(role: string, remote: boolean) {
  const { account } = guestAccount(role);
  if (hosted && !remote) {
    const stream = createConnection(hostSocket);
    stream.write(account.slice(4) + "\n");
    return displayStream(stream, stream, () => stream.destroy(), stream);
  }
  const browser = readFileSync(
    new URL("../computers/browser.cjs", import.meta.url),
  ).toString("base64");
  const helper = Buffer.from(
    "BROWSER_SOURCE='" +
      browser +
      "'\n" +
      readFileSync(new URL("../computers/screen.py", import.meta.url), "utf8"),
  ).toString("base64");
  const process = spawn(
    "ssh",
    [
      ...(remote ? remoteArgs : ["-F", ssh, "-T", "lima-trial"]),
      "sudo",
      "-n",
      "-H",
      "-u",
      account,
      "dbus-run-session",
      "--",
      "python3",
      "-I",
      "-c",
      `"import base64;exec(compile(base64.b64decode('${helper}'),'screen.py','exec'))"`,
    ],
    { stdio: ["pipe", "pipe", "ignore"] },
  );
  process.on("error", () => process.kill());
  return displayStream(
    process.stdout,
    process.stdin,
    () => process.kill(),
    process,
  );
}
function displayStream(
  input: NodeJS.ReadableStream,
  output: NodeJS.WritableStream,
  kill: () => void,
  life: NodeJS.EventEmitter,
) {
  const closed = new Promise<void>((done) => life.once("close", () => done()));
  const lines = createInterface({ input })[Symbol.asyncIterator]();
  output.on("error", kill);
  input.on("error", kill);
  return {
    close() {
      output.end();
    },
    // The browser saves its last cookies while the display goes away.
    async ended() {
      output.end();
      const timeout = setTimeout(kill, 20000);
      await closed;
      clearTimeout(timeout);
    },
    async call(data: Action) {
      const timeout = setTimeout(kill, 25000);
      try {
        output.write(JSON.stringify(data) + "\n");
        let line = await lines.next();
        while (!line.done && line.value.startsWith("SpiRegistry "))
          line = await lines.next();
        if (line.done) throw Error();
        const response = JSON.parse(line.value);
        if (response.error)
          throw new Problem(
            422,
            "The desktop could not complete that action. Check the screen before retrying.",
          );
        return response.value;
      } finally {
        clearTimeout(timeout);
      }
    },
  };
}
class Display {
  pipe?: ReturnType<typeof channel>;
  generation: string = randomUUID();
  controller = "";
  until = 0;
  paused = false;
  holder = "";
  queue = Promise.resolve();
  count = 0;
  barrier = false;
  // Turned off by the person. Only looking doesn't turn it on again.
  off = false;
  care?: CareAction;
  last?: { what: CareAction; ok: boolean; text: string; at: number };
  task?: {
    id: string;
    bot: string;
    detail: string;
    abort: AbortController;
    cancel: () => void;
  };
  constructor(
    readonly role: string,
    readonly remote = false,
  ) {}
  invalidate() {
    this.controller = "";
    this.generation = randomUUID();
  }
  async perform(bot: string, d: Action, internal?: string) {
    if (this.care) {
      if (d.op === "preview" || d.op === "frame")
        return this.resting("care", careWords[this.care].doing);
      throw new Problem(423, careWords[this.care].doing);
    }
    if (d.op === "automate" && (!internal || internal !== this.task?.id))
      throw expired();
    if (
      this.task &&
      ["open", "draft", "publish", "release", "shutdown", "restart"].includes(
        d.op,
      )
    )
      throw expired();
    if (
      this.count >= 20 &&
      d.op !== "take" &&
      !(internal && d.step === "freeze")
    )
      throw new Problem(429, "Wait for the screen to catch up.");
    const transition = [
      "take",
      "resume",
      "leave",
      "release",
      "shutdown",
      "restart",
    ].includes(d.op);
    if (transition) {
      if (
        this.barrier ||
        this.generation !== d.generation ||
        (this.role === "shared" && this.holder !== bot) ||
        (["take", "shutdown", "restart"].includes(d.op) &&
          this.controller &&
          Date.now() < this.until) ||
        (["resume", "leave"].includes(d.op) &&
          (!this.controller || d.token !== this.controller))
      )
        throw expired();
      this.barrier = true;
      if (d.op === "take" && this.task) {
        this.task.cancel();
        this.task.abort.abort();
      }
    }
    this.count++;
    const result = this.queue
      .then(() => {
        if (
          this.barrier &&
          ["draft", "publish", "open", "input"].includes(d.op)
        )
          throw expired();
        if (
          d.op === "automate" &&
          (this.barrier ||
            !this.task ||
            this.task.id !== internal ||
            (this.task.abort.signal.aborted && d.step !== "freeze"))
        )
          throw expired();
        return this.handle(bot, d);
      })
      .finally(() => {
        this.count--;
        if (transition) this.barrier = false;
      });
    this.queue = result.then(
      () => {},
      () => {},
    );
    return result;
  }
  resting(mode: "off" | "care", detail?: string) {
    return {
      generation: this.generation,
      task: undefined,
      mode,
      detail,
      value: null,
    };
  }
  async stop() {
    const pipe = this.pipe;
    this.pipe = undefined;
    this.invalidate();
    await pipe?.ended();
  }
  // Maintenance has the computer to itself. Everything already asked for ends
  // first, the display closes, and nothing new starts until the guest answers.
  maintain(
    generation: unknown,
    what: CareAction,
    work: () => Promise<unknown>,
  ) {
    if (this.controller && Date.now() >= this.until) this.invalidate();
    if (this.care || this.barrier || this.generation !== generation)
      throw expired();
    if (this.task)
      throw new Problem(423, "Stop the task on this computer first.");
    if (this.controller || (this.pipe && this.paused))
      throw new Problem(423, "Return control of this computer first.");
    this.care = what;
    this.barrier = true;
    void this.finishCare(generation, what, work);
  }
  private async finishCare(
    generation: unknown,
    what: CareAction,
    work: () => Promise<unknown>,
  ) {
    try {
      await this.queue;
      if (
        this.generation !== generation ||
        this.paused ||
        this.task ||
        this.controller
      )
        throw expired();
      await this.stop();
      await work();
      // An erased computer stays off until somebody wants a new one.
      if (what === "erase") this.off = true;
      this.last = {
        what,
        ok: true,
        text: careWords[what].done,
        at: Date.now(),
      };
    } catch (e) {
      this.last = {
        what,
        ok: false,
        text:
          e instanceof Problem
            ? e.message
            : "The Linux computer didn’t answer. Look at its snapshots before trying again.",
        at: Date.now(),
      };
    } finally {
      this.barrier = false;
      this.care = undefined;
    }
  }
  async handle(bot: string, d: Action) {
    // Check inside the display queue. A passive thumbnail must never boot a
    // guest, claim a shared browser, or extend a takeover lease.
    if (d.op === "preview") {
      if (this.role === "shared" || !this.pipe || this.barrier)
        return { value: null, ...(this.off && { mode: "off" as const }) };
      d = { op: "frame" };
    }
    if (this.off && d.op === "frame") return this.resting("off");
    if (d.op === "shutdown" || d.op === "restart") {
      if (
        this.role === "shared" ||
        this.remote ||
        this.controller ||
        this.paused ||
        !this.pipe
      )
        throw expired();
      await this.stop();
      this.off = d.op === "shutdown";
      if (this.off) return this.resting("off");
      d = { op: "state" };
    }
    if (this.role === "shared" && this.holder !== bot) {
      if (this.holder)
        throw new Problem(423, "The other bot is using the shared login.");
      if (d.op !== "claim") throw expired();
      this.holder = bot;
      this.invalidate();
    }
    try {
      if (!this.pipe) {
        if (!["claim", "state", "frame"].includes(d.op)) throw expired();
        this.off = false;
        if (!this.remote && !hosted) {
          await (boot ??= start().finally(() => {
            boot = undefined;
          }));
          await prepare(this.role);
        }
        this.pipe = channel(this.role, this.remote);
        this.paused = await this.pipe.call({ op: "state" });
      }
      if (this.role === "shared" && d.op === "claim") {
        if (!(await this.pipe.call({ op: "claim", name: bot }))) {
          this.holder = "";
          throw new Problem(423, "The other bot is using the shared login.");
        }
      }
      const call = (action: Action) => this.pipe!.call(action);
      if (this.controller && Date.now() >= this.until) this.invalidate();
      const owns = () => !!this.controller && this.controller === d.token;
      let value;
      if (d.op === "frame") {
        value = await call({ op: "frame" });
        if (owns() && d.generation === this.generation)
          this.until = Date.now() + 12000;
      } else if (d.op !== "state" && d.op !== "claim") {
        if (this.generation !== d.generation) throw expired();
        if (d.op === "take") {
          if (this.controller)
            throw new Problem(423, "Another window has control.");
          // All earlier input has drained. Reject queued commands from the previous generation.
          this.invalidate();
          this.paused = true;
          await call({ op: "pause" });
          this.controller = randomUUID();
          this.until = Date.now() + 12000;
          value = this.controller;
        } else if (d.op === "resume" || d.op === "leave") {
          if (!owns()) throw expired();
          this.invalidate();
          if (d.op === "resume") {
            await call({ op: "resume" });
            this.paused = false;
          }
        } else if (["tabs", "activate", "selection"].includes(d.op)) {
          if (!owns() || this.role === "shared") throw expired();
          value = await call(d);
        } else if (d.op === "input" || d.op === "checkStep") {
          if (!owns() || (d.op === "checkStep" && this.role === "shared"))
            throw expired();
          value = await call(d);
        } else if (
          d.op === "release" &&
          this.role === "shared" &&
          !this.paused
        ) {
          await call({ op: "release" });
          this.holder = "";
          this.invalidate();
        } else if (
          !this.paused &&
          ["automate", "open", "draft", "publish", "read", "list"].includes(
            d.op,
          )
        ) {
          if (d.op === "draft" || d.op === "publish") {
            if (
              typeof d.text !== "string" ||
              !d.text.trim() ||
              /[\x00-\x08\x0b-\x1f]/.test(d.text)
            )
              throw new Problem(400, "Check the text.");
          }
          value = await call(d);
        } else throw expired();
      }
      return {
        generation: this.generation,
        task: this.task
          ? { id: this.task.id, detail: this.task.detail }
          : undefined,
        mode:
          owns() || d.op === "take"
            ? "manual"
            : this.controller
              ? "busy"
              : this.paused
                ? "paused"
                : "view",
        value,
      };
    } catch (error) {
      if (error instanceof Problem) throw error;
      this.task?.abort.abort();
      this.pipe?.close();
      this.pipe = undefined;
      this.holder = "";
      this.invalidate();
      throw new Problem(
        503,
        "The Linux desktop disconnected. Reconnect to check its state.",
      );
    }
  }
}
const displays: Record<string, Display> = {
  main: new Display("main"),
  scout: new Display("scout"),
  shared: new Display("shared"),
};
const remotes = new Map<string, Display>();
export function holdsSharedLogin(bot: string) {
  return displays.shared.holder === bot;
}
export function detachDisplay(bot: string) {
  const other = remotes.get(bot);
  other?.invalidate();
  other?.pipe?.close();
  remotes.delete(bot);
  const display = displays[bot];
  if (display) {
    display.invalidate();
    display.pipe?.close();
    display.pipe = undefined;
    if (customRole.test(bot)) delete displays[bot];
  }
  if (displays.shared.holder === bot) {
    displays.shared.invalidate();
    displays.shared.pipe?.close();
    displays.shared.pipe = undefined;
    displays.shared.holder = "";
  }
}
export function reserveComputer(
  bot: string,
  id: string,
  generation: string,
  shared: boolean,
  cancel: () => void,
) {
  if (!enabled || !validRole(bot)) return false;
  const d = displays[shared ? "shared" : bot];
  if (!d) return false;
  if (
    !d.pipe ||
    d.task ||
    d.generation !== generation ||
    d.paused ||
    d.barrier ||
    d.controller ||
    (shared && d.holder !== bot)
  )
    return false;
  d.task = {
    id,
    bot,
    detail: "Starting computer…",
    abort: new AbortController(),
    cancel,
  };
  return true;
}
export function computerLease(
  bot: string,
  id: string,
  shared: boolean,
  generation: string,
) {
  const d = displays[shared ? "shared" : bot],
    task = d.task;
  if (
    !task ||
    task.bot !== bot ||
    task.id !== id ||
    d.generation !== generation
  )
    throw expired();
  return {
    signal: task.abort.signal,
    progress(detail: string) {
      task.detail = detail;
    },
    async step(
      step: string,
      options: { url?: string; index?: number; text?: string } = {},
    ) {
      task.abort.signal.throwIfAborted();
      const result = await d.perform(
        bot,
        { op: "automate", generation, step, ...options },
        id,
      );
      task.abort.signal.throwIfAborted();
      return result.value;
    },
  };
}
export async function finishComputer(id: string) {
  const d = Object.values(displays).find((d) => d.task?.id === id);
  const task = d?.task;
  if (!d || !task) return;
  task.abort.abort();
  try {
    if (!d.barrier && !d.paused && d.pipe)
      await d.perform(
        task.bot,
        { op: "automate", step: "freeze", generation: d.generation },
        id,
      );
  } catch {
  } finally {
    if (d.task === task) d.task = undefined;
  }
}
export function closeComputers() {
  for (const display of remotes.values()) display.pipe?.close();
  for (const display of Object.values(displays)) display.pipe?.close();
}
const keeperTest = test ? process.env.TEST_KEEPER : undefined;
const cares = !!keeperTest || (!test && !hosted);
const keep = async (request: CareRequest) => {
  if (!keeperTest)
    await (boot ??= start().finally(() => {
      boot = undefined;
    }));
  try {
    return await care(
      request,
      keeperTest
        ? ["python3", "-I", keeperPath, ...keeperTest.split(":")]
        : ["ssh", "-F", ssh, "-T", "lima-trial"],
      !keeperTest,
    );
  } catch (e) {
    throw new Problem(422, (e as Error).message);
  }
};
const tickets = new Tickets();
// Snapshots, a clean start and what is installed. Only for a bot's private
// computer in the Linux guest on this Mac. Never this Mac, the shared login or
// a remote computer.
async function look(bot: string, d: Display, data: Action) {
  const account = guestAccount(bot).account;
  const now = () => ({
    supported: cares,
    generation: d.generation,
    working: d.care && { what: d.care, text: careWords[d.care].doing },
    last: d.last,
  });
  if (data.op === "careState") return now();
  if (!cares) throw expired();
  if (d.care) throw new Problem(423, careWords[d.care].doing);
  if (data.op === "care")
    return { ...now(), ...(await keep({ op: "show", account })) };
  if (data.op === "careUpdates")
    return { ...now(), ...(await keep({ op: "updates", account })) };
  if (data.op === "careSave") {
    const name = typeof data.name === "string" ? data.name.trim() : "";
    if (!name || name.length > 60 || /[\p{Cc}\p{Cf}]/u.test(name))
      throw new Problem(400, "Give the snapshot a name of up to 60 letters.");
    return begin("save", { op: "save", account, name });
  }
  if (data.op === "careAsk") {
    const { care: what, id } = data;
    if (
      (what !== "restore" &&
        what !== "delete" &&
        what !== "reset" &&
        what !== "erase") ||
      ((what === "restore" || what === "delete") &&
        (typeof id !== "string" || !/^[a-f0-9]{16}$/.test(id)))
    )
      throw new Problem(400, "Choose a snapshot.");
    if (
      data.generation !== d.generation ||
      d.task ||
      d.controller ||
      d.paused ||
      d.barrier
    )
      throw expired();
    return {
      ticket: tickets.issue({ bot, what, id, generation: d.generation }),
      word: careWords[what].word,
    };
  }
  if (data.op === "careDo") {
    const asked = tickets.redeem(data.ticket, bot);
    if (
      !asked ||
      asked.generation !== d.generation ||
      d.task ||
      d.controller ||
      d.paused ||
      d.barrier
    )
      throw new Problem(
        409,
        "This took too long or something changed. Ask again.",
      );
    const { word } = careWords[asked.what];
    if (word && data.typed !== word)
      throw new Problem(400, "Type " + word + " to go on.");
    if (asked.what === "delete")
      return {
        ...now(),
        ...(await keep({ op: "delete", account, id: asked.id })),
      };
    return begin(asked.what, { op: asked.what, account, id: asked.id });
  }
  throw new Problem(400, "Invalid request.");

  // The answer comes right away. The window asks how it is going.
  function begin(what: CareAction, request: CareRequest) {
    const generation = data.op === "careSave" ? data.generation : d.generation;
    d.maintain(generation, what, () => keep(request));
    return now();
  }
}
export async function computer(bot: string, data: Action) {
  if (data?.op === "targets")
    return {
      status: 200,
      body: {
        local: enabled,
        remote: remoteEnabled,
        maintenance: enabled && cares,
      },
    };
  if (data?.remote === true ? !remoteEnabled : !enabled)
    return {
      status: 503,
      body: { error: "Linux computer not configured for this workspace." },
    };
  if (!data || typeof data.op !== "string" || !validRole(bot))
    return { status: 400, body: { error: "Invalid request." } };
  const caring = data.op.startsWith("care");
  if (data.remote === true) {
    if (
      data.shared ||
      caring ||
      data.op === "preview" ||
      data.op === "automate"
    )
      return {
        status: 400,
        body: { error: "Choose a private remote display." },
      };
    if (!remotes.has(bot)) remotes.set(bot, new Display(bot, true));
  }
  if (!displays[bot] && data.op === "preview")
    return { status: 200, body: { value: null } };
  if (!displays[bot]) displays[bot] = new Display(bot);
  const display =
    data.remote === true
      ? remotes.get(bot)!
      : displays[data.shared === true ? "shared" : bot];
  try {
    if (caring) {
      if (display.role === "shared") throw expired();
      return { status: 200, body: await look(bot, display, data) };
    }
    return { status: 200, body: await display.perform(bot, data) };
  } catch (e) {
    if (e instanceof Problem)
      return { status: e.status, body: { error: e.message } };
    throw e;
  }
}

// Separate from desktop input. Only the owner API may invoke the sandbox broker.
const boxBusy = new Set<string>();
export async function sandbox(
  bot: string,
  input: Record<string, unknown>,
  key: string,
) {
  const { op, name, data, command } = input ?? {};
  if (!enabled || !existsSync(lab + "/boxes-enabled"))
    return {
      status: 503,
      body: {
        error: "Install the Linux sandbox first. See the computer setup guide.",
      },
    };
  if (
    typeof op !== "string" ||
    ![
      "start",
      "status",
      "reset",
      "run",
      "install",
      "upload",
      "download",
      "unmount",
    ].includes(op) ||
    (op === "run" &&
      (typeof command !== "string" ||
        !command.trim() ||
        command.length > 4000 ||
        command.includes("\0"))) ||
    (op === "upload" && (typeof data !== "string" || data.length > 1398104))
  )
    return { status: 400, body: { error: "Check the command or file size." } };
  if (boxBusy.has(bot))
    return { status: 409, body: { error: "The terminal is busy." } };
  boxBusy.add(bot);
  try {
    await (boot ??= start().finally(() => {
      boot = undefined;
    }));
    const body = await new Promise<Record<string, unknown>>((ok, fail) => {
      const child = execFile(
        "ssh",
        [
          "-F",
          ssh,
          "-T",
          "lima-trial",
          "sudo",
          "-n",
          "python3",
          "-I",
          "/opt/personal-ai/box.py",
        ],
        { timeout: 30000, maxBuffer: 1600000 },
        (err, out) => {
          if (err) return fail(err);
          try {
            ok(JSON.parse(out));
          } catch {
            fail(Error());
          }
        },
      );
      child.stdin!.on("error", () => {});
      child.stdin!.end(JSON.stringify({ key, op, name, data, command }));
    });
    return { status: body.error ? 400 : 200, body };
  } catch {
    return {
      status: 503,
      body: { error: "Sandbox unavailable. Check the VM before retrying." },
    };
  } finally {
    boxBusy.delete(bot);
  }
}
