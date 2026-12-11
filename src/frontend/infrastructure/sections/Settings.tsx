"use client";
import { useState } from "react";
import { BellRing, Globe, Monitor, Save, SlidersHorizontal } from "lucide-react";
import { cn } from "@/lib/utils";
import s from "../infra.module.css";
import { fmtDateTime } from "../client";
import { useInfra, useInfraCtx, type Prefs } from "../context";
import { Card, ErrorBox, KV, LoadingCards, Notice, PageHeader, Seg } from "../ui";

type Data = {
  settings: { refresh_seconds: number; thresholds: Record<string, number>; updated_at: string | null; updated_by: string | null };
  ranges: Record<string, [number, number]>;
  domains: { approvedSuffixes: string[]; approvedEndpoints: { ipv4: string }[]; certificateStaging: boolean; note: string };
};

const TH: Record<string, [string, string]> = {
  cpu_pct: ["แจ้งเตือนเมื่อ CPU สูงกว่า", "%"], mem_pct: ["แจ้งเตือนเมื่อ RAM สูงกว่า", "%"], disk_pct: ["แจ้งเตือนเมื่อดิสก์ใช้เกิน", "%"],
  backup_max_age_h: ["แจ้งเตือนเมื่อ backup เก่ากว่า", "ชม."], repl_lag_s: ["แจ้งเตือนเมื่อ replication lag เกิน", "วินาที"], cert_min_h: ["แจ้งเตือนเมื่อใบรับรองเหลือน้อยกว่า", "ชม."],
};

export default function SettingsSection() {
  const d = useInfra<Data>("settings", undefined, { interval: null });
  if (d.error && !d.data) return <ErrorBox message={d.error} onRetry={d.refresh} />;
  if (!d.data) return <LoadingCards n={3} />;
  return <SettingsForm key={d.data.settings.updated_at ?? "default"} data={d.data} refresh={d.refresh} />;
}

function SettingsForm({ data, refresh }: { data: Data; refresh: () => void }) {
  const ctx = useInfraCtx();
  const [th, setTh] = useState<Record<string, number>>(data.settings.thresholds);
  const dirty = Object.keys(th).some((k) => th[k] !== data.settings.thresholds[k]);
  const invalid = Object.entries(th).find(([k, v]) => { const r = data.ranges[k]; return !r || !Number.isFinite(v) || v < r[0] || v > r[1]; });
  return (
    <div className="space-y-4">
      <PageHeader title="ตั้งค่าโครงสร้างพื้นฐาน" subtitle="การแสดงผลส่วนตัว และเกณฑ์การแจ้งเตือนของระบบ" />
      <div className="grid gap-4 xl:grid-cols-2">
        <Card title="การแสดงผล (เฉพาะเบราว์เซอร์นี้)" icon={<Monitor className="w-4 h-4" />} accent>
          <div className="space-y-4">
            <div><div className="text-sm font-medium mb-1.5">ธีม</div>
              <Seg label="ธีม" value={ctx.prefs.theme} onChange={(v) => ctx.setPrefs({ theme: v })} options={[{ value: "light", label: "สว่าง" }, { value: "dark", label: "มืด" }, { value: "system", label: "ตามระบบ" }]} /></div>
            <div><div className="text-sm font-medium mb-1.5">ความหนาแน่น</div>
              <Seg label="ความหนาแน่น" value={ctx.prefs.density} onChange={(v) => ctx.setPrefs({ density: v })} options={[{ value: "comfortable", label: "สบายตา" }, { value: "compact", label: "กระชับ" }]} /></div>
            <div><div className="text-sm font-medium mb-1.5">รีเฟรชอัตโนมัติ</div>
              <Seg label="รีเฟรชอัตโนมัติ" value={String(ctx.prefs.refreshSeconds)} onChange={(v) => ctx.setPrefs({ refreshSeconds: Number(v) })}
                options={[{ value: "15", label: "15 วิ" }, { value: "30", label: "30 วิ" }, { value: "60", label: "1 นาที" }, { value: "300", label: "5 นาที" }]} />
              <p className={cn("text-[11px] mt-1", s.muted)}>หยุดรีเฟรชอัตโนมัติเมื่อแท็บถูกซ่อน</p></div>
            <div><div className="text-sm font-medium mb-1.5">ช่วงเวลากราฟเริ่มต้น</div>
              <Seg label="ช่วงเวลากราฟ" value={ctx.prefs.range} onChange={(v: Prefs["range"]) => ctx.setPrefs({ range: v })}
                options={[{ value: "1h", label: "1 ชม." }, { value: "6h", label: "6 ชม." }, { value: "24h", label: "24 ชม." }, { value: "7d", label: "7 วัน" }, { value: "30d", label: "30 วัน" }]} /></div>
          </div>
        </Card>
        <Card title="เกณฑ์การแจ้งเตือน (ทั้งระบบ)" icon={<BellRing className="w-4 h-4" />}>
          <form className="space-y-3" onSubmit={(e) => {
            e.preventDefault();
            if (!dirty || invalid) return;
            ctx.runAction({
              op: "settings.set", args: { thresholds: th }, fresh: true, title: "บันทึกเกณฑ์การแจ้งเตือน",
              description: "เกณฑ์ใหม่มีผลกับการประเมินรอบถัดไป (ภายใน 1 นาที) สำหรับผู้ดูแลทุกคน",
              impact: Object.keys(th).filter((k) => th[k] !== data.settings.thresholds[k]).map((k) => `${TH[k]?.[0] ?? k}: ${data.settings.thresholds[k]} → ${th[k]} ${TH[k]?.[1] ?? ""}`),
              onDone: () => refresh(),
            });
          }}>
            {Object.keys(data.settings.thresholds).map((k) => {
              const r = data.ranges[k];
              const bad = r && (th[k] < r[0] || th[k] > r[1] || !Number.isFinite(th[k]));
              return (
                <label key={k} className="grid grid-cols-[1fr_120px] items-center gap-3">
                  <span className="text-sm">{TH[k]?.[0] ?? k}<span className={cn("block text-[11px]", s.muted)}>ช่วงที่อนุญาต {r?.[0]}–{r?.[1]} {TH[k]?.[1]}</span></span>
                  <input type="number" className={s.input} value={Number.isFinite(th[k]) ? th[k] : ""} min={r?.[0]} max={r?.[1]} aria-invalid={bad || undefined}
                    style={bad ? { borderColor: "var(--ic-bad)" } : undefined}
                    onChange={(e) => setTh({ ...th, [k]: e.target.value === "" ? NaN : Number(e.target.value) })} />
                </label>
              );
            })}
            <div className="flex items-center justify-between gap-2 pt-2">
              <span className={cn("text-[11px]", s.muted)}>แก้ล่าสุด: {data.settings.updated_at ? `${fmtDateTime(data.settings.updated_at)} โดย ${data.settings.updated_by}` : "ค่าเริ่มต้น"}</span>
              <div className="flex gap-2">
                <button type="button" className={s.btn} disabled={!dirty} onClick={() => setTh(data.settings.thresholds)}>ยกเลิก</button>
                <button type="submit" className={cn(s.btn, s.btnPrimary)} disabled={!dirty || !!invalid}><Save className="w-4 h-4" />บันทึก</button>
              </div>
            </div>
          </form>
        </Card>
      </div>
      <div className="grid gap-4 xl:grid-cols-2">
        <Card title="ขอบเขตโดเมน" icon={<Globe className="w-4 h-4" />}>
          <KV rows={[
            ["โดเมนที่อนุญาต", data.domains.approvedSuffixes.join(", ")],
            ["ปลายทางที่อนุมัติ", data.domains.approvedEndpoints.length ? data.domains.approvedEndpoints.map((e) => e.ipv4).join(", ") : "ยังไม่มี (รออนุมัติ)"],
            ["ใบรับรองสำหรับโดเมนใหม่", data.domains.certificateStaging ? "Let's Encrypt staging (ทดสอบ)" : "Let's Encrypt production"],
          ]} />
          <p className={cn("text-[11px] mt-3", s.muted)}>{data.domains.note}</p>
        </Card>
        <Card title="สิ่งที่ตั้งค่าจากเว็บไม่ได้ (ตั้งใจ)" icon={<SlidersHorizontal className="w-4 h-4" />}>
          <Notice tone="info">
            firewall, SSH, VPN, DNS ของมหาวิทยาลัย, keepalived/VIP, credential และรายการสิทธิ์ผู้ใช้ — ต้องเปลี่ยนโดยผู้ดูแลระบบหลังได้รับอนุมัติจากเจ้าของ
          </Notice>
        </Card>
      </div>
    </div>
  );
}
