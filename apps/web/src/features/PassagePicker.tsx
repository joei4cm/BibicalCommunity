import { useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { bookAbbr, getBook, listBooks } from "@logoshome/bible";
import type { BookPickerMode } from "../lib/reader-book-picker";
import { verseCount } from "../lib/reading";
import { Icon } from "../components/icons";

type Props = {
  book: string;
  chapter: number;
  verse: number;
  currentVerses: { verse: number }[];
  locale: "zh" | "en" | "ja";
  mode: BookPickerMode;
  onMode: (mode: BookPickerMode) => void;
  onClose: () => void;
  onPick: (book: string, chapter: number, verse: number) => void;
};

const steps = ["book", "chapter", "verse"] as const;
export function PassagePicker(props: Props) {
  const { t } = useTranslation();
  const { locale, mode, onPick, onClose } = props;
  const dialog = useRef<HTMLDialogElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const [step, setStep] = useState<(typeof steps)[number]>("book");
  const [book, setBook] = useState(props.book);
  const [chapter, setChapter] = useState(props.chapter);
  const selected = getBook(book)!;
  const [testament, setTestament] = useState(selected.testament);
  const current = book === props.book && chapter === props.chapter;
  const numbers =
    step === "chapter"
      ? Array.from({ length: selected.chapters }, (_, i) => i + 1)
      : current && props.currentVerses.length
        ? props.currentVerses.map((v) => v.verse)
        : Array.from({ length: verseCount(book, chapter) }, (_, i) => i + 1);

  useLayoutEffect(() => {
    const el = dialog.current!;
    const trigger = document.activeElement;
    el.showModal();
    return () => {
      el.close();
      if (trigger instanceof HTMLElement) trigger.focus({ preventScroll: true });
    };
  }, []);
  useLayoutEffect(() => {
    body.current?.scrollTo({ top: 0 });
    dialog.current
      ?.querySelector<HTMLButtonElement>('[aria-current="step"]')
      ?.focus({ preventScroll: true });
  }, [step]);
  return (
    <dialog
      ref={dialog}
      className="passage-dialog"
      aria-labelledby="passage-name"
      data-testid="reader-passage-picker"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      onKeyDown={(e) => {
        if (e.key !== "Tab") return;
        const buttons = e.currentTarget.querySelectorAll("button");
        const first = buttons.item(0),
          last = buttons.item(buttons.length - 1);
        if (e.target === (e.shiftKey ? first : last)) {
          e.preventDefault();
          (e.shiftKey ? last : first).focus();
        }
      }}
    >
      <div className="passage-sheet">
        <header>
          <h2 id="passage-name" aria-live="polite">
            {selected.name[locale]}
            {step !== "chapter" && " " + chapter}
          </h2>
          {step === "book" && (
            <button
              className="passage-mode"
              type="button"
              data-testid="picker-mode"
              onClick={() => props.onMode(mode === "full" ? "abbr" : "full")}
            >
              {t(mode === "full" ? "reader.shortNames" : "reader.fullNames")}
            </button>
          )}
          <button
            type="button"
            aria-label={t("landing.close")}
            data-testid="picker-close"
            onClick={onClose}
          >
            <Icon name="close" />
          </button>
        </header>
        <div className="passage-steps">
          {steps.map((name) => (
            <button
              key={name}
              type="button"
              data-testid={"picker-step-" + name}
              aria-current={step === name ? "step" : undefined}
              onClick={() => setStep(name)}
            >
              {t(
                name === "book"
                  ? "reader.book"
                  : name === "chapter"
                    ? "reader.pickChapter"
                    : "reader.pickVerse",
              )}
            </button>
          ))}
        </div>
        {step === "verse" && (
          <button
            type="button"
            className="passage-whole"
            data-testid="reader-whole-chapter"
            onClick={() => onPick(book, chapter, 1)}
          >
            <Icon name="book" />
            {t("reader.whole")}
          </button>
        )}
        {step === "book" && mode === "full" && (
          <div className="passage-testaments" data-testid="reader-picker-testament">
            {(["ot", "nt"] as const).map((id) => (
              <button
                type="button"
                key={id}
                aria-pressed={testament === id}
                onClick={() => {
                  setTestament(id);
                  body.current?.scrollTo({ top: 0 });
                }}
              >
                {t(id === "ot" ? "reader.testamentOt" : "reader.testamentNt")}
              </button>
            ))}
          </div>
        )}
        <div className="passage-scroll" ref={body}>
          {step === "book" ? (
            <div data-testid="reader-picker-books">
              {(["ot", "nt"] as const).map((part) =>
                mode === "full" && testament !== part ? null : (
                  <div key={part}>
                    {mode === "abbr" && (
                      <h3>{t(part === "ot" ? "reader.testamentOt" : "reader.testamentNt")}</h3>
                    )}
                    <div className={"passage-grid " + mode}>
                      {listBooks({ testament: part }).map((item) => (
                        <button
                          type="button"
                          key={item.id}
                          title={item.name[locale]}
                          aria-label={item.name[locale]}
                          data-testid={"reader-picker-book-" + item.id}
                          aria-current={item.id === book ? "true" : undefined}
                          onClick={() => {
                            setBook(item.id);
                            setTestament(item.testament);
                            setChapter(item.id === props.book ? props.chapter : 1);
                            setStep("chapter");
                          }}
                        >
                          {mode === "full" ? item.name[locale] : bookAbbr(item.id, locale)}
                        </button>
                      ))}
                    </div>
                  </div>
                ),
              )}
            </div>
          ) : (
            <div
              className="passage-grid"
              data-testid={step === "chapter" ? "reader-picker-chapters" : "reader-picker-verses"}
            >
              {numbers.map((n) => (
                <button
                  key={n}
                  type="button"
                  data-testid={"reader-picker-" + step + "-" + n}
                  aria-current={
                    (step === "chapter" ? n === chapter : current && n === props.verse)
                      ? "true"
                      : undefined
                  }
                  onClick={() => {
                    if (step === "chapter") {
                      setChapter(n);
                      setStep("verse");
                    } else onPick(book, chapter, n);
                  }}
                >
                  {n}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </dialog>
  );
}
