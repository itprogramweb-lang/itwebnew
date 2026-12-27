// Synthetic answers in the shapes the real broker returns (documentation addresses and synthetic names only).
// Modelled on a healthy primary/standby pair whose WAF hop is still plain HTTP, as in production on 2026-12-15.
const H = 3600_000;
const iso = (ms = 0) => new Date(Date.now() + ms).toISOString();
const nowS = Math.floor(Date.now() / 1000);
const IP = "192.0.2.98";
const comp = (key, label, status, detail, source, ageMs = -40_000) => ({ key, label, status, detail, source, observedAt: iso(ageMs), ageSeconds: Math.round(-ageMs / 1000) });

const B_DOWN_FOR = 2 * H;
/** Server roles as broker 1.3 reports them. standby_down copies the shape of the outage of 2026-12-27; switched = after a manual switchover. */
export function roles(variant) {
  if (variant === "standby_down") return { activeWriter: "PRIMARY", a: { role: "active", reachable: true, holdsVip: true }, b: { role: "unknown", reachable: false, holdsVip: null, lastContactAt: iso(-B_DOWN_FOR) } };
  if (variant === "switched") return { activeWriter: "SECONDARY", a: { role: "standby", reachable: true, holdsVip: false }, b: { role: "active", reachable: true, holdsVip: true, lastContactAt: iso(-60_000) } };
  return { activeWriter: "PRIMARY", a: { role: "active", reachable: true, holdsVip: true }, b: { role: "standby", reachable: true, holdsVip: false, lastContactAt: iso(-60_000) } };
}

export function fixtures({ variant = "normal" } = {}) {
  const degraded = variant === "degraded";
  const down = variant === "standby_down";
  const components = [
    comp("website", "เว็บไซต์", "healthy", "HTTP 200 · 142 ms", "broker HTTP probe 127.0.0.1"),
    comp("primary", "PRIMARY", "healthy", "CPU 14% · RAM 46% · Disk 38%", "/proc"),
    comp("secondary", "SECONDARY", "healthy", "standby in recovery · ดิสก์ใช้ 41%", "itweb-ha-monitor (restricted sync channel)"),
    comp("postgres", "PostgreSQL", "healthy", "container healthy (production stack)", "telemetry"),
    comp("supabase", "Supabase", "healthy", "Auth · REST · Storage · Kong", "telemetry"),
    comp("replication", "Database replication", degraded ? "degraded" : "healthy", degraded ? "streaming · lag 48s · slot reserved" : "streaming · lag 0s · slot reserved", "itweb-ha-monitor"),
    comp("storage_sync", "Storage sync", "healthy", "412/412 ไฟล์ · ไม่ตรงกัน 0", "itweb-replica-sync (ทุก 10 นาที)", -6 * 60_000),
    comp("backup", "Backup ล่าสุด", degraded ? "stale" : "healthy", "itweb-20261215-0300 · success", "last-backup.json", -9 * H),
    comp("offhost_backup", "Backup นอกเครื่อง (SECONDARY)", "healthy", "ตรวจ SHA แล้ว 7/7", "itweb-replica-sync", -6 * 60_000),
    comp("deployment", "Auto Deploy", "healthy", "เว็บไซต์ใช้ commit ล่าสุดที่อนุมัติแล้ว", "itweb-deploy-controller", -2 * 60_000),
    comp("certificate", "ใบรับรอง HTTPS", "healthy", `หมดอายุ ${iso(117 * H)} (เหลือ 117 ชม.)`, "telemetry"),
    { ...comp("incidents", "เหตุการณ์ที่ยังเปิดอยู่", degraded ? "degraded" : "healthy", degraded ? "1 รายการ" : "0 รายการ", "broker alert rules", 0), count: degraded ? 1 : 0 },
  ];
  if (down) {
    components[2] = comp("secondary", "SECONDARY", "offline", "ติดต่อเครื่องไม่ได้ — ไม่ทราบสถานะฐานข้อมูลและดิสก์", "itweb-ha-monitor", -B_DOWN_FOR);
    components[5] = comp("replication", "Database replication", "degraded", "ไม่ได้เชื่อมต่อ · เก็บ WAL รอไว้ 5.2 MB (slot reserved)", "itweb-ha-monitor");
    components[6] = comp("storage_sync", "Storage sync", "degraded", "รอบล่าสุดไม่สำเร็จ — ไม่มีผลเปรียบเทียบ", "itweb-replica-sync (ทุก 10 นาที)");
  }
  if (variant === "failing") components[0] = comp("website", "เว็บไซต์", "offline", "HTTP 502 · 30 ms", "broker HTTP probe 127.0.0.1");
  const points = Array.from({ length: 180 }, (_, i) => ({ t: nowS - (179 - i) * 60, cpu: 9 + 6 * Math.sin(i / 9) + (i % 5), mem: 45 + (i % 7) / 3, swap: 0, disk: 38, inode: 6, dr: 1500 + 300 * (i % 4), dw: 8000 + 900 * (i % 6), rx: 60000 + 25000 * Math.sin(i / 7) ** 2, tx: 22000 + 9000 * Math.cos(i / 5) ** 2, neterr: 0, app_ms: 120 + 40 * Math.sin(i / 11) ** 2, app_ok: true, load1: 0.4 + (i % 9) / 20 }));
  const latest = { ...points.at(-1), app_status: variant === "failing" ? 502 : 200 };
  const topology = {
    nodes: [
      { id: "github", label: "GitHub", sub: "itwebnew · candidate", status: "healthy", page: "deploy" },
      { id: "ci", label: "CI/CD", sub: "Candidate CI + attestation", status: "healthy", page: "deploy" },
      { id: "public", label: "เว็บไซต์สาธารณะ", sub: "HTTPS", status: "healthy", page: "domains" },
      { id: "nginx", label: "Nginx", sub: "TLS + reverse proxy", status: "healthy", page: "servers" },
      { id: "primary", label: "PRIMARY", sub: "writer · Next.js + Supabase", status: "healthy", page: "servers" },
      { id: "secondary", label: "SECONDARY", sub: "hot standby (อ่านอย่างเดียว)", status: "healthy", page: "ha" },
      { id: "vip", label: "VIP (วางแผน)", sub: "keepalived · ยังไม่ผ่านการยอมรับ failover", status: "blocked", page: "ha" },
      { id: "backup", label: "Backup เข้ารหัส", sub: "GPG · รายวัน", status: "healthy", page: "backup" },
    ],
    edges: [
      { from: "github", to: "ci", label: "push / PR", status: "healthy" },
      { from: "ci", to: "primary", label: "release ที่อนุมัติ + attestation", status: "healthy" },
      { from: "public", to: "nginx", label: "HTTPS 443", status: "healthy" },
      { from: "nginx", to: "primary", label: "127.0.0.1", status: "healthy" },
      { from: "primary", to: "secondary", label: "PostgreSQL streaming · lag 0s", status: "healthy" },
      { from: "primary", to: "secondary", label: "Storage sync ทุก 10 นาที", status: "healthy" },
      { from: "backup", to: "secondary", label: "สำเนา backup + ตรวจ SHA", status: "healthy" },
      { from: "vip", to: "primary", label: "ถือ VIP: PRIMARY", status: "blocked" },
    ],
  };
  const incidents = {
    items: [
      ...(degraded ? [{ id: "i1", key: "replication_lag", severity: "high", server: "secondary", title: "Replication lag สูงกว่าเกณฑ์", detail: "lag 48s > 30s", status: "open", openedAt: iso(-25 * 60_000), resolvedAt: null, ackBy: null, ackAt: null }] : []),
      { id: "i2", key: "backup_age", severity: "warning", server: "primary", title: "Backup เก่ากว่า 26 ชั่วโมง", detail: "สังเคราะห์", status: "resolved", openedAt: iso(-30 * H), resolvedAt: iso(-26 * H), ackBy: "s***@synthetic.invalid", ackAt: iso(-29 * H) },
      { id: "i3", key: "cert", severity: "info", server: "primary", title: "ใบรับรองต่ออายุแล้ว", detail: "สังเคราะห์", status: "resolved", openedAt: iso(-50 * H), resolvedAt: iso(-49 * H), ackBy: null, ackAt: null },
    ],
    systemdFailures: [], rules: { repl_lag_s: 30, backup_max_age_h: 26, cert_min_h: 72 }, external: { line: "ปิด", email: "ปิด", note: "ช่องทางภายนอกยังไม่เปิดใช้" },
  };
  const proxied = [{ domain: "sit.dept.synthetic.test", configured: true, trustedPeers: ["192.0.2.93/32"], originScheme: "http", originEncrypted: false, dnsPointsElsewhere: true, status: "healthy",
    route: { ok: true, status: 307, location: "https://sit.dept.synthetic.test/login", locationHost: "sit.dept.synthetic.test", redirectsToIp: false, staysOnDomain: true, servedByCurrentRelease: true, edgeAddress: "192.0.2.95", checkedAt: iso(),
      edgeCertificate: { issuer: "Let's Encrypt", names: ["*.sit.dept.synthetic.test"], expiresAt: iso(1900 * H), remainingHours: 1900 } } }];
  const policyChecks = [
    ["hook", "ติดตั้งจุดควบคุม (nginx include) ของนโยบาย IP แล้ว", false, "ยังไม่ได้ติดตั้ง — เจ้าของต้องรัน owner installer component `domain-policy` หนึ่งครั้ง"],
    ["domain_reachable", "มีโดเมนที่เปิดใช้งานและเข้าถึงได้จริง", true, "sit.dept.synthetic.test: ผ่าน"],
    ["tls_path", "เส้นทางเข้ารหัสครบถึง Origin (ไม่มีช่วง HTTP)", false, "ช่วง WAF → Origin ยังเป็น HTTP — ต้องให้มหาวิทยาลัยตั้ง HTTPS backend (External Blocker)"],
    ["auth_session", "Login และ Session ทำงานบนโดเมนหลัก", false, `เว็บใช้ ${IP} · Auth SITE_URL ยังไม่ตรง`],
    ["supabase_same_origin", "เบราว์เซอร์ไม่ต้องเรียก Supabase ผ่าน IP", true, "Supabase ใช้ origin เดียวกับเว็บ (release V3 เรียกผ่านโดเมนที่ผู้ใช้เข้ามา)"],
    ["storage_media", "Storage และรูปภาพไม่เสีย", true, "รูปภาพใช้ path แบบ same-origin (/storage/v1/...) เมื่อ release V3 ทำงาน"],
    ["callbacks", "Callback และ Password Reset พร้อม", false, `Auth allow list ยังไม่มีโดเมนหลัก · ลิงก์ในอีเมลใช้ ${IP} · LINE callback ยังไม่ยืนยัน`],
    ["acme", "การต่ออายุใบรับรอง (ACME) ยังทำงาน", true, "ACME HTTP-01 ได้รับการยกเว้นในนโยบาย · ผลล่าสุด success"],
    ["monitoring", "Monitoring และ Health Check ยังทำงาน", true, "ตรวจผ่าน loopback (ไม่ผ่าน IP สาธารณะ) · telemetry อายุ 31 วินาที"],
    ["deploy_controller", "Deployment Controller ยังทำงาน", true, "ผลล่าสุด up_to_date"],
    ["secondary", "PRIMARY / SECONDARY สอดคล้องกัน", true, "replica sync success"],
    ["recovery", "มีช่องทางกู้คืนฉุกเฉินที่ทดสอบแล้ว", false, "ยืนยันโดยผู้ดูแลเมื่อ —"],
  ].map(([id, title, ok, detail]) => ({ id, title, ok, detail }));
  const applied = { canonical: `https://${IP}`, additional: ["https://sit.dept.synthetic.test"], directIpAccess: true, version: 0, source: "observed", appliedAt: null };
  const policy = {
    version: 0, desired: { ...applied }, applied, observed: { canonical: applied.canonical, additional: applied.additional, directIpAccess: true }, pending: false,
    preflight: policyChecks, blockers: [], canApply: false, applyScope: "direct_ip_only", impact: null, hook: { snippet: "absent", included: false, maps: false },
    history: [], attestations: {}, attestItems: { line_callback: "ลงทะเบียน LINE Login callback ของโดเมนที่ LINE Developers Console แล้ว", recovery_channel: "ทดสอบช่องทางกู้คืนฉุกเฉิน (SSH tunnel ไปยังแอปบน loopback) แล้ว" }, checkedAt: iso(),
  };
  const timers = [
    ["itweb-backup.timer", "สำรองข้อมูลรายวัน", "backup", -9 * H, 15 * H], ["itweb-replica-sync.timer", "ซิงก์ไป SECONDARY", "ha", -6 * 60_000, 4 * 60_000],
    ["itweb-certbot-renew.timer", "ต่ออายุใบรับรอง HTTPS", "https", -5 * H, 7 * H], ["itweb-deploy-controller.timer", "ตรวจ release ที่อนุมัติ", "deploy", -2 * 60_000, 3 * 60_000],
    ["itweb-cert-expiry-check.timer", "ตรวจวันหมดอายุ", "https", -H, H],
  ].map(([timer, label, category, last, next]) => ({ timer, service: timer.replace(".timer", ".service"), label, category, description: label, enabled: true, active: true, next: iso(next), last: iso(last), lastResult: "success", exitStatus: "0", running: false, durationSeconds: 12.4 }));
  const svc = (unit, label, category) => ({ id: unit, unit, label, category, status: "healthy", activeState: "active", subState: "running", result: "success", restarts: 0, since: iso(-80 * H), memoryBytes: 2.4e8, oneshot: false });
  const ctr = (name, role) => ({ name, image: "synthetic/" + role, state: "running", health: "healthy", restartCount: 0, startedAt: iso(-80 * H), finishedAt: null, exitCode: null, project: "itweb-migration", role, failingStreak: 0, lastHealthFailure: null });
  return {
    overview: { components, topology, latest, telemetryAt: iso(-31_000), brokerVersion: "1.3.0" },
    history: { range: "24h", points, collectingSince: iso(-30 * 24 * H), intervalSeconds: 60, lastSampleAt: iso(-20_000) },
    incidents,
    activity: { items: [
      { at: iso(-6 * 60_000), source: "replica", server: "secondary", severity: "info", title: "replica sync สำเร็จ", detail: "412 ไฟล์ · config sha256 ตรงกัน" },
      { at: iso(-2 * H), source: "admin", server: "primary", severity: "info", title: "domain.check — ok", detail: "โดย s***@synthetic.invalid {\"domain\": \"sit.dept.synthetic.test\"}" },
      { at: iso(-5 * H), source: "certbot", server: "primary", severity: "info", title: "certbot renew — ไม่ต้องต่ออายุ", detail: "" },
      { at: iso(-9 * H), source: "backup", server: "primary", severity: "info", title: "backup สำเร็จ", detail: "itweb-20261215-0300 · 182 MB" },
      { at: iso(-12 * H), source: "deploy", server: "primary", severity: "info", title: "deploy_complete", detail: "candidate a532a11" },
    ], total: 5, page: 1, pageSize: 50, pages: 1 },
    domains: {
      current: [{ domain: IP, role: "ใช้งานอยู่ (nginx)", managed: false }, { domain: "sit.dept.synthetic.test", role: "ใช้งานอยู่ (nginx)", managed: false }],
      certificate: { state: "available", issuer: "Let's Encrypt", notBefore: iso(-36 * H), expiresAt: iso(117 * H), remainingHours: 117, ipSan: true, chainTrusted: true, listener: true,
        renewal: [{ timer: "itweb-certbot-renew.timer", label: "ต่ออายุอัตโนมัติ", last: iso(-5 * H), next: iso(7 * H), lastResult: "success", active: true },
          { timer: "itweb-cert-expiry-check.timer", label: "ตรวจวันหมดอายุ", last: iso(-H), next: iso(H), lastResult: "success", active: true }], profile: "Let's Encrypt shortlived (IP certificate)" },
      managed: [], approvedSuffixes: ["synthetic.test"], approvedEndpoints: [], certificateStaging: true, activationAvailable: false,
      blockedReason: "ยังไม่มีปลายทาง (endpoint) ที่อนุมัติสำหรับโดเมน", proxied,
    },
    "domain.policy": policy,
    "domain.check": { domain: "sit.dept.synthetic.test", mode: "proxy", records: { A: ["192.0.2.95"], AAAA: [], CNAME: [], CAA: [] }, status: "healthy", message: "ผ่าน WAF", checkedAt: iso(), tls: null, proxy: proxied[0], instructions: { ready: false, text: "" }, compatibility: [], expected: [], checks: {}, servedByVercel: false, warning: null },
    timers: { items: timers, editable: false, note: "ตารางงานแก้ได้เฉพาะผู้ดูแลระบบบนเครื่อง" },
    settings: { settings: { refresh_seconds: 30, thresholds: { cpu_pct: 85, mem_pct: 90, disk_pct: 85, repl_lag_s: 30, backup_max_age_h: 26, cert_min_h: 72 }, updated_at: null, updated_by: null },
      ranges: { refresh_seconds: [10, 300], cpu_pct: [50, 99], mem_pct: [50, 99], disk_pct: [50, 99], repl_lag_s: [5, 600], backup_max_age_h: [6, 72], cert_min_h: [24, 720] },
      domains: { approvedSuffixes: ["synthetic.test"], approvedEndpoints: [], certificateStaging: true, note: "แก้ได้เฉพาะผู้ดูแลระบบ" } },
    docs: { items: [{ id: "overview", title: "ภาพรวมศูนย์ควบคุม" }, { id: "domains", title: "โดเมนและ HTTPS" }], id: "overview", markdown: "# ภาพรวมศูนย์ควบคุม\n\nเอกสารสังเคราะห์สำหรับทดสอบหน้าจอ\n\n## ขั้นตอน\n\n1. ตรวจสุขภาพระบบ\n2. ตรวจ backup\n" },
    servers: {
      primary: { hostname: "primary.synthetic", os: "Ubuntu 26.04 LTS", kernel: "7.0.0-44-generic", arch: "x86_64", cpuModel: "Synthetic vCPU", cpuCores: 2, memTotalBytes: 8.2e9, memAvailableBytes: 4.4e9, swapTotalBytes: 2e9, swapFreeBytes: 2e9, uptimeSeconds: 80 * 3600, bootTime: iso(-80 * H), load: [0.42, 0.51, 0.47],
        disks: [{ mount: "/", fs: "ext4", totalBytes: 1.0e11, freeBytes: 6.2e10, usedPercent: 38 }], observedAt: iso(-20_000), ip: IP, addresses: [{ cidr: "192.0.2.96/24", interface: "ens34" }, { cidr: IP + "/32", interface: "ens34 (VIP)" }] },
      secondary: { hostname: "secondary.synthetic", role: "hot standby", observedAt: iso(-60_000), ageSeconds: 60, state: "healthy", memTotalBytes: 8.2e9, memAvailableBytes: 5.1e9, disk: { freeBytes: 5.9e10, usedPercent: 41 }, keepalived: "inactive", nginx: "active", standbyContainer: "running", load: [0.1, 0.12, 0.1] },
      services: [svc("nginx.service", "Nginx", "web"), svc("itweb-https-candidate-v3.service", "เว็บไซต์ (Next.js)", "web"), svc("itweb-migration-stack.service", "Supabase stack", "database"), svc("itweb-infra-broker.service", "Infrastructure broker", "ops")],
      containers: { available: true, observedAt: iso(-30_000), items: [ctr("itweb-migration-db-1", "db"), ctr("itweb-migration-auth-1", "auth"), ctr("itweb-migration-rest-1", "rest"), ctr("itweb-migration-storage-1", "storage"), ctr("itweb-migration-kong-1", "kong")] },
    },
    database: {
      database: { available: true, version: "PostgreSQL 15.8", sizePretty: "212 MB", sizeBytes: 2.2e8, maxConnections: 100, connections: [{ state: "active", count: 3 }, { state: "idle", count: 14 }],
        databases: [{ name: "postgres", bytes: 2.0e8 }, { name: "_supabase", bytes: 1.2e7 }], slots: [{ name: "itweb_standby", active: true, walStatus: "reserved", safeWalBytes: 1.0e9, retainedBytes: 3.3e7 }],
        replicas: [{ application: "itweb_standby", state: "streaming", sync: "async", replayLagSeconds: 0, lagBytes: 0 }], wal: { files: 4, bytes: 6.7e7, maxSlotWalKeepSize: "1GB" },
        buckets: [{ id: "site-media", public: true, objects: 412, bytes: 3.1e8 }], observedAt: iso(-40_000) },
      replication: { state: "streaming", replayLagSeconds: 0, replayLagBytes: 0, slotActive: true, slotWalStatus: "reserved" },
      standby: { inRecovery: true, walReceiver: "streaming", receiveLsn: "0/9A000000", replayLsn: "0/9A000000", secondsSinceLastReplayedTransaction: 3, storageObjectsRows: 412, timeline: 1 },
      standbyContainer: { state: "running", health: "healthy", restartCount: 0 }, haGeneratedAt: iso(-60_000),
      storageConsistency: { result: "success", at: iso(-6 * 60_000), primaryFiles: 412, secondaryFiles: 412, missingOrMismatch: 0, db: { objects: 412 } },
      pooler: { status: "healthy", detail: "Supavisor ทำงาน" }, studio: { status: "awaiting_authorization", detail: "เปิดผ่านช่องทางที่ได้รับอนุญาตเท่านั้น" },
    },
    backups: {
      last: { backup_id: "itweb-20261215-0300", sha256: "a".repeat(64), size_bytes: 1.82e8, created_at_utc: iso(-9 * H), duration_seconds: 74, application_build_id: "itweb-synthetic", status: "success", restore_test_status: "verified" },
      archives: Array.from({ length: 7 }, (_, i) => ({ name: `itweb-202612${String(15 - i).padStart(2, "0")}-0300.tar.gpg`, bytes: 1.8e8 - i * 1e6, createdAt: iso(-(9 + 24 * i) * H), sha256: String(i).repeat(64), onSecondaryVerified: true, secondaryVerifiedAt: iso(-(8 + 24 * i) * H) })),
      timers: [{ timer: "itweb-backup.timer", label: "สำรองข้อมูลรายวัน", next: iso(15 * H), last: iso(-9 * H), lastResult: "success", durationSeconds: 74 }],
      frequency: "ทุกวัน 03:00 น.", encryption: { algorithm: "GPG (AES256)", recipientSubkey: "SYNTHETIC0000SUB", primaryFingerprint: "SYNTHETIC-FPR" },
      location: { primary: "/var/backups/itweb (PRIMARY)", secondary: "/srv/backups (SECONDARY)" },
      offHost: { archives_primary: 7, archives_verified_on_secondary: 7, mismatch: 0, status: "success", note: "ตรวจ SHA256 บนเครื่องสำรอง" }, offHostAt: iso(-6 * 60_000),
      secondaryDisk: { freeBytes: 5.9e10, usedPercent: 41 }, primaryDisk: { freeBytes: 6.2e10, totalBytes: 1e11 },
      restoreHistory: { telemetry: { state: "verified", verifiedAt: iso(-30 * H) }, evidence: { file: "restore-test-synthetic.json", modifiedAt: iso(-30 * H), fields: { result: "pass", tables: 41 } } },
      recoveryKeyCustody: { status: "pending_owner", attestedAt: null, attestedBy: null, copies: null, procedure: "เจ้าของส่งออกกุญแจกู้คืนแบบออฟไลน์" }, jobs: [],
    },
    ha: {
      model: "primary + hot standby (manual promotion)", activeWriter: "PRIMARY", generatedAt: iso(-60_000), tunnel: "restricted sync channel", pgHba: "เฉพาะ standby",
      replication: { state: "streaming", replayLagSeconds: 0, replayLagBytes: 0, slotActive: true, slotWalStatus: "reserved", primaryInRecovery: false },
      secondary: { host: "secondary.synthetic", role: "hot standby", state: "healthy", ageSeconds: 60, keepalived: "inactive", nginx: "active", vipHeldHere: false, database: { inRecovery: true, walReceiver: "streaming", timeline: 1, secondsSinceLastReplayedTransaction: 3 }, storageReplica: { files: 412 }, backupReplica: { archives: 7, latest: "itweb-20261215-0300" }, problems: [], disk: { usedPercent: 41, freeBytes: 5.9e10 } },
      storageSync: { storage: { status: "success", seconds: 12, primary_files: 412, secondary_files: 412, missing_or_mismatch: 0 }, backups: { status: "success", seconds: 8 }, config: { status: "success", seconds: 2, sha256_match: true }, release: { status: "success", seconds: 21 } },
      storageSyncAt: iso(-6 * 60_000), releaseSync: "success",
      vip: { address: IP, configured: true, observedOnPrimary: true, observedOnSecondary: false, productionDomainReady: false, note: "VIP อยู่ที่ PRIMARY · ยังไม่ผ่านการยอมรับ failover อัตโนมัติ" },
      keepalived: { currentSha256: "c".repeat(64), proposedSha256: "d".repeat(64), proposedInstalled: false, primaryGuardScriptInstalled: false, nopreempt: true, staleGuardTracked: false },
      promotionReadiness: "manual_only",
      checklist: [{ item: "Streaming replication", status: "healthy", evidence: "lag 0s" }, { item: "Storage sync", status: "healthy", evidence: "412/412" }, { item: "Keepalived ที่เสนอ", status: "blocked", evidence: "รอเจ้าของและผู้ดูแล SECONDARY" }, { item: "ทดสอบ failover", status: "blocked", evidence: "ไม่ทดสอบในภารกิจนี้" }],
      drills: [], operatorGuidance: "การสลับไปเครื่องสำรองทำด้วยมือตามคู่มือ HA เท่านั้น",
    },
    jobs: { items: [] },
  };
}

export function withBrokerFixtures(F, extra = {}) {
  return { ...F, ...extra };
}


// Deployment Monitor, security, guard, maintenance and performance answers, as used by tests/e2e/browser.mjs.
export function opsFixtures({ waiting = true } = {}) {
  const iso = (ms = 0) => new Date(Date.now() + ms).toISOString();
  const nowS = Math.floor(Date.now() / 1000);
  const sha = (c) => c.repeat(40);
  const stageKeys = [["pr", "Pull Request"], ["merge", "Merge เข้า candidate"], ["ci", "GitHub CI"], ["approval", "อนุมัติ release"], ["attestation", "Attestation (Sigstore)"], ["detect", "Controller ตรวจพบ release"], ["download", "ดาวน์โหลด artifact"], ["integrity", "ตรวจความถูกต้อง artifact"], ["stage_prep", "เตรียม staging แยกขาด"], ["deps", "ติดตั้ง dependency"], ["build", "Next.js build"], ["stage_tests", "ทดสอบใน staging"], ["stage_health", "ตรวจสุขภาพใน staging"], ["activate", "สลับ release บน PRIMARY"], ["health", "ตรวจสุขภาพ production"], ["secondary", "Sync ไป SECONDARY"], ["done", "Deploy เสร็จ"]];
  const failState = (i) => (i < 10 ? "success" : i === 10 ? "failed" : i === 16 ? "failed" : "skipped");
  const deployFixture = {
    repository: "synthetic/site", branch: "candidate", resultTh: "deploy ไม่สำเร็จ", enabled: true,
    status: { candidate_head: sha("c"), deployed_commit: sha("a"), result: "rejected: stage_next_build_failed", checkedAt: iso(-60_000) },
    timer: null, activeWorkingDirectory: "/synthetic/app", releases: [], journal: [{ at: iso(-3_700_000), event: "deploy_start", commit: sha("a"), run_id: "25" }, { at: iso(-3_600_000), event: "deploy_complete", commit: sha("a"), release_id: "app-synthetic-release" }, { at: iso(-170_000), event: "deploy_start", commit: sha("c"), run_id: "26" }, { at: iso(-2_000), event: "deploy_rejected", result: "stage_next_build_failed" }], history: [], reports: [], stageEvidence: [], gates: null, github: {}, rollback: { active: null, targets: [] },
    now: iso(0), running: false, enabled: true, current: { startedAt: iso(-170_000), finishedAt: iso(-2_000), seconds: 168 },
    stages: stageKeys.map(([key, label], i) => ({ key, label, state: failState(i), detail: key === "pr" ? "#11" : "", startedAt: null, finishedAt: null })),
    diagnosis: { step: "build", category: "next_build_failed", labelTh: "Next.js build ล้มใน staging", detail: { category: "module_not_found", labelTh: "หา module/ไฟล์ไม่เจอ (มักเป็นไฟล์นอก release artifact)" }, reason: "stage_next_build_failed", excerpt: "Failed to compile. ./src/x.ts Module not found: Can't resolve '../../supabase/migrations.json'", nextSteps: ["ดูบรรทัดข้อผิดพลาดด้านล่าง"], at: iso(-2_000), productionStillOn: sha("a"), rollback: "ไม่ต้อง rollback: ยังไม่ได้สลับ release" },
    timers: [{ timer: "itweb-deploy-controller.timer", label: "Deploy อัตโนมัติ", enabled: true, active: true, next: iso(125_000), last: iso(-175_000), lastResult: "success", running: false }, { timer: "itweb-github-watch.timer", label: "ตรวจสถานะ GitHub", enabled: false, active: false, next: null, last: null, lastResult: null, running: false }],
    pullRequest: 11, commitMessage: "Merge pull request #11 from synthetic/branch", workflow: { runId: 26, number: 26, event: "push", approvals: [{ state: "approved", user: "owner-synthetic" }] },
    comparison: { candidate: sha("c"), production: sha("a"), previousProduction: null, state: "deployment_failed", primaryBuildId: "itweb-synthetic", secondary: { status: "ok", buildIdMatches: true, at: iso(-600_000) }, compareUrl: `https://github.com/synthetic/site/compare/${"a".repeat(12)}...${"c".repeat(12)}`, releaseMismatch: false },
    lastSuccess: { at: iso(-3_600_000) }, lastFailure: { at: iso(-2_000), result: "stage_next_build_failed" },
  };
  // Hybrid deploy: a merged release that the trusted classifier marked manual and that waits for the GitHub approval.
  const waitingFixture = {
    ...deployFixture, running: false, diagnosis: null,
    status: { candidate_head: sha("d"), candidate_message: "Merge pull request #21 from synthetic/x", deployed_commit: sha("a"), deployed_release: "app-synthetic-release",
      result: "waiting_for_release_authorization: approve 'Review deployments' -> candidate-release on the latest candidate run", checkedAt: iso(-30_000), hybrid_enabled: true,
      classification: { decision: "manual", final: false, base_commit: sha("a"), policy_version: "hybrid-synthetic", file_count: 2,
        reasons: [{ path: "src/lib/auth.ts", reason: "authentication/authorization/MFA/session", rule: "auth_security" }] },
      latest_run: { id: 4242, number: 99, status: "waiting", conclusion: null, url: "https://github.com/synthetic/site/actions/runs/4242",
        jobs: { verify: { status: "completed", conclusion: "success" }, attest_candidate_release: { status: "waiting", conclusion: null } } } },
    records: [{ deployment_id: "run-25-synthetic", commit: sha("a"), mode: "auto", result: "success", pr: 20, run_id: 25, started_at: iso(-3_700_000), ended_at: iso(-3_600_000),
      seconds: 540, classification: { decision: "auto", policy_version: "hybrid-synthetic", reasons: [] }, approval: { status: "not_required" }, primary: "active_and_healthy", secondary: "synced_after_deploy", rollback: "not_needed" }],
  };
  const deployLogs = { unit: "controller", count: 3, limit: 500, sanitized: true, observedAt: iso(0), lines: [
    { at: iso(-170_000), severity: "info", phase: "deploy", text: "deploy_start commit c" },
    { at: iso(-5_000), severity: "error", phase: "build", text: "Failed to compile. Module not found token=[ซ่อน]" },
    { at: iso(-2_000), severity: "warn", phase: "other", text: "deploy_rejected stage_next_build_failed" }] };
  return {
    deployment: waiting ? waitingFixture : deployFixture,
    "deploy.logs": deployLogs,
    performance: { processes: { byCpu: [{ name: "node", cpu: 12.5, rss: 3e8, count: 2 }], byMemory: [{ name: "postgres", cpu: 1, rss: 5e8, count: 9 }] }, containers: [{ name: "synthetic-db-1", cpu: "0.5%", memory: "200MiB / 30GiB" }], capacity: { disk: null, inode: null }, note: "ข้อมูลสังเคราะห์" },
    maintenance: { checklist: [{ key: "a", title: "สำรองข้อมูลได้หลังรีบูต", state: "attention", detail: "ยังไม่ติดตั้ง" }, { key: "b", title: "Configuration drift", state: "unknown", detail: "ยังไม่ได้ติดตั้ง" }], window: null, active: false, history: [] },
    guard: { installed: true, stale: false, generatedAt: nowS, watched: { files: 12, ports: 4, unreadable: [] }, ssh: { failed: 25, accepted: [{ user: "synthetic", from: "192.0.x.x", method: "publickey" }] }, firewall: { blocked: 3 }, healing: { enabled: false, last: null }, findings: [{ id: "ssh:bruteforce:x", category: "ssh", severity: "high", title: "พบการเดารหัส SSH", detail: "สังเคราะห์", firstSeen: nowS }] },
    security: { fail2ban: { available: true, currentlyBanned: 0, totalFailed: 0, totalBanned: 0 }, listeners: { publicPorts: [443], loopbackCount: 3 }, mfa: [{ role: "super_admin", users: 1, totpVerified: 1 }], authEvents7d: [], authRecent: [], failedLogins24h: 0, updates: { pending: 1, security: 0 }, unattendedUpgrades: true, controls: null, certificate: { state: "available", remainingHours: 100, chainTrusted: true }, policy: {}, credentials: [], githubGates: null, brokerAudit: [] },
  };
}

/** Applies the server-role variants to the merged answers. "standby_down_old_broker" is byte for byte what broker 1.1/1.2 sent during the outage. */
export function withServerRoles(F, variant) {
  const old = variant === "standby_down_old_broker";
  const servers = old ? undefined : roles(variant);
  const out = { ...F, overview: { ...F.overview, servers }, ha: { ...F.ha, servers, activeWriter: servers?.activeWriter ?? "PRIMARY" }, servers: { ...F.servers, servers } };
  out.servers.secondary = { problems: [], database: F.ha.secondary.database, vipHeldHere: false, notCollected: ["CPU"], notCollectedReason: "ช่องทางจำกัด", ...F.servers.secondary, standbyContainer: { state: "running", health: "healthy", restartCount: 0 } };
  if (variant === "standby_down" || old) {
    out.ha.replication = { state: "absent", replayLagSeconds: null, replayLagBytes: null, slotActive: false, slotWalStatus: "reserved", primaryInRecovery: false };
    out.ha.storageSync = {};
    out.ha.secondary = old ? { state: "unreachable" } : { host: "secondary.synthetic", state: "unreachable", role: "ติดต่อไม่ได้ — ไม่ทราบบทบาท", keepalived: "ไม่ทราบ", nginx: "ไม่ทราบ", vipHeldHere: null, database: null, problems: ["unreachable"], ageSeconds: 7200, lastContactAt: servers.b.lastContactAt };
    out.ha.vip = { ...F.ha.vip, observedOnSecondary: old ? undefined : null };
    out.servers.secondary = { ...out.servers.secondary, hostname: old ? null : "secondary.synthetic", state: "unreachable", observedAt: old ? null : servers.b.lastContactAt, database: null, disk: null, memTotalBytes: null, memAvailableBytes: null, standbyContainer: null, vipHeldHere: null, keepalived: old ? null : "ไม่ทราบ", nginx: old ? null : "ไม่ทราบ", problems: old ? undefined : ["unreachable"] };
  }
  if (variant === "switched") {
    out.ha.vip = { ...F.ha.vip, observedOnPrimary: false, observedOnSecondary: true };
    out.ha.secondary = { ...F.ha.secondary, vipHeldHere: true, database: { ...F.ha.secondary.database, inRecovery: false, timeline: 2 } };
  }
  return out;
}
