import { AppApproval, ApprovalElsewhere } from "./connected-apps.tsx";
import { standalone } from "../controller/local-first.ts";
import { dependencies, requirements } from "../controller/procedure-check.ts";
import { Call, useVoiceTyping } from "./call.tsx";
import { Dictation } from "./dictation.tsx";
import { canListen } from "./voice.ts";
import { Folder } from "./folder.tsx";
import { Receipts } from "./receipts.tsx";
import { Transcript } from "./transcript.tsx";
import { Customize, chatStyle, useChatLooks } from "./chat-look.tsx";
import { ProfileReview } from "./profile-review.tsx";
import { UpdateReady } from "./updates.tsx";
import { profileChange } from "../controller/preset.ts";
import { ClientAccess } from "./client-access.tsx";
import { DeleteReview } from "./deletion.tsx";
import { Welcome } from "./welcome.tsx";
import { MemoryCard, memoryCommand } from "./chat-command.tsx";
import { Threads, SideChat, useSideChat } from "./threads.tsx";
import { Followups } from "./followups.tsx";
import { inputs, procedure, findSkills } from "./procedure.ts";
import { TaskInputs, Teach, Skills, emptySkill, type Skill } from "./teach.tsx";
import {
  teachingRequest,
  propose,
  createSpecialist,
} from "../controller/actions.ts";
import {
  ScheduleNote,
  ManageSchedule,
  routineCommand,
  ScheduleChat,
  pending,
  type Pending,
  type ScheduleReceipt,
} from "./schedule-chat.tsx";
import { Palette, swatches } from "./palette.tsx";
import { repeat } from "./repeat.ts";
import { unless } from "./thread.ts";
import { usePlacement } from "./placement.tsx";
import {
  BotMenu,
  menuTrigger,
  MarketplaceIcon,
  type Anchor,
} from "./bot-menu.tsx";
import {
  Divider,
  RosterGroup,
  UnreadJump,
  MessageField,
  Quote,
  save as remember,
  saved,
  usePhone,
} from "./chat.tsx";
import { describe, feeling, planFor, presence, teamwork } from "./presence.ts";
import { ActivityPane, type Decision } from "./activity.tsx";
import { useReading } from "./reading.ts";
import { Dialog } from "./dialog.tsx";
import { BotIdentity, PageRow } from "./bot-settings.tsx";
import { VoicePicker } from "./voice-picker.tsx";
import {
  command,
  levelName,
  ModelMark,
  ModelPicker,
  ModelPopover,
} from "./model-picker.tsx";
import { voiceLabel } from "./speech.ts";
import { ScreenTile, ScreenToggle, useDockRoom, useScreen } from "./screen.tsx";
import { Documents, useAttachment } from "./attachment.tsx";
import { Appearance } from "./appearance.tsx";
import {
  SettingsMenu,
  Templates,
  templates,
  useOptions,
  type Template,
} from "./settings.tsx";
import {
  useTaskCounts,
  usePins,
  HistoryButton,
  TaskInbox,
  type Task,
} from "./tasks.tsx";
import { Discussion, useRooms, CreateRoom } from "./rooms.tsx";
import { UsersRound } from "lucide-react";
import {
  api,
  modelName,
  modelOf,
  type Roster,
  NewBot,
  Preferences,
} from "./bots.tsx";
import type { Inactive } from "./bots.tsx";
import { EmptyRoster, PutAway, putAway } from "./put-away.tsx";
import { native } from "./alerts.ts";
import { Notifications, useNews, withdraw } from "./notifications.tsx";
import { Work, Sandbox, useTeams } from "./workspace.tsx";
import { Editor, Devices, Companion, type Schedule } from "./routines.tsx";
import { ConnectionIssues, Integrations, ToolTurn } from "./integrations.tsx";
import { delegation } from "../controller/delegation.ts";
import { onPlan } from "../controller/providers.ts";
import { computerIntent } from "./intent.ts";
import { Computer } from "./computer.tsx";
import {
  AvatarStyle,
  Face,
  colorOf,
  colors,
  portraitIds,
  PortraitPicker,
  savedPortrait,
  circle,
  droplet,
} from "./avatar.tsx";
import {
  useEffect,
  useRef,
  useState,
  useLayoutEffect,
  type CSSProperties,
} from "react";
import { createRoot } from "react-dom/client";
import {
  ArrowDown,
  ArrowUp,
  CornerUpLeft,
  Star,
  Pin,
  PanelLeft,
  PanelRight,
  Maximize2,
  Paperclip,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronsLeft,
  ChevronsRight,
  Clock3,
  CalendarDays,
  FileText,
  Film,
  ChevronRight,
  AudioLines,
  Ellipsis,
  Phone,
  Mic,
  Plus,
  Search,
  Settings,
  Upload,
  X,
  Play,
  Monitor,
  Terminal,
  MessageSquare,
  Globe,
  Plug,
  Copy,
} from "lucide-react";
import { bubbleColor } from "./contrast.ts";
import "./style.css";
import "./window.css";
import "./settings.css";
import "./workflows.css";
import "./desktop.css";
import "./pickers.css";
import {
  type Identity,
  live,
  useChat,
  ChatTime,
  Conversation,
  preparingFollowUp,
  freshFrom,
  type Fresh,
} from "./live.tsx";

const bots = [
  ["Chief of Staff", "", "Your morning briefing is ready.", "9:14 AM"],
  ["Reel Edit", "Video making", "Draft only — waiting for your OK.", "3:58 PM"],
  ["Shorts", "Video making", "Both exports are ready.", "2:57 PM"],
  ["Video desk", "Group chats", "Chief of Staff: Ready for review.", "4:03 PM"],
  [
    "Content factory",
    "Group chats",
    "Shorts: Two more clips to cut.",
    "3:00 PM",
  ],
  [
    "Content desk",
    "Group chats",
    "Chief of Staff: Updated the outline.",
    "12:41 PM",
  ],
  ["AI Scout", "News", "Three new releases this week.", "9:45 AM"],
  ["News", "News", "I pulled the latest headlines.", "8:11 AM"],
  ["SEO", "Marketing", "Search traffic is up this week.", "Yesterday"],
  ["Outreach", "Marketing", "Six introductions drafted.", "Yesterday"],
];
function Clip({ short = false }) {
  const [playing, set] = useState(false),
    [t, tick] = useState(0);
  const duration = short ? 41 : 50;
  useEffect(() => {
    if (!playing) return;
    const timer = setInterval(() => tick((v) => (v + 1) % duration), 1000);
    return () => clearInterval(timer);
  }, [playing]);
  return (
    <button
      aria-label={playing ? "Pause preview" : "Play preview"}
      className="clip"
      onClick={() => set(!playing)}
    >
      <strong>
        {
          [
            "AI agents that work.",
            "One shared computer.",
            "Your own team.",
            "You’re in control.",
          ][Math.floor(t / 3) % 4]
        }
      </strong>
      {!playing && <Play fill="white" />}
      <small>0:{String(duration - t).padStart(2, "0")}</small>
    </button>
  );
}
function Screen() {
  return (
    <div className="wall">
      <div>
        <Globe />
        <Monitor />
        <Terminal />
      </div>
    </div>
  );
}
const plugins = [
  "Gmail",
  "Google Calendar",
  "Google Drive",
  "Granola",
  "Notion",
  "Slack",
  "GitHub",
  "OpenAI Docs",
];
type Routine = { name: string; note: string; time: string; active: boolean };
const blank = { name: "", note: "", time: "08:00", active: true };
const initialRoutines: Record<number, Routine[]> = {
  0: [
    {
      name: "Morning brief",
      note: "Summarize overnight work from each bot.",
      time: "07:00",
      active: true,
    },
  ],
  1: [
    {
      name: "Review new footage",
      note: "Check the upload folder for new footage.",
      time: "09:00",
      active: true,
    },
    {
      name: "Caption check",
      note: "Review captions on every new export.",
      time: "14:30",
      active: false,
    },
    {
      name: "Evening recap",
      note: "Summarize all drafts waiting for review.",
      time: "18:00",
      active: true,
    },
  ],
};
function hero(id: number, color?: string | null) {
  return (
    <div className="hero-portrait">
      <Face id={id} color={color} animated />
    </div>
  );
}
function portraits(
  selected: number,
  update: (value: number) => void,
  color?: string | null,
  tint?: (v: string | null) => void,
  brief?: boolean,
) {
  return (
    <>
      <PortraitPicker selected={selected} update={update} color={color} />
      {tint && <Palette color={color} change={tint} brief={brief} />}
    </>
  );
}
// A different look each time, and one no other bot has while any is left.
function surprise(taken: number[], preferred: number) {
  const pick = <T,>(from: T[]) => from[Math.floor(Math.random() * from.length)];
  const ours = portraitIds.filter((n) => n < 10 || n >= 16);
  const free = ours.filter((n) => !taken.includes(n));
  return {
    avatar:
      preferred === circle || preferred === droplet
        ? preferred
        : pick(free.length ? free : ours),
    color: pick(Object.values(swatches).slice(2)),
  };
}
// Phrases that start something other than a plain message.
const namesTask =
  /^(?:please )?(?:run|use) (?:my |the )?(?:taught |saved )?task (.{1,80})[.!]?$/i;
const connectable = dependencies.map((name) => name.toLowerCase()).join("|");
const namesTool = new RegExp(
  "^(?:hey[, ]+)?(?:please )?(?:use|run) (?:this |that |a |the |my )?(?:tool|connector|" +
    connectable +
    ")\\b",
  "i",
);
const namesConnection = new RegExp(
  "^(?:hey[, ]+)?(?:please )?(?:connect(?: me to| to)?|install|add integration|use) (?:my )?(" +
    connectable +
    ")\\b",
  "i",
);
const namesLesson = /^teach (?:a task|you)\b/i;
function App() {
  const prefs = useOptions();
  return (
    <AvatarStyle.Provider value={prefs.options.roundAvatar}>
      <Workspace prefs={prefs} />
    </AvatarStyle.Provider>
  );
}

function Workspace({ prefs }: { prefs: ReturnType<typeof useOptions> }) {
  const [template, preset] = useState<Template>();
  const [browse, setBrowse] = useState("Plugins");
  const [marketDetail, detail] = useState(false);

  const [now, setNow] = useState(Date.now);
  const snoozed = Object.entries(prefs.options.snoozedUntil).filter(
    ([, until]) => until > now,
  );
  const nextWake = Math.min(...snoozed.map(([, until]) => until));
  useEffect(() => {
    if (!Number.isFinite(nextWake)) return;
    const timer = setTimeout(
      () => setNow(Date.now()),
      Math.min(2147483647, Math.max(1, nextWake - Date.now())),
    );
    return () => clearTimeout(timer);
  }, [nextWake]);
  const muted = [...prefs.options.mutedBots, ...snoozed.map(([id]) => id)];
  function toggleMuted(id: string) {
    prefs.change({
      snoozedUntil: Object.fromEntries(snoozed.filter(([key]) => key !== id)),
      mutedBots: muted.includes(id)
        ? prefs.options.mutedBots.filter((k) => k !== id)
        : [...prefs.options.mutedBots, id],
    });
  }
  const [entries, update] = useState(bots),
    [selected, pick] = useState<string | number>(live ? "main" : 1),
    [query, filter] = useState(""),
    [nav, menu] = useState(false),
    [panel, setPanel] = useState(innerWidth > 900),
    [modal, setModal] = useState(""),
    [trail, setTrail] = useState<string[]>([]),
    [returned, setReturned] = useState(""),
    [settingsPage, goSettings] = useState("General"),
    [picking, pickAvatar] = useState(false),
    [quotes, setQuotes] = useState<Record<string, string>>({}),
    [drafts, setDrafts] = useState<Record<string, string>>({}),
    [history, set] = useState<Record<number, string[]>>({}),
    [editing, edit] = useState(false),
    [routines, save] = useState(initialRoutines),
    [index, selectRoutine] = useState(-1),
    [library, setLibrary] = useState(false),
    [voices, setVoices] = useState<Record<number, string>>({}),
    [grouping, groupBy] = useState(() => {
      try {
        // "Engine" was a grouping before models replaced engines here.
        return localStorage.getItem("anybot.grouping") === "All bots"
          ? "All bots"
          : "Custom groups";
      } catch {
        return "Custom groups";
      }
    }),
    [routine, change] = useState(blank),
    [access, grant] = useState(["1Gmail", "1Google Drive", "1Slack"]),
    [term, search] = useState(""),
    [tab, tabs] = useState("Plugins"),
    [control, take] = useState<number[]>([]),
    [newName, nameBot] = useState("");
  const phone = usePhone();
  const rooms = useRooms(live);
  const { counts: taskCounts, read: markRead } = useTaskCounts(
    live,
    modal === "Search chats",
  );
  const [directory, refresh] = useState<Roster>({
    bots: [],
  });
  const id =
    typeof selected === "number"
      ? selected
      : Math.max(
          0,
          directory.bots.findIndex((b) => b.id === selected),
        );
  const botKey = live ? (directory.bots[id]?.id ?? "") : "";
  const draftKey = live ? botKey : String(selected);
  const featured = !live || !!directory.featured;
  const primary = directory.bots[0]?.id;
  const occupied = rooms.rooms.find((r) => r.active.includes(botKey));
  // The bot on a voice call, which goes on while other chats are open.
  const [calling, call] = useState(""),
    [callSlot, placeCall] = useState<HTMLElement | null>(null);
  const nameOf = (bot: string) =>
    directory.bots.find((b) => b.id === bot)?.name;
  const chief = useChat(
    directory.bots.some((b) => b.id === "main") ? "main" : "",
    muted.includes("main") || calling === "main",
    nameOf("main"),
  );
  const scout = useChat(
    directory.bots.some((b) => b.id === "scout") ? "scout" : "",
    muted.includes("scout") || calling === "scout",
    nameOf("scout"),
  );
  const custom = useChat(
    ["main", "scout"].includes(botKey) ? "" : botKey,
    muted.includes(botKey) || calling === botKey,
    nameOf(botKey),
  );
  useNews(taskCounts, ["main", "scout", botKey], muted, nameOf);
  const chat = botKey === "main" ? chief : botKey === "scout" ? scout : custom;
  const [viewer, setViewer] = useState<{ bot: string; shared: boolean }>(),
    [starting, startingNow] = useState(false),
    // Whether this Mac can turn speech into text by itself.
    [listens, hears] = useState(false),
    // The last bot made here, which opens its own conversation.
    [greeting, greet] = useState(""),
    // The same bot while its row still draws the eye.
    [newest, arrive] = useState(""),
    [problem, problemText] = useState("");
  const [approval, approve] = useState<{
    generation?: number;
    revision?: number;
    text: string;
    bot?: string;
  }>();
  const rosterVersion = useRef(0);
  const load = async () => {
    const version = ++rosterVersion.current;
    try {
      const next: Roster = await api("bots", "main", { op: "list" });
      if (version !== rosterVersion.current) return;
      refresh(unless(next));
      setOffline(false);
    } catch {
      setOffline(true);
      /* Keep the last successful roster during reconnects. */
    }
  };
  useEffect(() => {
    if (live && directory.revision !== undefined && selected !== botKey) {
      pick(botKey);
      // These belong to the workspace, not to the bot that went away.
      if (![putAway, "Settings"].includes(modal)) show("");
    }
  }, [selected, botKey]);
  useEffect(() => {
    if (!live) return;
    void load();
    return repeat(load, 3000);
  }, [id, chat.engine, chat.identity?.revision, chat.generation]);
  const activeChat = (i: number) =>
    directory.bots[i]?.id === "main"
      ? chief
      : directory.bots[i]?.id === "scout"
        ? scout
        : i === id
          ? custom
          : undefined;
  const list = live
    ? directory.bots.map((bot, i) => [
        activeChat(i)?.identity?.name ?? bot.name,
        bot.category,
        "Ready",
        "",
      ])
    : entries;
  const avatar = (i: number) =>
    live
      ? (activeChat(i)?.identity?.avatar ?? directory.bots[i]?.avatar ?? 0)
      : i;
  const localId = (id: string) => directory.workspace + "." + id;
  const looks = useChatLooks(
    live ? directory.bots.map((b) => localId(b.id)) : [],
  );
  const tintFor = (i: number) =>
    activeChat(i)?.identity
      ? activeChat(i)?.identity?.color
      : directory.bots[i]?.color;
  // Unsaved details stay with their bot, like message drafts.
  const [profiles, editProfiles] = useState<
    Record<string, Identity | undefined>
  >({});
  const identity = profiles[botKey];
  const setIdentity = (value?: Identity) =>
    editProfiles((prev) => ({ ...prev, [botKey]: value }));
  const [name, , summary, time] = list[id] ?? ["", "", "", ""],
    manual = control.includes(id);
  const connected = live;
  const [scheduled, noteSchedule] = useState<ScheduleReceipt>();
  const [changeRequest, requestChange] = useState("");
  const [plans, setPlans] = useState<Record<string, Pending | undefined>>({});
  const planForBot = plans[botKey];
  const [trial, rehearse] = useState<{
    bot: string;
    skill: Skill;
    steps: string[];
  }>();
  const [lesson, setLesson] = useState<Skill>();
  const beforeRecording = useRef<Skill | undefined>(undefined);
  const [observing, setObserving] = useState(false);
  // Its own surface, so a settings dialog or an attachment never ends a live
  // session. Another conversation does.
  const viewing = viewer?.bot === botKey && !rooms.active ? viewer : undefined;
  useEffect(() => {
    if (viewing) return;
    setViewer(undefined);
    expand(undefined);
    rehearse(undefined);
  }, [!viewing]);
  // Teaching and dry runs need the whole viewer, so they start expanded.
  const [expanded, expand] = useState<boolean>();
  const roomy = useDockRoom();
  const docked =
    !!viewing && live && roomy && !(expanded ?? (observing || !!trial));
  const covered = !!modal || (!!viewing && !docked);
  const threadScope =
    directory.workspace && botKey ? "anybot.side." + localId(botKey) + "." : "";
  const [side, setSide] = useSideChat(botKey, threadScope);
  const [lookup, findIntegration] = useState("");
  type Review = {
    id: string;
    conversation: string;
    source: string;
    revision: string | null;
    generation: number;
    identity_revision: number;
    expires: string;
  };
  const [review, setReview] = useState<Review>();
  const toolReview =
    review?.conversation === botKey &&
    review.generation === chat.generation &&
    review.identity_revision === chat.identity?.revision
      ? review
      : undefined;
  const toolSeq = useRef(0);
  async function toolAction(op: string, fields: object = {}) {
    const n = ++toolSeq.current;
    try {
      const data = await api("tool-review", botKey, {
        op,
        id: toolReview?.id,
        previous: toolReview?.revision,
        generation: chat.generation,
        identityRevision: chat.identity?.revision,
        ...fields,
      });
      if (n !== toolSeq.current) return;
      if (op === "start" && data.localClock) {
        const { id, source, target, revision, generation, identity_revision } =
          data.review;
        await api("tool-turn", botKey, {
          id,
          review: id,
          text: source,
          integration: target,
          revision,
          generation,
          identityRevision: identity_revision,
          approved: true,
        });
        if (n !== toolSeq.current) return;
        setReview(undefined);
      } else setReview(data.review);
      if (op === "start") {
        setDrafts((prev) =>
          prev[draftKey] === draft ? { ...prev, [draftKey]: "" } : prev,
        );
        place.latest();
      }
    } catch {
      if (n === toolSeq.current && op !== "pending") {
        window.dispatchEvent(
          new CustomEvent("desktop-download", {
            detail: "Review the current tool request before continuing.",
          }),
        );
        void toolAction("pending");
      }
    }
  }
  useEffect(() => {
    if (connected && botKey && chat.online) void toolAction("pending");
    return () => {
      toolSeq.current++;
    };
  }, [
    botKey,
    connected,
    chat.generation,
    chat.identity?.revision,
    chat.online,
  ]);
  useEffect(() => {
    if (!toolReview) return;
    const t = setTimeout(
      () => {
        setReview(undefined);
        void toolAction("pending");
      },
      Math.max(1000, Date.parse(toolReview.expires) - Date.now() + 100),
    );
    return () => clearTimeout(t);
  }, [toolReview]);
  const [queued, refreshQueue] = useState(0);
  const [queuing, waitQueue] = useState(false);
  const [revision, bump] = useState(0);
  useEffect(() => {
    requestChange("");
    setLesson(undefined);
    setObserving(false);
  }, [botKey]);
  const lessonTiming = useRef<ReturnType<typeof propose>>(undefined);
  function teach(s: Skill, timing?: ReturnType<typeof propose>) {
    lessonTiming.current = timing;
    setLesson(s);
    show("Teach a task");
  }
  const [preview, setPreview] = useState<{
    bot: string;
    skill: Skill;
    replace?: string;
  }>();
  const currentBot = useRef(botKey);
  currentBot.current = botKey;
  function prepareSkill(skill: Skill) {
    if (inputs(skill.steps).length || requirements(skill.steps).length) {
      setPreview({ bot: botKey, skill });
      show("Task inputs");
      return;
    }
    insertSkill(procedure(skill, new Map())!);
  }
  function insertSkill(s: string) {
    type([draft, s].filter(Boolean).join("\n"));
    show("");
    composer.current?.focus();
  }
  const scheduleSerial = useRef(0);
  function refreshPlan() {
    if (!connected || !botKey) return;
    const seq = ++scheduleSerial.current;
    void api("routines", botKey, { op: "pending" })
      .then(({ draft }) => {
        if (seq === scheduleSerial.current)
          setPlans((prev) => ({ ...prev, [botKey]: draft }));
      })
      .catch(() => {});
  }
  useEffect(refreshPlan, [
    botKey,
    connected,
    chat.generation,
    chat.identity?.revision,
    chat.online,
    // A bot can offer a schedule with its answer.
    chat.busy,
  ]);
  function updatePlan(next?: Pending, source?: string) {
    const seq = ++scheduleSerial.current;
    void api("routines", botKey, {
      op: next ? "draft" : "discard",
      previous: planForBot?.id,
      proposal: next,
    })
      .then((response) => {
        if (seq !== scheduleSerial.current) return;
        setPlans((prev) => ({ ...prev, [botKey]: response.draft ?? next }));
        if (source)
          setDrafts((prev) =>
            prev[botKey] === source ? { ...prev, [botKey]: "" } : prev,
          );
        place.latest();
      })
      .catch(() => {
        if (seq === scheduleSerial.current) {
          refreshPlan();
          window.dispatchEvent(
            new CustomEvent("desktop-download", {
              detail:
                "Schedule changed or unavailable. Check this conversation before trying again.",
            }),
          );
        }
      });
  }
  // Beside the chat, Activity shows the change at once. On a small screen it
  // would cover the answer, so the receipt links there instead.
  function receiptFor(
    source: string,
    done: Pick<ScheduleReceipt, "text" | "run" | "previous">,
  ) {
    noteSchedule({ bot: botKey, after: chat.last?.id, source, ...done });
    bump((x) => x + 1);
    setLibrary(false);
    if (innerWidth > 900 && !docked) open(true);
    place.latest();
  }
  function viewSchedule() {
    setLibrary(false);
    edit(false);
    open(true);
  }
  function cancelPlan() {
    if (planForBot) updatePlan();
  }
  const [initialPrompt, seedRoutine] = useState("");
  const [schedule, setSchedule] = useState<Schedule>();
  useEffect(() => {
    if (live) void canListen().then(hears);
  }, []);
  const caller = directory.bots.findIndex((b) => b.id === calling);
  // A bot that was put away can't stay on a call.
  if (calling && directory.revision !== undefined && caller < 0) call("");
  const dictation = useVoiceTyping(botKey, (words) =>
    type([draft.trimEnd(), words].filter(Boolean).join(" ")),
  );
  const nativeTools = ["codex", "hermes"].includes(chat.engine ?? "");
  const answering =
    chat.unavailable && !chat.local
      ? "Connect a model"
      : modelOf({
          auth: chat.auth,
          remote_model: chat.remote,
          auto_model: chat.identity?.auto_model,
          model: chat.model,
        });
  const [voice, hearVoice] = useState("");
  // The name of the chosen voice, for the row that opens its page.
  useEffect(() => {
    if (modal !== "Bot settings" || !botKey) return;
    let gone = false;
    void voiceLabel(botKey).then((x) => !gone && hearVoice(x));
    return () => {
      gone = true;
    };
  }, [modal, botKey]);
  const picker = (done: () => void) => (
    <ModelPicker
      key={botKey}
      bot={botKey}
      name={name}
      now={{
        auth: chat.auth,
        remote: chat.remote,
        effort: chat.effort,
        cyber: chat.cyber,
        model: chat.model,
        auto: chat.identity?.auto_model,
        economy: chat.identity?.economy,
        options: chat.options,
        generation: chat.generation,
        revision: chat.identity?.revision,
        files: chat.files?.enabled,
      }}
      busy={!chat.online || !!chat.busy || chat.sending}
      local={(id) => chat.post("model", id)}
      refresh={() => void chat.discover()}
      accounts={openAccounts}
      done={done}
    />
  );
  const [deleting, confirmDelete] = useState("");
  const draft = drafts[draftKey] ?? "";
  const quote = quotes[draftKey] ?? "";
  const storageKey =
    directory.workspace && botKey ? "anybot.draft." + localId(botKey) : "";
  useEffect(() => {
    if (!storageKey || drafts[draftKey] !== undefined) return;
    try {
      const cached = localStorage.getItem(storageKey);
      if (cached)
        setDrafts((prev) => ({
          ...prev,
          [draftKey]: prev[draftKey] ?? cached,
        }));
    } catch {}
  }, [storageKey]);
  const lastDrafts = useRef<Record<string, string>>({});
  useEffect(() => {
    if (!directory.workspace) return;
    for (const [key, value] of Object.entries(drafts)) {
      if (lastDrafts.current[key] === value) continue;
      const name = "anybot.draft." + localId(key);
      try {
        if (value) localStorage.setItem(name, value);
        else localStorage.removeItem(name);
      } catch {}
    }
    lastDrafts.current = drafts;
  }, [drafts, directory.workspace]);
  const attachment = useAttachment(botKey, !chat.remote);
  const fileInput = useRef<HTMLInputElement>(null);
  const context = quote;
  const quoted = context
    ? "> " + context.replaceAll("\n", "\n> ") + "\n\n"
    : "";
  const outgoing =
    quoted + (draft.trim() || !attachment.file ? draft : attachment.caption);
  function type(value: string) {
    setDrafts((previous) => ({ ...previous, [draftKey]: value }));
  }
  const items = routines[id] ?? [];
  const store = (next: Routine[]) => save({ ...routines, [id]: next });
  const startRoutine = (i = -1) => {
    seedRoutine("");
    setSchedule(undefined);
    selectRoutine(i);
    change(items[i] ?? blank);
    edit(true);
    setLibrary(false);
  };
  const [destination, locate] = useState("");
  const end = useRef<HTMLDivElement>(null);
  const profileRef = useRef<HTMLDivElement>(null);
  const scrollPositions = useRef(new Map<string, number>());
  const paneKey = botKey + (library ? "/library" : "/activity");
  useLayoutEffect(() => {
    const pane = profileRef.current;
    if (!pane) return;
    const saved = scrollPositions.current.get(paneKey);
    pane.scrollTop = saved ?? 0;
    if (!saved) return;
    // Activity rows arrive asynchronously when returning from an editor.
    const observer = new MutationObserver(() => {
      pane.scrollTop = saved;
      if (pane.scrollTop >= saved - 1) observer.disconnect();
    });
    observer.observe(pane, { childList: true, subtree: true });
    const release = () => observer.disconnect();
    pane.addEventListener("wheel", release);
    pane.addEventListener("touchstart", release);
    const timer = setTimeout(release, 1200);
    return () => {
      clearTimeout(timer);
      release();
      pane.removeEventListener("wheel", release);
      pane.removeEventListener("touchstart", release);
    };
  }, [paneKey, editing, panel, rooms.active?.id]);
  const teams = useTeams(
    connected && chat.online ? botKey : "",
    chat.last?.id + ":" + chat.last?.status + ":" + revision,
  );
  const teamWork = {
    ...teams,
    bots: directory.bots,
    face: (key: string) => {
      const i = directory.bots.findIndex((b) => b.id === key);
      return i < 0 ? null : (
        <Face
          photo={looks.all[localId(key)]?.photo}
          id={avatar(i)}
          color={tintFor(i)}
        />
      );
    },
    jump: (bot: string, run: string) => {
      const index = directory.bots.findIndex((b) => b.id === bot);
      if (bot === botKey) return reveal(run);
      if (index < 0) return;
      choose(index);
      place.depart(bot);
      locate(run);
    },
  };
  const place = useReading(end, draftKey, {
    group: !!rooms.active,
    hold: !!destination,
  });
  const older = useRef<{ earlier: () => void }>(null);
  function visitTurn(run: string) {
    place.depart(draftKey);
    locate(run);
  }
  // Leaves a way back to where the person was reading.
  function reveal(run: string) {
    visitTurn(run);
    if (innerWidth <= 900) open(false);
  }
  const { pinnedBots, unreadBots } = prefs.options;
  const choose = (i: number, key = directory.bots[i]?.id) => {
    if (live && unreadBots.includes(key))
      prefs.change({ unreadBots: unreadBots.filter((b) => b !== key) });
    locate("");
    place.forget();
    rooms.leave();
    pick(live ? key : i);
    setLibrary(false);
    search("");
    menu(false);
    edit(false);
    confirmDelete("");
    show("");
    if (innerWidth <= 900) open(false);
  };
  // A page opened from another page can return to it, and to the same row.
  function show(page: string, from: string[] = []) {
    if (page === "Settings") goSettings("General");
    if (page === "Bot settings") pickAvatar(false);
    setReturned("");
    setTrail(from);
    setModal(page);
  }
  const drill = (page: string) => show(page, [...trail, modal]);
  function back() {
    setReturned(modal);
    setTrail(trail.slice(0, -1));
    setModal(trail.at(-1) ?? "");
  }
  const leave = () => (trail.length ? back() : close());
  // Next to the button that was pressed, or as a page where there is no room.
  const [modelFrom, pickModel] = useState<HTMLElement>();
  const modelClosed = useRef(0);
  const openModel = (e?: { currentTarget: EventTarget | null }) => {
    if (Date.now() - modelClosed.current < 250) return;
    if (e?.currentTarget instanceof HTMLElement && innerWidth > 640)
      pickModel(e.currentTarget);
    else show("Model", ["Bot settings"]);
  };
  const openAccounts = () => {
    pickModel(undefined);
    show("Settings", modal ? [...trail, modal] : []);
    goSettings("Accounts");
  };
  function watch(shared: boolean) {
    show("");
    setViewer({ bot: botKey, shared });
    requestAnimationFrame(() => {
      if (!document.activeElement?.getClientRects().length)
        document.querySelector<HTMLElement>(".screen-toggle")?.focus();
    });
  }
  function closeViewer() {
    setViewer(undefined);
    if (observing) {
      setObserving(false);
      show("Teach a task");
    }
  }
  // Details and the docked computer share one place beside the chat.
  function open(visible: boolean) {
    setPanel(visible);
    if (visible) setViewer(undefined);
  }
  // In a narrow window the details would cover the chat. They step aside, and
  // come back with the room if that is why they left.
  const stepped = useRef(false),
    showing = useRef(panel);
  showing.current = panel;
  useEffect(() => {
    const narrow = matchMedia("(max-width: 900px)");
    const change = () => {
      const was = showing.current;
      setPanel(narrow.matches ? false : was || stepped.current);
      stepped.current = narrow.matches && was;
    };
    narrow.addEventListener("change", change);
    return () => narrow.removeEventListener("change", change);
  }, []);
  const close = () => {
    if (starting) return;
    confirmDelete("");
    show("");
    search("");
  };
  async function visitTask(item: Task) {
    if (item.room) {
      const group =
        rooms.rooms.find((r) => r.id === item.room) ??
        (await rooms.refresh())?.find((r) => r.id === item.room);
      if (!group) throw Error("This group is no longer available.");
      rooms.enter(group);
      menu(false);
      close();
      if (innerWidth <= 900) open(false);
    } else {
      let i = directory.bots.findIndex((b) => b.id === item.conversation);
      if (i < 0) {
        const roster: Roster = await api("bots", "main", { op: "list" });
        i = roster.bots.findIndex((b) => b.id === item.conversation);
        if (i < 0) throw Error("This bot is no longer available.");
        refresh(roster);
      }
      choose(i, item.conversation);
      place.depart(item.conversation);
    }
    filter("");
    locate(item.id);
  }
  useEffect(() => {
    if (!destination) return;
    const mark = () => {
      const el = document.getElementById("turn-" + destination);
      if (!el) return false;
      el.focus({ preventScroll: true });
      el.scrollIntoView({ block: "center" });
      el.classList.add("task-focus");
      return true;
    };
    const observer = new MutationObserver(() => {
      if (mark()) observer.disconnect();
    });
    if (!mark())
      observer.observe(document.querySelector("main")!, {
        subtree: true,
        childList: true,
      });
    const timer = setTimeout(() => locate(""), 4500);
    return () => {
      observer.disconnect();
      clearTimeout(timer);
      document
        .getElementById("turn-" + destination)
        ?.classList.remove("task-focus");
    };
  }, [destination]);
  const composer = useRef<HTMLTextAreaElement>(null);
  const [visible, visibility] = useState(!document.hidden);
  const alerts = ([chief, scout, custom] as const).flatMap((bot, i) => {
    const target =
      i === 2
        ? id
        : directory.bots.findIndex(
            (b) => b.id === (i === 0 ? "main" : "scout"),
          );
    if (target < 0) return [];
    return !muted.includes(directory.bots[target]?.id) &&
      bot.alert &&
      (target !== id || !!rooms.active || !visible)
      ? [{ target, bot }]
      : [];
  });
  // The number on the Dock icon: every bot with something to read or decide,
  // not only the chats this window follows live.
  const news = new Set([
    ...alerts.map(({ target }) => directory.bots[target].id),
    ...[
      ...(taskCounts?.updated ?? []),
      ...Object.keys(taskCounts?.approvals ?? {}),
    ].filter(
      (bot) =>
        !muted.includes(bot) &&
        directory.bots.some((b) => b.id === bot) &&
        (bot !== botKey || !!rooms.active || !visible),
    ),
  ]).size;
  // The transient banner shouldn't cover Activity for the lifetime of an unread message.
  const banner = JSON.stringify(
    alerts.map(({ target, bot }) => [target, bot.alert, bot.last?.id]),
  );
  const [expiredBanner, expireBanner] = useState("");
  const [readingBanner, readBanner] = useState(false);
  useEffect(() => {
    if (!alerts.length || covered) {
      readBanner(false);
      if (!alerts.length) expireBanner("");
      return;
    }
    if (!visible || covered || readingBanner) return;
    const timeout = setTimeout(() => expireBanner(banner), 6000);
    return () => clearTimeout(timeout);
  }, [banner, visible, covered, readingBanner]);
  useEffect(() => {
    if (!live) return;
    if (visible && connected && !rooms.active && chat.alert) {
      chat.notify("");
      withdraw(botKey);
    }
    document.title = news ? "(" + news + ") Posse" : "Posse";
  }, [news, visible, id, chat.alert, rooms.active?.id]);
  useEffect(() => {
    function changed() {
      visibility(!document.hidden);
    }
    function shortcut(e: KeyboardEvent) {
      if (
        !live ||
        covered ||
        e.isComposing ||
        e.repeat ||
        !(e.metaKey || e.ctrlKey) ||
        e.altKey
      )
        return;
      if (e.shiftKey) {
        const chip = document.querySelector<HTMLElement>(".model-chip");
        if (e.key.toLowerCase() !== "m" || !chip) return;
        e.preventDefault();
        chip.click();
        return;
      }
      if (!["1", "2", "/", ",", "k"].includes(e.key)) return;
      e.preventDefault();
      if (e.key === "k") {
        show("Search chats");
        return;
      }
      if (document.querySelector(".discussion") && e.key === ",") {
        open(true);
        return;
      }
      if (e.key === ",") {
        show("Bot settings");
        return;
      }
      if (e.key !== "/" && directory.bots[Number(e.key) - 1])
        choose(Number(e.key) - 1);
      document
        .querySelector<HTMLTextAreaElement>(".composer textarea")
        ?.focus();
    }
    document.addEventListener("visibilitychange", changed);
    window.addEventListener("keydown", shortcut);
    // Someone clicked a Mac notification.
    function called(e: Event) {
      const bot = (e as CustomEvent).detail;
      const at = directory.bots.findIndex((b) => b.id === bot);
      if (at >= 0) choose(at);
    }
    window.addEventListener("posse-open", called);
    return () => {
      window.removeEventListener("posse-open", called);
      document.removeEventListener("visibilitychange", changed);
      window.removeEventListener("keydown", shortcut);
    };
  }, [directory, covered]);
  const [notice, setNotice] = useState("");
  useEffect(() => {
    let timer: number;
    function download(event: Event) {
      setNotice((event as CustomEvent<string>).detail);
      clearTimeout(timer);
      timer = window.setTimeout(() => setNotice(""), 3200);
    }
    window.addEventListener("desktop-download", download);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("desktop-download", download);
    };
  }, []);
  // The open chat is read as far as it has arrived, so its dot and any failure
  // stay cleared after leaving it.
  const read =
    live && visible && !rooms.active && chat.online ? chat.settled : 0;
  useEffect(() => {
    if (read) void markRead(botKey, read);
  }, [botKey, read, markRead]);
  // What arrived since this chat was last open sits under a line.
  const opened = live && visible && !rooms.active && chat.online ? botKey : "";
  const [unseen, divide] = useState<Fresh>();
  useEffect(() => {
    const since = opened && Number(saved("seen." + opened));
    if (opened) divide(since ? freshFrom(chat.messages, since) : undefined);
  }, [opened]);
  useEffect(() => {
    if (read) remember("seen." + botKey, String(read));
  }, [botKey, read]);
  const [searching, toggleSearch] = useState(false);
  const [noteDrafts, writeNote] = useState<Record<string, string>>({});
  const noteDraft = noteDrafts[botKey] ?? "";
  const [searchBot, scopeSearch] = useState("");
  const screen = useScreen(
    connected && directory.bots[id]?.private_display ? botKey : "",
    chat.online,
    !visible || !!modal || !!viewing || !prefs.options.previews,
    panel ? 3000 : 9000,
  );
  const decisions: Decision[] =
    chat.last?.status === "review"
      ? [
          {
            id: chat.last.id,
            title: "Review needed",
            detail: chat.last.ticket
              ? "Create a text file"
              : "Save a note to Library",
          },
        ]
      : [];
  // One identity is enough before the first message.
  const fresh = connected && chat.online && !chat.messages.length;
  const pins = usePins(botKey, modal === "Search chats", chat.last?.id);
  const displayName = prefs.options.displayName.trim();
  // A bot that was just made speaks first, as soon as something can answer.
  const opening =
    greeting === botKey && fresh && !chat.unavailable && !directory.welcome;
  useEffect(() => {
    if (opening)
      void api("bots", botKey, { op: "hello", person: displayName }).catch(() =>
        greet(""),
      );
  }, [opening, botKey]);
  const starters = templates
    .filter(
      (t) => !list.some(([n]) => n.toLowerCase() === t.name.toLowerCase()),
    )
    .slice(0, 3);

  useEffect(() => {
    if (modal !== "Search chats") scopeSearch("");
    if (modal !== "Marketplace") {
      findIntegration("");
      setBrowse("Plugins");
      detail(false);
    }
    if (modal !== "New bot") preset(undefined);
  }, [modal]);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented && !e.isComposing) {
        if (document.querySelector(":popover-open")) return;
        if (modal) {
          leave();
          return;
        }
        if (viewing) {
          closeViewer();
          return;
        }
        if (nav) menu(false);
        else if (editing) edit(false);
        else if (panel) {
          open(false);
          document
            .querySelector<HTMLButtonElement>(".direct .chat-name")
            ?.focus({ preventScroll: true });
        }
      }
    };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [starting, nav, editing, panel, observing, modal, viewing]);
  function requestComputer(text: string) {
    approve({
      bot: botKey,
      text,
      generation: chat.generation,
      revision: chat.identity?.revision,
    });
    problemText("");
    show("Use computer");
  }
  async function allowComputer(shared: boolean) {
    if (!approval || approval.bot !== botKey || starting) return;
    startingNow(true);
    problemText("");
    try {
      const state = await api("computer", botKey, {
        op: shared ? "claim" : "state",
        shared,
      });
      if (state.mode !== "view") throw Error();
      await api("send", botKey, {
        id: crypto.randomUUID(),
        generation: approval.generation,
        identityRevision: approval.revision,
        text: approval.text,
        computer: { display: state.generation, shared, approved: true },
      });
      setDrafts((prev) =>
        prev[draftKey] === approval.text ? { ...prev, [draftKey]: "" } : prev,
      );
      close();
    } catch {
      problemText(
        "Check the Linux desktop and return control before trying again.",
      );
    } finally {
      startingNow(false);
    }
  }
  // Requests on a call that open a form, which only the chat can show.
  const needsChat = (text: string) =>
    !!(
      (memoryCommand(text)?.action ?? "remember") !== "remember" ||
      routineCommand(text) ||
      teachingRequest(text) ||
      profileChange(text) ||
      createSpecialist(text) ||
      [namesTask, namesConnection, namesLesson].some((x) =>
        x.test(text.trim()),
      ) ||
      // On a plan the bot looks things up by itself.
      (!onPlan(directory.bots[caller]?.auth) && namesTool.test(text.trim())) ||
      (directory.bots[caller]?.private_display && computerIntent(text))
    );
  const send = (text: string, replyOnly = false) => {
    // Links copied before the app was renamed still open.
    const link = /^(?:posse|anybot):message\/([0-9a-f-]{36})$/i.exec(
      text.trim(),
    );
    if (live && link && !context && !replyOnly) {
      const target = link[1];
      api("tasks", "main", { op: "locate", id: target })
        .then(visitTask)
        .then(() =>
          setDrafts((prev) =>
            prev[draftKey] === text ? { ...prev, [draftKey]: "" } : prev,
          ),
        )
        .catch(() =>
          window.dispatchEvent(
            new CustomEvent("desktop-download", {
              detail: "Message unavailable in this workspace.",
            }),
          ),
        );
      return;
    }
    if (
      connected &&
      // A message sent while a new bot says hello is answered right after.
      (chat.busy || opening) &&
      !occupied &&
      !chat.billed &&
      !context &&
      !attachment.file &&
      !planForBot &&
      chat.online &&
      !queuing &&
      !text.trim().startsWith("/") &&
      text.trim()
    ) {
      waitQueue(true);
      void api("followups", botKey, {
        op: "queue",
        id: crypto.randomUUID(),
        text,
        generation: chat.generation,
        revision: chat.identity?.revision,
      })
        .then(() => {
          refreshQueue((x) => x + 1);
          setDrafts((prev) =>
            prev[botKey] === text ? { ...prev, [botKey]: "" } : prev,
          );
        })
        .catch(() =>
          window.dispatchEvent(
            new CustomEvent("desktop-download", {
              detail: "Couldn’t queue this reply. Your draft is still here.",
            }),
          ),
        )
        .finally(() => waitQueue(false));
      return;
    }
    if (
      connected &&
      !context &&
      !attachment.file &&
      !replyOnly &&
      !occupied &&
      !chat.busy
    ) {
      if (
        toolReview &&
        /^(?:cancel|never ?mind|(?:don[’']t|do not) (?:run|do) (?:it|that))[.!]?$/i.test(
          text.trim(),
        )
      ) {
        void toolAction("cancel");
        type("");
        return;
      }
      if (
        planForBot &&
        /^(?:cancel|never ?mind|(?:don[’']t|do not) (?:run|do) (?:it|that))[.!]?$/i.test(
          text.trim(),
        )
      ) {
        cancelPlan();
        type("");
        return;
      }
      const demonstration = teachingRequest(text);
      if (demonstration) {
        teach(
          { ...emptySkill(), name: demonstration.name },
          demonstration.schedule,
        );
        type("");
        return;
      }
      const taught = namesTask.exec(text.trim());
      if (taught) {
        void api("skills", botKey, { op: "list" })
          .then(({ skills }: { skills: Skill[] }) => {
            const found = findSkills(skills, taught[1]);
            if (found.length !== 1) throw Error();
            const match = found[0];
            if (currentBot.current !== botKey) return;
            if (
              inputs(match.steps).length ||
              requirements(match.steps).length
            ) {
              setPreview({ bot: botKey, skill: match, replace: text });
              show("Task inputs");
              return;
            }
            setDrafts((prev) =>
              prev[botKey] === text
                ? { ...prev, [botKey]: procedure(match, new Map())! }
                : prev,
            );
          })
          .catch(() =>
            window.dispatchEvent(
              new CustomEvent("desktop-download", {
                detail: "Choose the task by name in Library.",
              }),
            ),
          );
        return;
      }
      const edit = profileChange(text);
      if (edit && chat.identity) {
        setIdentity({ ...chat.identity, ...edit });
        show("Bot settings");
        type("");
        return;
      }
      const specialist = createSpecialist(text);
      if (specialist) {
        preset(specialist);
        show("New bot");
        type("");
        return;
      }
      if (
        // With more than one sentence there is more to it than a fact, and a
        // plan's model can save the right part itself.
        (memoryCommand(text) &&
          !(
            onPlan(chat.auth) &&
            /^(?:hey[, ]+)?(?:please )?remember\b.*[.!?]\s+\S/is.test(
              text.trim(),
            )
          )) ||
        routineCommand(text)
      ) {
        cancelPlan();
        requestChange(text);
        type("");
        place.latest();

        return;
      }
      if (changeRequest) {
        requestChange("");
        if (/^cancel$/i.test(text.trim())) {
          type("");
          return;
        }
      }
      const spec = propose(text, planForBot);
      if (spec) {
        if (chat.billed) {
          window.dispatchEvent(
            new CustomEvent("desktop-download", {
              detail:
                "Scheduled tasks don’t run on an API key, because every run would be billed. Choose ChatGPT or Claude from the model menu.",
            }),
          );
          return;
        }
        const next = pending(spec, text);
        updatePlan(next, text);
        place.latest();
        return;
      }
      if (!chat.remote && namesTool.test(text)) {
        void toolAction("start", { source: text });
        return;
      }
      const connection = text.match(namesConnection);
      if (connection) {
        findIntegration(connection[1]);
        setBrowse("Plugins");
        show("Marketplace");
        return;
      }
      if (namesLesson.test(text)) {
        teach({
          ...emptySkill(),
          steps: text.replace(/^teach (?:a task|you)[: ]*/i, ""),
        });
        return;
      }
    }
    const plan =
      connected &&
      delegation(
        text,
        botKey,
        directory.bots.map((b) =>
          b.id === botKey ? { ...b, auto_team: chat.identity?.auto_team } : b,
        ),
      );
    if (plan && !chat.billed && !chat.busy && !occupied) {
      setLibrary(false);
      if (innerWidth > 900) setPanel(true);
    }

    if (
      !plan &&
      !replyOnly &&
      connected &&
      !chat.billed &&
      !chat.unavailable &&
      directory.bots[id]?.private_display &&
      !occupied &&
      !chat.busy &&
      !text.trim().startsWith("/") &&
      !text.startsWith("> ") &&
      computerIntent(text)
    ) {
      requestComputer(text);
      return;
    }
    if (!text.trim() || occupied) return;
    const preferLocal = !!(
      chat.remote &&
      !plan &&
      prefs.options.preferLocal &&
      !attachment.file?.length &&
      chat.options?.some((m) => m.installed) &&
      standalone(text)
    );
    if (connected) {
      if (chat.unavailable && !/^\/(save|file) /.test(text.trim())) return;
      if (!chat.busy && !chat.sending && chat.online && text.trim())
        void chat
          .post(
            "send",
            crypto.randomUUID(),
            text,
            undefined,
            undefined,
            // Connecting the service is the permission to send to it.
            !!chat.remote && !preferLocal && !plan,
            text === outgoing ? attachment.file?.map((f) => f.id) : undefined,
            preferLocal,
          )
          .then((ok) => {
            if (ok) {
              place.latest();
              if (attachment.file && text === outgoing) attachment.remove();
              if (quote && text === outgoing)
                setQuotes((previous) =>
                  previous[draftKey] === quote
                    ? { ...previous, [draftKey]: "" }
                    : previous,
                );
            }
            if (ok)
              setDrafts((previous) =>
                previous[draftKey] === text ||
                (text === outgoing && previous[draftKey] === draft)
                  ? { ...previous, [draftKey]: "" }
                  : previous,
              );
          });
      return;
    }
    if (text.trim()) {
      set({ ...history, [id]: [...(history[id] || []), text] });
      type("");
    }
  };
  const groupFor = (i: number) =>
    list[i][1] === "Group chats"
      ? "Group chats"
      : grouping === "All bots"
        ? "Bots"
        : list[i][1];
  const [section, manageSection] = useState<{
    name: string;
    revision?: number;
    ids: string[];
  }>();
  const isPinned = (i: number) =>
    live && pinnedBots.includes(directory.bots[i].id);
  const groups = [
    ...new Set(
      list.flatMap((_, i) =>
        (featured && i === 0) || isPinned(i) ? [] : [groupFor(i)],
      ),
    ),
  ];
  if (live && grouping === "Custom groups" && directory.folders) {
    groups.splice(
      0,
      groups.length,
      ...directory.folders.filter(
        (f) =>
          groups.includes(f) ||
          (!directory.bots.some((b) => b.category === f) && f !== "My bots"),
      ),
    );
  }
  const sections: (string | null)[] = list.some(
    (_, i) => (!featured || i > 0) && isPinned(i),
  )
    ? [null, ...groups]
    : groups;
  function changeGroupOrder(name: string, offset: number) {
    const order = [...groups],
      index = order.indexOf(name);
    if (index < 0 || index + offset < 0 || index + offset >= order.length)
      return;
    order.splice(index, 1);
    order.splice(index + offset, 0, name);
    const all = directory.folders?.map((f) =>
      groups.includes(f) ? order.shift()! : f,
    );
    void mutate("main", {
      op: "orderGroups",
      ids: all,
      category: name,
      revision: section?.revision,
    });
    close();
  }
  function updated(i: number) {
    const key = directory.bots[i]?.id;
    return (
      (live &&
        (unreadBots.includes(key) ||
          ((id !== i || !!rooms.active) &&
            taskCounts?.updated?.includes(key)))) ||
      undefined
    );
  }
  // One reading of each bot for its row, the title and the inspector.
  const plan = planFor(teams.teams, chat.last?.id);
  const stalled =
    plan &&
    teamwork(
      plan,
      (key) =>
        directory.bots.find((b) => b.id === key)?.name ?? "A removed bot",
    );
  function presenceOf(i: number) {
    const session = activeChat(i);
    const key = directory.bots[i]?.id;
    return presence({
      ...(session
        ? {
            // Looking over a finished call doesn't hold up the chat.
            turn:
              session.busy || preparingFollowUp(session.last)
                ? session.last
                : undefined,
            team: i === id && session.busy ? stalled : undefined,
          }
        : { status: taskCounts?.current?.[key] }),
      // The open chat shows the failure itself.
      failed: i === id && !rooms.active ? undefined : taskCounts?.failed?.[key],
      approval: !!taskCounts?.approvals?.[key],
      group: rooms.rooms.some((r) => r.active.includes(key)),
      online: session
        ? session.online || !session.messages.length
        : !taskCounts?.stale,
    });
  }
  // A bot in another chat that waits for an OK. One at a time.
  const asking = directory.bots.findIndex(
    (b, i) => taskCounts?.approvals?.[b.id] && (i !== id || !!rooms.active),
  );
  // Separates a finished reply from a stopped or failed one.
  function succeeded(i: number) {
    const session = activeChat(i);
    // A finished review can contain a failure or nothing at all.
    if (session?.last?.call) return false;
    return session
      ? ["done", "saved", "written"].includes(session.last?.status ?? "")
      : !!updated(i);
  }
  function sidebarStatus(i: number) {
    if (calling && directory.bots[i].id === calling) return "On a call";
    const state = presenceOf(i);
    if (state.label) return state.label;
    const session = activeChat(i);
    return (
      session?.last?.text ||
      session?.last?.prompt ||
      (!session && directory.bots[i].preview) ||
      "Start a conversation"
    );
  }
  // The open chat reports its own failure in words, so its face adds the rest.
  function feelingOf(i: number) {
    if (!live) return;
    const state = presenceOf(i);
    const ended = activeChat(i)?.last?.status ?? "";
    return (
      feeling(state) ??
      (!state.signal && ["error", "interrupted"].includes(ended)
        ? "stuck"
        : undefined)
    );
  }
  const current = live ? presenceOf(id) : undefined;
  const groupControl = (
    <label className="organize">
      Group by
      <select
        aria-label="Group by"
        value={grouping}
        onChange={(e) => {
          groupBy(e.target.value);
          try {
            localStorage.setItem("anybot.grouping", e.target.value);
          } catch {
            /* Keep the choice in memory. */
          }
        }}
      >
        {["Custom groups", "All bots"].map((option) => (
          <option key={option}>{option}</option>
        ))}
      </select>
    </label>
  );
  const panelTabs = (
    <div className="switcher">
      {["Activity", "Library"].map((label, i) => (
        <button
          key={label}
          aria-pressed={library === Boolean(i)}
          onClick={() => setLibrary(Boolean(i))}
        >
          {label}
        </button>
      ))}
    </div>
  );
  const [rail, setRail] = useState(() => saved("rail") === "true");
  function fold(next: boolean) {
    setRail(next);
    remember("rail", String(next));
  }
  const tint = bubbleColor(
    colorOf(avatar(id), tintFor(id), prefs.options.roundAvatar),
  );
  const [anchor, setAnchor] = useState<Anchor>();
  const menuIndex = directory.bots.findIndex((b) => b.id === anchor?.key);
  const [removing, remove] =
    useState<
      Pick<
        Roster["bots"][number],
        "id" | "generation" | "identity_revision" | "name"
      >
    >();
  const [offline, setOffline] = useState(false);
  const [undo, setUndo] = useState<{
    key: string;
    revision?: number;
    op: string;
  }>();
  useEffect(() => {
    if (!undo) return;
    const t = setTimeout(() => setUndo(undefined), 8000);
    return () => clearTimeout(t);
  }, [undo]);
  async function mutate(
    key: string,
    body: { op: string; [k: string]: unknown },
  ) {
    try {
      const next: Roster = await api("bots", key, body);
      rosterVersion.current++;
      refresh(next);
      setUndo(
        ["move", "trash", "pause", "archive"].includes(body.op)
          ? { key, revision: next.revision, op: body.op }
          : undefined,
      );
      return next;
    } catch (e) {
      window.dispatchEvent(
        new CustomEvent("desktop-download", { detail: (e as Error).message }),
      );
      void load();
      return;
    }
  }
  function move(source: string, target: string, after: boolean) {
    const from = directory.bots.find((b) => b.id === source),
      to = directory.bots.find((b) => b.id === target);
    if (!from || !to) return;
    void mutate(source, {
      op: "move",
      target,
      after,
      group: grouping === "Custom groups",
      revision: directory.revision,
    });
  }
  const placement = usePlacement(move, async (key, category) => {
    await mutate(key, {
      op: "move",
      folder: category,
      revision: directory.revision,
    });
  });
  function changeState(
    b: NonNullable<typeof removing>,
    op: string,
    stop?: string,
  ) {
    return mutate(b.id, {
      op,
      stop,
      generation: b.generation,
      revision: b.identity_revision,
      layout: directory.revision,
    });
  }
  const awayFace = (b: Inactive) => (
    <Face
      photo={looks.all[localId(b.id)]?.photo}
      id={b.avatar ?? 0}
      color={b.color}
    />
  );
  // The bot opens where its chat was left.
  async function bringBack(b: Inactive) {
    startingNow(true);
    if (await changeState(b, "restore")) {
      pick(b.id);
      show("");
    }
    startingNow(false);
  }
  const [removeError, setRemoveError] = useState("");
  async function feature(key: string) {
    const previous = directory.featured;
    const next = await mutate(key, {
      op: "feature",
      revision: directory.revision,
    });
    if (next && previous && previous !== key)
      setUndo({ key: previous, revision: next.revision, op: "feature" });
    return next;
  }
  function botAction(action: string) {
    const target = directory.bots[menuIndex];
    if (!target) return;
    const key = target.id;
    if (action === "Mark as unread" || action === "Mark as read") {
      const others = unreadBots.filter((b) => b !== key);
      prefs.change({
        unreadBots: action === "Mark as read" ? others : [...others, key],
      });
      if (action === "Mark as read" && taskCounts?.through)
        void markRead(key, taskCounts.through);
      return;
    }
    if (action === "Pin bot" || action === "Unpin bot") {
      prefs.change({
        pinnedBots: pinnedBots.includes(key)
          ? pinnedBots.filter((b) => b !== key)
          : [...pinnedBots, key],
      });
      return;
    }
    if (action === "Snooze until…") {
      remove(target);
      setRemoveError("");
      show(action);
      return;
    }
    if (action === "Snooze for an hour") {
      prefs.change({
        snoozedUntil: {
          ...Object.fromEntries(snoozed),
          [key]: Date.now() + 3600000,
        },
      });
      activeChat(menuIndex)?.notify("");
      return;
    }
    if (action.endsWith("notifications")) {
      toggleMuted(key);
      activeChat(menuIndex)?.notify("");
      return;
    }
    if (action === "Duplicate") {
      void api("preferences", key, { op: "template" })
        .then((t) => {
          preset({ ...t, name: t.name.slice(0, 35) + " copy" });
          show("New bot");
        })
        .catch(() => void load());
      return;
    }
    if (action === "Move to…") {
      remove(target);
      show("Move to…");
      return;
    }
    if (action === "Make main bot") {
      void feature(key);
      return;
    }
    if (action === "Replace main bot…") {
      remove(target);
      show("Replace main bot");
      return;
    }
    if (action === "Move up" || action === "Move down") {
      const after = action === "Move down",
        other = directory.bots[menuIndex + (after ? 1 : -1)];
      if (other) move(key, other.id, after);
      return;
    }
    if (["Pause", "Archive"].includes(action)) {
      void changeState(target, action.toLowerCase());
      return;
    }
    if (action === "Delete bot") {
      remove(target);
      setRemoveError("");
      show(action);
      return;
    }
    if (action === "Details") return open(true);
    if (action === "Share chat") return show("Share");
    if (action === "Watch screen") return watch(false);
    choose(menuIndex);
    if (action === "Search this chat") {
      scopeSearch(key);
      show("Search chats");
    }
    if (action === "Edit bot") {
      show("Bot settings");
      pickAvatar(true);
    }
  }
  const matches = (s: string) => s.toLowerCase().includes(query.toLowerCase());
  return (
    <main
      onContextMenu={(e) => {
        if (!live || e.defaultPrevented) return;
        const target = e.target as HTMLElement;
        if (target.closest('input,textarea,[contenteditable="true"]')) return;
        const selection = window.getSelection();
        if (
          selection &&
          !selection.isCollapsed &&
          selection.containsNode(target, true)
        )
          return;
        e.preventDefault();
      }}
      data-docked={docked || undefined}
      data-fresh={(fresh && !rooms.active) || undefined}
      data-size={prefs.options.size}
      data-enter={prefs.options.sendOnEnter}
      data-live={live || undefined}
      data-rail={(live && rail) || undefined}
      style={{ "--bot-accent": tint } as CSSProperties}
      className={panel && (!live || botKey) ? "wide" : ""}
    >
      {connected && !modal && asking >= 0 && (
        <ApprovalElsewhere
          name={directory.bots[asking].name}
          title={taskCounts!.approvals![directory.bots[asking].id]}
          open={() => choose(asking)}
        />
      )}
      <aside className={nav ? "visible" : ""}>
        <div className="bar" data-tauri-drag-region="deep">
          <button
            className="mobile"
            onClick={() => menu(false)}
            aria-label="Back to chat"
          >
            <ChevronLeft />
          </button>
          <span className="dots">
            <i />
            <i />
            <i />
          </span>
          {live ? (
            <div className="new-chat">
              <button
                className="fold"
                aria-label="Compact bot list"
                aria-pressed={rail}
                title={rail ? "Show names" : "Show only faces"}
                onClick={() => fold(!rail)}
              >
                <PanelLeft />
              </button>
              <button
                aria-label="Find a bot"
                title="Search"
                aria-expanded={searching}
                onClick={() => {
                  if (rail) fold(false);
                  toggleSearch(!searching);
                  if (searching) filter("");
                  else
                    requestAnimationFrame(() =>
                      document
                        .querySelector<HTMLInputElement>(
                          '[aria-label="Search bots"]',
                        )
                        ?.focus(),
                    );
                }}
              >
                {searching ? <X /> : <Search />}
              </button>
              <button
                popoverTarget="create-chat"
                aria-label="Create"
                title="Create"
              >
                <Plus />
              </button>
              <div id="create-chat" popover="auto">
                {[
                  "New bot",
                  "New group chat",
                  "New folder",
                  ...(directory.inactive?.length || directory.cleanupPending
                    ? [putAway]
                    : []),
                ].map((item, i) => (
                  <button
                    key={item}
                    onClick={(event) => {
                      event.currentTarget.parentElement?.hidePopover();
                      setRemoveError("");
                      show(item);
                    }}
                  >
                    {i ? <UsersRound /> : <Plus />}
                    {item}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <button aria-label="New bot" onClick={() => show("New bot")}>
              <Plus />
            </button>
          )}
        </div>
        <div className="search" hidden={live && !searching && !query}>
          <Search />
          <input
            placeholder="Search"
            aria-label="Search bots"
            maxLength={160}
            value={query}
            onChange={(e) => filter(e.target.value)}
            onKeyDown={(e) => {
              if (live && e.key === "Enter" && !e.nativeEvent.isComposing)
                show("Search chats");
              if (e.key === "Escape") {
                e.stopPropagation();
                filter("");
                toggleSearch(false);
              }
            }}
          />
          {live && (
            <HistoryButton
              counts={taskCounts}
              open={() => show("Search chats")}
            />
          )}
        </div>
        {live && query.trim() && (
          <button className="find-chat" onClick={() => show("Search chats")}>
            <Search />
            Search all chats
          </button>
        )}
        <div
          className="roster"
          data-stale={taskCounts?.stale}
          data-single={sections.length < 2 || undefined}
        >
          {featured && list.length > 0 && matches(list[0][0]) && (
            <button
              data-bot-name={list[0][0]}
              data-update={updated(0)}
              data-status={(live && presenceOf(0).signal) || undefined}
              title={list[0][0]}
              className={"chief " + (!rooms.active && !id ? "active" : "")}
              {...(live
                ? {
                    ...menuTrigger(primary, setAnchor),
                    ...placement(primary, true),
                  }
                : {})}
              onClick={() => choose(0)}
            >
              <Face
                photo={looks.all[localId(directory.bots[0]?.id)]?.photo}
                id={avatar(0)}
                color={tintFor(0)}
                signal={live ? presenceOf(0).signal : ""}
                succeeded={live && succeeded(0)}
                feeling={feelingOf(0)}
                unread={updated(0)}
              />
              {live && (
                <span className="chief-star">
                  <Star fill="white" />
                </span>
              )}
              <span>{list[0][0]}</span>
              {live && (caller === 0 || presenceOf(0).label) && (
                <small>
                  {caller === 0 ? "On a call" : presenceOf(0).label}
                </small>
              )}
            </button>
          )}
          {!live && groupControl}
          {sections.map((group) => {
            const rows = list.map(([bot, , desc, stamp], i) =>
              (!featured || i > 0) &&
              (group === null
                ? isPinned(i)
                : !isPinned(i) && group === groupFor(i)) &&
              matches(bot) ? (
                <button
                  key={live ? directory.bots[i].id : i}
                  data-bot-name={bot}
                  data-update={updated(i)}
                  data-status={(live && presenceOf(i).signal) || undefined}
                  data-fresh={
                    (live && newest === directory.bots[i].id) || undefined
                  }
                  title={bot}
                  className={
                    "row " + (!rooms.active && id === i ? "active" : "")
                  }
                  {...(live
                    ? {
                        ...menuTrigger(directory.bots[i].id, setAnchor),
                        ...placement(directory.bots[i].id),
                      }
                    : {})}
                  onClick={() => choose(i)}
                >
                  <Face
                    photo={looks.all[localId(directory.bots[i]?.id)]?.photo}
                    id={avatar(i)}
                    color={tintFor(i)}
                    signal={live ? presenceOf(i).signal : ""}
                    succeeded={live && succeeded(i)}
                    feeling={feelingOf(i)}
                    fresh={live && newest === directory.bots[i].id}
                    unread={updated(i)}
                  />
                  <div>
                    {live ? (
                      <ChatTime
                        brief
                        stamp={
                          activeChat(i)
                            ? activeChat(i)?.last?.created
                            : directory.bots[i].created
                        }
                      />
                    ) : (
                      <time>{stamp}</time>
                    )}
                    {bot}
                    {(live || i !== 2) && (
                      <small>
                        {live ? sidebarStatus(i) : history[i]?.at(-1) || desc}
                      </small>
                    )}
                  </div>
                </button>
              ) : null,
            );
            return (
              (rows.some(Boolean) ||
                (live &&
                  !query &&
                  grouping === "Custom groups" &&
                  group !== null &&
                  directory.folders?.includes(group))) && (
                <RosterGroup
                  key={JSON.stringify(group)}
                  name={group ?? "Pinned"}
                  manage={
                    live &&
                    group !== null &&
                    grouping === "Custom groups" &&
                    !query
                      ? () => {
                          manageSection({
                            name: group,
                            revision: directory.revision,
                            ids: directory.bots
                              .filter((b) => b.category === group)
                              .map((b) => b.id),
                          });
                          setRemoveError("");
                          show("Manage group");
                        }
                      : undefined
                  }
                  searching={!!query}
                  count={rows.filter(Boolean).length}
                >
                  {rows.some(Boolean) ? (
                    rows
                  ) : (
                    <div className="folder-drop" data-folder={group}>
                      Drop a bot here
                    </div>
                  )}
                </RosterGroup>
              )
            );
          })}
          {rooms.rooms.some((r) => matches(r.name)) && (
            <RosterGroup
              name="Group chats"
              count={rooms.rooms.length}
              searching={!!query}
            >
              {rooms.rooms
                .filter((r) => matches(r.name))
                .map((r) => (
                  <button
                    key={r.id}
                    className={
                      "row room-row " +
                      (rooms.active?.id === r.id ? "active" : "")
                    }
                    onClick={() => {
                      close();
                      rooms.enter(r);
                      menu(false);
                      if (innerWidth <= 900) open(false);
                    }}
                  >
                    <span className="members">
                      {r.members.slice(0, 3).map((m) => (
                        <Face
                          key={m.id}
                          color={
                            directory.bots.find((b) => b.id === m.id)?.color
                          }
                          id={
                            directory.bots.find((b) => b.id === m.id)?.avatar ??
                            0
                          }
                        />
                      ))}
                    </span>
                    <div>
                      {r.name}
                      <small>
                        {r.active.length
                          ? "Working"
                          : r.members
                              .map(
                                (m) =>
                                  directory.bots.find((b) => b.id === m.id)
                                    ?.name,
                              )
                              .join(", ")}
                      </small>
                    </div>
                  </button>
                ))}
            </RosterGroup>
          )}
          {live && prefs.options.starters && !query && starters.length > 0 && (
            <div className="suggested-team">
              <div>
                Suggested bots
                <button
                  aria-label="Hide suggested bots"
                  title="Hide suggestions"
                  onClick={() => prefs.change({ starters: false })}
                >
                  <X />
                </button>
              </div>
              {starters.map((t) => (
                <button
                  key={t.name}
                  aria-label={"Add " + t.name}
                  onClick={() => {
                    preset(t);
                    show("New bot");
                  }}
                >
                  <Face id={t.avatar} />
                  <span>{t.name}</span>
                  <Plus />
                </button>
              ))}
              <button
                className="browse-bots"
                onClick={() => {
                  setBrowse("Bots");
                  show("Marketplace");
                }}
              >
                Browse all bots
                <ChevronRight />
              </button>
            </div>
          )}
          {!rooms.rooms.some((r) => matches(r.name)) &&
            !list.some((b) => matches(b[0])) &&
            (query || !live) && <small>No bots found</small>}
        </div>
        {live && <UnreadJump />}
        {live && <UpdateReady />}
        <footer>
          {rooms.active && (
            <button
              onClick={() => {
                menu(false);
                open(true);
              }}
            >
              <UsersRound />
              Group details
            </button>
          )}
          <button
            aria-label="Marketplace"
            className="market-link"
            title="Marketplace"
            onClick={() => show("Marketplace")}
          >
            <MarketplaceIcon />
            {!live && "Marketplace"}
          </button>
          <button
            className="account-link"
            aria-label="Settings"
            title="Settings"
            onClick={() => show("Settings")}
          >
            {live ? (
              <>
                <span className="initials">
                  {(displayName || "You")
                    .split(/\s+/)
                    .slice(0, 2)
                    .map((s) => s[0])
                    .join("")
                    .toUpperCase()}
                </span>
                <span>{displayName || "You"}</span>
              </>
            ) : (
              <>
                <span className="initials">JD</span>Jamie Davis
              </>
            )}
          </button>
        </footer>
      </aside>
      {connected && caller >= 0 && (
        <Call
          key={calling}
          bot={calling}
          name={directory.bots[caller].name}
          face={
            <Face
              photo={looks.all[localId(calling)]?.photo}
              id={avatar(caller)}
              color={tintFor(caller)}
            />
          }
          slot={callSlot}
          held={
            calling === botKey &&
            !rooms.active &&
            (!!modal || !!toolReview || !!planForBot)
          }
          forms={needsChat}
          ready={
            calling === botKey &&
            !rooms.active &&
            chat.online &&
            !chat.busy &&
            !chat.sending &&
            !occupied
          }
          send={send}
          back={() => choose(caller)}
          end={(length) => {
            call("");
            composer.current?.focus();
            // In its own chat, the card shows this.
            if (length && (calling !== botKey || rooms.active))
              window.dispatchEvent(
                new CustomEvent("desktop-download", {
                  detail: "Call ended · " + length,
                }),
              );
          }}
        />
      )}
      {live && <Divider side="left" />}
      {live && panel && botKey && <Divider side="right" />}
      {live && !botKey && !rooms.active ? (
        <section className="empty-roster">
          {directory.revision === undefined ? (
            <button onClick={load}>
              {offline ? "Reconnect" : "Connecting…"}
            </button>
          ) : (
            <>
              <EmptyRoster
                bots={directory.inactive ?? []}
                face={awayFace}
                busy={starting}
                back={(b) => void bringBack(b)}
                create={() => show("New bot")}
                all={
                  (directory.inactive?.length ?? 0) > 3 ||
                  directory.cleanupPending
                    ? () => show(putAway)
                    : undefined
                }
              />
            </>
          )}
        </section>
      ) : rooms.active ? (
        <Discussion
          key={rooms.active.id}
          room={rooms.active}
          draft={rooms.draft}
          edit={rooms.edit}
          bots={directory.bots}
          panel={panel}
          open={open}
          menu={menu}
          leave={() => choose(id)}
          Face={Face}
          refresh={rooms.refresh}
        />
      ) : (
        <>
          <section
            className="direct"
            style={chatStyle(looks.all[localId(botKey)], tint)}
          >
            <header data-tauri-drag-region="deep">
              <button
                className="mobile"
                aria-label="Bots"
                onClick={() => menu(true)}
              >
                <ChevronLeft />
              </button>
              <button
                {...(live ? menuTrigger(botKey, setAnchor) : {})}
                className="chat-name"
                title={
                  panel && !docked ? "Hide bot details" : "Show bot details"
                }
                onClick={() => open(docked || !panel)}
                aria-expanded={panel && !docked}
              >
                <Face
                  key={botKey}
                  photo={looks.all[localId(directory.bots[id]?.id)]?.photo}
                  id={avatar(id)}
                  color={tintFor(id)}
                  animated
                  fresh={greeting === botKey}
                  signal={current?.signal}
                  succeeded={live && succeeded(id)}
                  feeling={feelingOf(id)}
                />
                <b>{name}</b>
                {current?.label && (
                  <span className="sr-only">{describe(current)}</span>
                )}
              </button>
              {live && !chat.online && (
                <button
                  aria-label="Review model and connection"
                  className="model"
                  data-offline
                  onClick={openModel}
                >
                  Reconnecting…
                </button>
              )}
              {live && (
                <button
                  aria-label="Search this chat"
                  title="Search this chat"
                  onClick={() => {
                    scopeSearch(botKey);
                    show("Search chats");
                  }}
                >
                  <Search />
                </button>
              )}
              {screen.enabled && (
                <ScreenToggle
                  name={name}
                  screen={screen}
                  open={docked}
                  toggle={() => (docked ? closeViewer() : watch(false))}
                />
              )}
              <button
                disabled={
                  live && !chat.messages.some((m) => m.text && !m.hello)
                }
                aria-label="Share"
                title="Share"
                onClick={() => show("Share")}
              >
                <Upload />
              </button>
              {!panel && (
                <button aria-label="Show details" onClick={() => open(true)}>
                  <ChevronsLeft />
                </button>
              )}
              {live && (
                <button
                  className="chat-more"
                  aria-label="More"
                  aria-haspopup="menu"
                  onClick={(e) => {
                    const source = e.currentTarget;
                    const { right, bottom } = source.getBoundingClientRect();
                    setAnchor({
                      key: botKey,
                      source,
                      x: right,
                      y: bottom + 6,
                      extra: [
                        "Details",
                        ...(chat.messages.some((m) => m.text && !m.hello)
                          ? (["Share chat"] as const)
                          : []),
                        ...(screen.enabled ? (["Watch screen"] as const) : []),
                      ],
                    });
                  }}
                >
                  <Ellipsis />
                </button>
              )}
            </header>
            <article
              key={id}
              onScroll={(e) => {
                const pane = e.currentTarget;
                if (place.scrolled(pane) && pane.scrollTop < 900)
                  older.current?.earlier();
              }}
            >
              {(!connected || chat.messages.length > 0) && (
                <div className="fill" />
              )}
              {connected ? (
                <>
                  <Conversation
                    ref={older}
                    wanted={destination || place.line()}
                    welcome={
                      directory.welcome &&
                      botKey === directory.featured &&
                      chat.identity && (
                        <Welcome
                          name={chat.identity.name}
                          remote={chat.remote && modelName(chat.remote)}
                          ready={!chat.unavailable}
                          busy={chat.sending}
                          save={(name) =>
                            chat.post("identity", "", undefined, undefined, {
                              ...chat.identity!,
                              name,
                            })
                          }
                          look={() => {
                            show("Bot settings");
                            pickAvatar(true);
                          }}
                          close={async () => {
                            const next: Roster = await api("bots", botKey, {
                              op: "welcomed",
                            });
                            rosterVersion.current++;
                            refresh(next);
                            greet(botKey);
                          }}
                        />
                      )
                    }
                    fresh={unseen}
                    branch={
                      chat.billed
                        ? undefined
                        : (anchor, quote) => {
                            setSide({ anchor, quote });
                            edit(false);
                            open(true);
                          }
                    }
                    pins={pins}
                    avatar={
                      <Face
                        key={botKey}
                        fresh={greeting === botKey}
                        photo={
                          looks.all[localId(directory.bots[id]?.id)]?.photo
                        }
                        id={avatar(id)}
                        color={tintFor(id)}
                      />
                    }
                    chat={chat}
                    quote={(text) => {
                      setQuotes((prev) => ({
                        ...prev,
                        [draftKey]: [
                          ...new Set(
                            [prev[draftKey], text.slice(0, 600).trim()].filter(
                              Boolean,
                            ),
                          ),
                        ]
                          .join("\n—\n")
                          .slice(0, 2400),
                      }));
                      composer.current?.focus();
                    }}
                    setup={() => openModel()}
                    routine={
                      editing
                        ? undefined
                        : (prompt = "") => {
                            updatePlan(
                              pending(
                                { prompt, time: "", days: [], tomorrow: false },
                                prompt,
                              ),
                            );
                            composer.current?.focus();
                          }
                    }
                    reuse={(prompt) => {
                      type([draft, prompt].filter(Boolean).join("\n"));
                      composer.current?.focus();
                    }}
                    watch={(shared) => {
                      watch(shared);
                    }}
                    presence={current}
                    schedule={{
                      recent: scheduled?.bot === botKey ? scheduled : undefined,
                      view: viewSchedule,
                      undone: () => bump((x) => x + 1),
                    }}
                    teams={teams.teams}
                    work={teamWork}
                    library={() => {
                      setLibrary(true);
                      setSide(undefined);
                      edit(false);
                      open(true);
                    }}
                  />
                  {occupied && (
                    <button
                      className="entry"
                      onClick={() => rooms.enter(occupied)}
                    >
                      Working in {occupied.name}
                      <ChevronRight />
                    </button>
                  )}
                  {chat.unavailable && !fresh && (
                    <div role="alert">
                      <button className="entry" onClick={openModel}>
                        {chat.local
                          ? "Model missing. Choose an installed model"
                          : "Connect ChatGPT or Claude to start"}
                        <ChevronRight />
                      </button>
                    </div>
                  )}
                </>
              ) : id === 1 ? (
                <>
                  <p>
                    Both cuts are ready. I fixed the captions and trimmed the
                    intro. The first version gives the demo more room to
                    breathe.
                  </p>
                  <Clip />
                  <div className="bubble">
                    Stored here:
                    <br />
                    <code>/workspace/video/agents/exports/</code>
                    <ul>
                      <li>
                        <code>agents-4x5.mp4</code> (original, 50s)
                      </li>
                      <li>
                        <code>agents-4x5-captions.mp4</code> (50s) ← above
                      </li>
                      <li>
                        <code>agents-4x5-short.mp4</code> (41s, faster intro)
                      </li>
                    </ul>
                    Local copy: <code>studio/exports/agents/</code>
                    <div className="gap" />
                    I’d use the shorter cut for Shorts. Want me to ask Video
                    desk to check the pacing before we publish?
                  </div>
                  <Clip short />
                  <p>
                    Both versions are still drafts. I’ll wait for your approval.
                  </p>
                </>
              ) : (
                <>
                  <small className="stamp">Today {time}</small>
                  <p>{summary}</p>
                  {!id && (
                    <p>
                      Reel Edit finished two cuts. The shorter one runs 41
                      seconds. I’ll hold both until you’ve reviewed them.
                    </p>
                  )}
                </>
              )}
              {history[id]?.map((text, i) => (
                <p key={i} className="mine">
                  {text}
                </p>
              ))}
              {connected && (
                <Followups
                  key={botKey}
                  bot={botKey}
                  refresh={queued}
                  teach={(steps) => teach({ ...emptySkill(), steps })}
                  schedule={
                    !planForBot && !chat.billed
                      ? (p) => updatePlan(pending(p, p.prompt))
                      : undefined
                  }
                  busy={!!chat.busy}
                  edit={(s) => type([draft, s].filter(Boolean).join("\n"))}
                />
              )}
              {changeRequest && memoryCommand(changeRequest) && (
                <MemoryCard
                  key={botKey + changeRequest}
                  bot={botKey}
                  revision={chat.identity?.revision}
                  source={changeRequest}
                  close={(detail) => {
                    requestChange("");
                    if (detail)
                      window.dispatchEvent(
                        new CustomEvent("desktop-download", { detail }),
                      );
                  }}
                />
              )}
              {/* Stands in until the controller's own note arrives. */}
              {scheduled?.bot === botKey &&
                (scheduled.run
                  ? !chat.messages.some((m) => m.id === scheduled.run)
                  : scheduled.after === chat.last?.id) && (
                  <div className="turn" key={scheduled.source + scheduled.text}>
                    <p className="mine">{scheduled.source}</p>
                    <ScheduleNote
                      receipt={scheduled}
                      text={scheduled.text}
                      view={viewSchedule}
                      undone={() => bump((x) => x + 1)}
                    />
                  </div>
                )}
              {changeRequest && routineCommand(changeRequest) && (
                <ManageSchedule
                  key={botKey + changeRequest}
                  bot={botKey}
                  source={changeRequest}
                  close={(done) => {
                    requestChange("");
                    if (done) receiptFor(changeRequest, done);
                  }}
                />
              )}
              {toolReview && (
                <>
                  <p className="mine">{toolReview.source}</p>
                  <ToolTurn
                    key={toolReview.id}
                    bot={botKey}
                    generation={toolReview.generation}
                    identityRevision={toolReview.identity_revision}
                    draft={toolReview.source}
                    reviewId={toolReview.id}
                    choice={toolReview.revision}
                    select={(revision) =>
                      void toolAction("choose", { revision })
                    }
                    cancel={() => void toolAction("cancel")}
                    sent={() => {
                      toolSeq.current++;
                      setReview(undefined);
                    }}
                    manage={() => {
                      findIntegration(
                        toolReview.source.match(
                          new RegExp("\\b(" + connectable + ")\\b", "i"),
                        )?.[1] ?? "",
                      );
                      setBrowse("Plugins");
                      show("Marketplace");
                    }}
                  />
                </>
              )}
              {planForBot && (
                <ScheduleChat
                  key={planForBot.id}
                  plan={planForBot}
                  connect={() => show("Inbox")}
                  refresh={() =>
                    updatePlan({ ...planForBot, id: crypto.randomUUID() })
                  }
                  bot={botKey}
                  cancel={cancelPlan}
                  done={(receipt) => {
                    refreshPlan();
                    receiptFor(planForBot.source, receipt);
                  }}
                />
              )}
              <div ref={end} />
            </article>
            {(place.reading || place.origin) && (
              <div className="jump-bar">
                {place.origin && (
                  <button
                    className="jump-back"
                    onClick={() => {
                      const from = directory.bots.findIndex(
                        (b) => b.id === place.origin,
                      );
                      locate("");
                      if (place.origin === draftKey) place.back();
                      else if (from >= 0) choose(from);
                    }}
                  >
                    <CornerUpLeft />
                    Back to where you were
                  </button>
                )}
                {place.reading && (
                  <button
                    className="jump-latest"
                    data-review={current?.signal === "review" || undefined}
                    aria-label={
                      current?.signal === "review"
                        ? "Review needed, go to request"
                        : "Jump to latest"
                    }
                    title="Jump to latest"
                    onClick={() => {
                      locate("");
                      place.latest();
                    }}
                  >
                    {current?.signal === "review" && "Review needed"}
                    <ArrowDown />
                  </button>
                )}
              </div>
            )}
            {connected && chat.busy && botKey && (
              <AppApproval key={botKey} bot={botKey} />
            )}
            {calling && calling === botKey && (
              <div className="call-slot" ref={placeCall} />
            )}
            <form
              className="composer"
              onDragOver={(e) => {
                if (live && e.dataTransfer.types.includes("Files"))
                  e.preventDefault();
              }}
              onDrop={(e) => {
                if (live && e.dataTransfer.files.length) {
                  e.preventDefault();
                  void attachment.attach(e.dataTransfer.files);
                }
              }}
              onPaste={(e) => {
                if (live && e.clipboardData.files.length) {
                  e.preventDefault();
                  void attachment.attach(e.clipboardData.files);
                }
              }}
              onSubmit={(e) => {
                e.preventDefault();
                if (
                  !attachment.reading &&
                  (draft.trim() || attachment.file) &&
                  outgoing.length <= 4000
                )
                  send(outgoing);
              }}
            >
              {live && (
                <>
                  <input
                    hidden
                    type="file"
                    multiple
                    ref={fileInput}
                    accept=".md,.txt,.csv,.json,.png,.jpg,.jpeg,.pdf"
                    onChange={(e) => {
                      if (e.target.files?.length)
                        void attachment.attach(e.target.files);
                      e.target.value = "";
                    }}
                  />
                  {attachment.preview}
                </>
              )}
              {pins.error && (
                <button type="button" role="alert" onClick={pins.dismiss}>
                  {pins.error} ×
                </button>
              )}
              {quote &&
                quote.split("\n—\n").map((part, i, all) => (
                  <Quote
                    key={i}
                    text={part}
                    clear={() =>
                      setQuotes((prev) => ({
                        ...prev,
                        [draftKey]: all.filter((_, j) => i !== j).join("\n—\n"),
                      }))
                    }
                  />
                ))}
              {outgoing.length > 4000 && (
                <small role="alert">
                  Shorten the message by {outgoing.length - 4000} characters.
                </small>
              )}
              <button
                type="button"
                aria-label="Add"
                onClick={() => show("Add")}
              >
                <Plus />
              </button>
              <MessageField
                key={botKey}
                bot={botKey}
                groups={rooms.rooms}
                enter={(key) => {
                  const room = rooms.rooms.find((r) => r.id === key);
                  if (room) {
                    type("");
                    rooms.enter(room);
                    menu(false);
                    if (innerWidth <= 900) open(false);
                  }
                }}
                members={
                  connected &&
                  !context &&
                  !chat.busy &&
                  !chat.billed &&
                  !occupied
                    ? directory.bots.filter((b) => b.id !== botKey)
                    : undefined
                }
                field={composer}
                value={draft}
                change={type}
                limit={4000}
                name={name}
              />
              {live && chat.online && (
                <button
                  type="button"
                  aria-label="Review model and connection"
                  title={
                    answering +
                    (chat.auth === "chatgpt"
                      ? ", using your ChatGPT plan"
                      : chat.auth === "claude"
                        ? ", using your Claude plan"
                        : chat.remote
                          ? ""
                          : chat.local
                            ? " answers on this computer, for free"
                            : "") +
                    `. Click or press ${command("⇧M")} to change.`
                  }
                  className="model-chip"
                  onClick={openModel}
                >
                  {(chat.local || !chat.unavailable) && (
                    <ModelMark brand={chat.auth} />
                  )}
                  <span>{answering}</span>
                  {chat.effort && <small>{levelName(chat.effort)}</small>}
                  <ChevronDown />
                </button>
              )}
              {dictation.problem && (
                <small role="alert">{dictation.problem}</small>
              )}
              {calling !== botKey &&
                (dictation.on || !draft.trim()) &&
                (connected && listens ? (
                  <button
                    type="button"
                    ref={dictation.button}
                    className="type-by-voice"
                    aria-label={
                      dictation.on ? "Stop voice typing" : "Voice typing"
                    }
                    title={
                      calling
                        ? "Hang up to type by voice"
                        : dictation.on
                          ? "Stop"
                          : "Type by voice"
                    }
                    aria-pressed={dictation.on}
                    disabled={!!calling}
                    onClick={dictation.toggle}
                  >
                    <Mic className="mic" />
                  </button>
                ) : (
                  !(connected && chat.busy) && (
                    <button
                      type="button"
                      aria-label="Voice"
                      onClick={() => show("Voice")}
                    >
                      <Mic className="mic" />
                    </button>
                  )
                ))}
              {connected &&
                chat.busy &&
                draft.trim() &&
                !chat.billed &&
                !context &&
                !attachment.file &&
                !planForBot &&
                !draft.trim().startsWith("/") && (
                  <button
                    type="submit"
                    disabled={queuing || !!occupied || !chat.online}
                    aria-label="Queue reply"
                    title="Send after the current reply"
                  >
                    <ArrowUp />
                  </button>
                )}
              {connected &&
              chat.busy &&
              chat.last?.status !== "review" &&
              chat.last?.status !== "writing" ? (
                <button
                  type="button"
                  aria-label="Stop"
                  onClick={() => chat.post("cancelled", chat.last!.id)}
                >
                  ■
                </button>
              ) : draft.trim() || attachment.file ? (
                <button
                  disabled={
                    !!(
                      connected &&
                      (attachment.reading ||
                        outgoing.length > 4000 ||
                        chat.sending ||
                        chat.busy ||
                        !chat.online ||
                        !!occupied ||
                        (chat.unavailable &&
                          !/^\/(save|file) /.test(outgoing.trim())))
                    )
                  }
                  aria-label="Send"
                >
                  <ArrowUp />
                </button>
              ) : (
                connected &&
                listens &&
                calling !== botKey &&
                !dictation.on && (
                  <button
                    type="button"
                    className="start-call"
                    aria-label="Start voice call"
                    title={
                      calling ? "You’re already on a call" : "Call " + name
                    }
                    disabled={
                      !!calling ||
                      !chat.online ||
                      !!occupied ||
                      chat.unavailable
                    }
                    onClick={() => call(botKey)}
                  >
                    {phone ? <Phone fill="currentColor" /> : <AudioLines />}
                  </button>
                )
              )}
            </form>
          </section>
          {panel && (
            <aside className="details">
              <div className="bar" data-tauri-drag-region="deep">
                {live && !editing && (
                  <button
                    aria-label="Bot settings"
                    title="Bot settings"
                    onClick={() => show("Bot settings")}
                  >
                    <Settings />
                  </button>
                )}
                {editing ? (
                  <>
                    <button aria-label="Back" onClick={() => edit(false)}>
                      <ChevronLeft />
                    </button>
                    <Clock3 />
                    Routine
                  </>
                ) : live ? null : (
                  <button
                    aria-label="Bot settings"
                    onClick={() => show("Bot settings")}
                  >
                    <Settings />
                  </button>
                )}
                <button aria-label="Hide details" onClick={() => open(false)}>
                  {live ? <X /> : <ChevronsRight />}
                </button>
              </div>
              {side && connected ? (
                <SideChat
                  key={threadScope + (side.id ?? side.anchor ?? "new")}
                  scope={threadScope}
                  bot={botKey}
                  side={side}
                  plan={onPlan(directory.bots[id]?.auth)}
                  select={setSide}
                  close={() => setSide(undefined)}
                  revision={chat.identity?.revision}
                  generation={chat.generation}
                />
              ) : editing && connected ? (
                <Editor
                  key={botKey}
                  initialPrompt={initialPrompt}
                  bot={botKey}
                  item={schedule}
                  close={() => edit(false)}
                />
              ) : editing ? (
                <form
                  className="editor"
                  onSubmit={(e) => {
                    e.preventDefault();
                    store(
                      index < 0
                        ? [...items, routine]
                        : items.map((entry, i) =>
                            i === index ? routine : entry,
                          ),
                    );
                    edit(false);
                  }}
                >
                  <div>
                    <label>
                      <input
                        type="checkbox"
                        checked={routine.active}
                        onChange={(e) =>
                          change({ ...routine, active: e.target.checked })
                        }
                      />{" "}
                      Active
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        if (index >= 0)
                          store(items.filter((_, i) => i !== index));
                        edit(false);
                      }}
                    >
                      {index >= 0 ? "Delete" : "Cancel"}
                    </button>
                    <button className="white">Save</button>
                  </div>
                  <label>
                    Name
                    <input
                      required
                      value={routine.name}
                      onChange={(e) =>
                        change({ ...routine, name: e.target.value })
                      }
                    />
                  </label>
                  <label>
                    Instruction
                    <textarea
                      required
                      rows={7}
                      value={routine.note}
                      onChange={(e) =>
                        change({ ...routine, note: e.target.value })
                      }
                    />
                  </label>
                  <label>
                    When to run
                    <input
                      type="time"
                      required
                      value={routine.time}
                      onChange={(e) =>
                        change({ ...routine, time: e.target.value })
                      }
                    />
                  </label>
                  <small>Daily · Preview only</small>
                </form>
              ) : (
                // This boundary resets the entire pane on bot changes. Child
                // components must not share a sibling key derived from the bot.
                <div
                  className="profile"
                  ref={profileRef}
                  onScroll={(e) =>
                    scrollPositions.current.set(
                      paneKey,
                      e.currentTarget.scrollTop,
                    )
                  }
                  key={live ? botKey : id}
                >
                  {!live && (
                    <>
                      <Face
                        photo={
                          looks.all[localId(directory.bots[id]?.id)]?.photo
                        }
                        id={avatar(id)}
                        color={tintFor(id)}
                        animated
                      />
                      <h3>{name}</h3>
                    </>
                  )}
                  {live && (
                    <button
                      {...(live ? menuTrigger(botKey, setAnchor) : {})}
                      className="profile-id"
                      aria-label="View bot profile"
                      onClick={() => show("Bot settings")}
                    >
                      <Face
                        photo={
                          looks.all[localId(directory.bots[id]?.id)]?.photo
                        }
                        id={avatar(id)}
                        color={tintFor(id)}
                        animated
                        signal={current?.signal}
                        succeeded={succeeded(id)}
                        feeling={feelingOf(id)}
                      />
                      <b>{name}</b>
                    </button>
                  )}
                  {panelTabs}
                  {library ? (
                    <>
                      {connected && chat.files && (
                        <>
                          <h5>Text files</h5>
                          <div className="block">
                            <div className="line">
                              <span className="entry">
                                Save replies as files
                              </span>
                              <button
                                role="switch"
                                aria-label="Save replies as files"
                                aria-checked={chat.files.enabled}
                                disabled={
                                  chat.sending ||
                                  !chat.online ||
                                  (!!chat.busy &&
                                    !(
                                      chat.last?.ticket &&
                                      chat.last.status === "review"
                                    ))
                                }
                                onClick={() => chat.post("permission", "")}
                              />
                            </div>
                            <small>
                              {chat.files.enabled
                                ? !nativeTools
                                  ? "Save individual chat replies as text files."
                                  : "Save a reply or type /file followed by text in chat. You approve each file."
                                : "Turn on to save replies locally."}
                            </small>
                            {chat.messages
                              .filter((m) => m.status === "written")
                              .map((m) => (
                                <div className="line" key={m.id}>
                                  <button
                                    className="entry"
                                    onClick={() => chat.download(m)}
                                  >
                                    <FileText />
                                    <span>
                                      {m.detail}
                                      <small>Download copy</small>
                                    </span>
                                  </button>
                                  <button
                                    aria-label={"Show " + m.detail + " in chat"}
                                    title="Show in chat"
                                    onClick={() => reveal(m.id)}
                                  >
                                    <MessageSquare />
                                  </button>
                                </div>
                              ))}
                          </div>
                        </>
                      )}
                      <h5>{connected ? "Saved notes" : "Files"}</h5>
                      <div className="block">
                        {!live &&
                          id === 1 &&
                          ["50s cut", "41s cut"].map((title, i) => (
                            <button
                              className="entry"
                              key={title}
                              onClick={() => show(title)}
                            >
                              <Film />
                              <span>
                                {title}
                                <small>
                                  {i ? "Short version" : "With captions"}
                                </small>
                              </span>
                              <ChevronRight />
                            </button>
                          ))}
                        {connected ? (
                          <>
                            {chat.messages
                              .filter((m) => m.status === "saved")
                              .map((m) => (
                                <button
                                  key={m.id}
                                  className="entry reply"
                                  title="Show in chat"
                                  onClick={() => reveal(m.id)}
                                >
                                  <FileText />
                                  {m.detail}
                                </button>
                              ))}
                            <button
                              className="entry"
                              onClick={() => show("New note")}
                            >
                              <Plus />
                              New note
                            </button>
                          </>
                        ) : (
                          <button
                            className="entry"
                            onClick={() => show("Notes")}
                          >
                            <FileText />
                            <span>
                              Latest update<small>{time}</small>
                            </span>
                            <ChevronRight />
                          </button>
                        )}
                      </div>
                      {connected ? (
                        <>
                          <Documents
                            ask={(f) => {
                              void attachment.attach([f]);
                              composer.current?.focus();
                              if (innerWidth <= 900) open(false);
                            }}
                            key={botKey + chat.last?.id}
                            bot={botKey}
                          />
                          <h5>Pinned messages</h5>
                          <div className="block pinned-list">
                            {!pins.items.length && (
                              <small>
                                Pin a reply in chat to keep it here.
                              </small>
                            )}
                            {pins.items.map((t) => (
                              <button
                                className="entry"
                                key={t.id}
                                onClick={() => {
                                  if (t.room)
                                    void visitTask(t).catch(() =>
                                      show("Search chats"),
                                    );
                                  else reveal(t.id);
                                }}
                              >
                                <Pin />
                                <span>
                                  {t.prompt}
                                  <small>{t.reply || t.source}</small>
                                </span>
                              </button>
                            ))}
                          </div>
                          <Skills
                            bots={directory.bots}
                            key={botKey + ":" + revision}
                            bot={botKey}
                            test={
                              directory.bots[id]?.private_display
                                ? (skill) => {
                                    setPreview({ bot: botKey, skill });
                                    show("Task inputs");
                                  }
                                : undefined
                            }
                            edit={teach}
                            insert={prepareSkill}
                          />
                          {!chat.billed && (
                            <Threads
                              scope={threadScope}
                              bot={botKey}
                              select={setSide}
                            />
                          )}
                          <Folder
                            key={localId(botKey) + "." + chat.generation}
                            attach={(f) => void attachment.attach([f])}
                          />
                          <ConnectionIssues
                            key={id}
                            bot={botKey}
                            open={() => show("Marketplace")}
                          />
                        </>
                      ) : (
                        <>
                          <h5>Integrations</h5>
                          <div className="block">
                            {plugins
                              .filter((n) => access.includes(id + n))
                              .map((n) => (
                                <button
                                  className="entry"
                                  key={n}
                                  onClick={() => show("Marketplace")}
                                >
                                  <Plug />
                                  {n}
                                </button>
                              ))}
                            <button
                              className="entry"
                              onClick={() => show("Marketplace")}
                            >
                              <Plus />
                              Manage integrations
                            </button>
                          </div>
                        </>
                      )}
                    </>
                  ) : (
                    <>
                      {connected ? (
                        <ActivityPane
                          key={botKey + ":" + revision}
                          bot={botKey}
                          team={teams.teams[0]}
                          work={teamWork}
                          about={chat.identity?.instructions}
                          answering={answering}
                          mark={
                            (chat.local || !chat.unavailable) && (
                              <ModelMark brand={chat.auth} />
                            )
                          }
                          level={chat.effort && levelName(chat.effort)}
                          choose={openModel}
                          inbox={teams.count}
                          latest={chat.last?.id + ":" + chat.last?.status}
                          decisions={decisions}
                          decide={(d) => {
                            visitTurn(d.id);
                            if (innerWidth <= 900) open(false);
                          }}
                          computer={
                            screen.enabled && (
                              <ScreenTile
                                name={name}
                                screen={screen}
                                previews={prefs.options.previews}
                                open={() => {
                                  watch(false);
                                }}
                              />
                            )
                          }
                          show={show}
                          jump={(t) =>
                            void visitTask(t).catch(() => show("Search chats"))
                          }
                          reveal={() => {
                            if (innerWidth <= 900) open(false);
                          }}
                          edit={(r) => {
                            seedRoutine("");
                            setSchedule(r);
                            edit(true);
                          }}
                        />
                      ) : (
                        <>
                          <h5>Routines</h5>
                          <div className="block">
                            {items.map((entry, i) => (
                              <div className="line" key={i}>
                                <button
                                  className="entry"
                                  onClick={() => startRoutine(i)}
                                >
                                  {i === items.length - 1 ? (
                                    <Clock3 />
                                  ) : (
                                    <CalendarDays />
                                  )}
                                  <span>
                                    {entry.name}
                                    <small>
                                      {entry.active ? "Daily" : "Paused"} ·{" "}
                                      {entry.time}
                                    </small>
                                  </span>
                                </button>
                                <button
                                  role="switch"
                                  aria-label={entry.name}
                                  aria-checked={entry.active}
                                  onClick={() =>
                                    store(
                                      items.map((r, j) =>
                                        i === j
                                          ? { ...r, active: !r.active }
                                          : r,
                                      ),
                                    )
                                  }
                                />
                              </div>
                            ))}
                            <button
                              className="create"
                              onClick={() => startRoutine()}
                            >
                              <Plus />
                              Create Routine
                            </button>
                          </div>
                        </>
                      )}
                      {!live && (
                        <>
                          <h5>Computer</h5>
                          {id < 2 && (
                            <div className="block">
                              <button
                                className="entry"
                                aria-label={name + "’s screen"}
                                onClick={() => {
                                  watch(false);
                                }}
                              >
                                <span>
                                  Bot’s computer
                                  <small>
                                    {manual ? "You’re in control" : "Awake"}
                                  </small>
                                </span>
                                <Screen />
                              </button>
                            </div>
                          )}
                        </>
                      )}
                      {!live && (
                        <>
                          <h5>Voice chat</h5>
                          <label className="block entry">
                            <AudioLines />
                            Voice
                            <select
                              aria-label="Voice for bot"
                              value={voices[id] || "Leo"}
                              onChange={(e) =>
                                setVoices({ ...voices, [id]: e.target.value })
                              }
                            >
                              {["Leo", "Iris", "Maya", "Kai"].map((v) => (
                                <option key={v}>{v}</option>
                              ))}
                            </select>
                          </label>
                        </>
                      )}
                    </>
                  )}
                </div>
              )}
            </aside>
          )}
        </>
      )}
      {prefs.options.banners &&
        alerts.length > 0 &&
        !covered &&
        banner !== expiredBanner && (
          <div
            className="task-alerts"
            role="status"
            onMouseEnter={() => readBanner(true)}
            onMouseLeave={() => readBanner(false)}
            onFocus={() => readBanner(true)}
            onBlur={() => readBanner(false)}
          >
            {alerts.map(({ target, bot }) => (
              <button
                key={target}
                onClick={() => {
                  readBanner(false);
                  choose(target);
                  bot.notify("");
                  composer.current?.focus();
                }}
              >
                <Face
                  photo={looks.all[localId(directory.bots[target]?.id)]?.photo}
                  id={avatar(target)}
                  color={tintFor(target)}
                />
                <span>
                  <strong>{bot.name}</strong>
                  {bot.alert}
                </span>
                <ChevronRight />
              </button>
            ))}
          </div>
        )}
      {undo && undo.revision === directory.revision && !covered && (
        <div className="download-notice undo-move" role="status">
          {undo.op === "move"
            ? "Bot moved"
            : undo.op === "feature"
              ? "Main bot replaced"
              : undo.op === "trash"
                ? "Bot deleted"
                : undo.op === "pause"
                  ? "Bot paused"
                  : "Bot archived"}{" "}
          <button
            onClick={() => {
              if (undo.op === "move")
                void mutate(undo.key, {
                  op: "undoMove",
                  revision: undo.revision,
                });
              else if (undo.op === "feature") void feature(undo.key);
              else {
                const b = directory.inactive?.find((b) => b.id === undo.key);
                if (b) void changeState(b, "restore");
              }
            }}
          >
            Undo
          </button>
        </div>
      )}
      {notice && (
        <span role="status" className="download-notice">
          {notice}
        </span>
      )}
      {anchor && menuIndex >= 0 && (
        <BotMenu
          key={anchor.key}
          anchor={anchor}
          muted={muted.includes(anchor.key)}
          pinned={pinnedBots.includes(anchor.key)}
          unread={!!updated(menuIndex)}
          featured={directory.featured === anchor.key}
          action={botAction}
          close={() => setAnchor(undefined)}
        />
      )}
      {viewing && (
        <Dialog
          label="Computer"
          large
          docked={docked}
          shade={docked ? "split-screen" : ""}
          close={closeViewer}
        >
          {live && roomy && (
            <button className="dock-control" onClick={() => expand(docked)}>
              {docked ? <Maximize2 /> : <PanelRight />}
              {docked ? "Expand" : "View beside chat"}
            </button>
          )}
          <h2>{name + "’s screen"}</h2>
          {connected ? (
            <Computer
              trial={
                trial?.bot === botKey
                  ? {
                      title: trial.skill.name + " · v" + trial.skill.version,
                      steps: trial.steps,
                      close: closeViewer,
                      edit: () => {
                        setViewer(undefined);
                        teach(trial.skill);
                      },
                    }
                  : undefined
              }
              attach={(file) => {
                void attachment.attach([file]);
                if (!docked) closeViewer();
              }}
              observe={
                observing && lesson
                  ? (step) =>
                      setLesson((prev) =>
                        prev
                          ? {
                              ...prev,
                              steps: [prev.steps, step]
                                .filter(Boolean)
                                .join("\n"),
                            }
                          : prev,
                      )
                  : undefined
              }
              discard={() => {
                setLesson(beforeRecording.current);
                closeViewer();
              }}
              finish={closeViewer}
              key={botKey}
              startShared={viewing.shared}
              conversation={botKey}
              remaining={4000 - draft.length}
              addToChat={(value) => {
                type(draft + value);
                if (!docked) closeViewer();
                requestAnimationFrame(() => composer.current?.focus());
              }}
              reply={chat.messages.findLast((m) => m.status === "done")?.text}
            />
          ) : (
            <>
              <Screen />
              <button
                onClick={() =>
                  take(
                    manual ? control.filter((i) => i !== id) : [...control, id],
                  )
                }
              >
                {manual ? "Return to " + name : "Take control"}
              </button>
              <small>
                {manual ? "Manual control" : "View only"} · Simulated desktop
              </small>
            </>
          )}
        </Dialog>
      )}
      {modal && (
        <Dialog
          label={modal}
          large={["Marketplace", "Sandbox", "Search chats"].includes(modal)}
          shade={
            live && modal === "New bot"
              ? "create-bot"
              : live &&
                  !["Marketplace", "Sandbox", putAway].includes(modal) &&
                  [...trail, modal].some((p) =>
                    ["New bot", "Bot settings"].includes(p),
                  )
                ? "drawer"
                : live && modal === "Add"
                  ? "add-sheet"
                  : ""
          }
          start={
            modal === "Search chats"
              ? ".task-feed input"
              : modal === "New bot"
                ? ".name input"
                : modal === "Add" && live
                  ? "button:not(.close):enabled"
                  : returned
                    ? '[data-page="' + returned + '"]'
                    : undefined
          }
          back={trail.length ? back : undefined}
          close={close}
        >
          <h2>{modal}</h2>
          {modal === "Search chats" && live && (
            <TaskInbox
              initialQuery={searchBot ? "" : query}
              initialBot={searchBot}
              bots={directory.bots}
              Face={Face}
              jump={visitTask}
            />
          )}
          {modal === "New group chat" && (
            <CreateRoom
              bots={directory.bots}
              created={(r) => {
                rooms.enter(r);
                filter("");
                menu(false);
                if (innerWidth <= 900) open(false);
                close();
              }}
            />
          )}
          {modal === "Sandbox" && connected && (
            <Sandbox key={botKey} bot={botKey} />
          )}
          {connected && modal === "Inbox" && <Work key={botKey} bot={botKey} />}
          {modal === "Marketplace" && connected && !marketDetail && (
            <div className="market-mode">
              {["Plugins", "Bots"].map((item, i) => (
                <button
                  key={item}
                  aria-pressed={browse === item}
                  onClick={() => setBrowse(item)}
                >
                  {i ? <UsersRound /> : <Plug />}
                  {item}
                </button>
              ))}
            </div>
          )}
          {modal === "Marketplace" && connected && browse === "Bots" && (
            <Templates
              Face={Face}
              create={(t) => {
                preset(t);
                show("New bot");
              }}
            />
          )}
          {modal === "Marketplace" && connected && browse === "Plugins" && (
            <Integrations
              lookup={lookup}
              onDetail={detail}
              initial={botKey}
              bots={Object.fromEntries(
                directory.bots.map((b, i) => [
                  b.id,
                  activeChat(i) ?? {
                    name: b.name,
                    generation: b.generation,
                  },
                ]),
              )}
              add={
                rooms.active
                  ? undefined
                  : (value) => {
                      type(
                        (draft + " Integration result “" + value + "”").slice(
                          0,
                          4000,
                        ),
                      );
                      close();
                      requestAnimationFrame(() => composer.current?.focus());
                    }
              }
            />
          )}
          {modal === "Marketplace" && !connected && (
            <>
              <div className="tabs">
                {["Plugins", "Bots"].map((t) => (
                  <button
                    key={t}
                    className={tab === t ? "white" : ""}
                    onClick={() => {
                      tabs(t);
                      search("");
                    }}
                  >
                    {t === "Plugins" ? <Plug /> : <Face id={0} />}
                    {t}
                  </button>
                ))}
              </div>
              <label className="search">
                <Search />
                <input
                  placeholder={"Search " + tab.toLowerCase()}
                  value={term}
                  onChange={(e) => search(e.target.value)}
                />
              </label>
              <h3>Featured</h3>
              <div className="grid">
                {(tab === "Plugins" ? plugins : list.map((b) => b[0]))
                  .filter((n) => n.toLowerCase().includes(term.toLowerCase()))
                  .map((n) => {
                    const key = id + n,
                      added = access.includes(key);
                    return (
                      <div key={n}>
                        <strong
                          style={{
                            background: colors[plugins.indexOf(n) + 1],
                          }}
                        >
                          {n[0]}
                        </strong>
                        {n}
                        <button
                          onClick={() =>
                            tab === "Bots"
                              ? choose(list.findIndex((b) => b[0] === n))
                              : grant(
                                  added
                                    ? access.filter((k) => k !== key)
                                    : [...access, key],
                                )
                          }
                        >
                          {tab === "Bots" ? (
                            "Open"
                          ) : added ? (
                            <>
                              <Check />
                              Added
                            </>
                          ) : (
                            "Add"
                          )}
                        </button>
                      </div>
                    );
                  })}
              </div>
              <small>Preview for {name} · No accounts connected</small>
            </>
          )}
          {modal === "New note" && (
            <form
              className="work"
              onSubmit={async (e) => {
                e.preventDefault();
                if (!noteDraft.trim()) return;
                if (
                  await chat.post(
                    "send",
                    crypto.randomUUID(),
                    "/save " + noteDraft.trim(),
                  )
                ) {
                  writeNote((prev) => ({ ...prev, [botKey]: "" }));
                  close();
                  place.latest();
                  if (innerWidth <= 900) open(false);
                }
              }}
            >
              <label>
                Note for {name}
                <textarea
                  required
                  autoFocus
                  rows={6}
                  maxLength={3994}
                  value={noteDraft}
                  disabled={chat.sending}
                  onChange={(e) =>
                    writeNote({ ...noteDrafts, [botKey]: e.target.value })
                  }
                />
              </label>
              <small>
                Review the note in chat before saving it to this bot’s Library.
              </small>
              {chat.error && <small role="alert">{chat.error}</small>}
              <button
                className="white"
                disabled={
                  !noteDraft.trim() ||
                  !!occupied ||
                  !!chat.busy ||
                  chat.sending ||
                  !chat.online
                }
              >
                Review note
              </button>
            </form>
          )}
          {modal === "Notes" && (
            <p>
              {connected
                ? chat.last?.text || ""
                : history[id]?.at(-1) || summary}
            </p>
          )}
          {["50s cut", "41s cut"].includes(modal) && (
            <Clip short={modal === "41s cut"} />
          )}
          {modal === "Use computer" && approval?.bot === botKey && approval && (
            <>
              <p>Let {name} use the Linux desktop for this request?</p>
              <p className="computer-request">{approval.text}</p>
              <small>
                It can read the active window and interact with apps and
                signed-in sites. Visible text may appear in chat. Use test
                accounts only. Shared login stays reserved until you release it.
                {chat.auth === "chatgpt" && " What it reads is sent to OpenAI."}
                {chat.auth === "claude" &&
                  " What it reads is sent to Anthropic."}
              </small>
              {problem && <small role="alert">{problem}</small>}
              <button
                disabled={starting}
                className="white"
                onClick={() => void allowComputer(false)}
              >
                {starting ? "Connecting…" : "Allow once"}
              </button>
              <button
                disabled={starting}
                onClick={() => void allowComputer(true)}
              >
                Use shared login once
              </button>
              <button
                disabled={starting}
                onClick={() => {
                  close();
                  send(approval.text, true);
                }}
              >
                Reply without using the computer
              </button>
            </>
          )}
          {connected && ["Memory", "Usage"].includes(modal) && (
            <Preferences
              key={botKey + modal}
              mode={modal}
              bot={botKey}
              generation={chat.generation}
              close={leave}
            />
          )}
          {modal === "New bot" && live && (
            <NewBot
              template={template}
              start={() =>
                surprise(
                  directory.bots.map((b) =>
                    savedPortrait(b.avatar, prefs.options.roundAvatar),
                  ),
                  prefs.options.newBotAvatar,
                )
              }
              hold={startingNow}
              cancel={leave}
              preview={hero}
              portraits={(selected, update, color, tint) => (
                <div className="field">
                  Avatar
                  <div className="looks">
                    {portraits(selected, update, color, tint, true)}
                  </div>
                </div>
              )}
              created={(r, key) => {
                greet(key);
                arrive(key);
                setTimeout(arrive, 5000, "");
                rosterVersion.current++;
                refresh(r);
                filter("");
                choose(
                  r.bots.findIndex((b) => b.id === key),
                  key,
                );
              }}
            />
          )}
          {modal === "New bot" && !live && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (newName.trim()) {
                  update([
                    ...list,
                    [newName.trim(), "My bots", "Ready to help.", "Now"],
                  ]);
                  choose(list.length);
                  nameBot("");
                }
              }}
            >
              <input
                required
                placeholder="Bot name"
                value={newName}
                onChange={(e) => nameBot(e.target.value)}
              />
              <button>Create bot</button>
            </form>
          )}
          {modal === "Snooze until…" && removing && (
            <form
              className="identity"
              onSubmit={(e) => {
                e.preventDefault();
                const until = new Date(
                  String(new FormData(e.currentTarget).get("until")),
                ).getTime();
                if (!Number.isFinite(until) || until <= Date.now()) {
                  setRemoveError("Choose a future time.");
                  return;
                }
                prefs.change({
                  snoozedUntil: {
                    ...Object.fromEntries(snoozed),
                    [removing.id]: until,
                  },
                });
                activeChat(
                  directory.bots.findIndex((b) => b.id === removing.id),
                )?.notify("");
                close();
              }}
            >
              <label>
                Resume alerts for {removing.name}
                <input type="datetime-local" name="until" required />
              </label>
              <small>Local time. Scheduled work continues.</small>
              {removeError && <small role="alert">{removeError}</small>}
              <button>Snooze</button>
            </form>
          )}
          {modal === "New folder" && (
            <form
              className="identity"
              onSubmit={async (e) => {
                e.preventDefault();
                const name = new FormData(e.currentTarget).get("folder");
                if (
                  await mutate("main", {
                    op: "createGroup",
                    name,
                    category: "",
                    ids: [],
                    revision: directory.revision,
                  })
                ) {
                  groupBy("Custom groups");
                  close();
                  try {
                    localStorage.setItem("anybot.grouping", "Custom groups");
                  } catch {}
                } else setRemoveError("Try another folder name.");
              }}
            >
              <label>
                Folder name
                <input required autoFocus name="folder" maxLength={40} />
              </label>
              {removeError && <small role="alert">{removeError}</small>}
              <button>Create folder</button>
            </form>
          )}
          {modal === "Manage group" && section && (
            <form
              className="identity"
              onSubmit={async (e) => {
                e.preventDefault();
                const op =
                  (e.nativeEvent as SubmitEvent).submitter?.getAttribute(
                    "value",
                  ) || "renameGroup";
                const name = String(
                  new FormData(e.currentTarget).get("name"),
                ).trim();
                if (
                  await mutate(section.ids[0] ?? "main", {
                    op,
                    category: section.name,
                    revision: section.revision,
                    ids: section.ids,
                    name,
                  })
                ) {
                  close();
                } else
                  setRemoveError(
                    "Check the group name, active work and shared logins, then reopen this group.",
                  );
              }}
            >
              <label>
                Group name
                <input
                  required
                  maxLength={40}
                  name="name"
                  defaultValue={section.name}
                />
              </label>
              <button value="renameGroup">Rename group</button>
              <button
                type="button"
                disabled={groups.indexOf(section.name) <= 0}
                onClick={() => changeGroupOrder(section.name, -1)}
              >
                Move group up
              </button>
              <button
                type="button"
                disabled={groups.indexOf(section.name) >= groups.length - 1}
                onClick={() => changeGroupOrder(section.name, 1)}
              >
                Move group down
              </button>
              {!!section.ids.length && (
                <>
                  {" "}
                  <small>
                    Pausing includes pinned bots and the main bot. Resume each
                    one from Paused and deleted bots. Schedules stay off.
                  </small>
                  <button value="pauseGroup">
                    Pause {section.ids.length}{" "}
                    {section.ids.length === 1 ? "bot" : "bots"}
                  </button>
                </>
              )}
              {section.name !== "My bots" && (
                <>
                  <small>Removing this folder keeps its bots in My bots.</small>
                  <button value="removeGroup">Remove folder</button>
                </>
              )}
              {removeError && <small role="alert">{removeError}</small>}
            </form>
          )}
          {modal === "Move to…" && removing && (
            <form
              className="identity"
              onSubmit={async (e) => {
                e.preventDefault();
                const category = new FormData(e.currentTarget).get("folder");
                try {
                  await api("preferences", removing.id, {
                    op: "group",
                    category,
                  });
                  await load();
                  close();
                } catch {
                  setRemoveError("Choose a different group name.");
                }
              }}
            >
              <label>
                Group
                <input
                  name="folder"
                  list="folders"
                  required
                  maxLength={40}
                  placeholder="New or existing group"
                />
              </label>
              <datalist id="folders">
                {(directory.folders ?? []).map((group) => (
                  <option key={group} value={group} />
                ))}
              </datalist>
              <small>Choose Custom groups to see sections.</small>
              {removeError && <small>{removeError}</small>}
              <button>Move bot</button>
            </form>
          )}
          {modal === "Replace main bot" && (
            <div className="replace-main">
              {directory.bots.length > 1 ? (
                <>
                  <p>
                    Choose who takes the top spot. {removing?.name} stays in
                    your list with its chat.
                  </p>
                  {directory.bots.map((b, i) =>
                    b.id === directory.featured ? null : (
                      <button
                        className="setting-row"
                        key={b.id}
                        disabled={starting}
                        onClick={async () => {
                          startingNow(true);
                          if (await feature(b.id)) close();
                          startingNow(false);
                        }}
                      >
                        <Face
                          photo={looks.all[localId(b.id)]?.photo}
                          id={avatar(i)}
                          color={tintFor(i)}
                        />
                        <span>{b.name}</span>
                      </button>
                    ),
                  )}
                </>
              ) : (
                <>
                  <p>
                    {removing?.name} is your only bot. Create another one first,
                    then choose it here.
                  </p>
                  <button className="white" onClick={() => show("New bot")}>
                    Create a bot
                  </button>
                </>
              )}
            </div>
          )}
          {modal === putAway && directory.cleanupPending && (
            <div className="inactive-row" role="status">
              <span>
                Cleanup pending
                <small>
                  Some old local files could not be removed. Check file
                  permissions and retry.
                </small>
              </span>
              <button
                onClick={() => void mutate("main", { op: "retryCleanup" })}
              >
                Retry cleanup
              </button>
            </div>
          )}
          {modal === putAway && (
            <PutAway
              bots={directory.inactive ?? []}
              face={awayFace}
              busy={starting}
              back={(b) => void bringBack(b)}
              erase={(b) => {
                remove(b);
                setRemoveError("");
                show("Erase bot");
              }}
            />
          )}
          {["Delete bot", "Erase bot"].includes(modal) && removing && (
            <>
              <DeleteReview
                key={removing.id + modal}
                bot={removing}
                permanent={modal === "Erase bot"}
                busy={starting}
                cancel={close}
                confirm={async (stop, detach) => {
                  if (modal === "Delete bot") {
                    if (await changeState(removing, "trash", stop)) {
                      show("");
                      remove(undefined);
                    } else
                      setRemoveError(
                        "The bot changed. Reopen this menu to check again.",
                      );
                    return;
                  }
                  startingNow(true);
                  try {
                    const next = await api("bots", removing.id, {
                      op: "delete",
                      detach,
                      name: removing.name,
                      generation: removing.generation,
                      revision: removing.identity_revision,
                    });

                    setDrafts((prev) => ({ ...prev, [removing.id]: "" }));
                    void looks
                      .save(localId(removing.id), {})
                      .catch(() =>
                        setRemoveError(
                          "Couldn’t clear this device’s portrait.",
                        ),
                      );
                    rosterVersion.current++;
                    refresh(next);
                    show("");
                    remove(undefined);
                  } catch (e) {
                    setRemoveError((e as Error).message);
                    void load();
                  } finally {
                    startingNow(false);
                  }
                }}
              />
              {removeError && <p role="alert">{removeError}</p>}
            </>
          )}
          {live && modal === "Settings" && (
            <SettingsMenu
              pauseAll={async () => {
                if (
                  await mutate("main", {
                    op: "pauseAll",
                    category: "",
                    ids: directory.bots.map((b) => b.id),
                    revision: directory.revision,
                  })
                )
                  drill(putAway);
              }}
              {...prefs}
              local={chat.local}
              section={settingsPage}
              go={goSettings}
              active={botKey}
              groupControl={groupControl}
              restore={
                directory.inactive?.length || directory.cleanupPending
                  ? () => drill(putAway)
                  : undefined
              }
              bots={directory.bots}
              Face={Face}
              edit={(i) => {
                choose(i);
                show("Bot settings", ["Settings"]);
              }}
              usage={
                connected && botKey ? (
                  <Preferences
                    key={botKey + "Usage"}
                    mode="Usage"
                    bot={botKey}
                    generation={chat.generation}
                    close={() => {}}
                  />
                ) : undefined
              }
              computer={() => {
                watch(false);
              }}
              market={(apps = false) => {
                findIntegration(apps ? "connected-apps" : "");
                drill("Marketplace");
              }}
            />
          )}
          {(modal === "Bot settings" || (!live && modal === "Settings")) && (
            <>
              {modal === "Settings" && (
                <>
                  <Appearance />
                  {live && groupControl}
                </>
              )}
              {connected && chat.identity && (
                <BotIdentity
                  key={botKey}
                  saved={chat.identity}
                  draft={identity}
                  edit={setIdentity}
                  portrait={(value) => (
                    <Face
                      photo={looks.all[localId(directory.bots[id]?.id)]?.photo}
                      id={value.avatar}
                      color={value.color}
                      animated
                    />
                  )}
                  choices={(value, change) =>
                    portraits(
                      value.avatar,
                      (avatar) => change({ avatar }),
                      value.color,
                      (color) => change({ color }),
                    )
                  }
                  picking={picking}
                  pick={pickAvatar}
                  locked={!chat.online || chat.sending}
                  busy={!!chat.busy}
                  error={chat.error}
                  save={(value) =>
                    chat.post("identity", "", undefined, undefined, value)
                  }
                />
              )}
              {connected && (
                <>
                  <button
                    className="bot-alert-setting"
                    role="switch"
                    aria-label="Notifications for this bot"
                    aria-checked={!muted.includes(botKey)}
                    onClick={() => {
                      chat.notify("");
                      toggleMuted(botKey);
                    }}
                  >
                    <span>
                      Notifications
                      <small>
                        {prefs.options.snoozedUntil[botKey] > now
                          ? "Snoozed until " +
                            new Date(
                              prefs.options.snoozedUntil[botKey],
                            ).toLocaleTimeString([], {
                              hour: "numeric",
                              minute: "2-digit",
                            })
                          : "Allow alerts from this bot on this device"}
                      </small>
                    </span>
                    <i />
                  </button>
                  {prefs.storageError && (
                    <small role="alert">
                      This preference applies in this window only.
                    </small>
                  )}
                </>
              )}
              <div className="page-rows">
                <PageRow
                  page="Model"
                  value={
                    answering +
                    (chat.effort ? " · " + levelName(chat.effort) : "")
                  }
                  open={drill}
                />
                {connected && botKey && (
                  <PageRow
                    page="Speaking voice"
                    label="Voice"
                    value={voice}
                    open={drill}
                  />
                )}
                {connected && (
                  <>
                    <PageRow
                      page="Memory"
                      label="Memory & teamwork"
                      open={drill}
                    />
                    <PageRow page="Chat appearance" open={drill} />
                  </>
                )}
                <PageRow page="More settings" open={drill} />
              </div>
            </>
          )}
          {modal === "Speaking voice" && botKey && (
            <VoicePicker
              key={botKey + "Voice"}
              bot={botKey}
              name={chat.identity?.name ?? ""}
            />
          )}
          {modal === "Chat appearance" && (
            <Customize
              key={botKey}
              current={looks.all[localId(botKey)]}
              save={(value) => looks.save(localId(botKey), value)}
            />
          )}
          {modal === "Template & history" && chat.identity && (
            <div className="bot-page">
              <small>
                Instructions stay private to this bot. A template includes them,
                so review it before sharing.
              </small>
              <ProfileReview
                key={botKey}
                bot={botKey}
                value={identity ?? chat.identity}
                restore={(value) => {
                  setIdentity(value);
                  show("Bot settings");
                }}
              />
            </div>
          )}
          {modal === "Model" && (
            <div className="bot-page">
              {!connected && (
                <label>
                  <span className="engine-label">
                    Model <span>for {name}</span>
                  </span>
                  <select aria-label={"Model for " + name}>
                    <option>GPT-6.2 Sol</option>
                    <option>Claude Opus 5.6</option>
                  </select>
                </label>
              )}
              {connected && picker(leave)}
              {connected && chat.unavailable && chat.local && (
                <small role="alert">
                  This model is missing. Choose another, or restore its files.
                </small>
              )}
              {connected && chat.legacy && (
                <small>
                  Restart Posse and reload this window to change models.
                </small>
              )}
              {connected && (
                <div className="page-rows">
                  <PageRow page="Usage" open={drill} />
                  <PageRow page="Accounts" open={openAccounts} />
                </div>
              )}
            </div>
          )}
          {modal === "More settings" && (
            <div className="bot-page">
              {id !== 0 && list[id][1] !== "Group chats" && (
                <label>
                  Custom group
                  <input
                    className="category"
                    key={id}
                    defaultValue={list[id][1]}
                    list="groups"
                    onBlur={(e) => {
                      const value = e.target.value.trim();
                      if (live) {
                        void api("preferences", botKey, {
                          op: "group",
                          category: value,
                        }).then(load, load);
                        return;
                      }
                      if (value && value !== "Group chats")
                        update(
                          list.map((b, i) =>
                            i === id ? [b[0], value, ...b.slice(2)] : b,
                          ),
                        );
                    }}
                  />
                  <datalist id="groups">
                    {[...new Set(list.map((b) => b[1]))]
                      .filter((g) => g && g !== "Group chats")
                      .map((g) => (
                        <option key={g} value={g} />
                      ))}
                  </datalist>
                </label>
              )}
              <div className="page-rows">
                {connected && (
                  <>
                    <PageRow page="Template & history" open={drill} />
                    <PageRow page="Sandbox" open={drill} />
                  </>
                )}
                <PageRow page="Marketplace" open={drill} />
              </div>
              {connected ? (
                <>
                  <button
                    className="data-link"
                    onClick={() => void chat.download()}
                  >
                    <Upload />
                    Export conversation
                  </button>
                  {chat.last && !chat.busy && (
                    <button
                      className="data-link danger"
                      onClick={() => {
                        confirmDelete(chat.last!.id);
                        drill("Clear conversation");
                      }}
                    >
                      <X />
                      Clear conversation
                    </button>
                  )}
                  {/* On the Mac this is one setting for every bot. */}
                  {!native() && <Notifications />}
                  <Devices key={botKey} bot={botKey} />
                  <Receipts key={"changes." + botKey} bot={botKey} />
                  <ClientAccess
                    key={botKey + ":" + chat.generation}
                    bot={botKey}
                    generation={chat.generation}
                  />
                  <small className="shortcuts">
                    ⌘ / Ctrl + 1 or 2 switches chats · / focuses the message · ,
                    opens settings
                  </small>
                </>
              ) : (
                <small>Local interface preview · Sample data only</small>
              )}
            </div>
          )}
          {modal === "Clear conversation" && (
            <>
              <p>
                This will permanently remove {name}’s chat history, Library
                notes, unchanged Library files and local session. Linux browser
                profiles, shared files and other bots’ data will remain. Usage
                totals for this chat will be cleared. Memory and credentials
                stay saved. Integrations will be disabled. Routines and paired
                devices will stay connected.
              </p>
              <div className="actions">
                <button onClick={leave}>Cancel</button>
                <button
                  disabled={
                    chat.sending || chat.last?.id !== deleting || !!chat.busy
                  }
                  onClick={async () => {
                    if (await chat.post("clear", deleting)) close();
                  }}
                >
                  Delete permanently
                </button>
              </div>
              {chat.error && <small role="alert">{chat.error}</small>}
            </>
          )}
          {modal === "Review export" && (
            <Transcript
              key={botKey}
              messages={chat.messages.filter((m) => !m.hello)}
              name={name}
              close={close}
            />
          )}
          {modal === "Share" && (
            <>
              {connected && (
                <button onClick={() => show("Review export")}>
                  <FileText />
                  Review and export conversation
                </button>
              )}
              <small>Copy the latest message</small>
              <button
                onClick={async () => {
                  await navigator.clipboard.writeText(
                    connected
                      ? chat.messages.findLast((m) => m.text)?.text || ""
                      : history[id]?.at(-1) || summary,
                  );
                  close();
                }}
              >
                <Copy />
                Copy
              </button>
            </>
          )}
          {modal === "Voice" && (
            <Dictation
              key={draftKey}
              close={() => show("")}
              add={(text) => {
                type([draft.trim(), text].filter(Boolean).join(" "));
                show("");
              }}
            />
          )}
          {modal === "Add" && (
            <>
              <button
                onClick={() => {
                  fileInput.current?.click();
                  close();
                }}
              >
                <Paperclip />
                Attach files
              </button>
              <button onClick={() => teach(emptySkill())}>
                <svg
                  className="record-task"
                  viewBox="0 0 20 20"
                  aria-hidden="true"
                >
                  <circle
                    cx="10"
                    cy="10"
                    r="8"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.7"
                  />
                  <circle cx="10" cy="10" r="4.7" fill="currentColor" />
                </svg>
                Teach a task
              </button>
            </>
          )}
          {modal === "Task inputs" && preview?.bot === botKey && (
            <TaskInputs
              test={
                directory.bots[id]?.private_display && preview.skill.version
                  ? (steps) => {
                      if (currentBot.current !== botKey) return;
                      rehearse({ bot: botKey, skill: preview.skill, steps });
                      setPreview(undefined);
                      watch(false);
                    }
                  : undefined
              }
              bot={botKey}
              skill={preview.skill}
              insert={(value) => {
                if (preview.replace === draft) {
                  type(value);
                  show("");
                } else insertSkill(value);
                setPreview(undefined);
              }}
            />
          )}
          {modal === "Teach a task" && lesson && (
            <Teach
              skill={lesson}
              bot={botKey}
              change={setLesson}
              insert={prepareSkill}
              saved={() => {
                if (currentBot.current !== botKey) return;
                const timing = lessonTiming.current;
                lessonTiming.current = undefined;
                if (timing && !chat.billed) {
                  const task = { ...lesson, version: lesson.version + 1 };
                  const instructions = requirements(task.steps).length
                    ? undefined
                    : procedure(task, new Map());
                  const prompt =
                    instructions ??
                    "Remind me to review inputs and access for " +
                      task.name +
                      " · v" +
                      task.version;
                  updatePlan(
                    pending(
                      { ...timing, prompt },
                      "Schedule " + task.name + " · v" + task.version,
                    ),
                  );
                }
                close();
                setLesson(undefined);
                setLibrary(true);
                open(true);
                bump((x) => x + 1);
              }}
              observe={
                directory.bots[id]?.private_display
                  ? () => {
                      beforeRecording.current = lesson;
                      setObserving(true);
                      watch(false);
                    }
                  : undefined
              }
            />
          )}
        </Dialog>
      )}
      {modelFrom && connected && (
        <ModelPopover
          source={modelFrom}
          close={() => {
            modelClosed.current = Date.now();
            pickModel(undefined);
          }}
        >
          {picker(() => pickModel(undefined))}
        </ModelPopover>
      )}
    </main>
  );
}
createRoot(document.getElementById("root")!).render(
  live && !sessionStorage.workspace ? <Companion /> : <App />,
);
