import { ClipButton } from "./StudyClips";
import { articleClip, clipRange } from "@logoshome/bible";
import { useEffect, useState } from "react";
import {
  aquiferReader,
  aquiferNotes,
  aquiferKinds,
  aquiferLicense,
  articleCredit,
  aquiferSource,
  aquiferPassage,
  type AquiferItem,
  type AquiferArticle,
} from "@logoshome/bible";
import { readPack } from "../lib/reading";
import type { StudyLocation } from "./StudyCompare";
import { IconChevronRight } from "../components/icons";

// At most one decompressed shard in addition to the book and title index.
let latest: { part: string; data: Promise<Record<string, unknown>> } | undefined;
export const shelf = aquiferReader(async <T,>(part: string, key: string) => {
  if (latest?.part !== part) {
    const data = readPack<Record<string, unknown>>("/study/aquifer-" + part + ".pack").catch(
      (error) => {
        if (latest?.data === data) latest = undefined;
        throw error;
      },
    );
    latest = { part, data };
  }
  const result = (await latest.data)[key];
  if (!result) throw new Error("missing_aquifer_item");
  return result as T;
});

function Attribution({ kind }: { kind: AquiferItem["kind"] | "notes" }) {
  return (
    <details className="aq-credit">
      <summary>来源与授权 · Aquifer · CC BY-SA 4.0</summary>
      <small>{articleCredit(kind)}</small>
      <div className="desk-chips">
        <a href={aquiferSource(kind)} target="_blank" rel="noopener noreferrer">
          资料原库 ↗
        </a>
        <a href={aquiferLicense} target="_blank" rel="noopener noreferrer">
          许可条款 ↗
        </a>
      </div>
    </details>
  );
}

function TextBody({
  item,
  loc,
  kind,
  range,
}: {
  range?: string;
  kind: AquiferItem["kind"] | "notes";
  item: AquiferArticle;
  loc: StudyLocation;
}) {
  const [limit, more] = useState(18);
  const lines = item.text.split("\n").filter((line, i) => i !== 0 || line !== "# " + item.title);
  return (
    <div className="aq-body" data-testid={"aq-body-" + item.id}>
      {lines
        .slice(0, limit)
        .map((line, i) =>
          line.startsWith("# ") ? <h4 key={i}>{line.slice(2)}</h4> : <p key={i}>{line}</p>,
        )}
      <ClipButton
        id={"article-" + item.id}
        item={articleClip(
          kind,
          range ? range + " · " + item.title : item.title,
          lines.slice(0, limit).join("\n"),
        )}
      />
      {lines.length > limit ? (
        <button type="button" onClick={() => more((n) => n + 24)}>
          继续阅读 ↓
        </button>
      ) : (
        !!item.refs.length && (
          <div className="desk-chips">
            <small>文中经文</small>
            {item.refs.map((code) => {
              const p = aquiferPassage(code);
              return (
                <button
                  key={code}
                  type="button"
                  onClick={() => loc.onJump(p.book, p.chapter, p.verse)}
                >
                  {p.label}
                </button>
              );
            })}
          </div>
        )
      )}
    </div>
  );
}

export function ShelfResult({ item, open }: { item: AquiferItem; open: () => void }) {
  return (
    <button
      className="study-result"
      type="button"
      data-testid={"aq-result-" + item.id}
      onClick={open}
    >
      <span>{item.title}</span>
      <span>{aquiferKinds[item.kind]} · Aquifer</span>
      <IconChevronRight />
    </button>
  );
}

export function ShelfArticle({ item, loc }: { item: AquiferItem; loc: StudyLocation }) {
  const [data, setData] = useState<AquiferArticle | null>();
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let live = true;
    setData(undefined);
    shelf
      .article(item)
      .then((value) => {
        if (live) setData(value);
      })
      .catch(() => {
        if (live) setData(null);
      });
    return () => {
      live = false;
    };
  }, [item, retry]);
  return (
    <article className="aq-article">
      <small>{aquiferKinds[item.kind]} · Aquifer · 离线</small>
      <h3>{item.title}</h3>
      {data ? (
        <TextBody kind={item.kind} loc={loc} item={data} />
      ) : data === null ? (
        <button type="button" onClick={() => setRetry((n) => n + 1)}>
          正文读取失败，点此重试
        </button>
      ) : (
        <p role="status">读取中…</p>
      )}
      <Attribution kind={item.kind} />
    </article>
  );
}

export function VerseNotes({ loc, end }: { loc: StudyLocation; end?: number }) {
  const [data, setData] = useState<Awaited<ReturnType<typeof shelf.book>> | null>();
  const [intro, showIntro] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let live = true;
    setData(undefined);
    shelf
      .book(loc.book)
      .then((value) => {
        if (live) setData(value);
      })
      .catch(() => {
        if (live) setData(null);
      });
    return () => {
      live = false;
    };
  }, [loc.book, retry]);
  if (data === null)
    return (
      <button type="button" onClick={() => setRetry((n) => n + 1)}>
        中文研读注释读取失败，点此重试
      </button>
    );
  if (!data) return <small role="status">读取本卷资料…</small>;
  const notes = aquiferNotes(data.notes, loc.chapter, loc.verse, end);
  return (
    <section className="aq-notes" data-testid="aq-notes">
      <div className="desk-chips">
        <button type="button" aria-pressed={!intro} onClick={() => showIntro(false)}>
          研读注释 · {notes.length}
        </button>
        {data.intro && (
          <button
            type="button"
            data-testid="aq-intro"
            aria-pressed={intro}
            onClick={() => showIntro(true)}
          >
            本卷导论
          </button>
        )}
      </div>
      {intro && data.intro ? (
        <ShelfArticle item={data.intro} loc={loc} />
      ) : (
        <>
          <small>Aquifer · 中文开放研读</small>
          {!notes.length && <p className="study-muted">本节暂无对应注释，可查看本卷导论。</p>}
          {notes.map((note, i) => (
            <details key={note.id} open={i === 0}>
              <summary>{note.title}</summary>
              <TextBody kind="notes" range={clipRange(loc.book, note)} loc={loc} item={note} />
            </details>
          ))}
          <Attribution kind="notes" />
        </>
      )}
    </section>
  );
}
