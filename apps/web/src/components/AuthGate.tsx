import { useEffect, useState, type ReactNode } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { getToken } from "../lib/api";

/** Require a stored session token before rendering the signed-in app shell. */
export function AuthGate({ children }: { children: ReactNode }) {
  const location = useLocation();
  const [token, setTokenState] = useState<string | null>(() => getToken());

  const [expired, setExpired] = useState(false);

  useEffect(() => {
    const sync = () => setTokenState(getToken());
    const lost = () => {
      setExpired(true);
      sync();
    };
    sync();
    window.addEventListener("lh:auth-lost", lost);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener("lh:auth-lost", lost);
      window.removeEventListener("storage", sync);
    };
  }, []);

  if (!token) {
    // The standalone manifest starts at /app/. Keep private deep links gated.
    if (!expired && location.pathname === "/app/" && !location.search && !location.hash) {
      return <Navigate to="/app/read" replace />;
    }
    // Keep query (?verse=) so post-login deep links still land on the verse.
    const invite =
      location.pathname === "/app/chat" && /^#(?:join|channel)=[a-f0-9]{48}$/.test(location.hash);
    const from = `${location.pathname}${location.search}${invite ? location.hash : ""}`;
    return (
      <Navigate
        to={expired ? "/app/login?reason=session_expired" : "/app/login"}
        replace
        state={{ from }}
      />
    );
  }
  return <>{children}</>;
}
