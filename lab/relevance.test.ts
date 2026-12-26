import assert from "node:assert/strict";
import test from "node:test";
import { alike, relevant } from "../controller/relevance.ts";

const facts = (...notes: string[]) =>
  notes.map((note, i) => ({ id: "f" + i, note }));
const chosen = (
  prompt: string,
  list: { id: string; note: string }[],
  most = 4,
) =>
  relevant(prompt, list, most).map(
    (p) => list.find((f) => f.id === p.id)!.note,
  );

test("everyday words don't push out the fact a message is about", () => {
  const list = facts(
    "I would like you to always tell me what you have done",
    "What I want with this week is some quiet time",
    "You should give me what they have when they have it",
    "They will take what we have with them",
    "Ana is allergic to nuts",
  );
  const got = chosen("What should I have for dinner with Ana this week?", list);
  assert.equal(got[0], "Ana is allergic to nuts");
});

test("short names, codes and plurals count", () => {
  const list = facts(
    "Reports go out on Fridays",
    "The VAT number is on the letterhead",
    "Invoice reminders go to Sam",
    "Room Q3 is the small one",
    "Other",
    "Another",
  );
  assert.equal(chosen("Which VAT rate applies?", list)[0], list[1].note);
  assert.equal(chosen("Chase the overdue invoices", list)[0], list[2].note);
  assert.equal(chosen("Book Q3", list)[0], list[3].note);
});

test("a rare word outweighs one that many facts share", () => {
  const list = facts(
    "Posts for the garden client are short",
    "Emails to the garden client are formal",
    "The garden client pays monthly",
    "Orchid orders need two weeks",
  );
  assert.equal(
    chosen("Orchid plans for the garden client", list, 1)[0],
    list[2 + 1].note,
  );
});

test("recent facts only fill what is left, and nothing goes over the limit", () => {
  const list = facts(
    "a1",
    "b2",
    "c3",
    "d4",
    "e5",
    "Kites need wind",
    "Kites are red",
  );
  const got = relevant("Where are the kites?", list, 4);
  assert.deepEqual(
    got.map((p) => p.matches > 0),
    [true, true, false, false],
  );
  const many = facts(...Array.from({ length: 20 }, (_, i) => "Kite " + i));
  assert.equal(relevant("kites", many, 10).length, 10);
  assert.equal(relevant("nothing shared", many, 10).length, 4);
  assert.deepEqual(relevant("kites", [], 4), []);
});

test("a fact about the same subject comes along without a shared word", () => {
  const list = facts(
    "Has a red car",
    "Works from home",
    "Plays chess",
    "Likes jazz",
    "Is allergic to peanuts",
    "Prefers an aisle seat",
  );
  assert.equal(chosen("What could I cook tonight?", list)[0], list[4].note);
  assert.equal(chosen("Find a flight to Oslo", list)[0], list[5].note);
  // The count is only of shared words, because a person can read it.
  assert.equal(relevant("What could I cook?", list, 1)[0].matches, 0);
  // A shared word still says more than the subject.
  const food = facts("Eats lunch at noon", "The Fern menu has soup");
  assert.equal(chosen("Dinner at Fern?", food, 1)[0], food[1].note);
  assert.equal(
    chosen("Cafe in Lisboa", facts("Other", "Loves the Café Nove"), 1)[0],
    "Loves the Café Nove",
  );
});
test("the same work in other words is noticed", () => {
  const task = "Research the fastest ferry to Ibiza";
  assert.ok(alike(task, "Find the fastest ferry to Ibiza for the person"));
  for (const other of [
    "Research the cheapest ferry to Palma",
    "Research hotels in Ibiza",
    "Write a poem",
    "",
  ])
    assert.ok(!alike(task, other), other);
  assert.ok(!alike("Dishwashers under 60 cm", "Dishwashers under 45 cm"));
});
