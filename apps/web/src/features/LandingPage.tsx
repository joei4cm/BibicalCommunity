import { InstallLinks } from "../components/InstallLinks";
import { BrandMark } from "../components/BrandMark";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { THEME_IDS, normalizeLocale, type ThemeId } from "@logoshome/shared";
import { applyTheme } from "@logoshome/ui";
import { Icon, IconChevronLeft, IconChevronRight } from "../components/icons";
import { readerHomePath } from "../lib/reader-place";
import readings from "./reflections.json";
import "../styles/welcome.css";

function Reflection({ reading, close }: { reading: string[]; close: () => void }) {
  const { t } = useTranslation();
  const dialog = useRef<HTMLDialogElement>(null);
  const [remaining, setRemaining] = useState(60);
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  useEffect(() => {
    if (paused || !remaining) return;
    const timer = window.setTimeout(() => setRemaining(remaining - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [remaining, paused]);

  return (
    <dialog className="reflection" ref={dialog} onCancel={close} aria-labelledby="reflection-title">
      <button className="dismiss" aria-label={t("landing.close")} onClick={close}>
        <Icon name="close" />
      </button>
      <h2 id="reflection-title">{t("landing.practice")}</h2>
      <div
        className="minute"
        style={{ background: `conic-gradient(var(--gold) ${remaining * 6}deg, var(--lh-border) 0deg)` }}
      >
        <span role="timer">
          {remaining === 60 ? "1:00" : "0:" + String(remaining).padStart(2, "0")}
        </span>
      </div>
      <blockquote>{reading[1]}</blockquote>
      <cite>{reading[0]}</cite>
      <p>{reading[2]}</p>
      <button className="welcome-button" onClick={() => (remaining ? setPaused(!paused) : close())}>
        {t(!remaining ? "landing.finish" : paused ? "landing.resume" : "landing.pause")}
      </button>
    </dialog>
  );
}

export function LandingPage() {
  const { t, i18n } = useTranslation();
  const [theme, setTheme] = useState<ThemeId>(
    () => (localStorage.getItem("lh.theme") as ThemeId) ?? "day",
  );
  const signedIn = Boolean(localStorage.getItem("lh.token"));
  const [index, setIndex] = useState(() => new Date().getDay());
  const [reflect, setReflect] = useState(false);
  const [copy, setCopy] = useState("");
  const language = normalizeLocale(i18n.language);
  const passages = readings[language];
  const reading = passages[index]!;
  const [active, setActive] = useState("home");

  useEffect(() => {
    const root = document.getElementById("root")!;
    const update = () => {
      const atBottom = root.scrollTop + root.clientHeight >= root.scrollHeight - 2;
      setActive(
        atBottom
          ? "about"
          : document.getElementById("daily")!.getBoundingClientRect().top < innerHeight / 2
            ? "daily"
            : "home",
      );
    };
    root.addEventListener("scroll", update);
    return () => root.removeEventListener("scroll", update);
  }, []);

  useEffect(() => {
    if (!copy) return;
    const timer = setTimeout(() => setCopy(""), 2400);
    return () => clearTimeout(timer);
  }, [copy]);

  function changeVerse(step: number) {
    setIndex((prev) => (prev + step + passages.length) % passages.length);
    setCopy("");
  }

  async function copyVerse() {
    try {
      await navigator.clipboard.writeText(`${reading[1]} — ${reading[0]}`);
      setCopy("reader.copied");
    } catch {
      setCopy("landing.copyFailed");
    }
  }

  return (
    <div className="welcome" data-testid="landing-page" id="home">
      <header className="welcome-bar">
        <div className="welcome-width">
          <a className="wordmark" href="#home" data-testid="landing-brand">
            <BrandMark />
            {t("app.name")}
          </a>
          <nav>
            {["home", "daily", "about"].map((id) => (
              <a key={id} href={"#" + id} aria-current={active === id ? "location" : undefined}>
                {t("landing." + id)}
              </a>
            ))}
          </nav>
          <div className="welcome-tools">
            <label>
              <Icon name="globe" />
              {{ "zh-CN": "中文", en: "EN", ja: "日本語" }[language]}
              <Icon name="down" />
              <select
                aria-label={t("me.language")}
                value={language}
                onChange={(e) => {
                  localStorage.setItem("lh.locale", e.target.value);
                  void i18n.changeLanguage(e.target.value);
                }}
              >
                <option value="zh-CN">中文</option>
                <option value="en">English</option>
                <option value="ja">日本語</option>
              </select>
            </label>
            <label title={t("landing.theme")}>
              <Icon name="sun" />
              <select
                aria-label={t("landing.theme")}
                value={theme}
                onChange={(e) => {
                  const next = e.target.value as ThemeId;
                  localStorage.setItem("lh.theme", next);
                  applyTheme(next);
                  setTheme(next);
                }}
              >
                {THEME_IDS.map((id) => (
                  <option key={id} value={id}>
                    {t("me.theme" + id[0]!.toUpperCase() + id.slice(1))}
                  </option>
                ))}
              </select>
            </label>
            <Link className="welcome-button" to={signedIn ? "/app/me" : "/app/login"}>
              {t(signedIn ? "nav.me" : "auth.login")}
            </Link>
          </div>
        </div>
      </header>
      <main>
        <section className="welcome-hero">
          <div className="welcome-width">
            <div className="hero-kicker">LogosHome</div>
            <h1>
              {t("landing.headline")}
              <br />
              {t("landing.second")}
            </h1>
            <p>{t("landing.support")}</p>
            <div className="hero-actions">
              <Link
                className="welcome-button"
                to={signedIn ? readerHomePath() : "/app/read"}
                data-testid="landing-cta"
              >
                <Icon name="book" />
                {t(signedIn ? "landing.ctaOpen" : "reader.localMode")}
              </Link>
              <button className="welcome-button secondary" onClick={() => setReflect(true)}>
                <Icon name="leaf" />
                {t("landing.practice")}
              </button>
            </div>
          </div>
        </section>
        <section id="daily" className="daily">
          <h2>
            <svg
              aria-hidden="true"
              viewBox="0 0 28 22"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
            >
              <path d="M2 16h24M7 20h14M7 16a7 7 0 0 1 14 0M14 2v3M3 6l3 3M22 9l3-3M1 11l2 1m22 0 2-1" />
            </svg>
            {t("landing.daily")}
          </h2>
          <div className="verse-row">
            <button aria-label={t("landing.previous")} onClick={() => changeVerse(-1)}>
              <IconChevronLeft />
            </button>
            <div aria-live="polite" aria-atomic="true">
              <blockquote>{reading[1]}</blockquote>
              <cite>{reading[0]}</cite>
            </div>
            <button aria-label={t("landing.next")} onClick={() => changeVerse(1)}>
              <IconChevronRight />
            </button>
          </div>
          <div className="verse-actions">
            <button onClick={() => setReflect(true)}>
              <Icon name="leaf" />
              {t("landing.practice")}
            </button>
            <button onClick={copyVerse} aria-live="polite">
              <Icon name="copy" />
              {t(copy || "reader.copy")}
            </button>
          </div>
        </section>
        <section id="about" className="about welcome-width">
          <h2>{t("landing.about")}</h2>
          <div>
            {(
              [
                ["books", "book", "/app/bible"],
                ["plans", "plan", "/app/plans"],
                ["community", "people", "/app/chat"],
              ] as const
            ).map(([key, icon, path]) => (
              <Link key={key} to={path}>
                <Icon name={icon} />
                <h3>
                  {t("landing." + key)} <Icon name="arrow" />
                </h3>
                {t("landing." + key + "Info")}
              </Link>
            ))}
          </div>
        </section>
        <div className="welcome-width"><InstallLinks /></div>
      </main>
      {reflect && <Reflection reading={reading} close={() => setReflect(false)} />}
    </div>
  );
}
