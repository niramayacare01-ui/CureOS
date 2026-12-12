import { Navigate, Route, Routes, useParams } from "react-router-dom";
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
import Roles from "./pages/admin/Roles";
import Audit from "./pages/admin/Audit";
import ModulePlaceholder from "./pages/ModulePlaceholder";
import Masters from "./pages/admin/masters/Masters";
import Patients from "./pages/registration/Patients";
import Register from "./pages/registration/Register";
import PatientDetail from "./pages/registration/PatientDetail";
import UhidCard from "./pages/registration/UhidCard";
import Appointments from "./pages/appointments/Appointments";
import Queue from "./pages/appointments/Queue";
import Displays from "./pages/appointments/Displays";
import PublicDisplay from "./pages/appointments/PublicDisplay";
import Consult from "./pages/opd/Consult";
import RxPrint from "./pages/opd/RxPrint";
import Billing from "./pages/billing/Billing";
import BillDetail from "./pages/billing/BillDetail";
import { BillPrint, ReceiptPrint } from "./pages/billing/BillPrint";
import Pharmacy from "./pages/pharmacy/Pharmacy";
import Lab from "./pages/lab/Lab";
import LabReport from "./pages/lab/LabReport";
import Radiology from "./pages/radiology/Radiology";
import RadReport from "./pages/radiology/RadReport";
import Discharge, { DischargePrint } from "./pages/ipd/Discharge";
import Emergency from "./pages/er/Emergency";
import ErCase from "./pages/er/ErCase";
import Ot from "./pages/ot/Ot";
import OtCase from "./pages/ot/OtCase";
import Ipd from "./pages/ipd/Ipd";
import Admission from "./pages/ipd/Admission";
import NursingChart, { NursingStation } from "./pages/nursing/Nursing";
import Rounds, { RoundsList } from "./pages/rounds/Rounds";
import Insurance from "./pages/insurance/Insurance";
import Claim from "./pages/insurance/Claim";
import Stores from "./pages/stores/Stores";
import Support from "./pages/stores/Support";
import HR from "./pages/hr/HR";
import MIS from "./pages/mis/MIS";
import Quality from "./pages/quality/Quality";
import ReportIncidentPage from "./pages/quality/ReportIncidentPage";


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
function RequirePerm({ module, action = "view", children }: { module: string; action?: string; children: JSX.Element }) {
  const { can, loading, permsLoading } = useAuth();
  if (loading || permsLoading) return <Spinner />;
  return can(module, action) ? children : <Navigate to="/" replace />;
}
function RequireAny({ modules, children }: { modules: string[]; children: JSX.Element }) {
  const a = useAuth();
  if (a.permsLoading) return <div className="p-8 text-slate-500">Loading…</div>;
  return modules.some((m) => a.can(m)) ? children : <Navigate to="/" replace />;
}
function PermFromParam() {
  const { module } = useParams();
  return <RequirePerm module={module ?? ""}><ModulePlaceholder /></RequirePerm>;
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
      <Route path="/display/:id" element={<PublicDisplay />} />
      <Route element={<RequireAuth><AppShell /></RequireAuth>}>
        <Route index element={<Home />} />
        <Route path="org/:orgId" element={<OrgView />} />
        <Route path="admin/users" element={<RequirePerm module="admin"><Users /></RequirePerm>} />
        <Route path="admin/roles" element={<RequirePerm module="admin"><Roles /></RequirePerm>} />
        <Route path="admin/audit" element={<RequirePerm module="audit"><Audit /></RequirePerm>} />
        <Route path="admin/masters" element={<RequirePerm module="admin" action="view"><Masters /></RequirePerm>} />
        <Route path="patients" element={<RequirePerm module="registration" action="view"><Patients /></RequirePerm>} />
        <Route path="patients/new" element={<RequirePerm module="registration" action="create"><Register /></RequirePerm>} />
        <Route path="patients/:id" element={<RequirePerm module="registration" action="view"><PatientDetail /></RequirePerm>} />
        <Route path="patients/:id/card" element={<RequirePerm module="registration" action="view"><UhidCard /></RequirePerm>} />
        <Route path="appointments" element={<RequirePerm module="appointments" action="view"><Appointments /></RequirePerm>} />
        <Route path="appointments/displays" element={<RequirePerm module="appointments" action="view"><Displays /></RequirePerm>} />
        <Route path="queue" element={<RequirePerm module="appointments" action="view"><Queue /></RequirePerm>} />
        <Route path="opd/:visitId" element={<RequirePerm module="opd_emr" action="view"><Consult /></RequirePerm>} />
        <Route path="rx/print/:visitId" element={<RequirePerm module="prescriptions" action="view"><RxPrint /></RequirePerm>} />
        <Route path="billing" element={<RequirePerm module="billing" action="view"><Billing /></RequirePerm>} />
        <Route path="billing/:id" element={<RequirePerm module="billing" action="view"><BillDetail /></RequirePerm>} />
        <Route path="billing/:id/print" element={<RequirePerm module="billing" action="view"><BillPrint /></RequirePerm>} />
        <Route path="billing/receipt/:id" element={<RequirePerm module="billing" action="view"><ReceiptPrint /></RequirePerm>} />
        <Route path="pharmacy" element={<RequirePerm module="pharmacy" action="view"><Pharmacy /></RequirePerm>} />
        <Route path="lab" element={<RequirePerm module="lab" action="view"><Lab /></RequirePerm>} />
        <Route path="lab/report/:id" element={<RequirePerm module="lab" action="view"><LabReport /></RequirePerm>} />
        <Route path="radiology" element={<RequirePerm module="radiology" action="view"><Radiology /></RequirePerm>} />
        <Route path="radiology/report/:id" element={<RequirePerm module="radiology" action="view"><RadReport /></RequirePerm>} />
        <Route path="ipd" element={<RequirePerm module="ipd" action="view"><Ipd /></RequirePerm>} />
        <Route path="ipd/:id" element={<RequirePerm module="ipd" action="view"><Admission /></RequirePerm>} />
        <Route path="ipd/:id/discharge" element={<RequirePerm module="ipd" action="view"><Discharge /></RequirePerm>} />
        <Route path="ipd/:id/discharge/print" element={<RequirePerm module="ipd" action="view"><DischargePrint /></RequirePerm>} />
        <Route path="emergency" element={<RequirePerm module="emergency" action="view"><Emergency /></RequirePerm>} />
        <Route path="emergency/:id" element={<RequirePerm module="emergency" action="view"><ErCase /></RequirePerm>} />
        <Route path="ot" element={<RequirePerm module="ot" action="view"><Ot /></RequirePerm>} />
        <Route path="ot/:id" element={<RequirePerm module="ot" action="view"><OtCase /></RequirePerm>} />
        <Route path="nursing" element={<RequirePerm module="nursing" action="view"><NursingStation /></RequirePerm>} />
        <Route path="nursing/:id" element={<RequirePerm module="nursing" action="view"><NursingChart /></RequirePerm>} />
        <Route path="rounds" element={<RequirePerm module="ipd" action="view"><RoundsList /></RequirePerm>} />
        <Route path="rounds/:id" element={<RequirePerm module="ipd" action="view"><Rounds /></RequirePerm>} />
        <Route path="insurance" element={<RequirePerm module="insurance" action="view"><Insurance /></RequirePerm>} />
        <Route path="insurance/:id" element={<RequirePerm module="insurance" action="view"><Claim /></RequirePerm>} />
        <Route path="stores" element={<RequirePerm module="inventory" action="view"><Stores /></RequirePerm>} />
        <Route path="support" element={<RequireAny modules={["inventory", "support", "ipd"]}><Support /></RequireAny>} />
        <Route path="hr" element={<RequirePerm module="hr" action="view"><HR /></RequirePerm>} />
        <Route path="mis" element={<RequirePerm module="mis" action="view"><MIS /></RequirePerm>} />
        <Route path="quality" element={<RequirePerm module="quality" action="view"><Quality /></RequirePerm>} />
        <Route path="report-incident" element={<ReportIncidentPage />} />
        <Route path="m/:module" element={<PermFromParam />} />
        <Route path="admin/branches" element={<RequireOrgAdmin><Branches /></RequireOrgAdmin>} />
        <Route path="platform" element={<RequirePlatform><Organisations /></RequirePlatform>} />
        <Route path="platform/onboard" element={<RequirePlatform><Onboard /></RequirePlatform>} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
