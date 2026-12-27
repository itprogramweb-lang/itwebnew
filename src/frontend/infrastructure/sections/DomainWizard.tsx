"use client";
// Domain setup wizard. The 16 checks, their dependencies and gates are unchanged (wizardSteps); they are only grouped
// into 5 stages for reading. Confirmations ticked here are stored in this browser only and are never an approval:
// activation is decided by the broker.
import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, CheckCircle2, Circle, CircleAlert, CircleDot, Eye, Plus, RefreshCw, UserCheck, X } from "lucide-react";
import { cn } from "@/lib/utils";
import s from "../infra.module.css";
import { infraGet } from "../client";
import { useInfraCtx } from "../context";
import { CopyButton, Notice } from "../ui";
import { redirectPreview, ROLLBACK, validDomain, wizardSteps, type StepState, type WizardInput } from "@/lib/infra/domainWizard";
import { groupSteps, type ProxyView } from "@/lib/infra/domainView";

export type Check = {
  status: string; checks: Record<string, boolean | null>;
  domain: string; records: Record<"A" | "AAAA" | "CNAME" | "CAA", string[]>; servedByVercel: boolean; warning: string | null;
  expected: { type: string; value: string }[]; message: string; checkedAt: string;
  tls: { ok: boolean; issuer?: string; expiresAt?: string; remainingHours?: number; error?: string } | null;
  instructions: { ready: boolean; text: string; records?: { type: string; name: string; value: string; ttl: number }[] };
  compatibility: { item: string; current: string | null; ready: boolean | null; action: string }[];
  /** "proxy": reached through a verified reverse proxy (WAF); direct-DNS rules and certificate requests do not apply. */
  mode?: "direct" | "proxy" | "proxy_candidate";
  proxy?: ProxyView | null;
};

const MARK: Record<StepState, [typeof Circle, string, string]> = {
  done: [CheckCircle2, "ระบบตรวจแล้ว", "var(--ic-ok)"], manual: [UserCheck, "ยืนยันโดยผู้ดูแล", "var(--ic-info)"],
  action: [CircleDot, "ต้องดำเนินการ", "var(--ic-warn)"], blocked: [CircleAlert, "ติดเงื่อนไข", "var(--ic-bad)"], waiting: [Circle, "รอขั้นก่อนหน้า", "var(--ic-stale)"],
};
const CONFIRMABLE = ["test", "callbacks", "external", "approval", "redirect", "rollback"];
const STORE = "itweb-domain-wizard-v1";

type Props = {
  initialDomain: string; onClose: () => void; check: Check | null; checking: boolean; runCheck: (d: string) => Promise<void>;
  managedList: { domain: string; role: string; status: string; activatedAt: string | null }[];
  approvedSuffixes: string[]; approvedEndpoints: { ipv4: string }[]; certificateStaging: boolean;
  activationAvailable: boolean; blockedReason: string | null; ha: { key: string; status: string }[] | null; currentHost?: string; refresh: () => void;
};

export default function DomainWizard(props: Props) {
  const ctx = useInfraCtx();
  const [domain, setDomain] = useState(props.initialDomain.trim().toLowerCase());
  const [draft, setDraft] = useState(domain);
  const [group, setGroup] = useState(0);
  // Rendered only after client-side data has loaded, so reading storage during init is safe.
  const [confirmed, setConfirmed] = useState<Record<string, Record<string, boolean>>>(() => {
    try { return JSON.parse(localStorage.getItem(STORE) ?? "{}"); } catch { return {}; }
  });
  const [preview, setPreview] = useState<{ domain: string; nginx: string } | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ref = useRef<HTMLElement>(null);
  useEffect(() => { ref.current?.scrollIntoView({ block: "start", behavior: "smooth" }); }, []);

  const managed = props.managedList.find((m) => m.domain === domain);
  const check = props.check?.domain === domain ? props.check : null;
  const mine = confirmed[domain] ?? {};
  const toggle = (id: string) => {
    const next = { ...confirmed, [domain]: { ...mine, [id]: !mine[id] } };
    setConfirmed(next);
    try { localStorage.setItem(STORE, JSON.stringify(next)); } catch { /* private mode */ }
  };
  const loadPreview = async () => {
    setError(null); setPreviewing(true);
    const r = await infraGet<{ domain: string; nginx: string }>("domain.preview", { domain });
    setPreviewing(false);
    if (r.ok) setPreview(r.data); else setError(`ดูตัวอย่างไม่ได้: ${r.message} — ตรวจว่าชื่อโดเมนถูกต้องแล้วลองอีกครั้ง`);
  };
  const applyDomain = (value: string) => {
    const n = value.trim().toLowerCase();
    setDomain(n); setPreview(null); setError(null);
    if (n) void props.runCheck(n);
  };

  const steps = wizardSteps({
    domain, managed, approvedSuffixes: props.approvedSuffixes, approvedEndpoints: props.approvedEndpoints, certificateStaging: props.certificateStaging,
    check, confirmed: mine, previewed: preview?.domain === domain, ha: props.ha,
  });
  const { groups } = groupSteps(steps);
  const g = groups[group];
  const proven = steps.filter((x) => x.state === "done").length;
  const tasks = check?.compatibility.filter((c) => c.ready !== true).map((c) => `- ${c.item}: ${c.action}`).join("\n") ?? "";
  const valid = validDomain(domain, props.approvedSuffixes);
  const redirect = props.currentHost ? redirectPreview(props.currentHost, domain) : null;
  // Reached through the verified WAF: the certificate is the WAF's, so this wizard's certificate request does not apply.
  const viaProxy = check?.domain === domain && check.mode === "proxy";

  const stepExtra = (id: string) => {
    switch (id) {
      case "register":
        return !managed && (
          <button type="button" className={cn(s.btn, s.btnSm, s.btnPrimary)} disabled={!valid} title={valid ? undefined : "ชื่อโดเมนต้องถูกต้องและอยู่ในขอบเขตที่อนุมัติ"}
            onClick={() => ctx.runAction({
              op: "domain.add", args: { domain, role: "alias" }, fresh: true, title: `ลงทะเบียนโดเมน ${domain}`,
              description: "บันทึกโดเมนไว้ในรายการรอ DNS เท่านั้น ยังไม่เปลี่ยน nginx หรือออกใบรับรองใด ๆ",
              impact: ["อนุญาตเฉพาะโดเมนภายใต้ " + props.approvedSuffixes.join(", "), "การเปิดใช้จริงต้องมีปลายทางที่อนุมัติ และ DNS ถูกต้อง"],
              onDone: () => props.refresh(),
            })}><Plus className="w-3.5 h-3.5" />ลงทะเบียนโดเมน</button>
        );
      case "records":
        return check?.instructions.ready
          ? <div className="w-full mt-2 relative"><pre className={cn(s.logBox, "p-3 pr-10 whitespace-pre-wrap text-xs")}>{check.instructions.text}</pre>
            <div className="absolute top-2 right-2"><CopyButton value={check.instructions.text} label="คำขอส่งผู้ดูแลเครือข่าย" /></div></div>
          : check ? <p className={cn("w-full text-xs", s.muted)}>{check.instructions.text}</p> : null;
      case "dns":
        return domain && (
          <button type="button" className={cn(s.btn, s.btnSm)} disabled={props.checking} onClick={() => void props.runCheck(domain)}>
            <RefreshCw className={cn("w-3.5 h-3.5", props.checking && "animate-spin")} />{props.checking ? "กำลังตรวจ…" : check ? "ตรวจ DNS อีกครั้ง" : "ตรวจ DNS"}</button>
        );
      case "integrations":
        return check && check.compatibility.length > 0 && (
          <ul className="w-full mt-1 space-y-1">
            {check.compatibility.map((c) => (
              <li key={c.item} className="text-xs flex flex-wrap gap-x-2"><span className="font-medium">{c.item}</span>
                <span className={s.muted}>{c.ready === null ? "ตรวจเองภายนอก" : c.ready ? "พร้อม" : `ต้องแก้: ${c.action}`}</span></li>
            ))}
          </ul>
        );
      case "preview":
        return (
          <>
            <button type="button" className={cn(s.btn, s.btnSm)} onClick={loadPreview} disabled={!domain || previewing}><Eye className="w-3.5 h-3.5" />{previewing ? "กำลังโหลด…" : "ดูตัวอย่าง"}</button>
            {preview?.domain === domain && <pre className={cn(s.logBox, "w-full p-3 mt-2 text-xs overflow-auto max-h-64")} tabIndex={0}>{preview.nginx}</pre>}
          </>
        );
      case "external":
        return tasks && <CopyButton value={tasks} label="รายการงานภายนอก" />;
      case "activate":
        return (
          <div className="w-full mt-1 space-y-2">
            {viaProxy && <Notice tone="info" title="โดเมนนี้ใช้งานผ่าน WAF อยู่แล้ว">ไม่ต้องเปิดใช้งานที่นี่: ใบรับรองของโดเมนนี้อยู่ที่ WAF ของมหาวิทยาลัย และเครื่องนี้รับคำขอจาก WAF ที่ยืนยันแล้ว — ดูผลในแท็บโดเมน</Notice>}
            <button type="button" className={cn(s.btn, s.btnSm, s.btnDanger)} disabled={viaProxy || !props.activationAvailable || !managed || managed.status === "active"}
              title={viaProxy ? "ใช้งานผ่าน WAF อยู่แล้ว ไม่ต้องขอใบรับรองที่เครื่องนี้" : !props.activationAvailable ? props.blockedReason ?? "" : !managed ? "ต้องลงทะเบียนโดเมนก่อน" : undefined}
              onClick={() => ctx.runAction({
                op: "domain.activate", args: { domain }, fresh: true, danger: true, confirmWord: domain, title: `เปิดใช้โดเมน ${domain}`,
                description: "ตรวจ DNS → ออกใบรับรอง → สร้าง nginx server block → nginx -t → reload → ตรวจ HTTPS; ถ้าขั้นใดล้มเหลวจะถอนกลับอัตโนมัติ",
                impact: [props.certificateStaging ? "ใช้ Let's Encrypt staging (ใบรับรองทดสอบ) ตามการตั้งค่าปัจจุบัน" : "ออกใบรับรองจริง", "ไม่กระทบโดเมนที่ใช้งานอยู่"],
                onDone: () => props.refresh(),
              })}>ยืนยันและเปิดใช้งาน</button>
            {!props.activationAvailable && props.blockedReason && <p className={cn("text-xs", s.muted)}>ยังเปิดใช้ไม่ได้: {props.blockedReason}</p>}
            <p className={cn("text-[11px]", s.muted)}>เงื่อนไขการเปิดใช้จริงตรวจโดยระบบหลังบ้าน เครื่องหมาย “ยืนยัน” ในหน้านี้เป็นเพียงรายการตรวจของผู้ดูแล ไม่ใช่การอนุมัติ</p>
          </div>
        );
      case "health":
        return check?.tls && <p className={cn("w-full text-xs", s.muted)}>{check.tls.ok ? "HTTPS ผ่านโดเมนนี้ถูกต้อง" : `HTTPS: ${check.tls.error ?? "ไม่ผ่าน"}`}</p>;
      case "redirect":
        return redirect && (
          <details className="w-full text-xs mt-1">
            <summary className="cursor-pointer font-medium">ตัวอย่าง redirect จากโดเมนเดิม (ไม่ได้ติดตั้งให้)</summary>
            <pre className={cn(s.logBox, "p-3 mt-2 overflow-auto")} tabIndex={0}>{redirect}</pre>
          </details>
        );
      case "rollback":
        return <ul className={cn("w-full list-disc ml-5 mt-1 text-xs space-y-0.5", s.text2)}>{ROLLBACK.map((r) => <li key={r}>{r}</li>)}</ul>;
      default:
        return null;
    }
  };

  return (
    <section ref={ref} className={cn(s.card, s.cardAccent, "scroll-mt-20")} data-testid="wizard" data-steps={steps.length} aria-label="ตัวช่วยตั้งค่าโดเมน">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-base font-semibold">ตัวช่วยตั้งค่าโดเมน</h3>
          <p className={cn("text-xs mt-0.5", s.muted)}>ระบบตรวจแล้ว {proven}/{steps.length} ขั้น · รายการ “ยืนยันโดยผู้ดูแล” บันทึกในเบราว์เซอร์นี้เท่านั้น ไม่ใช่หลักฐานจากระบบ</p>
        </div>
        <button type="button" className={cn(s.btn, s.btnSm, s.btnGhost)} onClick={props.onClose} aria-label="ปิดตัวช่วย"><X className="w-4 h-4" />ปิดตัวช่วย</button>
      </div>

      <form className="mt-4 flex flex-col sm:flex-row gap-2" onSubmit={(e) => { e.preventDefault(); applyDomain(draft); }}>
        <input className={s.input} value={draft} onChange={(e) => setDraft(e.target.value)} placeholder={`โดเมนที่ต้องการ เช่น www.${props.approvedSuffixes[0] ?? "rmutt.ac.th"}`}
          aria-label="โดเมนในตัวช่วย" maxLength={253} autoComplete="off" spellCheck={false} />
        <button type="submit" className={s.btn} disabled={!draft.trim() || props.checking}>{domain && draft.trim().toLowerCase() === domain ? "ตรวจอีกครั้ง" : "ใช้โดเมนนี้"}</button>
      </form>

      <ol className="mt-4 grid gap-2 grid-cols-1 sm:grid-cols-5" aria-label="ขั้นตอน">
        {groups.map((x, i) => {
          const [Icon, label, color] = MARK[x.state];
          return (
            <li key={x.id} data-testid="wizard-group">
              <button type="button" onClick={() => setGroup(i)} aria-current={i === group ? "step" : undefined}
                className={cn("w-full h-full text-left rounded-xl px-3 py-2 border transition-colors", i === group ? s.surface2 : "")}
                style={{ borderColor: i === group ? "var(--ic-accent)" : "var(--ic-border)" }}>
                <div className={cn("text-[11px]", s.muted)}>ขั้นที่ {i + 1}</div>
                <div className="text-sm font-semibold leading-snug">{x.title}</div>
                <div className="flex items-center gap-1 text-[11px] mt-1"><Icon className="w-3.5 h-3.5" style={{ color }} aria-hidden />{label} · {x.proven}/{x.list.length}</div>
              </button>
            </li>
          );
        })}
      </ol>

      <div className="mt-4">
        <p className={cn("text-sm", s.text2)}>{g.hint}</p>
        <ul className="mt-3 space-y-2">
          {g.list.map((step) => {
            const [Icon, label, color] = MARK[step.state];
            const n = steps.findIndex((x) => x.id === step.id) + 1;
            return (
              <li key={step.id} className={cn("rounded-xl p-3 text-sm flex flex-wrap items-start gap-2", s.surface2)}>
                <Icon className="w-4 h-4 mt-0.5 shrink-0" style={{ color }} aria-hidden />
                <div className="flex-1 min-w-[12rem]">
                  <div className="font-medium">{n}. {step.title} <span className={cn("text-xs font-normal", s.muted)}>· {label}</span></div>
                  <div className={cn("text-xs mt-0.5", s.text2)}>{step.detail}</div>
                </div>
                {CONFIRMABLE.includes(step.id) && domain && (
                  <label className="flex items-center gap-1.5 text-xs"><input type="checkbox" checked={!!mine[step.id]} onChange={() => toggle(step.id)} />ยืนยันโดยผู้ดูแล</label>
                )}
                {stepExtra(step.id)}
              </li>
            );
          })}
        </ul>
        {error && <div className="mt-3"><Notice tone="bad">{error}</Notice></div>}
      </div>

      <div className="mt-4 flex items-center justify-between gap-2">
        <button type="button" className={cn(s.btn, s.btnSm)} disabled={group === 0} onClick={() => setGroup(group - 1)}><ArrowLeft className="w-3.5 h-3.5" />ย้อนกลับ</button>
        <span className={cn("text-xs", s.muted)}>{group + 1} / {groups.length}</span>
        <button type="button" className={cn(s.btn, s.btnSm)} disabled={group === groups.length - 1} onClick={() => setGroup(group + 1)}>ถัดไป<ArrowRight className="w-3.5 h-3.5" /></button>
      </div>
    </section>
  );
}
