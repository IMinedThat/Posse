import { useState, useRef } from "react";
export function allowedFile(path: string) {
  const parts = path.split("/");
  return (
    parts.length > 1 &&
    parts.length <= 12 &&
    !parts.some(
      (s) =>
        !s ||
        s.startsWith(".") ||
        /[\\:\x00-\x1f]/.test(s) ||
        /^(node_modules|dist|build|target|secrets?|credentials?)$/i.test(s),
    ) &&
    /\.(md|txt|csv|json)$/i.test(path) &&
    !/(?:token|secret|password|credential|private.key)/i.test(path)
  );
}
export function Folder({ attach }: { attach: (f: File) => void }) {
  const [files, show] = useState<File[]>([]),
    [query, filter] = useState(""),
    [error, fail] = useState("");
  const input = useRef<HTMLInputElement>(null);
  return (
    <details className="document-review">
      <summary>Local folder</summary>
      <small>
        Read-only selection for this Library view. Only files you attach are
        uploaded. Closing the view releases the selection. Revoking leaves sent
        copies intact.
      </small>
      <input
        hidden
        ref={input}
        type="file"
        multiple
        {...{ webkitdirectory: "" }}
        onChange={(e) => {
          const selected = Array.from(e.target.files ?? []).filter(
            (f) => allowedFile(f.webkitRelativePath) && f.size <= 8388608,
          );
          e.target.value = "";
          show(selected);
          filter("");
          fail(selected.length ? "" : "No supported text files.");
        }}
      />
      {!files.length ? (
        <button
          onClick={() => {
            if (input.current && "webkitdirectory" in input.current)
              input.current.click();
            else
              fail(
                "Folder selection unavailable. Attach individual files instead.",
              );
          }}
        >
          Choose folder
        </button>
      ) : (
        <>
          <button
            onClick={() => {
              show([]);
              filter("");
            }}
          >
            Revoke {files[0].webkitRelativePath.split("/")[0]}
          </button>
          <input
            type="search"
            placeholder="Find in folder"
            value={query}
            onChange={(e) => filter(e.target.value)}
          />
          {files
            .filter((f) =>
              f.webkitRelativePath.toLowerCase().includes(query.toLowerCase()),
            )
            .slice(0, 25)
            .map((f) => (
              <button key={f.webkitRelativePath} onClick={() => attach(f)}>
                Attach {f.webkitRelativePath}
              </button>
            ))}
        </>
      )}
      {error && <small>{error}</small>}
    </details>
  );
}
