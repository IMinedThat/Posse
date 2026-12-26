import assert from "node:assert/strict";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { EventEmitter } from "node:events";
import type { ServerResponse } from "node:http";
import { setImmediate as tick } from "node:timers/promises";
import { follow, report, streamEvents } from "../controller/news.ts";

const times = { settle: 5, rest: 5, patience: 2000 };
const timed = async (wait: Promise<void>) => {
  const at = performance.now();
  await wait;
  return performance.now() - at;
};

test("a window waits until its own chat has news", async () => {
  const chat = follow("a", times);
  chat.reading();
  const wait = timed(chat.news());
  report("b");
  await delay(40);
  report("a");
  const took = await wait;
  assert.ok(took >= 35 && took < 1000, "took " + took);
  chat.stop();
});

test("news that arrives while reading is not lost", async () => {
  const chat = follow("a", times);
  chat.reading();
  report("a");
  assert.ok((await timed(chat.news())) < 1000);
  // Reading starts again, so the same report doesn't count twice.
  chat.reading();
  const quiet = follow("a", { ...times, patience: 60 });
  quiet.reading();
  assert.ok((await timed(quiet.news())) >= 50);
  chat.stop();
  quiet.stop();
});

test("a missed report only delays reading", async () => {
  const chat = follow("a", { ...times, patience: 30 });
  chat.reading();
  const took = await timed(chat.news());
  assert.ok(took >= 25 && took < 1000, "took " + took);
  chat.stop();
});

test("a closed window stops waiting", async () => {
  const chat = follow("a", times);
  chat.reading();
  setTimeout(chat.wake, 10);
  assert.ok((await timed(chat.news())) < 1000);
  chat.stop();
});

// Control when the client can take another frame, independently of OS buffers.
class Response extends EventEmitter {
  frames: string[] = [];
  destroyed = false;
  ended = false;
  block = (_frame: string) => true;
  writeHead() {}
  write(frame: string) {
    this.frames.push(frame);
    return !this.block(frame);
  }
  destroy() {
    this.destroyed = true;
    this.emit("close");
  }
  end() {
    this.ended = true;
  }
  clean() {
    assert.deepEqual(this.eventNames(), []);
    assert.equal(report("stream"), false);
  }
}

function stream(
  res: Response,
  page: (cursor: number) => Promise<{ rows: { seq: number }[] }>,
  authorized = () => true,
) {
  return streamEvents(
    res as unknown as ServerResponse,
    "stream",
    10,
    authorized,
    page,
    () => {},
  );
}

test("a full response pauses before the next row, page, sync and heartbeat", async (t) => {
  t.mock.timers.enable({ apis: ["Date"] });
  const res = new Response();
  const cursors: number[] = [];
  const done = stream(res, async (cursor) => {
    cursors.push(cursor);
    return {
      rows:
        cursor === 10
          ? Array.from({ length: 200 }, (_, i) => ({ seq: 11 + i }))
          : [],
    };
  });
  assert.deepEqual(res.frames, [": connected\n\n"]);
  assert.deepEqual(cursors, []);
  for (let seq = 11; seq <= 210; seq++) {
    assert.equal(res.listenerCount("drain"), 1);
    res.emit("drain");
    await tick();
    assert.equal(res.frames.length, seq - 9);
    assert.equal(
      res.frames.at(-1),
      "id: " + seq + '\ndata: {"seq":' + seq + "}\n\n",
    );
  }
  assert.deepEqual(cursors, [10]);
  res.emit("drain");
  await tick();
  assert.deepEqual(cursors, [10, 210]);
  assert.equal(res.frames.at(-1), 'data: {"kind":"synced"}\n\n');
  t.mock.timers.tick(2000);
  res.emit("drain");
  await tick();
  assert.equal(res.frames.at(-1), ": heartbeat\n\n");
  res.destroy();
  await done;
  res.clean();
});

for (const reason of ["close", "error", "revoked", "expired"]) {
  test("stop during backpressure on " + reason, async (t) => {
    t.mock.timers.enable({ apis: ["setInterval"] });
    const res = new Response();
    res.block = (frame) => frame.startsWith("id:");
    let allowed = true;
    const done = stream(
      res,
      async () => ({ rows: [{ seq: 11 }, { seq: 12 }] }),
      () => allowed,
    );
    await tick();
    assert.equal(res.listenerCount("drain"), 1);
    if (reason === "close") res.destroy();
    else if (reason === "error") res.emit("error", Error("lost socket"));
    else {
      allowed = false;
      if (reason === "expired") t.mock.timers.tick(2000);
      else res.emit("drain");
    }
    await done;
    assert.ok(res.destroyed || res.ended);
    assert.equal(res.frames.length, 2);
    res.clean();
  });
}

test("a pending page cannot send after access changes", async () => {
  const res = new Response();
  res.block = () => false;
  let allowed = true;
  await stream(
    res,
    async () => {
      allowed = false;
      return { rows: [{ seq: 11 }] };
    },
    () => allowed,
  );
  assert.deepEqual(res.frames, [": connected\n\n"]);
  res.clean();
});

test("failed page releases the stream and its listeners", async () => {
  const res = new Response();
  res.block = () => false;
  await assert.rejects(
    stream(res, async () => {
      throw Error("failed query");
    }),
    /failed query/,
  );
  assert.ok(res.destroyed);
  res.clean();
});
