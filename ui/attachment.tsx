import { DocumentReview } from "./document-review.tsx";
import { useEffect, useRef, useState } from "react";
import { FileText, X } from "lucide-react";
import { api } from "./bots.tsx";
type FileDraft = { id: string; name: string; body: string; extracted: boolean };
export function useAttachment(bot: string) {
  const [files, update] = useState<Record<string, FileDraft[] | undefined>>({});
  const [errors, fail] = useState<Record<string, string>>({});
  const [loading, set] = useState<Record<string, boolean>>({});
  const retries = useRef(new Map<string, File[]>());
  const reads = useRef(new Set<string>());
  const file = files[bot];
  function remove(id?: string) {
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
        update((prev) => ({ ...prev, [bot]: [...(prev[bot] ?? []), result] }));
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
    remove,
    attach,
    reading: loading[bot],
    context:
      file?.map((f) => "File: " + f.name + "\n" + f.body).join("\n\n") ?? "",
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
        {file?.map((f) => (
          <div key={f.id} className="file-preview">
            <details>
              <summary>
                <FileText />
                {f.name} · {f.body.length} characters
              </summary>
              <small>
                {f.extracted
                  ? "Review the extracted text. Images and layout won’t be sent."
                  : "Only this text goes to the model."}{" "}
                The original and searchable text stay in Library after sending.
              </small>
              {f.body.length > 2500 && (
                <button
                  type="button"
                  onClick={() =>
                    update((prev) => ({
                      ...prev,
                      [bot]: prev[bot]?.map((item) =>
                        item.id === f.id
                          ? { ...item, body: item.body.slice(0, 2500) }
                          : item,
                      ),
                    }))
                  }
                >
                  Include first 2,500 characters only
                </button>
              )}
              <textarea
                aria-label={"Text to include from " + f.name}
                value={f.body}
                onChange={(e) => {
                  const body = e.target.value;
                  update((prev) => ({
                    ...prev,
                    [bot]: prev[bot]?.map((item) =>
                      item.id === f.id ? { ...item, body } : item,
                    ),
                  }));
                }}
              />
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
    [error, fail] = useState("");
  useEffect(() => {
    let active = true;
    api("documents", bot, { op: "list", query })
      .then((r) => {
        if (active) set(r.files);
      })
      .catch(() => fail("Couldn’t load originals."));
    return () => {
      active = false;
    };
  }, [bot, query]);
  async function download(id: string) {
    try {
      const data = await api("documents", bot, { op: "get", id });
      const bytes = Uint8Array.from(atob(data.encoded), (c) => c.charCodeAt(0));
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
          {(files.length > 0 || query) && (
            <input
              type="search"
              aria-label="Find attachment"
              placeholder="Find by name or contents"
              maxLength={180}
              value={query}
              onChange={(e) => search(e.target.value)}
            />
          )}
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
      {error && <small>{error}</small>}
    </>
  );
}
