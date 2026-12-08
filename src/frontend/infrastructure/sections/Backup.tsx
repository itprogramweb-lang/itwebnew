"use client";
import { useState } from "react";
import { Archive, FileCheck2, HardDriveDownload, KeyRound, ListChecks, PlayCircle, ShieldCheck } from "lucide-react";
import { cn } from "@/lib/utils";
import s from "../infra.module.css";
import { STATUS_TH, fmtBytes, fmtDateTime, fmtDuration } from "../client";
import { useInfra, useInfraCtx } from "../context";
import { Card, Copyable, ErrorBox, KV, LoadingCards, Meter, Notice, PageHeader, SearchInput, StatusPill, Updated } from "../ui";

type ArchiveItem = { name: string; bytes: number; createdAt: string; sha256: string | null; onSecondaryVerified: boolean; secondaryVerifiedAt: string | null };
type Job = { id: string; type: string; state: string; createdAt: string; finishedAt: string | null; error: string | null; args: Record<string, unknown>; result: Record<string, unknown> | null };
type Backups = {
  last: { backup_id: string; sha256: string; size_bytes: number; created_at_utc: string; duration_seconds: number; application_build_id: string; status: string; restore_test_status: string };
  archives: ArchiveItem[];
  timers: { timer: string; label: string; next: string | null; last: string | null; lastResult: string; durationSeconds: number | null }[];
  frequency: string;
  encryption: { algorithm: string; recipientSubkey: string; primaryFingerprint: string };
  location: { primary: string; secondary: string };
  offHost: { archives_primary: number; archives_verified_on_secondary: number; mismatch: number; status: string; note: string } | null;
  offHostAt: string;
  secondaryDisk: { freeBytes: number; usedPercent: number } | null;
  primaryDisk: { freeBytes: number; totalBytes: number };
  restoreHistory: { telemetry: { state: string; verifiedAt: string } | null; evidence: { file: string; modifiedAt: string; fields: Record<string, unknown> } | null };
  recoveryKeyCustody: { status: string; attestedAt: string | null; attestedBy: string | null; copies: number | null; procedure: string };
  jobs: Job[];
};

const JOB_TH: Record<string, string> = { "backup.run": "สำรองข้อมูลทันที", "backup.verify": "ตรวจความถูกต้องไฟล์ backup", "restore.verify": "ทดสอบกู้คืนแบบแยกขาด" };

export default function Backup() {
  const ctx = useInfraCtx();
  const d = useInfra<Backups>("backups");
  const [q, setQ] = useState("");
  const [copies, setCopies] = useState(2);
  if (d.error && !d.data) return <ErrorBox message={d.error} onRetry={d.refresh} />;
  if (!d.data) return <LoadingCards n={6} />;
  const x = d.data;
  const bt = x.timers.find((t) => t.timer === "itweb-candidate-backup.timer");
  const ageH = x.last.created_at_utc ? (ctx.now - Date.parse(x.last.created_at_utc)) / 3_600_000 : null;
  const usedPrimary = 100 * (1 - x.primaryDisk.freeBytes / x.primaryDisk.totalBytes);
  const archives = x.archives.filter((a) => a.name.includes(q.trim()));
  const custody = x.recoveryKeyCustody;
  return (
    <div className="space-y-4">
      <PageHeader title="สำรองและกู้คืนข้อมูล" subtitle="backup เข้ารหัสรายวัน, สำเนาบนเครื่องสำรอง, และการทดสอบกู้คืนแบบแยกขาด (ไม่กู้ทับ production)"
        actions={<>
          <Updated at={d.at} />
          <button type="button" className={cn(s.btn, s.btnPrimary)} onClick={() => ctx.runAction({
            op: "backup.run", fresh: true, confirmWord: "BACKUP", title: "สำรองข้อมูลทันที",
            description: "รันงานสำรองข้อมูลเข้ารหัสชุดเดียวกับ timer รายวัน (ฐานข้อมูล + ไฟล์ + release + config)",
            impact: ["ระหว่างสำรอง (~1–2 นาที) เว็บจะเปิดได้ แต่การแก้ไขข้อมูลถูกพักชั่วคราว", "จำกัด 1 ครั้งต่อ 6 ชั่วโมง", "Supabase Studio จะหยุดชั่วคราวระหว่างสำรอง"],
            onDone: () => d.refresh(),
          })}><PlayCircle className="w-4 h-4" />สำรองข้อมูลทันที</button>
        </>} />

      <div className="grid gap-3 grid-cols-2 xl:grid-cols-4">
        <div className={s.card}>
          <div className={cn("text-xs", s.muted)}>backup ล่าสุด</div>
          <div className={cn(s.metricSmall, "mt-1")}>{ageH === null ? "—" : ageH < 1 ? "ไม่ถึง 1 ชม." : `${ageH.toFixed(1)} ชม. ที่แล้ว`}</div>
          <div className="mt-1"><StatusPill status={ageH !== null && ageH < 30 ? "healthy" : "degraded"} label={STATUS_TH[x.last.status] ?? x.last.status} /></div>
        </div>
        <div className={s.card}>
          <div className={cn("text-xs", s.muted)}>รอบถัดไป</div>
          <div className={cn(s.metricSmall, "mt-1")}>{bt?.next ? fmtDateTime(bt.next) : "—"}</div>
          <div className={cn("text-[11px] mt-1", s.muted)}>{x.frequency}</div>
        </div>
        <div className={s.card}>
          <div className={cn("text-xs", s.muted)}>สำเนาบนเครื่องสำรอง</div>
          <div className={cn(s.metricSmall, "mt-1")}>{x.offHost ? `${x.offHost.archives_verified_on_secondary} / ${x.offHost.archives_primary}` : "—"}</div>
          <div className={cn("text-[11px] mt-1", s.muted)}>ตรวจ SHA-256 ตรงกัน · <Updated at={x.offHostAt} label="" /></div>
        </div>
        <div className={s.card}>
          <div className={cn("text-xs", s.muted)}>พื้นที่เครื่องหลัก</div>
          <div className={cn(s.metricSmall, "mt-1")}>ว่าง {fmtBytes(x.primaryDisk.freeBytes)}</div>
          <div className="mt-2"><Meter value={usedPrimary} warn={75} bad={85} /></div>
        </div>
      </div>

      <div className="grid gap-4 xl:grid-cols-3">
        <Card title="รายละเอียด backup ล่าสุด" icon={<HardDriveDownload className="w-4 h-4" />} accent className="xl:col-span-2">
          <KV rows={[
            ["ไฟล์", <Copyable key="f" value={x.last.backup_id} />],
            ["SHA-256", <Copyable key="s" value={x.last.sha256} display={x.last.sha256?.slice(0, 20) + "…"} />],
            ["ขนาด", fmtBytes(x.last.size_bytes)], ["สร้างเมื่อ", fmtDateTime(x.last.created_at_utc)], ["ใช้เวลา", fmtDuration(x.last.duration_seconds)],
            ["Build ของเว็บในชุดนี้", <span key="b" className={s.mono}>{x.last.application_build_id}</span>],
            ["การเข้ารหัส", `${x.encryption.algorithm} → subkey ${x.encryption.recipientSubkey}`],
            ["ที่เก็บ", `${x.location.primary} และ ${x.location.secondary}`],
            ["ทดสอบกู้คืนล่าสุด", x.restoreHistory.evidence ? `${String(x.restoreHistory.evidence.fields.tested_at_ict ?? fmtDateTime(x.restoreHistory.evidence.modifiedAt))} · แยกขาด (network=none)` : x.restoreHistory.telemetry ? fmtDateTime(x.restoreHistory.telemetry.verifiedAt) : "ยังไม่มี"],
          ]} />
          {x.offHost?.note && <p className={cn("text-[11px] mt-3", s.muted)}>หมายเหตุ: กุญแจถอดรหัสไม่ถูกคัดลอกไปเครื่องสำรอง (ตั้งใจ) — เครื่องสำรองเก็บได้เฉพาะไฟล์ที่เข้ารหัสแล้ว</p>}
        </Card>
        <Card title="กุญแจกู้คืน (recovery key)" icon={<KeyRound className="w-4 h-4" />}>
          <StatusPill status={custody.status === "owner_attested" ? "healthy" : "degraded"} label={custody.status === "owner_attested" ? "เจ้าของยืนยันการเก็บแล้ว" : "ยังไม่ยืนยันการเก็บนอก server"} />
          <p className={cn("text-sm mt-2 leading-relaxed", s.text2)}>
            {custody.status === "owner_attested"
              ? `ยืนยันโดย ${custody.attestedBy} เมื่อ ${fmtDateTime(custody.attestedAt)} · ${custody.copies} สำเนา (เป็นการยืนยันของเจ้าของ ระบบมองไม่เห็นสื่อเก็บออฟไลน์)`
              : "ถ้าเครื่องหลักเสียหายทั้งเครื่อง จะถอดรหัส backup ไม่ได้จนกว่าจะมีสำเนากุญแจเก็บนอก server"}
          </p>
          <p className={cn("text-xs mt-2", s.muted)}>ขั้นตอน: {custody.procedure}</p>
          <div className="mt-3 flex items-center gap-2">
            <select className={cn(s.input, "!w-28")} value={copies} onChange={(e) => setCopies(Number(e.target.value))} aria-label="จำนวนสำเนา">
              {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n} สำเนา</option>)}
            </select>
            <button type="button" className={cn(s.btn, s.btnSm)} onClick={() => ctx.runAction({
              op: "recovery.attest", args: { copies, hashVerified: true, storedOffline: true }, fresh: true, confirmWord: "ยืนยัน",
              title: "ยืนยันว่าเก็บกุญแจกู้คืนนอก server แล้ว",
              description: `เจ้าของยืนยันว่าได้ export กุญแจด้วย sudo itweb-recovery-key-export, ตรวจ SHA-256 ตรงกัน และเก็บ ${copies} สำเนาไว้นอก server ในที่ปลอดภัยแล้ว`,
              impact: ["บันทึกเป็นคำยืนยันของเจ้าของพร้อมชื่อผู้ยืนยัน (ระบบตรวจสื่อออฟไลน์เองไม่ได้)", "กดเฉพาะเมื่อทำครบจริงเท่านั้น"],
              onDone: () => d.refresh(),
            })}><ShieldCheck className="w-3.5 h-3.5" />บันทึกคำยืนยัน</button>
          </div>
        </Card>
      </div>

      <Card title={`ไฟล์ backup (${x.archives.length})`} icon={<Archive className="w-4 h-4" />}>
        <div className="mb-3 max-w-sm"><SearchInput value={q} onChange={setQ} placeholder="ค้นหาตามชื่อไฟล์ (เช่น 20261207)" /></div>
        <div className="overflow-x-auto -mx-1">
          <table className={s.table}>
            <thead><tr><th>ไฟล์</th><th>ขนาด</th><th>สร้างเมื่อ</th><th>เครื่องสำรอง</th><th>SHA-256</th><th /></tr></thead>
            <tbody>
              {archives.map((a) => (
                <tr key={a.name}>
                  <td className={s.mono}>{a.name.replace(".tar.gz.gpg", "")}</td>
                  <td className="whitespace-nowrap">{fmtBytes(a.bytes)}</td>
                  <td className="whitespace-nowrap">{fmtDateTime(a.createdAt)}</td>
                  <td><StatusPill status={a.onSecondaryVerified ? "healthy" : "degraded"} label={a.onSecondaryVerified ? "ตรวจแล้ว" : "ยังไม่ยืนยัน"} /></td>
                  <td>{a.sha256 ? <Copyable value={a.sha256} display={a.sha256.slice(0, 10) + "…"} /> : "—"}</td>
                  <td className="whitespace-nowrap text-right">
                    <button type="button" className={cn(s.btn, s.btnSm)} onClick={() => ctx.runAction({
                      op: "backup.verify", args: { archive: a.name }, fresh: true, title: "ตรวจความถูกต้องไฟล์ backup",
                      description: `ตรวจ SHA-256 ของ ${a.name} และตรวจว่าเข้ารหัสด้วยกุญแจที่ถูกต้อง (ไม่ถอดรหัส)`, onDone: () => d.refresh(),
                    })}><FileCheck2 className="w-3.5 h-3.5" />ตรวจไฟล์</button>{" "}
                    <button type="button" className={cn(s.btn, s.btnSm)} onClick={() => ctx.runAction({
                      op: "restore.verify", args: { archive: a.name }, fresh: true, title: "ทดสอบกู้คืนแบบแยกขาด",
                      description: `ถอดรหัส ${a.name} แบบ stream, ตรวจ checksum ทุกไฟล์ และอ่านโครงสร้าง dump ใน container ที่ไม่มีเครือข่าย — ไม่เขียนทับข้อมูล production`,
                      impact: ["ใช้ CPU/ดิสก์ช่วงสั้น ๆ (ประมาณ 10–60 วินาที)", "ไม่มีปุ่มกู้คืนทับ production บนเว็บ — การกู้คืนจริงทำตามคู่มือโดยผู้ดูแล"],
                      onDone: () => d.refresh(),
                    })}><ListChecks className="w-3.5 h-3.5" />ทดสอบกู้คืน</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Card title="งานล่าสุดจากศูนย์ควบคุม">
        {x.jobs.length === 0 ? <p className={cn("text-sm", s.muted)}>ยังไม่มีงาน</p> : (
          <table className={s.table}>
            <thead><tr><th>งาน</th><th>ไฟล์</th><th>สถานะ</th><th>เริ่ม</th><th>ผล</th></tr></thead>
            <tbody>
              {x.jobs.map((j) => (
                <tr key={j.id}>
                  <td>{JOB_TH[j.type] ?? j.type}</td>
                  <td className={s.mono}>{String(j.args.archive ?? "—").replace(".tar.gz.gpg", "")}</td>
                  <td><StatusPill status={j.state} /></td>
                  <td className="whitespace-nowrap">{fmtDateTime(j.createdAt)}</td>
                  <td className={cn("text-xs", s.muted)}>{j.error ?? summarize(j.result)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
      <Notice tone="info" title="การกู้คืนข้อมูลจริง">
        เว็บนี้ไม่มีปุ่มกู้คืนทับ production โดยเจตนา — ถ้าต้องกู้คืนจริง ให้ผู้ดูแลทำตามคู่มือ “สำรองและกู้คืน” ในหน้าคู่มือผู้ดูแล หลังได้รับอนุมัติ
      </Notice>
    </div>
  );
}

function summarize(r: Record<string, unknown> | null): string {
  if (!r) return "—";
  const parts: string[] = [];
  if ("matches" in r) parts.push(r.matches ? "SHA-256 ตรง" : "SHA-256 ไม่ตรง");
  if (typeof r.encryptedTo === "string") parts.push(`เข้ารหัสถึง ${r.encryptedTo}`);
  if (typeof r.checksums === "number") parts.push(`ตรวจ checksum ${r.checksums} ไฟล์`);
  if (r.dumps && typeof r.dumps === "object") {
    for (const [k, v] of Object.entries(r.dumps as Record<string, { ok: boolean; tablesWithData: number }>)) {
      if (k.includes("postgres.dump")) parts.push(`postgres.dump ${v.ok ? "อ่านได้" : "อ่านไม่ได้"} (${v.tablesWithData} ตาราง)`);
    }
  }
  return parts.join(" · ") || "สำเร็จ";
}
