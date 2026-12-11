"use client";
import { useState, type FormEvent } from "react";
import { Loader2, PlugZap } from "lucide-react";
import { cn } from "@/lib/utils";
import s from "@/frontend/infrastructure/infra.module.css";
import { Card, KV, Notice, Seg, StatusPill } from "@/frontend/infrastructure/ui";
import type { AiSettings } from "@/lib/integrations/policy";
import { PROVIDER_IDS, PROVIDERS, type ProviderId } from "@/lib/ai/providers";
import { api, useRead, useStudio, when } from "./data";
import { Field, Loaded, NotInstalled, Table } from "./parts";

type Providers = {
  providers: { id: ProviderId; label: string; keySource: string }[];
  schema: string; settings: AiSettings; serverModel: string; serverEnabled: boolean; keySource: string;
  usage: { requestsToday: number; monthCostUsd: number | null } | null;
  decision: { allowed: boolean; models?: string[]; reason?: string } | null;
};
type ProviderTest = { ok: boolean; status: number; latencyMs: number; models: { name: string; label: string; inputLimit: number | null; outputLimit: number | null }[] };

const BLOCK_TH: Record<string, string> = { disabled: "ปิดการใช้ AI", daily_limit: "ครบโควตารายวัน", free_only: "ไม่มีโมเดลที่ยืนยันว่าฟรี", budget: "ถึงเพดานงบ หรือประเมินราคาไม่ได้" };

export function ProvidersPage() {
  const read = useRead<Providers>("providers");
  const { toast } = useStudio();
  const [test, setTest] = useState<ProviderTest | null>(null);
  const [busy, setBusy] = useState(false);
  const [provider, setProvider] = useState<ProviderId>("gemini");
  return (
    <Loaded read={read}>{(d) => (
      <>
        {d.schema === "not_installed" && <NotInstalled what="การแก้ไขนโยบาย AI " />}
        <Notice tone="warn">ข้อความข่าวจะถูกส่งไปยังผู้ให้บริการที่เลือกในนโยบาย การเพิ่มผู้ให้บริการรายใหม่ต้องได้รับอนุมัติเรื่องข้อมูลก่อน</Notice>
        <Card title="ผู้ให้บริการ" action={
          <div className="flex flex-wrap gap-2 justify-end">
          <select className={cn(s.select, "!w-44")} value={provider} onChange={(e) => { setProvider(e.target.value as ProviderId); setTest(null); }} aria-label="ผู้ให้บริการที่จะทดสอบ">{d.providers.map((p) => <option key={p.id} value={p.id}>{p.label}{p.keySource === "none" ? " (ไม่มี key)" : ""}</option>)}</select>
          <button type="button" className={cn(s.btn, s.btnSm)} disabled={busy} onClick={async () => { setBusy(true); const r = await api<ProviderTest>("POST", "provider.test", { provider }); setBusy(false); if (r.ok) setTest(r.data); else toast(r.message, false); }}>
            {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <PlugZap className="w-3.5 h-3.5" />}ทดสอบ key และอ่านรายการโมเดล
          </button></div>}>
          <KV rows={[["เปิดใช้บนเซิร์ฟเวอร์", d.serverEnabled ? "ใช่" : "ปิด (AI_NEWS_ENABLED=false)"], ["แหล่ง API key", d.keySource === "vault" ? "Credential Vault" : d.keySource === "env" ? "ค่าบนเซิร์ฟเวอร์" : "ไม่มี"], ["โมเดลตามค่าเซิร์ฟเวอร์", d.serverModel], ["คำขอวันนี้", d.usage ? d.usage.requestsToday : "ไม่ได้นับ"], ["นโยบายขณะนี้", d.decision ? <StatusPill key="p" status={d.decision.allowed ? "healthy" : "degraded"} label={d.decision.allowed ? `อนุญาต: ${d.decision.models?.join(" → ")}` : BLOCK_TH[d.decision.reason ?? ""] ?? "ไม่อนุญาต"} /> : "ใช้ค่าบนเซิร์ฟเวอร์"]]} />
          {test && (
            <div className="mt-4">
              <StatusPill status={test.ok ? "healthy" : "offline"} label={test.ok ? `ยืนยันตัวตนผ่าน · ${test.latencyMs} ms` : `ไม่ผ่าน (HTTP ${test.status || "เครือข่าย"})`} />
              {test.ok && <div className="mt-3 max-h-72 overflow-y-auto"><Table head={["โมเดล", "ชื่อ", "input สูงสุด", "output สูงสุด"]} empty="ผู้ให้บริการไม่ส่งรายการ" rows={test.models.map((m) => [<code key="n" className={s.mono}>{m.name}</code>, m.label, m.inputLimit ?? "—", m.outputLimit ?? "—"])} /></div>}
              {test.ok && [provider === d.settings.provider ? d.settings.primaryModel ?? d.serverModel : null, provider === (d.settings.fallbackProvider ?? d.settings.provider) ? d.settings.fallbackModel : null].filter((m): m is string => !!m && !test.models.some((x) => x.name === m)).map((m) => (
                <div key={m} className="mt-2"><Notice tone="warn" title={`ไม่พบโมเดล ${m} ในรายการของผู้ให้บริการ`}>การเรียกด้วยโมเดลนี้อาจล้มเหลวและ LINE จะใช้แบบร่างจากข้อความที่กรอก ให้เลือกโมเดลจากรายการด้านบน</Notice></div>
              ))}
              <p className={cn("text-xs mt-2", s.muted)}>รายการโมเดลมาจากผู้ให้บริการ ไม่ได้บอกว่าฟรีหรือไม่</p>
            </div>
          )}
        </Card>
        <PolicyForm key={JSON.stringify(d.settings)} initial={d.settings} serverModel={d.serverModel} disabled={d.schema !== "ok"} />
      </>
    )}</Loaded>
  );
}

const num = (v: string) => (v.trim() === "" ? null : Number(v));

function PolicyForm({ initial, serverModel, disabled }: { initial: AiSettings; serverModel: string; disabled: boolean }) {
  const { confirm } = useStudio();
  const [f, setF] = useState({
    provider: initial.provider, fallbackProvider: initial.fallbackProvider ?? "",
    enabled: initial.enabled, freeOnly: initial.freeOnly, primaryModel: initial.primaryModel ?? "", fallbackModel: initial.fallbackModel ?? "",
    free: initial.freeEligibleModels.join(", "), maxOutputTokens: String(initial.maxOutputTokens ?? ""), timeoutSeconds: String(initial.timeoutSeconds),
    dailyRequestLimit: String(initial.dailyRequestLimit ?? ""), perUserDailyLimit: String(initial.perUserDailyLimit ?? ""), monthlyBudgetUsd: String(initial.monthlyBudgetUsd ?? ""),
    prices: Object.entries(initial.prices).map(([m, p]) => `${m} ${p.inputPerMTok} ${p.outputPerMTok}`).join("\n"),
  });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((c) => ({ ...c, [k]: e.target.value }));
  const text = (k: keyof typeof f, label: string, hint?: string, placeholder?: string) => (
    <Field label={label} hint={hint}><input className={s.input} value={f[k] as string} onChange={set(k)} placeholder={placeholder} disabled={disabled} /></Field>
  );
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const prices = Object.fromEntries(f.prices.split("\n").map((l) => l.trim()).filter(Boolean).map((l) => { const [m, i, o] = l.split(/\s+/); return [m, { inputPerMTok: Number(i), outputPerMTok: Number(o) }]; }));
    confirm({
      op: "settings.save", fresh: true, title: "บันทึกนโยบาย AI", description: f.freeOnly ? "Free Only เปิดอยู่: จะเรียกได้เฉพาะโมเดลที่คุณยืนยันว่าฟรีเท่านั้น" : "มีผลกับการเรียก AI ครั้งถัดไป",
      args: { key: "ai", value: { provider: f.provider, fallbackProvider: f.fallbackProvider || null, enabled: f.enabled, freeOnly: f.freeOnly, primaryModel: f.primaryModel.trim() || null, fallbackModel: f.fallbackModel.trim() || null, freeEligibleModels: f.free.split(",").map((x) => x.trim()).filter(Boolean), maxOutputTokens: num(f.maxOutputTokens), timeoutSeconds: num(f.timeoutSeconds) ?? 60, dailyRequestLimit: num(f.dailyRequestLimit), perUserDailyLimit: num(f.perUserDailyLimit), monthlyBudgetUsd: num(f.monthlyBudgetUsd), prices } },
    });
  };
  return (
    <Card title="โมเดล โควตา และงบประมาณ (งาน: ร่างข่าวจาก LINE)">
      <form className="space-y-4" onSubmit={submit}>
        <div className="flex flex-wrap gap-5 text-sm">
          <label className="flex items-center gap-2"><input type="checkbox" checked={f.enabled} disabled={disabled} onChange={(e) => setF((c) => ({ ...c, enabled: e.target.checked }))} />เปิดใช้ AI</label>
          <label className="flex items-center gap-2"><input type="checkbox" checked={f.freeOnly} disabled={disabled} onChange={(e) => setF((c) => ({ ...c, freeOnly: e.target.checked }))} />Free Only (ห้ามใช้โมเดลที่ไม่ยืนยันว่าฟรี)</label>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="ผู้ให้บริการหลัก"><select className={s.select} value={f.provider} disabled={disabled} onChange={(e) => setF((c) => ({ ...c, provider: e.target.value as ProviderId }))}>{PROVIDER_IDS.map((id) => <option key={id} value={id}>{PROVIDERS[id].label}</option>)}</select></Field>
          <Field label="ผู้ให้บริการสำรอง"><select className={s.select} value={f.fallbackProvider} disabled={disabled} onChange={(e) => setF((c) => ({ ...c, fallbackProvider: e.target.value as ProviderId | "" }))}><option value="">เหมือนผู้ให้บริการหลัก</option>{PROVIDER_IDS.map((id) => <option key={id} value={id}>{PROVIDERS[id].label}</option>)}</select></Field>
          {text("primaryModel", "โมเดลหลัก", `เว้นว่าง = ${serverModel}`)}
          {text("fallbackModel", "โมเดลสำรอง", "ใช้เมื่อโมเดลหลักตอบ 404/429/5xx หรือเครือข่ายล้ม")}
          {text("free", "โมเดลที่คุณยืนยันว่าฟรี (คั่นด้วย ,)", "Gemini ใส่ชื่อโมเดล รายอื่นใส่ ผู้ให้บริการ:โมเดล เช่น openrouter:vendor/model")}
          {text("maxOutputTokens", "ขนาดผลลัพธ์สูงสุด (tokens)", "เว้นว่าง = ค่าเดิมของงาน")}
          {text("timeoutSeconds", "timeout (วินาที)")}
          {text("dailyRequestLimit", "คำขอรวมต่อวัน", "เว้นว่าง = ไม่จำกัด")}
          {text("perUserDailyLimit", "ร่างข่าว AI ต่อคนต่อวัน", "เว้นว่าง = ค่าบนเซิร์ฟเวอร์")}
          {text("monthlyBudgetUsd", "งบต่อเดือน (USD)", "ตั้งแล้ว โมเดลที่ไม่มีราคาจะถูกบล็อก")}
        </div>
        <Field label="ราคาต่อ 1 ล้าน token (บรรทัดละ: โมเดล ราคาinput ราคาoutput)" hint="ใช้ประเมินค่าใช้จ่ายเท่านั้น ยอดเรียกเก็บจริงดูที่ผู้ให้บริการ">
          <textarea className={cn(s.input, "!h-24 py-2")} value={f.prices} onChange={set("prices")} disabled={disabled} />
        </Field>
        <button type="submit" className={cn(s.btn, s.btnPrimary)} disabled={disabled}>ดูตัวอย่างและบันทึก</button>
      </form>
    </Card>
  );
}

type Credentials = {
  available: boolean; vaultConfigured: boolean; environment: { name: string; present: boolean }[];
  items: { id: string; provider: ProviderId; label: string; last4: string; status: string; created_at: string; last_validated_at: string | null; last_validation_status: string | null; last_used_at: string | null }[];
};

export function CredentialsPage() {
  const read = useRead<Credentials>("credentials");
  const { confirm, toast } = useStudio();
  const [label, setLabel] = useState("");
  const [secret, setSecret] = useState("");
  const [provider, setProvider] = useState<ProviderId>("gemini");
  return (
    <Loaded read={read}>{(d) => (
      <>
        {!d.available && <NotInstalled what="Credential Vault " />}
        {d.available && !d.vaultConfigured && <Notice tone="warn" title="Vault ยังไม่พร้อม">ต้องตั้ง INTEGRATION_VAULT_KEY (กุญแจ 32 ไบต์ แบบ base64) ในค่าลับของเซิร์ฟเวอร์ กุญแจนี้ต้องเก็บแยกจากฐานข้อมูลและ backup</Notice>}
        <Card title="API key ใน Vault">
          <Table head={["ผู้ให้บริการ", "ชื่อ", "key", "สถานะ", "ตรวจล่าสุด", "ใช้ล่าสุด", ""]} empty="ยังไม่มี key ใน Vault (ใช้ค่าบนเซิร์ฟเวอร์)"
            rows={d.items.map((c) => [
              PROVIDERS[c.provider]?.label ?? c.provider, c.label, <code key="k" className={s.mono}>••••{c.last4}</code>,
              <StatusPill key="s" status={c.status === "active" ? "healthy" : c.status === "disabled" ? "offline" : "unknown"} label={c.status === "active" ? "ใช้งานอยู่" : c.status === "disabled" ? "ปิด" : "สำรอง"} />,
              c.last_validated_at ? `${c.last_validation_status} · ${when(c.last_validated_at)}` : "ยังไม่ตรวจ", when(c.last_used_at),
              <div key="a" className="flex gap-1 justify-end">
                <button type="button" className={cn(s.btn, s.btnSm)} onClick={async () => { const r = await api<{ ok: boolean; status: string }>("POST", "credential.test", { id: c.id }); if (r.ok) { toast(r.data.ok ? "key ใช้งานได้" : `ใช้ไม่ได้: ${r.data.status}`, r.data.ok); read.reload(); } else toast(r.message, false); }}>ทดสอบ</button>
                {c.status !== "active" && <button type="button" className={cn(s.btn, s.btnSm)} onClick={() => confirm({ op: "credential.status", args: { id: c.id, status: "active" }, fresh: true, title: "เปลี่ยนมาใช้ key นี้", description: `“${c.label}” จะถูกใช้แทน key ปัจจุบันตั้งแต่คำขอถัดไป ควรทดสอบก่อน` })}>ใช้งาน</button>}
                {c.status === "active" && <button type="button" className={cn(s.btn, s.btnSm)} onClick={() => confirm({ op: "credential.status", args: { id: c.id, status: "disabled" }, fresh: true, danger: true, title: "ปิด key นี้", description: "ระบบจะกลับไปใช้ key บนเซิร์ฟเวอร์ (ถ้ามี) การปิดที่นี่ไม่ใช่การเพิกถอนที่ Google" })}>ปิด</button>}
                {c.status !== "active" && <button type="button" className={cn(s.btn, s.btnSm, s.btnDanger)} onClick={() => confirm({ op: "credential.delete", args: { id: c.id }, fresh: true, danger: true, title: "ลบสำเนา key", description: "ลบเฉพาะสำเนาในระบบ หากต้องการยกเลิก key จริง ให้เพิกถอนใน Google AI Studio ด้วย" })}>ลบ</button>}
              </div>,
            ])} />
          <form className="grid gap-3 sm:grid-cols-[1fr_1fr_2fr_auto] items-end mt-4" autoComplete="off" onSubmit={(e) => {
            e.preventDefault();
            confirm({ op: "credential.add", args: { label, secret, provider }, fresh: true, title: "เพิ่ม key เข้า Vault", description: "key จะถูกเข้ารหัสก่อนบันทึก และจะไม่แสดงค่าเต็มอีก", onDone: () => { setLabel(""); setSecret(""); } });
          }}>
            <Field label="ผู้ให้บริการ"><select className={s.select} value={provider} onChange={(e) => setProvider(e.target.value as ProviderId)}>{PROVIDER_IDS.map((id) => <option key={id} value={id}>{PROVIDERS[id].label}</option>)}</select></Field>
            <Field label="ชื่อเรียก"><input className={s.input} value={label} maxLength={80} onChange={(e) => setLabel(e.target.value)} required /></Field>
            <Field label="API key ใหม่"><input className={s.input} type="password" autoComplete="new-password" value={secret} onChange={(e) => setSecret(e.target.value)} required /></Field>
            <button type="submit" className={cn(s.btn, s.btnPrimary)} disabled={!d.available || !d.vaultConfigured}>เพิ่ม</button>
          </form>
        </Card>
        <Card title="ค่าลับบนเซิร์ฟเวอร์ (อ่านอย่างเดียว)">
          <KV rows={d.environment.map((e) => [<code key="n" className={s.mono}>{e.name}</code>, <StatusPill key="s" status={e.present ? "healthy" : "not_configured"} label={e.present ? "ตั้งค่าแล้ว" : "ยังไม่ตั้งค่า"} />])} />
        </Card>
      </>
    )}</Loaded>
  );
}

type Prompts = { available: boolean; builtIn: string; items: { id: string; version: number; status: string; instructions: string; note: string | null; created_at: string; activated_at: string | null }[] };

export function PromptsPage() {
  const read = useRead<Prompts>("prompts");
  return <Loaded read={read}>{(d) => <PromptEditor data={d} reload={read.reload} />}</Loaded>;
}

function PromptEditor({ data, reload }: { data: Prompts; reload: () => void }) {
  const { confirm, toast } = useStudio();
  const active = data.items.find((p) => p.status === "active");
  const [draft, setDraft] = useState(active?.instructions ?? data.builtIn);
  const [note, setNote] = useState("");
  const [compare, setCompare] = useState<string>("active");
  const [preview, setPreview] = useState<TestOutput | null>(null);
  const [trying, setTrying] = useState(false);
  const base = compare === "builtin" || (compare === "active" && !active) ? data.builtIn : data.items.find((p) => p.id === compare)?.instructions ?? active?.instructions ?? data.builtIn;
  const baseLines = new Set(base.split("\n"));
  const draftLines = new Set(draft.split("\n"));
  const removed = [...baseLines].filter((l) => !draftLines.has(l));
  const added = [...draftLines].filter((l) => !baseLines.has(l));
  return (
    <>
      {!data.available && <NotInstalled what="การบันทึกและเปิดใช้ prompt " />}
      <Card title="กติกาการเรียบเรียงข่าว" action={<StatusPill status="healthy" label={active ? `ใช้อยู่: v${active.version}` : "ใช้อยู่: ค่าติดตั้ง"} />}>
        <textarea className={cn(s.input, "!h-72 py-2 leading-relaxed")} value={draft} onChange={(e) => setDraft(e.target.value)} aria-label="กติกา prompt" maxLength={6000} />
        <p className={cn("text-xs mt-1", s.muted)}>ระบบเติมรูปแบบผลลัพธ์ ข้อห้ามแต่งข้อเท็จจริง และข้อมูลข่าวให้เองเสมอ แก้ไม่ได้จากหน้านี้</p>
        <div className="flex flex-wrap gap-2 mt-3">
          <input className={cn(s.input, "sm:!w-72")} placeholder="บันทึกย่อของรุ่นนี้" value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} aria-label="บันทึกย่อ" />
          <button type="button" className={cn(s.btn, s.btnPrimary)} disabled={!data.available} onClick={async () => { const r = await api<{ version: number }>("POST", "prompt.save", { instructions: draft, note }); if (r.ok) { toast(`บันทึกฉบับร่าง v${r.data.version}`); setNote(""); reload(); } else toast(r.message, false); }}>บันทึกเป็นรุ่นใหม่</button>
          <button type="button" className={s.btn} onClick={() => setDraft(data.builtIn)}>โหลดค่าติดตั้ง</button>
          <button type="button" className={s.btn} disabled={trying} onClick={async () => {
            setTrying(true);
            const r = await api<TestOutput>("POST", "prompt.test", { ...SAMPLE, instructions: draft });
            setTrying(false);
            if (r.ok) setPreview(r.data); else toast(r.message, false);
          }}>{trying && <Loader2 className="w-4 h-4 animate-spin" />}ลองฉบับนี้กับข่าวสมมติ</button>
        </div>
        <p className={cn("text-xs mt-1", s.muted)}>การลองจะส่งกติกาและข่าวสมมติไปยังผู้ให้บริการ AI และนับในโควตา ไม่บันทึกและไม่เผยแพร่</p>
        {preview && <div className="mt-3"><TestResult out={preview} /></div>}
      </Card>
      <Card title="เปรียบเทียบกับฉบับที่กำลังแก้" action={
        <select className={cn(s.select, "!w-48")} value={compare} onChange={(e) => setCompare(e.target.value)} aria-label="เทียบกับ">
          <option value="active">ฉบับที่ใช้อยู่</option><option value="builtin">ค่าติดตั้ง</option>
          {data.items.map((p) => <option key={p.id} value={p.id}>v{p.version}</option>)}
        </select>}>
        {!removed.length && !added.length ? <p className={cn("text-sm", s.muted)}>ไม่ต่างกัน</p> : (
          <div className="text-xs space-y-1 font-mono">
            {removed.map((l, i) => <div key={"r" + i} style={{ color: "var(--ic-bad)" }}>− {l}</div>)}
            {added.map((l, i) => <div key={"a" + i} style={{ color: "var(--ic-ok)" }}>+ {l}</div>)}
          </div>
        )}
      </Card>
      <Card title="ประวัติรุ่น">
        <Table head={["รุ่น", "บันทึกย่อ", "สร้างเมื่อ", "สถานะ", ""]} empty="ยังไม่มีรุ่นที่บันทึกเอง"
          rows={data.items.map((p) => [
            `v${p.version}`, p.note || "—", when(p.created_at),
            <StatusPill key="s" status={p.status === "active" ? "healthy" : "unknown"} label={p.status === "active" ? "ใช้อยู่" : p.status === "draft" ? "ฉบับร่าง" : "เก็บแล้ว"} />,
            <div key="a" className="flex gap-1 justify-end">
              <button type="button" className={cn(s.btn, s.btnSm)} onClick={() => setDraft(p.instructions)}>เปิดแก้</button>
              {p.status !== "active" && <button type="button" className={cn(s.btn, s.btnSm)} onClick={() => confirm({ op: "prompt.activate", args: { id: p.id }, fresh: true, title: `เปิดใช้ v${p.version}`, description: "ข่าวจาก LINE รายการถัดไปจะใช้กติกานี้ ย้อนกลับได้จากตารางนี้" })}>เปิดใช้</button>}
            </div>,
          ])} />
        {active && <button type="button" className={cn(s.btn, "mt-3")} onClick={() => confirm({ op: "prompt.activate", args: { id: null }, fresh: true, title: "กลับไปใช้ค่าติดตั้ง", description: "ยกเลิกการใช้ prompt ที่กำหนดเอง" })}>กลับไปใช้ค่าติดตั้ง</button>}
      </Card>
    </>
  );
}

type TestOutput = { source: string; model: string | null; fallbackReason: string | null; title: string; excerpt: string; content: string; warnings: string[] };

const SAMPLE = { title: "ตัวอย่างทดสอบ: กิจกรรมอบรมสมมติ", content: "ข้อความสมมติสำหรับทดสอบระบบ ไม่ใช่ข่าวจริง สาขาจัดอบรมการเขียนเว็บเบื้องต้นให้นักศึกษา" };

function TestResult({ out }: { out: TestOutput }) {
  return <KV rows={[["ที่มา", out.source === "fallback" ? <StatusPill key="s" status="degraded" label={`ไม่ได้ใช้ AI: ${out.fallbackReason ?? "ไม่ทราบ"}`} /> : <StatusPill key="s" status="healthy" label={`AI · ${out.model}`} />], ["หัวข้อ", out.title], ["สรุป", out.excerpt], ["เนื้อหา", out.content], ["คำเตือน", out.warnings.join(" · ") || "—"]]} />;
}

export function TestPage() {
  const { toast } = useStudio();
  const [title, setTitle] = useState(SAMPLE.title);
  const [content, setContent] = useState(SAMPLE.content);
  const [out, setOut] = useState<TestOutput | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <>
      <Notice tone="warn" title="ข้อความในกล่องจะถูกส่งไปยังผู้ให้บริการ AI">ใช้ข้อมูลสมมติเท่านั้น ผลลัพธ์ไม่ถูกบันทึกและไม่ถูกเผยแพร่ การทดสอบนับรวมในโควตา</Notice>
      <Card title="ทดสอบ prompt ที่ใช้อยู่">
        <form className="space-y-3" onSubmit={async (e) => { e.preventDefault(); setBusy(true); const r = await api<TestOutput>("POST", "prompt.test", { title, content }); setBusy(false); if (r.ok) setOut(r.data); else toast(r.message, false); }}>
          <Field label="หัวข้อ"><input className={s.input} value={title} maxLength={180} onChange={(e) => setTitle(e.target.value)} required /></Field>
          <Field label="รายละเอียด"><textarea className={cn(s.input, "!h-28 py-2")} value={content} maxLength={1500} onChange={(e) => setContent(e.target.value)} required /></Field>
          <button type="submit" className={cn(s.btn, s.btnPrimary)} disabled={busy}>{busy && <Loader2 className="w-4 h-4 animate-spin" />}ทดสอบ</button>
        </form>
      </Card>
      {out && (
        <Card title="ผลลัพธ์">
          <TestResult out={out} />
        </Card>
      )}
    </>
  );
}

type Usage = { available: boolean; days: number; truncated: boolean; rows: { task: string; model: string; ok: boolean; reason: string | null; latency_ms: number | null; prompt_tokens: number | null; output_tokens: number | null; fallback: boolean; created_at: string; costUsd: number | null }[] };

export function UsagePage() {
  const [days, setDays] = useState<"1" | "7" | "30" | "90">("7");
  const read = useRead<Usage>("usage", { days: Number(days) });
  return (
    <>
      <Seg label="ช่วงเวลา" value={days} onChange={setDays} options={[{ value: "1", label: "24 ชม." }, { value: "7", label: "7 วัน" }, { value: "30", label: "30 วัน" }, { value: "90", label: "90 วัน" }]} />
      <div className="mt-4">
        <Loaded read={read}>{(d) => {
          if (!d.available) return <NotInstalled what="สถิติการใช้งาน" />;
          const ok = d.rows.filter((r) => r.ok);
          const known = d.rows.filter((r) => r.ok && r.costUsd !== null);
          const sum = (f: (r: Usage["rows"][number]) => number | null) => d.rows.reduce((t, r) => t + (f(r) ?? 0), 0);
          const byDay = new Map<string, number>();
          for (const r of d.rows) { const k = new Date(r.created_at).toLocaleDateString("th-TH", { day: "numeric", month: "short" }); byDay.set(k, (byDay.get(k) ?? 0) + 1); }
          const max = Math.max(1, ...byDay.values());
          const models = [...new Set(d.rows.map((r) => r.model))];
          const latency = ok.filter((r) => r.latency_ms !== null);
          return (
            <>
              {d.truncated && <Notice tone="warn">แสดงเฉพาะ 5,000 คำขอล่าสุด</Notice>}
              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                <Card title="คำขอ"><div className={s.metricValue}>{d.rows.length}</div></Card>
                <Card title="อัตราสำเร็จ"><div className={s.metricValue}>{d.rows.length ? `${Math.round((ok.length / d.rows.length) * 100)}%` : "—"}</div></Card>
                <Card title="token (เข้า / ออก)"><div className={s.metricSmall}>{sum((r) => r.prompt_tokens)} / {sum((r) => r.output_tokens)}</div></Card>
                <Card title="ค่าใช้จ่ายประมาณ"><div className={s.metricSmall}>{known.length < ok.length ? "ไม่ทราบครบ" : `$${known.reduce((t, r) => t + (r.costUsd ?? 0), 0).toFixed(4)}`}</div></Card>
              </div>
              <Card title="คำขอต่อวัน">
                {byDay.size ? (
                  <div className="flex items-end gap-1 h-32 overflow-x-auto" role="img" aria-label={[...byDay].map(([k, v]) => `${k} ${v}`).join(", ")}>
                    {[...byDay].reverse().map(([k, v]) => <div key={k} className="flex flex-col items-center justify-end h-full min-w-8" title={`${k}: ${v} คำขอ`}><div className="w-5 rounded-t" style={{ height: `${(v / max) * 80}%`, background: "var(--ic-chart-1)" }} /><span className={cn("text-[10px] whitespace-nowrap", s.muted)}>{k}</span></div>)}
                  </div>
                ) : <p className={cn("text-sm", s.muted)}>ยังไม่มีคำขอในช่วงนี้</p>}
              </Card>
              <Card title="ข้อผิดพลาดและการใช้โมเดลสำรองล่าสุด">
                <Table head={["เวลา", "โมเดล", "ผล", "สาเหตุ"]} empty="ไม่มีข้อผิดพลาดหรือการสำรองในช่วงนี้"
                  rows={d.rows.filter((r) => !r.ok || r.fallback).slice(0, 20).map((r) => [when(r.created_at), r.model, r.ok ? "สำเร็จด้วยโมเดลสำรอง" : "ล้มเหลว", r.reason ?? "—"])} />
              </Card>
              <Card title="แยกตามโมเดล">
                <Table head={["โมเดล", "คำขอ", "ล้มเหลว", "ชน rate limit", "ใช้เป็นสำรอง"]} empty="ไม่มีข้อมูล"
                  rows={models.map((m) => { const x = d.rows.filter((r) => r.model === m); return [m, x.length, x.filter((r) => !r.ok).length, x.filter((r) => r.reason === "gemini_http_429_quota_exceeded").length, x.filter((r) => r.fallback).length]; })} />
                <p className={cn("text-xs mt-3", s.muted)}>เวลาตอบเฉลี่ยของคำขอที่สำเร็จ: {latency.length ? `${Math.round(latency.reduce((t, r) => t + (r.latency_ms ?? 0), 0) / latency.length)} ms` : "—"} · ยอดเรียกเก็บจริงต้องดูที่ผู้ให้บริการ</p>
              </Card>
            </>
          );
        }}</Loaded>
      </div>
    </>
  );
}
