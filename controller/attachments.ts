import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { pool, transaction } from "./database.ts";
import { partFor } from "./permission-store.ts";
import type { IncomingMessage } from "node:http";
const max = 8 * 1024 * 1024;
let extracting = false;
class Busy extends Error {}
async function extract(raw: Buffer) {
  const linux = process.env.PERSONAL_AI_DATABASE === "container";
  const pdf = raw.subarray(0, 5).toString() === "%PDF-";
  const binary = linux
    ? "/usr/bin/prlimit"
    : resolve(existsSync("bin/extract") ? "bin/extract" : ".lab/extract");
  if ((!linux && process.platform !== "darwin") || !existsSync(binary))
    throw Error("Text extraction requires the Mac app or Linux server.");
  if (extracting) throw new Busy("Wait for the other file to finish.");
  extracting = true;
  try {
    return await new Promise<string>((ok, fail) => {
      const child = execFile(
        binary,
        linux
          ? [
              "--as=805306368",
              "--cpu=20",
              "--",
              ...(pdf
                ? ["/usr/bin/pdftotext", "-enc", "UTF-8", "-", "-"]
                : ["/usr/bin/tesseract", "stdin", "stdout", "-l", "eng"]),
            ]
          : [],
        {
          timeout: 25000,
          maxBuffer: 512000,
          ...(linux
            ? {
                env: {
                  PATH: "/usr/bin:/bin",
                  LANG: "C.UTF-8",
                  OMP_THREAD_LIMIT: "1",
                },
              }
            : {}),
        },
        (error, text) =>
          error ? fail(Error("Couldn’t read this document.")) : ok(text),
      );
      child.stdin?.on("error", () => {});
      child.stdin?.end(raw);
    });
  } finally {
    extracting = false;
  }
}
export async function upload(bot: string, req: IncomingMessage, name: string) {
  if (!name || name.length > 180 || /[\p{Cc}\p{Cf}\/\\]/u.test(name))
    return { status: 400 };
  if ((await partFor(bot, "files")) === "block")
    return {
      status: 422,
      body: {
        error:
          "Files are off for this bot. Turn them on in Settings, under Permissions.",
      },
    };
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const part of req) {
    size += part.length;
    if (size > max) return { status: 413 };
    chunks.push(part);
  }
  const raw = Buffer.concat(chunks);
  const text = /\.(txt|csv|json|md)$/i.test(name);
  const png =
    /\.png$/i.test(name) &&
    raw.subarray(0, 8).toString("hex") === "89504e470d0a1a0a";
  const jpg =
    /\.jpe?g$/i.test(name) && raw.subarray(0, 3).toString("hex") === "ffd8ff";
  const pdf = /\.pdf$/i.test(name) && raw.subarray(0, 5).toString() === "%PDF-";
  if (!text && !png && !jpg && !pdf) return { status: 415 };
  let body = "";
  try {
    body = (
      text
        ? new TextDecoder("utf8", { fatal: true }).decode(raw)
        : await extract(raw).catch((e) => {
            // Most pictures have no words in them. They are still worth seeing.
            if ((png || jpg) && !(e instanceof Busy)) return "";
            throw e;
          })
    ).replace(/\r\n?/g, "\n");
  } catch (e) {
    return {
      status: 422,
      body: { error: text ? "Choose a UTF-8 document." : (e as Error).message },
    };
  }
  const picture = png || jpg;
  if (picture) body = body.replaceAll("\0", "").slice(0, 64000).trim();
  if (!picture && (body.includes("\0") || !body.trim() || body.length > 64000))
    return {
      status: 422,
      body: {
        error: "Choose a file with 1–64,000 characters of readable text.",
      },
    };
  return transaction(async (c) => {
    if (
      !(
        await c.query(
          "SELECT FROM conversations WHERE id=$1 AND lifecycle='active' FOR UPDATE",
          [bot],
        )
      ).rowCount
    )
      return { status: 409 };
    const id = randomUUID();
    const result = await c.query(
      "INSERT INTO uploads(id,conversation,name,original,searchable) SELECT $1,$2,$3,$4,$6 WHERE (SELECT coalesce(sum(octet_length(original)),0) FROM uploads WHERE conversation=$2 AND turn IS NULL)+$5<=67108864",
      [id, bot, name, raw, size, body],
    );
    return result.rowCount
      ? { status: 201, body: { id, body, name, extracted: !text, picture } }
      : { status: 413 };
  });
}
export async function documents(
  bot: string,
  op: string,
  id: string,
  query: unknown = "",
  input: Record<string, unknown> = {},
) {
  if (typeof query !== "string" || query.length > 180 || query.includes("\0"))
    return { status: 400 };
  if (op === "list")
    return {
      status: 200,
      body: {
        files: (
          await pool.query(
            "SELECT id,name,turn FROM uploads WHERE conversation=$1 AND turn IS NOT NULL AND (strpos(lower(name),lower($2))>0 OR strpos(lower(searchable),lower($2))>0 OR EXISTS(SELECT FROM document_edits e WHERE e.upload=uploads.id AND strpos(lower(e.body),lower($2))>0)) ORDER BY created DESC LIMIT 100",
            [bot, query],
          )
        ).rows,
      },
    };
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id))
    return { status: 400 };
  if (op === "history" || op === "edit")
    return transaction(async (c) => {
      const row = (
        await c.query(
          "SELECT searchable AS body,0 AS version,created,'Original text' AS comment FROM uploads WHERE conversation=$1 AND id=$2 AND turn IS NOT NULL FOR UPDATE",
          [bot, id],
        )
      ).rows[0];
      if (!row) return { status: 404 };
      const versions = (
        await c.query(
          "SELECT body,version,created,comment FROM document_edits WHERE upload=$1 ORDER BY version DESC LIMIT 20",
          [id],
        )
      ).rows;
      if (op === "edit") {
        const { body, version, comment } = input;
        if (
          typeof body !== "string" ||
          !body.trim() ||
          body.length > 64000 ||
          typeof comment !== "string" ||
          comment.length > 500 ||
          (body + comment).includes("\0")
        )
          return { status: 400 };
        if (
          typeof version !== "number" ||
          version !== (versions[0]?.version ?? 0)
        )
          return { status: 409 };
        const next = (
          await c.query(
            "INSERT INTO document_edits(upload,version,body,comment) VALUES($1,$2,$3,$4) RETURNING version,created,body,comment",
            [id, version + 1, body, comment.trim()],
          )
        ).rows[0];
        versions.unshift(next);
      }
      return {
        status: 200,
        body: { versions: [...versions.slice(0, 20), row] },
      };
    });
  if (op === "discard") {
    await pool.query(
      "DELETE FROM uploads WHERE conversation=$1 AND id=$2 AND turn IS NULL",
      [bot, id],
    );
    return { status: 200 };
  }
  if (op !== "get") return { status: 400 };
  const row = (
    await pool.query(
      "SELECT name,original FROM uploads WHERE conversation=$1 AND id=$2 AND turn IS NOT NULL",
      [bot, id],
    )
  ).rows[0];
  return row
    ? {
        status: 200,
        body: { name: row.name, encoded: row.original.toString("base64") },
      }
    : { status: 404 };
}
