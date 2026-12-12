import { Link } from "react-router-dom";
import { useLoad } from "../lib/hooks";
import { Loadable, Modal } from "./ui";

export type DrillRow = { ref_id: string; label: string; detail: string | null; value: string | null; link: string | null };

// Lists the records that make up a figure. Opening it is logged on the server.
export default function DrillModal({ title, load, onClose }: { title: string; load: () => Promise<DrillRow[]>; onClose: () => void }) {
  const d = useLoad(load, [title]);
  return <Modal title={title} onClose={onClose} wide>
    <Loadable loading={d.loading} error={d.error} empty={(d.data ?? []).length === 0} emptyTitle="No records make up this figure">
      <p className="mb-2 text-sm text-slate-600">{d.data?.length} record{d.data?.length === 1 ? "" : "s"}</p>
      <div className="max-h-[60vh] overflow-y-auto"><table className="table"><thead><tr><th>Record</th><th>Detail</th><th className="text-right">Value</th></tr></thead>
        <tbody>{(d.data ?? []).map((r, i) => <tr key={r.ref_id + i}>
          <td>{r.link ? <Link className="text-blue-700 underline" to={r.link}>{r.label}</Link> : r.label}</td>
          <td className="text-sm text-slate-600">{r.detail}</td><td className="text-right tabular-nums">{r.value}</td></tr>)}</tbody></table></div>
    </Loadable>
  </Modal>;
}

// A figure the user can open to see its records
export function Figure({ label, value, sub, onOpen }: { label: string; value: string | number | null | undefined; sub?: string; onOpen?: () => void }) {
  const body = <><p className="text-xs uppercase tracking-wide text-slate-500">{label}</p><p className="mt-1 text-2xl font-semibold text-slate-900 tabular-nums">{value ?? "—"}</p>{sub && <p className="text-xs text-slate-500">{sub}</p>}</>;
  return onOpen ? <button className="card p-4 text-left hover:border-brand-500 hover:shadow focus:outline-none focus:ring-2 focus:ring-brand-500" onClick={onOpen} title="Open the records behind this figure">{body}</button>
    : <div className="card p-4">{body}</div>;
}
