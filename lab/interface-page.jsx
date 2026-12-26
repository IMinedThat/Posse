import { Children, isValidElement, useState } from "react";
import { createRoot } from "react-dom/client";
import { AccountsPage } from "../ui/accounts.tsx";
import { AnswerInfo } from "../ui/answer-info.tsx";
import { Documents, SentFiles } from "../ui/attachment.tsx";
import { Preferences } from "../ui/bots.tsx";
import { BotIdentity } from "../ui/bot-settings.tsx";
import { Call, useVoiceTyping } from "../ui/call.tsx";
import { ClientAccess } from "../ui/client-access.tsx";
import { PairedDevices } from "../ui/computer-devices.tsx";
import { Divider } from "../ui/chat.tsx";
import { Computer } from "../ui/computer.tsx";
import { ConnectedApps } from "../ui/connected-apps.tsx";
import { BotShelf } from "../ui/market-bot.tsx";
import { MailRulesMenu } from "../ui/mail-rules-menu.tsx";
import { paint } from "../ui/find.ts";
import { placeIn } from "../ui/mail-place.ts";
import { useOptions } from "../ui/settings.tsx";
import { Workspace } from "../ui/main.tsx";

const bot = "main",
  name = "River",
  bots = { main: { name } };
const noop = () => {};
const files = [{ id: "doc", name: "notes.txt" }];
const versions = [{ body: "text", version: 1, created: "2025-01-01" }];
const state = { accounts: [], grants: [] };
let connected = true;
const waits = [];
window.requests = [];
window.hold = (op) => waits.push({ op, ...Promise.withResolvers() });
window.release = (status = 200) => waits.shift().resolve(status);
window.fetch = async (url, init) => {
  const request = typeof init?.body === "string" ? JSON.parse(init.body) : {};
  const op = url.startsWith("/voice?")
    ? "voice"
    : url.startsWith("/upload?")
      ? "upload"
      : request.op;
  requests.push(op);
  if (document.querySelector("meta[name=local-controller]") && op !== "upload")
    return new Promise(() => {});
  const wait = waits.find((w) => w.op === op && !w.started);
  if (wait) wait.started = true;
  const status = wait ? await wait.promise : op === "start" ? 201 : 200;
  if (op === "disconnect" && status === 200) connected = false;
  const answers = {
    get: { encoded: window.picture },
    accounts: { keys: {} },
    list: {
      files,
      items: [],
      skills: [],
      memory: "",
      facts: [],
      suggestions: [],
      usage: [],
      contacts: [{ id: "two", name: "Bay" }],
      mac: [],
      services: [{ id: "google", name: "Google", connected }],
    },
    history: { versions },
    edit: { versions },
    state: { ...state, lines: [], jobs: [] },
    dashboard: state,
    issue: { token: "sample" },
    mailRules: { name, drafting: true },
    frame: { mode: "manual", generation: "one" },
    selection: { mode: "manual", generation: "one", value: "x" },
    route: { talk: "none", ready: true },
    voice: { text: "hello" },
    upload: { ...files[0], body: "text", extracted: true },
  };
  return Response.json(answers[op] ?? {}, { status });
};

// Drive the real sentence detector without touching a microphone.
window.tracks = [];
Object.defineProperty(navigator, "mediaDevices", {
  value: {
    async getUserMedia() {
      const track = {
        stop() {
          this.stopped = true;
        },
      };
      tracks.push(track);
      await window.opening;
      return { getAudioTracks: () => [track], getTracks: () => [track] };
    },
  },
});
window.AudioContext = class {
  sampleRate = 16000;
  async resume() {}
  async close() {}
  createMediaStreamSource() {
    return this;
  }
  connect() {}
  disconnect() {}
  createScriptProcessor() {
    window.tap = this;
    return this;
  }
};
window.speak = (pause = false) => {
  for (const data of [
    new Float32Array(4000).fill(0.1),
    ...(pause ? [new Float32Array(16000)] : []),
  ])
    tap.onaudioprocess?.({ inputBuffer: { getChannelData: () => data } });
};
localStorage.setItem("posse.call-routes", '["none|||"]');
Object.assign(window, { paint, placeIn });

function Identity() {
  const [saved, set] = useState({ name, instructions: "", revision: 1 });
  const [draft, edit] = useState();
  return (
    <BotIdentity
      saved={saved}
      draft={draft}
      edit={edit}
      portrait={noop}
      save={async (value) => {
        set({
          ...value,
          name: value.name.trim(),
          instructions: value.instructions.trim(),
          revision: 2,
        });
        return true;
      }}
    />
  );
}
function Voice({ owner }) {
  const [text, add] = useState("");
  const typing = useVoiceTyping(owner, (words) => add((old) => old + words));
  return (
    <button aria-pressed={typing.on} onClick={typing.toggle}>
      Record{text}
    </button>
  );
}

// Inspect only the composer and its enclosing chat. No app root or controller.
function* elements(tree) {
  for (const el of Children.toArray(tree)) {
    if (!isValidElement(el)) continue;
    yield el;
    yield* elements(el.props.children);
  }
}
window.posts = [];
window.chat = (conversation, muted) => {
  if (conversation === "main") window.muted = muted;
  return {
    conversation,
    name,
    messages: [],
    online: true,
    notify: noop,
    post: async (...args) => {
      posts.push(args);
      return true;
    },
    muted,
  };
};
function Composer({ ids = ["main"], until = 0 }) {
  const prefs = useOptions();
  const tree = Workspace({
    prefs: {
      ...prefs,
      options: { ...prefs.options, snoozedUntil: { main: until } },
    },
    directory: {
      bots: ids.map((id) => ({ id, name, avatar: 1, private_display: true })),
    },
    refresh: noop,
  });
  const nodes = [...elements(tree)];
  const form = nodes.find((n) => n.props.className === "composer");
  const article = nodes.find((n) => n.type === "article" && n.props.onScroll);
  const attach = nodes.find(
    (n) =>
      n.type === "button" &&
      Children.toArray(n.props.children).includes("Attach files"),
  );
  return (
    <div data-chat={article?.key} data-muted={window.muted}>
      {form}
      {attach}
    </div>
  );
}

const root = createRoot(document.querySelector("#root"));
window.show = (which, props = {}) =>
  root.render(
    {
      accounts: <AccountsPage bot={bot} />,
      info: <AnswerInfo bot={bot} id="one" />,
      documents: <Documents bot={bot} />,
      sent: (
        <article style={{ height: 400, flex: "none" }}>
          {props.files?.map((file) => (
            <p className="mine" key={file.id} style={{ height: 240 }}>
              <SentFiles bot={props.bot ?? bot} files={[file]} />
            </p>
          ))}
        </article>
      ),
      facts: <Preferences bot={bot} mode="Memory" />,
      identity: <Identity />,
      client: <ClientAccess bot={bot} generation={1} />,
      apps: <ConnectedApps initial={bot} bots={bots} selected="all" />,
      skills: (
        <BotShelf bot={bot} bots={bots} plugins={[]} loaded changed={noop} />
      ),
      rules: <MailRulesMenu bot={bot} step={{ ask: "one" }} recipients={[]} />,
      devices: (
        <PairedDevices
          api={async ({ request }) => {
            requests.push(request.op);
            if (request.op === "invite" && window.refuse) throw Error();
            return { devices: [] };
          }}
        />
      ),
      divider: (
        <main>
          <Divider />
          <aside className="details" />
        </main>
      ),
      computer: (
        <Computer
          conversation={bot}
          remaining={props.remaining}
          addToChat={(value) => (window.quote = value)}
        />
      ),
      voice: <Voice owner={props.owner ?? bot} />,
      call: (
        <Call
          bot={bot}
          name={name}
          face={<span />}
          slot={document.querySelector("#slot")}
          talking={noop}
          forms={() => false}
          {...props}
        />
      ),
      composer: <Composer {...props} />,
    }[which],
  );
