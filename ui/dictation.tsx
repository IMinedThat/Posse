import { useState } from "react";

// The OS owns the microphone and the recognition session. Never send audio to a provider.
export function Dictation({
  add,
  close,
}: {
  add: (text: string) => void;
  close: () => void;
}) {
  const [text, set] = useState("");
  const mac = /Mac/.test(navigator.platform);
  return (
    <>
      <p>
        Click in the box and{" "}
        {mac
          ? "press your Mac’s Dictation shortcut (usually the microphone key)"
          : "start your device’s dictation"}
        . Use the same shortcut to stop.
      </p>
      <textarea
        aria-label="Dictation preview"
        rows={5}
        maxLength={4000}
        value={text}
        placeholder="Review your words here"
        onChange={(e) => set(e.target.value)}
      />
      <small>
        Your device handles audio under its dictation settings. Posse keeps only
        the text you add to your local draft. Review it before sending.
      </small>
      <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
        <button type="button" onClick={close}>
          Discard
        </button>
        <button
          type="button"
          disabled={!text.trim()}
          onClick={() => add(text.trim())}
        >
          Add to draft
        </button>
      </div>
    </>
  );
}
