// Universal Domain Management: pure helpers shared by the dashboard and tests (no framework imports).
// The broker is authoritative for validation and for every gate; these only shape what the administrator sees
// before saving, so a preview never claims something the broker would refuse.

export type DomainPolicy = { canonical: string | null; additional: string[]; directIpAccess: boolean };
export type PolicyRecord = DomainPolicy & { version: number; source?: string; savedAt?: string; savedBy?: string; appliedAt?: string | null; appliedBy?: string; previous?: (DomainPolicy & { version?: number }) | null };
export type PreflightCheck = { id: string; title: string; ok: boolean | null; detail: string };
export type PolicyHistory = { at: string; action: string; version: number; actor: string; policy: DomainPolicy; result: string; detail: string };
export type PolicyView = {
  version: number; desired: PolicyRecord; applied: PolicyRecord; observed: DomainPolicy; pending: boolean;
  preflight: PreflightCheck[]; blockers: PreflightCheck[]; canApply: boolean; applyScope: string;
  impact: PolicyImpact | null; hook: { snippet: string; included: boolean; maps: boolean };
  history: PolicyHistory[]; attestations: Record<string, { at: string; by: string; note: string; label: string; valid: boolean }>;
  attestItems: Record<string, string>; checkedAt: string;
};
export type PolicyImpact = {
  canonicalChanged: boolean; added: string[]; removed: string[]; urls: Record<string, string>;
  automatic: string[]; release: string[]; external: string[];
};

/** A bare https origin (lower-case host, no path/port/credentials) or null — mirrors the broker's rule. */
export function toOrigin(value: string): string | null {
  let raw = value.trim();
  if (!raw) return null;
  if (!/^[a-z]+:\/\//i.test(raw)) raw = "https://" + raw;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || u.username || u.password || (u.port && u.port !== "443") || (u.pathname !== "/" && u.pathname !== "") || u.search || u.hash) return null;
  return "https://" + u.hostname.toLowerCase().replace(/\.$/, "");
}

export const hostOf = (origin: string | null) => (origin ? origin.replace(/^https:\/\//, "") : "");
export const isIpHost = (host: string) => /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(":");

/** Inside the approved suffixes (or an IP already served), never "any host". */
export function withinSuffixes(origin: string, suffixes: string[], knownIps: string[]): boolean {
  const h = hostOf(origin);
  if (isIpHost(h)) return knownIps.includes(h);
  return suffixes.some((s) => h === s || h.endsWith("." + s));
}

export function samePolicy(a: DomainPolicy, b: DomainPolicy): boolean {
  return a.canonical === b.canonical && a.directIpAccess === b.directIpAccess &&
    a.additional.length === b.additional.length && a.additional.every((x, i) => x === b.additional[i]);
}

/** Problems with a draft that the broker would reject anyway, worded for the form. */
export function draftProblems(p: DomainPolicy, suffixes: string[], knownIps: string[]): string[] {
  const out: string[] = [];
  if (!p.canonical) out.push("ต้องเลือกโดเมนหลัก");
  for (const o of [p.canonical, ...p.additional].filter((x): x is string => !!x)) {
    if (!withinSuffixes(o, suffixes, knownIps)) out.push(`${hostOf(o)} อยู่นอกขอบเขตที่อนุมัติ (${suffixes.join(", ")})`);
  }
  if (p.additional.length > 10) out.push("โดเมนเพิ่มเติมได้ไม่เกิน 10 รายการ");
  if (!p.directIpAccess && p.canonical && isIpHost(hostOf(p.canonical))) out.push("ปิดการเข้าผ่าน IP ไม่ได้ขณะที่โดเมนหลักยังเป็น IP");
  return out;
}

/** The same preview the broker returns after saving, so the administrator sees it before saving. */
export function previewImpact(cur: DomainPolicy, next: DomainPolicy): PolicyImpact {
  const c = next.canonical ?? "";
  const canonicalChanged = cur.canonical !== next.canonical;
  const added = next.additional.filter((o) => !cur.additional.includes(o));
  const removed = cur.additional.filter((o) => !next.additional.includes(o));
  const automatic: string[] = [];
  const release: string[] = [];
  const external: string[] = [];
  if (cur.directIpAccess !== next.directIpAccess) automatic.push(`${next.directIpAccess ? "เปิด" : "ปิด"}การเข้าผ่าน IP โดยตรง (นโยบายเว็บใน nginx — ย้อนกลับได้ทันที)`);
  if (canonicalChanged || added.length || removed.length) release.push("ปรับ NEXT_PUBLIC_SITE_URL / ADDITIONAL_SITE_ORIGINS แล้วเผยแพร่ release ใหม่ผ่าน GitHub approval (build-time)");
  if (canonicalChanged) {
    external.push("Supabase Auth: SITE_URL, API_EXTERNAL_URL และ Redirect allow list (เจ้าของ · restart Auth)",
      `LINE Developers Console: เพิ่ม ${c}/api/account/line/callback`, `LINE Messaging webhook: ${c}/api/line/webhook`,
      "Google Search Console / ลิงก์ภายนอกที่อ้าง URL เดิม");
  }
  for (const o of added) external.push(`LINE Login callback (ถ้าจะให้ login ผ่าน ${hostOf(o)}): ${o}/api/account/line/callback`);
  return {
    canonicalChanged, added, removed, automatic, release, external,
    urls: { publicApi: `${c}/api`, authRedirect: `${c}/reset-password`, lineCallback: `${c}/api/account/line/callback`, webhook: `${c}/api/line/webhook`, emailLinks: `${c}/news`, seo: `${c}/sitemap.xml` },
  };
}

export const URL_TH: Record<string, string> = {
  publicApi: "Public API", authRedirect: "Auth Redirect (ตั้งรหัสผ่านใหม่)", lineCallback: "LINE Login Callback", webhook: "LINE Webhook",
  emailLinks: "ลิงก์ในอีเมล", seo: "SEO (sitemap)",
};

export const ACTION_TH: Record<string, string> = { save: "บันทึกร่าง", apply: "Apply", rollback: "คืนค่าก่อนหน้า", attest: "ยืนยันงานภายนอก" };
export const RESULT_TH: Record<string, { tone: string; label: string }> = {
  saved: { tone: "awaiting_authorization", label: "บันทึกแล้ว (ยังไม่ Apply)" }, applied: { tone: "healthy", label: "ใช้งานแล้ว" },
  refused: { tone: "blocked", label: "ปฏิเสธ — ไม่ผ่านเงื่อนไข" }, rolled_back: { tone: "degraded", label: "ตรวจไม่ผ่าน — คืนค่าอัตโนมัติ" },
  attested: { tone: "healthy", label: "ยืนยันโดยผู้ดูแล" }, cleared: { tone: "unknown", label: "ยกเลิกการยืนยัน" },
};
