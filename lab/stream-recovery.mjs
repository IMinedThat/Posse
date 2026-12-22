import assert from "node:assert/strict";

// Let the real connection sync, then lose downstream packets without closing
// the socket. Only the first main-chat stream is affected.
export function interruptFirstStream() {
  const request = window.fetch;
  window.attempts = [];
  window.sends = 0;
  window.heartbeats = 0;
  window.fetch = async (...args) => {
    const url = new URL(args[0], location.href);
    if (url.pathname === "/send") window.sends++;
    const response = await request(...args);
    if (
      url.pathname !== "/events" ||
      url.searchParams.get("conversation") !== "main"
    )
      return response;
    window.attempts.push(Number(url.searchParams.get("after")));
    if (window.attempts.length !== 1) return response;
    const decoder = new TextDecoder();
    const transform = new TransformStream({
      transform(chunk, output) {
        if (!window.dropEvents) output.enqueue(chunk);
        else if (
          decoder.decode(chunk, { stream: true }).includes(": heartbeat")
        )
          window.heartbeats++;
      },
    });
    return new Response(response.body.pipeThrough(transform), {
      headers: response.headers,
    });
  };
}

export async function recoverStream({ page, send }) {
  await page.evaluate(() => {
    window.dropEvents = true;
  });
  await send("What is the capital of Italy? Reply in one word.");
  await page
    .locator(".turn .response .reply")
    .first()
    .waitFor({ timeout: 60000 });
  const result = await page.evaluate(() => ({
    attempts: window.attempts,
    sends: window.sends,
    heartbeats: window.heartbeats,
  }));
  assert.equal(result.sends, 1);
  assert.ok(result.heartbeats > 0);
  assert.equal(result.attempts[0], -1);
  assert.ok(result.attempts[1] >= 0);
  assert.equal(await page.locator(".turn").count(), 1);
  console.log(
    "Stalled chat recovered from its event cursor with a single send",
  );
}
