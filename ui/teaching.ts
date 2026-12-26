import { useEffect, useRef, useState } from "react";
import { add, compose, full, type Step } from "./demonstration.ts";

export type Task = {
  origin?: "Personal" | "Imported" | "Shared copy";
  source_version?: number | null;
  id: string;
  name: string;
  steps: string;
  version: number;
};
export function emptySkill() {
  return { id: crypto.randomUUID() as string, name: "", steps: "", version: 0 };
}
const same = (a: Task, b: Task) =>
  a.id === b.id &&
  a.version === b.version &&
  a.name === b.name &&
  a.steps === b.steps;

// One lesson, from the first press to the saved task. What isn't saved yet
// stays in this window's memory with its bot, and goes nowhere else.
export function useTeaching(bot: string) {
  const [skill, set] = useState<Task>();
  const [steps, show] = useState<Step[]>([]);
  const [observing, observe] = useState(false);
  const [shown, demonstrated] = useState(false);
  const [resumed, resume] = useState(false);
  const live = useRef({ bot, skill, steps, observing });
  Object.assign(live.current, { skill, observing });
  // How the open task looked before anybody changed it here.
  const original = useRef<Task>(undefined);
  // By task, so asking to teach something new never replaces an unfinished one.
  const unsaved = useRef(
    new Map<
      string,
      { bot: string; skill: Task; shown: boolean; from?: Task }
    >(),
  );
  function keep(owner: string, task: Task, byShowing: boolean) {
    const from = original.current;
    unsaved.current.delete(task.id);
    if (task.version ? !from || !same(task, from) : task.steps.trim())
      unsaved.current.set(task.id, {
        bot: owner,
        skill: task,
        shown: byShowing,
        from,
      });
  }
  function record(next: Step[]) {
    live.current.steps = next;
    show(next);
  }
  const taken = () => {
    const now = live.current;
    return (
      now.skill && {
        ...now.skill,
        steps: compose(now.steps, now.skill.steps),
      }
    );
  };
  useEffect(() => {
    live.current.bot = bot;
    set(undefined);
    record([]);
    observe(false);
    return () => {
      const task = live.current.observing && taken();
      if (task) keep(bot, task, true);
      // Nothing of it may reach the bot that opens next.
      Object.assign(live.current, { skill: undefined, observing: false });
    };
  }, [bot]);
  return {
    skill,
    steps,
    observing,
    // Whether any of it was shown on the computer.
    shown,
    resumed,
    change(task: Task) {
      set(task);
      keep(bot, task, shown);
    },
    // Says whether there is something to review, or the computer comes first.
    open(task: Task) {
      const blank = !task.name && !task.steps.trim() && !task.version;
      const before = blank
        ? [...unsaved.current.values()].findLast(
            (u) => u.bot === bot && !u.skill.version,
          )
        : [...unsaved.current.values()].find(
            // Going back to an older version is not the same as going on.
            (u) =>
              u.bot === bot && task.version && u.from && same(u.from, task),
          );
      original.current = before?.from ?? task;
      set(before?.skill ?? task);
      demonstrated(!!before?.shown);
      resume(!!before);
      record([]);
      return !!before || !!task.steps.trim() || task.version > 0;
    },
    start() {
      record([]);
      observe(true);
    },
    note(step: Parameters<typeof add>[1]) {
      const { steps, skill, observing } = live.current;
      if (!observing || full(steps, skill?.steps)) return false;
      record(add(steps, step));
      return true;
    },
    // Always starts from what is there now, also while something arrives.
    edit(change: (steps: Step[]) => Step[]) {
      record(change(live.current.steps));
    },
    // Both say whether there is anything left to review.
    finish() {
      if (!live.current.observing) return false;
      const task = taken();
      observe(false);
      if (!task) return false;
      const any = live.current.steps.length > 0;
      record([]);
      set(task);
      resume(false);
      if (any) demonstrated(true);
      keep(bot, task, any || shown);
      return !!task.steps.trim();
    },
    discard() {
      observe(false);
      record([]);
      return !!live.current.skill?.steps.trim();
    },
    // Saved, or thrown away for good. Says what a new start begins with.
    forget() {
      const task = skill;
      if (task) unsaved.current.delete(task.id);
      if (live.current.bot === bot && live.current.skill?.id === task?.id) {
        set(undefined);
        demonstrated(false);
        resume(false);
      }
      return task?.version && original.current
        ? original.current
        : emptySkill();
    },
  };
}
