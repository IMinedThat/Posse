import { useEffect, useState } from "react";
import { api } from "./bots.tsx";
type Revision = {
  version: number;
  created: string;
  body: string;
  comment: string;
};
export function DocumentReview({
  id,
  bot,
  download,
  ask,
}: {
  id: string;
  bot: string;
  download: () => void;
  ask: (text: string) => void;
}) {
  const [rows, list] = useState<Revision[]>([]),
    [text, edit] = useState(""),
    [comment, note] = useState(""),
    [error, fail] = useState(""),
    [busy, lock] = useState(false);
  useEffect(() => {
    let active = true;
    api("documents", bot, { op: "history", id })
      .then((r) => {
        if (active) {
          list(r.versions);
          edit(r.versions[0].body);
        }
      })
      .catch(() => fail("File unavailable."));
    return () => {
      active = false;
    };
  }, [bot, id]);
  async function save() {
    lock(true);
    fail("");
    try {
      const r = await api("documents", bot, {
        op: "edit",
        id,
        body: text,
        comment,
        version: rows[0].version,
      });
      list(r.versions);
      note((current) => (current === comment ? "" : current));
    } catch {
      fail("Reopen the file to check for changes. Copy unsaved edits first.");
    } finally {
      lock(false);
    }
  }
  return (
    <div className="document-review">
      <button onClick={download}>Download original</button>
      {!!rows.length && (
        <>
          <small>
            Private text copy · latest 20 revisions and original. Editing leaves
            the original unchanged.
          </small>
          <textarea
            rows={9}
            aria-label="File text"
            value={text}
            maxLength={64000}
            onChange={(e) => edit(e.target.value)}
          />
          <input
            aria-label="Version comment"
            placeholder="Add a comment"
            value={comment}
            onChange={(e) => note(e.target.value)}
            maxLength={500}
          />
          <button
            disabled={
              busy || !text.trim() || (text === rows[0].body && !comment.trim())
            }
            onClick={save}
          >
            Save version
          </button>
          <button disabled={!text.trim()} onClick={() => ask(text)}>
            Ask about this text
          </button>
          {rows.map((v) => (
            <button
              key={v.version}
              onClick={() => {
                edit(v.body);
                note("Restored v" + v.version);
              }}
            >
              Preview v{v.version} · {new Date(v.created).toLocaleDateString()}
              <small>{v.comment}</small>
            </button>
          ))}
        </>
      )}
      {error && <small role="alert">{error}</small>}
    </div>
  );
}
