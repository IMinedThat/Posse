import { randomUUID } from "node:crypto";
import { asksToRemember, home, named, proposed } from "./asking.ts";
import { describe } from "./routine-triggers.ts";
import { cadence, clock, day } from "./cadence.ts";
import { clip } from "./briefing.ts";
import { pool } from "./database.ts";
import type { Tool } from "./inference.ts";
import { ConnectionError } from "./native.ts";
import { when } from "./when.ts";
import { included } from "./providers.ts";
import { manage } from "./routines.ts";
import { safeTask } from "./procedure-check.ts";
import { specialist } from "./router.ts";
import { mayChoose } from "./teamwork.ts";
import type { Refusal } from "./automation.ts";

// What a bot can do in Posse itself: keep a fact, offer a schedule, and pass
// work to another bot. A model only gets these in the person's own chat, and
// the first and last only when that message asks for it. Nothing it read
// elsewhere can add them.

const text = (description: string) => ({ type: "string", description });

type Other = {
  id: string;
  name: string;
  role: string | null;
  auth: string;
};
export const others = async (conversation: string) =>
  (
    await pool.query(
      "SELECT c.id,b.name,b.role_label AS role,b.auth FROM conversations c JOIN bots b ON b.id=c.bot WHERE c.lifecycle='active' AND c.id<>$1 ORDER BY c.position,c.id LIMIT 60",
      [conversation],
    )
  ).rows as Other[];
// The bot's schedules, in the words its cards use.
export async function schedules(conversation: string) {
  const { rows } = await pool.query(
    `SELECT name,zone,daily,days,minutes,enabled,reminder,on_event,condition,fallback,to_char(wall,'YYYY-MM-DD"T"HH24:MI') AS wall,to_char(until_day,'YYYY-MM-DD') AS until_day,
      NOT enabled AND NOT daily AND due<=now() AS over
     FROM routines WHERE conversation=$1 ORDER BY enabled DESC,due LIMIT 40`,
    [conversation],
  );
  const kept = rows.filter((r) => !r.over).slice(0, 20);
  if (!kept.length) return "";
  return (
    "What you have scheduled in this chat. Posse runs these by itself:\n" +
    kept
      .map((r) => {
        const when = r.on_event
          ? describe(r) + (r.fallback ? " · fallback " + cadence(r) : "")
          : cadence(r);
        const repeats = r.daily || r.minutes;
        return (
          `- ${r.reminder ? "Reminder: " : ""}${r.name.replace(/\s+/g, " ")} · ${when}` +
          (r.enabled
            ? repeats
              ? `, next ${day(r.wall)} at ${clock(r.wall)}`
              : ""
            : ", paused, so it won’t run") +
          (r.until_day ? `, until ${day(r.until_day)}` : "") +
          (r.zone === home() ? "" : ` (${r.zone})`)
        );
      })
      .join("\n") +
    "\nTo change one, the person can write “Pause the reminder …”, “Move the reminder … to 9 am” or “Delete the reminder …”, or open Activity."
  );
}
export const roster = (bots: Other[]) =>
  bots.length
    ? "This person’s other bots: " +
      bots
        .slice(0, 30)
        .map((b) => b.name + (b.role ? ` (${b.role})` : ""))
        .join(", ") +
      ". You don’t see their chats and they don’t see this one. " +
      `The person can pass them work from here with a message like “Ask ${bots[0].name} to …”.`
    : "";

type Pass = (
  target: string,
  task: string,
  auto: boolean,
) => Promise<{ status: number; body?: unknown }>;
export async function ownTools({
  conversation,
  run,
  message,
  bots,
  chooses,
  outside,
  note,
  pass,
}: {
  conversation: string;
  run: string;
  // Exactly what the person wrote.
  message: string;
  bots: Other[];
  // The person allowed it to find the right bot by itself.
  chooses: boolean;
  // Whether it has read something in this reply that the person didn't write.
  outside: () => boolean;
  // Leaves a line in the chat about what was done.
  note: (kind: string, value: string) => Promise<void>;
  pass: Pass;
}): Promise<Tool[]> {
  const tools: Tool[] = [];
  const live = async () => {
    const { rowCount } = await pool.query(
      "SELECT FROM runs WHERE id=$1 AND status='running'",
      [run],
    );
    if (!rowCount) throw new ConnectionError("This reply was stopped.");
  };
  if (asksToRemember(message))
    tools.push({
      name: "remember",
      service: "",
      step: "Remembering that…",
      about: ({ note }) => ({
        title: "Remember a fact",
        write: true,
        asked: [["", String(note ?? "")]],
      }),
      description:
        "Keeps one lasting fact about the person, because they asked you to in this message. Write only what they said, as a short sentence that makes sense on its own later. No passwords, keys or card numbers. Use it once for each fact.",
      parameters: {
        type: "object",
        properties: {
          note: text(
            "The fact, such as “Is allergic to peanuts” or “Their sister is called Clara”",
          ),
          replaces: text(
            "Only when this corrects something you already remember: that older fact, word for word",
          ),
        },
        required: ["note"],
        additionalProperties: false,
      },
      async run(args) {
        const fact = String(args.note ?? "")
          .replace(/\s+/g, " ")
          .trim();
        const old = String(args.replaces ?? "").trim();
        if (!fact || fact.length > 500 || /[\p{Cc}\p{Cf}]/u.test(fact))
          throw new ConnectionError(
            "Use one sentence of up to 500 characters.",
          );
        await live();
        if (old)
          await pool.query(
            "DELETE FROM knowledge WHERE owner=$1 AND lower(trim(note))=lower($2) AND lower(note)<>lower($3)",
            [conversation, old, fact],
          );
        const { rowCount } = await pool.query(
          "INSERT INTO knowledge(id,owner,note,recipients) SELECT $1,$2,$3,'{}' WHERE (SELECT count(*) FROM knowledge WHERE owner=$2)<40 ON CONFLICT DO NOTHING",
          [randomUUID(), conversation, fact],
        );
        if (!rowCount) {
          const same = await pool.query(
            "SELECT FROM knowledge WHERE owner=$1 AND lower(trim(note))=lower($2) AND NOT archived",
            [conversation, fact],
          );
          if (same.rowCount) return "You already remember that.";
          throw new ConnectionError(
            "Your memory is full, so this was not saved. The person can write “Forget …” to make room.",
          );
        }
        await note("noted", "Remembered: " + fact);
        return "Saved. The person sees that it was remembered, so a word is enough.";
      },
    });
  // One card at a time, and one answer can only leave one.
  let offered = false;
  let doubted = false;
  tools.push({
    name: "propose_schedule",
    service: "",
    step: "Preparing a schedule…",
    about: ({ task }) => ({
      title: "Suggest a schedule",
      asked: [["", String(task ?? "")]],
    }),
    description:
      "Offers a reminder, or something you do later or regularly, when the person asks for one. It shows them a card to confirm. Nothing is scheduled until they do. It can run once, every few minutes or hours, every day, or on days of the week. It can’t do monthly or yearly.",
    parameters: {
      type: "object",
      properties: {
        task: text(
          "For a reminder, what to remind them of, such as “call mom”. Otherwise what you should do then, as a full instruction to yourself",
        ),
        reminder: {
          type: "boolean",
          description:
            "true when they only want to be reminded. false when you should do something, such as write or look something up",
        },
        time: text("24-hour time in their time zone, such as 08:30"),
        date: text("YYYY-MM-DD, for something that happens once"),
        days: {
          type: "array",
          items: { type: "string" },
          description:
            "Only for something regular: [“every day”], [“weekdays”] or names such as [“monday”, “thursday”]",
        },
        every_minutes: {
          type: "integer",
          description: "Only to repeat every so many minutes",
        },
        until: text("YYYY-MM-DD, the last day, if they gave one"),
        time_zone: text("Only if they named another one, such as Asia/Tokyo"),
      },
      required: ["task", "reminder"],
      additionalProperties: false,
    },
    async run(args) {
      if (offered)
        throw new ConnectionError(
          "Only one schedule can wait for an answer at a time. Offer the next one after this.",
        );
      const plan = proposed(args);
      // A model can misread a day or an hour that was written plainly. Point
      // it out once. It may still know better, with two times in one message.
      const wrote = when(message);
      if (
        !doubted &&
        ((wrote.time && plan.time && wrote.time !== plan.time) ||
          (wrote.days?.length &&
            !plan.minutes &&
            String(wrote.days) !== String(plan.days)))
      ) {
        doubted = true;
        throw new ConnectionError(
          `Nothing is set up yet. Check this against their words: “${clip(message, 400)}”. You gave ${cadence({ ...plan, daily: !!plan.days.length })}. Call this again with the day and time they wrote, or the same if you’re sure.`,
        );
      }
      await live();
      const { draft } = ((await manage(conversation, { op: "pending" })).body ??
        {}) as { draft?: { id: string } };
      const { status } = await manage(conversation, {
        op: "draft",
        previous: draft?.id,
        proposal: { ...plan, id: randomUUID(), source: "" },
      });
      if (status !== 200)
        throw new ConnectionError(
          "The card couldn’t be shown. Nothing was set up.",
        );
      offered = true;
      return `A card now asks them to confirm: ${cadence({ ...plan, daily: !!plan.days.length })}, ${plan.prompt}. It isn’t scheduled yet. Ask them to confirm it there, in one short sentence.`;
    },
  });
  const called = named(message, bots);
  // Who was named is who gets it. Without a name the bot may look for someone
  // itself, if the person allowed that and the message leaves room for it.
  const auto = !called.length && chooses && mayChoose(message);
  const able = (auto ? bots : called).filter((b) => included(b.auth));
  if (able.length) {
    const passed = new Set<string>();
    const doubted = new Set<string>();
    // The right one has to follow from the roles. Otherwise the person says who.
    const check = (bot: Other, task: string) => {
      if (outside())
        throw new ConnectionError(
          "You have already read things from outside in this reply, so you can’t pick another bot anymore. Do it yourself, or ask the person whom they want for it.",
        );
      const pick = specialist(
        task,
        bot.id,
        able.map((b) => ({ ...b, role_label: b.role ?? "" })),
      );
      if (pick.how === "unknown")
        throw new ConnectionError(
          `Nothing says that ${bot.name} is for this. Do it yourself, or ask the person whom they want for it. Nothing was passed on.`,
        );
      if (pick.how === "same")
        throw new ConnectionError(
          `${[bot.name, ...pick.with].join(" and ")} have the same role. Ask the person which one they want, in one short question. Nothing was passed on.`,
        );
      if (pick.how === "unsure" && !doubted.has(bot.id)) {
        doubted.add(bot.id);
        throw new ConnectionError(
          `Nothing was passed on yet. This could also be for ${pick.with.join(" or ")}. If the person’s message leaves that open, ask them which one they want. Only call this again with the same bot if its role clearly fits better.`,
        );
      }
    };
    tools.push({
      name: "pass_to_bot",
      service: "",
      step: "Passing it on…",
      about: ({ bot, task }) => ({
        title: "Pass on a task",
        write: true,
        asked: [
          ["To", String(bot ?? "")],
          ["Task", String(task ?? "")],
        ],
      }),
      description:
        (auto
          ? "Gives a whole piece of work to another of the person’s bots whose role is made for it. They allowed you to find the right one. Use it only if one role clearly fits better than yours. For small talk, a quick answer, an email or anything personal, answer yourself. If two bots could do it, or you aren’t sure, ask the person first. Leave out everything about the person that the task doesn’t need. " +
            `Who does what: ${able.map((b) => `${b.name} (${b.role || "no role"})`).join(", ")}. `
          : "Gives a task to another of the person’s bots, only when they ask for that in this message. ") +
        "The other bot sees just what you write here. Its answer comes back to this chat by itself, later.",
      parameters: {
        type: "object",
        properties: {
          bot: { type: "string", enum: able.map((b) => b.name) },
          task: text(
            "The whole task with everything it needs and nothing private it doesn’t need, up to 1,200 characters",
          ),
        },
        required: ["bot", "task"],
        additionalProperties: false,
      },
      async run(args) {
        const bot = able.find((b) => b.name === args.bot);
        const task = String(args.task ?? "").trim();
        if (!bot) throw new ConnectionError("Choose one of the listed bots.");
        if (!task || task.length > 1200 || task.startsWith("/"))
          throw new ConnectionError(
            "Describe the task in up to 1,200 characters.",
          );
        if (!safeTask(task))
          throw new ConnectionError(
            "Never pass on a password or key. Nothing was passed on.",
          );
        if (passed.has(bot.id))
          throw new ConnectionError(
            `${bot.name} already has a task from this message.`,
          );
        if (auto) check(bot, task);
        await live();
        const { status, body } = await pass(bot.id, task, auto);
        const why: Record<Refusal, string> = {
          stopped: "This reply was stopped.",
          twice: "This work was already passed on. Don’t do it again.",
          chosen:
            "You’ve passed on as much as one message allows. Do the rest yourself.",
          today:
            "You’ve picked other bots as often as the person allows today. Do it yourself, or say that they can name a bot.",
        };
        const { reason } = (body ?? {}) as { reason?: Refusal };
        if (reason) throw new ConnectionError(why[reason]);
        if (status === 429)
          throw new ConnectionError(
            "You’ve passed on as much as is allowed today. Say so, and offer to help yourself.",
          );
        if (status !== 202)
          throw new ConnectionError(
            `${bot.name} couldn’t take this right now. Nothing was passed on.`,
          );
        passed.add(bot.id);
        await note("noted", `Passed to ${bot.name} · ${task}`);
        return `${bot.name} has it now and is not done yet. The answer will appear in this chat as its own message. Don’t guess what it will say${auto ? `, and tell the person in a few words that ${bot.name} is on it` : ""}.`;
      },
    });
  }
  return tools;
}
