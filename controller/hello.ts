// A new bot speaks first, in its own words. It gets this instead of a message
// from the person, and nothing to act with.
export const task =
  "This chat is brand new and you speak first. Write one short, friendly hello, the way someone would text it, and ask what they want you to do. One or two short sentences. If your name or instructions say what you are for, let it show. Don’t list what you can do, don’t offer choices, and don’t mention the app or your model.";
// Only if its model can’t be reached, so the chat never starts with an error.
export const fallback = "Hi! What would you like help with?";
export const invitation = (person: string) =>
  `(You were just added. Say hello${person && " to " + person}.)`;
// What the person is called, or nothing if it could be anything but a name.
export const called = (value: unknown) =>
  typeof value === "string" &&
  value.length <= 40 &&
  !/[\p{Cc}\p{Cf}]/u.test(value)
    ? value.trim()
    : "";
export const isHello =
  "(r.restricted AND EXISTS(SELECT FROM events h WHERE h.run=r.id AND h.kind='spoken' AND h.value='hello'))";
