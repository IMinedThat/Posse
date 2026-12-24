import { EventEmitter } from "node:events";

// Which chats changed, as the database reports it.
const heard = new EventEmitter().setMaxListeners(0);
export const report = (chat: string) => heard.emit(chat || " ");

// Waiting this long after the first word lets a change that was numbered
// earlier but saved a moment later arrive in order.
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
