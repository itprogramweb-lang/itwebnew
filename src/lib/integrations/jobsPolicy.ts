// Pure job-queue rules: what may be queued, when it is retried, and the settings that drive it.

export const JOB_KINDS = {
  "credential.health": { label: "ตรวจ API key ที่ใช้งานอยู่", destructive: false },
  "line.expire_drafts": { label: "ปิดร่างข่าว LINE ที่หมดอายุ", destructive: false },
  "logs.prune": { label: "ลบสถิติการเรียก AI ที่เก่าเกินกำหนด", destructive: true },
} as const;
export type JobKind = keyof typeof JOB_KINDS;
export const isJobKind = (v: unknown): v is JobKind => typeof v === "string" && Object.hasOwn(JOB_KINDS, v);

export type JobSettings = {
  /** Kinds the scheduler queues once a day. Nothing runs on a schedule until an operator ticks it. */
  scheduled: JobKind[];
  logRetentionDays: number;
  maxAttempts: number;
};
export const DEFAULT_JOB_SETTINGS: JobSettings = { scheduled: [], logRetentionDays: 180, maxAttempts: 3 };

export function parseJobSettings(raw: unknown): { ok: true; value: JobSettings } | { ok: false; message: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, message: "รูปแบบการตั้งค่าไม่ถูกต้อง" };
  const r = raw as Record<string, unknown>;
  const scheduled = r.scheduled ?? [];
  if (!Array.isArray(scheduled) || !scheduled.every(isJobKind)) return { ok: false, message: "รายการงานตามกำหนดไม่ถูกต้อง" };
  const int = (v: unknown, min: number, max: number) => (typeof v === "number" && Number.isInteger(v) && v >= min && v <= max ? v : null);
  const logRetentionDays = int(r.logRetentionDays, 30, 3650);
  const maxAttempts = int(r.maxAttempts, 1, 10);
  if (logRetentionDays === null) return { ok: false, message: "ระยะเก็บสถิติต้องอยู่ระหว่าง 30–3650 วัน" };
  if (maxAttempts === null) return { ok: false, message: "จำนวนครั้งที่ลองต้องอยู่ระหว่าง 1–10" };
  return { ok: true, value: { scheduled: [...new Set(scheduled)], logRetentionDays, maxAttempts } };
}

/** What happens after a failed attempt: wait 1, 4, 16... minutes, then give up (dead letter). */
export function afterFailure(attempts: number, maxAttempts: number, now: number) {
  if (attempts >= maxAttempts) return { status: "dead" as const, runAfter: now };
  return { status: "queued" as const, runAfter: now + Math.min(4 ** (attempts - 1), 360) * 60_000 };
}

/** A worker that died mid-job leaves it "running"; after this long it is picked up again. */
export const STALE_RUNNING_MS = 10 * 60_000;
