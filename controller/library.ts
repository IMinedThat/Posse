import { createHash } from "node:crypto";
import { pool, transaction } from "./database.ts";
import { root } from "./workspace.ts";
import {
  mkdirSync,
  lstatSync,
  rmdirSync,
  readFileSync,
  writeFileSync,
  linkSync,
  unlinkSync,
} from "node:fs";

const folder = (conversation: string, seq: number) =>
  root + "/library-" + conversation + "-" + seq;
const filename = (ticket: number) => "Reply-" + ticket + ".txt";

export async function purgeLibraries() {
  for (const row of (await pool.query("SELECT * FROM retired_files")).rows) {
    if (!/^(main|scout|[0-9a-f-]{36})$/.test(row.conversation)) continue;
    const dir = folder(row.conversation, row.folder);
    const path = dir + "/" + filename(row.ticket);
    try {
      if (lstatSync(dir).isDirectory()) {
        const info = lstatSync(path);
        if (
          info.isFile() &&
          info.size === row.size_bytes &&
          createHash("sha256")
            .update(readFileSync(path))
            .digest()
            .equals(row.digest)
        ) {
          unlinkSync(path);
          try {
            rmdirSync(dir);
          } catch (e) {
            if ((e as NodeJS.ErrnoException).code !== "ENOTEMPTY") throw e;
          }
        }
      }
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") continue;
    }
    await pool.query("DELETE FROM retired_files WHERE ticket=$1", [row.ticket]);
  }
}

export async function permission(
  conversation: string,
  revision: number,
  enabled: boolean,
) {
  return transaction(async (c) => {
    const locked = await c.query(
      "SELECT id FROM conversations WHERE id=$1 AND file_revision=$2 AND files_enabled<>$3 FOR UPDATE",
      [conversation, revision, enabled],
    );
    if (!locked.rowCount) return 409;
    const active = await c.query(
      "SELECT id,status FROM runs WHERE conversation=$1 AND status IN ('queued','running','review','writing') FOR UPDATE",
      [conversation],
    );
    if (active.rowCount) {
      const run = active.rows[0];
      if (enabled || run.status !== "review") return 409;
      const revoked = await c.query(
        "UPDATE runs SET status='denied' WHERE id=$1 AND EXISTS(SELECT 1 FROM file_requests WHERE run=$1)",
        [run.id],
      );
      if (!revoked.rowCount) return 409;
      await c.query(
        "INSERT INTO events(run,kind,value) VALUES($1,'denied','File permission turned off')",
        [run.id],
      );
    }
    await c.query(
      "UPDATE conversations SET files_enabled=$2,file_revision=nextval('events_seq_seq') WHERE id=$1",
      [conversation, enabled],
    );
    return 200;
  });
}

export async function propose(
  conversation: string,
  id: string,
  source: string,
  revision: number,
) {
  return transaction(async (c) => {
    const allowed = await c.query(
      "SELECT id FROM conversations WHERE id=$1 AND files_enabled AND file_revision=$2 FOR UPDATE",
      [conversation, revision],
    );
    if (!allowed.rowCount) return 409;
    const prior = await c.query(
      "SELECT source,conversation FROM file_requests JOIN runs ON runs.id=run WHERE run=$1",
      [id],
    );
    if (prior.rowCount)
      return prior.rows[0].source === source &&
        prior.rows[0].conversation === conversation
        ? 200
        : 409;
    const reply = await c.query(
      "SELECT string_agg(value,'' ORDER BY seq) AS body FROM events JOIN runs ON runs.id=run WHERE conversation=$1 AND run=$2 AND round_id IS NULL AND status='done' AND kind='text'",
      [conversation, source],
    );
    const body = reply.rows[0].body;
    if (!body) return 409;
    const inserted = await c.query(
      "INSERT INTO runs(id,conversation,prompt,status,identity_revision) SELECT $1,$2,'Save reply as text file','review',identity_revision FROM conversations JOIN bots ON bot=bots.id WHERE conversations.id=$2 ON CONFLICT DO NOTHING",
      [id, conversation],
    );
    if (!inserted.rowCount) return 409;
    await c.query(
      "INSERT INTO events(run,kind,value) VALUES($1,'user','Save reply as text file')",
      [id],
    );
    const review = await c.query(
      "INSERT INTO events(run,kind,value) VALUES($1,'fileReview',$2) RETURNING seq",
      [id, body],
    );
    await c.query("INSERT INTO file_requests VALUES($1,$2,$3,$4,$5)", [
      id,
      source,
      revision,
      review.rows[0].seq,
      body,
    ]);
    return 202;
  });
}

// Commit authorization before touching disk. Recovery observes the destination
// only. It never repeats an approved write or replaces an existing file.
export async function approve(
  conversation: string,
  id: string,
  ticket: number,
  deviceDigest?: string,
  deny = false,
) {
  const claimed = await transaction(async (c) => {
    const grant = await c.query(
      "SELECT file_revision FROM conversations WHERE id=$1 AND files_enabled FOR UPDATE",
      [conversation],
    );
    if (!grant.rowCount) return false;
    if (deviceDigest) {
      const allowed = await c.query(
        `SELECT FROM devices d JOIN conversations c ON c.id=d.conversation
      JOIN file_requests f ON f.run=$3 JOIN runs src ON src.id=f.source
      WHERE d.digest=$1 AND d.conversation=$2 AND d.paired AND d.file_approval AND d.expires>now() AND c.lifecycle='active'
      AND NOT src.restricted AND src.conversation=c.id AND left(src.prompt,1)<>'/' FOR SHARE OF d`,
        [deviceDigest, conversation, id],
      );
      if (!allowed.rowCount) return false;
    }
    const result = await c.query(
      `UPDATE runs SET status=$5 FROM file_requests f WHERE runs.id=$1 AND f.run=runs.id AND conversation=$2 AND status='review'
    AND f.ticket=$3 AND f.revision=$4 AND created>clock_timestamp()-interval '5 minutes'`,
      [
        id,
        conversation,
        ticket,
        grant.rows[0].file_revision,
        deny ? "denied" : "writing",
      ],
    );
    if (!result.rowCount) return false;
    if (deny) {
      await c.query(
        "INSERT INTO events(run,kind,value) VALUES($1,'denied','File not saved')",
        [id],
      );
      return true;
    }
    await c.query(
      "INSERT INTO events(run,kind,value) VALUES($1,'writing','Saving file…')",
      [id],
    );
    return true;
  });
  if (!claimed) return 409;
  if (!deny) await finish(id, true);
  return 200;
}

async function finish(id: string, create: boolean) {
  const {
    rows: [r],
  } = await pool.query(
    "SELECT conversation,reset_seq,ticket,body FROM file_requests JOIN runs ON run=runs.id JOIN conversations ON conversations.id=conversation WHERE run=$1 AND status='writing'",
    [id],
  );
  if (!r) return;
  const dir = folder(r.conversation, r.reset_seq);
  const name = filename(r.ticket);
  const dest = dir + "/" + name;
  const tmp = dest + ".pending";
  let ok = false;
  try {
    if (create) mkdirSync(dir, { recursive: true, mode: 0o700 });
    if (!lstatSync(dir).isDirectory()) throw Error();
    let cleanup = !create;
    try {
      if (create) {
        writeFileSync(tmp, r.body, { flag: "wx", mode: 0o600, flush: true });
        cleanup = true;
        linkSync(tmp, dest);
      }
      ok = matches(dest, r.body);
    } finally {
      try {
        if (cleanup) unlinkSync(tmp);
      } catch {}
    }
  } catch {
    /* Missing or conflicting files must never be recreated on restart. */
  }
  await transaction(async (c) => {
    const kind = ok ? "written" : "error";
    const updated = await c.query(
      "UPDATE runs SET status=$2 WHERE id=$1 AND status='writing'",
      [id, kind],
    );
    if (updated.rowCount)
      await c.query("INSERT INTO events(run,kind,value) VALUES($1,$2,$3)", [
        id,
        kind,
        ok
          ? name
          : "Could not verify the file. Check your Library before trying again.",
      ]);
  });
}
export async function reconcile() {
  for (const row of (
    await pool.query("SELECT id FROM runs WHERE status='writing'")
  ).rows)
    await finish(row.id, false);
}

export async function readLibraryFile(conversation: string, id: string) {
  const {
    rows: [r],
  } = await pool.query(
    "SELECT reset_seq,ticket,body FROM file_requests JOIN runs ON run=runs.id JOIN conversations ON conversations.id=conversation WHERE run=$1 AND conversation=$2 AND status='written'",
    [id, conversation],
  );
  if (!r) return;
  const dir = folder(conversation, r.reset_seq);
  const path = dir + "/" + filename(r.ticket);
  try {
    if (lstatSync(dir).isDirectory() && matches(path, r.body)) return r.body;
  } catch {}
}
function matches(path: string, body: string) {
  const info = lstatSync(path);
  return (
    info.isFile() &&
    info.size === Buffer.byteLength(body) &&
    readFileSync(path, "utf8") === body
  );
}

// A native MCP invocation can stage a review only. The existing approval
// transaction is the sole path from review to a file on disk.
export async function reviewTool(conversation: string, id: string) {
  await transaction(async (c) => {
    const row = (
      await c.query(
        `SELECT prompt,file_grant FROM conversations c JOIN runs r ON r.conversation=c.id
      WHERE c.id=$1 AND r.id=$2 AND r.status='running' AND c.files_enabled AND c.file_revision=r.file_grant
      AND r.created>clock_timestamp()-interval '5 minutes' FOR UPDATE OF c,r`,
        [conversation, id],
      )
    ).rows[0];
    if (!row) throw Error("Stale tool request");
    const body = row.prompt.slice(6);
    await c.query("UPDATE runs SET status='review' WHERE id=$1", [id]);
    const ticket = await c.query(
      "INSERT INTO events(run,kind,value) VALUES($1,'fileReview',$2) RETURNING seq",
      [id, body],
    );
    await c.query("INSERT INTO file_requests VALUES($1,$1,$2,$3,$4)", [
      id,
      row.file_grant,
      ticket.rows[0].seq,
      body,
    ]);
  });
}
