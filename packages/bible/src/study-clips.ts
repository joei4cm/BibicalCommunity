import { STRONGS_ZH, type StrongsEntry } from "./study-tools.js";
import { getBook } from "./books.js";
import {
  aquiferKinds,
  aquiferLicense,
  aquiferSource,
  articleCredit,
  type AquiferItem,
} from "./aquifer.js";
import {
  lensBody,
  lensCredit,
  lensSources,
  lensSummary,
  type LensNote,
  type Sense,
  type WordArticle,
} from "./study-lens.js";

// Only published text goes in the transient reader tray. Personal thoughts
// stay in the account's encrypted journal, never in a citation or URL.
export type StudyClip = { source: string; text: string; credit?: string };
export const clipLimit = 12;

function lensAttribution(kind: LensNote["kind"] | "g" | "h") {
  const [, credit, url] = lensSources[kind];
  return [credit + lensCredit, url, aquiferLicense].join("\n");
}

// Aquifer and the lens use chapter * 1000 + verse, including notes
// spanning two chapters. Cite the source range, not the selected verse.
export function clipRange(book: string, { start, end }: { start: number; end: number }) {
  const label = (v: number) => Math.floor(v / 1000) + ":" + (v % 1000);
  const last = Math.floor(start / 1000) === Math.floor(end / 1000) ? end % 1000 : label(end);
  return (getBook(book)?.name.zh ?? book) + " " + label(start) + (end > start ? "–" + last : "");
}
export function noteClip(book: string, note: LensNote): StudyClip {
  return {
    source: clipRange(book, note) + " · " + lensSources[note.kind][0],
    text: [lensSummary(note), lensBody(note)].filter(Boolean).join("\n"),
    credit: lensAttribution(note.kind),
  };
}

export function strongClip(id: string, entry: StrongsEntry): StudyClip {
  return {
    source: ["Strong’s", id, entry.lemma, entry.translit].filter(Boolean).join(" · "),
    text: [STRONGS_ZH[id], entry.gloss, entry.kjv && "KJV · " + entry.kjv].filter(Boolean).join("\n"),
  };
}

export function senseClip(lexeme: string, word: WordArticle, sense: Sense): StudyClip {
  const kind = lexeme.startsWith("h") ? "h" : "g";
  return {
    source: [lensSources[kind][0], word.lemma, ...word.codes].join(" · "),
    text: [sense.gloss, sense.definition].filter(Boolean).join("\n"),
    credit: [...word.authors, lensAttribution(kind)].join("\n"),
  };
}

export function articleClip(
  kind: AquiferItem["kind"] | "notes",
  title: string,
  text: string,
): StudyClip {
  return {
    source: (kind === "notes" ? "开放研读本" : aquiferKinds[kind]) + " · " + title,
    text,
    credit: [articleCredit(kind), aquiferSource(kind), aquiferLicense].join("\n"),
  };
}

export function clipIndex(rows: StudyClip[], item: StudyClip) {
  return rows.findIndex((row) => row.source === item.source && row.text === item.text);
}
export function toggleClip(rows: StudyClip[], item: StudyClip) {
  const index = clipIndex(rows, item);
  if (index >= 0) return rows.filter((_, i) => i !== index);
  return rows.length < clipLimit && item.text.trim() ? [...rows, item] : rows;
}

export function prependClip(rows: StudyClip[], index: number) {
  const item = rows[index];
  return item && index > 0 ? [item, ...rows.filter((_, i) => i !== index)] : rows;
}

// Preserve the user's spacing and avoid re-appending unchanged excerpts or
// duplicating long attribution blocks when several passages share a source.
export function appendClips(text: string, rows: StudyClip[]) {
  const additions = new Set<string>();
  const credits = new Set<string>();
  for (const row of rows) {
    const quote =
      row.text
        .trim()
        .split("\n")
        .map((line) => "│ " + line)
        .join("\n") +
      "\n— " +
      row.source;
    if (!text.includes(quote)) additions.add(quote);
    if (row.credit && !text.includes(row.credit)) credits.add(row.credit);
  }
  return [text, ...additions, ...credits].filter(Boolean).join("\n\n");
}
