import { useState } from "react";
import Papa from "papaparse";
import { Alert, Modal } from "./ui";

export type CsvCol = { key: string; label: string; required?: boolean; validate?: (v: string, row: Record<string, string>) => string | null };
type Row = { n: number; data: Record<string, string>; errors: string[] };

// CSV import with a preview and a row-level error report. Only valid rows are imported.
export default function CsvImport({ title, columns, onImport, onClose, prepare }: {
  title: string; columns: CsvCol[]; onClose: () => void;
  prepare?: (rows: Record<string, string>[]) => Promise<(string | null)[]>;   // extra async checks, e.g. lookups
  onImport: (row: Record<string, string>) => Promise<void>;
}) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ ok: number; failed: { n: number; msg: string }[] } | null>(null);
  const [err, setErr] = useState("");

  function template() {
    const csv = columns.map((c) => c.key).join(",") + "\n";
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    const a = document.createElement("a"); a.href = url; a.download = `${title.toLowerCase().replace(/\W+/g, "-")}-template.csv`; a.click(); URL.revokeObjectURL(url);
  }
  function onFile(f: File) {
    setErr(""); setDone(null);
    Papa.parse<Record<string, string>>(f, {
      header: true, skipEmptyLines: true, transformHeader: (h) => h.trim(),
      complete: async (res) => {
        const missing = columns.filter((c) => c.required && !res.meta.fields?.includes(c.key)).map((c) => c.key);
        if (missing.length) { setErr(`Missing columns: ${missing.join(", ")}`); return; }
        if (res.data.length > 2000) { setErr("Up to 2,000 rows per file."); return; }
        const extra = prepare ? await prepare(res.data) : [];
        setRows(res.data.map((d, i) => {
          const errors: string[] = [];
          for (const c of columns) {
            const v = (d[c.key] ?? "").trim();
            if (c.required && !v) errors.push(`${c.label} is required`);
            else if (v && c.validate) { const e = c.validate(v, d); if (e) errors.push(e); }
          }
          if (extra[i]) errors.push(extra[i]!);
          return { n: i + 2, data: d, errors };
        }));
      },
      error: () => setErr("Could not read that file."),
    });
  }
  async function run() {
    if (!rows) return;
    setBusy(true);
    const failed: { n: number; msg: string }[] = []; let ok = 0;
    for (const r of rows.filter((x) => x.errors.length === 0)) {
      try { await onImport(r.data); ok++; } catch (e: any) { failed.push({ n: r.n, msg: e?.message ?? "Failed" }); }
    }
    setBusy(false); setDone({ ok, failed });
  }
  const valid = rows?.filter((r) => r.errors.length === 0).length ?? 0;
  const bad = rows?.filter((r) => r.errors.length > 0) ?? [];
  return (
    <Modal title={`Import ${title} from CSV`} onClose={onClose}>
      <div className="space-y-4 text-sm">
        <p>Columns: {columns.map((c) => <code key={c.key} className="mr-1 rounded bg-slate-100 px-1">{c.key}{c.required ? "*" : ""}</code>)}</p>
        <button className="btn-secondary" onClick={template}>Download template</button>
        <input type="file" accept=".csv,text/csv" aria-label="CSV file" onChange={(e) => e.target.files?.[0] && onFile(e.target.files[0])} />
        {err && <Alert kind="error">{err}</Alert>}
        {rows && !done && (<>
          <Alert kind={bad.length ? "warn" : "success"}>{rows.length} rows read · {valid} ready · {bad.length} with errors (skipped)</Alert>
          {bad.length > 0 && (
            <div className="max-h-48 overflow-auto rounded border border-red-200">
              <table className="w-full text-xs"><thead><tr><th className="th">Row</th><th className="th">Problems</th></tr></thead>
                <tbody>{bad.map((r) => <tr key={r.n} className="border-t"><td className="td">{r.n}</td><td className="td text-red-700">{r.errors.join("; ")}</td></tr>)}</tbody></table>
            </div>
          )}
          <div className="max-h-48 overflow-auto rounded border border-slate-200">
            <table className="w-full text-xs"><thead><tr>{columns.map((c) => <th key={c.key} className="th">{c.key}</th>)}</tr></thead>
              <tbody>{rows.slice(0, 20).map((r) => <tr key={r.n} className={`border-t ${r.errors.length ? "bg-red-50" : ""}`}>{columns.map((c) => <td key={c.key} className="px-2 py-1">{r.data[c.key]}</td>)}</tr>)}</tbody></table>
            {rows.length > 20 && <p className="p-2 text-slate-500">Showing first 20 rows</p>}
          </div>
          <button className="btn-primary w-full" disabled={busy || valid === 0} onClick={run}>{busy ? "Importing…" : `Import ${valid} rows`}</button>
        </>)}
        {done && (<>
          <Alert kind={done.failed.length ? "warn" : "success"}>{done.ok} imported · {done.failed.length} failed</Alert>
          {done.failed.length > 0 && <ul className="max-h-40 overflow-auto text-xs text-red-700">{done.failed.map((f) => <li key={f.n}>Row {f.n}: {f.msg}</li>)}</ul>}
          <button className="btn-secondary w-full" onClick={onClose}>Close</button>
        </>)}
      </div>
    </Modal>
  );
}
