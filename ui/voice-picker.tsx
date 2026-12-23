import { useEffect, useRef, useState } from "react";
import { Check, Play, Plus, Search, Square } from "lucide-react";
import { VoiceKeyForm, voiceMark, voiceProblem } from "./accounts.tsx";
import {
  parse,
  saveVoice,
  say,
  type Sources,
  sources,
  speech,
  type Voice,
  voiceOf,
} from "./speech.ts";

// Chooses who reads this bot's replies aloud.
export function VoicePicker({
  bot,
  name,
  speed = 1,
  sampling,
}: {
  bot: string;
  name: string;
  speed?: number;
  // A sample is playing, so a call shouldn't listen to it.
  sampling?: (playing: boolean) => void;
}) {
  const [found, set] = useState<Sources>(),
    [choice, choose] = useState(() => voiceOf(bot)),
    [source, turn] = useState(() => parse(voiceOf(bot))?.source ?? "mac"),
    [voices, list] = useState<Voice[]>(),
    [query, filter] = useState(""),
    [error, fail] = useState(""),
    [playing, play] = useState("");
  const stop = useRef<() => void>(undefined);
  useEffect(() => {
    let gone = false;
    // A voice may have been added to this Mac since the last look.
    void sources(true).then((x) => !gone && set(x));
    return () => {
      gone = true;
      stop.current?.();
      sampling?.(false);
    };
  }, []);
  const service = found?.services.find((s) => s.id === source);
  const picked = parse(choice);
  useEffect(() => {
    list(undefined);
    if (!service?.connected) return;
    let gone = false;
    speech({ op: "voices", source })
      .then((r) => r.json())
      .then(
        (x) => !gone && list(x.voices),
        (e) =>
          !gone &&
          fail(voiceProblem(e, "Couldn’t load the voices. Try again.")),
      );
    return () => {
      gone = true;
    };
  }, [source, service?.connected]);
  if (!found) return <small className="voice-picker">Loading voices…</small>;
  const offered = source === "mac" ? found.mac : voices;
  const current =
    picked?.source === source && offered?.some((v) => v.id === picked.voice)
      ? picked.voice
      : source === "mac" && (!picked || picked.source === "mac")
        ? (found.mac[0]?.id ?? "")
        : "";
  const quiet = () => {
    stop.current?.();
    stop.current = undefined;
    play("");
    sampling?.(false);
  };
  function sample(voice: string) {
    const again = playing === voice;
    quiet();
    if (again) return;
    fail("");
    play(voice);
    sampling?.(true);
    stop.current = say(
      [`Hi, I’m ${name}.`, "This is how I sound when we talk."],
      source + ":" + voice,
      speed,
      { problem: fail, end: quiet },
    );
  }
  function pick(voice: string) {
    fail("");
    const value = source + ":" + voice;
    choose(value);
    saveVoice(bot, value);
  }
  const wanted = query.trim().toLowerCase();
  const shown = offered?.filter((v) =>
    (v.name + " " + (v.note ?? "")).toLowerCase().includes(wanted),
  );
  const natural = found.mac.some((v) => /Premium|Enhanced/.test(v.note ?? ""));
  return (
    <div className="voice-picker">
      <div className="voice-from" role="radiogroup" aria-label="Voice from">
        {[
          { id: "mac", name: "This Mac", connected: true },
          ...found.services,
        ].map((s) => (
          <button
            key={s.id}
            type="button"
            role="radio"
            aria-checked={s.id === source}
            onClick={() => {
              quiet();
              fail("");
              filter("");
              turn(s.id);
            }}
          >
            {voiceMark(s.id)}
            {s.name}
            {!s.connected && <Plus />}
          </button>
        ))}
      </div>
      {service && !service.connected && (
        <VoiceKeyForm
          key={source}
          source={source}
          name={service.name}
          done={() => void sources(true).then(set)}
        />
      )}
      {(offered?.length ?? 0) > 9 && (
        <label className="search">
          <Search />
          <input
            aria-label="Search voices"
            placeholder="Search voices"
            value={query}
            onChange={(e) => filter(e.target.value)}
          />
        </label>
      )}
      {!!shown?.length && (
        <div
          className="voices"
          role="radiogroup"
          aria-label="Voice for this bot"
        >
          {shown.map((v) => (
            <div key={v.id} data-on={v.id === current || undefined}>
              <button
                type="button"
                className="hear"
                aria-label={
                  playing === v.id ? "Stop" : "Play a sample of " + v.name
                }
                onClick={() => sample(v.id)}
              >
                {playing === v.id ? <Square /> : <Play />}
              </button>
              <button
                type="button"
                className="voice"
                role="radio"
                aria-checked={v.id === current}
                data-voice={v.id}
                onClick={() => pick(v.id)}
              >
                <b>{v.name}</b>
                {v.note && <small>{v.note}</small>}
                {v.id === current && <Check />}
              </button>
            </div>
          ))}
        </div>
      )}
      {error && <small role="alert">{error}</small>}
      {service?.connected && !offered && !error && (
        <small>Loading voices…</small>
      )}
      {offered && !shown?.length && source !== "mac" && (
        <small>
          {wanted ? "No voice with that name." : "No voices for your language."}
        </small>
      )}
      {service && (
        <small>
          What {name} says is sent to {service.name} to be read aloud, and they
          may charge you for it. Your own voice stays on this Mac.
          {service.connected && " Remove the key in Settings, under Accounts."}
        </small>
      )}
      {source === "mac" && !natural && (
        <small>
          Want a more natural voice for free? In System Settings, open
          Accessibility, then Read & Speak, and download a Premium voice under
          System voice. It shows up here afterward.
        </small>
      )}
    </div>
  );
}
