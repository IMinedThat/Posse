// Opens a website in the person's browser. Posse's own window can't show one.
export async function visit(url: string) {
  const { opened } = await fetch("/open?conversation=main", {
    method: "POST",
    headers: { authorization: "Bearer " + sessionStorage.workspace },
    body: JSON.stringify({ url }),
  })
    .then((r) => r.json())
    .catch(() => ({}));
  if (!opened) window.open(url, "_blank", "noopener,noreferrer");
}
