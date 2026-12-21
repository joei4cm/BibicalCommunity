import {
  classicBooks,
  classicDay,
  classicWeek,
  classicCredit,
  classicKeys,
  classicLabel,
  classicLicense,
  classicSeries,
  type Classic,
} from "@logoshome/bible";
import { CompareGroup, RefList, type StudyLocation } from "./StudyCompare";
import { IconChevronRight } from "../components/icons";

export function Classics({ open }: { open: (item: Classic) => void }) {
  return (
    <section className="classics">
      <div className="study-meta">
        <strong>教会经典</strong>
        <small>可搜「海德堡 21」「小要理 1」</small>
      </div>
      <div className="classic-grid">
        {classicKeys.map((key) => {
          const book = classicBooks[key];
          return (
            <button
              type="button"
              key={key}
              data-testid={"classic-book-" + key}
              onClick={() => open(book[0]!)}
            >
              <span>{classicSeries[key].name}</span>
              <small>
                {classicSeries[key].description} <IconChevronRight />
              </small>
            </button>
          );
        })}
      </div>
      <details className="classic-week">
        <summary data-testid="classic-week">七日共读 · 每天一个问题，三篇选读</summary>
        {classicWeek.map((day, i) => (
          <button
            className="study-result"
            key={day.label}
            type="button"
            data-testid={"classic-day-" + (i + 1)}
            onClick={() => open(day.readings[0]!)}
          >
            <span>{day.label}</span>
            <span>{day.prompt}</span>
            <IconChevronRight />
          </button>
        ))}
      </details>
    </section>
  );
}

export function ClassicResult({ item, open }: { item: Classic; open: () => void }) {
  return (
    <button
      className="study-result"
      type="button"
      data-testid={"classic-result-" + item.id}
      onClick={open}
    >
      <span>{item.title}</span>
      <span>
        {classicLabel(item)} · {item.section}
      </span>
      <IconChevronRight />
    </button>
  );
}

export function ClassicReader({
  item,
  loc,
  choose,
}: {
  item: Classic;
  loc: StudyLocation;
  choose: (item: Classic) => void;
}) {
  const { series, number, title, body, section, refs, guide } = item;
  const book = classicBooks[series];
  const day = classicDay(item);
  return (
    <article className="classic-reader" data-testid={"classic-" + item.id}>
      <div className="classic-pages">
        <button
          type="button"
          aria-label="上一篇"
          data-testid="classic-prev"
          disabled={number === 1}
          onClick={() => choose(book[number - 2]!)}
        >
          ‹
        </button>
        <select
          aria-label="经典目录"
          data-testid="classic-index"
          value={number}
          onChange={(e) => choose(book[Number(e.target.value) - 1]!)}
        >
          {book.map((row) => (
            <option key={row.id} value={row.number}>
              {row.number}　{row.title}
            </option>
          ))}
        </select>
        <button
          type="button"
          aria-label="下一篇"
          data-testid="classic-next"
          disabled={number === book.length}
          onClick={() => choose(book[number]!)}
        >
          ›
        </button>
      </div>
      <header>
        <strong>{classicLabel(item)}</strong>
        <small>{section}</small>
        <h3>{title}</h3>
        <small>
          {classicSeries[series].tradition} ·{" "}
          {guide ? (series === "father" ? "中文节译" : "中文研读版") : "中文摘要"}
        </small>
      </header>
      <div className="aq-body">
        {body.split("\n").map((line) => (
          <p key={line}>{line}</p>
        ))}
      </div>
      {guide && (
        <aside className="study-question">
          <strong>一起思考</strong>
          <p>{guide}</p>
        </aside>
      )}
      <div className="study-meta">
        <strong>对照经文</strong>
        {refs.length > 1 && <CompareGroup items={refs} />}
      </div>
      <RefList refs={refs} loc={loc} prefix="classic-ref" />
      {day && (
        <section className="classic-week">
          <strong>七日共读 · {day.label}</strong>
          <p>{day.prompt}</p>
          {day.readings
            .filter((row) => row.id !== item.id)
            .map((row) => (
              <ClassicResult key={row.id} item={row} open={() => choose(row)} />
            ))}
        </section>
      )}
      <details className="aq-credit">
        <summary>版本与来源 · CC BY-SA 4.0</summary>
        <small>{classicCredit(series)}</small>
        <div className="desk-chips">
          <a href={item.url} target="_blank" rel="noopener noreferrer">
            英文参考文本 ↗
          </a>
          <a href={classicLicense} target="_blank" rel="noopener noreferrer">
            许可条款 ↗
          </a>
        </div>
      </details>
    </article>
  );
}
