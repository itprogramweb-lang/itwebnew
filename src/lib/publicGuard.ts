// Guards for the endpoints that anyone can call without signing in. No framework imports (unit-tested).
// Limits are per process and in memory: one web process serves this site. They are deliberately generous because
// a whole campus can share one address.

const HITS = new Map<string, number[]>();

export function allow(key: string, limit: number, windowMs: number, now = Date.now()): boolean {
  const recent = (HITS.get(key) ?? []).filter((t) => now - t < windowMs);
  if (recent.length >= limit) { HITS.set(key, recent); return false; }
  recent.push(now);
  HITS.set(key, recent);
  if (HITS.size > 5000) for (const k of HITS.keys()) { HITS.delete(k); if (HITS.size <= 4000) break; }
  return true;
}

/** The address the reverse proxy saw. The LAST X-Forwarded-For entry is the one the proxy appended itself. */
export function clientKey(headers: { get(name: string): string | null }): string {
  const real = headers.get("x-real-ip")?.trim();
  const forwarded = headers.get("x-forwarded-for")?.split(",").pop()?.trim();
  return (real || forwarded || "unknown").slice(0, 64);
}

export function allowRequest(scope: string, headers: { get(name: string): string | null }, limit: number, windowMs: number): boolean {
  const who = clientKey(headers);
  // When the address is not visible everyone shares one bucket, so it must be much larger.
  const shared = who === "unknown" || who === "127.0.0.1" || who === "::1";
  return allow(`${scope}:${who}`, shared ? limit * 10 : limit, windowMs);
}

export const TOO_MANY_MESSAGE = "ส่งคำขอถี่เกินไป กรุณารอสักครู่แล้วลองใหม่";

/** True when the file really is the image type the browser claimed. */
export function isImageContent(bytes: Uint8Array, type: string): boolean {
  const at = (offset: number, sig: number[]) => sig.every((b, i) => bytes[offset + i] === b);
  if (type === "image/jpeg") return at(0, [0xff, 0xd8, 0xff]);
  if (type === "image/png") return at(0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (type === "image/webp") return at(0, [0x52, 0x49, 0x46, 0x46]) && at(8, [0x57, 0x45, 0x42, 0x50]);
  return false;
}

/** A complaint attachment must be a file this site stored for complaints, not an arbitrary link. */
export function isOwnComplaintAttachment(url: string, allowedOrigins: (string | undefined)[]): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  const origins = allowedOrigins.flatMap((o) => {
    try { return o ? [new URL(o).origin] : []; } catch { return []; }
  });
  return origins.includes(parsed.origin) &&
    parsed.pathname.startsWith("/storage/v1/object/public/") &&
    parsed.pathname.includes("/uploads/complaints/attachments/");
}
