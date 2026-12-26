import { rmSync } from "node:fs";

// A failed removal still leaves the conversation free for the next run.
export function finishRun(home: string | undefined, release: () => void) {
  try {
    if (home) rmSync(home, { recursive: true, force: true });
  } finally {
    release();
  }
}
