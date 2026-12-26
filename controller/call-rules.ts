// What a sentence on a call asks for. A small local model does the talking, so
// anything about work, live information or a promise is decided here instead.
const filler =
  /^(?:(?:so|and|also|hey|hi|okay|ok|well|um|uh|great|cool|thanks|thank you|yeah|yes|actually|oh|now|then|alright|right|perfect|nice)\b[,.! ]*)+/i;
const manners =
  /^(?:(?:(?:can|could|would|will) you|(?:i|i['’]d|i would) (?:need|want|like) you to|please|go ahead and|let['’]s|help me(?: to)?|do (?:me|us) a (?:big |quick |small )?favou?r(?:,? and|[,:])|start|just|quickly|also)\s+)+/i;
const later =
  /(?:^|[, ]+)(?:after (?:(?:this|the|our) (?:phone )?call|this|that|we hang up|we['’]re done|i hang up)\b(?! \w+ (?:is|was)\b)|(?:when|once) (?:we['’]re|we are|this is|the call is|we) (?:done|over|finished|hang up)|later(?: on)?|afterwards?)[,. ]*/i;
const things =
  "list|checklist|plan|draft|recipe|summary|outline|itinerary|email|letter|message|note|text|reply|script|speech|toast|comparison|table|agenda|timeline|template|report|paragraph|post|caption|story|poem|joke list|ideas|names|steps|instructions|guide|overview|pitch|invitation|announcement|bio|cover letter|menu|workout|routine|budget|proposal|review";
const work = new RegExp(
  "^(?:(?:write|draft|compose|prepare|create|build|outline|brainstorm|design|research|compare|analy[sz]e|summari[sz]e|recap|organi[sz]e|generate|proofread|rewrite)\\b(?! (?:to|with me)\\b)" +
    "|(?:make|do) (?:me |us )?(?:a|an|the|my|some|up)\\b" +
    "|plan (?:a|an|the|my|our|out|me|for|\\w+day)\\b" +
    "|(?:come up with|put together|work on|look into|figure out|write up|type up|jot down)\\b" +
    "|(?:give|send|get|text|write|show|find) (?:me|us) (?:\\S+ ){0,6}?(?:" +
    things +
    ")s?\\b" +
    "|i(?:['’]ll| will)? (?:still |also |just )*(?:need|want|['’]d like|would like) (?:a|an|some|the|that|your) (?:\\S+ ){0,5}?(?:" +
    things +
    ")s?\\b)",
  "i",
);
// Talk that only sounds like work, or an answer someone wants to hear now.
const chat =
  /^(?:(?:do|make|give) (?:me|us) (?:a (?:big |quick |small )?)?favou?r\b|do (?:the|some|a bit of) (?:math|maths|sums?)\b|i(?:['’]ll| will)? (?:still |also |just )*(?:need|want|['’]d like|would like) (?:a|another|one|some|just a) (?:second|sec|moment|minute|break|bit|while|hand)\b)|\b(?:out loud|aloud)\b/i;
// Something to keep, which is better read than heard.
export const written = (text: string) =>
  new RegExp("\\b(?:" + things + ")s?\\b", "i").test(text);
// Anything longer than a couple of spoken sentences belongs in the chat.
export const worthReading = (text: string, request: string) =>
  text.length > 240 ||
  written(request) ||
  /\n|```|https?:\/\/|\*\*|^\s*(?:[-*]|\d+\.)\s/m.test(text);
const revise =
  /^(?:make|rewrite|redo|shorten|change|turn|translate|add|remove|cut|expand|fix)\b.*\b(?:it|that|this|them|one|list|plan|draft|email|letter|message|version)\b/i;
export const sentences = (text: string) =>
  text.match(/[^.!?]+(?:[.!?]+(?=\s|$)|$)|[^.!?]+[.!?]+\S*/g) ?? [text];
export const bare = (sentence: string) => {
  let s = sentence.trim();
  for (let before = ""; before !== s;) {
    before = s;
    s = s.replace(filler, "").replace(manners, "").trim();
  }
  return s;
};
export type Job = { prompt: string; label: string; later: boolean };
export function jobRequest(text: string, earlier = false): Job | undefined {
  for (const sentence of sentences(text)) {
    const deferred = later.test(sentence);
    const s = bare(sentence.replace(later, " "));
    if (
      /^make (?:sure|sense|it (?:to|through))\b/i.test(s) ||
      chat.test(s) ||
      !(work.test(s) || (earlier && revise.test(s)))
    )
      continue;
    return {
      prompt: text.trim(),
      label: label(s),
      later: deferred,
    };
  }
}
// What to call a request that the talking model put into words.
export const errand = "task you gave me";
export const calledIt = (request: string) =>
  jobRequest(request)?.label ??
  (/\?\s*$/.test(request) ||
  /^(?:what|who|when|where|why|how|which|is|are|do|does|did|will|can|check|find|look|search)\b/i.test(
    bare(request),
  )
    ? "answer"
    : errand);
// They don't want it anymore, after all.
export const callsOff = (text: string, fresh: boolean) =>
  /^(?:(?:no|nah|actually|oh|sorry|okay|ok|you know what|wait)\b[,. ]*)*(?:never ?mind|cancel|forget (?:it|that|about|the)\b|scrap|stop (?:it|that|working|looking|searching)\b|don['’]?t (?:bother|do (?:it|that)))/i.test(
    text.trim(),
  ) &&
  (fresh || /\b(?:it|that|the|this)\b/i.test(text));
// Enough was said to be worth going over afterwards.
export const saidMuch = (lines: string[]) =>
  lines.filter(
    (x) =>
      x.trim().split(/\s+/).length > 2 &&
      ![leaves, checksLine, smallTalk, agrees, declines].some((is) => is(x)),
  ).length > 2;
// Short enough to say aloud: "packing list for the move".
function label(request: string) {
  const s = request
    .replace(/[.!?\s]+$/, "")
    .replace(/^plan (?:out )?(?:for )?/i, "make a plan for ")
    .replace(/\bmy\b/gi, "your");
  const thing =
    /^(?:write|draft|compose|prepare|create|build|outline|generate|make|do|come up with|put together|give|send|get|text|show|find|plan|design|i (?:\S+ )*?(?:need|want|like))(?: (?:me|us|up))?(?: (?:a|an|the|our|some|that|your))? (.+)$/i.exec(
      s,
    )?.[1];
  const short = (thing ?? s).replace(/\s+/g, " ");
  if (short.length <= 60) return short;
  return short.slice(0, 60).replace(/\s+\S*$/, "") + "…";
}
export const finished = (name: string, posted: boolean) =>
  /^(?:compare|research|look|analy|summar|recap|figure|organi|brainstorm|work on|proofread|rewrite|redo|shorten|change|turn|translate|add|remove|cut|expand|fix|make)/i.test(
    name,
  )
    ? "That’s done: " + name + "." + (posted ? " It’s in the chat." : "")
    : "The " + name + " is ready." + (posted ? " It’s in the chat." : "");

const numbers =
  "zero one two three four five six seven eight nine ten eleven twelve".split(
    " ",
  );
const amounts: Record<string, number> = {
  a: 1,
  an: 1,
  fifteen: 15,
  twenty: 20,
  thirty: 30,
  forty: 40,
  "forty-five": 45,
};
// People say times loosely: "in ten minutes", "tonight at eight", "ten thirty".
// This writes them out, and a new time keeps the half of the day it replaces.
export function clock(text: string, now = new Date(), replaces?: string) {
  const digits = (_: string, before = "", hour: string, minute?: string) =>
    before +
    numbers.indexOf(hour.toLowerCase()) +
    (minute ? ":" + amounts[minute.toLowerCase().replace(" ", "-")] : "");
  const spoken = `(${numbers.slice(1).join("|")})(?:[ -](fifteen|thirty|forty[ -]five))?\\b`;
  let s = text
    .replace(new RegExp("\\b(at |in )" + spoken, "gi"), digits)
    .replace(new RegExp("^()" + spoken + "(?=[.!?]?$)", "i"), digits)
    .replace(
      new RegExp("()\\b" + spoken + "(?= (?:[ap]\\.?m|o.?clock)\\b)", "gi"),
      digits,
    );
  s = s.replace(/\s?o['’]?clock\b/gi, "");
  s = s.replace(
    /\bin (?:about )?(half an|an?|\d+|fifteen|twenty|thirty|forty|forty-five) (minute|hour)s?\b/i,
    (delay, amount, unit) => {
      const n = /^half/i.test(amount)
        ? 0.5
        : (amounts[amount.toLowerCase()] ?? Number(amount));
      const then = new Date(
        now.getTime() + n * (/^h/i.test(unit) ? 3600000 : 60000),
      );
      // Leave longer delays to the schedule parser, which knows exact dates.
      const tomorrow = new Date(now);
      tomorrow.setDate(now.getDate() + 1);
      const today = then.toDateString() === now.toDateString();
      if (!today && then.toDateString() !== tomorrow.toDateString())
        return delay;
      return (
        (today ? "today" : "tomorrow") +
        " at " +
        (then.getHours() % 12 || 12) +
        ":" +
        String(then.getMinutes()).padStart(2, "0") +
        (then.getHours() < 12 ? " am" : " pm")
      );
    },
  );
  let half = replaces && (Number(replaces.slice(0, 2)) < 12 ? " am" : " pm");
  s = s.replace(
    /\b(?:(tonight)|(this|tomorrow) (morning|afternoon|evening|night))\b/i,
    (_, _tonight, day = "this", part = "night") => {
      half = /morning/i.test(part) ? " am" : " pm";
      return /tomorrow/i.test(day) ? "tomorrow" : "today";
    },
  );
  if (half)
    s = s.replace(
      /(\bat |^)(1[0-2]|[1-9])(:[0-5]\d)?(?![\d:])(?!\s*[ap]\.?m)/i,
      (match) => match + half,
    );
  return s;
}
// Sounds like it's about the reminder that was just read back.
export const corrects = (text: string) =>
  /^(?:no|actually|make (?:it|that)|change|at|instead|not)\b|\b(?:\d|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|noon|midnight|morning|evening|afternoon|tonight|tomorrow|\w+day)\b/i.test(
    text,
  ) && text.split(/\s+/).length <= 9;
const only = (text: string) =>
  bare(text)
    .replace(/[^\p{L}\p{N}'’ ]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
// The same words, however the recognizer wrote them this time.
export const alike = (a: string, b: string) => {
  const [x, y] = [a, b].map((text) =>
    text
      .split("\n")
      .map((line) => only(line).toLowerCase())
      .join(" "),
  );
  return x === y;
};
export const agrees = (text: string) =>
  /^(?:(?:yes|yeah|yep|yup|sure|ok|okay|please|absolutely|definitely|correct|perfect|confirm)\b.{0,24}|(?:please )?(?:do|set|save) (?:it|that)(?: up)?|go ahead|sounds good|that['’]?s right|right|great)$/i.test(
    text
      .replace(/[^\p{L}\p{N}'’ ]+/gu, " ")
      .replace(/\s+/g, " ")
      .trim(),
  ) && !/\b(?:but|not|don['’]?t|no|wait|instead|actually)\b/i.test(text);
export const declines = (text: string) =>
  /^(?:no|nope|nah|cancel|never ?mind|don['’]?t|do not|forget it|not now|leave it)\b/i.test(
    text.trim(),
  );
export const leaves = (text: string) =>
  /^(?:(?:that['’]s (?:all|it)|i (?:have|['’]ve got|got) to go|gotta go|talk (?:to you )?(?:later|soon)|now|for (?:today|now|tonight)|have a (?:good|nice) (?:one|day|night|evening|weekend)|see you(?: later| soon| tomorrow)?|good ?night|(?:good)?bye(?: bye)?|hang up|end the call)\s*)+$/i.test(
    only(text),
  );
// "How's that list coming?" but not "How's it going?" with nothing to report.
export const asksProgress = (text: string) =>
  sentences(text).some((sentence) =>
    /^(?:(?:did|have) you (?:already )?(?:finish|done|do|get|complete|write|written|start|send|sent|make|made)\w*\b|(?:is|are) (?:it|that|they|those|(?:the|my) (?:\S+ ){0,5}?\S+) (?:ready|done|finished)\b|how(?:['’]s| is| are) (?:it|that|(?:the|my|that|those) .{1,60}) (?:coming|going)\b|(?:any|what['’]s the) (?:news|update|progress|status)\b|what are you (?:working on|doing)\b|what did you (?:find|come up with)\b|how far (?:along )?are you\b|are you (?:done|finished|still working))/i.test(
      bare(sentence),
    ),
  );
export const smallTalk = (text: string) =>
  /^how(?:['’]s| is) it going\b/i.test(bare(text));
// Things a bot on a call can't see, and what to call them.
export function live(text: string) {
  const s = bare(text);
  const own =
    /\b(?:check|read|open|look (?:at|in|through)|see|go through|any|what['’]s (?:in|on)|show me)\b.{0,24}\b(?:my|new)\b.{0,16}\b(emails?|inbox|calendar|messages|texts|voicemail|schedule|bank account|files)\b/i.exec(
      s,
    );
  if (own) return "your " + own[1].toLowerCase();
  if (/^(?:look up|google|search (?:for|online|the))\b/i.test(s))
    return "the web";
  if (
    /\b(?:weather|forecast|temperature outside|(?:is|will) it (?:going to )?(?:rain|snow)|raining|snowing)\b/i.test(
      s,
    ) &&
    /\b(?:what|how|is|will|check|today|tomorrow|now|tonight)\b/i.test(s)
  )
    return "the weather";
  if (
    /\b(?:latest|today['’]?s|breaking) (?:news|headlines)\b|\bthe news\b/i.test(
      s,
    )
  )
    return "the news";
  if (
    /\b(?:stock|share|bitcoin|crypto) prices?\b|\bprice of (?:bitcoin|gold|oil)\b/i.test(
      s,
    )
  )
    return "live prices";
  if (
    /\b(?:the )?(?:score|traffic|flight status)\b/i.test(s) &&
    /\b(?:what|how|check|is)\b/i.test(s)
  )
    return "that live";
}
// Acts out in the world, which no bot can do from a call.
export const outside = (text: string) =>
  sentences(text).some((sentence) =>
    /^(?:send (?:(?:an?|the|this|that|my) )?(?:e-?mail|text|message|letter|it|this|that) to\b.*\b(?:saying|telling|and send|that)\b|(?:send|forward) (?:it|this|that|an?|the)\b.*\bto\b|(?:e-?mail|text|message|call|phone|ring) (?:my|him|her|them|the|dr\.?|[A-Z]\w+)\b|(?:book|reserve|order|buy|pay) (?:me|us|a|an|the|my|some|more|for)\b|play (?:me|some|a|the|my)\b|turn (?:on|off|up|down)\b|set (?:a|an|my|the) (?:timer|alarm)\b)/.test(
      bare(sentence).replace(/^[A-Z]/, (x) => x.toLowerCase()),
    ),
  );
// The talking model sometimes says it did things. It never does.
export const boasts = (reply: string) =>
  /\bI(?:['’]ve| have| just| already|['’]ll| will)?(?: just| already)? (?:finished|completed|sent|booked|found|checked|scheduled|ordered|emailed|called|texted|wrote|written|updated|uploaded|reserved|arranged|prepared|looked|check|send|book|order|email|call|text|schedule|look (?:it|that|into)|find|get back|remind|remember|let you know)\b|\blet['’]s check\b|\blet me (?:check|look|find|see if)\b|\b(?:it|report|list)['’]?s (?:almost|nearly) (?:done|ready|finished)\b/i.test(
    reply,
  );
// Asked for on the call, though nothing came of it.
export const asksFor = (text: string) =>
  sentences(text).some((sentence) =>
    /\b(?:don['’]t forget|(?:send|give|get|write|make|tell|show) me\b|i (?:still |also )*(?:need|want) (?:a|an|the|that|those|my|you)\b|you (?:still )?owe me|remember to|make sure (?:you|to)|(?:can|could|would|will) you (?:please |also )*(?!hear|see|believe|imagine|say|repeat|explain|tell)\w+)/i.test(
      sentence,
    ),
  );
// Left open even when the talk went on.
export const stillOwed = (text: string) =>
  /\b(?:don['’]t forget|remember to|make sure (?:you|to)|you (?:still )?owe me|i (?:still|also) (?:need|want))\b/i.test(
    text,
  );
export const joined = (items: string[]) =>
  items.length < 2
    ? (items[0] ?? "")
    : items.slice(0, -1).join(", ") + " and " + items.at(-1);
export function title(jobs: string[], lines: string[]) {
  const words =
    jobs[0] ??
    lines.map(bare).find((x) => x.split(/\s+/).length > 2) ??
    lines[0] ??
    "";
  const short =
    words.length <= 48
      ? words
      : words.slice(0, 48).replace(/\s+\S*$/, "") + "…";
  return short.charAt(0).toUpperCase() + short.slice(1).replace(/[.!,]+$/, "");
}
// What is still open after a call. Empty when nothing is owed.
export function owed(state: {
  cut: boolean;
  going: string[];
  failed?: string[];
  asking?: string;
  missed: string[];
}) {
  const parts: string[] = [];
  if (state.going.length)
    parts.push(
      "Still in progress when the call ended: " + joined(state.going) + ".",
    );
  if (state.failed?.length)
    parts.push(
      "I couldn’t finish " +
        joined(state.failed) +
        ". You can ask me to try again here.",
    );
  if (state.asking) parts.push(state.asking);
  if (state.missed.length)
    parts.push(
      "You also asked: " +
        state.missed.map((x) => "“" + x + "”").join(" and ") +
        " Want me to do that?",
    );
  if (parts.length && state.cut) parts.unshift("The call cut off.");
  return parts.join("\n\n");
}

// A short name for the call. The small model sometimes adds things nobody
// said, so most of the name, and every number, has to come from the call.
export function named(answer: string, transcript: string) {
  const s = answer
    .trim()
    .replace(/^["“]+|["”.]+$/g, "")
    .replace(/^(?:title|name): */i, "")
    .trim();
  const split = (x: string) =>
    (x.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []) as string[];
  const heard = new Set(split(transcript));
  const starts = new Set([...heard].map((w) => w.slice(0, 5)));
  const words = split(s);
  const telling = words.filter(
    (w) =>
      /\d/.test(w) ||
      (w.length > 3 &&
        !/^(?:about|call|chat|from|into|over|planning|talk|that|this|with|your)$/.test(
          w,
        )),
  );
  return s.length <= 48 &&
    words.length < 8 &&
    telling.length &&
    !/\n|\b(?:bot|person|user|caller|assistant)\b/i.test(s) &&
    telling.every((w) => !/\d/.test(w) || heard.has(w)) &&
    telling.filter((w) => starts.has(w.slice(0, 5))).length * 2 >=
      telling.length
    ? s.charAt(0).toUpperCase() + s.slice(1)
    : undefined;
}

const afterCall =
  /(?:^|[, ]+)(?:and |so |then )?(?:after|when|once|as soon as|now that) (?:(?:i|we|you)(?:['’](?:ve|re|m))? ?(?:are |have |just )?(?:end(?:ed)?|finish(?:ed)?|done|hang up|hung up|review(?:ed)?|read|leave)(?: (?:reviewing|reading|listening to|going (?:over|through)|with))?(?: (?:this|the|it|our)\b)?(?: (?:phone |voice )?(?:call|chat|transcript)\b)?|(?:this|the|our|it)(?: (?:phone |voice )?call)?(?:['’]s| is)? ?(?:over|done|finished|ends?|ended)|(?:this|the|our) (?:phone |voice )?(?:call|chat))(?: (?:is |has )?(?:over|done|finished|ends?|ended))?[,. ]*/i;
const inChat =
  /[, ]*\b(?:in|into|on|to) (?:the|this|our) (?:chat|messages?|conversation)\b/i;
const afterwardsWord = /[, ]*\b(?:later(?: on)?|afterwards?)\b/i;
const writes =
  /^(?:say|tell|send|write|message|text|reply|respond|answer|give|leave|post|drop|type|share|explain|list|summari[sz]e|recap|ask|let me know|show)\b/i;
// "After this call, say hello" and "send me a message": something to write in
// the chat once the call is over. Returns only what to write.
export function afterwards(text: string) {
  for (const sentence of sentences(text)) {
    let s = sentence.trim();
    let later = false;
    for (const when of [afterCall, inChat, afterwardsWord])
      if (when.test(s)) {
        later = true;
        s = s.replace(when, " ").trim();
      }
    s = bare(s.replace(/^[, ]+/, ""))
      .replace(/^make sure (?:you |to )+/i, "")
      .replace(/\s+/g, " ")
      .replace(/ (?:please|okay|ok|for me)[.!?]*$/i, "")
      .replace(/[.!?, ]+$/, "");
    if (
      writes.test(s) &&
      (later ||
        /^(?:(?:send|leave|drop|write) me|message me|text me)\b/i.test(s))
    )
      return s;
  }
}
// "Hello? Are you still there?" checks the line. Once the call is over there is
// nothing left to answer.
export const checksLine = (text: string) =>
  sentences(text).every((sentence) =>
    /^(?:(?:hello|hey|hi|sorry|pardon|what|huh|hm+|testing|one two(?: three)?)|(?:are )?you (?:still )?(?:there|with me)|(?:can|do|did) you (?:still )?hear (?:me|that)(?: (?:now|okay|ok))?|is (?:this|it|anyone|anybody|the (?:mic|microphone)) (?:on|working|there|connected)|did (?:we|you|i|it) (?:get cut off|cut out|freeze|drop))(?: (?:hello|hey|hi|there|now|again|anyone|anybody))*$/i.test(
      sentence
        .replace(/[^\p{L}\p{N}'’ ]+/gu, " ")
        .replace(/\s+/g, " ")
        .trim()
        .replace(/^(?:(?:hello|hey|hi|sorry|um|uh|okay|ok|so)\s+)+(?=\S)/i, ""),
    ),
  );
// Keep the review tied to the recorded turns. A rejected job (for example,
// a full queue) must not silently become a second request to the model.
type Turn = { speaker: string; value: string; handled: boolean };
export function followUps(lines: Turn[], jobs: { prompt: string }[]) {
  const tasks = new Set<string>();
  const missed = new Set<string>();
  // A request can take a few turns, one on each line.
  const prompts = new Set(
    jobs.flatMap((j) => [j.prompt, ...j.prompt.split("\n")]),
  );
  const final = lines.findLast((x) => x.speaker === "person");
  for (const line of lines) {
    const { value, handled } = line;
    if (
      line.speaker !== "person" ||
      prompts.has(value) ||
      outside(value) ||
      checksLine(value)
    )
      continue;
    const last = line === lines.at(-1);
    const task = afterwards(value);
    const request = asksFor(value);
    if (!handled && !last && jobRequest(value)) missed.add(value);
    else if (task) tasks.add(task);
    else if (
      last &&
      !leaves(value) &&
      !agrees(value) &&
      !declines(value) &&
      (/\?\s*$/.test(value) || request)
    )
      tasks.add(value);
    else if (
      (!handled && (request || jobRequest(value))) ||
      // The bot had no answer to the last question before they hung up.
      (!handled && line === final && !last && /\?\s*$/.test(value)) ||
      (inChat.test(value) &&
        /^put (?:it|this|that)\b/i.test(bare(value.replace(afterCall, " "))))
    )
      missed.add(value);
  }
  // Keep the existing limit on composition. Surface any overflow for the
  // person to decide about instead of dropping it or running more work.
  const unique = [...tasks];
  for (const task of unique.slice(0, -3)) missed.add(task);
  return { tasks: unique.slice(-3), missed: [...missed] };
}
// The words themselves, when that is all that was asked: "say hello".
export function wording(task: string) {
  const s =
    /^(?:say|write|type|post|reply|respond|answer|send)(?: back)?(?: me| us)?(?: with)?(?: just)?(?: the (?:words?|phrase))? ["“]?(.+?)["”]?(?: (?:to me|back|again))?$/i.exec(
      task,
    )?.[1];
  if (
    !s ||
    s.split(" ").length > 5 ||
    /^(?:something|anything|an?|the|what|whatever|if|how|why|when|who|whether|that|me|about|it|your|my|to|some|one|us|back|here|in)\b|\b(?:and|about)\b/i.test(
      s,
    )
  )
    return;
  return s.charAt(0).toUpperCase() + s.slice(1) + (/[.!?]$/.test(s) ? "" : ".");
}
// Asks to hear about the call, or for any message at all.
export const wantsRecap = (task: string) =>
  /\b(?:summar|recap|what (?:we|i|you) (?:just )?(?:talked|spoke|discussed|said|covered|went over)|(?:this|the|our) call|the transcript)/i.test(
    task,
  ) ||
  /^(?:say|tell|send|write|message|text|reply|respond|answer|give|leave|post|drop|type|let me know|share)(?: (?:me|us|back|to me|something|anything|here|with|an?|quick|short|little|message|text|note|reply|response|answer))*$/i.test(
    task,
  );
const plainWords =
  /^(?:about|also|asked|asking|between|brief|calling|calls?|chat|city|conversation|deciding|different|discuss(?:ed|ing)|from|general|getting|have|having|including|information|into|making|needed|needing|other|over|particularly|planning|possible|potential|questions?|regarding|related|short|some|something|specific|such|talk|talked|talking|than|that|their|them|then|they|this|topic|using|various|wanted|wanting|were|what|when|whether|which|while|with|would|your|yours)$/i;
// One sentence about the call. The small model sometimes adds things nobody
// said, so most of it, and every name and number, has to come from the call.
export function retold(answer: string, transcript: string) {
  const s = (/^[\s\S]*?[.!?](?=\s|$)/.exec(answer.trim())?.[0] ?? "")
    .replace(/^(?:the|this|our|your) call was (?=about\b)/i, "It was ")
    .replace(/\bthe person['’]s\b/gi, "your");
  if (
    !/^It was about \S/.test(s) ||
    /\b(?:bot|person|user|caller|assistant|I)\b/.test(s)
  )
    return;
  const split = (x: string) => x.match(/[\p{L}\p{N}]+/gu) ?? [];
  const heard = new Set(split(transcript.toLowerCase()));
  const starts = new Set([...heard].map((w) => w.slice(0, 5)));
  const words = split(s.slice("It was about ".length));
  if (
    words.some((w) => /^\p{Lu}|\p{N}/u.test(w) && !heard.has(w.toLowerCase()))
  )
    return;
  const telling = words.filter((w) => w.length > 3 && !plainWords.test(w));
  const added = telling.filter((w) => !starts.has(w.toLowerCase().slice(0, 5)));
  return telling.length && added.length / telling.length <= 0.34
    ? s.replace(/^It was about/, "We talked about")
    : undefined;
}

// Someone listening has no use for a web address.
export const sayable = (text: string) =>
  text
    .replace(/ ?\(\[[^\]]*\]\([^)]*\)\)/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/ ?\(?https?:\/\/[^\s)]+\)?/g, "")
    .replace(/\*\*/g, "")
    .trim();
