import { decryptJson, encryptJson } from "@logoshome/crypto";
import type { Draft } from "./drafts";

const format = "LogosHome-drafts-v1";
export const maxArchive = 12 * 1024 * 1024;
type Kind = "chat" | "journal";
export type BackupRow = { kind: Kind; id: string; draft: Draft };
type Source = { entries: Record<string, Draft>; alternatives: Record<string, Draft[]> };

export function backupRows(kind: Kind, source: Source) {
  const rows: BackupRow[] = [];
  let skipped = 0;
  for (const [id, entry] of Object.entries(source.entries)) {
    for (const draft of [entry, ...(source.alternatives[id] ?? [])]) {
      // A prepared message is bound to a device session. Never transfer a
      // replayable wire request or turn an unconfirmed send into a new one.
      if (draft.envelope) skipped++;
      else rows.push({ kind, id, draft });
    }
  }
  return { rows, skipped };
}

function validate({ kind, id, draft }: BackupRow): BackupRow {
  const allowed =
    kind === "chat"
      ? /^convo_[A-Za-z0-9_-]+$/
      : /^(daily\.\d{4}-\d{1,2}-\d{1,2}|verse\.[\w-]+\.\w+\.\d+\.\d+\.\d+|plan\.[\w.-]+\.\d+)$/;
  if (
    (kind !== "chat" && kind !== "journal") ||
    typeof id !== "string" ||
    !allowed.test(id) ||
    typeof draft.text !== "string" ||
    typeof draft.revision !== "string" ||
    !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(draft.revision) ||
    [draft.reference, draft.title, draft.replyId].some(
      (v) => v !== undefined && typeof v !== "string",
    ) ||
    (draft.updatedAt !== undefined && !Number.isSafeInteger(draft.updatedAt)) ||
    draft.envelope !== undefined
  )
    throw new Error("invalid_draft");
  const { text, revision, updatedAt, replyId, reference, title } = draft;
  return { kind, id, draft: { text, revision, updatedAt, replyId, reference, title } };
}

async function passwordKey(password: string, salt: Uint8Array<ArrayBuffer>) {
  const base = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt, iterations: 600000, hash: "SHA-256" },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

export async function sealDrafts(owner: string, password: string, rows: BackupRow[]) {
  if (!owner || password.trim().length < 12 || !rows.length) throw new Error("missing_input");
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await passwordKey(password, salt);
  const encrypted = await encryptJson(key, rows.map(validate), format + ":" + owner);
  const data = JSON.stringify({ format, salt: btoa(String.fromCharCode(...salt)), ...encrypted });
  if (data.length > maxArchive) throw new Error("oversize");
  return data;
}

export async function openDrafts(owner: string, password: string, data: string) {
  if (!owner || data.length > maxArchive) throw new Error("invalid_archive");
  const file = JSON.parse(data);
  if (
    file?.format !== format ||
    typeof file.salt !== "string" ||
    typeof file.iv !== "string" ||
    typeof file.ciphertext !== "string"
  )
    throw new Error("invalid_archive");
  const salt = Uint8Array.from(atob(file.salt), (c) => c.charCodeAt(0));
  if (salt.length !== 16) throw new Error("invalid_archive");
  const key = await passwordKey(password, salt);
  const rows = await decryptJson<BackupRow[]>(key, file.ciphertext, file.iv, format + ":" + owner);
  if (!Array.isArray(rows) || !rows.length) throw new Error("invalid_archive");
  return rows.map(validate);
}
