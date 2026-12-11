// The 16 steps of moving the site to a new domain, derived from what the broker actually observed.
// Pure: unit-tested. A step is "done" only from evidence, or from an explicit human confirmation
// that is labelled as such. Entering a domain never makes it look active.

export type StepState = "done" | "action" | "blocked" | "manual" | "waiting";
export type WizardStep = { id: string; title: string; state: StepState; detail: string };

export type WizardInput = {
  domain: string;
  managed?: { domain: string; role: string; status: string; activatedAt: string | null } | null;
  approvedSuffixes: string[];
  approvedEndpoints: { ipv4: string }[];
  certificateStaging: boolean;
  check?: {
    status: string; checks: Record<string, boolean | null>;
    tls: { ok: boolean; error?: string } | null;
    instructions: { ready: boolean };
    compatibility: { item: string; ready: boolean | null; action: string }[];
  } | null;
  previewed?: boolean;
  ha?: { key: string; status: string }[] | null;
  confirmed: Record<string, boolean>;
};

const HA_KEYS = ["website", "secondary", "replication", "certificate"];

export function validDomain(domain: string, suffixes: string[]) {
  const labels = domain.split(".");
  return domain.length <= 253 && labels.length >= 2
    && labels.every((l) => /^(?!-)[a-z0-9-]{1,63}(?<!-)$/.test(l)) && !/^\d+$/.test(labels[labels.length - 1])
    && suffixes.some((s) => domain === s || domain.endsWith(`.${s}`));
}

export function wizardSteps(input: WizardInput): WizardStep[] {
  const { domain, managed, check, confirmed } = input;
  const registered = !!managed;
  const active = managed?.status === "active";
  const endpoint = input.approvedEndpoints.length > 0;
  const valid = validDomain(domain, input.approvedSuffixes);
  const dnsOk = check?.status === "healthy";
  const haKnown = input.ha?.filter((c) => HA_KEYS.includes(c.key)) ?? [];
  const haBad = haKnown.filter((c) => c.status !== "healthy");
  const pendingIntegrations = check?.compatibility.filter((c) => c.ready === false) ?? [];
  const manualIntegrations = check?.compatibility.filter((c) => c.ready === null) ?? [];
  const yes = (id: string) => confirmed[id] === true;
  const confirmedText = "ผู้ดูแลยืนยันเอง (ระบบตรวจแทนไม่ได้)";

  const steps: WizardStep[] = [];
  const add = (id: string, title: string, state: StepState, detail: string) => steps.push({ id, title, state, detail });

  add("register", "ลงทะเบียนโดเมน", registered ? "done" : valid ? "action" : "waiting",
    registered ? "อยู่ในรายการแล้ว (ยังไม่ถือว่าเปิดใช้)" : "กด “ลงทะเบียน” หลังตรวจชื่อแล้ว");
  add("validate", "ตรวจรูปแบบและขอบเขตที่อนุมัติ", !domain ? "waiting" : valid ? "done" : "blocked",
    valid ? "ชื่อถูกต้องและอยู่ในขอบเขต" : `ต้องอยู่ภายใต้ ${input.approvedSuffixes.join(", ") || "(ยังไม่กำหนด)"}`);
  add("records", "ระเบียน DNS ที่ต้องขอ", !endpoint ? "blocked" : check?.instructions.ready ? "done" : "waiting",
    endpoint ? "คัดลอกคำขอ DNS ด้านล่างส่งผู้ดูแลเครือข่าย" : "ยังไม่มีปลายทาง (endpoint) ที่อนุมัติ");
  add("dns", "ตรวจ DNS และสิทธิ์ในโดเมน", !check ? "waiting" : dnsOk ? "done" : endpoint ? "action" : "blocked",
    dnsOk ? "DNS ชี้ปลายทางที่อนุมัติ การออกใบรับรองจะยืนยันการควบคุมโดเมนอีกชั้น" : "รอให้ DNS ตรงกับปลายทาง");
  add("ha", "ความพร้อมของปลายทางและ HA", !haKnown.length ? "waiting" : haBad.length ? "blocked" : "done",
    !haKnown.length ? "ยังอ่านสถานะไม่ได้" : haBad.length ? `ยังไม่ปกติ: ${haBad.map((c) => c.key).join(", ")}` : "เว็บ เครื่องสำรอง replication และใบรับรองปกติ");
  add("https", "เงื่อนไข HTTPS", !check ? "waiting" : check.checks.caaAllowsLetsEncrypt === false ? "blocked" : check.checks.noUnexpectedAAAA === false ? "action" : "done",
    check?.checks.caaAllowsLetsEncrypt === false ? "CAA ไม่อนุญาตผู้ออกใบรับรอง" : check?.checks.noUnexpectedAAAA === false ? "มี AAAA ที่ไม่คาดหมาย" : input.certificateStaging ? "ตั้งค่าเป็นใบรับรองทดสอบ (staging CA)" : "พร้อมออกใบรับรอง");
  add("integrations", "ระบบเชื่อมต่อที่ได้รับผลกระทบ", !check ? "waiting" : "done",
    check ? `ต้องแก้ ${pendingIntegrations.length} รายการ ตรวจเองภายนอก ${manualIntegrations.length} รายการ` : "ตรวจโดเมนก่อน");
  add("preview", "ดูตัวอย่างการเปลี่ยนแปลง", input.previewed ? "done" : valid ? "action" : "waiting",
    input.previewed ? "ดูการตั้งค่าเว็บเซิร์ฟเวอร์ที่จะสร้างแล้ว" : "กด “ดูตัวอย่าง”");
  add("test", "ทดสอบโดเมนในสภาพแวดล้อมที่อนุญาต", yes("test") ? "manual" : "action",
    yes("test") ? confirmedText : "ทดสอบด้วยใบรับรอง staging หรือไฟล์ hosts บนเครื่องผู้ดูแล แล้วจึงยืนยัน");
  add("callbacks", "การเข้าสู่ระบบและ callback", !check ? "waiting" : yes("callbacks") ? "manual" : "action",
    yes("callbacks") ? confirmedText : "แก้ Supabase URL/redirect, LINE Login callback และ webhook แล้วทดสอบเข้าสู่ระบบ");
  add("external", "งานตั้งค่าภายนอก", !check ? "waiting" : yes("external") ? "manual" : "action",
    yes("external") ? confirmedText : "ส่งรายการงานให้ผู้เกี่ยวข้อง (ปุ่มคัดลอกด้านล่าง)");
  add("approval", "ขออนุมัติ", yes("approval") ? "manual" : "action",
    yes("approval") ? confirmedText : "ต้องได้รับอนุมัติจากเจ้าของระบบและผู้ดูแลโดเมนมหาวิทยาลัย");
  const ready = registered && dnsOk && endpoint && yes("approval");
  add("activate", "เปิดใช้ผ่านกลไกที่อนุญาต", active ? "done" : ready ? "action" : "blocked",
    active ? "เปิดใช้แล้ว" : "ต้องลงทะเบียน, DNS ผ่าน และได้รับอนุมัติก่อน");
  add("health", "ตรวจสุขภาพหลังเปิดใช้", !active ? "waiting" : check?.tls?.ok ? "done" : "action",
    !active ? "ทำหลังเปิดใช้" : check?.tls?.ok ? "HTTPS ผ่านโดเมนนี้ถูกต้อง" : `ตรวจ HTTPS: ${check?.tls?.error ?? "กดตรวจอีกครั้ง"}`);
  add("redirect", "จัดการโดเมนเดิม", !active ? "waiting" : yes("redirect") ? "manual" : "action",
    yes("redirect") ? confirmedText : "คงโดเมนเดิมไว้ หรือ redirect หลังยืนยันว่าผู้ใช้เข้าโดเมนใหม่ได้");
  add("rollback", "แผนย้อนกลับ", yes("rollback") ? "manual" : "action",
    yes("rollback") ? confirmedText : "อ่านขั้นตอนย้อนกลับด้านล่างและยืนยันว่ามีผู้รับผิดชอบ");
  return steps;
}

/** Shown for review only: the browser never writes web server configuration. */
export function redirectPreview(oldHost: string, newHost: string) {
  const host = /^[a-z0-9.-]{1,253}$/;
  if (typeof oldHost !== "string" || typeof newHost !== "string" || !host.test(oldHost) || !host.test(newHost) || oldHost === newHost) return null;
  return `# ใช้หลังยืนยันว่าโดเมนใหม่ใช้งานได้จริง เริ่มด้วย 302 แล้วค่อยเปลี่ยนเป็น 301
server {
    listen 443 ssl;
    server_name ${oldHost};
    # ssl_certificate ของ ${oldHost} (ต้องยังต่ออายุอยู่)
    return 302 https://${newHost}$request_uri;
}`;
}

export const ROLLBACK = [
  "คง DNS และใบรับรองของโดเมนเดิมไว้ตลอดการย้าย",
  "ถ้าเว็บผ่านโดเมนใหม่มีปัญหา ให้ผู้ใช้กลับไปใช้โดเมนเดิม และขอ DNS ถอดระเบียนใหม่",
  "คืนค่า NEXT_PUBLIC_SITE_URL เดิมและเผยแพร่ release ใหม่ผ่านขั้นตอนอนุมัติปกติ",
  "คืนค่า Supabase URL/redirect และ LINE callback เดิม",
  "การเปิดใช้ที่ล้มเหลว (nginx หรือ HTTPS ไม่ผ่าน) ระบบถอนการตั้งค่าให้เองอยู่แล้ว",
];
