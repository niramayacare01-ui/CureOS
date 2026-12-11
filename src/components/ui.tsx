import type { ReactNode } from "react";

export function Spinner({ label = "Loading…" }: { label?: string }) {
  return (
    <div className="flex items-center justify-center gap-3 py-12 text-sm text-slate-500" role="status">
      <span className="h-5 w-5 animate-spin rounded-full border-2 border-slate-300 border-t-brand-700" />
      {label}
    </div>
  );
}
export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="py-12 text-center">
      <p className="font-medium text-slate-700">{title}</p>
      {children && <div className="mt-1 text-sm text-slate-500">{children}</div>}
    </div>
  );
}
export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="m-4 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800" role="alert">
      <p>{message}</p>
      {onRetry && <button className="mt-2 font-medium underline" onClick={onRetry}>Try again</button>}
    </div>
  );
}
export function Alert({ kind = "info", children }: { kind?: "info" | "error" | "success" | "warn"; children: ReactNode }) {
  const cls = { info: "border-blue-200 bg-blue-50 text-blue-900", error: "border-red-200 bg-red-50 text-red-800",
    success: "border-green-200 bg-green-50 text-green-800", warn: "border-amber-200 bg-amber-50 text-amber-900" }[kind];
  return <div className={`rounded-lg border p-3 text-sm ${cls}`} role={kind === "error" ? "alert" : "status"}>{children}</div>;
}
export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="text-2xl font-semibold text-slate-900">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-slate-500">{subtitle}</p>}
      </div>
      {actions && <div className="flex gap-2">{actions}</div>}
    </div>
  );
}
export function Pagination({ page, pageSize, total, onPage }: { page: number; pageSize: number; total: number; onPage: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const from = total === 0 ? 0 : page * pageSize + 1;
  const to = Math.min(total, (page + 1) * pageSize);
  return (
    <div className="flex items-center justify-between border-t border-slate-200 px-4 py-3 text-sm text-slate-600">
      <span>{from}–{to} of {total}</span>
      <div className="flex gap-2">
        <button className="btn-secondary px-3 py-1" disabled={page === 0} onClick={() => onPage(page - 1)}>Previous</button>
        <button className="btn-secondary px-3 py-1" disabled={page + 1 >= pages} onClick={() => onPage(page + 1)}>Next</button>
      </div>
    </div>
  );
}
export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4" role="dialog" aria-modal="true" aria-label={title}
      onKeyDown={(e) => e.key === "Escape" && onClose()}>
      <div className={`card max-h-[90vh] w-full ${wide ? "max-w-3xl" : "max-w-lg"} overflow-y-auto p-6`}>
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-semibold">{title}</h2>
          <button className="btn-ghost px-2 py-1" onClick={onClose} aria-label="Close">✕</button>
        </div>
        {children}
      </div>
    </div>
  );
}
export function CopyLink({ link }: { link: string }) {
  return (
    <div className="space-y-2">
      <input className="input font-mono text-xs" readOnly value={link} onFocus={(e) => e.currentTarget.select()} aria-label="Set-password link" />
      <button className="btn-secondary w-full" onClick={() => navigator.clipboard.writeText(link)}>Copy link</button>
    </div>
  );
}

export function Tabs({ tabs, value, onChange }: { tabs: { key: string; label: string }[]; value: string; onChange: (k: string) => void }) {
  return (
    <div className="mb-4 flex flex-wrap gap-1 border-b border-slate-200" role="tablist">
      {tabs.map((t) => (
        <button key={t.key} role="tab" aria-selected={value === t.key} onClick={() => onChange(t.key)}
          className={`-mb-px border-b-2 px-3 py-2 text-sm ${value === t.key ? "border-brand-700 font-medium text-brand-800" : "border-transparent text-slate-600 hover:text-slate-900"}`}>{t.label}</button>
      ))}
    </div>
  );
}
export function Badge({ kind = "slate", children }: { kind?: "slate" | "green" | "red" | "amber" | "blue"; children: ReactNode }) {
  const cls = { slate: "bg-slate-100 text-slate-700", green: "bg-green-100 text-green-800", red: "bg-red-100 text-red-800", amber: "bg-amber-100 text-amber-900", blue: "bg-blue-100 text-blue-800" }[kind];
  return <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${cls}`}>{children}</span>;
}
export function Field({ label, htmlFor, children, hint }: { label: string; htmlFor?: string; children: ReactNode; hint?: string }) {
  return <div><label className="label" htmlFor={htmlFor}>{label}</label>{children}{hint && <p className="mt-1 text-xs text-slate-500">{hint}</p>}</div>;
}
export function Loadable({ loading, error, onRetry, empty, emptyTitle = "Nothing here yet", children }: { loading: boolean; error: string; onRetry?: () => void; empty?: boolean; emptyTitle?: string; children: ReactNode }) {
  if (error) return <ErrorState message={error} onRetry={onRetry} />;
  if (loading) return <Spinner />;
  if (empty) return <EmptyState title={emptyTitle} />;
  return <>{children}</>;
}
export function StatusBadge({ s }: { s: string }) {
  const map: Record<string, "slate" | "green" | "red" | "amber" | "blue"> = {
    booked: "blue", checked_in: "amber", in_consult: "amber", completed: "green", cancelled: "slate", no_show: "red",
    draft: "amber", signed: "green", open: "blue", finalised: "green", pending: "amber", approved: "green", rejected: "red",
    ordered: "blue", collected: "amber", received: "amber", resulted: "amber", verified: "blue", dispensed: "green", partial: "amber",
  };
  return <Badge kind={map[s] ?? "slate"}>{s.replace(/_/g, " ")}</Badge>;
}
