import test from "node:test";
import assert from "node:assert/strict";
import { official } from "../controller/official.ts";
import { endpoint } from "../controller/remote.ts";
import { encode, fieldsFor, ready, tidy } from "../controller/tool-form.ts";

test("every service in the library has a safe address and one way in", () => {
  assert.equal(new Set(official.map((e) => e.url)).size, official.length);
  assert.equal(new Set(official.map((e) => e.name)).size, official.length);
  for (const entry of official) {
    assert.equal(endpoint(entry.url).href, entry.url);
    if (entry.account) {
      assert.equal(new URL(entry.account.issuer).protocol, "https:");
      assert.ok(!entry.tool, entry.name + " is chosen after signing in");
      // Ask for less wherever the service allows it.
      if (/write/.test(entry.account.scope)) assert.ok(entry.account.note);
    } else assert.ok(entry.tool && entry.ask, entry.name);
  }
});
test("guided boxes belong to the exact service and tool", () => {
  for (const { url, tool, ask } of official) {
    if (!tool) continue;
    assert.equal(fieldsFor({ url, tool })?.length, Object.keys(ask!).length);
    assert.equal(fieldsFor({ url: url + ".example.org", tool }), undefined);
    assert.equal(fieldsFor({ url, tool: tool + "x" }), undefined);
  }
});
test("a flight search is written the way the service reads it", () => {
  const item = { url: "https://mcp.kiwi.com/", tool: "search-flight" };
  const fields = fieldsFor(item)!;
  const trip = {
    flyFrom: " Lisbon ",
    flyTo: "Rome",
    departureDate: "2027-02-05",
  };
  assert.ok(!ready(fields, { flyFrom: "Lisbon" }));
  assert.ok(ready(fields, trip));
  assert.deepEqual(JSON.parse(encode(item, fields, trip)), {
    currency: "USD",
    flyFrom: "Lisbon",
    flyTo: "Rome",
    departureDate: "05/02/2027",
  });
  const leg = {
    route: ["LIS", "FCO"],
    departureTime: "2027-02-05T10:00:00",
    arrivalTime: "2027-02-05T14:05:00",
    stops: 0,
    segments: [{ carrierName: "Sample Air" }],
  };
  assert.equal(
    tidy(
      item.url,
      JSON.stringify({
        query: "Lisbon → Rome",
        itineraries: [
          { priceFormatted: "46 USD", outbound: leg, bookingUrl: "https://k" },
        ],
      }),
    ),
    "Lisbon → Rome\n\n46 USD\nLIS → FCO, 2027-02-05 10:00 to 2027-02-05 14:05, direct, Sample Air\nhttps://k",
  );
  assert.equal(tidy(item.url, "plain words"), "plain words");
});
test("other tools get boxes from what they accept, or stay as JSON", () => {
  const item = {
    url: "https://tools.example.org/mcp",
    tool: "find",
    inputs: {
      type: "object",
      required: ["query"],
      properties: {
        maxResults: { type: "integer" },
        query: { type: "string", description: "Words to find. More detail." },
        sort_by: { anyOf: [{ enum: ["new", "old"] }, { type: "null" }] },
        since: { type: "string", format: "date" },
        tags: { type: "array", items: { type: "string" } },
        archived: { type: ["boolean", "null"] },
        filter: { type: "object" },
      },
    },
  };
  const fields = fieldsFor(item)!;
  assert.deepEqual(
    fields.map((f) => [f.label, f.kind, f.required]),
    [
      ["Query", "text", true],
      ["Max results", "number", false],
      ["Sort by", "choice", false],
      ["Since", "day", false],
      ["Tags", "list", false],
      ["Archived", "check", false],
    ],
  );
  assert.equal(fields[0].hint, "Words to find.");
  assert.deepEqual(
    JSON.parse(
      encode(item, fields, {
        query: "x",
        maxResults: "3",
        tags: "a, b,",
        archived: "yes",
        sort_by: "",
      }),
    ),
    { query: "x", maxResults: 3, tags: ["a", "b"], archived: true },
  );
  // A needed input that has no simple box can't be guessed.
  assert.equal(
    fieldsFor({ ...item, inputs: { ...item.inputs, required: ["filter"] } }),
    undefined,
  );
  assert.equal(fieldsFor({ ...item, inputs: { type: "object" } }), undefined);
  assert.deepEqual(
    fieldsFor({ ...item, inputs: { type: "object", properties: {} } }),
    [],
  );
});
