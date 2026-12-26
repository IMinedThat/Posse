import { decodeBase64 } from "./base64.ts";
import { DocumentReview } from "./document-review.tsx";
import { useEffect, useRef, useState } from "react";
import { FileText, X } from "lucide-react";
import { api } from "./bots.tsx";
import {
  nameOf,
  pointed,
  PointedChip,
  type Pointed,
} from "./point-context.tsx";
type FileDraft = {
  id: string;
  name: string;
  body: string;
  extracted: boolean;
  picture?: boolean;
  // A small look at a picture that was just added.
  look?: string;
  // Something on the screen that was pointed at.
  from?: Pointed;
};
const called = (f: FileDraft) => (f.from ? nameOf(f.from) : f.name);
// What the model on this Mac reads of a file. Others get all of it.
const locally = 8000;
export function useAttachment(bot: string, local: boolean) {
  const [files, update] = useState<Record<string, FileDraft[] | undefined>>({});
  const [errors, fail] = useState<Record<string, string>>({});
  const [loading, set] = useState<Record<string, boolean>>({});
  const retries = useRef(new Map<string, File[]>());
  const reads = useRef(new Set<string>());
  const file = files[bot];
  function remove(id?: string) {
    for (const f of file ?? [])
      if (f.look && (!id || f.id === id)) URL.revokeObjectURL(f.look);
    if (id) void api("documents", bot, { op: "discard", id }).catch(() => {});
    update((prev) => {
      const remain = prev[bot]?.filter((f) =>
        id ? f.id !== id : !file?.includes(f),
      );
      return { ...prev, [bot]: remain?.length ? remain : undefined };
    });
    if (!id) {
      retries.current.delete(bot);
      fail((prev) => ({ ...prev, [bot]: "" }));
    }
  }
  async function attach(list: FileList | File[]) {
    if (reads.current.has(bot)) return;
    reads.current.add(bot);
    set((prev) => ({ ...prev, [bot]: true }));
    const input = Array.from(list);
    retries.current.delete(bot);
    let completed = 0;
    try {
      if ((file?.length ?? 0) + input.length > 8)
        throw Error("Attach up to eight files.");
      for (const f of input) {
        if (f.size > 8388608) throw Error("Choose a file up to 8 MB.");
        const r = await fetch(
          "/upload?conversation=" +
            encodeURIComponent(bot) +
            "&name=" +
            encodeURIComponent(f.name),
          {
            method: "POST",
            headers: { authorization: "Bearer " + sessionStorage.workspace },
            body: f,
          },
        );
        const result = await r.json();
        if (!r.ok)
          throw Error(
            result.error ??
              (r.status === 413
                ? "Storage limit reached."
                : "Choose TXT, Markdown, CSV, JSON, PDF, PNG or JPEG."),
          );
        const look = result.picture ? URL.createObjectURL(f) : undefined;
        update((prev) => ({
          ...prev,
          [bot]: [...(prev[bot] ?? []), { ...result, look, from: pointed.get(f) }],
        }));
        completed++;
      }
      fail((prev) => ({ ...prev, [bot]: "" }));
    } catch (e) {
      if (input.length <= 8) retries.current.set(bot, input.slice(completed));
      fail((prev) => ({ ...prev, [bot]: (e as Error).message }));
    } finally {
      reads.current.delete(bot);
      set((prev) => ({ ...prev, [bot]: false }));
    }
  }
  return {
    file,
    // The message is about something on the screen, with or without words.
    hint: file?.some((f) => f.from)
      ? "Add a message, or hit send"
      : undefined,
    remove,
    attach,
    reading: loading[bot],
    // What is said when files are sent without a word.
    caption: file
      ? "Here’s " +
        (file.length > 1
          ? file
              .slice(0, -1)
              .map(called)
              .join(", ") + " and "
          : "") +
        called(file.at(-1)!) +
        (file.at(-1)!.from ? "." : "")
      : "",
    preview: (
      <>
        {loading[bot] && <small>Reading locally…</small>}
        {errors[bot] && !loading[bot] && (
          <small className="upload-error" role="alert">
            {errors[bot]}
            {retries.current.has(bot) && (
              <button
                type="button"
                onClick={() => void attach(retries.current.get(bot)!)}
              >
                Retry upload
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                retries.current.delete(bot);
                fail((prev) => ({ ...prev, [bot]: "" }));
              }}
            >
              Dismiss
            </button>
          </small>
        )}
        {file?.map((f) => f.from ? (
          <PointedChip
            key={f.id}
            what={f.from}
            look={f.look}
            local={local}
            remove={() => remove(f.id)}
          />
        ) : (
          <div key={f.id} className="file-preview">
            <details>
              <summary>
                {f.look ? <img src={f.look} alt="" /> : <FileText />}
                {f.name}
              </summary>
              <small>
                {f.picture
                  ? local
                    ? "The model on this Mac can’t see pictures. It only gets the words found in it."
                    : "Your bot sees this picture."
                  : f.body.length > locally && local
                    ? "The model on this Mac reads the first 8,000 characters."
                    : "Your bot reads this text." +
                      (f.extracted ? " Images and layout stay out." : "")}{" "}
                The original goes to Library.
              </small>
              {f.body && (!f.picture || local) && (
                <textarea
                  readOnly
                  aria-label={"Text in " + f.name}
                  value={f.body}
                />
              )}
            </details>
            <button
              type="button"
              aria-label="Remove attachment"
              onClick={() => remove(f.id)}
            >
              <X />
            </button>
          </div>
        ))}
      </>
    ),
  };
}
// Files that came with a message that was already sent.
export function SentFiles({
  bot,
  files,
}: {
  bot: string;
  files: { id: string; name: string }[];
}) {
  return (
    <span className="sent-files">
      {files.map((f) => (
        <SentFile key={bot + ":" + f.id} bot={bot} {...f} />
      ))}
    </span>
  );
}
function SentFile({
  bot,
  id,
  name,
}: {
  bot: string;
  id: string;
  name: string;
}) {
  const picture = /\.(png|jpe?g)$/i.exec(name)?.[1].toLowerCase();
  const [look, show] = useState("");
  const placeholder = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const target = placeholder.current;
    if (!picture || !target) return;
    let active = true;
    let url = "";
    // Fetch once, just before the picture reaches either edge of the chat.
    const observer = new IntersectionObserver(
      (entries) => {
        if (!active || !entries.some((entry) => entry.isIntersecting)) return;
        observer.disconnect();
        api("documents", bot, { op: "get", id })
          .then((data) => {
            if (!active) return;
            const bytes = decodeBase64(data.encoded);
            url = URL.createObjectURL(
              new Blob([bytes], {
                type: picture === "png" ? "image/png" : "image/jpeg",
              }),
            );
            show(url);
          })
          .catch(() => {});
      },
      { root: target.closest("article"), rootMargin: "300px 0px" },
    );
    observer.observe(target);
    return () => {
      active = false;
      observer.disconnect();
      if (url) URL.revokeObjectURL(url);
    };
  }, [bot, id, picture]);
  return look ? (
    <img src={look} alt={name} title={name} />
  ) : picture ? (
    <span ref={placeholder} className="sent-file" role="img" aria-label={name}>
      <FileText />
    </span>
  ) : (
    <span className="sent-file">
      <FileText />
      {name}
    </span>
  );
}
export function Documents({
  bot,
  ask,
}: {
  bot: string;
  ask: (file: File) => void;
}) {
  const [selected, open] = useState("");
  const [query, search] = useState("");
  const [files, set] = useState<Pick<FileDraft, "id" | "name">[]>([]),
    [listFailed, setListFailed] = useState(false),
    [error, fail] = useState("");
  useEffect(() => {
    let active = true;
    api("documents", bot, { op: "list", query })
      .then((r) => {
        if (!active) return;
        setListFailed(false);
        set(r.files);
      })
      .catch(() => {
        if (active) setListFailed(true);
      });
    return () => {
      active = false;
    };
  }, [bot, query]);
  async function download(id: string) {
    try {
      const data = await api("documents", bot, { op: "get", id });
      const bytes = decodeBase64(data.encoded);
      const a = document.createElement("a");
      a.href = URL.createObjectURL(
        new Blob([bytes], { type: "application/octet-stream" }),
      );
      a.download = data.name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    } catch {
      fail("Couldn’t download the original file.");
    }
  }
  return (
    <>
      {(!!files.length || !!query) && (
        <>
          <h5>Attachments</h5>
          <input
            type="search"
            aria-label="Find attachment"
            placeholder="Find by name or contents"
            maxLength={180}
            value={query}
            onChange={(e) => search(e.target.value)}
          />
          {!files.length && <small>No matching files.</small>}
          <div className="block">
            {files.map((f) => (
              <div key={f.id}>
                <button
                  className="entry"
                  aria-expanded={selected === f.id}
                  onClick={() => open(selected === f.id ? "" : f.id)}
                >
                  <FileText />
                  {f.name}
                </button>
                {selected === f.id && (
                  <DocumentReview
                    id={f.id}
                    bot={bot}
                    download={() => download(f.id)}
                    ask={(text) =>
                      ask(
                        new File([text], "excerpt.txt", { type: "text/plain" }),
                      )
                    }
                  />
                )}
              </div>
            ))}
          </div>
        </>
      )}
      {listFailed && <small>Couldn’t load originals.</small>}
      {error && <small>{error}</small>}
    </>
  );
}
