// Rule-based, read-only diagnosis over the broker's overview. Pure: unit-tested with `node --test`.
// A finding states what was observed and what *might* explain it; it never claims a root cause.

export type Component = { key: string; label: string; status: string; detail?: string; ageSeconds?: number | null };
export type Overview = {
  components: Component[];
  latest?: { app_ok?: boolean; app_ms?: number | null; cpu?: number | null; mem?: number | null; disk?: number | null };
  settings?: { thresholds?: Record<string, number> };
};

export type Verdict = "problem" | "ok" | "unknown";
export type Finding = {
  id: string; title: string; verdict: Verdict; evidence: string[]; causes: string[]; actions: string[]; safety: string; section: string;
};

type Rule = { id: string; title: string; keys: string[]; causes: string[]; actions: string[]; safety: string; section: string };

const NO_RESTART = "ห้าม restart PostgreSQL/Docker หรือย้าย VIP โดยไม่ได้รับอนุมัติ";
const READ_ONLY = "ขั้นตอนตรวจสอบเป็นการอ่านอย่างเดียว";

const RULES: Rule[] = [
  { id: "website", title: "เว็บไซต์เข้าไม่ได้", keys: ["website"], section: "servers", safety: NO_RESTART,
    causes: ["บริการเว็บหยุดหรือกำลังสลับ release", "ฐานข้อมูลหรือ gateway ไม่ตอบ", "ทรัพยากรเครื่องเต็ม"],
    actions: ["ดูสถานะและ log ของบริการเว็บ", "ตรวจประวัติการเผยแพร่ล่าสุด"] },
  { id: "https", title: "HTTPS / ใบรับรอง", keys: ["certificate"], section: "domains", safety: READ_ONLY,
    causes: ["งานต่ออายุล้มเหลว", "การตรวจสอบโดเมน/IP ของผู้ออกใบรับรองไม่ผ่าน"], actions: ["ดูผลงานต่ออายุล่าสุดในหน้าโดเมนและ HTTPS"] },
  { id: "database", title: "ฐานข้อมูลหรือ Supabase ไม่ปกติ", keys: ["postgres", "supabase"], section: "database", safety: NO_RESTART,
    causes: ["container ไม่ healthy", "พื้นที่หรือหน่วยความจำไม่พอ"], actions: ["ดูสถานะ container และพื้นที่ดิสก์", "ติดต่อผู้ดูแลก่อนสั่ง restart"] },
  { id: "replication", title: "Replication / เครื่องสำรอง", keys: ["replication", "secondary"], section: "ha", safety: "ห้าม promote ฐานข้อมูลสำรองขณะที่ PRIMARY ยังเขียนอยู่",
    causes: ["ช่องทางเชื่อมต่อระหว่างเครื่องขาด", "เครื่องสำรองดับหรือดิสก์เต็ม"], actions: ["ตรวจช่องทาง replication และสถานะเครื่องสำรองในหน้า HA"] },
  { id: "storage", title: "Sync ไฟล์ไปเครื่องสำรอง", keys: ["storage_sync"], section: "ha", safety: READ_ONLY,
    causes: ["เครือข่ายหรือสิทธิ์ช่องทาง sync", "พื้นที่ปลายทางไม่พอ"], actions: ["ดูงาน sync ล่าสุดในหน้างานอัตโนมัติ"] },
  { id: "backup", title: "การสำรองข้อมูล", keys: ["backup", "offhost_backup"], section: "backup", safety: "อย่าลบ backup เดิมหรือเปลี่ยนกุญแจเข้ารหัส",
    causes: ["งานสำรองล้มเหลว (รวมถึงตัวช่วยเข้ารหัสเริ่มไม่ได้)", "สำเนานอกเครื่องยังไม่ถูก sync"], actions: ["ดู log งานสำรองล่าสุด แล้วสั่งตรวจ checksum"] },
  { id: "deploy", title: "การเผยแพร่เว็บไซต์", keys: ["deployment"], section: "deploy", safety: "ห้ามข้ามขั้นตอนอนุมัติหรือคัดลอกไฟล์ขึ้น production เอง",
    causes: ["CI หรือ attestation ไม่ผ่าน", "health check ไม่ผ่านจึงย้อนกลับ"], actions: ["ดูเหตุผลใน timeline การเผยแพร่"] },
];

const BAD = new Set(["offline", "degraded"]);
const UNSURE = new Set(["unknown", "stale", "not_configured"]);
const STALE_AFTER = 24 * 3600;

export type Guard = { installed: boolean; stale?: boolean; findings?: { category: string; severity: string; title: string }[] };

/** Host checks that need the guard: configuration drift, integrity and SSH abuse. */
const GUARD_RULES = [
  { id: "drift", title: "ค่าตั้งหรือไฟล์ระบบเปลี่ยน (Nginx, systemd, source)", categories: ["integrity", "drift", "ports", "privilege"], section: "security",
    causes: ["มีการแก้โดยผู้ดูแลที่ยังไม่รับเป็น baseline", "ติดตั้งหรืออัปเดตโปรแกรม", "การแก้ที่ไม่ได้รับอนุญาต"], actions: ["ตรวจรายการในหน้าความปลอดภัย เทียบกับงานที่ทำจริง แล้วจึง accept"] },
  { id: "intrusion", title: "การพยายามเข้าถึงเครื่อง (SSH / firewall)", categories: ["ssh", "firewall"], section: "security",
    causes: ["การเดารหัสผ่านจากภายนอก", "การสแกนพอร์ต"], actions: ["ดูแหล่งที่มา (ปิดบังบางส่วน) และแจ้งผู้ดูแลเครือข่าย"] },
];

export function diagnose(overview: Overview, guard?: Guard | null): Finding[] {
  const byKey = new Map(overview.components.map((c) => [c.key, c]));
  const findings = RULES.map((rule): Finding => {
    const found = rule.keys.map((k) => byKey.get(k));
    const evidence = found.map((c, i) => (c ? `${c.label}: ${c.status}${c.detail ? ` — ${c.detail}` : ""}` : `${rule.keys[i]}: ไม่มีข้อมูล`));
    const verdict: Verdict = found.some((c) => c && BAD.has(c.status)) ? "problem"
      : found.some((c) => !c || UNSURE.has(c.status) || (c.key !== "backup" && c.key !== "deployment" && (c.ageSeconds ?? 0) > STALE_AFTER)) ? "unknown" : "ok";
    // A stale backup is itself the problem, not missing information.
    const staleBackup = rule.id === "backup" && found.some((c) => c?.key === "backup" && c.status === "stale");
    return { ...rule, verdict: staleBackup ? "problem" : verdict, evidence };
  });

  const latest = overview.latest ?? {};
  const th = overview.settings?.thresholds ?? {};
  const metric = (id: string, title: string, values: [string, number | null | undefined, number, string][], causes: string[], actions: string[]): Finding => {
    const known = values.filter(([, v]) => typeof v === "number");
    const over = known.filter(([, v, limit]) => (v as number) > limit);
    return {
      id, title, causes, actions, safety: READ_ONLY, section: "servers",
      verdict: over.length ? "problem" : known.length === values.length ? "ok" : "unknown",
      evidence: values.map(([name, v, limit, unit]) => (typeof v === "number" ? `${name} ${v}${unit} (เกณฑ์ ${limit}${unit})` : `${name}: ไม่มีข้อมูล`)),
    };
  };
  findings.push(
    metric("slow", "เว็บไซต์ตอบช้า", [["เวลาตอบสนอง", latest.app_ms, 2000, " ms"]], ["ภาระเครื่องสูง", "คำสั่งฐานข้อมูลช้า"], ["ดูกราฟเวลาตอบสนองและโปรเซสที่ใช้ทรัพยากรสูง"]),
    metric("disk", "พื้นที่ดิสก์ใกล้เต็ม", [["ดิสก์", latest.disk, th.disk_pct ?? 85, "%"]], ["log, backup หรือ image สะสม"], ["ตรวจขนาดตามหมวดก่อนลบสิ่งใด"]),
    metric("pressure", "CPU / RAM สูง", [["CPU", latest.cpu, th.cpu_pct ?? 90, "%"], ["RAM", latest.mem, th.mem_pct ?? 90, "%"]], ["งาน build หรือ backup ทำงานพร้อมกัน"], ["รอให้งานหนักเสร็จ แล้วดูแนวโน้มย้อนหลัง"]),
  );
  for (const rule of GUARD_RULES) {
    const usable = !!guard?.installed && !guard.stale;
    const hits = usable ? (guard.findings ?? []).filter((f) => rule.categories.includes(f.category)) : [];
    findings.push({
      id: rule.id, title: rule.title, section: rule.section, causes: rule.causes, actions: rule.actions, safety: READ_ONLY,
      verdict: !usable ? "unknown" : hits.length ? "problem" : "ok",
      evidence: !usable ? ["ตัวตรวจเครื่อง (guard) ยังไม่ติดตั้งหรือข้อมูลเก่า"] : hits.length ? hits.slice(0, 5).map((f) => `${f.severity}: ${f.title}`) : ["ไม่พบสัญญาณ"],
    });
  }
  const order: Record<Verdict, number> = { problem: 0, unknown: 1, ok: 2 };
  return findings.sort((a, b) => order[a.verdict] - order[b.verdict]);
}
