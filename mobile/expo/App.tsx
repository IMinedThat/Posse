import { delivery, type PendingMessage } from "./outbox";
import React, { useEffect, useState } from "react";
import {
  Alert,
  AppState,
  useColorScheme,
  ScrollView,
  Text,
  TextInput,
  Pressable,
  View,
  KeyboardAvoidingView,
  Platform,
} from "react-native";
import * as Crypto from "expo-crypto";
import * as Store from "expo-secure-store";
import * as Notifications from "expo-notifications";
import * as Tasks from "expo-task-manager";
import * as Background from "expo-background-task";
const origin = process.env.EXPO_PUBLIC_WORKSPACE;
const task = "personal-ai-reconnect";
type Session = {
  token: string;
  conversation: string;
  origin: string;
};
type Queued = PendingMessage & { conversation: string; denied?: boolean };
class ReadOnly extends Error {}
type Feed = {
  pushEnabled?: boolean;
  review?: { id: string; ticket: number; body: string };
  name: string;
  generation: number;
  identityRevision: number;
  turns: { id: string; prompt: string; reply: string; status: string }[];
};
async function post(route: string, token: string, body: object = {}) {
  if (!origin || !/^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(origin))
    throw Error("Set a trusted HTTPS workspace when building.");
  const abort = new AbortController();
  const timeout = setTimeout(() => abort.abort(), 12000);
  try {
    const res = await fetch(origin + route, {
      method: "POST",
      headers: { authorization: "Bearer " + token },
      body: JSON.stringify(body),
      redirect: "error",
      signal: abort.signal,
    });
    if (res.status === 403) throw new ReadOnly("This device is read-only.");
    if (!res.ok)
      throw Error(
        res.status === 401
          ? "Pair again"
          : res.status === 409
            ? "Bot busy"
            : "Reconnect to your server",
      );
    return res.json();
  } finally {
    clearTimeout(timeout);
  }
}
async function load(): Promise<Session | null> {
  const value = await Store.getItemAsync("session");
  if (!value) return null;
  const stored = JSON.parse(value);
  return stored.origin === origin ? stored : null;
}
const route = (s: Session) => "/companion?conversation=" + s.conversation;
const fetchFeed = (s: Session): Promise<Feed> => post(route(s), s.token);
const cursor = (f: Feed) => {
  const t = f.turns.at(-1);
  return t ? t.id + "." + t.status : "empty";
};
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldPlaySound: false,
    shouldSetBadge: false,
    shouldShowBanner: true,
    shouldShowList: true,
  }),
});
Tasks.defineTask(task, async () => {
  try {
    const session = await load();
    if (session) {
      const feed = await fetchFeed(session);
      const last = cursor(feed);
      if (
        last.endsWith(".done") &&
        last !== (await Store.getItemAsync("cursor")) &&
        (await load())?.token === session.token
      ) {
        await Notifications.scheduleNotificationAsync({
          content: { title: "Posse", body: "A reply is ready." },
          trigger: null,
        });
        await Store.setItemAsync("cursor", last);
      }
    }
    return Background.BackgroundTaskResult.Success;
  } catch {
    return Background.BackgroundTaskResult.Failed;
  }
});
export default function App() {
  const light = useColorScheme() === "light";
  const ink = light ? "#191c21" : "#f5f5f5";
  const accent = light ? "#205486" : "#aaceff";
  const scroll = React.useRef<React.ComponentRef<typeof ScrollView>>(null);
  const follow = React.useRef(true);
  // Each pairing gets its own object, even when pairing the same chat again.
  const current = React.useRef<Session | null>(null);
  const changingAlerts = React.useRef(false);
  const [queued, queue] = useState<Queued | null>(null);
  const attempt = React.useRef<Queued | null>(null);
  async function stage(item: Queued | null) {
    const owner = current.current;
    if (item) await Store.setItemAsync("outbox", JSON.stringify(item));
    else await Store.deleteItemAsync("outbox");
    if (current.current !== owner) return;
    attempt.current = item;
    queue(item);
  }
  const [s, set] = useState<Session | null>(null),
    [feed, show] = useState<Feed>(),
    [text, type] = useState(""),
    [status, note] = useState(""),
    [busy, lock] = useState(true);
  const forget = async () => {
    if (!s || current.current !== s) return;
    current.current = null;
    lock(true);
    attempt.current = null;
    queue(null);
    follow.current = true;
    set(null);
    show(undefined);
    type("");
    note("");
    void post(route(s), s.token, { op: "push", pushToken: null }).catch(
      () => {},
    );
    try {
      await Store.deleteItemAsync("session");
      await Store.deleteItemAsync("outbox");
      await Store.deleteItemAsync("cursor");
      if (await Tasks.isTaskRegisteredAsync(task))
        await Background.unregisterTaskAsync(task);
    } catch {
      note("Couldn’t clear this device. Revoke it on your computer.");
    } finally {
      lock(false);
    }
  };
  useEffect(() => {
    let active = true;
    void load()
      .then(async (session) => {
        const cached = session && (await Store.getItemAsync("outbox"));
        if (!active) return;
        if (session && cached) {
          const item: Queued = JSON.parse(cached);
          if (item.conversation === session.conversation) {
            attempt.current = item;
            queue(item);
          } else if (!item.conversation) {
            // Earlier versions stored no destination. Require an explicit send.
            type(item.text);
          }
        }
        current.current = session;
        set(session);
      })
      .catch(() => active && note("Unlock your device."))
      .finally(() => active && lock(false));
    return () => {
      active = false;
    };
  }, []);
  useEffect(() => {
    if (!s) return;
    let active = true,
      reading = false;
    const paired = () => active && current.current === s;
    const refresh = async () => {
      if (!paired() || reading || AppState.currentState !== "active") return;
      reading = true;
      try {
        const data = await fetchFeed(s);
        if (!paired()) return;
        show(data);
        await Store.setItemAsync("cursor", cursor(data));
        if (!paired()) return;
        const pending = attempt.current;
        if (!pending) return note("");
        if (pending.conversation !== s.conversation || pending.denied) return;
        const state = delivery(pending, data);
        if (state === "conflict")
          return note(
            "The bot changed or the message expired. Return to draft to review.",
          );
        if (state === "retry") {
          const { conversation, ...message } = pending;
          try {
            await post(route(s), s.token, message);
          } catch (e) {
            if (!(e instanceof ReadOnly)) throw e;
            if (!paired() || attempt.current !== pending) return;
            // Stop retries immediately, including while secure storage is busy.
            const draft = { ...pending, denied: true };
            attempt.current = draft;
            queue(draft);
            await Store.setItemAsync("outbox", JSON.stringify(draft));
            return;
          }
        }
        if (!paired() || attempt.current !== pending) return;
        await stage(null);
        if (!paired()) return;
        follow.current = true;
        note("");
      } catch (e) {
        if (paired()) {
          if (e instanceof Error && e.message === "Pair again") await forget();
          note(String(e));
        }
      } finally {
        reading = false;
      }
    };
    const state = AppState.addEventListener("change", () => void refresh());
    const push = Notifications.addNotificationResponseReceivedListener(
      () => void refresh(),
    );
    void refresh();
    const timer = setInterval(refresh, 3000);
    return () => {
      active = false;
      state.remove();
      push.remove();
      clearInterval(timer);
    };
  }, [s]);
  async function send() {
    lock(true);
    try {
      if (!s) {
        const data = await post("/pair", text.trim());
        await stage(null);
        const session = { ...data, origin };
        await Store.setItemAsync("session", JSON.stringify(session));
        current.current = session;
        set(session);
      } else if (feed) {
        if (attempt.current || text.trim().startsWith("/"))
          return note("Wait for pending delivery and use a plain message.");
        await stage({
          conversation: s.conversation,
          id: Crypto.randomUUID(),
          text: text.trim(),
          generation: feed.generation,
          identityRevision: feed.identityRevision,
          created: Date.now(),
        });
        if (current.current !== s) return;
      }
      type("");
      note("");
    } catch (e) {
      if (current.current === s) note(String(e));
    } finally {
      if (!s || current.current === s) lock(false);
    }
  }
  async function notifications(mode: "push" | "poll" | "off") {
    if (!s || current.current !== s || changingAlerts.current) return;
    changingAlerts.current = true;
    try {
      if (mode === "off") {
        await post(route(s), s.token, { op: "push", pushToken: null });
        if (current.current === s) note("Push disabled.");
        return;
      }
      if (mode === "push" && Platform.OS === "android")
        await Notifications.setNotificationChannelAsync("default", {
          name: "Posse",
          importance: Notifications.AndroidImportance.DEFAULT,
        });
      if (!(await Notifications.requestPermissionsAsync()).granted)
        return note("Allow notifications in Settings.");
      if (current.current !== s) return;
      if (mode === "poll") {
        await post(route(s), s.token, { op: "push", pushToken: null });
        if (current.current !== s) return;
        await Background.registerTaskAsync(task, { minimumInterval: 15 });
        if (current.current === s) note("Background alerts enabled.");
        return;
      }
      const projectId = process.env.EXPO_PUBLIC_PROJECT_ID;
      if (!projectId) return note("Missing push project ID.");
      const token = await Notifications.getExpoPushTokenAsync({ projectId });
      const polling = await Tasks.isTaskRegisteredAsync(task);
      if (current.current !== s) return;
      if (polling) await Background.unregisterTaskAsync(task);
      if (current.current !== s) return;
      await post(route(s), s.token, { op: "push", pushToken: token.data });
      if (current.current === s) note("Push enabled.");
    } catch {
      if (current.current === s)
        note("Couldn’t change alerts. Check the device and server.");
    } finally {
      changingAlerts.current = false;
    }
  }
  async function decide(op: string) {
    if (!s || !feed?.review) return;
    const { id, ticket } = feed.review;
    lock(true);
    try {
      await post(route(s), s.token, { op, id, ticket });
      if (current.current !== s) return;
      const data = await fetchFeed(s);
      if (current.current !== s) return;
      show(data);
      note("");
    } catch {
      if (current.current === s)
        note("Check the latest status before retrying.");
    } finally {
      if (current.current === s) lock(false);
    }
  }
  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === "ios" ? "padding" : "height"}
      style={{
        flex: 1,
        backgroundColor: light ? "#fff" : "#101010",
        padding: 22,
        paddingTop: 65,
      }}
    >
      <Text style={{ fontWeight: "600", color: ink, fontSize: 24 }}>
        {s ? feed?.name || "Connecting…" : "Pair your bot"}
      </Text>
      {s && (
        <View
          style={{
            flexDirection: "row",
            justifyContent: "space-between",
            marginVertical: 14,
          }}
        >
          <Pressable
            accessibilityRole="button"
            hitSlop={10}
            onPress={() => void notifications("poll")}
          >
            <Text style={{ color: accent }}>Background alerts</Text>
          </Pressable>
          <Pressable accessibilityRole="button" hitSlop={10} onPress={forget}>
            <Text style={{ color: ink }}>Disconnect</Text>
          </Pressable>
        </View>
      )}
      {s && feed?.pushEnabled && process.env.EXPO_PUBLIC_PROJECT_ID && (
        <Pressable
          onPress={() =>
            Alert.alert(
              "Push alerts",
              "Send the device token and generic alerts through Expo. Messages stay private.",
              [
                { text: "Cancel" },
                { text: "Disable", onPress: () => void notifications("off") },
                { text: "Enable", onPress: () => void notifications("push") },
              ],
            )
          }
        >
          <Text style={{ color: accent, paddingVertical: 10 }}>
            Push notifications
          </Text>
        </Pressable>
      )}
      <ScrollView
        ref={scroll}
        scrollEventThrottle={100}
        onScroll={({ nativeEvent: e }) => {
          follow.current =
            e.contentSize.height -
              e.contentOffset.y -
              e.layoutMeasurement.height <
            80;
        }}
        onContentSizeChange={() => {
          if (follow.current) scroll.current?.scrollToEnd({ animated: false });
        }}
        style={{ flex: 1 }}
      >
        {!s && (
          <Text
            style={{ color: ink, fontSize: 16, lineHeight: 24, marginTop: 18 }}
          >
            Open Bot settings on your computer, choose Paired devices, then
            create a single-use code for this chat.
          </Text>
        )}
        {s && feed && !feed.turns.length && (
          <Text style={{ color: ink, fontSize: 16, marginTop: 18 }}>
            Send your first message to {feed.name}.
          </Text>
        )}
        {feed?.turns.map((t) => (
          <View key={t.id} style={{ marginVertical: 14 }}>
            <Text
              style={{
                alignSelf: "flex-end",
                color: ink,
                backgroundColor: light ? "#dce7f8" : "#303030",
                borderRadius: 18,
                padding: 12,
              }}
            >
              {t.prompt}
            </Text>
            <Text
              selectable
              style={{ color: ink, lineHeight: 23, marginTop: 16 }}
            >
              {t.reply || t.status}
            </Text>
          </View>
        ))}
        {feed?.review && (
          <View key={feed.review.id}>
            <Text style={{ color: ink, fontWeight: "600" }}>
              Save Reply-{feed.review.ticket}.txt to Library?
            </Text>
            <Text selectable style={{ color: ink, marginVertical: 12 }}>
              {feed.review.body}
            </Text>
            <View
              style={{ flexDirection: "row", justifyContent: "space-between" }}
            >
              {["denyFile", "approveFile"].map((op) => (
                <Pressable
                  disabled={busy}
                  key={op}
                  onPress={() => void decide(op)}
                >
                  <Text style={{ color: accent, padding: 12 }}>
                    {op === "denyFile" ? "Deny" : "Save once"}
                  </Text>
                </Pressable>
              ))}
            </View>
          </View>
        )}
      </ScrollView>
      {queued && (
        <Pressable
          onPress={async () => {
            await stage(null);
            if (current.current !== s) return;
            type(queued.text);
            note(
              "Check recent messages before resending. An in-flight request may arrive.",
            );
          }}
        >
          <Text style={{ color: ink }}>
            {queued.denied
              ? "Read-only device. Message not sent"
              : "Waiting to send"}{" "}
            · {queued.text} · Return to draft
          </Text>
        </Pressable>
      )}
      <Text style={{ color: light ? "#874608" : "#ffd3b4" }}>{status}</Text>
      <View
        style={{ flexDirection: "row", alignItems: "center", marginBottom: 20 }}
      >
        <TextInput
          value={text}
          onChangeText={type}
          secureTextEntry={!s}
          autoCapitalize="none"
          autoCorrect={false}
          editable={!busy && !queued}
          accessibilityLabel={s ? "Message your bot" : "Single-use code"}
          placeholderTextColor={light ? "#4e5764" : "#aaa"}
          placeholder={s ? "Message your bot" : "Single-use code"}
          maxLength={4000}
          style={{
            flex: 1,
            padding: 14,
            color: ink,
            backgroundColor: light ? "#f1f2f4" : "#252525",
            borderRadius: 22,
          }}
        />
        <Pressable
          accessibilityRole="button"
          disabled={!!queued || busy || !text.trim() || (!!s && !feed)}
          onPress={send}
        >
          <Text style={{ color: ink, padding: 14 }}>{s ? "Send" : "Pair"}</Text>
        </Pressable>
      </View>
    </KeyboardAvoidingView>
  );
}
