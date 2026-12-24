// Does each piece of waiting work on its own, so one that keeps failing can't
// hold up the rest. Whatever failed is still there for the next round.
export async function separately<T>(
  items: Iterable<T>,
  work: (item: T) => unknown,
  what: string,
  say: (line: string) => void = console.error,
) {
  let failed = 0;
  for (const item of items)
    try {
      await work(item);
    } catch {
      failed++;
    }
  if (failed) say(`${what}: ${failed} failed. Will retry.`);
  return failed;
}
