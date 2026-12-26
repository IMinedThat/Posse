import { safeTask } from "./procedure-check.ts";
import { included } from "./providers.ts";
import { words } from "./relevance.ts";
// Route owner instructions only. No chat history, memory or tool output enters ranking.
export type Member = {
  id: string;
  name: string;
  auth?: string;
  role_label?: string;
  category?: string;
  auto_team?: boolean;
};
const team =
  /^(?:(?:can|could|would) you )?(?:please )?(?:(?:split|divide) (?:this|the work|these tasks) (?:among|across|between) (?:your|the|my) (?:team|bots)|use (?:your|the|my) team|work with (?:your|the|my) team|divide (?:this|the work) among (?:your|the|my) bots|delegate this|ask (?:someone|another bot|the best bot))(?:\s+to\b|\s*[:,—-])?\s+(.+)$/is;
const task =
  /^(?:research|investigate|proofread|edit|compare|analy[sz]e|review|summari[sz]e|outline|draft|write|plan|brainstorm|list|suggest|translate|design|evaluate|calculate|explain|name)\b/i;
const groups = [
  /\b(?:scout|research\w*|compar\w*|analy\w*|investigat\w*|evaluat\w*)\b/i,
  /\b(?:writ\w*|copywriter|draft\w*|email|article|blog|story)\b/i,
  /\b(?:edit\w*|proofread\w*|review\w*|criti\w*)\b/i,
  /\b(?:cod\w*|develop\w*|program\w*|software|engineer\w*)\b/i,
  /\b(?:design\w*|visual\w*|illustrat\w*)\b/i,
  /\b(?:account\w*|financ\w*|budget\w*|calculat\w*)\b/i,
];
function request(text: string) {
  return text
    .trim()
    .replace(/^(?:(?:can|could|would|will) you\s+)?(?:please\s+)?/i, "");
}
export function canRoute(s: string) {
  return (
    team.test(request(s)) ||
    (task.test(request(s)) &&
      /\b(?:then|while|and|after that|in parallel)\b/i.test(s))
  );
}
export function route(s: string, source: string, members: Member[]) {
  const explicit = team.exec(request(s));
  const owner = members.find((m) => m.id === source);
  if (!explicit && (!owner?.auto_team || !included(owner.auth))) return;
  // An email comes up on its card in this chat, so it isn't handed on either.
  if (
    !explicit &&
    /["“”`]|https?:\/\/|\b(?:private|confidential|alone|yourself|no delegation|e-?mails?)\b/i.test(
      s,
    )
  )
    return;
  const goal = explicit?.[1] ?? request(s);
  const parts = goal.split(
    /[,;]?\s+((?:and )?then|after that|while|and|in parallel(?: with that)?[,]?)\s+(?=(?:research|investigate|proofread|edit|compare|analy[sz]e|review|summari[sz]e|outline|draft|write|plan|brainstorm|list|suggest|translate|design|evaluate|calculate|explain|name)\b)/i,
  );
  if (!explicit && (parts.length === 1 || !task.test(goal))) return;
  const error = {
    error:
      "Give your team one to four short text tasks. Check that another bot is available that doesn’t use an API key.",
  };
  if (
    !safeTask(goal) ||
    parts.length > 7 ||
    /(?:^|\s)\/\w|\b(?:do not|don['’]t|never|without (?:delegating|sharing))\b/i.test(
      goal,
    )
  )
    return explicit ? error : undefined;
  const candidates = members
    .filter((m) => m.id !== source && included(m.auth))
    .sort((a, b) => a.id.localeCompare(b.id));
  if (!candidates.length) return explicit ? error : undefined;
  const steps: { bot: string; text: string; after: number[] }[] = [];
  for (let i = 0; i < parts.length; i += 2) {
    const text = parts[i].trim();
    if (!text || text.length > 1200) return error;
    const score = (m: Member) => {
      const profile = [m.name, m.role_label, m.category].join(" ");
      const skills = groups.filter(
        (g) => g.test(text) && g.test(profile),
      ).length;
      const words = new Set(profile.toLowerCase().match(/[\p{L}]{4,}/gu));
      return (
        10 * skills +
        (text.toLowerCase().match(/[\p{L}]{4,}/gu) ?? []).filter((w) =>
          words.has(w),
        ).length -
        steps.filter((x) => x.bot === m.id).length
      );
    };
    const ranked = candidates
      .map((bot) => ({ bot, score: score(bot) }))
      .sort((a, b) => b.score - a.score);
    // Without a clear match keep the whole request in the original chat.
    // An explicit team request can still spread work across generalists.
    if (
      !explicit &&
      (ranked[0].score < 8 || ranked[1]?.score === ranked[0].score)
    )
      return;
    const best = ranked[0].bot;
    const dependent =
      i > 0 &&
      (/then|after that/i.test(parts[i - 1]) ||
        /\b(?:it|them|that|those|results|findings|based on)\b/i.test(text));
    steps.push({
      bot: best.id,
      text,
      after: dependent ? steps.map((_, j) => j) : [],
    });
  }
  return { steps };
}

// A room only considers the visible roster and public role for this discussion.
// Require an explicit lead when a task has no single best match.
export function roomResponder(text: string, members: Member[], lead: string) {
  const named = members.filter((m) => {
    const start = text.trimStart().toLowerCase();
    const prefix = "@" + m.name.toLowerCase();
    return (
      start.startsWith(prefix) &&
      /^(?:$|[\s,:])/u.test(start.slice(prefix.length))
    );
  });
  if (text.trimStart().startsWith("@"))
    return named.length === 1 ? named[0].id : undefined;
  if (!members.some((m) => m.id === lead)) return;
  const ranked = members
    .map((m) => {
      const role = m.role_label ?? "";
      const terms = new Set(role.toLowerCase().match(/[\p{L}]{4,}/gu));
      const score =
        groups.filter((g) => g.test(text) && g.test(role)).length * 10 +
        [...new Set(text.toLowerCase().match(/[\p{L}]{4,}/gu))].filter((t) =>
          terms.has(t),
        ).length;
      return { id: m.id, score };
    })
    .sort((a, b) => b.score - a.score);
  return ranked[0]?.score && ranked[0].score !== ranked[1]?.score
    ? ranked[0].id
    : lead;
}

// What else a bot can be for. Only for checking a pick a model made, so requests
// are still split up by the plain kinds of work above.
const fields = [
  /\b(?:travel\w*|trips?|flights?|hotels?|itinerar\w*|holidays?|vacations?)\b/i,
  /\b(?:law|laws|legal\w*|lawyers?|attorneys?|contracts?|leases?|tenan\w*|landlords?|rental agreements?)\b/i,
  /\b(?:health\w*|medic\w*|fitness|workouts?|exercis\w*|nutrition\w*|diet\w*)\b/i,
  /\b(?:cook\w*|chef|recipes?|meals?|food|dinner|lunch)\b/i,
  /\b(?:teach\w*|tutor\w*|learn\w*|study|studying|homework|lessons?|exams?)\b/i,
  /\b(?:translat\w*|languages?)\b/i,
  /\b(?:market\w*|advert\w*|campaigns?|branding|seo)\b/i,
];
// How far a role and the words of a task meet.
export function suits(task: string, m: Pick<Member, "name" | "role_label">) {
  const profile = `${m.name} ${m.role_label ?? ""}`;
  const about = words(profile);
  return (
    [...groups, ...fields].filter((g) => g.test(task) && g.test(profile))
      .length *
      10 +
    [...words(task)].filter((w) => about.has(w)).length
  );
}
// A model picked a bot nobody named. Its pick only stands if a role supports it
// and no other bot could just as well have been picked.
export type Choice =
  | { how: "clear" }
  // Nothing says what this bot is for.
  | { how: "unknown" }
  // These are for the same thing, so only the person can choose.
  | { how: "same"; with: string[] }
  // The words of the task point at these as much, or more.
  | { how: "unsure"; with: string[] };
export function specialist(
  task: string,
  chosen: string,
  members: Member[],
): Choice {
  const pick = members.find((m) => m.id === chosen);
  if (!pick) return { how: "unknown" };
  const strength = suits(task, pick);
  const role = (m: Member) =>
    (m.role_label ?? "")
      .toLowerCase()
      .match(/[\p{L}\p{N}]+/gu)
      ?.join(" ") ?? "";
  if (!role(pick) && !strength) return { how: "unknown" };
  const others = members.filter((m) => m !== pick);
  const twins = others.filter((m) => role(m) && role(m) === role(pick));
  if (twins.length) return { how: "same", with: twins.map((m) => m.name) };
  const rivals = others.filter((m) => {
    const s = suits(task, m);
    return s > 0 && s >= strength;
  });
  return rivals.length
    ? { how: "unsure", with: rivals.map((m) => m.name) }
    : { how: "clear" };
}
