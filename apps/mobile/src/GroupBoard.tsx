import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, Pressable, Share, StyleSheet, Text, TextInput, View } from "react-native";
import {
  groupInviteLink,
  channelInviteLink,
  canPublish,
  groupInviteToken,
  mayManageGroup,
  t,
  type GroupBoard,
  type GroupPreview,
  type BoardEdit,
} from "@logoshome/shared";
import { api } from "./api";
import { useLocale } from "./locale";

function action(label: string, run: () => void, primary = false, disabled = false) {
  return (
    <Pressable
      accessibilityRole="button"
      key={label}
      disabled={disabled}
      style={[s.button, primary && s.primary, disabled && { opacity: 0.6 }]}
      onPress={run}
    >
      <Text style={[s.label, primary && { color: "white" }]}>{label}</Text>
    </Pressable>
  );
}
export function JoinGroup({ open }: { open: (id: string) => void }) {
  const { locale } = useLocale();
  const tr = (key: string) => t(locale, "board." + key);
  const [input, setInput] = useState("");
  const [active, setActive] = useState(false);
  const [busy, setBusy] = useState(false);
  const [info, setInfo] = useState<GroupPreview>();
  async function lookup(apply = false) {
    const token = groupInviteToken(input);
    if (!token) return Alert.alert(tr("invalid"));
    setBusy(true);
    try {
      setInfo(
        await api<GroupPreview>("/v1/chat/group-invite", {
          method: "POST",
          body: JSON.stringify({ token, apply }),
        }),
      );
    } catch (e) {
      setInfo(undefined);
      Alert.alert(
        e instanceof Error && e.message === "invite_invalid"
          ? tr("invalid")
          : t(locale, "group.failed"),
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <View style={s.card}>
      {action(
        active ? t(locale, "group.cancel") : tr("join"),
        () => {
          setActive(!active);
          setInput("");
          setInfo(undefined);
        },
        false,
        busy,
      )}
      {active &&
        (!info ? (
          <>
            <TextInput
              style={s.field}
              placeholderTextColor="#49645e"
              placeholder={tr("paste")}
              value={input}
              editable={!busy}
              onChangeText={setInput}
              autoCapitalize="none"
              autoCorrect={false}
            />
            {action(tr("preview"), () => void lookup(), true, busy)}
          </>
        ) : (
          <>
            <Text style={s.label}>{info.title || t(locale, "chat.group")}</Text>
            <Text>{tr(info.status === "available" ? "joinHint" : info.status)}</Text>
            {info.status === "available" &&
              action(tr("apply"), () => void lookup(true), true, busy)}
            {info.status === "pending" && action(tr("refresh"), () => void lookup(), true, busy)}
            {info.conversationId && action(tr("open"), () => open(info.conversationId!), true)}
          </>
        ))}
    </View>
  );
}
export function useMobileBoard(
  id: string | undefined,
  role: string | undefined,
  refresh: () => Promise<void>,
  channel = false,
) {
  const { locale } = useLocale();
  const [signal, signalChange] = useState("");
  const [snapshot, setSnapshot] = useState<{ id: string; role?: string; data: GroupBoard }>();
  const [busy, setBusy] = useState(false);
  const seq = useRef(0);
  useEffect(() => setSnapshot(undefined), [id, role]);
  const reload = useCallback(async () => {
    if (!id) return;
    const order = ++seq.current;
    const data = await api<GroupBoard>("/v1/chat/conversations/" + id + "/board");
    if (order === seq.current) setSnapshot({ id, role, data });
  }, [id, role]);
  useEffect(() => {
    void reload().catch(() => {});
    return () => {
      seq.current++;
    };
  }, [reload, signal]);
  const data = snapshot && snapshot.id === id && snapshot.role === role ? snapshot.data : undefined;
  const manager = channel ? canPublish(role) : mayManageGroup(role);
  const expiry = Math.min(data?.pin?.expiresAt ?? Infinity, data?.invite?.expiresAt ?? Infinity);
  useEffect(() => {
    const delay = expiry - Date.now();
    if (delay < 0 || delay > 2147483000) return;
    const timer = setTimeout(() => void reload().catch(() => {}), delay + 50);
    return () => clearTimeout(timer);
  }, [expiry, reload]);
  async function save(edit: BoardEdit) {
    if (!id || busy) return false;
    setBusy(true);
    try {
      await api("/v1/chat/conversations/" + id + "/board", {
        method: "POST",
        body: JSON.stringify(edit),
      });
      await Promise.all([reload(), refresh()]);
      return true;
    } catch (e) {
      Alert.alert(
        t(
          locale,
          e instanceof Error && e.message === "group_changed" ? "board.changed" : "group.failed",
        ),
      );
      await reload().catch(() => {});
      return false;
    } finally {
      setBusy(false);
    }
  }
  function confirm(label: string, hint: string, edit: BoardEdit) {
    Alert.alert(label, hint, [
      { text: t(locale, "group.cancel"), style: "cancel" },
      { text: label, onPress: () => void save(edit) },
    ]);
  }
  function pin(id: string) {
    if (!data || !manager) return;
    const clear = id === data.pin?.id;
    confirm(
      t(locale, clear ? "board.unpin" : "board.pin"),
      t(
        locale,
        data.pin && !clear ? "board.replace" : channel ? "channel.pinHint" : "board.pinHint",
      ),
      { revision: data.revision, action: "pin", messageId: clear ? null : id },
    );
  }
  return {
    channel,
    owner: role === "owner",
    data,
    manager,
    save,
    confirm,
    pin,
    signalChange,
    busy,
    reload,
  };
}
export function GroupTools({
  board,
  jump,
}: {
  board: ReturnType<typeof useMobileBoard>;
  jump: (id: string, at: number) => void;
}) {
  const { locale } = useLocale();
  const tr = (key: string) =>
    t(
      locale,
      (board.channel &&
      [
        "notice",
        "inviteHint",
        "noticeHint",
        "confirmRevoke",
        "confirmRemove",
        "placeholder",
      ].includes(key)
        ? "channel."
        : "board.") + key,
    );
  const { data, busy, manager, save, confirm, pin } = board;
  const [tab, setTab] = useState("");
  const [hours, setHours] = useState<1 | 24 | 168>(24);
  const [draft, setDraft] = useState<{ text: string; original: string }>();
  if (!data)
    return (
      <View>
        {action(
          tr("refresh"),
          () => void board.reload().catch(() => Alert.alert(t(locale, "group.failed"))),
        )}
      </View>
    );
  const { revision, invite, requests = [], notice } = data;
  if (board.channel && !manager && !notice && !data.pin) return null;
  const url = invite ? (board.channel ? channelInviteLink : groupInviteLink)(invite.token) : "";
  return (
    <View style={s.card}>
      {notice !== "" && (
        <Text selectable style={s.body}>
          {tr("notice")} · {notice}
        </Text>
      )}
      {data.pin && (
        <View style={s.row}>
          {action(tr("locate"), () => jump(data.pin!.id, data.pin!.createdAt))}
          {manager && action(tr("unpin"), () => pin(data.pin!.id), false, busy)}
        </View>
      )}
      {manager && (
        <>
          <View style={s.row}>
            {(board.channel
              ? board.owner
                ? ["invite", "notice"]
                : ["notice"]
              : ["invite", "requests", "notice"]
            ).map((key) =>
              action(
                tr(key) + (key === "requests" ? " · " + requests.length : ""),
                () => setTab(tab === key ? "" : key),
                tab === key,
                busy,
              ),
            )}
          </View>
          {tab === "invite" && (!board.channel || board.owner) && (
            <>
              <Text>{tr("inviteHint")}</Text>
              {invite && (
                <>
                  <Text>
                    {tr("expires")} {new Date(invite.expiresAt).toLocaleString(locale)}
                  </Text>
                  <Text selectable style={s.body}>
                    {url}
                  </Text>
                  {action(
                    tr("share"),
                    () =>
                      void Share.share({ message: url }).catch(() =>
                        Alert.alert(t(locale, "group.failed")),
                      ),
                    true,
                  )}
                </>
              )}
              <Text>{tr("duration")}</Text>
              <View style={s.row}>
                {([1, 24, 168] as const).map((h) =>
                  action(t(locale, "group." + h), () => setHours(h), hours === h),
                )}
              </View>
              {action(
                tr(invite ? "rotate" : "create"),
                () =>
                  invite
                    ? confirm(tr("rotate"), tr("confirmRevoke"), {
                        action: "invite",
                        revision,
                        hours,
                      })
                    : void save({ action: "invite", hours, revision }),
                !invite,
                busy,
              )}
              {invite &&
                action(
                  tr("revoke"),
                  () => confirm(tr("revoke"), tr("confirmRevoke"), { action: "revoke", revision }),
                  false,
                  busy,
                )}
            </>
          )}
          {tab === "requests" &&
            (!requests.length ? (
              <Text>{tr("none")}</Text>
            ) : (
              requests.map((p) => (
                <View key={p.id}>
                  <Text style={s.label}>
                    {p.nickname} · {p.uid}
                  </Text>
                  <View style={s.row}>
                    {action(
                      tr("decline"),
                      () =>
                        confirm(tr("decline"), p.uid + "\n" + tr("confirmDecline"), {
                          action: "decline",
                          revision,
                          requestId: p.id,
                        }),
                      false,
                      busy,
                    )}
                    {action(
                      tr("approve"),
                      () => void save({ action: "approve", revision, requestId: p.id }),
                      true,
                      busy,
                    )}
                  </View>
                </View>
              ))
            ))}
          {tab === "notice" && (
            <>
              <Text>{tr("noticeHint")}</Text>
              {draft && draft.original !== notice && <Text>{tr("changed")}</Text>}
              <TextInput
                multiline
                maxLength={1000}
                editable={!busy}
                style={s.field}
                value={draft?.text ?? notice}
                onChangeText={(text) => setDraft({ text, original: draft?.original ?? notice })}
                placeholderTextColor="#49645e"
                placeholder={tr("placeholder")}
              />
              {action(
                tr("publish"),
                async () => {
                  if (!draft) return;
                  const publish = async () => {
                    if (await save({ action: "notice", revision, text: draft.text }))
                      setDraft(undefined);
                  };
                  if (draft.original === notice) await publish();
                  else
                    Alert.alert(tr("changed"), notice, [
                      { text: t(locale, "group.cancel"), style: "cancel" },
                      { text: tr("publish"), onPress: () => void publish() },
                    ]);
                },
                true,
                busy || !draft?.text.trim(),
              )}
              {notice !== "" &&
                action(
                  tr("remove"),
                  () =>
                    confirm(tr("remove"), tr("confirmRemove"), {
                      action: "notice",
                      revision,
                      text: "",
                    }),
                  false,
                  busy,
                )}
            </>
          )}
        </>
      )}
    </View>
  );
}
const s = StyleSheet.create({
  card: { padding: 10, backgroundColor: "#faf9f4", borderRadius: 18, gap: 9, marginVertical: 10 },
  button: {
    minHeight: 44,
    borderRadius: 13,
    paddingHorizontal: 12,
    justifyContent: "center",
    backgroundColor: "#e0ede8",
    alignItems: "center",
  },
  primary: { backgroundColor: "#154e4a" },
  label: { fontWeight: "600", color: "#154e4a" },
  field: {
    backgroundColor: "#e5ebe6",
    padding: 12,
    fontSize: 16,
    color: "#173431",
    borderRadius: 12,
    minHeight: 48,
  },
  row: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  body: { color: "#213f3c", fontSize: 15, lineHeight: 24 },
});
