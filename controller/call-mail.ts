import {
  asksProgress,
  bare,
  jobRequest,
  leaves,
  live,
  outside,
  sentences,
} from "./call-rules.ts";
import { asksToRevise } from "./mail-request.ts";

// What someone on a call says about an email. Their words go to the bot as they
// said them. All that is worked out here is whether they want one, what is
// still missing, and what to call it aloud.
export type Wish = {
  // Everything they said about it, in order.
  parts: string[];
  // Whom it goes to, in their words.
  to?: string;
  // They don't know that yet, so the card asks for it.
  open?: boolean;
  // They said what it should be about.
  about?: boolean;
  // It waits until the call is over.
  later?: boolean;
  // The bot asked something in the chat, and this answers it.
  replies?: boolean;
};

const mail =
  "(?:e-?mail|mail)\\b(?! (?:address|account|app|list|client|server|template|signature|provider)\\b)";
// Words that say how it should sound, and nothing about what is in it.
const plainKind =
  /^(?:an?|another|one|some|the|this|that|new|quick|short|shorter|brief|long|longer|nice|nicer|polite|formal|informal|friendly|friendlier|professional|casual|little|simple|good|better|different|proper|real|just|me|us|up|out)$/i;
const verbs =
  "ask|say|tell|let|thank|invite|cancel|confirm|apologi[sz]e|explain|request|complain|schedule|reschedule|remind|inform|follow|check|see|get|make|send|book|wish|congratulate|decline|accept|introduce|announce|share|arrange|set|give|find|discuss|respond|reply|go|be|do";
const capital = "(?!I\\b)\\p{Lu}[\\p{L}'’-]*";
const name =
  "(?:[\\w.+-]+@[\\w.-]+\\w|(?:[Mm]y|[Oo]ur|[Tt]he) [\\p{Ll}'’-]+(?: " +
  capital +
  ")?|him|her|them|everyone|everybody|" +
  capital +
  "(?:(?: and| &|,(?: and)?)? " +
  capital +
  ")*)";
// Whom it goes to ends where the rest of the request begins.
const next =
  "(?=\\s*(?:[,.;:!?]|$)|\\s+(?:saying|says?|that|telling|tell|asking|ask|about|because|regarding|concerning|letting|let|explaining|thanking|inviting|reminding|wishing|and|with|so|if|when|on|i|i['’]\\w+|we|we['’]\\w+|please|to (?:" +
  verbs +
  "))\\b)";
const starts = (pattern: string) => new RegExp("^" + pattern, "iu");
// Names need their capital letter, so this can't ignore case as a whole.
const person = (before: string, after = next) =>
  new RegExp(
    "(?:" + before + ")(" + name + ")" + after.replaceAll("|i|", "|[Ii]|"),
    "u",
  );

const asks = [
  // “Write an email”, “send Sarah a quick mail”, “make a thank-you email”.
  starts(
    `(?:write|draft|compose|prepare|create|start|type(?: up| out)?|put together|whip up|fire off|shoot|drop|send|make|do|get|give|i(?:['’]d like|(?:['’]ll| will)? (?:(?:still|also|just) )*(?:need|want|would like))(?: to (?:write|send|draft|get))?) (?:(?!(?:about|for|that|this|the|to|from|of|on|in|with|and|all|any|no|every|if|when|it|out of)\\b)[\\p{L}'’-]+ ){0,6}?${mail}`,
  ),
  // “Email me the list.”
  starts("e-?mail (?:me|myself)\\b(?=\\s+\\S)"),
  // “Write the email to Sarah” is a new one if there was none before.
  starts(`(?:write|draft|compose|prepare) (?:the|this|that) ${mail}`),
  // “Answer Ana's email.”
  starts(
    `(?:reply|respond|answer|write back)\\b(?! (?:me|my question)\\b).{0,40}\\b${mail}`,
  ),
  // “Email my boss that I'm late.”
  starts(
    "e-?mail (?!(?:is|was|are|about|from|address|account|app|me)\\b)(?=\\S)",
  ),
];
const trimmed = (text: string) =>
  text
    .replace(
      /\b(?:please|for (?:me|us)|thanks|thank you|right now|okay)\b/gi,
      " ",
    )
    .replace(/[^\p{L}\p{N}@]+/gu, " ")
    .trim();

// Whom a piece of a request names, and whether there is anything else in it.
function read(text: string, asked = false): Pick<Wish, "to" | "about"> {
  const s = text
    .trim()
    .replace(
      /^(?:(?:well|uh|um|oh|no|wait|sorry|so|okay|ok|yes|yeah|sure|actually|and|it['’]?s|it is|that['’]?s|this is|send it|address it|make it|it should go|just)\b[,. ]*)+(?=\S)/i,
      "",
    );
  const found =
    person("^(?:[Tt]o|[Ff]or) ").exec(s) ??
    // “Tell Sarah I'll be late.”
    person(
      "^(?:[Tt]ell|[Aa]sk|[Tt]hank|[Ii]nvite|[Rr]emind|[Ll]et|[Ee]-?mail) ",
      "(?= \\S|[.!]?$)",
    ).exec(s) ??
    (asked ? person("^").exec(s) : null) ??
    person("\\b[Tt]o ").exec(s);
  if (!found) return { about: trimmed(s).split(" ").length > 1 };
  const rest =
    s.slice(0, found.index) + " " + s.slice(found.index + found[0].length);
  return { to: found[1], about: !!trimmed(rest) };
}

// “I need an email from my landlord” is one they are waiting for.
const awaits = /^i\b.{1,40}\be-?mails? (?:back )?from\b/i;
const hangUp =
  "(?:after|when|once|as soon as) (?:(?:this|the|our) (?:phone |voice )?call(?: (?:is over|ends))?|(?:i|we) hang up|we(?:['’]re| are) (?:done|finished))";
const deferred = new RegExp(
  `^(?:(?:okay|ok|so|and|hey)[, ]+)*(?:${hangUp}|later(?: on)?|afterwards?)[, ]+|[, ]+${hangUp}(?=[.!?]*$)`,
  "i",
);
// The one they ask for, if they do.
export function begins(said: string): Wish | undefined {
  const later = deferred.test(said.trim());
  const all = sentences(said.trim().replace(deferred, ""));
  const at = all.findIndex(
    (x) => asks.some((ask) => ask.test(bare(x))) && !awaits.test(bare(x)),
  );
  if (at < 0) return;
  const s = bare(all[at]);
  const head = new RegExp(`^.*?\\b${mail}`, "iu").exec(s)?.[0] ?? "";
  // “Email Sarah …” names them right behind the verb.
  const verb = /^e-?mail /i.test(s);
  const after = verb
    ? "Email " + s.slice(s.indexOf(" ") + 1)
    : s.slice(head.length);
  const own = read(after);
  // “Send Sarah an email”, “answer Ana's email”.
  const between = head.split(" ").slice(1, -1);
  const given = person(
    "^\\S+ (?:[Tt]o )?",
    "(?=['’]s? | (?:an?|another|one|the)\\b)",
  ).exec(s);
  const answers = /^(?:reply|respond|answer|write back)\b/i.test(s);
  const to = own.to ?? (verb ? undefined : given?.[1].replace(/['’]s$/, ""));
  // “Write me an email” is a favor. “Send me an email” is where it goes.
  const self =
    /^(?:send|shoot|drop|e-?mail) (?:me|myself)\b/i.test(s) ||
    /^[\s,]*to (?:me|myself)\b/i.test(after);
  const rest = read(
    all
      .filter((_, i) => i !== at)
      .filter((x) => trimmed(bare(x)).split(" ").length > 1)
      .join(" "),
  );
  // “A birthday email” says what it is about.
  const kind =
    !answers &&
    !verb &&
    between.some(
      (word) =>
        !plainKind.test(word) &&
        !/^\p{Lu}/u.test(word) &&
        !/^(?:to|my|our|her|him|them|together|up|write|send|draft|get|need|want|like|would|will|still|also|just)$/i.test(
          word,
        ) &&
        !given?.[0].includes(word),
    );
  return {
    parts: [said.trim()],
    to: self ? "myself" : (to ?? rest.to),
    // Whoever wrote the email they answer gets it.
    ...(answers && !to && !rest.to && { open: true }),
    about: !!own.about || kind || !!rest.about,
    ...(later && { later }),
  };
}

// What to ask before it can be written. It always names the email, so an answer
// a little later still belongs to it.
export function question({ to, open, about }: Wish): string | undefined {
  if (!about)
    return to
      ? `What should the email to ${yours(to)} say?`
      : open
        ? "What should the email say?"
        : "Who is the email for, and what should it say?";
  if (!to && !open) return "Who should the email go to?";
}
const nobodyYet =
  /\b(?:don['’]?t|do not) (?:know|have)\b|\bnot sure\b|^\W*(?:no ?(?:one|body)|skip|leave (?:it|that) (?:blank|empty|open|out))\b|\bi['’]ll (?:add|fill|put)\b|\bdoesn['’]?t matter\b/i;
const drop =
  /^(?:(?:no|nah|nope|actually|oh|sorry|okay|ok|you know what|wait)\b[,. ]*)*(?:never ?mind|cancel|forget (?:it|that|about|the)|leave it$|don['’]?t (?:bother|worry|write)|not (?:now|anymore)|stop|scrap|no(?:pe)?(?: thanks| thank you)?$)/i;
// Nothing yet: they agree, or they are still thinking.
const thinks =
  /^(?:(?:yes|yeah|yep|ok|okay|sure|um+|uh+|hm+|well|so|please|thanks|thank you|let me (?:think|see)|hold on|hang on|wait|(?:just )?(?:one|a|give me a|just a) (?:second|sec|moment|minute))\b[,.! ]*)+$/i;
export const pauses = (said: string) => thinks.test(said.trim());
// They were asked about an email and talk about something else instead. “Write
// that I'll be late” still is about the email.
export function turnsAway(said: string) {
  const s = bare(said);
  if (leaves(said) || asksProgress(said) || /^remind me\b/i.test(s))
    return true;
  if (
    begins(said) ||
    /^(?:write|say|put|make|draft|do) (?:that|about|to|him|her|them|it|something|down)\b/i.test(
      s,
    )
  )
    return false;
  return (
    !!jobRequest(said) ||
    outside(said) ||
    (!!live(said) &&
      (/\?\s*$/.test(s) ||
        /^(?:check|look|google|search|read|open|show)\b/i.test(s)))
  );
}
const aside =
  /^(?:what(?!['’ ]?(?:s)? ?(?:about|if)\b)|who|when|where|why|how(?! about\b)|which|is|are|do|does|did|was|were)\b.*\?\s*$/i;
// What they said once they were asked. Nothing means it was about something
// else, and “dropped” that they don't want it anymore.
export function hears(wish: Wish, said: string): Wish | "dropped" | undefined {
  const s = said.trim();
  if (drop.test(s.replace(/[.!]+$/, ""))) return "dropped";
  if (aside.test(bare(s))) return;
  const parts = [...wish.parts, s];
  if (wish.replies) return { ...wish, parts: [s] };
  // An address nobody knows yet is for the card.
  if (nobodyYet.test(s) && !wish.to && !wish.open) {
    const about = wish.about || !!read(s.replace(nobodyYet, " ")).about;
    return { ...wish, parts, open: true, about };
  }
  const found = read(s, !wish.to && !wish.open);
  if (wish.about)
    return {
      ...wish,
      parts,
      ...(found.to ? { to: found.to } : { open: true }),
    };
  // They were only asked what it should say, so that is it.
  if (wish.to || wish.open) return { ...wish, parts, about: true };
  return { ...wish, parts, to: found.to, about: found.about };
}

const yours = (text: string) =>
  text
    .replace(/\bmyself\b/g, "yourself")
    .replace(/\b[Mm]y\b/g, "your")
    .replace(/\b[Oo]ur\b/g, "your");
export const label = ({ to }: Wish) =>
  to ? "email to " + yours(to).slice(0, 50) : "email";

const named = /\b(?:e-?mail|draft|subject(?: line)?|card)\b/i;
const elsewhere =
  /\bmy (?:\p{L}+ ){1,2}(?:mailbox|account|inbox|e?-?mail|gmail|outlook|address)\b/iu;
const subject =
  /^(?:(?:back to|about|as for) )?(?:the|that|this|my)(?: other)? e-?mail\b/i;
// “The email should say …” goes on with one that still lacked something.
export const resumes = (said: string) =>
  subject.test(bare(said)) && !asksToRevise(said);
const redirects =
  /^(?:(?:no|actually|wait|sorry)\b[, ]*)*(?:(?:send|address|write|make) (?:it|that|the (?:e-?mail|draft))(?: out)? to\b|(?:it['’]?s|it is|it should (?:go|be)|that['’]?s) (?:actually )?(?:to|for)\b)/i;
const adds = /^(?:tell|ask|let|thank|remind|wish) (?:him|her|them)\b/i;
// Whether they want the last email to be different. `fresh` is right after the
// bot spoke about it. Without that they have to say what they mean.
export function revises(said: string, fresh: boolean) {
  const s = bare(said);
  // “Drop Mia a line” takes nothing out.
  if (aside.test(s) || sendsIt(said) || /^drop\b.*\ba (?:line|note)\b/i.test(s))
    return false;
  if (
    /^(?:use|send|from|make|switch|change|write|put)\b/i.test(s) &&
    elsewhere.test(s)
  )
    return fresh || named.test(s) || /\b(?:it|that)\b/i.test(s);
  if (redirects.test(said.trim()) || adds.test(s))
    return fresh || named.test(s);
  if (subject.test(s) && /\b(?:should|has to|needs to|must)\b/i.test(s))
    return true;
  return asksToRevise(said) && (fresh || named.test(said));
}
// “No, it's for Leo” is about another email by name.
export const renames = (said: string) => {
  if (!redirects.test(said.trim())) return;
  const { to } = read(said.replace(/ instead\b/i, ","));
  return to && label({ parts: [], to });
};
// “Send it.” Nobody can do that by voice, and only the person can at all.
export const sendsIt = (said: string) =>
  /^(?:(?:just|now|then|go ahead and) )*(?:send|submit|fire off)(?: (?:it|that|this|them|(?:the|that|this|my) (?:e-?mail|draft|mail)(?: to .{1,40})?))?(?: (?:off|out|now|then|already|right away))*$/i.test(
    bare(said).replace(/[.!?\s]+$/, ""),
  );
export const drops = (said: string, fresh: boolean) =>
  drop.test(said.trim().replace(/[.!]+$/, "")) && (fresh || named.test(said));
export const readsIt = (said: string, fresh: boolean) => {
  const s = bare(said);
  return (
    (/^(?:read|what (?:does|did)|what['’]?s in|tell me what|let me hear)\b/i.test(
      s,
    ) &&
      /\b(?:the|that|this) (?:e-?mail|draft)\b/i.test(s)) ||
    (fresh &&
      /^(?:read (?:it|that)\b|what (?:does|did) it say\b|let me hear it\b)/i.test(
        s,
      ))
  );
};
// “Did it go out?”
export const asksIfSent = (said: string) =>
  /^(?:did|has|was|is|have)\b.{0,40}\b(?:go(?:ne)? out|sent|send it|send the e-?mail)\b/i.test(
    bare(said),
  );
