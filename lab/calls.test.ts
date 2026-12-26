import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import * as rules from "../controller/call-rules.ts";

test("real requests become jobs, and talk stays talk", () => {
  for (const [text, label] of [
    ["Can you write a packing list for the move?", "packing list for the move"],
    ["Packing. Could you please make me a checklist?", "checklist"],
    [
      "Okay, plan a three day trip to Lisbon.",
      "plan for a three day trip to Lisbon",
    ],
    [
      "Compare hiring movers and renting a van.",
      "Compare hiring movers and renting a van",
    ],
    ["I need a short email to my landlord.", "short email to your landlord"],
    ["Help me plan my week.", "plan for your week"],
    [
      "Write an email to Sarah saying I'll be late.",
      "email to Sarah saying I'll be late",
    ],
    ["Find me a good recipe for lasagna.", "good recipe for lasagna"],
    ["Give me five name ideas for the band.", "five name ideas for the band"],
  ])
    assert.equal(rules.jobRequest(text)?.label, label, text);
  for (const text of [
    "Hey, how's it going?",
    "What's the capital of Australia?",
    "I'm a bit stressed about the move this weekend.",
    "Should I hire movers or do it myself?",
    "Explain what an index fund is.",
    "That makes sense.",
    "Make sure you drink water.",
    "I wrote an email yesterday.",
    "I need a break.",
    "I need a minute to find my notes.",
    "Do me a favor.",
    "Do the math: 12 times 9.",
    "Summarize it out loud for me.",
    "My plan is to leave on Friday.",
    "Tell me a bit about Lisbon.",
    "Great, thanks. Bye.",
  ])
    assert.equal(rules.jobRequest(text), undefined, text);
});
test("a favor with a task in it is still a task", () => {
  assert.equal(
    rules.jobRequest("Do me a favor and write a packing list for Lisbon.")
      ?.label,
    "packing list for Lisbon",
  );
});
test("work for later waits, and a follow-up needs earlier work", () => {
  const job = rules.jobRequest(
    "Okay. After this, send me a short checklist for the flight.",
  );
  assert.deepEqual(
    [job?.later, job?.label],
    [true, "short checklist for the flight"],
  );
  assert.equal(
    rules.jobRequest("Write a summary when we're done.")?.later,
    true,
  );
  assert.equal(rules.jobRequest("Make it shorter."), undefined);
  assert.equal(rules.jobRequest("Make it shorter.", true)?.later, false);
});
test("questions about progress get facts, not guesses", () => {
  for (const text of [
    "Did you finish the report I gave you?",
    "How's that packing list coming?",
    "Is the email ready?",
    "Any update?",
    "What are you working on?",
  ])
    assert(rules.asksProgress(text), text);
  for (const text of ["How are you?", "Is the museum open on Monday?"])
    assert(!rules.asksProgress(text), text);
  assert(rules.smallTalk("Hey, how's it going?"));
});
test("a bot says when it can't see something", () => {
  assert.equal(rules.live("What's the weather like right now?"), "the weather");
  assert.equal(rules.live("Will it rain tomorrow?"), "the weather");
  assert.equal(rules.live("Can you check my email?"), "your email");
  assert.equal(rules.live("Any new messages?"), "your messages");
  for (const text of ["I love rain.", "Is email better than calling?"])
    assert.equal(rules.live(text), undefined, text);
});
test("a bot doesn't pretend it can call, book or send", () => {
  for (const text of [
    "Send an email to Sarah saying I'll be late.",
    "Book me a table for two.",
    "Call my mom.",
    "Can you text John that I'm late?",
    "Set a timer for ten minutes.",
  ])
    assert(rules.outside(text), text);
  for (const text of [
    "Write an email to Sarah saying I'll be late.",
    "Send me a short summary.",
    "Call it a day.",
    "Order matters.",
    "Text messages are annoying.",
  ])
    assert(!rules.outside(text), text);
});
test("made-up work is caught", () => {
  for (const text of [
    "Yes, I've finished the report. It's ready for review.",
    "I'm not sure. Let's check it.",
    "I've found a good deal on renting a van.",
    "Sure, I'll send it over.",
  ])
    assert(rules.boasts(text), text);
  for (const text of [
    "Good, just keeping busy. How about you?",
    "Hiring movers is easier, but it costs more.",
    "I think Canberra is lovely.",
  ])
    assert(!rules.boasts(text), text);
});
test("only a clear yes confirms", () => {
  for (const text of ["Yes.", "Yeah, do it.", "Sure, go ahead", "Sounds good."])
    assert(rules.agrees(text), text);
  for (const text of [
    "Yes, but make it ten.",
    "No.",
    "Okay, what else is going on this week then?",
    "Actually wait",
  ])
    assert(!rules.agrees(text), text);
  assert(rules.declines("No, never mind."));
});
test("goodbyes end the call", () => {
  for (const text of [
    "Bye.",
    "Great, thanks. Bye!",
    "Okay, that's all for now.",
    "Talk to you later.",
  ])
    assert(rules.leaves(text), text);
  for (const text of [
    "Thanks.",
    "Say goodbye in French.",
    "Good night's sleep matters",
  ])
    assert(!rules.leaves(text), text);
});
test("the review names the call and lists only what is owed", () => {
  assert.equal(
    rules.title(["packing list for the move"], []),
    "Packing list for the move",
  );
  assert.equal(
    rules.title([], ["Hey.", "What's the capital of France?"]),
    "What's the capital of France?",
  );
  const nothing = { cut: true, going: [], missed: [] };
  assert.equal(rules.owed(nothing), "");
  assert.equal(
    rules.owed({ ...nothing, cut: false, going: ["packing list", "email"] }),
    "Still in progress when the call ended: packing list and email.",
  );
  assert.match(
    rules.owed({ ...nothing, missed: ["Don't forget the numbers slide."] }),
    /^The call cut off\.\n\nYou also asked: “Don't forget the numbers slide\.” Want me to do that\?$/,
  );
  assert(!rules.stillOwed("Tell me a joke."));
  assert(rules.stillOwed("Don't forget the numbers slide."));
  assert(rules.asksFor("Don't forget I also need the numbers slide."));
  assert(!rules.asksFor("I think I'll talk to her tomorrow about it."));
});
test("loose times are written out", () => {
  const now = new Date(2026, 11, 22, 14, 20);
  for (const [said, meant, before] of [
    [
      "Remind me in ten minutes to check the oven.",
      "Remind me today at 2:30 pm to check the oven.",
    ],
    [
      "Remind me in an hour to call mom.",
      "Remind me today at 3:20 pm to call mom.",
    ],
    [
      "Remind me in half an hour to move the car.",
      "Remind me today at 2:50 pm to move the car.",
    ],
    [
      "Remind me tonight at eight to call mom.",
      "Remind me today at 8 pm to call mom.",
    ],
    [
      "Remind me tomorrow morning at 9 to call mom.",
      "Remind me tomorrow at 9 am to call mom.",
    ],
    ["at ten", "at 10 am", "09:00"],
    ["at ten thirty", "at 10:30 pm", "21:00"],
    ["at 10 p.m.", "at 10 p.m.", "09:00"],
    [
      "Remind me every day at 9 a.m. to take two pills.",
      "Remind me every day at 9 a.m. to take two pills.",
    ],
  ])
    assert.equal(rules.clock(said!, now, before), meant);
  assert.match(
    rules.clock("Remind me in 12 hours to sleep.", now),
    /tomorrow at 2:20 am/,
  );
  assert(rules.corrects("Make it noon."));
  assert(!rules.corrects("What is a compass?"));
});

test("a call is only named after what was said", () => {
  const said =
    "Person: What is the capital of France?\nBot: Paris.\nPerson: How many people live there?\nPerson: My budget is 1500.";
  for (const [answer, name] of [
    ["Capital of France", "Capital of France"],
    ['"capital city of France."', "Capital city of France"],
    ["Title: Budget of 1500", "Budget of 1500"],
    ["Budget of 2500", undefined],
    ["Holiday in Spain", undefined],
    ["Hello, Bot.", undefined],
    ["", undefined],
    ["The person asked about the capital of France and the budget", undefined],
  ])
    assert.equal(rules.named(answer!, said), name, answer);
});

test("what someone wants in the chat after a call is written there", () => {
  for (const [said, task] of [
    ["After this call, say hello in the chat.", "say hello"],
    ["Hey, after the call can you say something in the chat?", "say something"],
    ["When you review the transcript, say hello.", "say hello"],
    ["When you're done reviewing this, say something.", "say something"],
    [
      "I want you to respond with the word banana once we hang up.",
      "respond with the word banana",
    ],
    [
      "So when I end this, tell me what we talked about.",
      "tell me what we talked about",
    ],
    ["Okay, I'm gonna hang up. Say hi in the chat.", "Say hi"],
    ["Please message me a joke later.", "message me a joke"],
    ["Send me a message after I hang up, okay?", "Send me a message"],
    ["Once the call ends, tell me a joke.", "tell me a joke"],
    ["Could you text me something nice?", "text me something nice"],
    ["Say something.", undefined],
    ["Tell me a joke.", undefined],
    ["What did they say in the chat?", undefined],
    ["When I finish work, I like to walk.", undefined],
    ["I left the message after the call.", undefined],
  ])
    assert.equal(rules.afterwards(said!), task, said);
  for (const [task, words] of [
    ["say hello", "Hello."],
    ["say hi to me", "Hi."],
    ["respond with the word banana", "Banana."],
    ["say something", undefined],
    ["tell me a joke", undefined],
    ["send me a message", undefined],
    ["say what we talked about", undefined],
  ])
    assert.equal(rules.wording(task!), words, task);
  for (const task of [
    "say something",
    "send me a message",
    "tell me what we talked about",
    "send me a quick summary",
    "reply",
  ])
    assert(rules.wantsRecap(task), task);
  assert(!rules.wantsRecap("tell me a joke"));
});

test("a sentence about a call sticks to what was said", () => {
  const said =
    "Person: I'm thinking of moving to Denver in March, but rent is high.\nPerson: My budget is 1500.";
  assert.equal(
    rules.retold("The call was about moving to Denver in March.", said),
    "We talked about moving to Denver in March.",
  );
  for (const wrong of [
    "It was about moving to Boston in March.",
    "It was about a budget of 2500.",
    "It was about the bot helping the person.",
    "You were calling to ask about something.",
  ])
    assert.equal(rules.retold(wrong, said), undefined, wrong);
});

test("the Mac window asks for the microphone however it is opened", () => {
  const [window, ...apps] = [
    "src-tauri/Info.plist",
    "controller/install-launcher.sh",
    "deploy/package-mac.sh",
  ].map(
    (file) =>
      readFileSync(file, "utf8").match(
        /<key>NSMicrophoneUsageDescription<\/key><string>(.+?)<\/string>/,
      )?.[1],
  );
  assert(window);
  for (const app of apps) assert.equal(app, window);
});

test("a review separates unanswered speech, missed requests and existing jobs", () => {
  const person = (value: string, handled = true) => ({
    speaker: "person",
    value,
    handled,
  });
  const bot = { speaker: "bot", value: "Okay.", handled: true };
  const quiet = { tasks: [], missed: [] };
  assert.deepEqual(rules.followUps([], []), quiet);
  assert.deepEqual(
    rules.followUps(
      [person("What time is it?"), bot, person("Thanks, bye.")],
      [],
    ),
    quiet,
  );
  assert.deepEqual(
    rules.followUps([person("Can you call my mom?", false)], []),
    quiet,
  );
  const pending = "After this call, write a shopping list.";
  assert.deepEqual(
    rules.followUps([person(pending, false)], [{ prompt: pending }]),
    quiet,
  );
  for (const value of [
    "Write a list.",
    "Send me a packing list.",
    "Could you help me with this?",
  ])
    assert.deepEqual(rules.followUps([person(value, false), bot], []), {
      tasks: [],
      missed: [value],
    });
  const put = "After we hang up, put that in the chat.";
  assert.deepEqual(rules.followUps([person(put), bot], []), {
    tasks: [],
    missed: [put],
  });
  const wish = person("After this call, say hello in the chat.");
  const question = "Where is Madrid?";
  assert.deepEqual(
    rules.followUps([wish, bot, wish, bot, person(question, false)], []),
    { tasks: ["say hello", question], missed: [] },
  );
  assert.deepEqual(
    rules.followUps(
      ["one", "two", "three", "four"].map((x) =>
        person("After this call, say " + x),
      ),
      [],
    ),
    { tasks: ["say two", "say three", "say four"], missed: ["say one"] },
  );
  assert.match(
    rules.owed({ cut: true, going: [], failed: ["the itinerary"], missed: [] }),
    /^The call cut off\.\n\nI couldn’t finish the itinerary/,
  );
});

test("checking the line is never owed, and an unanswered last question is", () => {
  for (const value of [
    "Hello?",
    "Hello? Are you still there?",
    "Can you hear me?",
    "Sorry, did you hear that?",
    "Is this on?",
    "Did it cut out?",
  ])
    assert.equal(rules.checksLine(value), true, value);
  for (const value of [
    "Hello, where is Madrid?",
    "Are you there tomorrow at five?",
    "Can you hear me out on the budget?",
    "Is this on sale?",
    "Hello? Write a packing list.",
  ])
    assert.equal(rules.checksLine(value), false, value);
  const person = (value: string, handled = false) => ({
    speaker: "person",
    value,
    handled,
  });
  const bot = { speaker: "bot", value: "I lost my train.", handled: true };
  assert.deepEqual(rules.followUps([person("Hello? Are you there?")], []), {
    tasks: [],
    missed: [],
  });
  const question = "Where is Madrid?";
  assert.deepEqual(rules.followUps([person(question), bot], []), {
    tasks: [],
    missed: [question],
  });
  // Answered after all, or left behind for other things to talk about.
  for (const lines of [
    [person(question, true), bot],
    [person(question), bot, person("Never mind, thanks.", true), bot],
  ])
    assert.deepEqual(rules.followUps(lines, []), { tasks: [], missed: [] });
});
test("any request gets a name, and can be called off", () => {
  for (const [text, name] of [
    ["When does the next train to Rome leave?", "answer"],
    ["Check the calendar for Friday.", "answer"],
    ["Write a packing list for Lisbon.", "packing list for Lisbon"],
    ["Post in the team channel that Sam is late.", rules.errand],
  ])
    assert.equal(rules.calledIt(text), name, text);
  for (const text of [
    "Never mind that.",
    "Actually, cancel it.",
    "Stop looking.",
    "Forget about it.",
  ])
    assert(rules.callsOff(text, true), text);
  assert(rules.callsOff("Cancel that.", false));
  // Later on, a bare “never mind” is about the talk.
  assert(!rules.callsOff("Never mind.", false));
  for (const text of ["No.", "I forget things a lot.", "Don't you think so?"])
    assert(!rules.callsOff(text, true), text);
});
test("only a call with something in it is worth going over", () => {
  assert(
    !rules.saidMuch(["Hello? Are you still there?", "How's it going?", "Bye!"]),
  );
  assert(
    rules.saidMuch([
      "I'm thinking about moving to Lisbon.",
      "The rent there worries me a bit.",
      "Maybe I'll wait until spring then.",
    ]),
  );
});
