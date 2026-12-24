// Runs something every so often while the window can be seen. In the
// background it slows down, and coming back runs it at once.
export function repeat(run: () => unknown, ms: number, hidden = 30_000) {
  let last = Date.now();
  const go = () => {
    last = Date.now();
    void run();
  };
  const timer = setInterval(() => {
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
