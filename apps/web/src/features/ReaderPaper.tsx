import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  parseReaderPattern,
  patternOpacity,
  PATTERN_WEIGHTS,
  PLAIN_PAGE,
  PREFERENCE_PATTERN,
  READER_PATTERNS,
  type ReaderPattern,
} from "@logoshome/bible";
import { readerTiles } from "../../../../packages/bible/assets/reader";
import "../styles/reader-paper.css";

export function useReaderPattern() {
  const [pattern, setPattern] = useState(() => {
    try {
      return parseReaderPattern(localStorage.getItem(PREFERENCE_PATTERN));
    } catch {
      return PLAIN_PAGE;
    }
  });
  function change(next: ReaderPattern) {
    setPattern(next);
    try {
      localStorage.setItem(PREFERENCE_PATTERN, JSON.stringify(next));
    } catch {
      // The current reader still works in private browsing.
    }
  }
  return { pattern, change };
}

export function PaperLayer({
  pattern,
  night,
  thumbnail = false,
}: {
  pattern: ReaderPattern;
  night: boolean;
  thumbnail?: boolean;
}) {
  return pattern.id !== "none" ? (
    <span
      className="reader-paper-layer"
      aria-hidden="true"
      style={{
        backgroundImage: `url("${readerTiles[pattern.id]}")`,
        opacity: thumbnail ? 0.5 : patternOpacity(pattern, night),
      }}
    />
  ) : null;
}

type Props = ReturnType<typeof useReaderPattern> & {
  night: boolean;
  sample: string;
  font: string;
};

export function ReaderPaper({ pattern, change, night, sample, font }: Props) {
  const { t } = useTranslation();
  return (
    <div className="reader-paper-settings">
      <div className="reader-paper-sample" data-testid="reader-pattern-preview">
        <PaperLayer pattern={pattern} night={night} />
        <span style={{ fontFamily: font }}>{sample}</span>
      </div>
      <div className="reader-paper-label">{t("reader.pattern")}</div>
      <div className="reader-paper-grid" role="group" aria-label={t("reader.pattern")}>
        {READER_PATTERNS.map((id) => (
          <button
            type="button"
            key={id}
            data-testid={"reader-pattern-" + id}
            aria-pressed={pattern.id === id}
            onClick={() => change({ ...pattern, id })}
          >
            <span className="reader-paper-tile">
              <PaperLayer pattern={{ ...pattern, id }} night={night} thumbnail />
              {pattern.id === id && (
                <span aria-hidden="true" className="reader-paper-check">
                  ✓
                </span>
              )}
            </span>
            {t("reader.pattern." + id)}
          </button>
        ))}
      </div>
      <div className="reader-paper-strength" role="group" aria-label={t("reader.pattern.weight")}>
        <span>{t("reader.pattern.weight")}</span>
        {PATTERN_WEIGHTS.map((weight) => (
          <button
            key={weight}
            type="button"
            disabled={pattern.id === "none"}
            data-testid={"reader-weight-" + weight}
            aria-pressed={weight === pattern.weight}
            onClick={() => change({ ...pattern, weight })}
          >
            {t("reader.pattern." + weight)}
          </button>
        ))}
      </div>
    </div>
  );
}
