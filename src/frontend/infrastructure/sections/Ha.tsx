"use client";
import { ClipboardCheck, Database, FlaskConical, Network, RadioTower, Server, ShieldOff } from "lucide-react";
import { cn } from "@/lib/utils";
import s from "../infra.module.css";
import { fmtBytes, fmtDateTime } from "../client";
import { useInfra } from "../context";
import { SERVER_NAME, flowsFromB, readingAt, roleText, serverState, writerSummary, yesNo, type ServerRoles } from "@/lib/infra/serverRoles";
import { Card, Copyable, Empty, ErrorBox, KV, LoadingCards, Notice, PageHeader, StatusPill, Updated } from "../ui";

type Ha = {
  model: string; activeWriter: string; servers?: ServerRoles; generatedAt: string; tunnel: string; pgHba: string;
  replication: { state: string; replayLagSeconds: number | null; replayLagBytes: number | null; slotActive: boolean; slotWalStatus: string; primaryInRecovery: boolean } | null;
  secondary: { host: string; role: string; state: string; ageSeconds: number | null; lastContactAt?: string | null; keepalived: string; nginx: string; vipHeldHere: boolean | null;
    database: { inRecovery: boolean; walReceiver: string; timeline: number; secondsSinceLastReplayedTransaction: number } | null;
    storageReplica?: { files: number } | null; backupReplica?: { archives: number; latest: string } | null; problems: string[] };
  storageSync: Record<string, { status: string; seconds?: number } & Record<string, unknown>> | null; storageSyncAt: string;
  releaseSync: string;
  vip: { address: string; configured: boolean; observedOnPrimary: boolean; observedOnSecondary: boolean | null; productionDomainReady: boolean; note: string };
  keepalived: { currentSha256: string | null; proposedSha256: string | null; proposedInstalled: boolean; primaryGuardScriptInstalled: boolean; nopreempt: boolean; staleGuardTracked: boolean };
  promotionReadiness: string;
  checklist: { item: string; status: string; evidence: string }[];
  drills: { file: string; modifiedAt: string; fields: Record<string, unknown> }[];
  operatorGuidance: string;
};

const SYNC_TH: Record<string, string> = { storage: "ไฟล์ Storage", backups: "ไฟล์ backup", release: "Release ของเว็บ", config: "ไฟล์ตั้งค่า" };

export default function Ha() {
  const d = useInfra<Ha>("ha");
  if (d.error && !d.data) return <ErrorBox message={d.error} onRetry={d.refresh} />;
  if (!d.data) return <LoadingCards n={6} />;
  const x = d.data;
  const sec = x.secondary;
  const b = serverState(x.servers, "b");
  const writer = writerSummary(x.servers);
  const repl = x.replication?.state === "streaming" ? x.replication : null;
  return (
    <div className="space-y-4">
      <PageHeader title="ระบบ HA และเครื่องสำรอง" subtitle={x.model} actions={<Updated at={x.generatedAt} />} />
      <HaFlow x={x} />
      {!b.reachable && <Notice tone="warn" title={`ติดต่อ ${SERVER_NAME.b} ไม่ได้ — ตอนนี้ไม่มีเครื่องสำรองพร้อมรับงาน`}>เว็บไซต์ยังให้บริการจากเครื่องที่ทำงานอยู่ ข้อมูลใหม่จะถูกเก็บรอส่งจนกว่าเครื่องจะกลับมา ค่าที่ไม่ได้รับจากเครื่องนั้นจะแสดงว่า “ไม่ทราบ”</Notice>}
      <Notice tone="block" title="ไม่มีปุ่ม failover บนเว็บ (ตั้งใจ)">{x.operatorGuidance}</Notice>
      <div className="grid gap-4 xl:grid-cols-3">
        <Card title="บทบาทปัจจุบัน" icon={<Network className="w-4 h-4" />} accent>
          <KV rows={[
            ["เครื่องที่เขียนข้อมูล", <StatusPill key="w" status={writer.status} label={writer.label} live={writer.status === "healthy"} />],
            ["เครื่องสำรอง", <span key="s">{sec.host ?? SERVER_NAME.b} · <StatusPill status={!b.reachable ? "offline" : sec.state === "healthy" ? "healthy" : "degraded"} label={roleText(b)} /></span>],
            ["Replication", repl ? `${repl.state} · lag ${repl.replayLagSeconds} วิ (${fmtBytes(repl.replayLagBytes)})` : x.replication ? "ไม่ได้เชื่อมต่อ" : "—"],
            ["Slot", x.replication ? `${x.replication.slotActive ? "active" : "inactive"} · ${x.replication.slotWalStatus}` : "—"],
            ["Standby", sec.database ? `${sec.database.inRecovery ? "in recovery" : "เขียนได้ (ไม่อยู่ใน recovery)"} · WAL ${sec.database.walReceiver} · timeline ${sec.database.timeline}` : "ไม่ทราบ"],
            ["Tunnel replication", x.tunnel], ["pg_hba สำหรับ replication", x.pgHba],
            ["ข้อมูลเครื่องสำรอง", <Updated key="u" at={sec.lastContactAt ?? readingAt(x.generatedAt, sec.ageSeconds)} label="" />],
            ["ความพร้อม promote", <StatusPill key="p" status={x.promotionReadiness === "ready" ? "healthy" : "blocked"} label={x.promotionReadiness === "ready" ? "พร้อม" : "ยังไม่พร้อม (ติดเงื่อนไข)"} />],
          ]} />
        </Card>
        <Card title="Virtual IP (VIP)" icon={<RadioTower className="w-4 h-4" />}>
          <div className="mb-3"><Copyable value={x.vip.address} /></div>
          <KV rows={[
            [`อยู่ที่ ${SERVER_NAME.a}`, yesNo(x.vip.observedOnPrimary)], [`อยู่ที่ ${SERVER_NAME.b}`, yesNo(x.vip.observedOnSecondary)],
            ["พร้อมใช้กับโดเมน production", <StatusPill key="r" status={x.vip.productionDomainReady ? "healthy" : "blocked"} label={x.vip.productionDomainReady ? "พร้อม" : "ยังไม่พร้อม"} />],
          ]} />
          <p className={cn("text-xs mt-3", s.muted)}>{x.vip.note}</p>
        </Card>
        <Card title="Keepalived" icon={<ShieldOff className="w-4 h-4" />}>
          <KV rows={[
            ["ค่าที่ปลอดภัย (ข้อเสนอ)", <StatusPill key="k" status={x.keepalived.proposedInstalled ? "healthy" : "blocked"} label={x.keepalived.proposedInstalled ? "ติดตั้งแล้ว" : "ยังไม่ติดตั้ง — รออนุมัติ"} />],
            ["nopreempt", x.keepalived.nopreempt ? "มี" : "ไม่มี"], ["guard กัน standby ค้าง", x.keepalived.staleGuardTracked ? "มี" : "ไม่มี"],
            ["สคริปต์ตรวจ PRIMARY", x.keepalived.primaryGuardScriptInstalled ? "ติดตั้งแล้ว" : "ยังไม่ติดตั้ง"],
            ["SHA-256 ปัจจุบัน", <Copyable key="c" value={x.keepalived.currentSha256} display={(x.keepalived.currentSha256 ?? "").slice(0, 12) + "…"} />],
            ["SHA-256 ข้อเสนอ", <Copyable key="p" value={x.keepalived.proposedSha256} display={(x.keepalived.proposedSha256 ?? "").slice(0, 12) + "…"} />],
          ]} />
          <p className={cn("text-xs mt-3", s.muted)}>keepalived บนเครื่องสำรอง: {sec.keepalived} · nginx เครื่องสำรอง: {sec.nginx}</p>
        </Card>
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <Card title="รายการตรวจความพร้อม failover" icon={<ClipboardCheck className="w-4 h-4" />}>
          <ul className="space-y-2">
            {x.checklist.map((c) => (
              <li key={c.item} className={cn("rounded-xl p-3 flex items-start justify-between gap-3", s.surface2)}>
                <div className="min-w-0"><div className="text-sm font-medium">{c.item}</div><div className={cn("text-xs mt-0.5", s.muted)}>{c.evidence}</div></div>
                <StatusPill status={c.status} />
              </li>
            ))}
          </ul>
        </Card>
        <Card title="การ sync ไปเครื่องสำรอง" action={<Updated at={x.storageSyncAt} />}>
          {x.storageSync ? (
            <table className={s.table}>
              <thead><tr><th>ส่วน</th><th>สถานะ</th><th>รายละเอียด</th></tr></thead>
              <tbody>
                {Object.entries(x.storageSync).map(([k, v]) => (
                  <tr key={k}>
                    <td>{SYNC_TH[k] ?? k}</td>
                    <td><StatusPill status={v.status === "ok" ? "healthy" : "degraded"} label={v.status} /></td>
                    <td className={cn("text-xs", s.muted)}>
                      {k === "storage" && `${String(v.primary_files)} / ${String(v.secondary_files)} ไฟล์ · ไม่ตรง ${String(v.missing_or_mismatch)}`}
                      {k === "backups" && `${String(v.archives_verified_on_secondary ?? "—")} / ${String(v.archives_primary ?? "—")} ไฟล์ตรวจแล้ว`}
                      {k === "release" && `build ${String(v.build_id ?? "—")} · ${v.build_id_on_secondary_sha_match === undefined ? "ยังไม่ได้เทียบ" : v.build_id_on_secondary_sha_match ? "ตรงกัน" : "ไม่ตรง"}`}
                      {k === "config" && (v.sha256_match === undefined ? "ยังไม่ได้เทียบ" : v.sha256_match ? "SHA ตรงกัน" : "SHA ไม่ตรง")}
                      {typeof v.seconds === "number" && ` · ${v.seconds} วิ`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : <Empty title="ยังไม่มีผลการ sync" />}
          <div className={cn("text-xs mt-3", s.muted)}>
            เครื่องสำรองมี backup {sec.backupReplica?.archives ?? "—"} ไฟล์ (ล่าสุด {sec.backupReplica?.latest ?? "—"}) และไฟล์ storage {sec.storageReplica?.files ?? "—"} ไฟล์
          </div>
          <div className={cn("text-xs mt-1", s.muted)}>{x.releaseSync}</div>
        </Card>
      </div>

      <Card title="หลักฐานการซ้อม (แยกขาด ไม่กระทบ production)" icon={<FlaskConical className="w-4 h-4" />}>
        {x.drills.length === 0 ? <Empty title="ยังไม่มีหลักฐานการซ้อม" /> : (
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {x.drills.map((dr) => (
              <div key={dr.file} className={cn("rounded-xl p-3", s.surface2)}>
                <div className="flex items-center justify-between gap-2"><span className={cn("text-xs truncate", s.mono)} title={dr.file}>{dr.file}</span>
                  {typeof dr.fields.result === "string" && <StatusPill status={dr.fields.result === "PASS" ? "healthy" : "degraded"} label={dr.fields.result} />}</div>
                <div className={cn("text-[11px] mt-0.5", s.muted)}>{fmtDateTime(dr.modifiedAt)}</div>
                <dl className="mt-2 text-xs space-y-0.5">
                  {Object.entries(dr.fields).filter(([k]) => k !== "result").slice(0, 7).map(([k, v]) => (
                    <div key={k} className="flex gap-2"><dt className={s.muted}>{k}</dt><dd className="truncate" title={String(v)}>{String(v)}</dd></div>
                  ))}
                </dl>
              </div>
            ))}
          </div>
        )}
        <p className={cn("text-[11px] mt-3", s.muted)}>การซ้อมทำบน container แยกที่ไม่มีเครือข่าย ไม่ได้ promote standby จริง และไม่ได้ย้าย VIP — HA ทางกายภาพยังต้องยืนยัน failure domain ของ VMware</p>
      </Card>
    </div>
  );
}

/** Replication lanes between the two servers from real sync results. A lane moves only when its data says it is streaming now. */
function HaFlow({ x }: { x: Ha }) {
  const sync = x.storageSync ?? {};
  const a = serverState(x.servers, "a");
  const b = serverState(x.servers, "b");
  const conflict = x.servers?.activeWriter === "CONFLICT";
  const st = (v?: string) => (v === "success" || v === "ok" || v === "streaming" ? "healthy" : v ? "degraded" : "unknown");
  const lanes: { id: string; label: string; status: string; detail: string; live?: boolean }[] = [
    { id: "db", label: "Database streaming", status: x.replication?.state === "streaming" ? ((x.replication.replayLagSeconds ?? 0) > 30 ? "degraded" : "healthy") : x.replication ? "degraded" : "unknown",
      detail: x.replication?.state === "streaming" ? `lag ${x.replication.replayLagSeconds} วิ · ${fmtBytes(x.replication.replayLagBytes)}` : x.replication ? "ไม่ได้เชื่อมต่อ" : "ไม่มีข้อมูล", live: x.replication?.state === "streaming" },
    { id: "storage", label: "Storage sync", status: st(sync.storage?.status), detail: sync.storage ? `${String(sync.storage.primary_files ?? "")}${sync.storage.primary_files !== undefined ? "/" : ""}${String(sync.storage.secondary_files ?? "")} ไฟล์` : "ไม่มีข้อมูล" },
    { id: "release", label: "Release sync", status: st(sync.release?.status ?? x.releaseSync), detail: x.releaseSync || "—" },
    { id: "config", label: "Config / Certificate sync", status: st(sync.config?.status), detail: sync.config ? (sync.config.sha256_match === false ? "sha256 ไม่ตรง" : "sha256 ตรงกัน") : "ไม่มีข้อมูล" },
    { id: "backups", label: "Backup copies", status: st(sync.backups?.status), detail: x.secondary.backupReplica ? `${x.secondary.backupReplica.archives} ชุด` : "—" },
  ];
  return (
    <section className={cn(s.card, "!p-5")} aria-label="แผนผังการซิงก์ HA">
      <div className="grid gap-4 lg:grid-cols-[minmax(0,13rem)_1fr_minmax(0,13rem)] items-center">
        <HostBox name={SERVER_NAME.a} role={roleText(a)} status={conflict ? "offline" : a.reachable ? "healthy" : "unknown"} icon={<Server className="w-5 h-5" />} vip={x.vip.observedOnPrimary} />
        <ol className="space-y-2" aria-label={`ช่องทางซิงก์จาก ${flowsFromB(x.servers) ? SERVER_NAME.b : SERVER_NAME.a} ไป ${flowsFromB(x.servers) ? SERVER_NAME.a : SERVER_NAME.b}`}>
          {lanes.map((l) => (
            <li key={l.id} className={s.lane} data-status={l.status}>
              <span className={cn(s.laneLine, l.live && s.laneLive)} aria-hidden />
              <span className={s.laneChip}>
                <span className="font-semibold">{l.label}</span>
                <span className={s.muted}>{l.detail}</span>
                <span className={cn("font-semibold", s.statusText)}>{l.status === "healthy" ? "ปกติ" : l.status === "unknown" ? "ไม่มีข้อมูล" : "ต้องตรวจ"}</span>
              </span>
            </li>
          ))}
        </ol>
        <HostBox name={SERVER_NAME.b} role={roleText(b)} status={conflict || !b.reachable ? "offline" : x.secondary.state === "healthy" ? "healthy" : "degraded"} icon={<Database className="w-5 h-5" />} vip={x.vip.observedOnSecondary === true} />
      </div>
      <div className={cn("text-[11px] mt-3 flex flex-wrap gap-x-4 gap-y-1", s.muted)}>
        <span>ซิงก์ล่าสุด <Updated at={x.storageSyncAt} label="" /></span>
        <span>ความพร้อมสลับเครื่อง: {x.promotionReadiness === "ready" ? "พร้อมตามผลตรวจ" : "ยังไม่พร้อม — ทำด้วยมือตามคู่มือเท่านั้น (ไม่ใช่ Failover Ready)"}</span>
      </div>
    </section>
  );
}

function HostBox({ name, role, status, icon, vip }: { name: string; role: string; status: string; icon: React.ReactNode; vip: boolean }) {
  return (
    <div className={cn(s.groupCard, s.card, "!p-4 text-center")} data-status={status}>
      <div className={cn(s.groupIcon, "mx-auto")}>{icon}</div>
      <div className="font-bold mt-2">{name}</div>
      <div className={cn("text-[11px] font-semibold tracking-wide", s.muted)}>{role}</div>
      <div className="mt-2 flex justify-center gap-1.5 flex-wrap"><StatusPill status={status} live={status === "healthy"} />{vip && <span className={cn(s.pill, s.s_awaiting_authorization)}>ถือ VIP</span>}</div>
    </div>
  );
}
