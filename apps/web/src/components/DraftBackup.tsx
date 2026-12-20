import { useState, useEffect } from "react";
import { useTranslation } from "react-i18next";
import { useDrafts } from "../lib/drafts";
import { getApiBase } from "../lib/api";
import {
  backupRows,
  maxArchive,
  openDrafts,
  sealDrafts,
  type BackupRow,
} from "../lib/draft-backup";
import { Icon } from "./icons";

export function DraftBackup() {
  const { t } = useTranslation();
  const [opened, setOpened] = useState(false);
  const account = localStorage.getItem("lh.userId");
  if (!account) return null;
  return (
    <details className="panel draft-backup" onToggle={(e) => setOpened(e.currentTarget.open)}>
      <summary data-testid="backup-open">
        <Icon name="compose" />
        {t("backup.title")}
        <Icon name="down" />
      </summary>
      {opened && <BackupForm key={account} account={account} />}
    </details>
  );
}

function BackupForm({ account }: { account: string }) {
  const { t } = useTranslation();
  const chat = useDrafts("chat", account);
  const journal = useDrafts("journal", account);
  const [restore, setRestore] = useState(false);
  const [password, setPassword] = useState("");
  const [repeat, setRepeat] = useState("");
  const [data, setData] = useState("");
  const [preview, setPreview] = useState<BackupRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState("");
  const [failure, setFailure] = useState("");
  const [owner] = useState(() => JSON.stringify([getApiBase() || location.origin, account]));
  const active = () =>
    account === localStorage.getItem("lh.userId") &&
    owner === JSON.stringify([getApiBase() || location.origin, account]);
  const ready = chat.ready && journal.ready && active();
  const texts = backupRows("chat", chat);
  const notes = backupRows("journal", journal);
  const all = [...texts.rows, ...notes.rows];
  const filename = "LogosHome-" + new Date().toISOString().slice(0, 10) + ".lh-drafts";
  const [url, setUrl] = useState("");
  useEffect(() => {
    if (!data || restore) {
      setUrl("");
      return;
    }
    const next = URL.createObjectURL(new Blob([data], { type: "application/octet-stream" }));
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [data, restore]);
  function reset() {
    setData("");
    setPassword("");
    setRepeat("");
    setResult("");
    setFailure("");
    setPreview([]);
  }
  async function run() {
    if (busy || !ready) return;
    setBusy(true);
    setFailure("");
    setResult("");
    try {
      if (!restore) {
        const encoded = await sealDrafts(owner, password, all);
        if (active()) {
          setData(encoded);
          setPassword("");
          setRepeat("");
        }
      } else if (!preview.length) {
        const rows = await openDrafts(owner, password, data);
        if (active()) {
          setPreview(rows);
          setPassword("");
        }
      } else {
        let count = 0;
        for (const row of preview) {
          if (!active()) throw new Error("account_changed");
          const store = row.kind === "chat" ? chat : journal;
          if (await store.restore(row.id, row.draft)) count++;
        }
        reset();
        setResult(t("backup.done", { count, existing: preview.length - count }));
      }
    } catch {
      setFailure(t(preview.length ? "backup.full" : restore ? "backup.invalid" : "backup.error"));
    } finally {
      setBusy(false);
    }
  }
  const previewChats = preview.filter((row) => row.kind === "chat").length;
  const showPassword = restore ? !preview.length : !data;
  return (
    <div className="backup-body">
      <div className="backup-stats" aria-live="polite">
        <span>
          <strong>{preview.length ? previewChats : texts.rows.length}</strong> {t("backup.chats")}
        </span>
        <span>
          <strong>{preview.length ? preview.length - previewChats : notes.rows.length}</strong>{" "}
          {t("backup.notes")}
        </span>
      </div>
      {!preview.length && <p className="muted">{t("backup.scope")}</p>}
      {!restore && texts.skipped > 0 && (
        <p role="status">{t("backup.pending", { count: texts.skipped })}</p>
      )}
      {(chat.failed || journal.failed) && <p role="alert">{t("draft.warning")}</p>}
      <div className="backup-modes">
        {[false, true].map((mode) => (
          <button
            key={String(mode)}
            className={mode === restore ? "btn" : "btn ghost"}
            type="button"
            disabled={busy}
            aria-pressed={mode === restore}
            data-testid={mode ? "backup-import" : "backup-export"}
            onClick={() => {
              if (mode !== restore) {
                reset();
                setRestore(mode);
              }
            }}
          >
            {t(mode ? "backup.import" : "backup.export")}
          </button>
        ))}
      </div>
      {restore && !preview.length && (
        <>
          <label>
            {t("backup.select")}
            <input
              type="file"
              data-testid="backup-file"
              disabled={busy}
              onChange={async (e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                setBusy(true);
                setFailure("");
                setData("");
                setResult("");
                try {
                  if (file.size > maxArchive) throw new Error("oversize");
                  setData(await file.text());
                } catch {
                  setFailure(t("backup.invalid"));
                } finally {
                  setBusy(false);
                }
              }}
            />
          </label>
          <textarea
            value={data}
            data-testid="backup-paste"
            aria-label={t("backup.paste")}
            placeholder={t("backup.paste")}
            disabled={busy}
            spellCheck={false}
            autoComplete="off"
            maxLength={maxArchive}
            onChange={(e) => {
              setData(e.target.value);
              setFailure("");
              setResult("");
            }}
          />
        </>
      )}
      {showPassword && (
        <>
          <label>
            {t("backup.password")}
            <input
              type="password"
              autoComplete="new-password"
              data-testid="backup-password"
              disabled={busy}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </label>
          {!restore && (
            <>
              <label>
                {t("backup.repeat")}
                <input
                  type="password"
                  autoComplete="new-password"
                  data-testid="backup-confirm"
                  disabled={busy}
                  value={repeat}
                  onChange={(e) => setRepeat(e.target.value)}
                />
              </label>
              <small>{t("backup.hint")}</small>
              {!!repeat && repeat !== password && (
                <small role="alert">{t("backup.mismatch")}</small>
              )}
            </>
          )}
        </>
      )}
      {preview.length > 0 && (
        <p role="status" data-testid="backup-preview">
          {t("backup.preview", { count: preview.length })}
        </p>
      )}
      {(restore || !data) && (
        <button
          type="button"
          data-testid="backup-action"
          className="btn"
          disabled={
            busy ||
            !ready ||
            (showPassword &&
              (password.trim().length < 12 ||
                (restore ? !data.trim() : !all.length || password !== repeat)))
          }
          onClick={() => void run()}
        >
          {t(
            busy
              ? "common.loading"
              : !restore
                ? "backup.prepare"
                : preview.length
                  ? "backup.apply"
                  : "backup.verify",
          )}
        </button>
      )}
      {!restore && data && url && (
        <>
          <a className="btn" href={url} download={filename} data-testid="backup-save">
            {t("backup.save")}
          </a>
          <button
            type="button"
            className="btn ghost"
            data-testid="backup-copy"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(data);
                setResult(t("reader.copied"));
              } catch {
                setFailure(t("chat.copyFailed"));
              }
            }}
          >
            {t("backup.copy")}
          </button>
        </>
      )}
      {(!!preview.length || (!restore && !!data)) && (
        <button type="button" className="btn ghost" disabled={busy} onClick={reset}>
          {t("landing.close")}
        </button>
      )}
      {result && (
        <p role="status" data-testid="backup-result">
          {result}
        </p>
      )}
      {failure && (
        <p role="alert" data-testid="backup-error">
          {failure}
        </p>
      )}
    </div>
  );
}
