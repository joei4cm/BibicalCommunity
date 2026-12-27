import { fromByteArray, toByteArray } from "base64-js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { EPUB_LIMIT, EpubError, type EpubRows, type EpubBook } from "./epub.js";

// Bounded ASCII rows keep even a large EPUB below Android's SQLite cursor limit.
const chunk = 192 * 1024;
export function attachSource(book: EpubBook, bytes: Uint8Array) {
  const rows: EpubRows = new Map();
  book.source = { hash: book.id, size: bytes.length };
  rows.set("book", JSON.stringify(book));
  for (let i = 0; i < bytes.length; i += chunk)
    rows.set("o" + i / chunk, fromByteArray(bytes.subarray(i, i + chunk)));
  return rows;
}
export function readSource(book: EpubBook, rows: EpubRows, collect = false) {
  const source = book.source;
  const count = [...rows.keys()].filter((k) => k.startsWith("o")).length;
  const invalid = () => new EpubError("原始 EPUB 不完整或校验失败。");
  if (!source) {
    if (count || collect) throw invalid();
    return;
  }
  if (
    !Number.isSafeInteger(source.size) ||
    source.size < 1 ||
    source.size > EPUB_LIMIT ||
    count !== Math.ceil(source.size / chunk)
  )
    throw invalid();
  const result = collect ? new Uint8Array(source.size) : undefined;
  const digest = sha256.create();
  for (let i = 0; i < count; i++) {
    const value = rows.get("o" + i);
    if (!value || value.length > (chunk * 4) / 3 || !/^[a-zA-Z0-9+/]+={0,2}$/.test(value))
      throw invalid();
    const data = toByteArray(value);
    if (
      data.length !== Math.min(chunk, source.size - i * chunk) ||
      (!i && (data[0] !== 80 || data[1] !== 75))
    )
      throw invalid();
    digest.update(data);
    result?.set(data, i * chunk);
  }
  if (bytesToHex(digest.digest()) !== source.hash) throw invalid();
  return result;
}
