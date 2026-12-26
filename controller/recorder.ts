import { clip } from "./briefing.ts";
import type { Tool } from "./inference.ts";
import { ConnectionError, NotApproved, NotSent } from "./native.ts";
import { standing, stepped, type Step } from "./steps.ts";

// Once the locked status check refuses text, this claimed run can't resume.
// Check inside the queue to skip even the text already waiting behind it.
export function replyWrites(appendText: (part: string) => Promise<boolean>) {
  let pending: Promise<unknown> = Promise.resolve();
  let accepting = true;
  function enqueue(write: () => Promise<unknown>) {
    pending = pending.then(write);
  }
  return {
    enqueue,
    text(part: string) {
      enqueue(async () => {
        if (accepting) accepting = await appendText(part);
      });
    },
    get pending() {
      return pending;
    },
  };
}

type News = Partial<Step> & { n: number };
// Writes down what is new about a step, and says whether it did. Starting
// something or sending a change needs a reply that is still going. How it ended
// is always kept, also after a stop.
export type Save = (news: News, needsReply: boolean) => Promise<boolean>;

// Follows the steps of one reply.
export function recorder(save: Save) {
  let steps: Step[] = [];
  let count = 0;
  // Changes that went out and have no answer yet.
  const open = new Set<Promise<void>>();
  // The plan's own searches come as a stream of news, saved in order.
  const looks = new Map<string, number>();
  let last: Promise<unknown> = Promise.resolve();

  async function tell(news: News, needsReply = false) {
    // What never started has no end either.
    if (!needsReply && !steps.some((s) => s.n === news.n)) return false;
    if (!(await save(news, needsReply))) return false;
    steps = stepped(steps, JSON.stringify(news));
    return true;
  }
  function look(id: string, news: Partial<Step>) {
    const known = looks.get(id);
    const n = known ?? ++count;
    looks.set(id, n);
    last = last
      .then(() => tell({ n, ...news, ...tidy(news.asked) }, !known))
      .catch(() => {});
  }
  // A change is kept whole, because the person decides about it and may want to
  // read it again. No box in any app takes more than this.
  const tidy = (asked?: Step["asked"], write = false) =>
    asked && {
      asked: asked
        .slice(0, 20)
        .map(([name, value]): [string, string] => [
          name,
          clip(value, write ? 16000 : 400),
        ]),
    };
  // Every change that went out has an answer by then, or never gets one.
  const settled = async () => void (await Promise.all([...open, last]));
  return {
    look,
    settled,
    // Not every service says when a search ended. If the answer is there, it
    // did.
    async finished() {
      await settled();
      for (const [id, n] of looks)
        if (steps.find((s) => s.n === n)?.state === "going")
          look(id, { state: "done" });
      await settled();
    },
    // Nobody can say whether one of its changes was made.
    unsure: () => steps.some((s) => standing(s, true) === "check"),
    // It left something with the person, such as an email on its card.
    left: () => steps.some((s) => s.state === "draft"),
    // The same tool, with each use of it kept.
    keeping: (tool: Tool): Tool => ({
      ...tool,
      async run(args, signal) {
        const n = ++count;
        const about = tool.about(args);
        const { service } = tool;
        const kept = {
          service,
          ...about,
          // A vault card identifies a person before they decide. Only the
          // pending approval may supply these rows to the live owner view.
          ...(service === "Vault"
            ? { asked: undefined }
            : tidy(about.asked, about.write)),
        };
        if (!(await tell({ n, ...kept, state: "going" }, true)))
          throw new ConnectionError("This reply was stopped.");
        let answered = () => {};
        const answer = new Promise<void>((ok) => (answered = ok));
        let sent = false;
        // From then on it is the person's, and only they say how it ends.
        let left = false;
        // The model hears the truth even if it can't be written down.
        const ended = async (news: Partial<Step>) => {
          if (!left) await tell({ n, ...news }).catch(() => {});
        };
        try {
          const output = await tool.run(args, signal, {
            n,
            async asks(question, answer) {
              // It can end before anybody saw it.
              answer.catch(() => {});
              if (!(await tell({ n, state: "asks", ...question }, true)))
                throw new ConnectionError(
                  "This reply was stopped, so nothing was changed.",
                );
              await answer;
              await tell({ n, state: "going" }, true);
            },
            async sent() {
              open.add(answer);
              if (!(await tell({ n, state: "sent" }, true)))
                throw new ConnectionError(
                  "This reply was stopped, so nothing was changed.",
                );
              sent = true;
            },
            async leaves({ asked, ...question }) {
              const card = { ...question, ...tidy(asked, true) };
              if (!(await tell({ n, state: "draft", ...card }, true)))
                throw new ConnectionError(
                  "This reply was stopped, so nothing was shown.",
                );
              left = true;
            },
          });
          await ended({ state: "done", result: clip(output, 1500) });
          return output;
        } catch (e) {
          await ended(
            sent && !(e instanceof NotSent)
              ? { state: "unsure" }
              : e instanceof NotApproved
                ? { state: e.how }
                : signal.aborted
                  ? { state: "over" }
                  : {
                      state: "failed",
                      ...(e instanceof ConnectionError && {
                        result: e.message,
                      }),
                    },
          );
          throw e;
        } finally {
          open.delete(answer);
          answered();
        }
      },
    }),
  };
}
export type Recorder = ReturnType<typeof recorder>;
