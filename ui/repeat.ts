const patience = 10_000;
// Runs something every so often while the window can be seen. In the
// background it slows down, and coming back runs it at once. With `hidden` at
// Infinity it rests completely there.
export function repeat(run: () => unknown, ms: number, hidden = 30_000) {
  let last = Date.now();
  let going: object | undefined;
  const go = () => {
    last = Date.now();
    const turn = (going = {});
    void Promise.resolve(run()).finally(() => {
      if (going === turn) going = undefined;
    });
  };
  const timer = setInterval(() => {
    // Only the newest answer counts, so asking again before a slow one is here
    // would put it off forever. One that never comes doesn't hold up the rest.
    if (going && Date.now() - last < patience) return;
    // Timers drift by a few milliseconds.
    if (!document.hidden || Date.now() - last >= hidden - 50) go();
  }, ms);
  const back = () => {
    if (!document.hidden) go();
  };
  document.addEventListener("visibilitychange", back);
  return () => {
    clearInterval(timer);
    document.removeEventListener("visibilitychange", back);
  };
}
