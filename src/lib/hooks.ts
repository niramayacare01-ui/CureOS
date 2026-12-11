import { useCallback, useEffect, useRef, useState } from "react";
import { friendlyError } from "./format";

// Load data with loading / error / reload. Never logs patient data.
export function useLoad<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const seq = useRef(0);
  const reload = useCallback(async () => {
    const my = ++seq.current;
    setLoading(true); setError("");
    try { const d = await fn(); if (my === seq.current) setData(d); }
    catch (e) { if (my === seq.current) setError(friendlyError(e)); }
    finally { if (my === seq.current) setLoading(false); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => { reload(); }, [reload]);
  return { data, error, loading, reload, setData };
}

export function useInterval(fn: () => void, ms: number | null) {
  const saved = useRef(fn); saved.current = fn;
  useEffect(() => { if (ms === null) return; const id = setInterval(() => saved.current(), ms); return () => clearInterval(id); }, [ms]);
}

// throw the Supabase error so useLoad shows it
export function must<T>(r: { data: T | null; error: any }): T {
  if (r.error) throw r.error;
  return r.data as T;
}
