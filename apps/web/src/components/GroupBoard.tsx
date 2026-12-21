import { useEffect, useRef, useState, useCallback, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  groupInviteToken,
  groupInviteLink,
  channelInviteLink,
  type GroupBoard,
  type GroupPreview,
  type BoardEdit,
} from "@logoshome/shared";
import { api, isPackagedShell } from "../lib/api";
import { Icon } from "./icons";
import "./group-board.css";

export type BoardTab = "invite" | "requests" | "notice";
type Duration = 1 | 24 | 168;
const date = (ms: number, lang: string) =>
  new Date(ms).toLocaleString(lang, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

function Sheet({
  title,
  close,
  children,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className="gb-sheet"
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <section>
        <header>
          <h2>{title}</h2>
          <button aria-label={t("landing.close")} data-testid="board-close" onClick={close}>
            <Icon name="close" />
          </button>
        </header>
        <div className="gb-body">{children}</div>
      </section>
    </dialog>
  );
}

export function JoinGroup({
  initial,
  close,
  open,
}: {
  initial: string;
  close: () => void;
  open: (id: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const [value, setValue] = useState(initial);
  const [preview, setPreview] = useState<GroupPreview>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const token = groupInviteToken(value);
  const lookup = useCallback(
    async (apply = false, signal?: AbortSignal) => {
      if (!token) {
        setError("board.invalid");
        return;
      }
      setBusy(true);
      setError("");
      try {
        const result = await api<GroupPreview>("/v1/chat/group-invite", {
          method: "POST",
          body: JSON.stringify({ token, apply }),
          signal,
        });
        if (!signal?.aborted) setPreview(result);
      } catch (e) {
        if (signal?.aborted) return;
        if (e instanceof Error && e.message === "invite_invalid") {
          setError("board.invalid");
          setPreview(undefined);
        } else setError("group.failed");
      } finally {
        if (!signal?.aborted) setBusy(false);
      }
    },
    [token],
  );
  useEffect(() => {
    if (!initial || initial !== value) return;
    const controller = new AbortController();
    void lookup(false, controller.signal);
    return () => controller.abort();
  }, [initial, value, lookup]);
  useEffect(() => {
    if (preview?.status !== "pending" || busy || error) return;
    const timer = setInterval(() => {
      if (!document.hidden) void lookup();
    }, 6000);
    return () => clearInterval(timer);
  }, [preview, busy, lookup, error]);
  return (
    <Sheet title={t("board.join")} close={close}>
      {!preview ? (
        <>
          <p>{t("board.inviteHint")}</p>
          <input
            data-testid="invite-input"
            type="text"
            spellCheck={false}
            autoCapitalize="none"
            disabled={busy}
            aria-label={t("board.paste")}
            placeholder={t("board.paste")}
            value={value}
            onChange={(e) => {
              setValue(e.target.value);
              setError("");
            }}
          />
          <button
            className="gb-primary"
            data-testid="invite-preview"
            disabled={busy || !value.trim()}
            onClick={() => void lookup()}
          >
            {t(busy ? "common.loading" : "board.preview")}
          </button>
        </>
      ) : (
        <div className="gb-preview">
          <div className="gb-mark">
            <Icon name="people" />
          </div>
          <h3>{preview.title || t("chat.group")}</h3>
          <small>
            {t("board.expires")} {date(preview.expiresAt, i18n.language)}
          </small>
          <p role="status" data-testid="invite-status">
            {t("board." + (preview.status === "available" ? "joinHint" : preview.status))}
          </p>
          {preview.status === "available" && (
            <button
              className="gb-primary"
              data-testid="invite-apply"
              disabled={busy}
              onClick={() => void lookup(true)}
            >
              {t("board.apply")}
            </button>
          )}
          {preview.status === "pending" && (
            <button data-testid="invite-refresh" disabled={busy} onClick={() => void lookup()}>
              {t("board.refresh")}
            </button>
          )}
          {preview.conversationId && (
            <button
              className="gb-primary"
              data-testid="invite-open"
              onClick={() => open(preview.conversationId!)}
            >
              {t("board.open")}
            </button>
          )}
        </div>
      )}
      {error && <p role="alert">{t(error)}</p>}
    </Sheet>
  );
}

export function useGroupBoard(id: string | undefined, role: string | undefined, signal: string) {
  const [state, setState] = useState<{ id: string; role: string | undefined; data: GroupBoard }>();
  const [problem, setProblem] = useState("");
  const seq = useRef(0);
  useEffect(() => {
    setState(undefined);
    setProblem("");
  }, [id, role]);
  const reload = useCallback(async () => {
    if (!id) return;
    const order = ++seq.current;
    try {
      const data = await api<GroupBoard>("/v1/chat/conversations/" + id + "/board");
      if (order === seq.current) {
        setState({ id, role, data });
        setProblem("");
      }
    } catch {
      if (order === seq.current) setProblem("group.failed");
    }
  }, [id, role]);
  useEffect(() => {
    void reload();
    return () => {
      seq.current++;
    };
  }, [reload, signal]);
  const data = state && state.id === id && state.role === role ? state.data : undefined;
  useEffect(() => {
    if (!problem || !id) return;
    window.addEventListener("online", reload);
    const retry = window.setInterval(() => {
      if (!document.hidden) void reload();
    }, 15000);
    return () => {
      window.removeEventListener("online", reload);
      window.clearInterval(retry);
    };
  }, [problem, id, reload]);
  const until = Math.min(data?.pin?.expiresAt ?? Infinity, data?.invite?.expiresAt ?? Infinity);
  useEffect(() => {
    const delay = until - Date.now();
    if (!Number.isFinite(delay) || delay < 0 || delay > 2147483000) return;
    const timer = setTimeout(() => void reload(), delay + 50);
    return () => clearTimeout(timer);
  }, [until, reload]);
  return { data, reload, problem };
}

export function BoardDialog({
  channel = false,
  id,
  title,
  tab,
  manager,
  board,
  reload,
  problem,
  close,
  refresh,
}: {
  id: string;
  title: string;
  channel?: boolean;
  tab: BoardTab;
  manager: boolean;
  board?: GroupBoard;
  reload: () => Promise<void>;
  problem: string;
  close: () => void;
  refresh: () => Promise<void>;
}) {
  const { t, i18n } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [hours, setHours] = useState<Duration>(24);
  const [draft, setDraft] = useState<{ original: string; text: string }>();
  const invite = manager ? board?.invite : null;
  const link = invite
    ? (channel ? channelInviteLink : groupInviteLink)(
        invite.token,
        isPackagedShell() ? undefined : window.location.origin,
      )
    : "";
  const requests = manager ? (board?.requests ?? []) : [];
  function back() {
    if (!busy && (!draft || draft.text === draft.original || window.confirm(t("board.discard"))))
      close();
  }
  async function save(change: BoardEdit) {
    if (busy) return;
    setBusy(true);
    setFeedback("");
    try {
      await api("/v1/chat/conversations/" + id + "/board", {
        method: "POST",
        body: JSON.stringify(change),
      });
      setDraft(undefined);
      await Promise.all([reload(), refresh()]);
      setFeedback(channel ? "channel.done" : "group.done");
    } catch (e) {
      setFeedback(
        e instanceof Error && e.message === "group_changed" ? "board.changed" : "group.failed",
      );
      await reload();
    } finally {
      setBusy(false);
    }
  }
  const revision = board?.revision ?? "";
  const format = (time: number) => date(time, i18n.language);
  return (
    <Sheet title={t(channel && tab === "notice" ? "channel.notice" : "board." + tab)} close={back}>
      <div className="gb-sub">
        <Icon name={channel ? "channel" : "people"} />
        {title}
      </div>
      {board && tab === "invite" && manager && (
        <>
          <p>{t(channel ? "channel.inviteHint" : "board.inviteHint")}</p>
          {link && invite && (
            <div className="gb-link">
              <small>
                {t("board.expires")} {format(invite.expiresAt)}
              </small>
              <input
                readOnly
                aria-label={t("board.invite")}
                data-testid="board-link"
                onFocus={(e) => e.target.select()}
                value={link}
              />
              <div className="gb-row">
                <button
                  className="gb-primary"
                  data-testid="invite-copy"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(link);
                      setFeedback("reader.copied");
                    } catch {
                      setFeedback("chat.copyFailed");
                    }
                  }}
                >
                  <Icon name="copy" />
                  {t("board.copy")}
                </button>
                {typeof navigator.share === "function" && (
                  <button
                    onClick={() => void navigator.share({ url: link, title }).catch(() => {})}
                  >
                    {t("board.share")}
                  </button>
                )}
              </div>
            </div>
          )}
          <strong>{t("board.duration")}</strong>
          <div className="gb-row">
            {([1, 24, 168] as const).map((n) => (
              <button key={n} aria-pressed={hours === n} onClick={() => setHours(n)}>
                {t("group." + n)}
              </button>
            ))}
          </div>
          <div className="gb-row">
            <button
              className={link ? "" : "gb-primary"}
              disabled={busy}
              data-testid="invite-create"
              onClick={() => {
                if (!link || confirm(t(channel ? "channel.confirmRevoke" : "board.confirmRevoke")))
                  void save({ revision, action: "invite", hours });
              }}
            >
              {t(link ? "board.rotate" : "board.create")}
            </button>
            {link && (
              <button
                className="gb-danger"
                disabled={busy}
                data-testid="invite-revoke"
                onClick={() => {
                  if (confirm(t(channel ? "channel.confirmRevoke" : "board.confirmRevoke")))
                    void save({ revision, action: "revoke" });
                }}
              >
                {t("board.revoke")}
              </button>
            )}
          </div>
        </>
      )}
      {board && tab === "requests" && manager && (
        <>
          {!requests.length && <p>{t("board.none")}</p>}
          {requests.map((p) => (
            <div className="gb-request" key={p.id}>
              <strong>{p.nickname || p.uid}</strong>
              <small>
                {p.uid} · {format(p.createdAt)}
              </small>
              <div className="gb-row">
                <button
                  disabled={busy}
                  className="gb-danger"
                  data-testid="request-decline"
                  onClick={() => {
                    if (confirm(p.uid + "\n" + t("board.confirmDecline")))
                      void save({ revision, action: "decline", requestId: p.id });
                  }}
                >
                  {t("board.decline")}
                </button>
                <button
                  disabled={busy}
                  className="gb-primary"
                  data-testid="request-approve"
                  onClick={() => void save({ revision, action: "approve", requestId: p.id })}
                >
                  {t("board.approve")}
                </button>
              </div>
            </div>
          ))}
        </>
      )}
      {board && tab === "notice" && (
        <>
          {manager && (draft || !board.notice) ? (
            <>
              <p>{t(channel ? "channel.noticeHint" : "board.noticeHint")}</p>
              {draft && draft.original !== board.notice && (
                <div role="alert">
                  {t("board.changed")}
                  <p className="gb-text">{board.notice}</p>
                </div>
              )}
              <textarea
                rows={6}
                maxLength={1000}
                disabled={busy}
                placeholder={t(channel ? "channel.placeholder" : "board.placeholder")}
                data-testid="notice-input"
                aria-label={t(channel ? "channel.notice" : "board.notice")}
                value={draft?.text ?? ""}
                onChange={(e) =>
                  setDraft({ original: draft?.original ?? board.notice, text: e.target.value })
                }
              />
              <small>{draft?.text.length ?? 0} / 1000</small>
              <button
                disabled={busy || !draft?.text.trim()}
                className="gb-primary"
                data-testid="notice-publish"
                onClick={() => {
                  if (
                    draft &&
                    (draft.original === board.notice ||
                      confirm(t("board.changed") + "\n" + t("board.publish") + "?"))
                  )
                    void save({ action: "notice", revision, text: draft.text });
                }}
              >
                {t("board.publish")}
              </button>
            </>
          ) : (
            <>
              <div className="gb-text" data-testid="notice-body">
                {board.notice || t(channel ? "channel.emptyNotice" : "board.empty")}
              </div>
              {manager && (
                <div className="gb-row">
                  <button
                    className="gb-danger"
                    disabled={busy}
                    data-testid="notice-remove"
                    onClick={() => {
                      if (confirm(t(channel ? "channel.confirmRemove" : "board.confirmRemove")))
                        void save({ revision, action: "notice", text: "" });
                    }}
                  >
                    {t("board.remove")}
                  </button>
                  <button
                    data-testid="notice-edit"
                    disabled={busy}
                    onClick={() => {
                      setFeedback("");
                      setDraft({ text: board.notice, original: board.notice });
                    }}
                  >
                    {t("board.edit")}
                  </button>
                </div>
              )}
            </>
          )}
        </>
      )}
      {problem ? (
        <button onClick={() => void reload()}>
          {t(problem)} · {t("board.refresh")}
        </button>
      ) : !board || busy ? (
        <p role="status">{t("common.loading")}</p>
      ) : (
        feedback && <p role="status">{t(feedback)}</p>
      )}
    </Sheet>
  );
}
