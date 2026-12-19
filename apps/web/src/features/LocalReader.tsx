import { Link, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Icon } from "../components/icons";
import { localReaderPath } from "../lib/reader-place";
import { BibleReader } from "./BibleReader";
import { DailyCard } from "./ReadingCards";
import { copy, dailyReading } from "./reading-copy";

// This shell intentionally has no account, call, badge or update providers.
export default function LocalReader() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language.startsWith("zh") ? "zh" : i18n.language === "ja" ? "ja" : "en";
  const daily = useLocation().pathname === "/app/read/daily";
  return (
    <div className="app-shell">
      <main className="app-main">
        <Routes>
          <Route index element={<Navigate to={localReaderPath()} replace />} />
          <Route path=":bookSlug/:chapter" element={<BibleReader localOnly />} />
          <Route
            path="daily"
            element={
              <section className="plans-page app-folio">
                <DailyCard lang={lang} resume={dailyReading(new Date(), lang).key} localOnly />
              </section>
            }
          />
          <Route path="*" element={<Navigate to="/app/read" replace />} />
        </Routes>
      </main>
      <nav className="tab-bar" data-tabs="3">
        <Link
          to="/app/read"
          className={daily ? "" : "active"}
          aria-current={daily ? undefined : "page"}
        >
          <Icon name="book" />
          <span className="tab-bar-label">{t("reader.localMode")}</span>
        </Link>
        <Link
          to="/app/read/daily"
          className={daily ? "active" : ""}
          aria-current={daily ? "page" : undefined}
        >
          <Icon name="sun" />
          <span className="tab-bar-label">{copy(lang)("daily")}</span>
        </Link>
        <Link to="/app/login">
          <Icon name="person" />
          <span className="tab-bar-label">{t("auth.login")}</span>
        </Link>
      </nav>
    </div>
  );
}
