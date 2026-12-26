import { route, canRoute } from "./router.ts";
// Bot names are data, never regular expressions or model-generated destinations.
import type { Member as Bot } from "./router.ts";
type Assignment = { bot: string; text: string; after: number[] };
export type Delegation = { steps: Assignment[] } | { error: string };
const lead =
  /^(?:(?:can|could|would|will) you\s+)?(?:please\s+)?(?:have|get|ask|tell|let|instruct|assign|delegate(?: to)?)\s+/i;
const clarify = {
  error:
    "Name each bot and its task, for example “Ask Scout to compare prices, then have Writer draft a recommendation.”",
};
const clean = (s: string) => s.trim().replace(/^@/, "").toLowerCase();
export function independentReview(text: string) {
  return /^(?:independently review|do an independent review of|give an independent review of)\b/i.test(
    text,
  );
}
export function delegationLead(input: string) {
  const text = input.trimStart();
  return canRoute(text) || text.startsWith("@") || lead.test(text);
}
export function delegation(
  input: string,
  source: string,
  bots: Bot[],
  // This bot can write emails, so a name that is no bot's may be a person's:
  // “Ask Ana to send me the invoice.”
  mails = false,
): Delegation | undefined {
  let text = input.trim();
  if (!delegationLead(text)) return;
  const automatic = route(text, source, bots);
  if (automatic) return automatic;
  const aliases = new Map<string, Bot[]>();
  for (const b of bots) {
    const name = clean(b.name);
    if (!name) continue;
    aliases.set(name, [...(aliases.get(name) ?? []), b]);
  }
  for (const b of bots) {
    const name = clean(b.name);
    if (name === "ai scout" && !aliases.has("scout")) aliases.set("scout", [b]);
    if (name === "chief of staff" && !aliases.has("chief"))
      aliases.set("chief", [b]);
  }
  const names = [...aliases.keys()].sort((a, b) => b.length - a.length);
  function recipient(raw: string) {
    const rest = raw.trim().replace(/^@/, "");
    const name = names.find(
      (n) =>
        rest.toLowerCase().startsWith(n) &&
        /^(?:[\s,:]|$)/.test(rest.slice(n.length)),
    );
    if (!name) return;
    const matches = aliases.get(name)!;
    return {
      bot: matches.length === 1 ? matches[0] : undefined,
      body: rest.slice(name.length).replace(/^[\s,:]+/, ""),
    };
  }
  const direct = text.match(
    /^(?:please )?(?:delegate|assign)\s+(?:this |the |a )?(?:task |work )?to\s+(.+)$/i,
  );
  if (direct) text = "Ask " + direct[1];
  const reverse = text.match(
    /^(?:(?:can|could|would|will) you )?(?:please )?(?:delegate|assign)\s+(.+?)\s+to\s+(@?[^.!?]+)[.!?]?$/i,
  );
  if (reverse && aliases.has(clean(reverse[2])))
    text = "Ask " + reverse[2] + " to " + reverse[1];
  const start = text.replace(lead, "");
  let current = recipient(start);
  if (!current)
    return /^(?:delegate|assign)\b/i.test(text) ||
      text.startsWith("@") ||
      // “Write to Ana” starts with a capital and has no name before its “to”.
      (!mails &&
        start !== text &&
        /^[\p{Lu}][\p{L}-]*(?: [\p{Lu}][\p{L}-]*)? to /u.test(start))
      ? clarify
      : undefined;
  const steps: Assignment[] = [];
  let sequential = false;
  const grouped: Bot[] = [];
  for (;;) {
    if (!current.bot) return clarify;
    if (current.bot.id === source)
      return steps.length || grouped.length ? clarify : undefined;
    let body = current.body;
    if (/^and\s+/i.test(body)) {
      const other = recipient(body.replace(/^and\s+/i, ""));
      if (other) {
        grouped.push(current.bot);
        current = other;
        continue;
      }
    }
    body = body.replace(/^(?:to |please |for )/i, "").trim();
    if (!body || /^(?:this|that|it)[.!?]?$/i.test(body)) return clarify;
    if (
      /^(?:not |don't |do not |ever |been |is |was |has |and |or )/i.test(body)
    )
      return steps.length ? clarify : undefined;
    let next: ReturnType<typeof recipient>,
      chain = false;
    for (const m of body.matchAll(
      /\s*(?:[,;]\s*(?:(?:and )?then |and )?|\s+(?:and then|then|and|while)\s+|[.!]\s+|\n+)\s*/gi,
    )) {
      const rest = body.slice(m.index! + m[0].length);
      const candidate = recipient(rest.replace(lead, ""));
      if (!candidate) {
        if (
          /^@/.test(rest) ||
          /^[A-Z][\w-]* (?:to|prepare|write|draft|investigate|review|analyse|analyze|summarize|create|compare)\b/.test(
            rest,
          )
        )
          return clarify;
        if (
          lead.test(rest) &&
          /^(?:have|ask|tell|delegate|assign)\s+@?[A-Z]/.test(rest)
        )
          return clarify;
        continue;
      }
      if (
        !candidate.body ||
        /^(?:and|or|are|is|was|were|has|have been)\b/i.test(candidate.body)
      )
        continue;
      next = candidate;
      chain = /then/i.test(m[0]);
      body = body.slice(0, m.index).trim();
      break;
    }
    if (!body || body.startsWith("/") || body.length > 1200) return clarify;
    const review = independentReview(body) && steps.length > 0;
    if (
      review &&
      (grouped.length ||
        steps.some(
          (step) =>
            step.bot === current?.bot?.id || independentReview(step.text),
        ))
    )
      return { error: "Choose a different bot for one independent review." };
    const dependent =
      review ||
      sequential ||
      /\b(?:turn|convert|transform) (?:it|that|them|these|those|the results) into\b|[’']s (?:results|findings|research|draft|analysis|answer|report|recommendations)\b/i.test(
        body,
      ) ||
      /\b(?:based on|using|from|with|review|summari[sz]e|combine|incorporate)\s+(?:(?:the|their|those|these|its|both|that|all|previous|earlier)\s+)*(?:above|findings|results|replies|answers|outputs?|draft|research|notes|recommendations|report|analysis|them|it)\b/i.test(
        body,
      ) ||
      /\b(?:their|its|that) (?:work|response|suggestions|findings|draft)\b/i.test(
        body,
      );
    const after = dependent ? steps.map((_, i) => i) : [];
    for (const bot of [...grouped, current.bot])
      steps.push({ bot: bot.id, text: body, after });
    grouped.length = 0;
    if (steps.length > 4)
      return {
        error:
          "Please split this request into groups of up to four assignments.",
      };
    if (!next) break;
    current = next;
    sequential = chain;
  }
  return { steps };
}
