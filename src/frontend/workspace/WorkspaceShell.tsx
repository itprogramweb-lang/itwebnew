"use client";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, ChevronRight, Command, Maximize2, Menu, Minimize2, Monitor, Moon, PanelLeftClose, PanelLeftOpen, Search, Star, Sun } from "lucide-react";
import { cn } from "@/lib/utils";
import s from "@/frontend/infrastructure/infra.module.css";
import w from "./workspace.module.css";
import { usePrefersDark, useShellPrefs, type Theme } from "./prefs";
import { WORKSPACES, type NavGroup, type NavItem, type WorkspaceId } from "./nav";

export type PaletteItem = { key: string; label: string; hint: string; kw: string; run: () => void };

type Props = {
  workspace: WorkspaceId;
  groups: NavGroup[];
  activeId: string;
  theme: Theme;
  onTheme: (t: Theme) => void;
  density?: "comfortable" | "compact";
  /** Extra command palette entries (actions) beyond navigation. */
  commands?: PaletteItem[];
  actions?: ReactNode;
  children: ReactNode;
};

const isTyping = (e: KeyboardEvent) => {
  const t = e.target as HTMLElement | null;
  return !!t && (["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName) || t.isContentEditable);
};

export default function WorkspaceShell({ workspace, groups, activeId, theme, onTheme, density = "comfortable", commands = [], actions, children }: Props) {
  const router = useRouter();
  const [prefs, update] = useShellPrefs();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [palette, setPalette] = useState(false);
  const [full, setFull] = useState(false);
  const prefersDark = usePrefersDark();
  const resolved = theme === "system" ? (prefersDark ? "dark" : "light") : theme;
  const me = WORKSPACES[workspace];
  const other = WORKSPACES[workspace === "infrastructure" ? "integrations" : "infrastructure"];
  const all = useMemo(() => groups.flatMap((g) => g.items), [groups]);
  const active = all.find((x) => x.id === activeId);
  const favorites = all.filter((x) => prefs.favorites.includes(`${workspace}:${x.id}`));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setPalette((p) => !p); return; }
      if (e.key === "Escape") { setFull(false); setMobileOpen(false); return; }
      if (isTyping(e) || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === "f") setFull((f) => !f);
      else if (e.key === "t") onTheme(resolved === "dark" ? "light" : "dark");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onTheme, resolved]);

  const toggleFavorite = (id: string) => {
    const key = `${workspace}:${id}`;
    update((c) => ({ ...c, favorites: c.favorites.includes(key) ? c.favorites.filter((f) => f !== key) : [...c.favorites, key] }));
  };

  const renderItem = (x: NavItem, group: string) => {
    const Icon = x.icon;
    const fav = prefs.favorites.includes(`${workspace}:${x.id}`);
    return (
      <li key={group + x.id} className={w.row}>
        <Link href={x.href} title={x.label} aria-current={x.id === activeId ? "page" : undefined}
          className={cn(w.item, x.id === activeId && w.itemActive)} onClick={() => setMobileOpen(false)}>
          <Icon className="w-4 h-4 shrink-0" /><span className={cn(w.label, "truncate pr-5")}>{x.label}</span>
        </Link>
        <button type="button" className={cn(w.star, fav && w.starOn)} onClick={() => toggleFavorite(x.id)}
          aria-pressed={fav} aria-label={`${fav ? "นำออกจาก" : "เพิ่มใน"}รายการโปรด: ${x.label}`}>
          <Star className="w-3.5 h-3.5" fill={fav ? "currentColor" : "none"} />
        </button>
      </li>
    );
  };

  const paletteItems: PaletteItem[] = [
    ...all.map((x) => ({ key: "nav-" + x.id, label: x.label, hint: "ไปที่หน้า", kw: x.keywords, run: () => router.push(x.href) })),
    ...commands,
    { key: "ws-other", label: other.label, hint: "สลับ workspace", kw: "workspace switch " + other.short, run: () => router.push(other.href) },
    { key: "ws-back", label: "กลับหลังบ้านจัดการเว็บไซต์", hint: "ออก", kw: "dashboard back กลับ", run: () => router.push("/dashboard") },
  ];

  const MyIcon = me.icon;
  return (
    <div className={cn(s.root, w.frame, full && s.fullscreen)} data-theme={resolved} data-density={density}>
      {mobileOpen && <div className={w.backdrop} onClick={() => setMobileOpen(false)} aria-hidden />}
      <aside className={cn(w.side, prefs.collapsed && w.sideCollapsed, mobileOpen && w.sideOpen)} aria-label={`เมนู ${me.label}`}>
        <div className={w.brand}>
          <span className={w.logo}><MyIcon className="w-4 h-4" /></span>
          <span className={cn(w.label, "text-[13px] font-bold leading-tight")}>{me.label}</span>
        </div>
        <nav className={w.scroll}>
          {favorites.length > 0 && (<><div className={w.groupTitle}>รายการโปรด</div><ul>{favorites.map((x) => renderItem(x, "fav-"))}</ul></>)}
          {groups.map((g) => (<div key={g.title}><div className={w.groupTitle}>{g.title}</div><ul>{g.items.map((x) => renderItem(x, ""))}</ul></div>))}
        </nav>
        <div className={w.foot}>
          <Link href={other.href} className={w.item} title={other.label}><other.icon className="w-4 h-4 shrink-0" /><span className={cn(w.label, "truncate")}>{other.short}</span></Link>
          <Link href="/dashboard" className={w.item} title="กลับหลังบ้าน"><ArrowLeft className="w-4 h-4 shrink-0" /><span className={w.label}>กลับหลังบ้าน</span></Link>
          <button type="button" className={cn(w.item, w.collapseBtn)} onClick={() => update((c) => ({ ...c, collapsed: !c.collapsed }))} aria-expanded={!prefs.collapsed} title="ย่อ/ขยายเมนู">
            {prefs.collapsed ? <PanelLeftOpen className="w-4 h-4 shrink-0" /> : <PanelLeftClose className="w-4 h-4 shrink-0" />}<span className={w.label}>ย่อเมนู</span>
          </button>
        </div>
      </aside>
      <div className={w.main}>
        <header className={w.top}>
          <div className="flex items-center gap-2 min-w-0">
            <button type="button" className={cn(s.btn, s.iconBtn, w.menuBtn)} onClick={() => setMobileOpen(true)} aria-label="เปิดเมนู"><Menu className="w-4 h-4" /></button>
            <nav aria-label="breadcrumb" className="flex items-center gap-1 min-w-0 text-sm">
              <Link href={me.href} className={cn("hidden md:inline truncate", s.muted)}>{me.short}</Link>
              <ChevronRight className={cn("hidden md:inline w-3.5 h-3.5", s.muted)} />
              <h1 className="font-bold truncate">{active?.label ?? me.label}</h1>
            </nav>
          </div>
          <div className="flex items-center gap-1.5">
            {/* .btn sets display, which beats a "hidden" utility, so the wrapper is what hides on phones. */}
            <span className="hidden sm:contents"><button type="button" className={s.btn} onClick={() => setPalette(true)} aria-label="เปิด command palette">
              <Search className="w-4 h-4" /><span className={cn("hidden xl:inline", s.muted)}>ค้นหา / สั่งงาน</span><span className={s.kbd}>Ctrl K</span>
            </button></span>
            {actions}
            <button type="button" className={cn(s.btn, s.iconBtn)} title="ธีม (T)" aria-label={`ธีมปัจจุบัน ${theme}`}
              onClick={() => onTheme(theme === "light" ? "dark" : theme === "dark" ? "system" : "light")}>
              {theme === "light" ? <Sun className="w-4 h-4" /> : theme === "dark" ? <Moon className="w-4 h-4" /> : <Monitor className="w-4 h-4" />}
            </button>
            <span className="hidden sm:contents"><button type="button" className={cn(s.btn, s.iconBtn)} onClick={() => setFull((f) => !f)} aria-label="เต็มจอ" title="เต็มจอ (F)">
              {full ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
            </button></span>
          </div>
        </header>
        <main className={w.content} tabIndex={0} aria-label="เนื้อหาหลัก">
          {activeId === "overview" && (
            <QuickActions items={paletteItems} chosen={prefs.quick[workspace] ?? []}
              onChange={(next) => update((c) => ({ ...c, quick: { ...c.quick, [workspace]: next } }))} />
          )}
          {children}
        </main>
      </div>
      {palette && <Palette items={paletteItems} onClose={() => setPalette(false)} />}
    </div>
  );
}

/** Operator-chosen shortcuts: only entries that already exist in the command palette, run the same way. */
function QuickActions({ items, chosen, onChange }: { items: PaletteItem[]; chosen: string[]; onChange: (keys: string[]) => void }) {
  const [editing, setEditing] = useState(false);
  const picked = chosen.map((k) => items.find((i) => i.key === k)).filter((i): i is PaletteItem => !!i);
  const move = (index: number, by: number) => {
    const next = picked.map((i) => i.key);
    [next[index], next[index + by]] = [next[index + by], next[index]];
    onChange(next);
  };
  return (
    <section aria-label="ปุ่มลัด" className="px-4 lg:px-8 pt-4 max-w-6xl">
      <div className="flex flex-wrap items-center gap-2">
        {picked.map((i) => <button key={i.key} type="button" className={cn(s.btn, s.btnSm)} onClick={i.run}>{i.label}</button>)}
        <button type="button" className={cn(s.btn, s.btnSm)} aria-expanded={editing} onClick={() => setEditing((e) => !e)}><Star className="w-3.5 h-3.5" />{editing ? "เสร็จ" : picked.length ? "แก้ปุ่มลัด" : "เพิ่มปุ่มลัด"}</button>
      </div>
      {editing && (
        <div className={cn(s.card, "mt-2")}>
          {picked.length > 0 && <ol className="mb-3 space-y-1 text-sm">{picked.map((i, n) => (
            <li key={i.key} className="flex items-center justify-between gap-2"><span>{n + 1}. {i.label}</span><span className="flex gap-1">
              <button type="button" className={cn(s.btn, s.btnSm)} disabled={n === 0} onClick={() => move(n, -1)} aria-label={`เลื่อนขึ้น: ${i.label}`}>↑</button>
              <button type="button" className={cn(s.btn, s.btnSm)} disabled={n === picked.length - 1} onClick={() => move(n, 1)} aria-label={`เลื่อนลง: ${i.label}`}>↓</button>
            </span></li>
          ))}</ol>}
          <fieldset className="grid gap-1 sm:grid-cols-2 lg:grid-cols-3 text-sm"><legend className={cn("text-xs mb-1", s.muted)}>เลือกได้ไม่เกิน 12 รายการ</legend>
            {items.map((i) => <label key={i.key} className="flex items-center gap-2"><input type="checkbox" checked={chosen.includes(i.key)} disabled={!chosen.includes(i.key) && picked.length >= 12}
              onChange={(e) => onChange(e.target.checked ? [...picked.map((p) => p.key), i.key] : chosen.filter((k) => k !== i.key))} />{i.label}</label>)}
          </fieldset>
        </div>
      )}
    </section>
  );
}

function Palette({ items, onClose }: { items: PaletteItem[]; onClose: () => void }) {
  const [q, setQ] = useState("");
  const [idx, setIdx] = useState(0);
  const t = q.trim().toLowerCase();
  const found = t ? items.filter((i) => (i.label + " " + i.kw).toLowerCase().includes(t)) : items;
  const pick = (i: PaletteItem) => { onClose(); i.run(); };
  return (
    <>
      <div className={s.overlay} onClick={onClose} aria-hidden />
      <div className={cn(s.dialog, s.palette)} role="dialog" aria-modal="true" aria-label="Command palette">
        <div className="flex items-center gap-2 px-4 h-12 border-b" style={{ borderColor: "var(--ic-border)" }}>
          <Command className={cn("w-4 h-4", s.muted)} />
          <input autoFocus className="flex-1 bg-transparent outline-none text-sm" placeholder="พิมพ์ชื่อหน้า หรือคำสั่ง..." value={q} aria-label="ค้นหาคำสั่ง"
            onChange={(e) => { setQ(e.target.value); setIdx(0); }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") { e.preventDefault(); setIdx((i) => Math.min(found.length - 1, i + 1)); }
              else if (e.key === "ArrowUp") { e.preventDefault(); setIdx((i) => Math.max(0, i - 1)); }
              else if (e.key === "Enter" && found[idx]) { e.preventDefault(); pick(found[idx]); }
              else if (e.key === "Escape") onClose();
            }} />
          <span className={s.kbd}>Esc</span>
        </div>
        <ul className="max-h-[50vh] overflow-y-auto p-2" role="listbox">
          {found.length === 0 && <li className={cn("px-3 py-6 text-sm text-center", s.muted)}>ไม่พบรายการ</li>}
          {found.map((it, i) => (
            <li key={it.key} role="option" aria-selected={i === idx}>
              <button type="button" className={cn("w-full flex items-center justify-between gap-3 px-3 h-10 rounded-lg text-sm text-left", i === idx && s.surface3)}
                onMouseEnter={() => setIdx(i)} onClick={() => pick(it)}>
                <span>{it.label}</span><span className={cn("text-xs", s.muted)}>{it.hint}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </>
  );
}
