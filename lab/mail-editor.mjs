// The card of an email in a real browser and in the webview of the Mac app:
// keys, formatting, undo, links, and buttons that stay where they are.
// Usage: node lab/mail-editor.mjs [chromium|webkit]
// MAIL_SHOTS=<folder> also takes pictures.
import assert from "node:assert/strict";
import { onCard } from "./mail-window.mjs";

async function check(app) {
  const { js, key, type, mouse } = app;
  const wait = (ms) => js(`await new Promise((ok) => setTimeout(ok, ${ms}))`);
  const until = async (code, what) => {
    for (let i = 0; i < 60; i++) {
      if (await js(`return !!(${code})`)) return;
      await wait(50);
    }
    assert.fail(`${what}: ${await js("return document.body.innerText")}`);
  };
  const text = `document.querySelector('[contenteditable]')`;
  const body = () => js("return posse.boxes().Message");
  const markup = () => js(`return ${text}.innerHTML`);
  const lit = () =>
    js(
      `return [...document.querySelectorAll('.mail-tools > [aria-pressed="true"], .mail-tools > [data-on]')].map((b) => b.getAttribute('aria-label')).join()`,
    );
  // The words as they are now, which are kept a moment later.
  const keeps = async (value) => {
    await until(
      `posse.boxes().Message === ${JSON.stringify(value)}`,
      `not ${JSON.stringify(value)}, but ${JSON.stringify(await body())}`,
    );
  };
  // Selects words by what they say, wherever their formatting begins.
  const pick = (from, to = from) =>
    js(`
      const page = ${text}; page.focus();
      const all = document.createTreeWalker(page, NodeFilter.SHOW_TEXT);
      let whole = "", ends = [];
      while (all.nextNode()) { ends.push([all.currentNode, whole.length]); whole += all.currentNode.nodeValue; }
      const at = (n, end) => { const [node, start] = ends.findLast(([node, start]) => end ? start < n : start <= n) ?? ends[0]; return [node, n - start]; };
      const a = whole.indexOf(${JSON.stringify(from)});
      const b = whole.indexOf(${JSON.stringify(to)}, a) + ${to.length};
      getSelection().setBaseAndExtent(...at(a), ...at(b, true));
      await new Promise((ok) => setTimeout(ok, 30));
    `);
  const selected = () => js("return getSelection().toString()");
  const middle = (find) =>
    js(
      `const r = (${find}).getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]`,
    );
  const button = (name) =>
    `[...document.querySelectorAll('button')].find((b) => (b.getAttribute('aria-label') ?? b.textContent.trim()) === ${JSON.stringify(name)})`;
  const click = async (name) => {
    await until(button(name), `no ${name}`);
    const [x, y] = await middle(button(name));
    await mouse("down", x, y);
    await mouse("up", x, y);
    await wait(30);
  };
  const place = (name) =>
    js(`const r = ${button(name)}.getBoundingClientRect(); return [r.x, r.y]`);
  const active = () =>
    js(
      "return document.activeElement.getAttribute('aria-label') ?? document.activeElement.className",
    );
  const shot = async (what) => {
    const out = process.env.MAIL_SHOTS;
    if (out) await app.shot(`${out}/${app.name.toLowerCase()}-${what}.png`);
  };
  const cmd = (name, ...more) => key(name, "Meta", ...more);

  // Bold and italic with the keyboard. The words stay selected, the button
  // shows it, and the rest of the window hears nothing about it.
  await pick("Friday");
  assert.equal(await lit(), "");
  await cmd("b");
  await keeps("See you **Friday** at ten.");
  assert.equal(await selected(), "Friday");
  assert.equal(await lit(), "Bold");
  await cmd("i");
  await keeps("See you ***Friday*** at ten.");
  assert.equal(await lit(), "Bold,Italic");
  await cmd("b");
  await keeps("See you *Friday* at ten.");
  await cmd("i");
  await keeps("See you Friday at ten.");
  assert.equal(await lit(), "");
  await cmd("x", "Shift");
  await keeps("See you ~~Friday~~ at ten.");
  assert.equal(await lit(), "Strikethrough");
  assert.deepEqual(await js("return posse.reached"), []);
  assert.equal(await active(), "Message");
  // Other shortcuts are still the app's.
  await cmd("k");
  assert.deepEqual(await js("return posse.reached"), ["k"]);

  // Undo and redo go through all of it, one at a time.
  await cmd("z");
  await keeps("See you Friday at ten.");
  assert.equal(await selected(), "Friday");
  await cmd("z");
  await keeps("See you *Friday* at ten.");
  await cmd("z", "Shift");
  await cmd("z", "Shift");
  await keeps("See you ~~Friday~~ at ten.");
  for (let i = 0; i < 9; i++) await cmd("z");
  await keeps("See you Friday at ten.");
  console.log(`${app.name}: formatting, undo and redo with the keyboard`);

  // The Edit menu of the Mac app does the same.
  if (app.menu) {
    await cmd("b");
    await keeps("See you **Friday** at ten.");
    await app.menu("Undo");
    await keeps("See you Friday at ten.");
    await cmd("z", "Shift");
    await keeps("See you **Friday** at ten.");
    await cmd("z");
    await keeps("See you Friday at ten.");
  }

  // Without a selection it is about what comes next.
  await pick("ten.");
  await key("ArrowRight");
  await type(" So");
  await cmd("b");
  assert.equal(await lit(), "Bold");
  await type("on");
  await cmd("b");
  assert.equal(await lit(), "");
  await type("er");
  await keeps("See you Friday at ten. So**on**er");
  await shot("bold");
  // Somewhere else and back, with the keyboard. They go on where they were, and
  // undo still knows what they did, although the text was drawn anew.
  await pick("Friday");
  await key("Tab");
  assert.equal(await active(), "Bold", "the toolbar is next");
  await key("ArrowRight");
  assert.equal(await active(), "Italic");
  await key("ArrowRight");
  await js("document.activeElement.click()");
  await keeps("See you ~~Friday~~ at ten. So**on**er");
  assert.equal(await active(), "Message");
  assert.equal(await selected(), "Friday");
  await js(
    "document.querySelector('[aria-label=Subject]').focus(); await new Promise((ok) => setTimeout(ok, 30))",
  );
  assert.equal(await lit(), "");
  assert.equal(
    await markup(),
    "<div>See you <s>Friday</s> at ten. So<b>on</b>er</div>",
  );
  await js(`${text}.focus()`);
  assert.equal(await selected(), "Friday");
  await cmd("z");
  await keeps("See you Friday at ten. So**on**er");
  // A part of a word can be italic, and nothing else on its line is lost.
  await pick("rida");
  await cmd("i");
  await js("document.querySelector('#elsewhere').focus()");
  await wait(50);
  assert.equal(
    await markup(),
    "<div>See you F<i>rida</i>y at ten. So<b>on</b>er</div>",
  );
  await js(`${text}.focus()`);
  await cmd("z");
  console.log(`${app.name}: the caret, the selection and undo outlive a blur`);

  // Lists, on and off, with what they hold.
  await pick("See");
  await click("Bulleted list");
  await keeps("* See you Friday at ten. So**on**er");
  assert.equal(await lit(), "Bulleted list");
  await click("Numbered list");
  await keeps("1. See you Friday at ten. So**on**er");
  assert.equal(await lit(), "Numbered list");
  await cmd("7", "Shift");
  await keeps("See you Friday at ten. So**on**er");
  await cmd("8", "Shift");
  await keeps("* See you Friday at ten. So**on**er");
  await cmd("8", "Shift");
  await keeps("See you Friday at ten. So**on**er");

  // A link, and what the card says about it. Nothing moves for it.
  await pick("Friday");
  const discard = await place("Discard");
  await click("Link");
  assert.equal(await active(), "Link address");
  assert.deepEqual(await place("Discard"), discard);
  await type("nowhere");
  await key("Enter");
  await until(
    `document.querySelector('.link-box [role=alert]')`,
    "nothing said it is no address",
  );
  await cmd("a");
  await type("example.test/f");
  await key("Enter");
  await keeps("See you [Friday](https://example.test/f) at ten. So**on**er");
  assert.equal(await active(), "Message");
  await until(
    "document.body.innerText.includes('Friday → https://example.test/f')",
    "the card doesn’t say where it goes",
  );
  await pick("rid");
  assert.equal(await lit(), "Link");
  await click("Link");
  assert.equal(
    await js("return document.activeElement.value"),
    "https://example.test/f",
  );
  await key("Escape");
  assert.equal(await active(), "Message");
  assert.equal(await js("return !!document.querySelector('.link-box')"), false);
  await click("Link");
  await shot("link");
  await click("Remove");
  await keeps("See you Friday at ten. So**on**er");
  await cmd("z");
  await keeps("See you [Friday](https://example.test/f) at ten. So**on**er");
  await cmd("z", "Shift");
  console.log(`${app.name}: lists and links`);

  // Everything goes, and what is missing is only said once they let go of the
  // button. Until then it stays under the pointer.
  await js(
    `posse.another(); await new Promise((ok) => setTimeout(ok, 50)); ${text}.focus()`,
  );
  await cmd("a");
  await key("Backspace");
  await keeps("");
  const [x, y] = await middle(button("Discard"));
  await mouse("down", x, y);
  await wait(700);
  assert.deepEqual(await middle(button("Discard")), [x, y], "Discard moved");
  assert.equal(
    await js("return !!document.querySelector('.mail-wrong')"),
    false,
  );
  // They let go somewhere else, so nothing was pressed.
  await mouse("up", 5, 5);
  await until("document.querySelector('.mail-wrong')", "nothing is missing");
  assert.equal(await js("return posse.state()"), "draft");
  await js(`${text}.focus()`);
  await type("Bye");
  await until("!document.querySelector('.mail-wrong')", "still missing");
  // The last words are kept as well, and a double click only discards.
  const [dx, dy] = await middle(button("Discard"));
  await mouse("down", dx, dy);
  await mouse("up", dx, dy);
  await until("posse.state() === 'declined'", "it wasn’t discarded");
  await until(button("Undo discard"), "no Undo");
  assert.equal(await body(), "Bye");
  await shot("discarded");
  const [ux, uy] = await middle(button("Undo discard"));
  await mouse("down", ux, uy, 2);
  await mouse("up", ux, uy, 2);
  await wait(100);
  assert.equal(await js("return posse.state()"), "declined", "a double click");
  await wait(600);
  await click("Undo discard");
  await until("posse.state() === 'draft'", "it didn’t come back");
  await until(button("Send"), "no Send");
  assert.equal(await js(`return ${text}.innerText.trim()`), "Bye");
  await shot("back");
  // Send turned up where Undo was, and the second click isn't a yes.
  await click("Send");
  assert.equal(await js("return posse.state()"), "draft", "Undo sent it");
  await wait(650);
  const sent = await place("Send");
  await js("posse.slow.ms = 300");
  await click("Send");
  assert.deepEqual(
    await js(
      "const r = [...document.querySelectorAll('.change-answer button')].at(-1).getBoundingClientRect(); return [r.right > 0, r.y]",
    ),
    [true, sent[1]],
    "Send moved while it was on its way",
  );
  await until("posse.state() === 'done'", "it wasn’t sent");
  const calls = await js(
    "return posse.calls.filter((c) => c.op !== 'edit').map((c) => [c.op, c.allow ?? null])",
  );
  assert.deepEqual(calls, [
    ["decide", false],
    ["restore", null],
    ["decide", true],
  ]);
  console.log(`${app.name}: nothing moved, and only Send sent it, once`);
}

await onCard(check);
