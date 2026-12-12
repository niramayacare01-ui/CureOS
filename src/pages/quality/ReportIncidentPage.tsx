import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { PageHeader } from "../../components/ui";
import { ReportIncident } from "./Quality";

// Open to everyone with access to the branch; the server checks branch access.
export default function ReportIncidentPage() {
  const nav = useNavigate(); const [k, setK] = useState(0);
  return <div><PageHeader title="Report an incident" subtitle="Reporting is non-punitive. Near misses matter too." />
    <ReportIncident key={k} onClose={() => { setK(k + 1); nav(-1); }} /></div>;
}
