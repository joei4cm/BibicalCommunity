import { lazy, Suspense } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { AuthGate } from "./components/AuthGate";
import { ReaderRecovery } from "./components/OfflineLibrary";
import { LandingPage } from "./features/LandingPage";
import { LoginPage } from "./features/LoginPage";

const LocalReader = lazy(() =>
  import("./features/LocalReader").catch(() => ({ default: ReaderRecovery })),
);
const AppShell = lazy(() => import("./AppShell"));
const AdminConsole = lazy(() =>
  import("./features/AdminConsole").then((m) => ({ default: m.AdminConsole })),
);

export function App() {
  const { t } = useTranslation();
  return (
    <Suspense
      fallback={
        <p className="route-loading" role="status">
          {t("common.loading")}
        </p>
      }
    >
      <Routes>
        <Route path="/" element={<LandingPage />} />
        <Route path="/app/read/*" element={<LocalReader />} />
        <Route path="/app/login" element={<LoginPage />} />
        <Route
          path="/app/admin/*"
          element={
            <AuthGate>
              <div className="admin-shell" data-testid="admin-shell">
                <AdminConsole />
              </div>
            </AuthGate>
          }
        />
        <Route
          path="/app/*"
          element={
            <AuthGate>
              <AppShell />
            </AuthGate>
          }
        />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Suspense>
  );
}
