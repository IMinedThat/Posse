// The card of an email as a page to write on: who gets it, what shows where
// someone is, buttons that never move, and the line that is left once it went
// out. See mail-editor.mjs for the text itself.
// Usage: node lab/mail-composer.mjs [chromium|webkit]
// MAIL_SHOTS=<folder> also takes pictures.
import assert from "node:assert/strict";
import { onCard } from "./mail-window.mjs";

await onCard(async (app) => {
  const { js, key, type, mouse, name } = app;
  const wait = (ms) => js(`await new Promise((ok) => setTimeout(ok, ${ms}))`);
  const until = async (code, what) => {
    for (let i = 0; i < 60; i++) {
      if (await js(`return !!(${code})`)) return;
      await wait(50);
    }
    assert.fail(`${what}: ${await js("return document.body.innerText")}`);
  };
  const shot = async (what) => {
    const out = process.env.MAIL_SHOTS;
    if (out) await app.shot(`${out}/${name.toLowerCase()}-${what}.png`);
  };
  const box = (label) =>
    `document.querySelector('.mail-box[aria-label="${label}"]')`;
  const text = box("Message");
  const button = (label) =>
    `[...document.querySelectorAll('button')].find((b) => (b.getAttribute('aria-label') ?? b.textContent.trim()) === ${JSON.stringify(label)})`;
  const rect = (find) =>
    js(
      `const r = (${find}).getBoundingClientRect(); return [r.x, r.y, r.width, r.height]`,
    );
  const press = async (kind, find, count) => {
    const [x, y, w, h] = await rect(find);
    await mouse(kind, x + w / 2, y + h / 2, count);
  };
  const click = async (label) => {
    await until(button(label), `no ${label}`);
    await press("down", button(label));
    await press("up", button(label));
    await wait(40);
  };
  const active = () =>
    js(
      "return document.activeElement.getAttribute('aria-label') ?? document.activeElement.textContent.trim()",
    );
  const value = (label) => js(`return ${box(label)}?.value`);
  const kept = (label, words) =>
    until(
      `posse.boxes()[${JSON.stringify(label)}] === ${JSON.stringify(words)}`,
      `${label} isn’t ${words}`,
    );
  const another = async (words = {}, more = {}) => {
    await js(
      `posse.another(${JSON.stringify(words)}, ${JSON.stringify(more)})`,
    );
    await wait(80);
  };
  const paste = (label, words) =>
    js(`
      const at = ${box(label)}; at.focus();
      const data = new DataTransfer(); data.setData("text/plain", ${JSON.stringify(words)});
      const event = new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true });
      if (at.dispatchEvent(event)) document.execCommand("insertText", false, ${JSON.stringify(words)});
      await new Promise((ok) => setTimeout(ok, 40));
    `);
  const buttons = async () => [
    await rect(button("Discard")),
    await rect(button("Send")),
    (await rect("document.querySelector('.change')"))[3],
  ];
  const decided = () =>
    js("return posse.calls.filter((c) => c.op === 'decide')");
  const alerts = () =>
    js(
      "return [...document.querySelectorAll('.mail-wrong')].map((a) => a.textContent)",
    );
  const line = () =>
    js(
      "return document.querySelector('.change-line').innerText.trim().replace(/\\s+/g, ' ')",
    );
  const seen = (find) => `getComputedStyle(${find}).visibility === 'visible'`;
  const tools = `document.querySelector('.mail-tools')`;

  // Nothing looks like a box, also not where someone is. The line below each
  // part says that instead.
  for (const theme of ["dark", "light"]) {
    await js(`document.documentElement.dataset.appearance = "${theme}"`);
    await wait(400);
    for (const label of ["Subject", "To", "Message"]) {
      const ground = `const s = getComputedStyle(${box(label)}); return [s.backgroundColor, s.borderTopWidth, s.borderTopLeftRadius].join()`;
      const under = `return getComputedStyle(${box(label)}.closest(".mail-subject, dl > div, .mail-page")).boxShadow`;
      await js("document.querySelector('#elsewhere').focus()");
      const calm = await js(under);
      assert.equal(await js(ground), "rgba(0, 0, 0, 0),0px,0px");
      await js(`${box(label)}.focus()`);
      assert.equal(await js(ground), "rgba(0, 0, 0, 0),0px,0px");
      assert.notEqual(await js(under), calm, label + " doesn’t show the focus");
    }
    await shot("writing-" + theme);
  }
  await js(`document.documentElement.dataset.appearance = "dark"`);
  console.log(`${name}: no boxes, and it shows where someone is`);

  // The formatting comes and goes with the text. Discard and Send stay, at any
  // width, also while they are pressed.
  for (const width of ["", "330px"]) {
    await js(
      `document.querySelector('[data-live]').style.width = "${width}"; document.querySelector('[data-live]').style.padding = "${width ? 0 : 40}px"`,
    );
    await another({ Cc: "leo@example.test, mia@example.test" });
    await js("document.querySelector('#elsewhere').focus()");
    await until(`!(${seen(tools)})`, "the formatting is there for nobody");
    const before = await buttons();
    await js(`${text}.focus()`);
    await until(seen(tools), "no formatting");
    assert.deepEqual(await buttons(), before, "the formatting moved something");
    assert.equal(
      before[0][1],
      before[1][1],
      "Discard and Send are on two lines",
    );
    await shot("text" + (width && "-narrow"));
    await press("down", button("Discard"));
    await wait(120);
    assert.deepEqual(await buttons(), before, "Discard moved");
    await mouse("up", 2, 2);
    await until(`!(${seen(tools)})`, "the formatting stayed");
    assert.deepEqual(await buttons(), before, "something moved afterwards");
    assert.equal(await js("return posse.state()"), "draft");
    // Everything is inside the card, and nothing lies on anything else.
    assert.ok(
      await js(`
        const card = document.querySelector('.change'), { left, right } = card.getBoundingClientRect();
        const parts = [...card.querySelectorAll('.mail-tools > button, .change-answer > button, .change-yes > button')].map((b) => b.getBoundingClientRect());
        return card.scrollWidth <= card.clientWidth
          && [...card.querySelectorAll('*')].every((p) => { const r = p.getBoundingClientRect(); return !r.width || (r.left >= left - 1 && r.right <= right + 1); })
          && parts.every((a, i) => parts.every((b, k) => k <= i || a.right <= b.left + 0.5 || b.right <= a.left + 0.5 || a.bottom <= b.top + 0.5 || b.bottom <= a.top + 0.5));
      `),
      "something is cut off or covered",
    );
  }
  // A long list takes more lines once there is less room.
  const long = Array.from({ length: 9 }, (_, i) => `p${i}@example.test`);
  await another({ To: long.join(", ") });
  const [, , , narrow] = await rect(box("To"));
  await js(
    `document.querySelector('[data-live]').style.width = ""; document.querySelector('[data-live]').style.padding = "40px"`,
  );
  await wait(80);
  const [, , , wide] = await rect(box("To"));
  assert.ok(narrow > wide, `${narrow} and ${wide}`);
  assert.ok(
    await js(`return ${box("To")}.scrollHeight <= ${box("To")}.clientHeight`),
    "some addresses are out of sight",
  );
  console.log(`${name}: Discard and Send stayed where they were`);

  // The way through it with the keyboard.
  await another();
  await js(`${text}.focus()`);
  await key("Tab");
  assert.equal(await active(), "Bold");
  await key("ArrowRight");
  assert.equal(await active(), "Italic");
  await key("Tab");
  assert.equal(await active(), "Discard");
  await key("Tab");
  assert.equal(await active(), "Send");

  // Cc and Bcc take no room until they are asked for.
  await another();
  assert.equal(await js(`return !!${box("Cc")} || !!${box("Bcc")}`), false);
  await click("Add Cc");
  assert.equal(await active(), "Cc");
  assert.equal(await js(`return !!${button("Add Cc")}`), false);
  await type("leo@example.test");
  await kept("Cc", "leo@example.test");
  await key("Enter");
  assert.equal(await active(), "Message", "Enter goes on");
  await click("Add Bcc");
  assert.equal(await active(), "Bcc");
  await paste(
    "Bcc",
    'Mia <mia@example.test>; "Ruiz, Zoe" <zoe@example.test>\n',
  );
  assert.equal(await value("Bcc"), "mia@example.test, zoe@example.test");
  // Two never grow together, wherever something is pasted.
  await js(`${box("To")}.focus(); ${box("To")}.setSelectionRange(99, 99)`);
  await paste("To", "Tom <tom@example.test>");
  assert.equal(await value("To"), "ana@example.test, tom@example.test");
  await js(`${box("To")}.setSelectionRange(0, 0)`);
  await paste("To", "\u200bkim@example.test ");
  assert.equal(
    await value("To"),
    "kim@example.test, ana@example.test, tom@example.test",
  );
  // Half a word is pasted as it is.
  await paste("Cc", "");
  await js(`${box("Cc")}.select()`);
  await paste("Cc", "example.test");
  assert.equal(await value("Cc"), "example.test");
  // One that is emptied stays, so nothing jumps.
  await js(`${box("Cc")}.select()`);
  await key("Backspace");
  await kept("Cc", "");
  assert.ok(await js(`return !!${box("Cc")}`));
  console.log(`${name}: several people, by hand and pasted`);

  // Whoever has no whole address, or is there twice, keeps it here. Send leads
  // to them and says which one.
  await another({ Bcc: "leo@example.test, mia@" });
  assert.deepEqual(await alerts(), []);
  await click("Send");
  assert.equal(await active(), "Bcc");
  await until("document.querySelector('.mail-wrong')", "nothing is wrong");
  assert.match((await alerts()).join(), /^“mia@”: Check this address/);
  assert.equal(
    await js(`return ${box("Bcc")}.getAttribute("aria-invalid")`),
    "true",
  );
  assert.deepEqual(await decided(), []);
  await js(`${box("Bcc")}.select()`);
  await type("ANA@example.test");
  assert.match(
    (await alerts()).join(),
    /ANA@example\.test is on this email twice/,
  );
  await click("Send");
  assert.deepEqual(await decided(), [], "it went out to somebody twice");
  await shot("twice");
  await js(`${box("Bcc")}.select()`);
  await type("zoe@example.test");
  await until("!document.querySelector('.mail-wrong')", "still wrong");
  await js(`${box("To")}.select()`);
  await key("Backspace");
  await until(
    "/Enter the address/.test(document.querySelector('.mail-wrong')?.textContent)",
    "nobody in To",
  );
  await click("Send");
  assert.deepEqual(await decided(), [], "it went out without anybody in To");

  // One press sends what is there, with the version they had in front of them.
  await another({ To: "ana@example.test, leo@example.test" });
  await click("Add Bcc");
  await type("zoe@example.test");
  await js("posse.slow.ms = 250");
  await press("down", button("Send"));
  await press("up", button("Send"));
  await press("down", button("Sending…"), 2);
  await press("up", button("Sending…"), 2);
  await key("Enter");
  await until("posse.state() === 'done'", "it wasn’t sent");
  await wait(300);
  const [sent, ...rest] = await decided();
  assert.deepEqual(rest, [], "it was sent twice");
  assert.equal(sent.allow, true);
  assert.ok(sent.revision > 0);
  assert.equal(
    await js("return posse.boxes().Bcc"),
    "zoe@example.test",
    "Bcc was lost",
  );
  assert.equal(await js("return posse.boxes().Cc"), "", "Bcc became Cc");
  await js("posse.slow.ms = 0");
  console.log(`${name}: it went out once, to everyone on the card`);

  // The line it leaves says whom it went to and what about. Hidden copies are
  // only counted there, and named once it is opened.
  assert.equal(await line(), "Email Sent · ana@example.test +1, 1 Bcc · Lunch");
  await shot("receipt");
  await js("document.querySelector('.change-line').focus()");
  await key("Enter");
  await until("document.querySelector('.change-sheet')", "it didn’t open");
  const open = await js(
    "return document.querySelector('.change-sheet').innerText.replace(/\\s+/g, ' ').trim()",
  );
  assert.equal(
    open,
    "Lunch From sam@work.test To ana@example.test, leo@example.test Bcc zoe@example.test See you Friday at ten.",
  );
  assert.equal(
    await js("return document.querySelectorAll('.mail-box').length"),
    0,
  );
  await shot("receipt-open");

  // Undo brings everyone back.
  await another({ Cc: "leo@example.test", Bcc: "zoe@example.test" });
  await click("Discard");
  await until(button("Undo discard"), "no Undo");
  assert.equal(
    await line(),
    "Email Discarded · ana@example.test +1, 1 Bcc · Lunch",
  );
  await wait(650);
  await click("Undo discard");
  await until(box("Bcc"), "it didn’t come back");
  assert.deepEqual(
    [await value("To"), await value("Cc"), await value("Bcc")],
    ["ana@example.test", "leo@example.test", "zoe@example.test"],
  );

  // An answer from Outlook goes to whoever wrote. Only copies can be added.
  await another(
    { Reply: "Ten works." },
    { title: "Send reply", without: ["Subject", "To", "Message"] },
  );
  assert.equal(await js(`return !!${box("To")}`), false);
  assert.ok(
    await js(
      "return document.body.innerText.includes('Whoever sent that email')",
    ),
  );
  await click("Add Cc");
  assert.equal(await active(), "Cc");
  await shot("answer");
  // And a service that has no such boxes gets none.
  await another({}, { without: ["Cc", "Bcc"] });
  assert.equal(await js(`return !!${button("Add Cc")}`), false);
  console.log(`${name}: the receipt, Undo and an answer`);

  // An email that may be somebody else's idea says so in its header, in two or
  // three words. Why is one press away, with the pointer or the keyboard.
  const notice = button("Review suggested email");
  const why = "document.querySelector('.mail-review-why')";
  const explained = `getComputedStyle(${why}).display !== "none"`;
  await another({});
  assert.equal(await js(`return !!(${notice})`), false, "it is always there");
  // Also one that was saved with the sentence from before.
  for (const reason of ["It read something.", "The bot wrote this after …"]) {
    await another({}, { why: reason });
    await until(notice, "nothing to review");
    assert.ok(
      await js(
        `return !!(${notice}).closest(".change-line") && !document.body.innerText.includes(${JSON.stringify(reason)})`,
      ),
    );
    assert.equal(await js(`return ${explained}`), false, "it is in the way");
  }
  const says = () =>
    js(
      `const at = ${notice}; return [at.getAttribute("aria-expanded"), document.getElementById(at.getAttribute("aria-controls")) === ${why}]`,
    );
  assert.deepEqual(await says(), ["false", true]);
  await click("Review suggested email");
  assert.ok(await js(`return ${explained}`));
  assert.deepEqual(await says(), ["true", true]);
  assert.match(
    await js(`return ${why}.innerText`),
    /outside this chat.*Check who it goes to.*only goes out if you press Send/,
  );
  // The keyboard gets there first, stays there and closes it again.
  await js(`(${notice}).focus()`);
  await key("Escape");
  await until(`!(${explained})`, "Escape left it open");
  assert.equal(await active(), "Review suggested email");
  await key("Enter");
  await until(explained, "Enter did nothing");
  await key("Enter");
  await until(`!(${explained})`, "Enter left it open");
  await key("Tab");
  assert.equal(await active(), "Subject");
  // Whoever hears the page hears it with Send too.
  assert.ok(
    await js(
      `return document.getElementById((${button("Send")}).getAttribute("aria-describedby")) === ${notice}`,
    ),
  );
  for (const width of ["", "390px", "320px"])
    for (const theme of ["dark", "light"]) {
      await js(
        `document.documentElement.dataset.appearance = "${theme}"; const at = document.querySelector('[data-live]').style; at.width = "${width}"; at.padding = "${width ? 0 : 40}px"`,
      );
      await wait(200);
      for (const open of [false, true]) {
        if (open) await click("Review suggested email");
        assert.ok(
          await js(`
            const card = document.querySelector(".change"), all = card.getBoundingClientRect();
            const [at, stage] = [${notice}, card.querySelector(".change-line > span:not(.change-mark)")];
            const r = at.getBoundingClientRect();
            return card.scrollWidth <= card.clientWidth && r.left >= all.left && r.right <= all.right
              && at.scrollWidth <= at.clientWidth && r.height < 32
              && stage.scrollWidth <= stage.clientWidth && (stage.getBoundingClientRect().right <= r.left || stage.getBoundingClientRect().bottom <= r.top);
          `),
          `the header doesn’t fit ${width || "wide"}`,
        );
        await shot(`review-${width || "wide"}-${theme}${open ? "-open" : ""}`);
      }
      await click("Review suggested email");
    }
  assert.deepEqual(await decided(), [], "it answered for them");
  // One that couldn’t go out still says that in the same place.
  await js(`posse.news({ result: "The mailbox didn’t answer." })`);
  await until("document.querySelector('.change[data-trouble]')", "no trouble");
  const tint = (find) => js(`return getComputedStyle(${find}).color`);
  assert.equal(
    await tint(
      "document.querySelector('.change-line > span:not(.change-mark)')",
    ),
    await tint(notice),
    "it doesn’t stand out",
  );
  // It is over once they have decided.
  await click("Discard");
  await until(button("Undo discard"), "no Undo");
  assert.equal(await js(`return !!(${notice})`), false);
  console.log(`${name}: a suggested email says so, and why when asked`);
});
