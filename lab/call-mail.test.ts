import assert from "node:assert/strict";
import test from "node:test";
import * as mail from "../controller/call-mail.ts";

test("someone who wants an email is heard, with what they left out", () => {
  for (const [said, to, about] of [
    ["Hey can you write an email for me?", undefined, false],
    ["Can you write me an email?", undefined, false],
    ["Write an email to Sarah.", "Sarah", false],
    ["Write an email to Sarah saying I'll be late.", "Sarah", true],
    ["Send an email to Bob about the meeting tomorrow at 3.", "Bob", true],
    ["I need a short email to my landlord.", "my landlord", false],
    ["Can you send Sarah an email?", "Sarah", false],
    ["Email Sarah that dinner is at eight tonight.", "Sarah", true],
    ["Please email my boss.", "my boss", false],
    ["Send me an email.", "myself", false],
    ["Email me the packing list.", "myself", true],
    ["Write an email to Sarah. Tell her I'm running late.", "Sarah", true],
    ["Draft an email to ask about the refund.", undefined, true],
    ["Write a birthday email to Leo.", "Leo", true],
    ["Help me write an email about the rent.", undefined, true],
    [
      "Write a quick email to Ana and Leo saying we moved.",
      "Ana and Leo",
      true,
    ],
    ["I want to send an email to my sister.", "my sister", false],
    ["Write an email to sam@work.test saying hello.", "sam@work.test", true],
  ] as const) {
    const wish = mail.begins(said);
    assert.ok(wish, said);
    assert.deepEqual([wish.to, !!wish.about], [to, about], said);
    assert.deepEqual(wish.parts, [said]);
  }
  const reply = mail.begins("Reply to Ana's email saying yes.");
  assert.ok(reply && reply.about && (reply.to === "Ana" || reply.open));
  for (const said of [
    "I wrote an email yesterday.",
    "Did you write the email?",
    "How do I write an email?",
    "Is email better than calling?",
    "Write a poem about email.",
    "Write a packing list.",
    "Check my email.",
    "Any new emails?",
    "What's my email address?",
    "Send me a short summary.",
    "Make the email shorter.",
    "Email is annoying.",
    "Don't write an email.",
    "I need an email from my landlord.",
  ])
    assert.equal(mail.begins(said), undefined, said);
});

test("it asks for what is missing, once each, and then stops asking", () => {
  const start = mail.begins("Hey can you write an email for me?")!;
  assert.match(mail.question(start)!, /Who is the email for, and what/);
  const talk = (...said: string[]) => {
    let wish = start;
    for (const words of said) {
      const heard = mail.hears(wish, words);
      if (!heard || heard === "dropped") return heard;
      wish = heard;
    }
    return wish;
  };
  for (const [said, to, asks] of [
    [["To Sarah, saying I'll be late for dinner."], "Sarah", undefined],
    [["Sarah. Tell her I'll be late."], "Sarah", undefined],
    [["Tell Sarah I'll be late for dinner."], "Sarah", undefined],
    [["It's for my landlord."], "my landlord", /email to your landlord say/],
    [["Sarah."], "Sarah", /email to Sarah say/],
    [["Sarah.", "That I'm running late."], "Sarah", undefined],
    [["Sarah.", "Whatever you think."], "Sarah", undefined],
    [["That dinner is cancelled."], undefined, /Who should the email go to/],
    [["That dinner is cancelled.", "My sister."], "my sister", undefined],
    [["That dinner is cancelled.", "I don't know yet."], undefined, undefined],
    [["About the rent, to my landlord."], "my landlord", undefined],
  ] as const) {
    const wish = talk(...said);
    assert.ok(wish && wish !== "dropped", said.join(" "));
    assert.equal(wish.to?.toLowerCase(), to?.toLowerCase(), said.join(" "));
    const left = mail.question(wish);
    if (asks) assert.match(left ?? "", asks, said.join(" "));
    else assert.equal(left, undefined, said.join(" "));
    assert.deepEqual(wish.parts, [start.parts[0], ...said]);
  }
  for (const said of [
    "Never mind.",
    "No, forget it.",
    "Actually, cancel that.",
  ])
    assert.equal(talk(said), "dropped", said);
  for (const said of ["What's the capital of France?", "How are you?"])
    assert.equal(talk(said), undefined, said);
});

test("a change to an email needs to be about it", () => {
  for (const said of [
    "Make it shorter.",
    "Actually make it a bit warmer.",
    "Add that I'm bringing wine.",
    "Tell her I'm sorry too.",
    "Change the subject to Friday.",
    "No, it's for Leo.",
    "Send it to Leo instead.",
    "Use my personal mailbox.",
  ]) {
    assert.ok(mail.revises(said, true), said);
  }
  for (const said of [
    "Make the email shorter.",
    "Change the subject line to Friday.",
    "Send the email from my work account.",
    "The email should also say I'm bringing wine.",
  ])
    assert.ok(mail.revises(said, false), said);
  for (const said of [
    "Make it shorter.",
    "Say something funny.",
    "Tell her I'm sorry too.",
    "No, it's for Leo.",
  ])
    assert.ok(!mail.revises(said, false), said);
  for (const said of [
    "What's the capital of France?",
    "Send it.",
    "Add milk to my shopping list.",
    "Could you drop Mia a line that I'm late?",
    "Write a packing list.",
  ])
    assert.ok(!mail.revises(said, true), said);
});

test("sending, stopping and asking about it are told apart", () => {
  for (const said of [
    "Send it.",
    "Okay, send the email now.",
    "Go ahead and send it.",
    "Great, just send it off!",
  ])
    assert.ok(mail.sendsIt(said), said);
  for (const said of [
    "Send it to Leo instead.",
    "Send me a list.",
    "Send Leo an email.",
  ])
    assert.ok(!mail.sendsIt(said), said);
  assert.ok(mail.drops("Never mind the email.", false));
  assert.ok(mail.drops("Never mind.", true));
  assert.ok(!mail.drops("Never mind.", false));
  assert.ok(mail.readsIt("Read me the email.", false));
  assert.ok(mail.readsIt("What does it say?", true));
  assert.ok(!mail.readsIt("What does it say?", false));
  assert.ok(!mail.readsIt("Read my new emails.", true));
  assert.ok(mail.asksIfSent("Did it go out?"));
  assert.ok(mail.asksIfSent("Was the email sent?"));
  for (const said of ["Hold on.", "Um, let me think.", "Okay.", "Yes, please."])
    assert.ok(mail.pauses(said), said);
  assert.ok(!mail.pauses("Please say I'm late."));
  for (const said of [
    "Write that I'll be late.",
    "Say the weather is bad today.",
    "Tell her to call my mom.",
    "Write an email to Leo saying hi.",
    "That it might rain tomorrow.",
  ])
    assert.ok(!mail.turnsAway(said), said);
  for (const said of [
    "Write me a packing list.",
    "Will it rain tomorrow?",
    "Remind me to water the plants at 6 p.m.",
    "Bye.",
    "Any update?",
  ])
    assert.ok(mail.turnsAway(said), said);
  assert.equal(
    mail.label(mail.begins("Send me an email.")!),
    "email to yourself",
  );
  assert.ok(mail.resumes("The email should say I'll be late."));
  assert.ok(!mail.resumes("The email is too long."));
  assert.ok(!mail.resumes("Is the email ready?"));
  assert.equal(mail.renames("No, it's for Leo."), "email to Leo");
  assert.equal(
    mail.renames("Send it to my boss instead."),
    "email to your boss",
  );
  assert.equal(mail.renames("Make it shorter."), undefined);
  for (const [said, later] of [
    ["After this call, write an email to Leo saying hi.", true],
    ["Write an email to Leo saying hi once we hang up.", true],
    ["Write an email to Leo saying I'll see him later.", undefined],
  ] as const)
    assert.equal(mail.begins(said)?.later, later, said);
  assert.equal(mail.label({ parts: [], to: "my boss" }), "email to your boss");
});
