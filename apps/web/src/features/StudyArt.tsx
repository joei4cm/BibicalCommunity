import { useLayoutEffect, useRef, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { STUDY_ART, type StudyScene } from "@logoshome/bible";
import { Icon, IconChevronLeft, IconChevronRight } from "../components/icons";
import { copy, type ReadingLang } from "./reading-copy";

export const illustration = (item: StudyScene) => "/atlas/" + item.id + ".jpg";

export function StudyArt({
  scene,
  choose,
  lang,
  children,
}: {
  scene: StudyScene | null;
  choose: (item: StudyScene | null) => void;
  lang: ReadingLang;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const zoom = useRef<HTMLDialogElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const hero = useRef<HTMLButtonElement>(null);
  const previous = useRef(scene);
  useLayoutEffect(() => {
    // Returning to the grid should reveal the last picture, even after swiping.
    if (!scene && previous.current) {
      const tile = grid.current?.querySelectorAll("button")[STUDY_ART.indexOf(previous.current)];
      tile?.focus({ preventScroll: true });
      tile?.scrollIntoView({ block: "nearest" });
    } else if (scene && !previous.current) {
      hero.current?.focus({ preventScroll: true });
    }
    previous.current = scene;
  }, [scene]);
  const index = scene ? STUDY_ART.indexOf(scene) : -1;
  const turn = (by: number) =>
    choose(STUDY_ART[(index + by + STUDY_ART.length) % STUDY_ART.length]!);
  const start = useRef<{ x: number; y: number } | null>(null);
  const dragged = useRef(false);
  // Only the painting accepts horizontal swipes. Text stays selectable and scrollable.
  const gesture = {
    onPointerDown(e: React.PointerEvent<HTMLElement>) {
      dragged.current = !e.isPrimary;
      start.current = e.isPrimary ? { x: e.clientX, y: e.clientY } : null;
    },
    onPointerCancel() {
      dragged.current = true;
      start.current = null;
    },
    onPointerUp(e: React.PointerEvent<HTMLElement>) {
      const from = start.current;
      start.current = null;
      if (!from) return;
      const dx = e.clientX - from.x;
      const dy = e.clientY - from.y;
      dragged.current = Math.hypot(dx, dy) > 10;
      if (Math.abs(dx) > Math.max(48, Math.abs(dy) * 2)) turn(dx < 0 ? 1 : -1);
    },
  };

  if (!scene)
    return (
      <section data-testid="art-index">
        <div className="study-meta">
          <strong>{t("reader.artIndex")}</strong>
          <small>
            {t("reader.artNote")} · {STUDY_ART.length}
          </small>
        </div>
        <div ref={grid} className="art-grid">
          {STUDY_ART.map((item) => (
            <button
              type="button"
              key={item.id}
              data-testid={"art-" + item.id}
              onClick={() => choose(item)}
            >
              <img src={illustration(item)} loading="lazy" alt="" />
              {item.title[lang]}
            </button>
          ))}
        </div>
      </section>
    );

  const controls = (
    <>
      <button type="button" aria-label={t("reader.artPrevious")} onClick={() => turn(-1)}>
        <IconChevronLeft />
      </button>
      <span>
        {index + 1} / {STUDY_ART.length}
      </span>
      <button type="button" aria-label={t("reader.artNext")} onClick={() => turn(1)}>
        <IconChevronRight />
      </button>
    </>
  );
  return (
    <section
      className="art-detail"
      data-testid="art-detail"
      onKeyDown={(e) => {
        if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
        if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
          e.preventDefault();
          turn(e.key === "ArrowLeft" ? -1 : 1);
        }
      }}
    >
      <div className="art-bar">
        <button type="button" data-testid="art-all" onClick={() => choose(null)}>
          <Icon name="grid" />
          {t("reader.artIndex")}
        </button>
        {controls}
      </div>
      <button
        type="button"
        ref={hero}
        className="art-hero"
        data-testid="art-zoom"
        aria-label={t("reader.artZoom") + " · " + scene.title[lang]}
        {...gesture}
        onClick={(e) => {
          if (!e.detail || !dragged.current) zoom.current?.showModal();
        }}
      >
        <img draggable={false} src={illustration(scene)} alt="" />
        <Icon name="enlarge" />
      </button>
      <div aria-live="polite">
        <h3>{scene.title[lang]}</h3>
        <p>{scene.question[lang]}</p>
      </div>
      <small>
        {t("reader.study.readTogether")} · {t("reader.artNote")}
      </small>
      {children}
      <dialog
        ref={zoom}
        className="art-zoom"
        aria-label={t("reader.artZoom")}
        onClick={(e) => {
          if (e.target === e.currentTarget) zoom.current?.close();
        }}
        onCancel={(e) => e.stopPropagation()}
      >
        <img draggable={false} src={illustration(scene)} alt={scene.title[lang]} {...gesture} />
        <div className="art-bar">
          <strong aria-live="polite">{scene.title[lang]}</strong>
          {controls}
          <button
            type="button"
            data-testid="art-close"
            aria-label={copy(lang)("close")}
            onClick={() => zoom.current?.close()}
          >
            <Icon name="close" />
          </button>
        </div>
      </dialog>
    </section>
  );
}
