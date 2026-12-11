import { useEffect, useState } from "react";
import { useParams, Link } from "react-router-dom";
import QRCode from "qrcode";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../lib/auth";
import { ageOf, fmtDate } from "../../lib/format";
import { Spinner } from "../../components/ui";

export default function UhidCard() {
  const { id = "" } = useParams();
  const a = useAuth();
  const [p, setP] = useState<any>(null);
  const [hdr, setHdr] = useState<any>(null);
  const [qr, setQr] = useState("");
  useEffect(() => {
    (async () => {
      const { data } = await supabase.from("patients").select("id, uhid, full_name, sex, dob, mobile, created_at, branch_id").eq("id", id).single();
      setP(data);
      if (data) {
        setQr(await QRCode.toDataURL(data.uhid, { margin: 1, width: 160 }));
        const { data: h } = await supabase.from("print_settings").select("title, address, phone").eq("branch_id", a.branchId!).maybeSingle();
        setHdr(h);
      }
    })();
  }, [id, a.branchId]);
  async function print() {
    await supabase.rpc("log_event", { _org: a.orgId, _branch: a.branchId, _action: "print", _entity: "patients", _entity_id: id, _summary: "Printed UHID card" });
    window.print();
  }
  if (!p) return <Spinner />;
  return (
    <div>
      <div className="no-print mb-4 flex gap-2"><Link to={`/patients/${id}`} className="btn-secondary">Back</Link><button className="btn-primary" onClick={print}>Print card</button></div>
      <div className="print-area mx-auto w-[86mm] rounded-xl border border-slate-300 bg-white p-4 text-slate-900">
        <p className="text-sm font-bold">{hdr?.title ?? a.currentOrg?.name}</p>
        <p className="text-[10px] text-slate-600">{hdr?.address} {hdr?.phone ? "· " + hdr.phone : ""}</p>
        <div className="mt-3 flex items-center gap-3">
          {qr && <img src={qr} alt={`QR code for ${p.uhid}`} className="h-24 w-24" />}
          <div className="text-sm">
            <p className="font-mono text-base font-bold">{p.uhid}</p>
            <p className="font-medium">{p.full_name}</p>
            <p className="text-xs">{p.sex} / {ageOf(p.dob)}</p>
            <p className="text-xs">Registered {fmtDate(p.created_at)}</p>
          </div>
        </div>
        <p className="mt-2 text-[10px] text-slate-500">Please bring this card on every visit.</p>
      </div>
    </div>
  );
}
