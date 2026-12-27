/** Which server is active is read from the databases by the broker. "Server A/B" is identity and never changes; the role does. */
export type ServerRole = "active" | "standby" | "unknown";
export type ServerState = { role: ServerRole; reachable: boolean; holdsVip: boolean | null; lastContactAt?: string | null };
export type ServerRoles = { activeWriter: "PRIMARY" | "SECONDARY" | "CONFLICT" | "UNKNOWN"; a: ServerState; b: ServerState };

export const SERVER_NAME = { a: "Server A", b: "Server B" } as const;
const ROLE_TH: Record<ServerRole, string> = { active: "Active · เขียนข้อมูล", standby: "Standby · อ่านอย่างเดียว", unknown: "ไม่ทราบบทบาท" };
export const ROLE_BADGE: Record<ServerRole, string> = { active: "ACTIVE", standby: "STANDBY", unknown: "UNKNOWN" };

const UNKNOWN: ServerState = { role: "unknown", reachable: false, holdsVip: null };

/** A broker from before 1.3 sends no roles; that is shown as unknown, not as a guess. */
export function serverState(roles: ServerRoles | null | undefined, id: "a" | "b"): ServerState {
  return roles?.[id] ?? UNKNOWN;
}

export function roleText(x: ServerState): string {
  return x.reachable ? ROLE_TH[x.role] : "ติดต่อไม่ได้ · ไม่ทราบบทบาท";
}

export function writerSummary(roles: ServerRoles | null | undefined): { status: string; label: string } {
  switch (roles?.activeWriter) {
    case "PRIMARY": return { status: "healthy", label: SERVER_NAME.a };
    case "SECONDARY": return { status: "healthy", label: SERVER_NAME.b };
    case "CONFLICT": return { status: "offline", label: "ทั้งสองเครื่องเขียนได้พร้อมกัน — หยุดและแจ้งผู้ดูแลทันที" };
    default: return { status: "unknown", label: "ยังยืนยันไม่ได้" };
  }
}

/** Three answers: a server that cannot be asked has not said "no". */
export function yesNo(v: boolean | null | undefined): string {
  return v === true ? "ใช่" : v === false ? "ไม่" : "ไม่ทราบ";
}

/** Time of the last reading, or null when the parts are missing (never an invalid date). */
export function readingAt(generatedAt: string | null | undefined, ageSeconds: number | null | undefined): string | null {
  const t = Date.parse(generatedAt ?? "");
  return Number.isFinite(t) && typeof ageSeconds === "number" && Number.isFinite(ageSeconds) ? new Date(t - ageSeconds * 1000).toISOString() : null;
}

/** Which way data flows, for the replication arrows. */
export function flowsFromB(roles: ServerRoles | null | undefined): boolean {
  return roles?.activeWriter === "SECONDARY";
}
