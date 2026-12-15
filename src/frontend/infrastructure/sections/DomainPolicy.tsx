"use client";
// Universal Domain Management (V3). Reads and changes go only through the broker ops domain.policy*: the browser never
// decides access, and local state is only the unsaved draft. Saving needs a fresh MFA; applying is limited to the
// direct-IP switch and refused by the broker until every preflight check passes.
import { useState } from "react";
import {
  ArrowRight, Ban, CheckCircle2, CircleDashed, ClipboardCheck, Globe, History, Lock, Plus, RotateCcw, Save, ShieldAlert, ShieldCheck, Wifi, XCircle, Zap,
} from "lucide-react";
import { cn } from "@/lib/utils";
import s from "../infra.module.css";
import { fmtDateTime } from "../client";
import { useInfra, useInfraCtx } from "../context";
import { Card, CopyButton, Empty, ErrorBox, LoadingCards, Notice, StatusPill, Term, Updated } from "../ui";
import {
  ACTION_TH, RESULT_TH, URL_TH, draftProblems, hostOf, isIpHost, previewImpact, samePolicy, toOrigin, type DomainPolicy, type PolicyView,
} from "@/lib/infra/domainPolicy";

const pick = (p: DomainPolicy): DomainPolicy => ({ canonical: p.canonical, additional: [...(p.additional ?? [])], directIpAccess: p.directIpAccess !== false });

export default function DomainPolicyPanel({ suffixes, servedNames }: { suffixes: string[]; servedNames: string[] }) {
  const ctx = useInfraCtx();
  const v = useInfra<PolicyView>("domain.policy", undefined, { interval: 120 });
  const [draft, setDraft] = useState<DomainPolicy | null>(null);
  const [loaded, setLoaded] = useState<{ version: number; p: DomainPolicy } | null>(null);
  const [newName, setNewName] = useState("");
  const [nameErr, setNameErr] = useState<string | null>(null);

  // The form starts from the saved draft. A background refresh never overwrites what is being typed: a newer saved
  // version replaces the form only while it is unchanged; otherwise the page shows that it is out of date.
  if (v.data && (!loaded || !draft || (v.data.version !== loaded.version && samePolicy(draft, loaded.p)))) {
    const fresh = pick(v.data.desired);
    setLoaded({ version: v.data.version, p: fresh });
    setDraft(fresh);
  }

  const applied = v.data ? pick(v.data.applied) : null;
  const saved = v.data ? pick(v.data.desired) : null;
  const knownIps = [applied?.canonical, ...(applied?.additional ?? []), v.data?.observed.canonical].map((o) => hostOf(o ?? null)).filter(isIpHost);
  if (v.error && !v.data) return <ErrorBox message={v.error} onRetry={v.refresh} />;
  if (!v.data || !draft || !applied || !saved) return <LoadingCards n={3} />;
  const x = v.data;
  const dirty = !!loaded && !samePolicy(draft, loaded.p);
  const problems = draftProblems(draft, suffixes, knownIps);
  const impact = previewImpact(applied, draft);
  const stale = !!loaded && loaded.version !== x.version;
  const ipOff = !applied.directIpAccess;
  const wafHttp = x.preflight.find((c) => c.id === "tls_path")?.ok === false;
  const turningOff = applied.directIpAccess && !draft.directIpAccess;
  const failing = x.preflight.filter((c) => c.ok !== true);
  const originsChange = draft.canonical !== applied.canonical || draft.additional.join() !== applied.additional.join();

  const all = [draft.canonical, ...draft.additional].filter((o): o is string => !!o);
  const candidates = [...new Set([...all, ...servedNames.map((n) => "https://" + n), ...(x.observed.additional ?? []), x.observed.canonical ?? ""].filter(Boolean))];

  const addName = () => {
    const o = toOrigin(newName);
    if (!o) { setNameErr("ใส่ชื่อโดเมน เช่น www.example.rmutt.ac.th"); return; }
    if (all.includes(o)) { setNameErr("มีโดเมนนี้อยู่แล้ว"); return; }
    if (draftProblems({ ...draft, additional: [...draft.additional, o] }, suffixes, knownIps).some((p) => p.startsWith(hostOf(o)))) { setNameErr(`อยู่นอกขอบเขตที่อนุมัติ (${suffixes.join(", ")})`); return; }
    setDraft({ ...draft, additional: [...draft.additional, o] }); setNewName(""); setNameErr(null);
  };
  const setCanonical = (o: string) => setDraft({ ...draft, canonical: o, additional: [...draft.additional.filter((a) => a !== o), ...(draft.canonical && draft.canonical !== o ? [draft.canonical] : [])] });
  const done = () => { setLoaded(null); v.refresh(); };

  const save = () => ctx.runAction({
    op: "domain.policy.save", fresh: true, title: "บันทึกนโยบายโดเมน (ร่าง)",
    description: "บันทึกการตั้งค่าเป็นเวอร์ชันใหม่ — ยังไม่เปลี่ยนการทำงานจริงจนกว่าจะ Apply หรือเผยแพร่ release",
    impact: [...impact.automatic, ...impact.release, ...impact.external].slice(0, 6),
    args: { canonical: draft.canonical, additional: draft.additional.join(","), directIpAccess: draft.directIpAccess, baseVersion: x.version },
    onDone: done,
  });
  const apply = () => ctx.runAction({
    op: "domain.policy.apply", fresh: true, danger: !saved.directIpAccess, confirmWord: "APPLY", title: saved.directIpAccess ? "เปิดการเข้าผ่าน IP โดยตรง" : "ปิดการเข้าผ่าน IP โดยตรง",
    description: "broker จะตรวจเงื่อนไขซ้ำ เขียนนโยบาย nginx ตรวจ config แล้ว reload และตรวจผลจริง หากไม่ผ่านจะคืนค่าเดิมอัตโนมัติ",
    impact: saved.directIpAccess ? ["ผู้ใช้กลับมาเข้าเว็บผ่าน IP ได้ทันที"] : ["ผู้ใช้ที่เข้าผ่าน IP จะได้รับ 421 (ไม่ redirect)", "โดเมนที่เปิดใช้งานและ WAF ยังทำงาน", "ACME และการตรวจจากเครื่องนี้ยังทำงาน"],
    args: { baseVersion: x.version, confirm: "APPLY" }, onDone: done,
  });
  const rollback = () => ctx.runAction({
    op: "domain.policy.rollback", fresh: true, title: "คืนค่านโยบายก่อนหน้า", description: "นำสถานะสวิตช์ IP ที่ใช้ก่อนหน้านี้กลับมาใช้ทันที (ตรวจ config ก่อน reload)",
    args: {}, onDone: done,
  });
  const attest = (item: string, clear = false) => ctx.runAction({
    op: "domain.policy.attest", fresh: true, title: clear ? "ยกเลิกการยืนยัน" : "ยืนยันว่าทำงานภายนอกนี้แล้ว",
    description: (x.attestItems[item] ?? item) + " — บันทึกเป็น “ยืนยันโดยผู้ดูแล” ไม่ใช่ผลตรวจอัตโนมัติ และหมดอายุใน 90 วัน",
    args: clear ? { item, clear: true } : { item }, onDone: done,
  });

  return (
    <div className="space-y-4" data-testid="domain-policy">
      {wafHttp && (
        <Notice tone="warn" title="External Blocker: ช่วง WAF → Origin ยังไม่เข้ารหัส">
          WAF ของมหาวิทยาลัยส่งต่อมาที่เครื่องนี้ด้วย HTTP ทำให้ cookie และข้อมูลที่ผ่านช่วงนี้ไม่ได้เข้ารหัส — HTTPS ที่เบราว์เซอร์ไม่ได้แปลว่าเข้ารหัสครบทั้งเส้นทาง
          ระบบจึงล็อกการปิด IP และการสลับโดเมนหลักไว้จนกว่ามหาวิทยาลัยจะตั้ง HTTPS backend
        </Notice>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <StateCard title="ใช้งานจริง (Applied)" icon={<ShieldCheck className="w-4 h-4" />} p={applied} meta={x.applied.appliedAt ? <>v{x.applied.version} · {fmtDateTime(x.applied.appliedAt)} · {x.applied.appliedBy}</> : <>อ่านจากการตั้งค่าที่ทำงานอยู่ (ยังไม่เคย Apply ผ่านหน้านี้)</>} tone="healthy" />
        <StateCard title="ร่างที่บันทึกไว้ (Desired)" icon={<Save className="w-4 h-4" />} p={saved} meta={<>v{x.version}{x.desired.savedAt ? <> · {fmtDateTime(x.desired.savedAt)} · {x.desired.savedBy}</> : null}</>}
          tone={x.pending ? "awaiting_authorization" : "healthy"} badge={x.pending ? <StatusPill status="awaiting_authorization" label="รอ Apply / Release" /> : <StatusPill status="healthy" label="ตรงกับที่ใช้งานจริง" />} />
      </div>

      <Card title="ตั้งค่าโดเมน" icon={<Globe className="w-4 h-4" />} accent action={stale ? <StatusPill status="degraded" label="มีการเปลี่ยนจากที่อื่น — โหลดใหม่ก่อนบันทึก" /> : dirty ? <StatusPill status="awaiting_authorization" label="ยังไม่บันทึก" /> : undefined}>
        <fieldset className="space-y-3">
          <legend className={cn("text-xs mb-2", s.muted)}>เลือกโดเมนหลัก (Canonical) และโดเมนเพิ่มเติมที่ให้บริการเว็บเดียวกัน — รับเฉพาะโดเมนในขอบเขต {suffixes.join(", ")}</legend>
          <ul className="space-y-2">
            {candidates.map((o) => {
              const isCanon = draft.canonical === o;
              const enabled = isCanon || draft.additional.includes(o);
              return (
                <li key={o} className={cn(s.domainRow, isCanon && s.domainRowCanon)}>
                  <label className="flex items-center gap-2 min-w-0 flex-1 cursor-pointer">
                    <input type="radio" name="canonical" checked={isCanon} onChange={() => setCanonical(o)} disabled={!draft.directIpAccess && isIpHost(hostOf(o))} />
                    <span className={cn("font-semibold truncate", s.mono)}>{hostOf(o)}</span>
                    {isCanon && <span className={cn(s.pill, s.s_healthy)}>โดเมนหลัก</span>}
                    {isIpHost(hostOf(o)) && <span className={cn(s.pill, s.s_unknown)}>IP</span>}
                    {servedNames.includes(hostOf(o)) && <span className={cn(s.pill, s.s_awaiting_authorization)}>ให้บริการอยู่</span>}
                  </label>
                  {!isCanon && (
                    <label className="flex items-center gap-2 text-xs shrink-0">
                      <span className={s.muted}>{enabled ? "เปิด" : "ปิด"}</span>
                      <Switch checked={enabled} label={`เปิดใช้ ${hostOf(o)}`} onChange={(on) => setDraft({ ...draft, additional: on ? [...draft.additional, o] : draft.additional.filter((a) => a !== o) })} />
                    </label>
                  )}
                </li>
              );
            })}
          </ul>
          <div className="flex flex-wrap items-start gap-2">
            <div className="flex-1 min-w-[14rem]">
              <input className={s.input} placeholder="เพิ่มโดเมน เช่น www.example.rmutt.ac.th" value={newName} aria-label="เพิ่มโดเมน"
                onChange={(e) => { setNewName(e.target.value); setNameErr(null); }} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addName(); } }} />
              {nameErr && <div className="text-xs mt-1" style={{ color: "var(--ic-bad)" }} role="alert">{nameErr}</div>}
            </div>
            <button type="button" className={cn(s.btn)} onClick={addName}><Plus className="w-4 h-4" />เพิ่ม</button>
          </div>
        </fieldset>

        <div className={cn("mt-5 pt-4", s.divider)}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="font-semibold flex items-center gap-2"><Wifi className="w-4 h-4" /><Term tip="ควบคุมระดับนโยบายเว็บ (nginx) — ไม่ปิด network interface, VIP หรือ firewall">การเข้าเว็บไซต์ผ่าน IP โดยตรง</Term></div>
              <p className={cn("text-xs mt-1", s.muted)}>{draft.directIpAccess ? "เปิด: เข้าเว็บผ่าน IP และโดเมนที่เปิดใช้งานได้ตามเดิม" : "ปิด: ผู้ใช้ทั่วไปเข้าผ่าน IP ไม่ได้ (ตอบ 421 ไม่ redirect) — โดเมน, WAF, ACME และการตรวจจากเครื่องนี้ยังทำงาน"}</p>
            </div>
            <div className="flex items-center gap-2">
              <span className={cn("text-sm font-bold", draft.directIpAccess ? s.okText : s.warnText)}>{draft.directIpAccess ? "ON" : "OFF"}</span>
              <Switch checked={draft.directIpAccess} label="การเข้าผ่าน IP โดยตรง" onChange={(on) => setDraft({ ...draft, directIpAccess: on })} disabled={!!draft.canonical && isIpHost(hostOf(draft.canonical)) && draft.directIpAccess} />
            </div>
          </div>
          {draft.canonical && isIpHost(hostOf(draft.canonical)) && <p className={cn("text-xs mt-2", s.muted)}>ปิดไม่ได้ขณะที่โดเมนหลักยังเป็น IP — เลือกโดเมนหลักเป็นชื่อโดเมนก่อน</p>}
        </div>

        {problems.length > 0 && <ul className="mt-4 text-xs space-y-1" role="alert">{problems.map((p) => <li key={p} className="flex gap-1.5" style={{ color: "var(--ic-bad)" }}><XCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />{p}</li>)}</ul>}

        <div className="mt-5 flex flex-wrap items-center gap-2">
          <button type="button" className={cn(s.btn, s.btnPrimary)} disabled={!dirty || problems.length > 0 || stale} onClick={save}><Save className="w-4 h-4" />บันทึกร่าง</button>
          <button type="button" className={s.btn} disabled={!dirty} onClick={() => setLoaded(null)}><RotateCcw className="w-4 h-4" />ยกเลิกการแก้ไข</button>
          <span className="flex-1" />
          <button type="button" className={cn(s.btn, !saved.directIpAccess && s.btnDanger)} disabled={!x.canApply || dirty} onClick={apply} aria-describedby="apply-why">
            <Zap className="w-4 h-4" />Apply สวิตช์ IP
          </button>
          {x.applied.previous && <button type="button" className={s.btn} onClick={rollback}><History className="w-4 h-4" />คืนค่าก่อนหน้า</button>}
        </div>
        <p id="apply-why" className={cn("text-xs mt-2", s.muted)}>
          {dirty ? "บันทึกร่างก่อน แล้วจึง Apply" : !x.pending ? "ไม่มีการเปลี่ยนแปลงที่รอ Apply"
            : originsChange ? "การเปลี่ยนโดเมนหลัก/โดเมนเพิ่มเติมเป็นค่าตอน build — นำไปใช้โดยเผยแพร่ release ที่เจ้าของอนุมัติบน GitHub (หน้านี้ Apply ได้เฉพาะสวิตช์ IP)"
            : x.canApply ? "พร้อม Apply — broker จะตรวจซ้ำก่อนเปลี่ยนจริง"
            : `ยัง Apply ไม่ได้: ไม่ผ่าน ${x.blockers.length} เงื่อนไข (ดูรายการตรวจด้านล่าง)`}
        </p>
      </Card>

      <div className="grid gap-4 xl:grid-cols-2">
        <Card title="ตรวจความพร้อมก่อนปิด IP" icon={<ShieldAlert className="w-4 h-4" />}
          action={<span className="flex items-center gap-2">{(turningOff || ipOff) ? <StatusPill status={failing.length ? "blocked" : "healthy"} label={failing.length ? `ไม่ผ่าน ${failing.length}` : "ผ่านครบ"} /> : <StatusPill status="unknown" label="ใช้เมื่อปิด IP" />}<Updated at={x.checkedAt} label="" /></span>}>
          <ol className="space-y-1.5">
            {x.preflight.map((c, i) => (
              <li key={c.id} className={s.checkRow} data-status={c.ok === true ? "healthy" : c.ok === false ? "offline" : "unknown"}>
                <span className={s.checkIcon} aria-hidden>{c.ok === true ? <CheckCircle2 className="w-4 h-4" /> : c.ok === false ? <XCircle className="w-4 h-4" /> : <CircleDashed className="w-4 h-4" />}</span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium">{i === 0 ? "0" : i}. {c.title}</span>
                  <span className={cn("block text-xs mt-0.5 break-words", s.muted)}>{c.detail}</span>
                </span>
                <span className={cn("text-[11px] font-semibold shrink-0", s.statusText)}>{c.ok === true ? "ผ่าน" : c.ok === false ? "ไม่ผ่าน" : "ตรวจไม่ได้"}</span>
              </li>
            ))}
          </ol>
          <p className={cn("text-[11px] mt-3", s.muted)}>“ผ่าน” = ตรวจจากระบบจริงตอนนี้ · การยืนยันงานภายนอกโดยผู้ดูแลแสดงแยกและหมดอายุใน 90 วัน</p>
        </Card>

        <Card title="ตัวอย่างผลกระทบ (Domain Change Preview)" icon={<ArrowRight className="w-4 h-4" />}>
          <div className={cn("rounded-xl p-3 text-sm grid gap-1.5", s.surface2)}>
            <div className="flex flex-wrap items-center gap-2"><span className={cn("text-xs w-24", s.muted)}>โดเมนเดิม</span><span className={s.mono}>{hostOf(applied.canonical)}</span></div>
            <div className="flex flex-wrap items-center gap-2"><span className={cn("text-xs w-24", s.muted)}>โดเมนหลักใหม่</span><span className={cn(s.mono, "font-semibold")}>{hostOf(draft.canonical)}</span>{impact.canonicalChanged ? <StatusPill status="awaiting_authorization" label="เปลี่ยน" /> : <StatusPill status="healthy" label="เท่าเดิม" />}</div>
            {impact.added.length > 0 && <div className="flex flex-wrap gap-2"><span className={cn("text-xs w-24", s.muted)}>เพิ่ม</span>{impact.added.map((o) => <span key={o} className={s.mono}>{hostOf(o)}</span>)}</div>}
            {impact.removed.length > 0 && <div className="flex flex-wrap gap-2"><span className={cn("text-xs w-24", s.muted)}>ปิดใช้</span>{impact.removed.map((o) => <span key={o} className={s.mono}>{hostOf(o)}</span>)}</div>}
          </div>
          <dl className="mt-3 space-y-1.5 text-sm">
            {Object.entries(impact.urls).map(([k, url]) => (
              <div key={k} className="flex items-center gap-2 min-w-0">
                <dt className={cn("text-xs w-40 shrink-0", s.muted)}>{URL_TH[k] ?? k}</dt>
                <dd className={cn("truncate flex-1", s.mono)} title={url}>{url}</dd>
                <CopyButton value={url} label={URL_TH[k]} />
              </div>
            ))}
          </dl>
          <ImpactList title="ระบบปรับให้อัตโนมัติ" icon={<Zap className="w-3.5 h-3.5" />} items={impact.automatic} empty="ไม่มี" />
          <ImpactList title="ต้องเผยแพร่ release (ผ่าน GitHub approval)" icon={<ClipboardCheck className="w-3.5 h-3.5" />} items={impact.release} empty="ไม่ต้อง" />
          <ImpactList title="ต้องตั้งค่าภายนอกระบบ" icon={<Globe className="w-3.5 h-3.5" />} items={impact.external} empty="ไม่มี" />
          <ImpactList title="บริการที่ยังไม่พร้อม" icon={<Ban className="w-3.5 h-3.5" />} items={failing.filter((c) => c.id !== "hook").map((c) => c.title)} empty="ทุกบริการพร้อม" />
        </Card>
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <Card title="งานที่ต้องทำภายนอกระบบ" icon={<ClipboardCheck className="w-4 h-4" />}>
          <ul className="space-y-2">
            {Object.entries(x.attestItems).map(([id, label]) => {
              const a = x.attestations[id];
              return (
                <li key={id} className={cn("rounded-xl p-3 flex flex-wrap items-center gap-3", s.surface2)}>
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium">{label}</div>
                    <div className={cn("text-xs mt-0.5", s.muted)}>{a?.valid ? <>ยืนยันโดยผู้ดูแล {a.by} · {fmtDateTime(a.at)} (ไม่ใช่ผลตรวจอัตโนมัติ)</> : a ? "การยืนยันหมดอายุแล้ว" : "ยังไม่ได้ยืนยัน — ห้ามถือว่าลงทะเบียนสำเร็จ"}</div>
                  </div>
                  {a?.valid ? <button type="button" className={cn(s.btn, s.btnSm)} onClick={() => attest(id, true)}>ยกเลิก</button>
                    : <button type="button" className={cn(s.btn, s.btnSm)} onClick={() => attest(id)}>ยืนยันว่าทำแล้ว</button>}
                </li>
              );
            })}
          </ul>
          <p className={cn("text-[11px] mt-3", s.muted)}>LINE callback ที่ต้องลงทะเบียน: <span className={s.mono}>{impact.urls.lineCallback}</span> <CopyButton value={impact.urls.lineCallback} label="LINE callback" /></p>
        </Card>

        <Card title="ประวัติการเปลี่ยนนโยบาย" icon={<History className="w-4 h-4" />}>
          {x.history.length === 0 ? <Empty title="ยังไม่มีการเปลี่ยนแปลง">ทุกการบันทึก Apply และคืนค่าจะแสดงที่นี่พร้อมผู้ดำเนินการ</Empty> : (
            <div className="overflow-x-auto -mx-1">
              <table className={s.table}>
                <thead><tr><th>เวลา</th><th>รายการ</th><th>ผล</th><th>นโยบาย</th></tr></thead>
                <tbody>
                  {x.history.slice(0, 12).map((h, i) => {
                    const r = RESULT_TH[h.result] ?? { tone: "unknown", label: h.result };
                    return (
                      <tr key={i}>
                        <td className="whitespace-nowrap"><Updated at={h.at} label="" /></td>
                        <td>{ACTION_TH[h.action] ?? h.action} v{h.version}<div className={cn("text-[11px]", s.muted)}>{h.actor}</div></td>
                        <td><StatusPill status={r.tone} label={r.label} />{h.detail && <div className={cn("text-[11px] mt-0.5 break-all", s.muted)}>{h.detail}</div>}</td>
                        <td className="text-xs"><span className={s.mono}>{hostOf(h.policy.canonical)}</span> · IP {h.policy.directIpAccess ? "ON" : "OFF"}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>
      <p className={cn("text-[11px] flex items-center gap-1.5", s.muted)}><Lock className="w-3 h-3" />การตัดสินสิทธิ์ใช้ค่าที่ broker บันทึกและ nginx ใช้งานจริงเท่านั้น — ไม่ใช้ค่าจากเบราว์เซอร์ · ทุกการเปลี่ยนต้องยืนยัน MFA และถูกบันทึกใน audit log</p>
    </div>
  );
}

function StateCard({ title, icon, p, meta, tone, badge }: { title: string; icon: React.ReactNode; p: DomainPolicy; meta: React.ReactNode; tone: string; badge?: React.ReactNode }) {
  return (
    <section className={cn(s.card, s.groupCard)} data-status={tone}>
      <div className="flex items-center justify-between gap-2"><h3 className={s.cardTitle}>{icon}{title}</h3>{badge}</div>
      <dl className="mt-3 grid grid-cols-[7rem_1fr] gap-x-3 gap-y-1.5 text-sm">
        <dt className={cn("text-xs pt-0.5", s.muted)}>โดเมนหลัก</dt><dd className={cn(s.mono, "font-semibold break-all")}>{hostOf(p.canonical) || "—"}</dd>
        <dt className={cn("text-xs pt-0.5", s.muted)}>โดเมนเพิ่มเติม</dt><dd className={cn(s.mono, "break-all")}>{p.additional.map(hostOf).join(", ") || "—"}</dd>
        <dt className={cn("text-xs pt-0.5", s.muted)}>เข้าผ่าน IP</dt><dd><StatusPill status={p.directIpAccess ? "healthy" : "blocked"} label={p.directIpAccess ? "ON — เปิด" : "OFF — ปิด"} /></dd>
      </dl>
      <div className={cn("text-[11px] mt-3", s.muted)}>{meta}</div>
    </section>
  );
}

function ImpactList({ title, icon, items, empty }: { title: string; icon: React.ReactNode; items: string[]; empty: string }) {
  return (
    <div className="mt-3">
      <div className={cn("text-xs font-semibold flex items-center gap-1.5", s.text2)}>{icon}{title}</div>
      {items.length === 0 ? <div className={cn("text-xs mt-1", s.muted)}>{empty}</div> : (
        <ul className="mt-1 space-y-1 text-xs">{items.map((t) => <li key={t} className="flex items-start gap-1.5"><span className={s.muted}>•</span><span className="flex-1 break-words">{t}</span>{/https?:\/\//.test(t) && <CopyButton value={t.match(/https?:\/\/\S+/)?.[0] ?? t} />}</li>)}</ul>
      )}
    </div>
  );
}

export function Switch({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} className={cn(s.switch, checked && s.switchOn)} onClick={() => onChange(!checked)}>
      <span className={s.switchKnob} aria-hidden />
    </button>
  );
}

