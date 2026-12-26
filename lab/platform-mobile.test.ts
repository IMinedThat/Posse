import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { transformSync } from "esbuild";
import { delivery } from "../mobile/expo/outbox.ts";

// Render the actual handlers with inert native controls, a manual poll clock
// and in-memory secure storage. No Expo installation or device is needed.
const { code } = transformSync(readFileSync("mobile/expo/App.tsx", "utf8"), {
  loader: "tsx",
  format: "cjs",
});
const origin = "https://workspace.test";
const feed = {
  generation: 1,
  identityRevision: 1,
  pushEnabled: true,
  review: { id: "review", ticket: 1, body: "private review" },
  turns: [
    { id: "last", prompt: "private prompt", status: "done", reply: "ok" },
  ],
};
const settle = () => new Promise<void>((done) => setImmediate(done));
function delay() {
  let resume!: () => void;
  const wait = new Promise<void>((resolve) => {
    resume = resolve;
  });
  return { wait, resume };
}

async function phone(
  store = new Map([
    [
      "session",
      JSON.stringify({ origin, conversation: "main", token: "first" }),
    ],
  ]),
) {
  const values: any[] = [];
  let index = 0;
  let refresh!: () => Promise<void>;
  const events: string[] = [];
  let polling = false;
  const controls = {
    sendStatus: 200,
    pushStatus: 200,
    cursor: Promise.resolve(),
    read: Promise.resolve(),
    decision: Promise.resolve(),
  };
  const react = {
    createElement: (type: string, props: any, ...children: any[]) => ({
      type,
      props,
      children,
    }),
    useState(initial: unknown) {
      const i = index++;
      if (!(i in values)) values[i] = initial;
      return [
        values[i],
        (value: unknown) => {
          values[i] = value;
        },
      ];
    },
    useRef(initial: unknown) {
      return (values[index++] ??= { current: initial });
    },
    useEffect(effect: () => void, deps: unknown[]) {
      const i = index++;
      if (!values[i] || deps.some((v, j) => values[i].deps[j] !== v)) {
        values[i]?.cleanup?.();
        values[i] = { deps, cleanup: effect() };
      }
    },
  };
  const listen = () => ({ remove() {} });
  const modules: Record<string, unknown> = {
    "./outbox": { delivery },
    react,
    "react-native": {
      Alert: {
        alert: (_: string, body: string, options: any[]) =>
          options.find((o) => o.text === "Enable").onPress(),
      },
      useColorScheme: () => "light",
      Platform: { OS: "ios" },
      AppState: { currentState: "active", addEventListener: listen },
      TextInput: "input",
      Pressable: "button",
    },
    "expo-crypto": { randomUUID: () => "message" },
    "expo-secure-store": {
      getItemAsync: async (key: string) => store.get(key),
      setItemAsync: async (key: string, value: string) => {
        if (key === "cursor") await controls.cursor;
        store.set(key, value);
      },
      deleteItemAsync: async (key: string) => store.delete(key),
    },
    "expo-notifications": {
      getExpoPushTokenAsync: async () => ({ data: "mock" }),
      setNotificationHandler() {},
      addNotificationResponseReceivedListener: listen,
      requestPermissionsAsync: async () => ({ granted: true }),
    },
    "expo-task-manager": {
      defineTask() {},
      isTaskRegisteredAsync: async () => polling,
    },
    "expo-background-task": {
      registerTaskAsync: async () => {
        polling = true;
        events.push("poll");
      },
      unregisterTaskAsync: async () => {
        polling = false;
        events.push("unpoll");
      },
    },
  };
  const fetch = async (url: string, init: any) => {
    const body = JSON.parse(init.body);
    let status = 200;
    let data: object = {};
    if (url.endsWith("/pair"))
      data = { conversation: "scout", token: "second" };
    else if (body.op === "push") {
      events.push(body.pushToken === null ? "disable" : "push");
      status = controls.pushStatus;
    } else if (body.op) {
      await controls.decision;
    } else if (body.id) {
      events.push(
        "send " + url.split("=")[1] + " " + init.headers.authorization,
      );
      status = controls.sendStatus;
    } else {
      events.push("read");
      await controls.read;
      data = feed;
    }
    return { ok: status === 200, status, json: async () => data };
  };
  const App = Function(
    "require",
    "module",
    "fetch",
    "process",
    "setInterval",
    "clearInterval",
    code + "\nreturn module.exports.default;",
  )(
    (name: string) => modules[name],
    {},
    fetch,
    {
      env: { EXPO_PUBLIC_WORKSPACE: origin, EXPO_PUBLIC_PROJECT_ID: "project" },
    },
    (fn: typeof refresh) => {
      refresh = fn;
    },
    () => {},
  );
  function render() {
    index = 0;
    const buttons = new Map<string, any>();
    let input: any;
    function visit(node: any): string {
      if (Array.isArray(node)) return node.map(visit).join("");
      if (!node?.children) return String(node ?? "");
      const label = visit(node.children);
      if (node.type === "button") buttons.set(label, node.props);
      if (node.type === "input") input = node.props;
      return label;
    }
    const text = visit(App());
    return { text, input, buttons };
  }
  async function press(label: string) {
    const button = render().buttons.get(label);
    assert.ok(button && !button.disabled, label);
    await button.onPress();
    render();
    await settle();
  }
  async function enter(value: string, label = "Send") {
    render().input.onChangeText(value);
    await press(label);
  }
  render();
  await settle();
  render();
  await settle();
  return {
    render,
    press,
    enter,
    store,
    events,
    controls,
    refresh: () => refresh(),
  };
}

test("a read-only rejection preserves the draft without retrying after restart", async () => {
  const p = await phone();
  await p.enter("draft");
  p.controls.sendStatus = 403;
  await p.refresh();
  p.controls.sendStatus = 200;
  await p.refresh();
  assert.equal(p.events.filter((x) => x.startsWith("send")).length, 1);
  assert.match(p.render().text, /read.only/i);
  const reopened = await phone(p.store);
  assert.ok(!reopened.events.some((x) => x.startsWith("send")));
  const button = [...reopened.render().buttons.keys()].find((label) =>
    label.includes("Return to draft"),
  );
  assert.ok(button);
  await reopened.press(button);
  assert.equal(reopened.render().input.value, "draft");
  await reopened.press("Send");
  await reopened.refresh();
  assert.ok(reopened.events.includes("send main Bearer first"));
});

for (const step of ["decision", "read"] as const) {
  test("disconnect discards a late file " + step, async () => {
    const p = await phone();
    const pending = delay();
    p.controls[step] = pending.wait;
    const decision = p.press("Save once");
    await settle();
    p.events.length = 0;
    await p.press("Disconnect");
    pending.resume();
    await decision;
    await settle();
    assert.doesNotMatch(p.render().text, /private/);
    assert.ok(!p.events.includes("read"));
  });
}

test("an old cursor write cannot send a new pairing's message", async () => {
  const p = await phone();
  const cursor = delay();
  p.controls.cursor = cursor.wait;
  const old = p.refresh();
  await settle();
  await p.press("Disconnect");
  p.controls.cursor = Promise.resolve();
  await p.enter("code", "Pair");
  await p.enter("new message");
  cursor.resume();
  await old;
  await p.refresh();
  assert.deepEqual(
    p.events.filter((x) => x.startsWith("send")),
    ["send scout Bearer second"],
  );
});

test("restoring an outbox for another conversation never delivers it", async () => {
  const p = await phone();
  await p.enter("private message");
  p.store.set(
    "session",
    JSON.stringify({ origin, conversation: "scout", token: "second" }),
  );
  const other = await phone(p.store);
  assert.ok(!other.events.some((x) => x.startsWith("send")));
  assert.doesNotMatch(other.render().text, /private message/);
});

test("background polling requires push deregistration to succeed first", async () => {
  const p = await phone();
  p.events.length = 0;
  p.controls.pushStatus = 409;
  await p.press("Background alerts");
  assert.deepEqual(p.events, ["disable"]);
  p.controls.pushStatus = 200;
  await p.press("Background alerts");
  assert.deepEqual(p.events, ["disable", "disable", "poll"]);
  await p.press("Push notifications");
  assert.deepEqual(p.events.slice(-2), ["unpoll", "push"]);
});

test("a temporary failure retries for the original chat after restart", async () => {
  const p = await phone();
  await p.enter("retry this");
  p.controls.sendStatus = 409;
  await p.refresh();
  const resumed = await phone(p.store);
  assert.ok(resumed.events.includes("send main Bearer first"));
  assert.ok(!p.store.has("outbox"));
});

test("old outbox entries without a destination become editable drafts", async () => {
  const p = await phone();
  await p.enter("check before sending");
  const item = JSON.parse(p.store.get("outbox")!);
  delete item.conversation;
  p.store.set("outbox", JSON.stringify(item));
  const resumed = await phone(p.store);
  assert.ok(!resumed.events.some((x) => x.startsWith("send")));
  assert.equal(resumed.render().input.value, "check before sending");
});

test("revoked pairing clears the queued message and private feed", async () => {
  const p = await phone();
  await p.enter("queued");
  p.controls.sendStatus = 401;
  await p.refresh();
  assert.equal(p.store.size, 0);
  assert.doesNotMatch(p.render().text, /private|queued/);
  assert.match(p.render().text, /Pair again/);
});
