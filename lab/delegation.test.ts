import { test } from "node:test";
import assert from "node:assert/strict";
import { delegation } from "../controller/delegation.ts";
const bots = [
  { id: "main", name: "Chief of Staff" },
  { id: "scout", name: "AI Scout" },
  { id: "w", name: "Writer" },
  { id: "custom", name: "Writer codex" },
];
const parse = (s: string) => delegation(s, "main", bots);
test("owner can name bots in chat, in parallel or in order", () => {
  assert.deepEqual(
    parse(
      "Have Scout investigate our competitors and Writer prepare a positioning strategy based on the findings.",
    ),
    {
      steps: [
        { bot: "scout", text: "investigate our competitors", after: [] },
        {
          bot: "w",
          text: "prepare a positioning strategy based on the findings.",
          after: [0],
        },
      ],
    },
  );
  assert.deepEqual(
    parse(
      "Could you ask Scout to compare prices, and have Writer codex draft an outline, then ask Writer to review both?",
    ),
    {
      steps: [
        { bot: "scout", text: "compare prices", after: [] },
        { bot: "custom", text: "draft an outline", after: [] },
        { bot: "w", text: "review both?", after: [0, 1] },
      ],
    },
  );
  assert.deepEqual(parse("Ask Scout and Writer to suggest names"), {
    steps: [
      { bot: "scout", text: "suggest names", after: [] },
      { bot: "w", text: "suggest names", after: [] },
    ],
  });
  assert.deepEqual(parse("Delegate the outline to AI Scout"), {
    steps: [{ bot: "scout", text: "the outline", after: [] }],
  });
});
test("discussion, examples and negated instructions stay ordinary chat", () => {
  for (const t of [
    "What does Writer do?",
    "Can you explain how to ask Scout to help?",
    "Don't ask Scout to help",
    "/save Have Scout test it",
    "Have you seen Writer?",
    "Have Scout and Writer been busy?",
    "Tell me about Scout",
    "“Ask Writer to draft a note”",
  ])
    assert.equal(parse(t), undefined, t);
  for (const t of [
    "Ask Scout to /file unsafe",
    "Ask Scout to write a note, then have Missing do it",
    "Ask Missing to help",
  ])
    assert.ok(parse(t) && "error" in parse(t)!, t);
});
test("a bot that writes emails hears about people who aren’t bots", () => {
  const asked = (text: string, mails: boolean) =>
    delegation(text, "main", bots, mails);
  // Nobody is named here at all, whatever the bot can do.
  for (const mails of [false, true])
    for (const text of [
      "Write to Ana and to Leo",
      "Write to Ana and then to Leo",
      "Draft to Leo and then write to Ana",
      "Write an email to Ana and one to Leo",
    ])
      assert.equal(asked(text, mails), undefined, text);
  for (const text of [
    "Ask Ana to send me the invoice",
    "Can you tell Ana Ruiz to come at eight?",
    "Get Ana to call me",
  ]) {
    assert.equal(asked(text, true), undefined, text);
    assert.ok("error" in asked(text, false)!, text);
  }
  // Bots still get their work, and a plain hand-over still needs a bot.
  assert.deepEqual(asked("Ask Scout to write to Ana", true), {
    steps: [{ bot: "scout", text: "write to Ana", after: [] }],
  });
  for (const text of ["@Ana help", "Delegate the invoice to Ana"])
    assert.ok("error" in asked(text, true)!, text);
});
test("choose specialists for parallel work, then wait for both", () => {
  const team = [
    ...bots.slice(0, 3),
    { id: "editor", name: "Editor" },
    { id: "remote", name: "Writer", auth: "api-key" },
  ];
  const prompt = "Compare prices and write a note, then review both";
  assert.equal(delegation(prompt, "main", team), undefined);
  const plan = delegation("Use your team to " + prompt, "main", team);
  assert.deepEqual(plan, {
    steps: [
      { bot: "scout", text: "Compare prices", after: [] },
      { bot: "w", text: "write a note", after: [] },
      { bot: "editor", text: "review both", after: [0, 1] },
    ],
  });
  assert.deepEqual(
    delegation(prompt, "main", [
      { ...team[0], auto_team: true },
      ...team.slice(1),
    ]),
    plan,
  );
  assert.equal(
    delegation("Use your team to /save bad", "main", team)?.hasOwnProperty(
      "error",
    ),
    true,
  );
});
test("automatic routing skips private requests, quoted text and cloud coordinators", () => {
  const team = [{ ...bots[0], auto_team: true }, bots[1]];
  for (const text of [
    'Draft "compare and write a summary"',
    "Compare names then write a confidential brief",
    "Compare https://example.com and write a summary",
    "Review my notes then write the reply yourself",
    "Compare flights then write an email to Ana",
  ])
    assert.equal(delegation(text, "main", team), undefined);
  assert.equal(
    delegation("Compare phones then write a summary", "main", [
      { ...team[0], auth: "gemini" },
      bots[1],
    ]),
    undefined,
  );
});
test("ambiguous automatic handoffs stay with the owner", () => {
  const team = [{ ...bots[0], auto_team: true }, bots[1], bots[2]];
  assert.equal(
    delegation("Compare flights and calculate costs", "main", team),
    undefined,
  );
  assert.equal(
    delegation("Compare flights and write an update", "main", [
      ...team,
      { id: "w2", name: "Writer" },
    ]),
    undefined,
  );
  assert.deepEqual(delegation("Ask Scout to compare flights", "main", team), {
    steps: [{ bot: "scout", text: "compare flights", after: [] }],
  });
});
test("An explicit independent review waits for previous work and cannot review itself", () => {
  const plan = parse(
    "Ask Writer to draft a note and Scout independently review the note.",
  );
  assert.ok(plan && "steps" in plan);
  assert.deepEqual(plan.steps[1].after, [0]);
  assert.equal(plan.steps[1].bot, "scout");
  const same = parse(
    "Ask Writer to draft a note and Writer independently review the note.",
  );
  assert.ok(same && "error" in same);
});
test("polite requests route parallel tasks and wait for prior work", () => {
  const roster = [
    { ...bots[0], auto_team: true },
    bots[1],
    bots[2],
    { id: "editor", name: "Editor" },
  ];
  for (const intro of ["Could you please ", "Split this across my team: "]) {
    const plan = delegation(
      intro +
        "research destinations, in parallel draft a packing list, after that proofread both",
      "main",
      roster,
    );
    assert.ok(plan && "steps" in plan);
    assert.deepEqual(
      plan.steps.map((step) => [step.bot, step.after]),
      [
        ["scout", []],
        ["w", []],
        ["editor", [0, 1]],
      ],
    );
  }
  for (const text of [
    "Please compare flights and write the private memo",
    "Compare prices and write password=example",
    "Please compare and don’t share the results",
  ])
    assert.equal(delegation(text, "main", roster), undefined);
});
