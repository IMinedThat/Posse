import { test } from "node:test";
import assert from "node:assert/strict";
import { computerIntent } from "../ui/intent.ts";
import {
  destinations,
  allowed,
  personal,
} from "../controller/desktop-agent.ts";
test("computer suggestions in ordinary chat", () => {
  for (const text of [
    "Open Chrome",
    "Click Pricing",
    'Open the editor and type "Hi"',
    "What is on the screen?",
    "Compare https://example.com and https://example.org",
    "Scroll down",
    "Go back",
  ])
    assert.ok(computerIntent(text), text);
  for (const text of [
    "How do I open Chrome?",
    "Explain open source",
    "Write a poem",
    "Do not click that",
    "Is this open source?",
  ])
    assert.ok(!computerIntent(text), text);
});
test("browser targets are user URLs without embedded credentials", () => {
  assert.deepEqual(
    destinations("Compare https://example.com/p?q=1 and http://example.org."),
    ["https://example.com/p?q=1", "http://example.org/"],
  );
  assert.throws(() => destinations("https://a:b@example.com"));
  assert.deepEqual(destinations("file:///etc/hosts javascript:alert(1)"), []);
  assert.ok(allowed("Pricing"));
  for (const text of [
    "Buy now",
    "Sign in",
    "Delete account",
    "Send",
    "Check out",
    "Post",
    "Donate",
  ])
    assert.ok(!allowed(text), text);
  for (const text of ["Password", "Card number", "Security code", "PIN"])
    assert.ok(personal(text), text);
  for (const text of ["Subject", "Search", "Opinion", "Zip code"])
    assert.ok(!personal(text), text);
});
test("owner workflow respects quoted text and bounds", async () => {
  const { workflow } = await import("../controller/desktop-agent.ts");
  assert.deepEqual(
    workflow('Open editor and type "A then click B" then open calculator'),
    ['Open editor and type "A then click B"', "open calculator"],
  );
  assert.throws(() =>
    workflow(Array(6).fill("open calculator").join(" then ")),
  );
});
