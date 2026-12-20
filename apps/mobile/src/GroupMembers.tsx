import { useState, useEffect } from "react";
import {
  Modal,
  View,
  Text,
  Pressable,
  TextInput,
  FlatList,
  StyleSheet,
  SafeAreaView,
  Alert,
} from "react-native";
import { groupPermissions, t, type GroupChange, type GroupInfo } from "@logoshome/shared";
import { api } from "./api";
import { useLocale } from "./locale";

type Person = { userId: string; nickname?: string | null; uid?: string | null };
export function GroupMembers({
  group,
  id,
  peers,
  self,
  refresh,
  leave,
}: {
  group: GroupInfo;
  id: string;
  peers: Person[];
  self: string;
  refresh: () => Promise<void>;
  leave: () => void;
}) {
  const { locale } = useLocale();
  const tr = (key: string) => t(locale, "group." + key);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState("");
  const [friends, setFriends] = useState<Person[] | null>(null);
  const [filter, setFilter] = useState<"all" | "team" | "restricted">("all");
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!open) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 15000);
    return () => clearInterval(timer);
  }, [open]);
  const byId = new Map(group.members.map((m) => [m.userId, m]));
  const me = byId.get(self);
  const rosters = {
    all: group.members,
    team: group.members.filter((m) => m.role !== "member"),
    restricted: group.members.filter((m) => (m.mutedUntil ?? 0) > now),
  };
  const manager = me && groupPermissions(me, undefined).includes("add");
  const adding = !!manager && !!friends;
  const people = new Map(peers.map((p) => [p.userId, p]));
  const rows: Person[] = adding
    ? friends.filter((p) => !byId.has(p.userId))
    : rosters[filter].map((m) =>
        m.userId === self ? { userId: self, nickname: tr("you") } : (people.get(m.userId) ?? m),
      );
  function clear() {
    setFilter("all");
    setActive("");
    setQuery("");
    setFriends(null);
  }
  function close() {
    if (!busy) {
      setOpen(false);
      clear();
    }
  }
  async function add() {
    setBusy(true);
    try {
      const res = await api<{
        friends: { user: { id: string; nickname?: string | null; uid: string } }[];
      }>("/v1/friends");
      clear();
      setFriends(res.friends.map(({ user }) => ({ ...user, userId: user.id })));
    } catch {
      Alert.alert(tr("failed"));
    } finally {
      setBusy(false);
    }
  }
  async function apply(change: GroupChange) {
    setBusy(true);
    try {
      await api("/v1/chat/conversations/" + id + "/members", {
        method: "POST",
        body: JSON.stringify(change),
      });
      clear();
      if (change.action === "leave") {
        setOpen(false);
        leave();
      }
      await refresh();
    } catch (e) {
      setActive("");
      Alert.alert(tr(e instanceof Error && e.message === "group_changed" ? "changed" : "failed"));
      await refresh().catch(() => {});
    } finally {
      setBusy(false);
    }
  }
  function confirm(person: Person, action: GroupChange["action"], hours?: GroupChange["hours"]) {
    const hint = ["remove", "leave", "transfer", "add", "mute", "promote"].includes(action)
      ? tr(action + "Hint")
      : "";
    const title = tr(action) + (hours ? " · " + tr(String(hours)) : "");
    Alert.alert(
      title,
      [person.nickname || person.uid || person.userId, person.nickname && person.uid, hint]
        .filter(Boolean)
        .join("\n"),
      [
        { text: tr("cancel"), style: "cancel" },
        {
          text: tr("confirm"),
          style: ["leave", "remove", "transfer"].includes(action) ? "destructive" : "default",
          onPress: () =>
            void apply({ action, hours, userId: person.userId, revision: group.revision }),
        },
      ],
    );
  }
  const button = (label: string, press: () => void, key = label) => (
    <Pressable
      key={key}
      accessibilityRole="button"
      disabled={busy}
      style={s.action}
      onPress={press}
    >
      <Text style={s.link}>{label}</Text>
    </Pressable>
  );
  return (
    <>
      {button(tr("title") + " · " + group.members.length + "  ›", () => {
        setOpen(true);
        void refresh().catch(() => Alert.alert(tr("failed")));
      })}
      <Modal
        visible={open}
        presentationStyle="pageSheet"
        animationType="slide"
        onRequestClose={close}
      >
        <SafeAreaView style={s.sheet}>
          <View style={s.bar}>
            <Text style={s.heading}>{tr(adding ? "add" : "title")}</Text>
            {button(adding ? tr("cancel") : t(locale, "landing.close"), adding ? clear : close)}
          </View>
          <TextInput
            style={s.search}
            value={query}
            placeholderTextColor="#4f6865"
            placeholder={tr("search")}
            onChangeText={setQuery}
          />
          {manager && !adding && button("＋ " + tr("add"), () => void add())}
          {!adding && (
            <View style={s.actions}>
              {(["all", "team", "restricted"] as const).map((key) => (
                <Pressable
                  key={key}
                  accessibilityRole="button"
                  accessibilityState={{ selected: filter === key }}
                  onPress={() => {
                    setFilter(key);
                    setActive("");
                    setQuery("");
                  }}
                  style={[
                    s.action,
                    { flex: 1, paddingHorizontal: 3 },
                    filter === key && { backgroundColor: "#11534c" },
                  ]}
                >
                  <Text style={[s.link, filter === key && { color: "#fff" }]}>
                    {tr(key)} {rosters[key].length}
                  </Text>
                </Pressable>
              ))}
            </View>
          )}
          <FlatList
            keyboardShouldPersistTaps="handled"
            keyExtractor={(p) => p.userId}
            data={rows.filter(
              (p) =>
                [p.nickname, p.uid].some((v) =>
                  v?.toLowerCase().includes(query.trim().toLowerCase()),
                ) || !query.trim(),
            )}
            ListEmptyComponent={
              <Text style={s.hint}>{tr(adding && !query ? "noFriends" : "none")}</Text>
            }
            renderItem={({ item }) => {
              const m = byId.get(item.userId);
              const actions = me ? groupPermissions(me, m, now).filter((a) => a !== "leave") : [];
              const muted = (m?.mutedUntil ?? 0) > now;
              return (
                <View>
                  <Pressable
                    style={s.bar}
                    disabled={busy || !actions.length}
                    onPress={() =>
                      adding
                        ? confirm(item, "add")
                        : setActive(active === item.userId ? "" : item.userId)
                    }
                  >
                    <View style={{ flex: 1 }}>
                      <Text style={s.name}>{item.nickname || item.uid || item.userId}</Text>
                      {item.nickname && item.uid && (
                        <Text style={{ color: "#46645e", fontSize: 12 }}>{item.uid}</Text>
                      )}
                    </View>
                    <Text style={s.detail}>
                      {m
                        ? muted
                          ? tr("muted") + " " + new Date(m.mutedUntil!).toLocaleString(locale)
                          : tr(m.role)
                        : "＋"}
                      {actions.length && !adding ? "  ›" : ""}
                    </Text>
                  </Pressable>
                  {!adding && active === item.userId && (
                    <View style={s.actions}>
                      {actions.map((action) =>
                        action === "mute"
                          ? ([1, 24, 168] as const).map((h) =>
                              button(tr("mute") + " · " + tr(String(h)), () =>
                                confirm(item, action, h),
                              ),
                            )
                          : button(tr(action), () => confirm(item, action)),
                      )}
                    </View>
                  )}
                </View>
              );
            }}
          />
          {adding ? (
            <Text style={s.hint}>{tr("addHint")}</Text>
          ) : me?.role === "owner" ? (
            <Text style={s.hint}>{tr("ownerHint")}</Text>
          ) : (
            button(tr("leave"), () => confirm({ userId: self, nickname: tr("you") }, "leave"))
          )}
        </SafeAreaView>
      </Modal>
    </>
  );
}
const s = StyleSheet.create({
  sheet: { flex: 1, backgroundColor: "#faf9f4" },
  bar: { flexDirection: "row", alignItems: "center", gap: 8, padding: 12, minHeight: 56 },
  name: { fontSize: 16, fontWeight: "600", color: "#173d3a" },
  detail: { color: "#34675d", maxWidth: "55%" },
  heading: { flex: 1, color: "#143f3e", fontSize: 21, fontWeight: "700" },
  search: {
    fontSize: 16,
    borderRadius: 14,
    backgroundColor: "#e7efeb",
    paddingHorizontal: 14,
    color: "#173d3a",
    height: 46,
    marginHorizontal: 12,
    marginBottom: 8,
  },
  action: {
    minHeight: 44,
    paddingHorizontal: 12,
    justifyContent: "center",
    alignItems: "center",
    backgroundColor: "#e2efeb",
    borderRadius: 14,
  },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: 8, padding: 8 },
  link: { color: "#11534c", fontWeight: "600" },
  hint: { color: "#46645e", textAlign: "center", padding: 14 },
});
