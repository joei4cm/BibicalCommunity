import { clipLimit } from "./study-clips.js";
import { validateClips, type ClipBundle, type ClipVault } from "./clip-vault.js";
import { gcm } from "@noble/ciphers/aes.js";
import { pbkdf2Async } from "@noble/hashes/pbkdf2.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { strToU8, strFromU8, zlibSync, unzlibSync } from "fflate";
import {
  BACKUP_LIMIT,
  EpubError,
  type EpubStore,
  type EpubRows,
  type EpubBook,
  type LibraryRows,
  type EpubPage,
} from "./epub.js";
import { markInks, markKey, type StudyMark } from "./epub-study.js";
import { getBook } from "./books.js";

import { readSource } from "./epub-source.js";
import { notebookId, combineStudy, type StudyVault, type StudyBundle } from "./study-records.js";
// V1/V2/V3: 8-byte format identifier, 16-byte salt, 12-byte nonce (all authenticated),
// then AES-256-GCM ciphertext and tag. No account, tokens, or titles in the header.
const magic = strToU8("GLBOOK02"),
  mb = 1024 * 1024;
const rawLimit = 240 * mb;
const pause = () => new Promise<void>((done) => setTimeout(done, 0));
function check(ok: unknown): asserts ok {
  if (!ok) throw new EpubError("备份结构不完整或版本不受支持，未导入。");
}
function capacity(ok: boolean) {
  if (!ok) throw new EpubError("书库过大，请分别备份每本书。");
}
async function crypt(
  password: string,
  header: Uint8Array,
  body: Uint8Array,
  mode: "encrypt" | "decrypt",
) {
  const salt = header.slice(8, 24),
    iv = header.slice(24),
    secret = strToU8(password);
  try {
    const subtle = globalThis.crypto?.subtle;
    if (subtle) {
      const base = await subtle.importKey("raw", new Uint8Array(secret), "PBKDF2", false, [
        "deriveKey",
      ]);
      const key = await subtle.deriveKey(
        { name: "PBKDF2", salt, iterations: 600000, hash: "SHA-256" },
        base,
        { name: "AES-GCM", length: 256 },
        false,
        [mode],
      );
      return new Uint8Array(
        await subtle[mode](
          { name: "AES-GCM", iv, additionalData: header as Uint8Array<ArrayBuffer> },
          key,
          body as Uint8Array<ArrayBuffer>,
        ),
      );
    }
    const key = await pbkdf2Async(sha256, secret, salt, { c: 600000, dkLen: 32, asyncTick: 20 });
    try {
      return gcm(key, iv, header)[mode](body);
    } finally {
      key.fill(0);
    }
  } finally {
    secret.fill(0);
  }
}
function join(parts: Uint8Array[]) {
  const output = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const part of parts) {
    output.set(part, offset);
    offset += part.length;
  }
  return output;
}
export async function sealLibrary(
  store: EpubStore,
  books: EpubBook[],
  password: string,
  random: (n: number) => Uint8Array,
  progress: (n: number) => void = () => {},
  notes?: StudyBundle,
  clips?: ClipBundle,
) {
  if (password.trim().length < 12) throw new EpubError("请使用至少 12 个字符的备份密码。");
  if (!books.length && !notes?.entries.length && !clips?.rows.length)
    throw new EpubError("所选范围没有可备份的内容。");
  if (clips && notes) check(clips.owner === notes.owner);
  const header = join([clips ? strToU8("GLBOOK03") : magic, random(28)]);
  check(header.length === 36);
  const parts: Uint8Array[] = [];
  let raw = 0,
    entries = 0,
    compressed = 52;
  const ids = books.map((b) => b.id);
  if (notes) ids.push(notebookId);
  if (clips) ids.push("clips");
  for (const [i, id] of ids.entries()) {
    let rows: EpubRows;
    if (id === "clips" && clips) {
      rows = new Map([["owner", JSON.stringify(clips.owner)]]);
      for (const [i, clip] of validateClips(clips.rows).entries())
        rows.set("c." + i, JSON.stringify(clip));
    } else if (id === notebookId && notes) {
      check(notes.owner && notes.entries.length > 0 && notes.entries.length <= 10000);
      rows = new Map([["owner", notes.owner]]);
      for (const entry of combineStudy(notes.entries))
        rows.set("n." + entry.id, JSON.stringify(entry));
    } else {
      rows = await store.dump(id);
      check(rows.has("book"));
      validate(id, rows);
    }
    entries += rows.size;
    capacity(entries <= 250000);

    let group: [string, string][] = [],
      size = 0;
    function flush() {
      const bytes = strToU8(JSON.stringify([id, group]));
      raw += bytes.length;
      capacity(raw <= rawLimit && bytes.length <= 24 * mb);
      const packed = zlibSync(bytes, { level: 3 });
      const prefix = new DataView(new ArrayBuffer(8));
      prefix.setUint32(0, bytes.length);
      prefix.setUint32(4, packed.length);
      parts.push(new Uint8Array(prefix.buffer), packed);
      compressed += 8 + packed.length;
      capacity(compressed <= BACKUP_LIMIT);
      group = [];
      size = 0;
    }
    for (const [key, value] of rows) {
      if (size > 256 * 1024) {
        flush();
        await pause();
      }
      group.push([key, value]);
      size += value.length;
    }
    if (group.length) flush();
    if (id !== notebookId && id !== "clips") progress(i + 1);
  }
  const packed = join(parts);
  parts.length = 0;
  return join([header, await crypt(password, header, packed, "encrypt")]);
}
export type LibraryPreview = {
  books: EpubBook[];
  marks: number;
  rows: LibraryRows;
  notes?: StudyBundle;
  clips?: ClipBundle;
  sources: number;
};
function validate(id: string, rows: EpubRows) {
  const book: EpubBook = JSON.parse(rows.get("book")!);
  const integer = (n: number) => Number.isSafeInteger(n) && n >= 0;
  const text = (s: unknown) => typeof s === "string";
  check(
    book.id === id &&
      text(book.title) &&
      text(book.author) &&
      integer(book.links) &&
      integer(book.pages) &&
      book.pages > 0 &&
      book.pages <= 30000,
  );
  check(
    Array.isArray(book.contents) &&
      book.contents.every(([p, t]) => integer(p) && p < book.pages && text(t)),
  );
  readSource(book, rows);
  const counts: number[] = [];
  for (let p = 0; p < book.pages; p++) {
    const page: EpubPage = JSON.parse(rows.get("p" + p)!);
    check(
      text(page.title) &&
        Array.isArray(page.lines) &&
        page.lines.length > 0 &&
        page.lines.length <= 40 &&
        page.lines.every((t) => text(t) && t.length <= 1800),
    );
    counts.push(page.lines.length);
  }
  const at = (p: number, l: number) => integer(p) && integer(l) && l < (counts[p] ?? 0);
  let marks = 0;
  for (const [key, value] of rows) {
    if (key === "book" || /^o(0|[1-9]\d*)$/.test(key)) continue;
    if (/^p(0|[1-9]\d*)$/.test(key)) {
      check(+key.slice(1) < book.pages);
      continue;
    }
    const row = JSON.parse(value);
    if (key === "position") {
      check(Array.isArray(row) && at(row[0], row[1]));
      continue;
    }
    if (key.startsWith("z")) {
      if (row === null) {
        rows.delete(key);
        continue;
      }
      const m: StudyMark = row;
      check(
        m.id === id &&
          at(m.page, m.line) &&
          key === markKey(m) &&
          text(m.ink) &&
          Object.prototype.hasOwnProperty.call(markInks, m.ink) &&
          text(m.note) &&
          text(m.quote) &&
          text(m.title) &&
          integer(m.updated),
      );
      const original = JSON.parse(rows.get("p" + m.page)!).lines[m.line];
      check(
        original.includes(m.quote) &&
          (m.offset === undefined || (integer(m.offset) && original.startsWith(m.quote, m.offset))),
      );
      if (m.anchor) {
        const r = m.anchor.ref;
        check(
          text(m.anchor.label) &&
            text(r.book) &&
            getBook(r.book) &&
            integer(r.chapter) &&
            integer(r.verse) &&
            (r.end === undefined || integer(r.end)),
        );
      }
      marks++;
      continue;
    }
    check(Array.isArray(row));
    if (key.startsWith("r")) {
      check(
        getBook(key.slice(1)) &&
          row.every(
            ([a, b, p, l, r]) =>
              integer(a) && integer(b) && a <= b && at(p, l) && integer(r) && r <= 3,
          ),
      );
    } else {
      const match = /^m([A-Za-z0-9]+)\.(\d+)$/.exec(key);
      check(
        match &&
          getBook(match[1]!) &&
          row.every(([p, l, on]) => at(p, l) && typeof on === "boolean"),
      );
    }
  }
  return { book, marks };
}
export async function openLibrary(input: Uint8Array, password: string): Promise<LibraryPreview> {
  check(
    input.length > 52 &&
      input.length <= BACKUP_LIMIT &&
      magic.every((v, i) => input[i] === v || (i === 7 && (input[i] === 49 || input[i] === 51))),
  );
  let packed: Uint8Array;
  try {
    packed = await crypt(password, input.slice(0, 36), input.subarray(36), "decrypt");
  } catch {
    throw new EpubError("密码错误或备份已损坏，未导入。");
  }
  try {
    const rows: LibraryRows = new Map();
    const view = new DataView(packed.buffer, packed.byteOffset, packed.length);
    let raw = 0,
      offset = 0,
      entries = 0,
      last = Date.now();
    while (offset < packed.length) {
      const size = view.getUint32(offset),
        n = view.getUint32(offset + 4);
      offset += 8;
      raw += size;
      check(size > 0 && size <= 24 * mb && raw <= rawLimit && n > 0 && offset + n <= packed.length);
      const data = unzlibSync(packed.subarray(offset, offset + n), {
        out: new Uint8Array(size + 1),
      });
      check(data.length === size);
      offset += n;
      const [id, group] = JSON.parse(strFromU8(data));
      check(
        typeof id === "string" &&
          (/^[a-f0-9]{64}$/.test(id) ||
            (id === notebookId && input[7] !== 49) ||
            (id === "clips" && input[7] === 51)) &&
          Array.isArray(group) &&
          group.length,
      );
      const part = rows.get(id) ?? new Map<string, string>();
      for (const [key, value] of group) {
        check(
          ++entries <= 250000 &&
            typeof key === "string" &&
            typeof value === "string" &&
            !part.has(key),
        );
        part.set(key, value);
      }
      rows.set(id, part);
      if (Date.now() - last > 30) {
        await pause();
        last = Date.now();
      }
    }
    let notes: StudyBundle | undefined;
    const records = rows.get(notebookId);
    if (records) {
      rows.delete(notebookId);
      const owner = records.get("owner");
      check(owner && owner.length <= 300 && records.size > 1 && records.size <= 10001);
      records.delete("owner");
      notes = {
        owner,
        entries: combineStudy(
          [...records].map(([key, value]) => {
            const item = JSON.parse(value);
            check(key === "n." + item.id);
            return item;
          }),
        ),
      };
    }
    let clips: ClipBundle | undefined;
    if (input[7] === 51) {
      const tray = rows.get("clips");
      check(tray && tray.size > 1 && tray.size <= clipLimit + 1);
      rows.delete("clips");
      const owner = JSON.parse(tray.get("owner")!);
      check(
        owner === null || (typeof owner === "string" && owner.length > 0 && owner.length <= 300),
      );
      if (notes) check(owner === notes.owner);
      clips = {
        owner,
        rows: validateClips(
          Array.from({ length: tray.size - 1 }, (_, i) => JSON.parse(tray.get("c." + i)!)),
        ),
      };
    }
    const books: EpubBook[] = [];
    let marks = 0;
    for (const [id, part] of rows) {
      const info = validate(id, part);
      books.push(info.book);
      marks += info.marks;
      await pause();
    }
    check(books.length || notes || clips);
    return { books, marks, rows, notes, clips, sources: books.filter((b) => b.source).length };
  } catch {
    throw new EpubError("备份内容不完整或超出支持范围，未导入。");
  }
}

// Never replace local annotations. If the destination already has the same
// book, its restored copy gets a new id. All rows commit in one transaction.
export async function restoreLibrary(
  store: EpubStore,
  preview: LibraryPreview,
  random: (n: number) => Uint8Array,
  journal?: StudyVault,
  clips?: ClipVault,
) {
  const existing = new Set((await store.list()).map((b) => b.id));
  const output: LibraryRows = new Map();
  let copies = 0;
  for (const book of preview.books) {
    const part = preview.rows.get(book.id)!;
    if (!existing.has(book.id)) {
      output.set(book.id, part);
      continue;
    }
    const id = bytesToHex(random(32));
    check(id.length === 64 && !existing.has(id) && !preview.rows.has(id) && !output.has(id));
    const copy = new Map(part);
    copy.set("book", JSON.stringify({ ...book, id, title: book.title + "（恢复副本）" }));
    for (const [key, value] of part)
      if (key.startsWith("z")) copy.set(key, JSON.stringify({ ...JSON.parse(value), id }));
    output.set(id, copy);
    copies++;
  }
  if (preview.notes) {
    check(journal);
    const encrypted = await journal.prepare(preview.notes);
    if (encrypted.size) output.set(notebookId, encrypted);
  }
  if (preview.clips) {
    check(clips && preview.clips.owner === (journal?.owner ?? null));
    await clips.restore(preview.clips, output);
  } else if (output.size) await store.restore(output);
  return copies;
}
