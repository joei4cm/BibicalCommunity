import { useLayoutEffect, useRef, useState, useEffect, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { type ChannelTeam, type ChannelRole } from "@logoshome/shared";
import { api } from "../lib/api";
import { Icon } from "./icons";

export function MessageDialog({
  title,
  children,
  close,
  busy,
}: {
  title: string;
  children: ReactNode;
  close: () => void;
  busy: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const { t } = useTranslation();
  useLayoutEffect(() => {
    const el = ref.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return createPortal(
    <dialog
      ref={ref}
      className="im-task"
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
      onClick={(e) => {
        if (!busy && e.target === e.currentTarget) close();
      }}
    >
      <section>
        <header>
          <strong>
            {title}
            {busy && <small role="status">{t("common.loading")}</small>}
          </strong>
          <button type="button" disabled={busy} onClick={close} aria-label={t("msg.cancel")}>
            <Icon name="close" />
          </button>
        </header>
        {children}
      </section>
    </dialog>,
    document.body,
  );
}

export function TeamDialog({
  id,
  close,
  refresh,
}: {
  id: string;
  close: () => void;
  refresh: () => void;
}) {
  const { t } = useTranslation();
  const [team, setTeam] = useState<ChannelTeam>();
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [removing, setRemoving] = useState("");
  const path = "/v1/chat/channels/" + id + "/team";
  useEffect(() => {
    let live = true;
    api<ChannelTeam>(path)
      .then((data) => {
        if (live) setTeam(data);
      })
      .catch(() => setError("msg.failed"));
    return () => {
      live = false;
    };
  }, [path]);
  async function change(userId: string, role: ChannelRole | "remove") {
    if (!team || busy) return;
    setError("");
    setBusy(true);
    try {
      await api(path, {
        method: "PATCH",
        body: JSON.stringify({ role, userId, revision: team.revision }),
      });
      setRemoving("");
      refresh();
      setTeam(await api<ChannelTeam>(path));
    } catch {
      setError("msg.conflict");
    } finally {
      setBusy(false);
    }
  }
  return (
    <MessageDialog title={t("msg.team")} busy={busy} close={close}>
      <p>{t("msg.roles")}</p>
      {error && <p role="alert">{t(error)}</p>}
      {team ? (
        <>
          <input
            type="search"
            placeholder={t("channel.teamSearch")}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {team.readers
            .filter((r) =>
              [r.uid, r.nickname].join(" ").toLowerCase().includes(query.toLowerCase().trim()),
            )
            .map((r) => (
              <div key={r.userId} className="im-team-row" data-testid={"team-" + r.userId}>
                <div>
                  <strong>{r.nickname || r.uid}</strong>
                  <small>{r.uid}</small>
                </div>
                {removing === r.userId ? (
                  <div className="channel-confirm">
                    <p>{t("channel.removeHint")}</p>
                    <button disabled={busy} onClick={() => setRemoving("")}>
                      {t("msg.cancel")}
                    </button>
                    <button
                      disabled={busy}
                      data-testid="channel-remove-confirm"
                      onClick={() => void change(r.userId, "remove")}
                    >
                      {t("channel.remove")}
                    </button>
                  </div>
                ) : (
                  <>
                    <label>
                      <input
                        type="checkbox"
                        checked={r.role !== "subscriber"}
                        disabled={busy}
                        onChange={(e) =>
                          void change(r.userId, e.target.checked ? "admin" : "subscriber")
                        }
                      />
                      {t("msg.admin")}
                    </label>
                    {r.role !== "subscriber" && (
                      <label>
                        <input
                          type="checkbox"
                          checked={r.role === "publisher"}
                          disabled={busy}
                          onChange={(e) =>
                            void change(r.userId, e.target.checked ? "publisher" : "admin")
                          }
                        />
                        {t("msg.grant")}
                      </label>
                    )}
                    <button
                      disabled={busy}
                      data-testid="channel-remove"
                      aria-label={t("channel.remove") + " " + (r.nickname || r.uid)}
                      onClick={() => setRemoving(r.userId)}
                    >
                      <Icon name="trash" />
                    </button>
                  </>
                )}
              </div>
            ))}
        </>
      ) : (
        !error && <p>{t("common.loading")}</p>
      )}
    </MessageDialog>
  );
}

export type Task = {
  kind: "edit" | "forward" | "recall";
  items: { id: string; editedAt?: number | null; text: string }[];
};
export function TaskDialog({
  task,
  targets,
  close,
  apply,
}: {
  task: Task;
  targets: { id: string; name: string; kind: string }[];
  close: () => void;
  apply: (index: number, text: string, target?: string) => Promise<void>;
}) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const [target, setTarget] = useState("");
  const [text, setText] = useState(task.items[0]?.text ?? "");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(0);
  const [error, setError] = useState("");
  const forward = task.kind === "forward";
  const list = targets.filter((c) => c.name.toLowerCase().includes(query.trim().toLowerCase()));
  const [locked, setLocked] = useState(false);
  async function run() {
    if (busy) return;
    setError("");
    setBusy(true);
    setLocked(true);
    try {
      for (let i = done; i < task.items.length; i++) {
        await apply(i, text.trim(), target);
        setDone(i + 1);
      }
      close();
    } catch (e) {
      setError(
        e instanceof Error &&
          ["message_changed", "audience_changed", "channel_changed", "group_changed"].includes(
            e.message,
          )
          ? "msg.conflict"
          : forward && e instanceof TypeError
            ? "msg.interrupted"
            : "msg.failed",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <MessageDialog title={t("msg." + task.kind)} busy={busy} close={close}>
      {task.kind === "edit" ? (
        <textarea
          autoFocus
          data-testid="edit-text"
          rows={4}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
      ) : (
        <>
          <blockquote>
            {task.items.slice(0, 3).map((m) => (
              <div key={m.id}>{m.text}</div>
            ))}
            {task.items.length > 3 && "…"}
          </blockquote>
          <p>{t(forward ? "msg.privacy" : "msg.confirm")}</p>
        </>
      )}
      {forward && (
        <>
          <input
            type="search"
            value={query}
            disabled={locked}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("chat.directorySearch")}
          />
          <div className="im-destinations">
            {list.length === 0 && <p>{t("msg.empty")}</p>}
            {list.map((c) => (
              <button
                key={c.id}
                type="button"
                data-testid={"target-" + c.id}
                aria-pressed={target === c.id}
                disabled={locked}
                onClick={() => setTarget(c.id)}
              >
                <Icon
                  name={c.kind === "dm" ? "chat" : c.kind === "channel" ? "channel" : "people"}
                />
                <span>{c.name}</span>
                {target === c.id && <Icon name="ready" />}
              </button>
            ))}
          </div>
        </>
      )}
      {error && <p role="alert">{t(error)}</p>}
      <button
        className="btn im-apply"
        data-testid="message-confirm"
        disabled={
          busy ||
          (forward && !list.some((c) => c.id === target)) ||
          (task.kind === "edit" && (!text.trim() || text.trim() === task.items[0]?.text))
        }
        onClick={() => void run()}
      >
        {t(
          error === "msg.interrupted"
            ? "comms.retry"
            : task.kind === "edit"
              ? "msg.save"
              : "msg." + task.kind,
        )}
        {task.items.length > 1 && " · " + (done || busy ? done + "/" : "") + task.items.length}
      </button>
    </MessageDialog>
  );
}
