import { api } from "./bots.tsx";
// Where a picture to point at can come from. Each one gives a single still.

const authorized = () => ({
  authorization: "Bearer " + sessionStorage.getItem("workspace"),
});
async function computer(bot: string, request: object, signal: AbortSignal) {
  const response = await fetch(
    "/computer?conversation=" + encodeURIComponent(bot),
    {
      method: "POST",
      headers: authorized(),
      body: JSON.stringify(request),
      signal,
    },
  );
  const result = await response.json().catch(() => ({}));
  return {
    problem: response.ok ? "" : (result.error as string) || "No answer.",
    picture:
      response.ok && typeof result.value === "string" && result.value
        ? "data:image/jpeg;base64," + result.value
        : "",
  };
}
// The same request the computer view makes for its picture. Nobody takes
// control and nothing on that computer changes. It is started if it was off.
export async function botScreen(bot: string, signal: AbortSignal) {
  const { picture, problem } = await computer(
    bot,
    { op: "frame", generation: "", token: "", shared: false, remote: false },
    signal,
  );
  if (!picture)
    throw Error(problem || "This computer has no screen to show yet.");
  return picture;
}
// Its screen if it is on already. This never starts the computer, wakes it or
// asks for control, so it can be tried as soon as Point and chat opens.
export const botScreenNow = async (bot: string, signal: AbortSignal) =>
  (await computer(bot, { op: "preview" }, signal)).picture;
export const canShare = () =>
  typeof navigator.mediaDevices?.getDisplayMedia === "function";
// macOS asks which window or screen. One still is taken and sharing ends.
export async function sharedScreen(signal: AbortSignal) {
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({
      video: true,
      audio: false,
    });
  } catch (error) {
    throw Error(
      ["NotAllowedError", "AbortError"].includes((error as Error).name)
        ? "Nothing was shared. You can also copy a screenshot and paste it here."
        : "Posse can’t see your screen here. Copy a screenshot and paste it instead.",
    );
  }
  const stop = () => stream.getTracks().forEach((track) => track.stop());
  signal.addEventListener("abort", stop);
  try {
    signal.throwIfAborted();
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.srcObject = stream;
    let timer = 0;
    try {
      await Promise.race([
        (async () => {
          await video.play();
          // The first frame can still be empty.
          while (!video.videoWidth && timer && !signal.aborted)
            await new Promise((next) => setTimeout(next, 50));
        })(),
        new Promise((_, fail) => {
          timer = window.setTimeout(
            () => fail(Error("The window sent no picture. Try again.")),
            6000,
          );
        }),
      ]);
    } finally {
      clearTimeout(timer);
      timer = 0;
    }
    signal.throwIfAborted();
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext("2d")!.drawImage(video, 0, 0);
    video.srcObject = null;
    return canvas.toDataURL("image/png");
  } finally {
    signal.removeEventListener("abort", stop);
    stop();
  }
}
export const looksLikePicture = (file: File) =>
  /^image\/(png|jpeg|webp|gif|heic|heif|tiff)$/.test(file.type);

// Uploads the picture and says its number. It belongs to no message yet.
export async function upload(bot: string, file: File) {
  const response = await fetch(
    "/upload?conversation=" +
      encodeURIComponent(bot) +
      "&name=" +
      encodeURIComponent(file.name),
    { method: "POST", headers: authorized(), body: file },
  );
  const result = await response.json().catch(() => ({}));
  if (!response.ok || typeof result.id !== "string")
    throw Error(
      result.error ||
        (response.status === 413
          ? "Storage limit reached."
          : "The picture wasn’t added. Try again."),
    );
  return result.id as string;
}
export const discard = (bot: string, id: string) =>
  void api("documents", bot, { op: "discard", id }).catch(() => {});
