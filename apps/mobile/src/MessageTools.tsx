import { useEffect, useRef, useState } from "react";
import {
  Modal,
  ScrollView,
  Text,
  TextInput,
  Pressable,
  View,
  StyleSheet,
  Alert,
} from "react-native";
import { randomUUID } from "expo-crypto";
import {
  canPublish,
  canModerate,
  channelRoles,
  emojis,
  messageClient,
  parseChatPayload,
  t,
  writableThread,
  type GroupInfo,
  type MessageActivity,
  type ChannelTeam,
  type LocaleCode,
  type ReactionEmoji,
  type ChannelRole,
} from "@logoshome/shared";
import { api, getApiBase, getToken } from "./api";
import { encryptMobileMessage } from "./session-crypto";
import { encryptGroupFanout } from "./group-fanout";

type Row = MessageActivity & { id: string; expiresAt: number | null; senderUserId?: string | null };
type Thread = {
  id: string;
  title: string | null;
  kind: string;
  membership: { role: string };
  group?: GroupInfo;
  subscriberCount?: number;
  peers?: { nickname?: string | null; uid?: string | null }[];
  peerUserIds?: string[];
  disappearingTtlSec: number | null;
};
type Screen = "actions" | "edit" | "recall" | "forward" | "team";
export function useMessageTools(opts: {
  locale: LocaleCode;
  selected: Thread | null;
  threads: Thread[];
  self: string | null;
  messages: Row[];
  plaintexts: Record<string, string>;
  muted: boolean;
  refresh: () => Promise<void>;
  reload: (id: string) => Promise<void>;
  open: (id: string) => void;
}) {
  const { locale, selected, threads, self, messages, plaintexts, muted } = opts;
  const [screen, setScreen] = useState<Screen>();
  const [team, setTeam] = useState<ChannelTeam>();
  const [picked, setPicked] = useState<Row[]>([]);
  const [many, setMany] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [target, setTarget] = useState("");
  const [locked, setLocked] = useState(false);
  const cache = useRef(new Map<string, string>());
  const retry = useRef(new Map<string, () => Promise<void>>());
  const path = "/v1/chat/channels/" + selected?.id + "/team";
  const label = (key: string) => t(locale, "msg." + key);
  const close = () => {
    setPicked([]);
    setMany(false);
    setScreen(undefined);
    setTarget("");
    setLocked(false);
    retry.current.clear();
  };
  useEffect(close, [selected?.id]);
  useEffect(() => {
    cache.current.clear();
  }, [self]);
  const key = (m: MessageActivity & { id: string }) => m.id + "." + (m.editedAt ?? 0);
  const client = messageClient({
    api,
    getToken,
    apiUrl: (path) => getApiBase() + path,
    uuid: randomUUID,
    encryptChatMessage: encryptMobileMessage,
    encryptGroupFanout,
    media: () => import("@logoshome/crypto"),
    remember(m, plain) {
      if (m.expiresAt && m.expiresAt <= Date.now()) return;
      if (cache.current.size >= 100) cache.current.delete(cache.current.keys().next().value!);
      cache.current.set(key(m), plain);
    },
  });
  const ids = new Set(picked.map((m) => m.id));
  const rows = messages.filter((m) => ids.has(m.id));
  const first = rows[0];
  const payload = first && parseChatPayload(plaintexts[first.id]);
  const own = !!self && first?.senderUserId === self;
  const canRemove = rows.every(
    (m) =>
      m.senderUserId === self ||
      (selected?.kind === "channel" && canModerate(selected.membership.role)),
  );
  function openActions(m: Row) {
    if (many) {
      if (ids.has(m.id)) {
        if (picked.length === 1) close();
        else setPicked(picked.filter((x) => x.id !== m.id));
      } else if (picked.length < 20) setPicked([...picked, m]);
      else Alert.alert(label("limit"));
    } else {
      setPicked([m]);
      setScreen("actions");
    }
  }
  async function run(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    try {
      await action();
    } catch {
      Alert.alert(label("failed"));
    } finally {
      setBusy(false);
    }
  }
  function react(m: Row, emoji: ReactionEmoji) {
    if (!selected || muted) return;
    void run(async () => {
      await client.changeMessage(selected.id, m.id, {
        action: "react",
        emoji: m.reactions?.some((r) => r.emoji === emoji && r.mine) ? null : emoji,
      });
      close();
      await opts.reload(selected.id);
    });
  }
  function manage(userId?: string, role?: ChannelRole | "remove") {
    void run(async () => {
      if (userId && team) {
        await api(path, {
          method: "PATCH",
          body: JSON.stringify({ userId, role, revision: team.revision }),
        });
        await opts.refresh();
      }
      setTeam(await api<ChannelTeam>(path));
      setScreen("team");
    });
  }
  function apply() {
    void run(async () => {
      if (!selected || !self || !rows.length || rows.length !== picked.length) throw Error();
      const dest = threads.find((c) => c.id === target);
      setLocked(true);
      for (const m of rows) {
        if (
          m.recalledAt ||
          m.editedAt !== picked.find((v) => v.id === m.id)?.editedAt ||
          (m.expiresAt != null && m.expiresAt <= Date.now())
        )
          throw Error();
        const raw = plaintexts[m.id];
        if (screen === "recall")
          await client.changeMessage(selected.id, m.id, { action: "recall" });
        else if (screen === "edit")
          await client.editText(selected, self, m, raw ?? "", text.trim());
        else if (dest && m.expiresAt == null && raw && raw !== "[ciphertext]") {
          const send =
            retry.current.get(m.id) ?? (await client.prepareForward(selected.id, raw, dest, self));
          retry.current.set(m.id, send);
          await send();
        } else throw Error();
        setPicked((prev) => prev.filter((p) => p.id !== m.id));
      }
      close();
      if (dest) opts.open(dest.id);
      else await opts.reload(selected.id);
    });
  }
  const button = (name: string, press: () => void, disabled = false, active = false) => (
    <Pressable
      key={name}
      accessibilityRole="button"
      disabled={busy || disabled}
      onPress={press}
      style={[s.button, active && s.active, (busy || disabled) && { opacity: 0.5 }]}
    >
      <Text style={s.label}>{name}</Text>
    </Pressable>
  );
  const bulk = (
    <View style={s.row}>
      {many && button(label("cancel") + " · " + picked.length, close)}
      {rows.length > 0 && canRemove && button(label("recall"), () => setScreen("recall"))}
      {rows.length > 0 &&
        rows.every((m) => m.expiresAt == null) &&
        button(label("forward"), () => setScreen("forward"))}
    </View>
  );
  const dialog = (
    <Modal
      visible={!!screen}
      animationType="slide"
      transparent
      onRequestClose={() => {
        if (!busy) close();
      }}
    >
      <View style={s.shade}>
        <View style={s.sheet}>
          <ScrollView keyboardShouldPersistTaps="handled">
            {screen === "team" ? (
              <>
                <Text style={s.title}>{label("team")}</Text>
                <Text>{label("roles")}</Text>
                {team?.readers.map((r) => (
                  <View key={r.userId}>
                    <Text style={s.title}>
                      {r.nickname} · {r.uid}
                    </Text>
                    <View style={s.row}>
                      {channelRoles.map((role) =>
                        button(
                          label(role),
                          () => manage(r.userId, role),
                          role === r.role,
                          role === r.role,
                        ),
                      )}
                      {button(t(locale, "channel.remove"), () =>
                        Alert.alert(r.nickname || r.uid, t(locale, "channel.removeHint"), [
                          { text: label("cancel"), style: "cancel" },
                          {
                            text: t(locale, "channel.remove"),
                            style: "destructive",
                            onPress: () => manage(r.userId, "remove"),
                          },
                        ]),
                      )}
                    </View>
                  </View>
                ))}
              </>
            ) : screen === "actions" && first ? (
              <>
                {!muted && (
                  <View style={s.row}>
                    {emojis.map((emoji) =>
                      button(
                        emoji,
                        () => react(first, emoji),
                        false,
                        first.reactions?.some((r) => r.mine && r.emoji === emoji),
                      ),
                    )}
                  </View>
                )}
                {own &&
                  !muted &&
                  payload?.kind === "text" &&
                  (selected?.kind !== "channel" || canPublish(selected.membership.role)) &&
                  button(label("edit"), () => {
                    setText(payload.text);
                    setScreen("edit");
                  })}
                {button(label("select"), () => {
                  setMany(true);
                  setScreen(undefined);
                })}
                {bulk}
              </>
            ) : screen === "forward" ? (
              <>
                <Text style={s.title}>
                  {label("forward")} · {picked.length}
                </Text>
                <Text>{label("privacy")}</Text>
                {threads
                  .filter((c) => c.id !== selected?.id && writableThread(c, self ?? ""))
                  .map((c) => (
                    <View key={c.id}>
                      {button(
                        c.title || c.peers?.[0]?.nickname || c.peers?.[0]?.uid || c.id,
                        () => setTarget(c.id),
                        locked,
                        target === c.id,
                      )}
                    </View>
                  ))}
                {button(label("forward"), apply, !target)}
              </>
            ) : screen === "edit" ? (
              <>
                <TextInput
                  multiline
                  style={s.button}
                  autoFocus
                  value={text}
                  onChangeText={setText}
                />
                {button(label("save"), apply, !text.trim())}
              </>
            ) : screen === "recall" ? (
              <>
                <Text>{label("confirm")}</Text>
                {button(label("recall") + " · " + picked.length, apply)}
              </>
            ) : null}
            {button(label("cancel"), close)}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
  return {
    dialog,
    openActions,
    ids,
    many,
    bulk,
    react,
    manage,
    remembered: (m: Row) => {
      if (m.recalledAt) {
        cache.current.delete(key(m));
        return "";
      }
      return cache.current.get(key(m));
    },
  };
}
const s = StyleSheet.create({
  shade: { flex: 1, backgroundColor: "#08252066", justifyContent: "flex-end" },
  sheet: {
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    backgroundColor: "#fff",
    padding: 18,
    paddingBottom: 40,
    maxHeight: "85%",
  },
  row: { flexDirection: "row", flexWrap: "wrap", gap: 4 },
  title: { fontSize: 17, fontWeight: "600", marginVertical: 12, color: "#124837" },
  label: { fontSize: 15, color: "#124837", fontWeight: "600" },
  button: {
    paddingHorizontal: 10,
    marginVertical: 4,
    minHeight: 44,
    borderRadius: 14,
    backgroundColor: "#eef5f1",
    justifyContent: "center",
    alignItems: "center",
  },
  active: { backgroundColor: "#9eddc7" },
});
