import { useState } from "react";
export function mailDraft(to: string, subject: string, body: string) {
  if (
    !/^[a-z0-9._+-]+@[a-z0-9.-]+\.[a-z]{2,30}$/i.test(to) ||
    /[\r\n\0]/.test(subject) ||
    !body.trim() ||
    subject.length > 120
  )
    throw Error();
  const encoded = (s: string) =>
    btoa(
      Array.from(new TextEncoder().encode(s), (byte) =>
        String.fromCharCode(byte),
      ).join(""),
    );
  return [
    "X-Unsent: 1",
    "To: " + to,
    "Subject: =?UTF-8?B?" + encoded(subject) + "?=",
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    encoded(body)
      .match(/.{1,76}/g)!
      .join("\r\n"),
    "",
  ].join("\r\n");
}
export function MailDraft({ to, address }: { to: string; address: string }) {
  const [subject, title] = useState(""),
    [body, write] = useState(""),
    [review, show] = useState(false);
  return (
    <details>
      <summary>Draft a reply</summary>
      <small>
        Received at {address} · Reply to {to}
      </small>
      {review ? (
        <>
          <b>{subject}</b>
          <pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
            {body}
          </pre>
          <button onClick={() => show(false)}>Edit draft</button>
          <button
            onClick={() => {
              const a = document.createElement("a");
              a.href = URL.createObjectURL(
                new Blob([mailDraft(to, subject, body)], {
                  type: "message/rfc822",
                }),
              );
              a.download = "draft.eml";
              a.click();
              setTimeout(() => URL.revokeObjectURL(a.href), 1000);
            }}
          >
            Download unsent draft
          </button>
        </>
      ) : (
        <>
          <input
            aria-label="Subject"
            placeholder="Subject"
            value={subject}
            maxLength={120}
            onChange={(e) => title(e.target.value)}
          />
          <textarea
            aria-label="Reply draft"
            value={body}
            rows={5}
            maxLength={4000}
            onChange={(e) => write(e.target.value)}
          />
          <small>
            This draft stays in this view until downloaded. Posse will not send
            it.
          </small>
          <button
            disabled={!body.trim() || !subject.trim()}
            onClick={() => show(true)}
          >
            Review draft
          </button>
        </>
      )}
    </details>
  );
}
