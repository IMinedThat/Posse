import { useState } from "react";

// Shown once in a new workspace, above a message box that already works.
export function Welcome({
  name,
  remote,
  ready,
  busy,
  save,
  look,
  close,
}: {
  name: string;
  remote?: string | null;
  ready: boolean;
  busy: boolean;
  save: (name: string) => Promise<boolean>;
  look: () => void;
  close: () => Promise<void>;
}) {
  const [value, type] = useState(name),
    [saving, lock] = useState(false),
    [problem, fail] = useState("");
  async function finish(rename: boolean) {
    lock(true);
    fail("");
    try {
      if (rename && value.trim() !== name && !(await save(value.trim())))
        return;
      await close();
    } catch {
      fail("Couldn’t save. Check the connection and try again.");
    } finally {
      lock(false);
    }
  }
  return (
    <form
      className="first-run"
      aria-label="Meet your main bot"
      onSubmit={(e) => {
        e.preventDefault();
        void finish(true);
      }}
    >
      <h2>Meet your main bot</h2>
      <p>
        It stays at the top of your list.
        {ready &&
          !remote &&
          (sessionStorage.webOwner
            ? " It’s ready to chat using the model on your server."
            : " It’s ready to chat using the model on this computer.")}
      </p>
      <label>
        Name
        <input
          required
          maxLength={40}
          value={value}
          onChange={(e) => type(e.target.value)}
        />
      </label>
      <button type="button" className="connection-link" onClick={look}>
        Change how it looks
      </button>
      {problem && <small role="alert">{problem}</small>}
      <div className="actions">
        <button
          type="button"
          disabled={saving}
          onClick={() => void finish(false)}
        >
          Not now
        </button>
        <button className="white" disabled={saving || busy || !value.trim()}>
          Save
        </button>
      </div>
    </form>
  );
}
