// Hears one sentence at a time and hands it to the recognizer on this Mac.

// Decides where a sentence starts and ends from loudness alone.
export class Sentences {
  private floor = 0.004;
  private loud = 0;
  private quiet = 0;
  private kept: Float32Array[] = [];
  private length = 0;
  hearing = false;
  private rate: number;
  constructor(rate: number) {
    this.rate = rate;
  }
  reset() {
    this.kept = [];
    this.length = this.loud = this.quiet = 0;
    this.hearing = false;
  }
  // Returns a finished sentence once the speaker has paused.
  push(
    samples: Float32Array,
    level = loudness(samples),
  ): Float32Array | undefined {
    const seconds = samples.length / this.rate;
    const speech = level > Math.max(0.011, this.floor * 3);
    if (!speech) this.floor += (level - this.floor) * 0.05;
    this.kept.push(samples);
    this.length += samples.length;
    if (!this.hearing) {
      this.loud = speech ? this.loud + seconds : 0;
      if (this.loud >= 0.12) {
        this.hearing = true;
        this.quiet = 0;
      }
      // Keep a little of what came before, so the first word isn't clipped.
      while (
        !this.hearing &&
        this.length - this.kept[0].length > this.rate * 0.4
      )
        this.length -= this.kept.shift()!.length;
      return;
    }
    this.quiet = speech ? 0 : this.quiet + seconds;
    if (this.quiet < 0.85 && this.length < this.rate * 28) return;
    return this.finish();
  }
  finish() {
    const { hearing } = this;
    const whole = this.heard();
    this.reset();
    return hearing ? whole : undefined;
  }
  // Drops everything but the last moments of an unfinished sentence.
  keep(seconds: number) {
    while (
      this.kept.length &&
      this.length - this.kept[0].length >= this.rate * seconds
    )
      this.length -= this.kept.shift()!.length;
  }
  heard() {
    const { kept, length } = this;
    const whole = new Float32Array(length);
    let at = 0;
    for (const part of kept) {
      whole.set(part, at);
      at += part.length;
    }
    return whole;
  }
}
export function loudness(samples: Float32Array) {
  let sum = 0;
  for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
  return Math.sqrt(sum / samples.length);
}

// What a voice should read aloud, split where a person would breathe. Only
// finished sentences come back until the reply is done.
export function speakable(text: string, done: boolean) {
  const plain = text
    .replace(/```[\s\S]*?(?:```|$)/g, "\nThe code is in the chat.\n")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/https?:\/\/\S+/g, "a link")
    .replace(/^\s*(?:[-*+]|#{1,6}|>)\s+/gm, "")
    .replace(/^\s*\|?[\s:|-]+\|?\s*$/gm, "")
    .replace(/[*_`~|]+/g, " ");
  const parts = plain.match(
    /[^\n.!?]*(?:[.!?](?!\s|$)[^\n.!?]*)*(?:[.!?]+|\n|$)/g,
  );
  const all = (parts ?? []).filter(Boolean);
  // The last piece may still grow: "3." can turn into "3.5".
  if (!done) all.pop();
  return all
    .map((part) => part.replace(/\s+/g, " ").trim())
    .filter((part) => /[\p{L}\p{N}]/u.test(part));
}

const number =
  /^(?:\d.*|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|(?:thir|four|fif|six|seven|eigh|nine)teen|(?:twen|thir|for|fif|six|seven|eigh|nine)ty|hundred|thousand|million|oclock)$/;
// Numbers all count as the same word, since "nine thirty" may come back as 9:30.
function words(text: string) {
  const found: { end: number; word: string }[] = [];
  for (const match of text.matchAll(
    /\d+(?:[:.,]\d+)*|[\p{L}\p{N}]+(?:['’][\p{L}]+)*/gu,
  )) {
    const end = match.index + match[0].length;
    const plain = match[0].toLowerCase().replace(/[’']/g, "");
    const word = number.test(plain) ? "#" : plain;
    if (word === "#" && found.at(-1)?.word === "#") found.at(-1)!.end = end;
    else found.push({ end, word });
  }
  return found;
}
// A recognizer rarely spells its own voice perfectly: "Paris" or "Parris".
function alike(a: string, b: string) {
  if (a === b) return true;
  const slack = Math.max(a.length, b.length) >= 7 ? 2 : a.length >= 4 ? 1 : 0;
  if (!slack || Math.abs(a.length - b.length) > slack) return false;
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++)
      next[j] = Math.min(
        row[j] + 1,
        next[j - 1] + 1,
        row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    row = next;
  }
  return row[b.length] <= slack;
}
const halt = /^(?:stop|wait|pause|quiet|enough|cancel)$/;
// While Posse speaks, the microphone may pick up its voice. Returns what the
// person said, or nothing when it was only Posse. A finished sentence may be
// a single word, such as "Why?".
export function saidOver(heard: string, spoken: string, finished: boolean) {
  const normalized = heard.normalize("NFKC"),
    mine = words(normalized),
    theirs = words(spoken.normalize("NFKC")).map((x) => x.word);
  // Cut a run of Posse's own words off the front. Fewer than three may be
  // the start of a question. The very first word is often clipped.
  let cut = 0;
  for (const from of [0, 1])
    theirs.forEach((_, at) => {
      let n = 0;
      // A recognizer sometimes swallows a short word.
      for (let t = at; from + n < mine.length && t < theirs.length; t++)
        if (alike(mine[from + n].word, theirs[t])) n++;
        else if (!n || !alike(mine[from + n].word, theirs[t + 1] ?? "")) break;
      if (n >= 3) cut = Math.max(cut, from + n);
    });
  const rest = mine.slice(cut);
  // Both sides talk about the same things, so a shared word only counts as an
  // echo when a neighbor follows it in the same order.
  const places = rest.map(({ word }) =>
    theirs.flatMap((x, at) => (alike(word, x) ? [at] : [])),
  );
  const follows = (i: number, by: number) =>
    !!places[i]?.some((p) => places[i + by]?.some((q) => q > p && q - p <= 2));
  const fresh = rest.map(
    (_, i) =>
      !places[i].length ||
      (rest.length > 1 &&
        ![1, 2].some((by) => follows(i, by) || follows(i - by, by))),
  );
  const count = fresh.filter(Boolean).length;
  const together = fresh.some((x, i) => x && fresh[i + 1]);
  if (
    !rest.some(({ word }, i) => fresh[i] && halt.test(word)) &&
    !(finished && !cut && count && count === rest.length) &&
    !(together && count / rest.length >= 0.4)
  )
    return "";
  if (!cut) return heard.trim();
  return normalized
    .slice(mine[cut - 1].end)
    .replace(/^[^\p{L}\p{N}]+/u, "")
    .trim();
}
// Asks for silence, not for an answer.
export const hushes = (text: string) =>
  /^(?:(?:okay|ok|hey|please|no|that[’']?s) )*(?:stop|wait|pause|quiet|be quiet|enough|cancel|hold on|never ?mind|stop talking|one (?:second|moment))(?: (?:please|stop|wait|a (?:second|minute|moment)))*$/i.test(
    text
      .replace(/[^\p{L}\p{N}’' ]+/gu, " ")
      .replace(/\s+/g, " ")
      .trim(),
  );

const headers = () => ({
  "X-Posse-Protocol": "3",
  authorization: "Bearer " + (sessionStorage.getItem("workspace") ?? ""),
});
const language = () => encodeURIComponent(navigator.language);
export async function canListen() {
  if (!navigator.mediaDevices?.getUserMedia) return false;
  try {
    const result = await fetch(
      "/voice?conversation=main&language=" + language(),
      { headers: headers() },
    );
    return result.ok && (await result.json()).ready === true;
  } catch {
    return false;
  }
}
export function pcm16(audio: Float32Array) {
  const data = new Int16Array(audio.length);
  for (let i = 0; i < audio.length; i++)
    data[i] = Math.round(Math.max(-1, Math.min(1, audio[i])) * 32767);
  return data;
}

async function write(bot: string, audio: Float32Array, rate: number) {
  const data = pcm16(audio);
  const result = await fetch(
    `/voice?conversation=${encodeURIComponent(bot)}&rate=${rate}&language=${language()}`,
    { method: "POST", headers: headers(), body: data },
  );
  if (!result.ok) throw Error("Couldn’t make out the words. Try again.");
  return ((await result.json()).text as string).trim();
}

type Mode = "open" | "guarded" | "closed";
export type Ear = {
  // Closed drops all sound. Guarded listens for someone talking over a reply.
  mode: (value: Mode) => void;
  // Uses whatever has been said so far.
  finish: () => void;
  close: () => void;
};
export async function listen(
  bot: string,
  on: {
    level: (value: number) => void;
    hearing: (value: boolean) => void;
    writing: () => void;
    // Mixed text started during a reply, so it may hold some of that reply.
    text: (value: string, mixed: boolean) => void;
    // Whether these words, heard during a reply, came from the person.
    over?: (value: string, finished: boolean) => boolean;
    problem: (message: string) => void;
    // The microphone went away, so nothing more will be heard.
    lost: () => void;
  },
): Promise<Ear> {
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });
  } catch (error) {
    throw Error(
      (error as Error).name === "NotFoundError"
        ? "No microphone found."
        : "Posse can’t use the microphone. Allow it in System Settings, under Privacy & Security.",
    );
  }
  let context: AudioContext | undefined;
  try {
    context = new AudioContext({ sampleRate: 16000 });
    return connect(bot, on, stream, context);
  } catch (error) {
    for (const track of stream.getTracks()) track.stop();
    void context?.close().catch(() => {});
    throw error;
  }
}

function connect(
  bot: string,
  on: Parameters<typeof listen>[1],
  stream: MediaStream,
  context: AudioContext,
): Ear {
  const source = context.createMediaStreamSource(stream);
  const tap = context.createScriptProcessor(1024, 1, 1);
  const sentences = new Sentences(context.sampleRate);
  let mode: Mode = "open",
    closed = false,
    hearing = false,
    mixed = false,
    checking = false,
    unchecked = 0;
  // The recognizer takes one piece at a time.
  let work: Promise<unknown> = Promise.resolve();
  const read = (audio: Float32Array) => {
    const text = work.then(() => write(bot, audio, context.sampleRate));
    work = text.catch(() => {});
    return text;
  };
  async function done(audio?: Float32Array) {
    if (!audio) return;
    const over = mixed;
    mixed = false;
    on.writing();
    try {
      const text = await read(audio);
      if (!closed) on.text(text, over);
    } catch (error) {
      if (!closed) on.problem((error as Error).message);
    }
  }
  // Decides by the words, since a speaker can be as loud as a person.
  async function check(audio: Float32Array, finished: boolean) {
    checking = true;
    unchecked = 0;
    const text = await read(audio).catch(() => "");
    checking = false;
    if (closed || mode === "closed") return;
    if (mode === "guarded") {
      if (!on.over?.(text, finished)) {
        if (!finished) sentences.keep(1.5);
        return;
      }
      mode = "open";
      mixed = !finished;
      if (!finished) on.hearing((hearing = true));
    }
    if (finished) {
      on.writing();
      on.text(text, true);
    }
  }
  tap.onaudioprocess = (event) => {
    if (mode === "closed") return;
    // The browser reuses this buffer.
    const samples = event.inputBuffer.getChannelData(0).slice();
    const level = loudness(samples);
    const audio = sentences.push(samples, level);
    if (mode === "guarded") {
      unchecked = sentences.hearing ? unchecked + samples.length : 0;
      if (audio) void check(audio, true);
      else if (!checking && unchecked > context.sampleRate * 0.6)
        void check(sentences.heard(), false);
      return;
    }
    on.level(Math.min(1, level * 5));
    if (sentences.hearing !== hearing) on.hearing((hearing = !hearing));
    if (audio) void done(audio);
  };
  source.connect(tap);
  // Safari only runs a processor that leads somewhere. Its output is silent.
  tap.connect(context.destination);
  stream.getAudioTracks()[0].onended = () => {
    if (!closed) on.lost();
  };
  // Resume can wait for interaction. Keep close available in the meantime.
  void context.resume().catch(() => {
    // Even an immediate rejection must arrive after the caller has the ear.
    queueMicrotask(() => {
      if (closed) return;
      close();
      on.lost();
    });
  });
  function close() {
    if (closed) return;
    closed = true;
    tap.onaudioprocess = null;
    source.disconnect();
    tap.disconnect();
    for (const track of stream.getTracks()) track.stop();
    void context.close().catch(() => {});
  }
  return {
    mode(value) {
      if (mode === value) return;
      // Someone may already be talking as a reply ends.
      if (mode === "guarded" && value === "open") mixed = sentences.hearing;
      else {
        sentences.reset();
        hearing = mixed = false;
      }
      unchecked = 0;
      mode = value;
      on.level(0);
    },
    finish: () => void done(sentences.finish()),
    close,
  };
}

export const voices = () =>
  "speechSynthesis" in window
    ? speechSynthesis
        .getVoices()
        .filter(
          (v) =>
            v.localService &&
            v.lang.startsWith(navigator.language.split("-")[0]),
        )
    : [];
