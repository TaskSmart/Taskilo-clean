import { Trans } from "@lingui/react/macro";
import { Button } from "@rakazo/ui-web";
import { lazy, Suspense, useEffect, useRef } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { PageLoading } from "../components/PageLoading";
import { authClient } from "../lib/auth/auth";
import { sessionGate } from "../lib/auth/session-gate";
import { QueryUserProvider, setQueryUser } from "../lib/query/query";
import { AuthPage } from "../pages/auth/Auth";

const AdminDashboardPage = lazy(() =>
  import("../pages/admin/AdminDashboardPage").then(({ AdminDashboardPage }) => ({
    default: AdminDashboardPage,
  })),
);
const AdminAccessPage = lazy(() =>
  import("../pages/auth/AdminAccessPage").then(({ AdminAccessPage }) => ({
    default: AdminAccessPage,
  })),
);
const AdminPluginsPage = lazy(() =>
  import("../pages/plugins/AdminPluginsPage").then(({ AdminPluginsPage }) => ({
    default: AdminPluginsPage,
  })),
);

export function AdminApp() {
  const session = authClient.useSession();
  const gate = sessionGate(session);
  const userId = session.data?.user.id ?? null;
  const showedSignIn = useRef(false);
  useEffect(() => {
    if (gate === "anonymous") showedSignIn.current = true;
    if (gate === "authenticated" || gate === "anonymous") setQueryUser(userId);
  }, [gate, userId]);

  if (gate === "loading" && !showedSignIn.current) return <PageLoading />;
  if (gate === "unreachable") {
    return (
      <main className="grid min-h-full place-content-center gap-4 px-6 text-center">
        <p role="alert">
          <Trans>Could not check your session.</Trans>
        </p>
        <Button onClick={() => void session.refetch()}>
          <Trans>Retry</Trans>
        </Button>
      </main>
    );
  }
  const signIn = gate === "authenticated" ? null : <AuthPage mode="in" admin />;
  return (
    <QueryUserProvider value={userId}>
      <Suspense fallback={<PageLoading />}>
        <Routes>
          <Route path="/admin" element={signIn ?? <AdminDashboardPage />} />
          <Route path="/admin/access" element={signIn ?? <AdminAccessPage />} />
          <Route path="/admin/plugins" element={signIn ?? <AdminPluginsPage />} />
          <Route path="*" element={<Navigate to="/admin" replace />} />
        </Routes>
      </Suspense>
    </QueryUserProvider>
  );
}
