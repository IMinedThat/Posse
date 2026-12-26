import type { ServerResponse } from "node:http";
import { EventEmitter } from "node:events";

// Which chats changed, as the database reports it.
const heard = new EventEmitter().setMaxListeners(0);
export const report = (chat: string) => heard.emit(chat || " ");

// Coalesce a burst of changes. The database orders commits per chat.
const settle = 25;
// Text that streams in is read in groups.
const rest = 120;
// Read anyway now and then, in case a report was missed.
const patience = 2000;

export function follow(chat: string, times = { settle, rest, patience }) {
  let fresh = false,
    ring = () => {},
    read = -Infinity;
  const hear = () => {
    fresh = true;
    ring();
  };
  heard.on(chat, hear);
  const pause = (ms: number) => {
    let timer: ReturnType<typeof setTimeout>;
    return new Promise<void>((done) => {
      ring = done;
      timer = setTimeout(done, ms);
    }).finally(() => {
      clearTimeout(timer);
      ring = () => {};
    });
  };
  const sleep = (ms: number) =>
    new Promise<void>((done) => setTimeout(done, ms));
  return {
    // Anything reported from here on needs another look.
    reading() {
      fresh = false;
      read = performance.now();
    },
    async news() {
      if (!fresh) await pause(times.patience);
      if (fresh)
        await sleep(
          Math.max(times.settle, read + times.rest - performance.now()),
        );
    },
    wake: hear,
    stop: () => void heard.off(chat, hear),
  };
}

// Match the event query limit in the worker.
export const eventPageSize = 200;

export async function streamEvents<T extends { seq: number }>(
  res: ServerResponse,
  conversation: string,
  cursor: number,
  authorized: () => boolean,
  page: (after: number) => Promise<{ rows: T[] }>,
  prepare: (row: T) => void,
) {
  if (res.destroyed) return;
  if (!authorized()) return void res.end();
  res.writeHead(200, {
    "content-type": "text/event-stream",
    "cache-control": "no-store",
    "X-Accel-Buffering": "no",
    "X-Posse-Heartbeat": "1",
  });
  const chat = follow(conversation);
  let closed = false;
  const active = () => !closed && !res.destroyed && authorized();
  let resume: (() => void) | undefined;
  const close = () => {
    closed = true;
    chat.stop();
    chat.wake();
    resume?.();
  };
  const error = () => {
    close();
    res.destroy();
  };
  res.once("close", close);
  res.once("error", error);

  // A false write accepted this frame. Wait before preparing another one,
  // even across page boundaries. A stalled reader may never drain.
  async function drained() {
    if (closed || res.destroyed) return false;
    const check = setInterval(() => {
      if (!active()) res.destroy();
    }, patience);
    try {
      await new Promise<void>((done) => {
        resume = done;
        res.once("drain", done);
      });
      return active();
    } finally {
      clearInterval(check);
      if (resume) res.off("drain", resume);
      resume = undefined;
    }
  }

  try {
    let lastWrite = Date.now();
    let synced = false;
    if (!res.write(": connected\n\n") && !(await drained())) return;
    while (active()) {
      chat.reading();
      const { rows } = await page(cursor);
      if (!active()) return;
      for (const row of rows) {
        prepare(row);
        cursor = row.seq;
        const frame =
          "id: " + cursor + "\ndata: " + JSON.stringify(row) + "\n\n";
        if (!res.write(frame) && !(await drained())) return;
      }
      if (!synced && rows.length !== eventPageSize) {
        if (!res.write('data: {"kind":"synced"}\n\n') && !(await drained()))
          return;
        synced = true;
      }
      if (rows.length) lastWrite = Date.now();
      else if (Date.now() - lastWrite >= patience) {
        if (!res.write(": heartbeat\n\n") && !(await drained())) return;
        lastWrite = Date.now();
      }
      if (rows.length !== eventPageSize) await chat.news();
    }
  } catch (cause) {
    res.destroy();
    throw cause;
  } finally {
    chat.stop();
    res.off("close", close);
    res.off("error", error);
    if (!closed && !res.destroyed) res.end();
  }
}
