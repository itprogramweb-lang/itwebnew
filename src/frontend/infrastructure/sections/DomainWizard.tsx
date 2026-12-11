"use client";
import { useState } from "react";
import { CheckCircle2, Circle, CircleAlert, CircleDot, UserCheck } from "lucide-react";
import { cn } from "@/lib/utils";
import s from "../infra.module.css";
import { infraGet } from "../client";
import { useInfra } from "../context";
import { Card, CopyButton } from "../ui";
import { redirectPreview, ROLLBACK, wizardSteps, type StepState, type WizardInput } from "@/lib/infra/domainWizard";

const MARK: Record<StepState, [typeof Circle, string]> = {
  done: [CheckCircle2, "ตรวจแล้ว"], manual: [UserCheck, "ยืนยันเอง"], action: [CircleDot, "ต้องทำ"], blocked: [CircleAlert, "ติดเงื่อนไข"], waiting: [Circle, "รอขั้นก่อน"],
};
const CONFIRMABLE = ["test", "callbacks", "external", "approval", "redirect", "rollback"];
const STORE = "itweb-domain-wizard-v1";

type Props = { currentHost?: string } & Omit<WizardInput, "confirmed" | "previewed" | "ha">;

export default function DomainWizard(props: Props) {
  const { domain } = props;
  const overview = useInfra<{ components: { key: string; status: string }[] }>("overview", undefined, { interval: null });
  // Rendered only after client-side data has loaded, so reading storage during init is safe.
  const [confirmed, setConfirmed] = useState<Record<string, Record<string, boolean>>>(() => {
    try { return JSON.parse(localStorage.getItem(STORE) ?? "{}"); } catch { return {}; }
  });
  const [preview, setPreview] = useState<{ domain: string; nginx: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const mine = confirmed[domain] ?? {};
  const toggle = (id: string) => {
    const next = { ...confirmed, [domain]: { ...mine, [id]: !mine[id] } };
    setConfirmed(next);
    try { localStorage.setItem(STORE, JSON.stringify(next)); } catch { /* private mode */ }
  };
  const loadPreview = async () => {
    setError(null);
    const r = await infraGet<{ domain: string; nginx: string }>("domain.preview", { domain });
    if (r.ok) setPreview(r.data); else setError(r.message);
  };

  const steps = wizardSteps({ ...props, confirmed: mine, previewed: preview?.domain === domain, ha: overview.data?.components });
  const tasks = props.check?.compatibility.filter((c) => c.ready !== true).map((c) => `- ${c.item}: ${c.action}`).join("\n") ?? "";
  const proven = steps.filter((x) => x.state === "done").length;

  return (
    <Card title={`ตัวช่วยย้ายโดเมน · ${domain || "ยังไม่ได้ระบุ"}`}>
      <p className={cn("text-xs mb-3", s.muted)}>ระบบตรวจแล้ว {proven}/16 ขั้น · รายการ “ยืนยันเอง” บันทึกในเบราว์เซอร์นี้เท่านั้น ไม่ใช่หลักฐานจากระบบ</p>
      <ol className="space-y-2">
        {steps.map((step, i) => {
          const [Icon, label] = MARK[step.state];
          return (
            <li key={step.id} className={cn("rounded-xl p-3 text-sm flex flex-wrap items-start gap-2", s.surface2)}>
              <Icon className="w-4 h-4 mt-0.5 shrink-0" aria-hidden />
              <div className="flex-1 min-w-[12rem]">
                <div className="font-medium">{i + 1}. {step.title} <span className={cn("text-xs", s.muted)}>· {label}</span></div>
                <div className={cn("text-xs", s.text2)}>{step.detail}</div>
              </div>
              {step.id === "preview" && <button type="button" className={cn(s.btn, s.btnSm)} onClick={loadPreview} disabled={!domain}>ดูตัวอย่าง</button>}
              {step.id === "external" && tasks && <CopyButton value={tasks} label="รายการงานภายนอก" />}
              {CONFIRMABLE.includes(step.id) && domain && (
                <label className="flex items-center gap-1.5 text-xs"><input type="checkbox" checked={!!mine[step.id]} onChange={() => toggle(step.id)} />ยืนยัน</label>
              )}
            </li>
          );
        })}
      </ol>
      {error && <p role="alert" className="text-sm mt-3">ดูตัวอย่างไม่ได้: {error}</p>}
      {preview?.domain === domain && <pre className={cn(s.logBox, "p-3 mt-3 text-xs overflow-auto max-h-64")}>{preview.nginx}</pre>}
      {props.currentHost && redirectPreview(props.currentHost, domain) && (
        <details className="mt-3 text-sm">
          <summary className="font-semibold cursor-pointer">ตัวอย่าง redirect จากโดเมนเดิม (ไม่ได้ติดตั้งให้)</summary>
          <pre className={cn(s.logBox, "p-3 mt-2 text-xs overflow-auto")} tabIndex={0}>{redirectPreview(props.currentHost, domain)}</pre>
        </details>
      )}
      <details className="mt-3 text-sm">
        <summary className="font-semibold cursor-pointer">ขั้นตอนย้อนกลับ</summary>
        <ul className={cn("list-disc ml-5 mt-1", s.text2)}>{ROLLBACK.map((r) => <li key={r}>{r}</li>)}</ul>
      </details>
    </Card>
  );
}
