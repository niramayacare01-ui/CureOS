import { Link, useParams } from "react-router-dom";
import { MODULES } from "../lib/modules";
import { PageHeader } from "../components/ui";

export default function ModulePlaceholder() {
  const { module } = useParams();
  const m = MODULES.find((x) => x.key === module);
  return (
    <div>
      <PageHeader title={m?.name ?? "Module"} subtitle={m?.blurb} />
      <div className="card p-6 text-sm text-slate-700">
        <p>This module is being built in stage <strong>{m?.stage}</strong>. Your access to it is already set by your role.</p>
        <Link to="/" className="btn-secondary mt-4">Back to home</Link>
      </div>
    </div>
  );
}
