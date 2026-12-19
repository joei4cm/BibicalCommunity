import { lazy, Suspense, useEffect, useLayoutEffect, useRef } from "react";
import { Navigate, Route, Routes, useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { TabBar } from "./components/TabBar";
import { CallProvider } from "./features/CallProvider";
import { ApkUpdateBanner } from "./components/ApkUpdateBanner";
import { scheduleBibleMaintenance } from "./lib/bible-preload";
import { scheduleChatLocalDecrypt } from "./lib/chat-preload";
import { watchReaderSync } from "./lib/reader-vault";
import { readerHomePath } from "./lib/reader-place";

const BibleReader = lazy(() =>
  import("./features/BibleReader").then((m) => ({ default: m.BibleReader })),
);
const PlansPage = lazy(() => import("./features/PlansPage").then((m) => ({ default: m.PlansPage })));
const HomePage = lazy(() => import("./features/HomePage").then((m) => ({ default: m.HomePage })));
const ChatPage = lazy(() => import("./features/ChatPage").then((m) => ({ default: m.ChatPage })));
const MePage = lazy(() => import("./features/MePage").then((m) => ({ default: m.MePage })));

function ReaderEntry() {
  return <Navigate to={readerHomePath()} replace />;
}

// Keep calls and navigation mounted while individual tabs load.
export default function AppShell() {
  const { t } = useTranslation();
  const main = useRef<HTMLElement>(null);
  const section = useLocation().pathname.split("/")[2];
  // Bible chapters and conversation changes manage their own scroll position.
  useLayoutEffect(() => {
    if (main.current) main.current.scrollTop = 0;
  }, [section]);
  useEffect(() => {
    void scheduleBibleMaintenance();
    scheduleChatLocalDecrypt();
    return watchReaderSync();
  }, []);
  return (
    <CallProvider>
      <div className="app-shell">
        <ApkUpdateBanner />
        <main ref={main} className="app-main">
          <Suspense
            fallback={
              <p className="route-loading" role="status">
                {t("common.loading")}
              </p>
            }
          >
            <Routes>
              <Route index element={<ReaderEntry />} />
              <Route path="bible/:tid/:bookSlug/:chapter" element={<BibleReader />} />
              <Route path="bible/:tid/:bookSlug" element={<BibleReader />} />
              <Route path="bible/:tid" element={<BibleReader />} />
              <Route path="bible" element={<ReaderEntry />} />
              <Route path="plans" element={<PlansPage />} />
              <Route path="chat" element={<ChatPage />} />
              <Route path="home" element={<HomePage />} />
              <Route path="me" element={<MePage />} />
              <Route path="*" element={<ReaderEntry />} />
            </Routes>
          </Suspense>
        </main>
        <TabBar />
      </div>
    </CallProvider>
  );
}
