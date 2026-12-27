import { ClipButton } from "./StudyClips";
import { noteClip, senseClip } from "@logoshome/bible";
import { useEffect, useState } from "react";
import {
  aquiferLicense,
  aquiferPassage,
  lensTabs,
  lensCount,
  lensLabels,
  lensSources,
  lensCredit,
  lensSummary,
  lensBody,
  orderSenses,
  type LensPage,
  type LensTab,
  type AquiferItem,
  type WordSelection,
  type WordArticle,
  type WordHit,
  type Sense,
} from "@logoshome/bible";
import { shelf } from "./Aquifer";
import { IconChevronRight } from "../components/icons";
import { CompareGroup, type StudyLocation } from "./StudyCompare";

function Credit({ kind }: { kind: keyof typeof lensSources }) {
  const [name, credit, url] = lensSources[kind];
  return (
    <details className="aq-credit">
      <summary>{name} · 来源与授权</summary>
      <small>
        {credit}
        {lensCredit}
      </small>
      <div className="desk-chips">
        <a href={url} target="_blank" rel="noopener noreferrer">
          资料原库 ↗
        </a>
        <a href={aquiferLicense} target="_blank" rel="noopener noreferrer">
          许可条款 ↗
        </a>
      </div>
    </details>
  );
}

export function VerseLens({
  loc,
  end,
  open,
}: {
  loc: StudyLocation;
  end?: number;
  open: (item: WordSelection | { item: AquiferItem }) => void;
}) {
  const [page, set] = useState<LensPage | null>();
  const [items, load] = useState<AquiferItem[]>([]);
  const [all, showAll] = useState(false);
  const [choice, pick] = useState<LensTab>();
  const [attempt, retry] = useState(0);
  const { book, chapter, verse } = loc;
  useEffect(() => {
    let live = true;
    shelf
      .verse(book, chapter, verse, end)
      .then((value) => {
        if (live) set(value);
      })
      .catch(() => {
        if (live) set(null);
      });
    shelf
      .catalog()
      .then((rows) => {
        if (live) load(rows);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [book, chapter, verse, end, attempt]);
  if (page === null)
    return (
      <button type="button" onClick={() => retry((n) => n + 1)}>
        重新读取本节原文与译注
      </button>
    );
  if (!page) return null;
  const tabs = lensTabs.filter((key) => lensCount(page, key));
  const active = choice ?? tabs[0];
  if (!active) return null;
  return (
    <section className="verse-lens" data-testid="verse-lens">
      <div className="desk-chips">
        {tabs.map((key) => (
          <button
            type="button"
            key={key}
            data-testid={"lens-" + key}
            aria-pressed={active === key}
            onClick={() => pick(key)}
          >
            {lensLabels[key]} {lensCount(page, key)}
          </button>
        ))}
      </div>
      {active === "words" ? (
        <>
          <small>UBS · 本节词义索引，按词典词头排列</small>
          <div className="sense-grid">
            {page.words.slice(0, all ? undefined : 8).map(([lexeme, lemma, gloss]) => (
              <button
                type="button"
                key={lexeme}
                data-testid={"lens-open-" + lexeme}
                onClick={() => open({ lexeme, here: page.here })}
              >
                <bdi>{lemma}</bdi>
                <span>{gloss}</span>
              </button>
            ))}
          </div>
          {page.words.length > 8 && (
            <button
              type="button"
              className="more-found"
              aria-expanded={all}
              onClick={() => showAll(!all)}
            >
              {all ? "收起" : "展开其余 " + (page.words.length - 8) + " 个词"}
            </button>
          )}
        </>
      ) : (
        <>
          <small>
            {active === "context"
              ? "Biblica · 结合上下文阅读"
              : active === "question"
                ? "unfoldingWord · 先读经文，再展开答案"
                : "unfoldingWord · 原文表达与译法说明"}
          </small>
          {page.notes
            .filter((n) => n.kind === active)
            .map((n, i) => (
              <details
                key={n.id}
                open={active !== "question" && i === 0}
                data-testid={"lens-" + active + "-" + i}
              >
                <summary>{lensSummary(n)}</summary>
                {active !== "context" && <small>{n.title}</small>}
                <p>{lensBody(n)}</p>
                <ClipButton id={"lens-" + active + "-" + i} item={noteClip(book, n)} />
                {n.terms?.length ? (
                  <div className="desk-chips">
                    <small>相关词条</small>
                    {n.terms.map((id) => {
                      const item = items.find((it) => it.id === id);
                      return (
                        item && (
                          <button
                            type="button"
                            key={id}
                            data-testid={"lens-" + id}
                            onClick={() => open({ item })}
                          >
                            {item.title} ›
                          </button>
                        )
                      );
                    })}
                  </div>
                ) : null}
              </details>
            ))}
          <Credit kind={active} />
        </>
      )}
    </section>
  );
}

export function WordResult({ hit, open }: { hit: WordHit; open: () => void }) {
  const [key, lemma, gloss, codes] = hit;
  return (
    <button type="button" className="study-result" data-testid={"ubs-result-" + key} onClick={open}>
      <span>
        <bdi>{lemma}</bdi> <small>{codes.join(" · ")}</small>
      </span>
      <span>{gloss}</span>
      <IconChevronRight />
    </button>
  );
}
function Uses({ sense, loc }: { sense: Sense; loc: StudyLocation }) {
  const [limit, more] = useState(6);
  const group = sense.refs.slice(0, 6).map((ref) => {
    const p = aquiferPassage(ref);
    return [p.book, p.chapter, p.verse].join(".");
  });
  if (!group.length) return null;
  return (
    <>
      <div className="study-meta">
        <small>
          同义项经节 · {sense.refs.length}
          {sense.refs.length > 6 ? "（前六处对读）" : ""}
        </small>
        {group.length > 1 && <CompareGroup items={group} />}
      </div>
      <div className="desk-chips">
        {sense.refs.slice(0, limit).map((ref) => {
          const p = aquiferPassage(ref);
          return (
            <button
              type="button"
              key={ref}
              data-testid={"ubs-ref-" + ref}
              onClick={() => loc.onJump(p.book, p.chapter, p.verse)}
            >
              {p.label}
            </button>
          );
        })}
        {limit < sense.refs.length && (
          <button type="button" onClick={() => more((n) => n + 18)}>
            更多经节
          </button>
        )}
      </div>
    </>
  );
}

export function WordReader({ selection, loc }: { selection: WordSelection; loc: StudyLocation }) {
  const [item, set] = useState<WordArticle | null>();
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let live = true;
    shelf
      .word(selection.lexeme)
      .then((data) => {
        if (live) set(data);
      })
      .catch(() => {
        if (live) set(null);
      });
    return () => {
      live = false;
    };
  }, [selection.lexeme, attempt]);
  if (item === null)
    return (
      <button type="button" onClick={() => retry((n) => n + 1)}>
        重新读取词义
      </button>
    );
  if (!item) return <p role="status">读取词义…</p>;
  const kind = selection.lexeme.startsWith("h") ? "h" : "g";
  return (
    <article className="word-reader" data-testid={"ubs-" + selection.lexeme}>
      <small>
        UBS · {lensSources[kind][0]} · {item.senses.length} 个义项
      </small>
      <h3>
        <bdi>{item.lemma}</bdi> <small>{item.codes.join(" · ")}</small>
      </h3>
      {orderSenses(item, selection.here).map((s, i) => (
        <details key={i} open={i === 0 || s.current}>
          <summary>
            {s.current && <small>本节　</small>}
            {s.gloss || s.definition}
          </summary>
          {s.gloss && s.definition && <p>{s.definition}</p>}
          <ClipButton id={"sense-" + i} item={senseClip(selection.lexeme, item, s)} />
          <Uses sense={s} loc={loc} />
        </details>
      ))}
      <small>{item.authors.join(" · ")}</small>
      <Credit kind={kind} />
    </article>
  );
}
