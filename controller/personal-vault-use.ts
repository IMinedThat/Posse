import { randomUUID } from "node:crypto";
import type { IncomingMessage } from "node:http";
import type { Review } from "./app-actions.ts";
import type { Approvals } from "./composio-api.ts";
import type { Going, Tool } from "./inference.ts";
import { ConnectionError, NotApproved, NotSent } from "./native.ts";
import type { PersonalVault } from "./personal-vault.ts";
import { bearer, kinds, VaultError } from "./personal-vault-rules.ts";

// What a bot may do with an entry it was given. It asks each time, the person
// answers each time, and Posse does it. A bot never gets a password, a secret
// or a note. A login only tells its website and username. A secret only goes to
// the one host it was saved for, in a request that reads.
type Send = (
  path: string,
  signal: AbortSignal,
  headers: Record<string, string>,
) => Promise<IncomingMessage>;
export type Around = {
  vault: PersonalVault;
  // Waits for the person. Rejects unless they say yes. See Approvals.
  wait: (bot: string, review: Review, signal: AbortSignal) => Promise<void>;
  // Closes the question if the reply ended before anybody could answer.
  over?: (id: string) => void;
  // Writes down how it ended, for the person. Never a value.
  log?: (
    bot: string,
    result: "allowed" | NotApproved["how"],
    title: string,
  ) => Promise<void>;
  // Whether this bot is still active and its vault access isn't switched off.
  active: (bot: string) => Promise<boolean>;
  // Whether it read something in this reply that the person didn't write.
  outside?: () => boolean;
  // Details are about to go to the model, so the rest of this reply is stricter.
  shared?: () => void;
  // The service that gets what is shared, such as ChatGPT.
  receiver?: string;
  // Opens a way to one public address, without redirects. See remote.ts.
  reach: (url: URL) => Promise<Send>;
};
const no = (text: string) => new ConnectionError(text);
// The bot's own words are marked as such. These are Posse's.
export const influenced =
  "This bot read something from outside this chat before it asked, such as a page, a message or a file. That can influence what it asks for. Check whose entry this is and where it goes.";
const said = "The bot says it’s for";
// Once details from the vault are in a reply, a search word or a task for another
// bot could carry them off without a question.
export function staysHere(turn: { shared?: boolean }) {
  if (turn.shared)
    throw no(
      "Private details from the vault are in this reply, so nothing goes to other tools or bots anymore. Tell the person to ask for this in a new message.",
    );
}
export const unshared = (tool: Tool, turn: { shared?: boolean }): Tool => ({
  ...tool,
  async run(...use) {
    staysHere(turn);
    return tool.run(...use);
  },
});
// Closes every question about an entry that can't be used as it was asked for
// anymore: the vault locked by itself, the entry changed, or access is gone. Its
// card names whose entry it is, so it doesn't wait there for an answer.
export function closeStale(approvals: Pick<Approvals, "pending">) {
  for (const { review, finish } of [...approvals.pending.values()])
    if (review.vaultRows && !review.vaultRows()) finish("over");
}
const oneLine = (x: unknown, max: number) =>
  typeof x === "string"
    ? x
        .replace(/[\p{Cc}\p{Cf}\s]+/gu, " ")
        .trim()
        .slice(0, max)
    : "";
export function vaultTools(bot: string, around: Around): Tool[] {
  const { vault } = around;
  const named = vault.granted(bot);
  const epoch = vault.epoch(bot);
  const secrets = named.filter((e) => e.kind === "env");
  const people = named.filter((e) => e.kind !== "env" && e.has.length);
  const pick = (list: typeof named, name: unknown) => {
    const entry = list.find((e) => e.name === name);
    if (!entry)
      throw no("This isn’t in the vault, or this bot may not use it.");
    return entry;
  };
  // Everything allowed before still counts. Nothing waits between this and what
  // it is for.
  const stands = (entry: (typeof named)[number]) =>
    epoch === vault.epoch(bot) && vault.stands(bot, entry.id, entry.revision);
  const gone = "This bot may not use this entry anymore.";
  const closed =
    "Not approved: the vault locked, or this entry or its access changed, before anyone answered. Nothing was used or shared. Do not retry it now. Say they can check the vault and ask again.";
  async function agreed(
    entry: (typeof named)[number],
    review: ReturnType<Tool["about"]>,
    signal: AbortSignal,
    going?: Going,
  ) {
    // Without a place in the chat to ask, there is no yes.
    if (!going) throw no("Ask for this in the chat.");
    // The question names the entry as it is now, or it doesn't come up.
    if (!stands(entry)) throw no(gone);
    const id = randomUUID();
    const { title } = review;
    const vaultRows = () => (stands(entry) ? review.asked : undefined);
    try {
      await going.asks(
        { ask: id, why: around.outside?.() ? influenced : undefined },
        around.wait(bot, { id, title, vaultRows }, signal),
      );
    } catch (e) {
      if (e instanceof NotApproved) await around.log?.(bot, e.how, title);
      // The reply goes on, so the bot shouldn't hear that it ended.
      if (e instanceof NotApproved && e.how === "over" && !signal.aborted)
        throw new NotApproved("over", closed);
      throw e;
    } finally {
      around.over?.(id);
    }
    await around.log?.(bot, "allowed", title);
    signal.throwIfAborted();
    // A lot can happen while a question is open.
    if (!(await around.active(bot)))
      throw no("This bot isn’t active anymore, or may not use the vault.");
    try {
      if (epoch !== vault.epoch(bot))
        throw new VaultError("Unlock the vault and ask again.");
      return await vault.use(bot, entry.id, entry.revision);
    } catch (e) {
      throw no(
        e instanceof VaultError ? e.message : "The vault can’t be opened.",
      );
    }
  }
  // What the card says about an entry comes from the vault and never from the
  // bot. Without it, nothing is asked either.
  const shown = (list: typeof named, name: unknown): [string, string][] => {
    const entry = list.find((e) => e.name === name);
    return entry
      ? [["Name", entry.name], ...vault.card(bot, entry.id, entry.revision)]
      : [["Name", "Not in the vault"]];
  };
  const tools: Tool[] = [];
  const why = {
    type: "string",
    description: "What it is for, in a few words. The person reads this",
  };
  if (secrets.length) {
    const secretCard: Tool["about"] = (args) => ({
      title: "Use saved secret",
      write: true,
      asked: [
        ...shown(secrets, args.secret).filter(([row]) => row !== "Only for"),
        ["Sends this secret to", oneLine(args.address, 1000)],
        [said, oneLine(args.why, 300)],
      ],
    });
    tools.push({
      name: "check_with_saved_secret",
      service: "Vault",
      write: true,
      step: "Asking to use a saved secret…",
      description: `Sends a secret from the person’s vault to one HTTPS address and says whether it answered successfully, never with what. Some services change something even then, so choose an address that only reads. Posse adds the secret itself and you never see it. The person is asked each time. Never ask them for the secret. ${secrets.map((s) => `${s.name}: only https://${s.host}`).join("; ")}.`,
      parameters: {
        type: "object",
        properties: {
          secret: { type: "string", enum: secrets.map((s) => s.name) },
          address: {
            type: "string",
            description: "The whole address, on the host of that secret",
          },
          why,
        },
        required: ["secret", "address", "why"],
        additionalProperties: false,
      },
      about: secretCard,
      async run(args, signal, going) {
        const entry = pick(secrets, args.secret);
        const raw = typeof args.address === "string" ? args.address : "";
        const url = URL.canParse(raw) ? new URL(raw) : undefined;
        if (
          !url ||
          raw !== oneLine(raw, 1000) ||
          raw !== url.href ||
          url.protocol !== "https:" ||
          url.hostname !== entry.host ||
          url.port ||
          url.username ||
          url.password ||
          url.hash
        )
          throw no(`This secret can only be used for https://${entry.host}.`);
        const { values } = await agreed(entry, secretCard(args), signal, going);
        const { value, header } = values;
        const stop = AbortSignal.any([signal, AbortSignal.timeout(20000)]);

        try {
          const send = await around.reach(url);
          if (!(await around.active(bot))) throw no("This bot is inactive.");
          stop.throwIfAborted();
          // Before it is announced, and again right before it goes out.
          if (!stands(entry)) throw new NotSent(gone);
          await going!.sent();
          if (stop.aborted || !stands(entry)) throw new NotSent(gone);
          const res = await send(url.pathname + url.search, stop, {
            accept: "application/json, text/*",
            "accept-encoding": "identity",
            "user-agent": "Posse",
            [header]: header === bearer ? "Bearer " + value : value,
          });
          // Never forward untrusted headers, errors or a body. Any of them
          // could echo the credential in a form we cannot anticipate.
          const status = res.statusCode ?? 0;
          res.destroy();
          return status >= 200 && status < 300
            ? "The check succeeded."
            : "The check did not succeed.";
        } catch (e) {
          if (e instanceof NotSent) throw e;
          if (signal.aborted) throw signal.reason;
          throw no("The check could not be completed.");
        }
      },
    });
  }
  if (people.length) {
    const label = (id: string) =>
      Object.values(kinds)
        .flatMap((k) => k.fields)
        .find((f) => f.id === id)?.label ?? id;
    const detailsCard: Tool["about"] = (args) => ({
      title: "Share saved details",
      write: true,
      asked: [
        ...shown(people, args.entry),
        [
          "Shares",
          (Array.isArray(args.details) ? args.details : [])
            .slice(0, 10)
            .map((d) => label(oneLine(d, 40)))
            .join(", "),
        ],
        ["Goes to", (around.receiver ?? "The bot’s model") + " and this chat"],
        [said, oneLine(args.why, 300)],
      ],
    });
    tools.push({
      name: "ask_for_saved_details",
      service: "Vault",
      write: true,
      step: "Asking for saved details…",
      description: `Asks the person to share details from their vault with you, only what the task needs. Passwords and notes are never shared, so don’t ask for them. For the rest of the reply you then can’t search the web, use tools that were added in Marketplace or pass work on, so do that first. ${people.map((p) => `${p.name}: ${p.has.join(", ")}`).join("; ")}.`,
      parameters: {
        type: "object",
        properties: {
          entry: { type: "string", enum: people.map((p) => p.name) },
          details: {
            type: "array",
            minItems: 1,
            items: {
              type: "string",
              enum: [...new Set(people.flatMap((p) => p.has))],
            },
          },
          why,
        },
        required: ["entry", "details", "why"],
        additionalProperties: false,
      },
      about: detailsCard,
      async run(args, signal, going) {
        const entry = pick(people, args.entry);
        const wanted = Array.isArray(args.details)
          ? [...new Set(args.details)]
          : [];
        if (
          !Array.isArray(args.details) ||
          args.details.length > 10 ||
          !wanted.length ||
          !wanted.every((d) => entry.has.includes(d))
        )
          throw no(`Only these can be shared: ${entry.has.join(", ")}.`);
        const { values } = await agreed(
          entry,
          detailsCard(args),
          signal,
          going,
        );
        if (!stands(entry)) throw no(gone);
        await going!.sent();
        if (signal.aborted || !stands(entry)) throw new NotSent(gone);
        around.shared?.();
        return wanted.map((d) => `${label(d)}: ${values[d]}`).join("\n");
      },
    });
  }
  return tools;
}
