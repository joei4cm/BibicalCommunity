import type { BoardTab } from "./GroupBoard";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  groupPermissions,
  type GroupInfo,
  type GroupAction,
  type GroupChange,
} from "@logoshome/shared";
import { api } from "../lib/api";
import { avatarTone } from "../lib/chat-display";
import { Icon, IconChevronLeft, IconPlus, IconSearch } from "./icons";
import "./group-members.css";

type Person = { userId: string; nickname: string | null; uid: string };
type Props = {
  id: string;
  title: string;
  group: GroupInfo;
  self: string;
  peers: Person[];
  close: () => void;
  refresh: () => Promise<void>;
  leave: () => void;
  tools: (tab:BoardTab) => void;
  waiting: number;
};

export function GroupMembers({ id, title, group, self, peers, close, refresh, leave, tools, waiting }: Props) {
  const { t, i18n } = useTranslation();
  const ref = useRef<HTMLDialogElement>(null);
  const backButton = useRef<HTMLButtonElement>(null);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<"all" | "team" | "restricted">("all");
  const [selected, setSelected] = useState("");
  const [friends, setFriends] = useState<Person[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [pending, setPending] = useState<GroupChange | null>(null);
  const [now, setNow] = useState(Date.now);
  const me = group.members.find((m) => m.userId === self);
  const manager = me && groupPermissions(me, undefined).includes("add");
  const restricted = group.members.filter((m) => (m.mutedUntil ?? 0) > now);
  const team = group.members.filter((m) => m.role !== "member");
  const people = new Map(peers.map((p) => [p.userId, p]));
  const label = (uid: string) =>
    uid === self ? t("group.you") : people.get(uid)?.nickname || people.get(uid)?.uid || uid;
  const roster = filter === "team" ? team : filter === "restricted" ? restricted : group.members;
  const rank = (role: string) => (role === "owner" ? 0 : role === "admin" ? 1 : 2);
  const list = [...roster].sort(
    (a, b) => rank(a.role) - rank(b.role) || label(a.userId).localeCompare(label(b.userId)),
  );
  const matches = (name: string, uid?: string) =>
    [name, uid].some((s) => s?.toLowerCase().includes(search.trim().toLowerCase()));
  const visible = list.filter((m) => matches(label(m.userId), people.get(m.userId)?.uid));
  const possible = friends?.filter(
    (p) => !group.members.some((m) => m.userId === p.userId) && matches(p.nickname ?? "", p.uid),
  );
  const target =
    pending?.action === "add" ? friends?.find((p) => p.userId === pending.userId) : null;
  const name = target?.nickname || target?.uid || (pending ? label(pending.userId) : "");
  const confirmUid = target?.uid ?? (pending && people.get(pending.userId)?.uid);
  function reset() {
    setPending(null);
    setSelected("");
    setError("");
    setSuccess("");
  }
  function back() {
    if (busy) return;
    if (pending) setPending(null);
    else if (friends) {
      setFriends(null);
      setSearch("");
      reset();
    } else close();
  }
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    const timer = window.setInterval(() => setNow(Date.now()), 15000);
    return () => {
      dialog.close();
      window.clearInterval(timer);
    };
  }, []);
  // Moving between views removes the previously focused action from the DOM.
  useEffect(() => {
    backButton.current?.focus({ preventScroll: true });
  }, [!!friends, !!pending]);
  useEffect(() => {
    if (!success) return;
    const timer = window.setTimeout(() => setSuccess(""), 2600);
    return () => window.clearTimeout(timer);
  }, [success]);
  useEffect(() => {
    if (pending && pending.revision !== group.revision && !busy) {
      reset();
      setError("group.changed");
    }
    if (!manager) setFriends(null);
  }, [group.revision, pending, busy, manager]);

  async function add() {
    reset();
    setBusy(true);
    try {
      const res = await api<{
        friends: { user: { id: string; nickname: string | null; uid: string } }[];
      }>("/v1/friends");
      setFriends(res.friends.map(({ user }) => ({ ...user, userId: user.id })));
      setSearch("");
    } catch {
      setError("group.failed");
    } finally {
      setBusy(false);
    }
  }
  function choose(action: GroupAction, userId: string) {
    setError("");
    setSuccess("");
    setPending({
      action,
      userId,
      revision: group.revision,
      ...(action === "mute" ? { hours: 1 as const } : {}),
    });
  }
  async function commit() {
    if (!pending || busy || pending.revision !== group.revision) return;
    setBusy(true);
    setError("");
    try {
      await api("/v1/chat/conversations/" + id + "/members", {
        method: "POST",
        body: JSON.stringify(pending),
      });
      if (pending.action === "leave") {
        leave();
        return;
      }
      await refresh();
      if (pending.action === "add") {
        setFriends(null);
        setFilter("all");
        setSearch("");
      }
      reset();
      setSuccess("group.done");
    } catch (e) {
      reset();
      setError(
        e instanceof Error && e.message === "group_changed" ? "group.changed" : "group.failed",
      );
      await refresh();
    } finally {
      setBusy(false);
    }
  }
  return (
    <dialog
      ref={ref}
      className="group-sheet"
      aria-labelledby="group-heading"
      data-testid="group-sheet"
      onCancel={(e) => {
        e.preventDefault();
        back();
      }}
      onKeyDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        if (e.target === e.currentTarget) back();
      }}
    >
      <section>
        <header>
          <button
            className="gm-icon"
            type="button"
            aria-label={t(friends || pending ? "group.cancel" : "landing.close")}
            ref={backButton}
            data-testid="group-close"
            onClick={back}
          >
            {friends || pending ? <IconChevronLeft /> : <Icon name="close" />}
          </button>
          <div>
            <strong id="group-heading">
              {t("group." + (pending?.action ?? (friends ? "add" : "title")))}
            </strong>
            <small>
              {title} · {t("channel.members", { count: group.members.length })}
            </small>
          </div>
          {manager && !pending && !friends && (
            <button
              type="button"
              className="gm-icon gm-add"
              disabled={busy}
              data-testid="group-add"
              aria-label={t("group.add")}
              title={t("group.add")}
              onClick={() => void add()}
            >
              <IconPlus />
            </button>
          )}
        </header>
        {error && <p role="alert">{t(error)}</p>}
        {success && <p role="status">{t(success)}</p>}
        {pending ? (
          <div className="gm-confirm">
            <div className="gm-face" data-tone={avatarTone(pending.userId)}>
              {Array.from(name)[0]}
            </div>
            <div>
              <h3>{pending.action === "leave" ? title : name}</h3>
              {confirmUid && name !== confirmUid && <small>{confirmUid}</small>}
            </div>
            {["transfer", "remove", "leave", "promote", "mute", "add"].includes(pending.action) && (
              <p>{t("group." + pending.action + "Hint")}</p>
            )}
            {pending.action === "mute" && (
              <div className="gm-filters">
                {([1, 24, 168] as const).map((hours) => (
                  <button
                    type="button"
                    key={hours}
                    aria-pressed={pending.hours === hours}
                    data-testid={"group-hours-" + hours}
                    onClick={() => setPending({ ...pending, hours })}
                  >
                    {t("group." + hours)}
                  </button>
                ))}
              </div>
            )}
            <div className="gm-buttons">
              <button type="button" className="btn ghost" disabled={busy} onClick={back}>
                {t("group.cancel")}
              </button>
              <button
                type="button"
                data-testid="group-confirm"
                className="btn"
                disabled={busy || pending.revision !== group.revision}
                onClick={() => void commit()}
              >
                {busy ? t("common.loading") : t("group." + pending.action)}
              </button>
            </div>
          </div>
        ) : (
          <>
            {!friends && manager && (
              <div className="gb-tools">
                {(["invite", "requests", "notice"] as const).map((tab, i) => (
                  <button
                    type="button"
                    key={tab}
                    disabled={busy}
                    data-testid={"board-" + tab}
                    onClick={() => tools(tab)}
                  >
                    <Icon name={i === 0 ? "link" : i === 1 ? "people" : "channel"} />
                    <span>
                      {t("board." + tab)}
                      {i === 1 && waiting > 0 && <b> {waiting}</b>}
                    </span>
                  </button>
                ))}
              </div>
            )}
            <label className="gm-search">
              <IconSearch />
              <input
                type="search"
                data-testid="group-search"
                aria-label={t("group.search")}
                value={search}
                placeholder={t("group.search")}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setSelected("");
                }}
              />
            </label>
            {!friends && (
              <div className="gm-filters">
                {(["all", "team", "restricted"] as const).map((key, i) => (
                  <button
                    key={key}
                    data-testid={"group-filter-" + key}
                    type="button"
                    aria-pressed={filter === key}
                    onClick={() => {
                      setFilter(key);
                      setSelected("");
                      setSearch("");
                    }}
                  >
                    {t("group." + key)} <b>{[group.members, team, restricted][i]!.length}</b>
                  </button>
                ))}
              </div>
            )}
            <div className="gm-list">
              {possible
                ? possible.map((p) => (
                    <button
                      type="button"
                      className="gm-person"
                      data-testid="group-friend"
                      key={p.userId}
                      onClick={() => choose("add", p.userId)}
                    >
                      <span className="gm-face" data-tone={avatarTone(p.userId)}>
                        {Array.from(p.nickname || p.uid)[0]}
                      </span>
                      <span>
                        <strong>{p.nickname || p.uid}</strong>
                        <small>{p.uid}</small>
                      </span>
                      <IconPlus />
                    </button>
                  ))
                : visible.map((m) => {
                    const actions = me
                      ? groupPermissions(me, m, now).filter((a) => a !== "leave")
                      : [];
                    const expanded = selected === m.userId;
                    const muted = (m.mutedUntil ?? 0) > now;
                    const until = muted
                      ? new Date(m.mutedUntil!).toLocaleString(i18n.language, {
                          month: "short",
                          day: "numeric",
                          hour: "2-digit",
                          minute: "2-digit",
                        })
                      : "";
                    return (
                      <div className="gm-entry" key={m.userId} data-testid="group-member">
                        <button
                          type="button"
                          className="gm-person"
                          disabled={!actions.length}
                          aria-expanded={expanded}
                          onClick={() => setSelected(expanded ? "" : m.userId)}
                        >
                          <span className="gm-face" data-tone={avatarTone(m.userId)}>
                            {Array.from(label(m.userId))[0]}
                          </span>
                          <span>
                            <strong>{label(m.userId)}</strong>
                            <small>
                              {muted
                                ? t("group.muted") + " " + until
                                : (people.get(m.userId)?.uid ??
                                  (m.role === "member" ? t("group.member") : null))}
                            </small>
                          </span>
                          {muted ? (
                            <Icon name="micOff" />
                          ) : (
                            m.role !== "member" && (
                              <span className="gm-role">{t("group." + m.role)}</span>
                            )
                          )}
                          {!!actions.length && <Icon name="down" />}
                        </button>
                        {expanded && (
                          <div className="gm-actions">
                            {actions.map((action) => (
                              <button
                                type="button"
                                key={action}
                                data-testid={"group-" + action}
                                data-warning={["remove", "transfer"].includes(action)}
                                onClick={() => choose(action, m.userId)}
                              >
                                {t("group." + action)}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
              {!(possible ?? visible).length && (
                <p>{t(friends && !search ? "group.noFriends" : "group.none")}</p>
              )}
            </div>
            {friends ? (
              <p>{t("group.addHint")}</p>
            ) : me?.role === "owner" ? (
              <p>{t("group.ownerHint")}</p>
            ) : (
              <button
                type="button"
                data-warning="true"
                data-testid="group-leave"
                onClick={() => choose("leave", self)}
              >
                {t("group.leave")}
              </button>
            )}
          </>
        )}
      </section>
    </dialog>
  );
}
