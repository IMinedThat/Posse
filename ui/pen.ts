import type { Edits } from "../controller/drafts.ts";
import { tooLong, type Box } from "../controller/mail-rules.ts";

// What someone types on the card of an email. It shows at once and is kept in
// Posse shortly after, so it is there in another chat, another window and after
// a restart. Nothing here can send an email.
export type Boxes = Partial<Record<Box, string>>;
type Edit = {
  now: string;
  // What Posse had when they began. Unknown again after someone else's change.
  was?: string;
  // The version of the card that has it, once Posse kept it.
  kept?: number;
};
const pause = 500;
export class Pen {
  private edits = new Map<Box, Edit>();
  private boxes: Boxes = {};
  private timer: ReturnType<typeof setTimeout> | undefined;
  private saving: Promise<void> | undefined;
  private listeners = new Set<() => void>();
  // The newest version of the card whose every word they have in front of them.
  revision = 0;
  problem = "";
  count = 0;
  constructor(
    private ask: (op: string, data: object) => Promise<any>,
    private wait = pause,
  ) {}
  subscribe = (heard: () => void) => {
    this.listeners.add(heard);
    return () => void this.listeners.delete(heard);
  };
  state = () => this.count;
  private news() {
    this.count++;
    for (const heard of this.listeners) heard();
  }
  read = (box: Box) => this.edits.get(box)?.now ?? this.boxes[box] ?? "";
  get unsaved() {
    return [...this.edits.values()].some((e) => e.kept === undefined);
  }
  // Discarded, so nothing is kept until the email is back on its card. Words
  // that weren't kept yet stay here for that.
  private resting = false;
  // Whether there is anything Posse would take. Too much text stays here, and
  // the card says so.
  private get ready() {
    return (
      !this.resting &&
      [...this.edits].some(
        ([box, e]) => e.kept === undefined && !tooLong(box, e.now),
      )
    );
  }
  // What the card says now. Words that are only here stay in front of it.
  hear(boxes: Boxes, revision: number) {
    if (revision < this.revision) return;
    if (revision > this.revision) this.resting = false;
    this.boxes = boxes;
    this.revision = revision;
    for (const [box, edit] of this.edits)
      if (
        edit.kept === undefined
          ? // They typed it back to how it was.
            edit.now === edit.was && edit.now === boxes[box]
          : edit.kept <= revision
      )
        this.edits.delete(box);
  }
  type(box: Box, now: string) {
    const before = this.edits.get(box);
    const was =
      before?.kept !== undefined
        ? before.now
        : before
          ? before.was
          : (this.boxes[box] ?? "");
    this.edits.set(box, { now, was });
    this.problem = "";
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.save(), this.wait);
    this.news();
  }
  // Only what Posse doesn't have yet.
  changes(): Edits {
    return Object.fromEntries(
      [...this.edits]
        .filter(([, e]) => e.kept === undefined)
        .map(([box, { now, was }]) => [
          box,
          { now, was: was ?? this.boxes[box] ?? "" },
        ]),
    );
  }
  // One after another, until everything typed in the meantime is kept too.
  save(): Promise<void> {
    clearTimeout(this.timer);
    return (this.saving ??= this.keep().finally(() => {
      this.saving = undefined;
    }));
  }
  private async keep() {
    while (this.ready) {
      const edits = Object.fromEntries(
        Object.entries(this.changes()).filter(
          ([box, { now }]) => !tooLong(box as Box, now),
        ),
      ) as Edits;
      const sent = new Map(this.edits);
      const from = this.revision;
      try {
        const kept = await this.ask("edit", { revision: from, edits });
        for (const box of Object.keys(edits) as Box[]) {
          const now = this.edits.get(box);
          const next = { kept: kept.revision, was: kept.boxes[box] };
          // It may have been tidied, and they may have gone on typing.
          if (now === sent.get(box))
            this.edits.set(box, { ...next, now: now!.now });
          else if (now) now.was = next.was;
        }
        // Nobody else changed the card in between, so this is what they see.
        if (kept.current && this.revision === from)
          this.revision = kept.revision;
        if (this.problem) this.problem = "";
        this.news();
      } catch (e) {
        const lost = e instanceof TypeError;
        this.problem = lost
          ? "Couldn’t reach Posse, so your last change isn’t saved yet. Keep this open."
          : (e as Error).message;
        // From here on it is about what the card says by then.
        if (!lost) for (const edit of this.edits.values()) delete edit.was;
        else this.timer = setTimeout(() => void this.save(), 3000);
        this.news();
        return;
      }
    }
  }
  rest(revision: number) {
    clearTimeout(this.timer);
    this.resting = true;
    this.revision = Math.max(this.revision, revision);
    this.problem = "";
  }
  // It went along with Send.
  done(revision: number) {
    for (const edit of this.edits.values()) edit.kept = revision;
    this.problem = "";
  }
  // Whatever is on its way has arrived, and nothing new goes out.
  async settled() {
    clearTimeout(this.timer);
    await this.saving;
    clearTimeout(this.timer);
  }
}
