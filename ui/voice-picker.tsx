import { memo, useEffect, useRef, useState, type KeyboardEvent } from "react";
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

import { locales, previewLine } from "./voice-languages.ts";
import "./voice-grid.css";

function navigate(event: KeyboardEvent<HTMLDivElement>) {
  if (
    !(event.target instanceof HTMLElement) ||
    event.target.getAttribute("role") !== "radio"
  )
    return;
  const items = Array.from(
    event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]'),
  );
  const at = items.findIndex((item) => item === event.target);
  const columns = event.currentTarget.classList.contains("voices")
    ? getComputedStyle(event.currentTarget).gridTemplateColumns.split(" ")
        .length
    : 1;
  const next = new Map([
    ["ArrowLeft", at - 1],
    ["ArrowRight", at + 1],
    ["ArrowUp", at - columns],
    ["ArrowDown", at + columns],
    ["Home", 0],
    ["End", items.length - 1],
  ]).get(event.key);
  if (next === undefined) return;
  event.preventDefault();
  const item = items[((next % items.length) + items.length) % items.length];
  item.focus();
  item.click();
}

// Chooses who reads this bot's replies aloud.
export const VoicePicker = memo(function VoicePicker({
  bot,
  name,
  canPreview = true,
  sampling,
  changed,
}: {
  bot: string;
  name: string;
  canPreview?: boolean;
  // A sample is playing, so a call shouldn't listen to it.
  sampling?: (playing: boolean) => void;
  // Another voice was picked.
  changed?: () => void;
}) {
  const [found, set] = useState<Sources>(),
    [choice, choose] = useState(() => voiceOf(bot)),
    [source, turn] = useState(() => parse(voiceOf(bot))?.source ?? "mac"),
    [languages] = useState(locales),
    [language, setLanguage] = useState(
      () => voiceOf("language." + bot) || navigator.language,
    ),
    [speed, setSpeed] = useState(() => voiceOf("speed") || "1"),
    [attempt, retry] = useState(0),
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
    if (!found || (source !== "mac" && !service?.connected)) return;
    if (source === "mac" && language === navigator.language) {
      list(found.mac);
      return;
    }
    const abort = new AbortController();
    let gone = false;
    speech(
      source === "mac"
        ? { op: "list", language }
        : { op: "voices", source, language },
      abort.signal,
    )
      .then((r) => r.json())
      .then(
        (x) => !gone && list(source === "mac" ? x.mac : x.voices),
        (e) =>
          !gone &&
          fail(voiceProblem(e, "Couldn’t load the voices. Try again.")),
      );
    return () => {
      gone = true;
      abort.abort();
    };
  }, [source, found, language, attempt]);
  useEffect(() => {
    if (!canPreview && stop.current) quiet();
  }, [canPreview]);
  if (!found) return <small className="voice-picker">Loading voices…</small>;
  if (!found.mac.length && !found.services.length)
    return (
      <div className="voice-picker">
        <small role="alert">Couldn’t load voice settings.</small>
        <button
          type="button"
          onClick={() => {
            set(undefined);
            void sources(true).then(set);
          }}
        >
          Retry voices
        </button>
      </div>
    );
  const offered = voices;
  const languageLabel =
    languages.find((l) => l.code === language)?.label ?? language;
  const current =
    picked?.source === source && offered?.some((v) => v.id === picked.voice)
      ? picked.voice
      : source === "mac" && !picked && language === navigator.language
        ? (found.mac[0]?.id ?? "")
        : "";
  function quiet() {
    stop.current?.();
    stop.current = undefined;
    play("");
    sampling?.(false);
  }
  function remember(voice: string) {
    if (source === "mac") saveVoice("catalogue.mac:" + voice, language);
  }
  function sample(voice: string) {
    const again = playing === voice;
    quiet();
    if (again) return;
    fail("");
    remember(voice);
    play(voice);
    sampling?.(true);
    stop.current = say(
      [previewLine(language)],
      source + ":" + voice,
      Number(speed),
      { problem: fail, end: quiet },
    );
  }
  function pick(voice: string) {
    fail("");
    quiet();
    remember(voice);
    saveVoice("language." + bot, language);
    const value = source + ":" + voice;
    choose(value);
    saveVoice(bot, value);
    changed?.();
  }
  const wanted = query.trim().toLowerCase();
  const shown = offered?.filter((v) =>
    (v.name + " " + (v.note ?? "")).toLowerCase().includes(wanted),
  );
  const natural = offered?.some((v) => /Premium|Enhanced/.test(v.note ?? ""));
  return (
    <div className="voice-picker">
      <div
        className="voice-from"
        onKeyDown={navigate}
        role="radiogroup"
        aria-label="Voice from"
      >
        {[
          { id: "mac", name: "This Mac", connected: true },
          ...found.services,
        ].map((s) => (
          <button
            key={s.id}
            type="button"
            role="radio"
            aria-checked={s.id === source}
            tabIndex={s.id === source ? 0 : -1}
            onClick={() => {
              quiet();
              fail("");
              filter("");
              if (s.id !== source) list(undefined);
              else if (!offered) retry(attempt + 1);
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
      {service && (
        <small>
          {service.name} receives preview text and replies for this voice and
          may charge for both. Your microphone audio stays on this Mac.
          {service.connected && " Manage the key in Settings under Accounts."}
        </small>
      )}
      <div className="voice-options">
        <label>
          Language
          <select
            aria-label="Voice language"
            value={language}
            onChange={(e) => {
              quiet();
              fail("");
              list(undefined);
              filter("");
              setLanguage(e.target.value);
            }}
          >
            {languages.map(({ code, label }) => (
              <option key={code} value={code}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Speed
          <select
            aria-label="Speed"
            value={speed}
            onChange={(e) => {
              quiet();
              setSpeed(e.target.value);
              saveVoice("speed", e.target.value);
            }}
          >
            {["0.8", "1", "1.2", "1.5"].map((rate) => (
              <option key={rate} value={rate}>
                {rate}×{rate === "1" ? " · Normal" : ""}
              </option>
            ))}
          </select>
        </label>
      </div>
      <small>
        {["grok", "elevenlabs"].includes(source)
          ? "Language changes the sample only. This service lists all voices."
          : "Language changes the list and sample."}{" "}
        Speed applies to all bots.
      </small>
      {offered && offered.length > 0 && (
        <div className="voice-example" lang={language} dir="auto">
          {previewLine(language)}
        </div>
      )}
      {(offered?.length ?? 0) > 6 && (
        <label className="search">
          <Search />
          <input
            aria-label="Search voices"
            placeholder="Search voices"
            value={query}
            onChange={(e) => {
              quiet();
              filter(e.target.value);
            }}
          />
        </label>
      )}
      {!!shown?.length && (
        <div
          className="voices"
          onKeyDown={navigate}
          role="radiogroup"
          aria-label="Voice for this bot"
          aria-description={"Reads replies for " + name}
        >
          {shown.map((v, i) => (
            <div
              key={v.id}
              data-playing={playing === v.id || undefined}
              data-on={v.id === current || undefined}
            >
              <button
                type="button"
                className="hear"
                disabled={!canPreview}
                title={
                  canPreview ? undefined : "Preview when the call is listening"
                }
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
                tabIndex={
                  v.id === current ||
                  (i === 0 && !shown.some((row) => row.id === current))
                    ? 0
                    : -1
                }
                data-voice={v.id}
                onClick={() => pick(v.id)}
              >
                <span>
                  <b>{v.name}</b>
                  <small>
                    {v.note || (service ? service.name : languageLabel)}
                  </small>
                </span>
                {v.id === current && <Check />}
              </button>
            </div>
          ))}
        </div>
      )}
      {error && <small role="alert">{error}</small>}
      {!offered &&
        (source === "mac" || service?.connected) &&
        (error ? (
          <button
            type="button"
            onClick={() => {
              fail("");
              retry(attempt + 1);
            }}
          >
            Retry voices
          </button>
        ) : (
          <small role="status">Loading voices…</small>
        ))}
      {offered && !shown?.length && (
        <small role="status">
          {wanted
            ? "No matching voices. Try another name or description."
            : "No voices found. Try another language or provider."}
        </small>
      )}
      {source === "mac" && offered && !natural && (
        <small>
          Want a more natural voice for free? In System Settings, open
          Accessibility, then Read & Speak, and download a Premium voice under
          System voice. It shows up here afterward.
        </small>
      )}
    </div>
  );
});
