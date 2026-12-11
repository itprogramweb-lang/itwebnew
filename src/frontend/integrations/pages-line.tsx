"use client";
import { ConfigHistory, JobQueue } from "./config";
import { useState } from "react";
import Link from "next/link";
import { Loader2, PlugZap } from "lucide-react";
import { cn } from "@/lib/utils";
import s from "@/frontend/infrastructure/infra.module.css";
import { Card, KV, Notice, Seg, StatusPill } from "@/frontend/infrastructure/ui";
import { useSharedTheme } from "@/frontend/workspace/prefs";
import { api, useRead, useStudio, when } from "./data";
import { Loaded, NotInstalled, Table } from "./parts";

type Overview = {
  schema: "ok" | "not_installed" | "error"; vaultConfigured: boolean;
  ai: { enabled: boolean; freeOnly: boolean; model: string; keySource: "vault" | "env" | "none" };
  line: { newsEnabled: boolean; messagingToken: boolean; channelSecret: boolean; lastEventAt: string | null; eventsAvailable: boolean };
  last24h: { requestsAvailable: boolean; requests: number; failures: number; fallbacks: number; draftsAvailable: boolean; drafts: number };
};

const KEY_SOURCE = { vault: "Credential Vault", env: "ค่าบนเซิร์ฟเวอร์", none: "ไม่มี" };
const flag = (ok: boolean, yes = "ตั้งค่าแล้ว", no = "ยังไม่ตั้งค่า") => <StatusPill status={ok ? "healthy" : "not_configured"} label={ok ? yes : no} />;
const metric = (available: boolean, value: number) => (available ? <div className={s.metricValue}>{value}</div> : <div className={cn("text-sm", s.muted)}>ยังไม่มีการเก็บข้อมูล</div>);

export function OverviewPage() {
  const read = useRead<Overview>("overview");
  return (
    <Loaded read={read}>{(d) => (
      <>
        {d.schema === "not_installed" && <NotInstalled what="การตั้งค่า, Vault, Prompt Studio และสถิติ " />}
        {d.schema === "error" && <Notice tone="bad" title="อ่านนโยบาย AI ไม่ได้">ระบบจะไม่เรียก AI จนกว่าจะอ่านนโยบายได้ (LINE ใช้แบบร่างจากข้อมูลที่กรอก)</Notice>}
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <Card title="คำขอ AI 24 ชม.">{metric(d.last24h.requestsAvailable, d.last24h.requests)}</Card>
          <Card title="ล้มเหลว 24 ชม.">{metric(d.last24h.requestsAvailable, d.last24h.failures)}</Card>
          <Card title="ใช้โมเดลสำรอง 24 ชม.">{metric(d.last24h.requestsAvailable, d.last24h.fallbacks)}</Card>
          <Card title="ร่างข่าวจาก LINE 24 ชม.">{metric(d.last24h.draftsAvailable, d.last24h.drafts)}</Card>
        </div>
        <div className="grid gap-4 lg:grid-cols-2">
          <Card title="AI" action={<Link href="/dashboard/integrations/providers" className={cn("text-xs font-semibold", s.accentText)}>จัดการ</Link>}>
            <KV rows={[["สถานะ", <StatusPill key="s" status={d.ai.enabled ? "healthy" : "offline"} label={d.ai.enabled ? "เปิดใช้งาน" : "ปิดอยู่"} />], ["โมเดลหลัก", d.ai.model], ["แหล่ง API key", KEY_SOURCE[d.ai.keySource]], ["Free Only", d.ai.freeOnly ? "เปิด" : "ปิด"], ["Credential Vault", flag(d.vaultConfigured, "พร้อมใช้")]]} />
          </Card>
          <Card title="LINE" action={<Link href="/dashboard/integrations/line" className={cn("text-xs font-semibold", s.accentText)}>จัดการ</Link>}>
            <KV rows={[["สร้างข่าวผ่าน LINE", <StatusPill key="s" status={d.line.newsEnabled ? "healthy" : "offline"} label={d.line.newsEnabled ? "เปิดใช้งาน" : "ปิดชั่วคราว"} />], ["Messaging token", flag(d.line.messagingToken)], ["Channel secret", flag(d.line.channelSecret)], ["event ล่าสุด", d.line.eventsAvailable ? when(d.line.lastEventAt) : "ไม่มีข้อมูล"]]} />
          </Card>
        </div>
      </>
    )}</Loaded>
  );
}

type Line = {
  schema: string; newsEnabled: boolean; draftsAvailable: boolean; connectionsAvailable: boolean;
  drafts: { id: string; title: string; status: string; stuck: boolean; createdAt: string; author: string; aiSource: string | null; fallbackReason: string | null }[];
  connections: { user: string; displayName: string | null; linkedAt: string; revokedAt: string | null }[];
};
type LineTest = { token: string; botName: string | null; webhookEndpoint: string | null; webhookActive: boolean | null; secretConfigured: boolean };

export function LinePage() {
  const read = useRead<Line>("line");
  const { toast } = useStudio();
  const [test, setTest] = useState<LineTest | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <Loaded read={read}>{(d) => (
      <>
        <Card title="ทดสอบการเชื่อมต่อกับ LINE" action={
          <button type="button" className={cn(s.btn, s.btnSm)} disabled={busy} onClick={async () => { setBusy(true); const r = await api<LineTest>("POST", "line.test"); setBusy(false); if (r.ok) setTest(r.data); else toast(r.message, false); }}>
            {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <PlugZap className="w-3.5 h-3.5" />}ทดสอบ
          </button>}>
          {test ? (
            <KV rows={[["Messaging token", <StatusPill key="t" status={test.token === "ok" ? "healthy" : "offline"} label={test.token === "ok" ? "ใช้งานได้" : test.token} />], ["ชื่อบอต", test.botName ?? "—"], ["Webhook URL ที่ LINE บันทึก", test.webhookEndpoint ?? "—"], ["LINE เปิดใช้ webhook", test.webhookActive === null ? "ตรวจไม่ได้" : test.webhookActive ? "เปิด" : "ปิด"], ["Channel secret", flag(test.secretConfigured)]]} />
          ) : <p className={cn("text-sm", s.muted)}>อ่านข้อมูลบอตและ webhook จาก LINE โดยตรง ไม่ส่งข้อความถึงผู้ใช้</p>}
        </Card>
        <Card title="บัญชี LINE ที่เชื่อมไว้">
          {d.connectionsAvailable ? (
            <Table head={["ผู้ใช้เว็บไซต์", "ชื่อใน LINE", "เชื่อมเมื่อ", "สถานะ"]} empty="ยังไม่มีบัญชีที่เชื่อม"
              rows={d.connections.map((c) => [c.user, c.displayName ?? "—", when(c.linkedAt), <StatusPill key="s" status={c.revokedAt ? "offline" : "healthy"} label={c.revokedAt ? "ยกเลิกแล้ว" : "เชื่อมอยู่"} />])} />
          ) : <p className={cn("text-sm", s.muted)}>ยังไม่มีตารางการเชื่อมบัญชี LINE</p>}
          <p className={cn("text-xs mt-3", s.muted)}>การเชื่อม/ยกเลิกทำโดยเจ้าของบัญชีที่หน้า “บัญชีของฉัน” สิทธิ์สร้างข่าวยังมาจากหน้าผู้ใช้งานเดิม</p>
        </Card>
      </>
    )}</Loaded>
  );
}

const DRAFT_STATUS: Record<string, string> = { pending: "รอดำเนินการ", previewed: "รอยืนยัน", published: "เผยแพร่/บันทึกแล้ว", cancelled: "ยกเลิก", expired: "หมดอายุ" };

function DraftQueue() {
  const read = useRead<Line>("line");
  const { confirm } = useStudio();
  const [filter, setFilter] = useState<"all" | "open" | "stuck">("all");
  return (
    <Loaded read={read}>{(d) => {
      if (!d.draftsAvailable) return <Notice tone="block" title="ยังไม่มีตารางร่างข่าว">ยังไม่ได้ติดตั้ง migration ของ LINE news draft (round43)</Notice>;
      const rows = d.drafts.filter((x) => (filter === "stuck" ? x.stuck : filter === "open" ? ["pending", "previewed"].includes(x.status) : true));
      return (
        <Card title="ร่างข่าวจาก LINE (50 รายการล่าสุด)" action={<Seg label="กรอง" value={filter} onChange={setFilter} options={[{ value: "all", label: "ทั้งหมด" }, { value: "open", label: "ค้างอยู่" }, { value: "stuck", label: "ติดขัด" }]} />}>
          <Table head={["หัวข้อ", "ผู้สร้าง", "สร้างเมื่อ", "การเรียบเรียง", "สถานะ", ""]} empty="ไม่มีรายการ"
            rows={rows.map((x) => [
              x.title, x.author, when(x.createdAt),
              x.aiSource === "fallback" ? `ใช้ข้อความเดิม (${x.fallbackReason ?? "ไม่ทราบสาเหตุ"})` : x.aiSource ? "AI" : "—",
              <StatusPill key="s" status={x.stuck ? "degraded" : x.status === "published" ? "healthy" : "unknown"} label={x.stuck ? "ค้างการเผยแพร่" : DRAFT_STATUS[x.status] ?? x.status} />,
              x.stuck ? <button key="r" type="button" className={cn(s.btn, s.btnSm)} onClick={() => confirm({ op: "line.release_claim", args: { id: x.id }, fresh: true, title: "ปลดสถานะค้างการเผยแพร่", description: `ให้ผู้สร้างพิมพ์ “ยืนยันเผยแพร่” ใน LINE ได้อีกครั้ง ระบบจะปฏิเสธถ้าพบว่าข่าวหัวข้อนี้ถูกสร้างไปแล้ว (${x.title})` })}>ปลดค้าง</button> : null,
            ])} />
          <p className={cn("text-xs mt-3", s.muted)}>ระบบนี้ประมวลผลร่างข่าวทันทีตอนรับข้อความ จึงไม่มีคิวเบื้องหลังแยกต่างหาก การเผยแพร่ต้องมาจากการยืนยันของผู้สร้างเท่านั้น</p>
        </Card>
      );
    }}</Loaded>
  );
}

type Webhooks = { available: boolean; total: number | null; signatureConfigured: boolean; path: string; events: { id: string; user: string | null; eventType: string; messageType: string; at: string }[] };

function WebhookTest() {
  const { toast } = useStudio();
  const run = async () => {
    const r = await api<{ acceptsValid: boolean; rejectsForged: boolean }>("POST", "webhook.test");
    if (!r.ok) return toast(r.message, false);
    const ok = r.data.acceptsValid && r.data.rejectsForged;
    toast(ok ? "ผ่าน: รับลายเซ็นถูกต้อง และปฏิเสธลายเซ็นปลอม" : `ไม่ผ่าน: รับของจริง ${r.data.acceptsValid ? "ได้" : "ไม่ได้"}, ปฏิเสธของปลอม ${r.data.rejectsForged ? "ได้" : "ไม่ได้"}`, ok);
  };
  return <button type="button" className={cn(s.btn, s.btnSm, "mt-3")} onClick={run}>ทดสอบการตรวจลายเซ็นภายในระบบ (ไม่ส่งอะไรออก)</button>;
}

export function JobsPage() {
  return (
    <>
      <DraftQueue />
      <JobQueue />
    </>
  );
}

export function WebhooksPage() {
  const read = useRead<Webhooks>("webhooks");
  return (
    <Loaded read={read}>{(d) => (
      <>
        <Card title="LINE Messaging webhook">
          <KV rows={[["เส้นทาง", <code key="p" className={s.mono}>{d.path}</code>], ["ตรวจลายเซ็น (HMAC-SHA256)", flag(d.signatureConfigured, "บังคับใช้", "ไม่มี secret — คำขอทั้งหมดถูกปฏิเสธ")], ["ป้องกัน event ซ้ำ", d.available ? "ทำงาน (บันทึก event id)" : "ไม่มีตาราง จึงไม่ได้กันซ้ำ"], ["event ที่รับไว้ทั้งหมด", d.total ?? "ไม่ทราบ"]]} />
          <WebhookTest />
        </Card>
        <Card title="event ล่าสุด">
          <Table head={["เวลา", "ผู้ใช้ (ปิดบัง)", "ประเภท", "ข้อความ"]} empty="ยังไม่มี event" rows={d.events.map((e) => [when(e.at), e.user ?? "—", e.eventType ?? "—", e.messageType ?? "—"])} />
          <p className={cn("text-xs mt-3", s.muted)}>ไม่เก็บและไม่แสดงเนื้อหาข้อความดิบ คำขอที่ลายเซ็นไม่ถูกต้องถูกปฏิเสธก่อนบันทึก</p>
        </Card>
      </>
    )}</Loaded>
  );
}

type History = { available: boolean; items: { id: number; actor_email: string; action: string; target: string | null; created_at: string }[] };

export function HistoryPage() {
  const read = useRead<History>("history");
  const [q, setQ] = useState("");
  return (
    <Loaded read={read}>{(d) => d.available ? (
      <Card title="ประวัติการเปลี่ยนแปลง (200 รายการล่าสุด)">
        <input className={cn(s.input, "mb-3")} placeholder="ค้นหาผู้ทำ / การกระทำ" value={q} onChange={(e) => setQ(e.target.value)} aria-label="ค้นหาประวัติ" />
        <Table head={["เวลา", "ผู้ทำ", "การกระทำ", "เป้าหมาย"]} empty="ยังไม่มีรายการ"
          rows={d.items.filter((i) => `${i.actor_email} ${i.action} ${i.target}`.toLowerCase().includes(q.toLowerCase())).map((i) => [when(i.created_at), i.actor_email, i.action, i.target ?? "—"])} />
      </Card>
    ) : <NotInstalled what="ประวัติการเปลี่ยนแปลง" />}</Loaded>
  );
}

export function SettingsPage() {
  const read = useRead<Line>("line");
  const { confirm } = useStudio();
  const [theme, setTheme] = useSharedTheme();
  return (
    <Loaded read={read}>{(d) => (
      <>
        {d.schema === "not_installed" && <NotInstalled what="การบันทึกการตั้งค่า" />}
        <Card title="สร้างข่าวผ่าน LINE">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className={cn("text-sm", s.text2)}>ปิดชั่วคราวจะหยุดรับร่างใหม่ รูป และการยืนยันเผยแพร่ (ยกเลิกร่างยังทำได้)</p>
            <button type="button" className={cn(s.btn, d.newsEnabled ? s.btnDanger : s.btnPrimary)} disabled={d.schema !== "ok"}
              onClick={() => confirm({ op: "settings.save", args: { key: "line", value: { newsEnabled: !d.newsEnabled } }, fresh: true, danger: d.newsEnabled, title: d.newsEnabled ? "ปิดการสร้างข่าวผ่าน LINE" : "เปิดการสร้างข่าวผ่าน LINE", description: "มีผลกับข้อความ LINE ถัดไปทันที" })}>
              {d.newsEnabled ? "ปิดชั่วคราว" : "เปิดใช้งาน"}
            </button>
          </div>
        </Card>
        <ConfigHistory />
        <Card title="การแสดงผลของ workspace"><Seg label="ธีม" value={theme} onChange={setTheme} options={[{ value: "light", label: "สว่าง" }, { value: "dark", label: "มืด" }, { value: "system", label: "ตามระบบ" }]} /></Card>
      </>
    )}</Loaded>
  );
}
