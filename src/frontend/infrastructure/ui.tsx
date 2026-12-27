"use client";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Check, Copy, Inbox, RefreshCw, TriangleAlert, X } from "lucide-react";
import { cn } from "@/lib/utils";
import s from "./infra.module.css";
import { STATUS_TH, fmtDateTime, fmtRelative, fmtDay, fmtTime, statusKey } from "./client";
import { useInfraCtx } from "./context";

export { s as styles };

export function Card({ title, icon, action, children, className, accent, id }: {
  title?: ReactNode; icon?: ReactNode; action?: ReactNode; children: ReactNode; className?: string; accent?: boolean; id?: string;
}) {
  return (
    <section id={id} className={cn(s.card, accent && s.cardAccent, className)}>
      {(title || action) && (
        <div className={s.cardHeader}>
          <h3 className={s.cardTitle}>{icon}{title}</h3>
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

export function StatusPill({ status, label, live }: { status?: string | null; label?: string; live?: boolean }) {
  const k = statusKey(status);
  const cls = (s as Record<string, string>)["s_" + k] ?? s.s_unknown;
  return (
    <span className={cn(s.pill, cls)}>
      <span className={cn(s.dot, live && k === "healthy" && s.dotLive)} aria-hidden />
      {label ?? STATUS_TH[status ?? "unknown"] ?? STATUS_TH[k] ?? status}
    </span>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cn(s.skeleton, className ?? "h-4 w-full")} aria-hidden />;
}

export function LoadingCards({ n = 4 }: { n?: number }) {
  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4" role="status" aria-busy="true" aria-label="กำลังโหลดข้อมูล">
      {Array.from({ length: n }, (_, i) => (
        <div key={i} className={s.card}><Skeleton className="h-3 w-24" /><Skeleton className="h-8 w-32 mt-3" /><Skeleton className="h-3 w-40 mt-3" /></div>
      ))}
    </div>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center text-center py-8 px-4">
      <div className={cn("w-11 h-11 rounded-2xl grid place-items-center mb-3", s.surface3, s.muted)}><Inbox className="w-5 h-5" /></div>
      <div className="text-sm font-semibold">{title}</div>
      {children && <div className={cn("text-xs mt-1 max-w-md leading-relaxed", s.muted)}>{children}</div>}
    </div>
  );
}

export function ErrorBox({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className={cn(s.card, "flex items-start gap-3")} role="alert">
      <TriangleAlert className="w-5 h-5 shrink-0" style={{ color: "var(--ic-bad)" }} />
      <div className="flex-1 min-w-0">
        <div className="text-sm font-semibold">โหลดข้อมูลไม่สำเร็จ</div>
        <div className={cn("text-xs mt-0.5", s.muted)}>{message}</div>
      </div>
      {onRetry && <button type="button" className={cn(s.btn, s.btnSm)} onClick={onRetry}><RefreshCw className="w-3.5 h-3.5" />ลองใหม่</button>}
    </div>
  );
}

/** Ring gauge for a percentage (real values only; null shows an empty ring and a dash). */
export function Gauge({ value, label, warn = 75, bad = 90, sub }: { value?: number | null; label: string; warn?: number; bad?: number; sub?: ReactNode }) {
  const v = value === null || value === undefined || !Number.isFinite(value) ? null : Math.max(0, Math.min(100, value));
  const color = v === null ? "var(--ic-stale)" : v >= bad ? "var(--ic-bad)" : v >= warn ? "var(--ic-warn)" : "var(--ic-ok)";
  return (
    <div className="flex flex-col items-center text-center gap-2 min-w-0">
      <div className={s.gauge} style={{ ["--v" as string]: v ?? 0, ["--c" as string]: color }} {...(v === null ? { role: "img", "aria-label": `${label}: ไม่มีข้อมูล` } : { role: "meter", "aria-label": label, "aria-valuenow": Math.round(v), "aria-valuemin": 0, "aria-valuemax": 100 })}>
        <span>{v === null ? "—" : `${Math.round(v)}%`}</span>
      </div>
      <div className="min-w-0"><div className="text-sm font-semibold">{label}</div>{sub && <div className={cn("text-[11px] mt-0.5 leading-snug", s.muted)}>{sub}</div>}</div>
    </div>
  );
}

export function Updated({ at, label = "อัปเดต" }: { at?: string | number | null; label?: string }) {
  const { now } = useInfraCtx();
  if (!at) return <span className={cn("text-xs", s.muted)}>—</span>;
  return <time className={cn("text-xs", s.muted)} title={fmtDateTime(at)}>{label} {fmtRelative(at, now)}</time>;
}

export function CopyButton({ value, label }: { value: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className={cn(s.btn, s.btnSm, s.btnGhost, "!px-1.5")}
      aria-label={`คัดลอก ${label ?? value}`}
      title="คัดลอก"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setDone(true);
          window.setTimeout(() => setDone(false), 1400);
        } catch { /* clipboard unavailable */ }
      }}
    >
      {done ? <Check className="w-3.5 h-3.5" style={{ color: "var(--ic-ok)" }} /> : <Copy className="w-3.5 h-3.5" />}
    </button>
  );
}

export function Copyable({ value, mono = true, display }: { value?: string | null; mono?: boolean; display?: string }) {
  if (!value) return <span className={s.muted}>—</span>;
  return (
    <span className="inline-flex items-center gap-0.5 max-w-full">
      <span className={cn("truncate", mono && s.mono)} title={value}>{display ?? value}</span>
      <CopyButton value={value} />
    </span>
  );
}

export function KV({ rows }: { rows: [ReactNode, ReactNode][] }) {
  return (
    <dl className="grid grid-cols-[minmax(110px,40%)_1fr] gap-x-4 gap-y-2 text-sm">
      {rows.map(([k, v], i) => (
        <div key={i} className="contents">
          <dt className={cn("text-xs pt-0.5", s.muted)}>{k}</dt>
          <dd className="min-w-0 break-words">{v ?? "—"}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Segmented control / view tabs. The selected background slides between options (transform only, no reflow). */
export function Seg<T extends string>({ value, options, onChange, label }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; label: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [ind, setInd] = useState<{ x: number; w: number } | null>(null);
  useEffect(() => {
    const el = box.current?.querySelector<HTMLElement>("[aria-checked=true]");
    if (!el) return;
    const place = () => setInd({ x: el.offsetLeft, w: el.offsetWidth });
    place();
    const ro = new ResizeObserver(place);
    ro.observe(el);
    return () => ro.disconnect();
  }, [value, options.length]);
  const onKey = (e: React.KeyboardEvent) => {
    const i = options.findIndex((o) => o.value === value);
    const n = e.key === "ArrowRight" || e.key === "ArrowDown" ? i + 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? i - 1 : null;
    if (n === null) return;
    e.preventDefault();
    const next = options[(n + options.length) % options.length];
    onChange(next.value);
    window.requestAnimationFrame(() => box.current?.querySelector<HTMLElement>("[aria-checked=true]")?.focus());
  };
  return (
    <div ref={box} className={cn(s.seg, s.segSlide)} role="radiogroup" aria-label={label} onKeyDown={onKey}>
      {ind && <span className={s.segInd} style={{ transform: `translateX(${ind.x}px)`, width: ind.w }} aria-hidden />}
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={o.value === value} tabIndex={o.value === value ? 0 : -1}
          className={cn(s.segItem, o.value === value && s.segItemActive, ind && s.segItemOnInd)} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Drawer({ open, title, onClose, children }: { open: boolean; title: ReactNode; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <>
      <div className={s.overlay} onClick={onClose} aria-hidden />
      <aside className={s.drawer} role="dialog" aria-modal="true" aria-label={typeof title === "string" ? title : "รายละเอียด"}>
        <div className="flex items-center justify-between gap-3 px-5 h-14 border-b" style={{ borderColor: "var(--ic-border)" }}>
          <div className="font-semibold text-sm truncate">{title}</div>
          <button type="button" className={cn(s.btn, s.btnGhost, s.iconBtn)} onClick={onClose} aria-label="ปิด"><X className="w-4 h-4" /></button>
        </div>
        <div className="flex-1 overflow-y-auto p-5">{children}</div>
      </aside>
    </>
  );
}

export function Meter({ value, warn = 75, bad = 90 }: { value?: number | null; warn?: number; bad?: number }) {
  const v = Math.max(0, Math.min(100, value ?? 0));
  const known = value !== null && value !== undefined && Number.isFinite(value);
  const color = !known ? "var(--ic-stale)" : v >= bad ? "var(--ic-bad)" : v >= warn ? "var(--ic-warn)" : "var(--ic-ok)";
  return (
    <div className={cn("h-1.5 w-full rounded-full overflow-hidden", s.surface3)} {...(known ? { role: "meter", "aria-label": "เปอร์เซ็นต์การใช้งาน", "aria-valuenow": Math.round(v), "aria-valuemin": 0, "aria-valuemax": 100 } : { role: "img", "aria-label": "เปอร์เซ็นต์การใช้งาน: ไม่มีข้อมูล" })}>
      <div className={cn("h-full rounded-full", s.meterFill)} style={{ width: `${v}%`, background: color }} />
    </div>
  );
}

export function AnimatedNumber({ value, format }: { value: number | null | undefined; format: (n: number) => string }) {
  const [shown, setShown] = useState<number | null>(value ?? null);
  const from = useRef<number | null>(value ?? null);
  useEffect(() => {
    if (value === null || value === undefined) return;
    const start = from.current ?? value;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduce || start === value) { from.current = value; const id = window.requestAnimationFrame(() => setShown(value)); return () => window.cancelAnimationFrame(id); }
    const t0 = performance.now();
    let raf = 0;
    const stepFn = (t: number) => {
      const p = Math.min(1, (t - t0) / 600);
      const e = 1 - Math.pow(1 - p, 3);
      setShown(start + (value - start) * e);
      if (p < 1) raf = window.requestAnimationFrame(stepFn); else from.current = value;
    };
    raf = window.requestAnimationFrame(stepFn);
    return () => window.cancelAnimationFrame(raf);
  }, [value]);
  return <>{shown === null ? "—" : format(shown)}</>;
}

export type Series = { key: string; label: string; color: string; format: (v: number) => string };
type Point = { t: number } & Record<string, unknown>;

/** Real-sample time series chart (SVG). Gaps in collection are drawn as gaps, never interpolated. */
export function TimeChart({ points, series, height = 180, yMax, intervalSeconds = 60 }: {
  points: Point[]; series: Series[]; height?: number; yMax?: number; intervalSeconds?: number;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(600);
  const [hover, setHover] = useState<number | null>(null);
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => setWidth(Math.max(240, Math.round(entries[0].contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const pad = { l: 40, r: 10, t: 10, b: 22 };
  const geo = useMemo(() => {
    const ts = points.map((p) => p.t);
    const t0 = ts.length ? Math.min(...ts) : 0;
    const t1 = ts.length ? Math.max(...ts) : 1;
    let max = yMax ?? 0;
    if (!yMax) for (const p of points) for (const se of series) { const v = p[se.key]; if (typeof v === "number" && v > max) max = v; }
    if (!max) max = 1;
    max = yMax ?? max * 1.15;
    const w = width - pad.l - pad.r;
    const h = height - pad.t - pad.b;
    const x = (t: number) => pad.l + (t1 === t0 ? w / 2 : ((t - t0) / (t1 - t0)) * w);
    const y = (v: number) => pad.t + h - (v / max) * h;
    const gap = intervalSeconds * 3.5;
    const paths = series.map((se) => {
      let d = "";
      let prevT: number | null = null;
      for (const p of points) {
        const v = p[se.key];
        if (typeof v !== "number") { prevT = null; continue; }
        const cmd = prevT === null || p.t - prevT > gap ? "M" : "L";
        d += `${cmd}${x(p.t).toFixed(1)},${y(v).toFixed(1)}`;
        prevT = p.t;
      }
      return d;
    });
    let area = "";
    {
      let seg: string[] = [];
      let segX0 = 0;
      let segX1 = 0;
      let prevT: number | null = null;
      const flush = () => {
        if (seg.length > 1) area += `M${segX0.toFixed(1)},${(pad.t + h).toFixed(1)}L${seg.join("L")}L${segX1.toFixed(1)},${(pad.t + h).toFixed(1)}Z`;
        seg = [];
      };
      for (const p of points) {
        const v = p[series[0].key];
        if (typeof v !== "number") { flush(); prevT = null; continue; }
        if (prevT !== null && p.t - prevT > gap) flush();
        if (!seg.length) segX0 = x(p.t);
        segX1 = x(p.t);
        seg.push(`${x(p.t).toFixed(1)},${y(v).toFixed(1)}`);
        prevT = p.t;
      }
      flush();
    }
    const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => ({ v: max * f, y: y(max * f) }));
    const span = t1 - t0;
    const xt = Array.from({ length: 5 }, (_, i) => t0 + (span * i) / 4);
    return { x, y, paths, area, ticks, xt, span, max, h };
  }, [points, series, width, height, yMax, intervalSeconds, pad.l, pad.r, pad.t, pad.b]);

  if (!points.length) return <Empty title="ยังไม่มีข้อมูลย้อนหลัง">ระบบเริ่มเก็บตัวอย่างทุก 1 นาที กราฟจะปรากฏเมื่อมีข้อมูลสะสม</Empty>;
  const hp = hover !== null ? points[hover] : null;
  const first = series[0];
  return (
    <div ref={wrap} className="relative w-full select-none" style={{ height }}>
      <svg width={width} height={height} role="img" aria-label={`กราฟ ${series.map((x) => x.label).join(", ")}`}
        onPointerLeave={() => setHover(null)}
        onPointerMove={(e) => {
          const rect = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
          const px = e.clientX - rect.left;
          let best = 0;
          let bd = Infinity;
          points.forEach((p, i) => { const d = Math.abs(geo.x(p.t) - px); if (d < bd) { bd = d; best = i; } });
          setHover(best);
        }}>
        <defs>
          <linearGradient id={`g-${first.key}`} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor={first.color} stopOpacity="0.28" />
            <stop offset="100%" stopColor={first.color} stopOpacity="0" />
          </linearGradient>
        </defs>
        {geo.ticks.map((t, i) => (
          <g key={i}>
            <line className={s.chartGrid} x1={pad.l} x2={width - pad.r} y1={t.y} y2={t.y} />
            <text className={s.chartAxis} x={pad.l - 6} y={t.y + 3} textAnchor="end">{first.format(t.v)}</text>
          </g>
        ))}
        {geo.xt.map((t, i) => (
          <text key={i} className={s.chartAxis} x={geo.x(t)} y={height - 6} textAnchor={i === 0 ? "start" : i === 4 ? "end" : "middle"}>
            {geo.span > 2 * 86400 ? fmtDay(t) : fmtTime(t)}
          </text>
        ))}
        {geo.area && <path d={geo.area} fill={`url(#g-${first.key})`} stroke="none" />}
        {geo.paths.map((d, i) => (
          <path key={series[i].key} d={d} fill="none" stroke={series[i].color} strokeWidth={i === 0 ? 2 : 1.6} strokeLinejoin="round" strokeLinecap="round" />
        ))}
        {hp && (
          <g>
            <line x1={geo.x(hp.t)} x2={geo.x(hp.t)} y1={pad.t} y2={pad.t + geo.h} stroke="var(--ic-border-strong)" strokeDasharray="3 3" />
            {series.map((se) => typeof hp[se.key] === "number" && (
              <circle key={se.key} cx={geo.x(hp.t)} cy={geo.y(hp[se.key] as number)} r={3.5} fill={se.color} stroke="var(--ic-surface)" strokeWidth={2} />
            ))}
          </g>
        )}
      </svg>
      {hp && (
        <div className={s.chartTooltip} style={{ left: Math.min(Math.max(geo.x(hp.t) + 10, 0), width - 170), top: 6 }}>
          <div className={cn("mb-1", s.muted)}>{fmtDateTime(hp.t)}</div>
          {series.map((se) => (
            <div key={se.key} className="flex items-center gap-2">
              <span className="inline-block w-2 h-2 rounded-full" style={{ background: se.color }} />
              <span>{se.label}</span>
              <span className="ml-auto font-semibold pl-3">{typeof hp[se.key] === "number" ? se.format(hp[se.key] as number) : "ไม่มีข้อมูล"}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function Sparkline({ values, color = "var(--ic-accent)", height = 34 }: { values: (number | null | undefined)[]; color?: string; height?: number }) {
  const v = values.filter((x): x is number => typeof x === "number");
  if (v.length < 2) return <div style={{ height }} />;
  const max = Math.max(...v, 1);
  const min = Math.min(...v, 0);
  const w = 120;
  const pts = v.map((x, i) => `${((i / (v.length - 1)) * w).toFixed(1)},${(height - 2 - ((x - min) / (max - min || 1)) * (height - 4)).toFixed(1)}`);
  return (
    <svg viewBox={`0 0 ${w} ${height}`} preserveAspectRatio="none" className="w-full" style={{ height }} aria-hidden>
      <polyline points={`0,${height} ${pts.join(" ")} ${w},${height}`} fill={color} opacity={0.12} />
      <polyline points={pts.join(" ")} fill="none" stroke={color} strokeWidth={1.6} vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

export function SearchInput({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  return <input className={s.input} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} aria-label={placeholder} type="search" />;
}

export function PageHeader({ title, subtitle, actions, icon }: { title: string; subtitle?: string; actions?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3 mb-5">
      <div className="min-w-0">
        <h2 className="text-lg font-bold flex items-center gap-2">{icon}{title}</h2>
        {subtitle && <p className={cn("text-sm mt-0.5", s.muted)}>{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Notice({ tone = "info", children, title }: { tone?: "info" | "warn" | "bad" | "ok" | "block"; children: ReactNode; title?: string }) {
  const c = { info: ["var(--ic-info)", "var(--ic-info-soft)"], warn: ["var(--ic-warn)", "var(--ic-warn-soft)"], bad: ["var(--ic-bad)", "var(--ic-bad-soft)"],
    ok: ["var(--ic-ok)", "var(--ic-ok-soft)"], block: ["var(--ic-block)", "var(--ic-block-soft)"] }[tone];
  return (
    <div className="rounded-xl px-4 py-3 text-sm leading-relaxed" style={{ background: c[1], borderLeft: `3px solid ${c[0]}` }}>
      {title && <div className="font-semibold mb-0.5" style={{ color: c[0] }}>{title}</div>}
      <div className={s.text2}>{children}</div>
    </div>
  );
}

/** A technical term with a plain-language explanation on hover or keyboard focus. */
export function Term({ tip, children }: { tip: string; children: ReactNode }) {
  return (
    <span className={s.term} tabIndex={0} aria-label={typeof children === "string" ? `${children}: ${tip}` : tip}>
      {children}
      <span className={s.termTip} role="tooltip">{tip}</span>
    </span>
  );
}

/** Tabs with an indicator that slides to the selected tab (transform only, so nothing reflows). */
export function Tabs<T extends string>({ value, onChange, items, label }: { value: T; onChange: (v: T) => void; items: { id: T; label: ReactNode; badge?: ReactNode }[]; label: string }) {
  const bar = useRef<HTMLDivElement>(null);
  const [ind, setInd] = useState<{ x: number; w: number } | null>(null);
  useEffect(() => {
    const el = bar.current?.querySelector<HTMLElement>(`[data-tab="${value}"]`);
    if (!el) return;
    const place = () => setInd({ x: el.offsetLeft, w: el.offsetWidth });
    place();
    const ro = new ResizeObserver(place);
    ro.observe(el);
    return () => ro.disconnect();
  }, [value, items.length]);
  const onKey = (e: React.KeyboardEvent) => {
    const i = items.findIndex((x) => x.id === value);
    const n = e.key === "ArrowRight" ? i + 1 : e.key === "ArrowLeft" ? i - 1 : e.key === "Home" ? 0 : e.key === "End" ? items.length - 1 : null;
    if (n === null) return;
    e.preventDefault();
    const next = items[(n + items.length) % items.length];
    onChange(next.id);
    bar.current?.querySelector<HTMLElement>(`[data-tab="${next.id}"]`)?.focus();
  };
  return (
    <div ref={bar} className={s.tabs} role="tablist" aria-label={label} onKeyDown={onKey}>
      {ind && <span className={s.tabInd} style={{ transform: `translateX(${ind.x}px)`, width: ind.w }} aria-hidden />}
      {items.map((t) => (
        <button key={t.id} type="button" role="tab" data-tab={t.id} aria-selected={t.id === value} tabIndex={t.id === value ? 0 : -1}
          className={cn(s.tabBtn, t.id === value && s.tabBtnActive)} onClick={() => onChange(t.id)}>
          {t.label}{t.badge}
        </button>
      ))}
    </div>
  );
}
