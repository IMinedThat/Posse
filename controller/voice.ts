import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import { resolve } from "node:path";

// About half a minute of 16-bit audio at the highest rate a browser may use.
const max = 4 * 1024 * 1024;
let working = false;

function run(args: string[], audio?: Buffer) {
  return new Promise<string>((ok, fail) => {
    const child = execFile(
      resolve(
        existsSync("bin/transcribe") ? "bin/transcribe" : ".lab/transcribe",
      ),
      args,
      { timeout: 20000, maxBuffer: 64000 },
      (error, text) => (error ? fail(error) : ok(text)),
    );
    child.stdin?.on("error", () => {});
    child.stdin?.end(audio);
  });
}
const spoken = (value: string | null) =>
  value && /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(value) ? value : "en-US";

// Only a Mac that already has speech recognition for this language can listen.
export async function canListen(language: string | null) {
  if (
    process.platform !== "darwin" ||
    process.env.PERSONAL_AI_DATABASE === "container"
  )
    return false;
  return run(["--check", spoken(language)]).then(
    () => true,
    () => false,
  );
}
// Audio stays in memory for as long as the recognizer needs it.
export async function transcribe(
  req: IncomingMessage,
  rate: number,
  language: string | null,
) {
  if (!Number.isInteger(rate) || rate < 8000 || rate > 96000)
    return { status: 400 };
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const part of req) {
    size += part.length;
    if (size > max) return { status: 413 };
    chunks.push(part);
  }
  if (!size || size % 2) return { status: 400 };
  if (working) return { status: 429 };
  working = true;
  try {
    const text = await run(
      [String(rate), spoken(language)],
      Buffer.concat(chunks),
    );
    return { status: 200, body: { text } };
  } catch {
    return { status: 503 };
  } finally {
    working = false;
  }
}
