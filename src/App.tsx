import { Navigate, Route, Routes } from "react-router-dom";
import { useAuth } from "./lib/auth";
import { Spinner } from "./components/ui";
import AppShell from "./components/AppShell";
import Login from "./pages/Login";
import ForgotPassword from "./pages/ForgotPassword";
import SetPassword from "./pages/SetPassword";
import Home from "./pages/Home";
import OrgView from "./pages/OrgView";
import Organisations from "./pages/platform/Organisations";
import Onboard from "./pages/platform/Onboard";
import Users from "./pages/admin/Users";
import Branches from "./pages/admin/Branches";

function RequireAuth({ children }: { children: JSX.Element }) {
  const { session, loading } = useAuth();
  if (loading) return <Spinner />;
  return session ? children : <Navigate to="/login" replace />;
}
function RequirePlatform({ children }: { children: JSX.Element }) {
  const { isPlatformAdmin, loading } = useAuth();
  if (loading) return <Spinner />;
  return isPlatformAdmin ? children : <Navigate to="/" replace />;
}
function RequireOrgAdmin({ children }: { children: JSX.Element }) {
  const { isOrgAdmin, loading } = useAuth();
  if (loading) return <Spinner />;
  return isOrgAdmin ? children : <Navigate to="/" replace />;
}

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/forgot-password" element={<ForgotPassword />} />
      <Route path="/set-password" element={<SetPassword />} />
      <Route element={<RequireAuth><AppShell /></RequireAuth>}>
        <Route index element={<Home />} />
        <Route path="org/:orgId" element={<OrgView />} />
        <Route path="admin/users" element={<RequireOrgAdmin><Users /></RequireOrgAdmin>} />
        <Route path="admin/branches" element={<RequireOrgAdmin><Branches /></RequireOrgAdmin>} />
        <Route path="platform" element={<RequirePlatform><Organisations /></RequirePlatform>} />
        <Route path="platform/onboard" element={<RequirePlatform><Onboard /></RequirePlatform>} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
